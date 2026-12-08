import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  Camera,
  History,
  Keyboard,
  Loader2,
  MessageSquarePlus,
  MousePointer2,
  Pause,
  Play,
  Settings,
  Send,
  Square,
  Type,
  X,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { PILOT_DEFAULT_MODEL } from '../shared/pilot-constants';
import type {
  Action,
  AgentEvent,
  AgentStateSnapshot,
  AgentStatus,
} from '../shared/types';
import type { PersistedSessionFileV1, SessionListItem } from '../shared/persisted-session';
import { getPilotBridge } from './pilot-bridge';
import type { PilotBridge } from './pilot-types';
import type { UsageDetailResponse, UsageFooterSnapshot } from '../shared/usage-snapshot';
import { rlog } from './logger';
import { VisionInlineThumb, VisionModal } from './pilot-vision-modal';

function BrowserPreviewNotice() {
  return (
    <div className="flex h-screen w-screen flex-col items-center justify-center gap-4 bg-background px-6 text-center text-foreground">
      <p className="text-lg font-medium tracking-tight">Pilot — browser preview</p>
      <p className="max-w-md text-pretty text-sm text-muted-foreground">
        This URL only loads the <strong>renderer</strong> from the webpack dev server.{' '}
        <code className="rounded bg-muted px-1 py-0.5 text-xs">window.pilot</code> comes
        from Electron&apos;s preload script, so it is not available in a normal browser tab.
      </p>
      <p className="max-w-md text-pretty text-sm text-muted-foreground">
        You can still watch a recorded session play on a simulated desktop. Nothing on
        this computer is clicked or typed, and no model is called.
      </p>
      <a
        className="rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/80"
        href="?replay=notes-three-step"
      >
        Open the replay demo
      </a>
    </div>
  );
}

function statusStyles(status: AgentStatus): { dot: string; label: string } {
  switch (status) {
    case 'idle':
      return {
        dot: 'bg-emerald-500',
        label: 'text-emerald-600 dark:text-emerald-400',
      };
    case 'running':
      return {
        dot: 'bg-amber-500',
        label: 'text-amber-600 dark:text-amber-400',
      };
    case 'paused':
      return {
        dot: 'bg-sky-500',
        label: 'text-sky-600 dark:text-sky-400',
      };
    case 'killed':
      return {
        dot: 'bg-red-600',
        label: 'text-red-600 dark:text-red-400',
      };
    default: {
      const _e: never = status;
      return _e;
    }
  }
}

type ChatItem =
  | { id: string; kind: 'user'; text: string; at: number }
  | { id: string; kind: 'assistant'; text: string; at: number }
  | {
      id: string;
      kind: 'action';
      planId: string;
      action: Action;
      success: boolean;
      errorMessage?: string;
      /** Populated when a follow-up screenshot was tied to this action. */
      visionFilePath?: string;
      visionSequence?: number;
      visionAt?: string;
      at: number;
    }
  | {
      id: string;
      kind: 'vision';
      filePath?: string;
      sequence: number;
      label?: string;
      timestamp: string;
      at: number;
    }
  | {
      id: string;
      kind: 'status';
      text: string;
      sub?: string;
      tone: 'info' | 'ok' | 'err' | 'warn';
      at: number;
    };

function persistedFileToChatItems(f: PersistedSessionFileV1): ChatItem[] {
  const out: ChatItem[] = [];
  for (const e of f.entries) {
    if (e.type === 'user') {
      out.push({
        id: e.id,
        kind: 'user',
        text: e.text,
        at: Date.parse(e.at) || Date.now(),
      });
      continue;
    }
    if (e.type === 'assistant') {
      out.push({
        id: e.id,
        kind: 'assistant',
        text: e.text,
        at: Date.parse(e.at) || Date.now(),
      });
      continue;
    }
    if (e.type === 'action') {
      out.push({
        id: e.id,
        kind: 'action',
        planId: e.planId,
        action: e.action,
        success: e.success,
        errorMessage: e.errorMessage,
        visionFilePath: e.screenshotPath,
        at: Date.parse(e.at) || Date.now(),
      });
      continue;
    }
    if (e.type === 'status') {
      out.push({
        id: e.id,
        kind: 'status',
        text: e.text,
        sub: e.sub,
        tone: e.tone,
        at: Date.parse(e.at) || Date.now(),
      });
    }
  }
  return out;
}

function formatUsageUsd(n: number): string {
  return n.toLocaleString('en-US', {
    style: 'currency',
    currency: 'USD',
    maximumFractionDigits: 2,
    minimumFractionDigits: 2,
  });
}

function actionShortLabel(a: Action): string {
  switch (a.action) {
    case 'screenshot':
      return 'Took a screenshot';
    case 'type':
      return `Typed text (${a.text.length} chars)`;
    case 'key':
      return `Key: ${a.text}`;
    case 'left_click':
      return `Left click at (${a.coordinate[0]}, ${a.coordinate[1]})`;
    case 'right_click':
      return `Right click at (${a.coordinate[0]}, ${a.coordinate[1]})`;
    case 'double_click':
      return `Double click at (${a.coordinate[0]}, ${a.coordinate[1]})`;
    case 'mouse_move':
      return `Move mouse to (${a.coordinate[0]}, ${a.coordinate[1]})`;
    case 'scroll':
      return `Scroll ${a.scroll_direction}`;
    case 'wait':
      return `Wait ${a.duration}s`;
    default:
      return a.action;
  }
}

function ActionKindIcon({
  action,
  className,
  strokeWidth: sw,
}: {
  action: Action;
  className?: string;
  strokeWidth?: number;
}) {
  switch (action.action) {
    case 'type':
    case 'key':
    case 'hold_key':
      return <Type className={className} strokeWidth={sw} />;
    case 'screenshot':
      return <Camera className={className} strokeWidth={sw} />;
    case 'mouse_move':
    case 'left_click':
    case 'right_click':
    case 'double_click':
    case 'left_click_drag':
    case 'scroll':
    case 'left_mouse_down':
    case 'left_mouse_up':
    case 'triple_click':
    case 'middle_click':
    case 'zoom':
      return <MousePointer2 className={className} strokeWidth={sw} />;
    default:
      return <Keyboard className={className} strokeWidth={sw} />;
  }
}

function ChatActionCard({
  pilot,
  item,
  onOpenVision,
}: {
  pilot: PilotBridge;
  item: Extract<ChatItem, { kind: 'action' }>;
  onOpenVision: (p: { filePath: string; action: Action; at: string }) => void;
}) {
  const label = actionShortLabel(item.action);
  const ok = item.success;
  return (
    <div className="flex justify-center px-1">
      <Card className="w-full max-w-[min(100%,20rem)] border-border/80 bg-card/60 py-0">
        <CardContent className="flex items-start gap-2 py-2.5 pl-2.5 pr-3">
          <div
            className={cn(
              'mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-md',
              ok ? 'bg-emerald-500/15' : 'bg-destructive/15',
            )}
          >
            <ActionKindIcon
              action={item.action}
              className="size-3.5 text-foreground"
              strokeWidth={2}
            />
          </div>
          <div className="min-w-0 flex-1 space-y-0.5 text-left text-xs">
            <p className="font-medium text-foreground/90">Pilot {ok ? 'did' : 'tried'}</p>
            <p className="text-muted-foreground">
              {label}
              {item.errorMessage ? (
                <span className="text-destructive"> — {item.errorMessage}</span>
              ) : null}
            </p>
            {item.visionSequence != null && !item.visionFilePath ? (
              <p className="text-[10px] text-amber-600 dark:text-amber-400/90">
                Screenshot not saved to disk (disabled in settings).
              </p>
            ) : null}
          </div>
          {item.visionFilePath ? (
            <VisionInlineThumb
              pilot={pilot}
              filePath={item.visionFilePath}
              onOpen={() => {
                const fp = item.visionFilePath;
                if (!fp) {
                  return;
                }
                onOpenVision({
                  filePath: fp,
                  action: item.action,
                  at: item.visionAt ?? new Date().toISOString(),
                });
              }}
            />
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}

function ChatVisionRow({
  pilot,
  item,
  onOpenVision,
}: {
  pilot: PilotBridge;
  item: Extract<ChatItem, { kind: 'vision' }>;
  onOpenVision: (p: { filePath: string; action: Action; at: string }) => void;
}) {
  return (
    <div className="flex justify-center px-1">
      <Card className="w-full max-w-[min(100%,20rem)] border-dashed border-border/80 bg-card/30 py-0">
        <CardContent className="flex flex-wrap items-center gap-2 py-2 text-xs text-muted-foreground">
          <Camera className="size-3.5 shrink-0" />
          <span>
            Pilot saw (frame {item.sequence}
            {item.label ? ` — ${item.label}` : ''})
          </span>
          {item.filePath ? (
            <VisionInlineThumb
              pilot={pilot}
              filePath={item.filePath}
              onOpen={() => {
                const fp = item.filePath;
                if (!fp) {
                  return;
                }
                onOpenVision({
                  filePath: fp,
                  action: { action: 'screenshot' },
                  at: item.timestamp,
                });
              }}
            />
          ) : (
            <span className="text-[10px]">Not saved to disk</span>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

export function App() {
  const pilot = getPilotBridge();
  if (pilot == null) {
    return <BrowserPreviewNotice />;
  }
  return <PilotApp pilot={pilot} />;
}

/**
 * The Pilot window. `embedded` lets it fill a parent box instead of the whole
 * screen (used by the replay demo, which shows a panel beside it).
 */
export function PilotApp({
  pilot,
  embedded = false,
}: {
  pilot: PilotBridge;
  embedded?: boolean;
}) {
  const [agentStateSnapshot, setAgentStateSnapshot] = useState<AgentStateSnapshot>(
    { status: 'idle', pausedAt: null },
  );
  const agentStatus = agentStateSnapshot.status;
  const [chat, setChat] = useState<ChatItem[]>([]);
  const [draft, setDraft] = useState('');
  const [activeTask, setActiveTask] = useState<string | null>(null);
  const [runError, setRunError] = useState<string | null>(null);
  const [visionOpen, setVisionOpen] = useState(false);
  const [visionFilePath, setVisionFilePath] = useState<string | null>(null);
  const [visionAction, setVisionAction] = useState<Action | null>(null);
  const [visionAt, setVisionAt] = useState<string>('');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<'general' | 'usage'>('general');
  const [saveScreenshots, setSaveScreenshots] = useState(true);
  const [settingsDailyCap, setSettingsDailyCap] = useState(5);
  const [settingsMonthlyCap, setSettingsMonthlyCap] = useState(100);
  const [usageDetailLoading, setUsageDetailLoading] = useState(false);
  const [usageDetailError, setUsageDetailError] = useState<string | null>(null);
  const [usageDetail, setUsageDetail] = useState<UsageDetailResponse | null>(null);
  const [usageFooter, setUsageFooter] = useState<UsageFooterSnapshot | null>(null);
  const [capBlockOpen, setCapBlockOpen] = useState(false);
  const [capBlockKind, setCapBlockKind] = useState<'daily' | 'monthly'>('daily');
  const pendingCapTaskRef = useRef<string | null>(null);
  const [cleanupMsg, setCleanupMsg] = useState<string | null>(null);
  const [isViewingHistory, setIsViewingHistory] = useState(false);
  const [historyChat, setHistoryChat] = useState<ChatItem[]>([]);
  const [historyPanelOpen, setHistoryPanelOpen] = useState(false);
  const [sessionList, setSessionList] = useState<SessionListItem[]>([]);
  const [clearAllConfirmOpen, setClearAllConfirmOpen] = useState(false);
  const [clearAllWorking, setClearAllWorking] = useState(false);
  const [actionConfirmOn, setActionConfirmOn] = useState(false);
  const [pendingActionConfirm, setPendingActionConfirm] = useState<
    Extract<AgentEvent, { type: 'action_awaiting_confirm' }> | null
  >(null);
  const [actionConfirmReasonDraft, setActionConfirmReasonDraft] = useState('');
  const [actionConfirmCountdown, setActionConfirmCountdown] = useState<
    number | null
  >(null);
  const [settingsActionConfirmSec, setSettingsActionConfirmSec] = useState(10);
  const [settingsContextSubstrings, setSettingsContextSubstrings] =
    useState('');

  const styles = statusStyles(agentStatus);
  const displayChat = isViewingHistory ? historyChat : chat;
  const bottomRef = useRef<HTMLDivElement>(null);
  const scrollViewRef = useRef<HTMLDivElement>(null);
  const stickToBottom = useRef(true);

  const appendChat = useCallback((line: ChatItem) => {
    setChat((prev) => [...prev, line]);
  }, []);

  const onScrollActivity = useCallback(() => {
    const el = scrollViewRef.current;
    if (!el) {
      return;
    }
    const { scrollTop, clientHeight, scrollHeight } = el;
    const fromBottom = scrollHeight - scrollTop - clientHeight;
    stickToBottom.current = fromBottom < 64;
  }, []);

  useLayoutEffect(() => {
    if (!stickToBottom.current) {
      return;
    }
    bottomRef.current?.scrollIntoView({ block: 'end' });
  }, [displayChat]);

  useEffect(() => {
    const root = document.querySelector(
      '[data-main-chat-scroll] [data-slot="scroll-area-viewport"]',
    );
    if (!root) {
      return;
    }
    const el = root as HTMLDivElement;
    scrollViewRef.current = el;
    const fn = () => {
      onScrollActivity();
    };
    el.addEventListener('scroll', fn, { passive: true });
    return () => {
      el.removeEventListener('scroll', fn);
    };
  }, [onScrollActivity]);

  const openVision = useCallback(
    (p: { filePath: string; action: Action; at: string }) => {
      setVisionFilePath(p.filePath);
      setVisionAction(p.action);
      setVisionAt(p.at);
      setVisionOpen(true);
    },
    [],
  );

  useEffect(() => {
    void pilot.getPilotSettings().then((s) => {
      setSaveScreenshots(s.saveScreenshots);
      setSettingsDailyCap(s.dailyCapUsd);
      setSettingsMonthlyCap(s.monthlyCapUsd);
      setSettingsActionConfirmSec(s.actionConfirmAutoApproveSec);
      setSettingsContextSubstrings(
        s.actionConfirmContextSubstrings?.join('\n') ?? '',
      );
    });
    void pilot.getUsageSnapshot().then(setUsageFooter);
    void pilot.getActionConfirmUserToggle().then(setActionConfirmOn);
  }, [pilot]);

  useEffect(() => {
    if (!pendingActionConfirm) {
      return;
    }
    const sec = pendingActionConfirm.autoApproveAfterSec;
    if (sec == null || sec <= 0) {
      return;
    }
    const id = window.setInterval(() => {
      setActionConfirmCountdown((c) => (c != null && c > 0 ? c - 1 : c));
    }, 1000);
    return () => {
      clearInterval(id);
    };
  // Only reset the interval when a new confirmation request starts (new id).
  // eslint-disable-next-line react-hooks/exhaustive-deps -- requestId is the stable trigger
  }, [pendingActionConfirm?.requestId]);

  useEffect(() => {
    if (!settingsOpen || settingsTab !== 'usage') {
      return;
    }
    let cancelled = false;
    void (async () => {
      setUsageDetailLoading(true);
      setUsageDetailError(null);
      try {
        const d = await pilot.getUsageDetail();
        if (!cancelled) {
          setUsageDetail(d);
        }
      } catch (e) {
        if (!cancelled) {
          setUsageDetailError(
            e instanceof Error ? e.message : String(e),
          );
        }
      } finally {
        if (!cancelled) {
          setUsageDetailLoading(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [pilot, settingsOpen, settingsTab]);

  useEffect(() => {
    void pilot.getAgentStatus().then(setAgentStateSnapshot);
    rlog.info('ui', 'App mounted');

    const unsubStatus = pilot.onAgentStatus(setAgentStateSnapshot);
    const unsubKill = pilot.onKillSwitchTriggered(() => {
      void pilot.getAgentStatus().then(setAgentStateSnapshot);
      setActiveTask(null);
    });

    const unsubEvents = pilot.onAgentEvent((e: AgentEvent) => {
      if (e.type === 'usage_updated') {
        setUsageFooter({
          sessionUsd: e.sessionUsd,
          todayUsd: e.todayUsd,
          monthUsd: e.monthUsd,
          dailyLimitUsd: e.dailyLimitUsd,
          monthlyLimitUsd: e.monthlyLimitUsd,
          dailyPercent: e.dailyPercent,
          monthlyPercent: e.monthlyPercent,
          nearCap: e.nearCap,
          overCap: e.overCap,
          overDailyCap: e.overDailyCap,
          overMonthlyCap: e.overMonthlyCap,
        });
        return;
      }
      if (e.type === 'action_awaiting_confirm') {
        setPendingActionConfirm(e);
        setActionConfirmReasonDraft('');
        if (e.autoApproveAfterSec != null && e.autoApproveAfterSec > 0) {
          setActionConfirmCountdown(e.autoApproveAfterSec);
        } else {
          setActionConfirmCountdown(null);
        }
        return;
      }
      if (e.type === 'killed' || e.type === 'agent_run_complete') {
        setPendingActionConfirm(null);
        setActionConfirmCountdown(null);
      }
      if (isViewingHistory) {
        return;
      }
      const at = Date.now();
      if (e.type === 'session_note') {
        appendChat({
          id: e.id,
          kind: 'status',
          text: e.text,
          tone: 'info',
          at,
        });
        return;
      }
      if (e.type === 'claude_responded') {
        appendChat({
          id: e.id,
          kind: 'assistant',
          text: e.summary,
          at,
        });
        return;
      }
      if (e.type === 'claude_thinking') {
        appendChat({
          id: e.id,
          kind: 'status',
          text: 'Pilot is thinking…',
          sub: e.preview?.slice(0, 200),
          tone: 'info',
          at,
        });
        return;
      }
      if (e.type === 'action_executed') {
        setChat((prev) => {
          const line: ChatItem = {
            id: e.id,
            kind: 'action',
            planId: e.planId,
            action: e.action,
            success: e.success,
            errorMessage: e.errorMessage,
            at,
          };
          return [...prev, line];
        });
        return;
      }
      if (e.type === 'screenshot_taken') {
        setChat((prev) => {
          for (let i = prev.length - 1; i >= 0; i -= 1) {
            const row = prev[i];
            if (row?.kind === 'action' && row.visionSequence == null) {
              const next = prev.slice();
              next[i] = {
                ...row,
                visionFilePath: e.filePath,
                visionSequence: e.sequence,
                visionAt: e.timestamp,
              };
              return next;
            }
          }
          return [
            ...prev,
            {
              id: e.id,
              kind: 'vision' as const,
              filePath: e.filePath,
              sequence: e.sequence,
              label: e.label,
              timestamp: e.timestamp,
              at: Date.now(),
            },
          ];
        });
        return;
      }
      if (e.type === 'killed') {
        appendChat({
          id: e.id,
          kind: 'status',
          text: 'Killed by user',
          sub: e.reason,
          tone: 'warn',
          at,
        });
        setActiveTask(null);
        return;
      }
      if (e.type === 'error') {
        appendChat({
          id: e.id,
          kind: 'status',
          text: e.message,
          sub: e.code,
          tone: 'err',
          at,
        });
        return;
      }
      if (e.type === 'agent_run_complete') {
        const r = e.result;
        const headline =
          r.status === 'completed'
            ? 'Task completed'
            : r.status === 'max_iterations'
              ? 'Stopped (max iterations)'
              : r.status === 'killed'
                ? 'Stopped (killed)'
                : r.status === 'error'
                  ? 'Run failed'
                  : 'Run ended';
        appendChat({
          id: e.id,
          kind: 'status',
          text: headline,
          sub: r.summary,
          tone:
            r.status === 'completed'
              ? 'ok'
              : r.status === 'error' || r.status === 'killed'
                ? 'err'
                : 'warn',
          at,
        });
        setActiveTask(null);
        return;
      }
    });

    return () => {
      unsubStatus();
      unsubKill();
      unsubEvents();
    };
  }, [pilot, appendChat, isViewingHistory]);

  const isAgentBusy = agentStatus === 'running' || agentStatus === 'paused';

  function runAgentWithTask(t: string) {
    setActiveTask(t);
    void pilot.runAgent(t).then((r) => {
      if (r.ok) {
        rlog.info('ui', 'agent run started: %s', r.sessionId);
        return;
      }
      if (r.error === 'daily_cap' || r.error === 'monthly_cap') {
        setRunError(r.error);
        setActiveTask(null);
        setCapBlockOpen(true);
        setCapBlockKind(r.error === 'daily_cap' ? 'daily' : 'monthly');
        pendingCapTaskRef.current = t;
        appendChat({
          id: crypto.randomUUID(),
          kind: 'status',
          text:
            r.error === 'daily_cap'
              ? 'Not started: daily spending cap reached. Use Override once in the dialog, or change caps in Settings.'
              : 'Not started: monthly spending cap reached. Use Override once in the dialog, or change caps in Settings.',
          tone: 'warn',
          at: Date.now(),
        });
        return;
      }
      setRunError(r.error);
      setActiveTask(null);
      appendChat({
        id: crypto.randomUUID(),
        kind: 'status',
        text: `Could not start: ${r.error}`,
        tone: 'err',
        at: Date.now(),
      });
    });
  }

  function send() {
    if (isViewingHistory) {
      return;
    }
    const t = draft.trim();
    if (!t || isAgentBusy) {
      return;
    }
    setRunError(null);
    setDraft('');
    appendChat({ id: crypto.randomUUID(), kind: 'user', text: t, at: Date.now() });
    runAgentWithTask(t);
  }

  return (
    <div
      className={cn(
        'flex flex-col bg-background text-foreground',
        embedded ? 'h-full w-full' : 'h-screen w-screen',
      )}
    >
      <header className="flex h-12 shrink-0 items-stretch border-b border-border bg-card/90">
        <div className="titlebar-no-drag flex min-w-0 items-center gap-2 px-3">
          <span className="text-sm font-semibold tracking-tight">Pilot</span>
          <div className="flex items-center gap-1.5">
            <span
              className={`size-2.5 shrink-0 rounded-full ${styles.dot}`}
              aria-hidden
            />
            <span
              className={cn('text-xs font-medium capitalize', styles.label)}
            >
              {agentStatus}
            </span>
          </div>
        </div>
        <div className="titlebar-drag min-h-0 min-w-0 flex-1" />
        <div className="titlebar-no-drag flex items-center gap-0.5 pr-1">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="gap-1 px-2 text-xs"
            aria-label="New conversation"
            onClick={() => {
              rlog.info('ui', 'new conversation');
              setIsViewingHistory(false);
              setChat([]);
              setActiveTask(null);
              setRunError(null);
              void pilot.newConversation();
              void pilot.getUsageSnapshot().then(setUsageFooter);
            }}
          >
            <MessageSquarePlus className="size-3.5" />
            <span className="hidden min-[400px]:inline">New</span>
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-8"
            aria-label="Session history"
            onClick={() => {
              setHistoryPanelOpen(true);
              void pilot.listRecentSessions().then((r) => {
                if (r.ok) {
                  setSessionList(r.items);
                }
              });
            }}
          >
            <History className="size-4" />
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-8"
            aria-label="Settings"
            onClick={() => {
              setCleanupMsg(null);
              setSettingsTab('general');
              setSettingsOpen(true);
              void pilot.getPilotSettings().then((s) => {
                setSaveScreenshots(s.saveScreenshots);
                setSettingsDailyCap(s.dailyCapUsd);
                setSettingsMonthlyCap(s.monthlyCapUsd);
                setSettingsActionConfirmSec(s.actionConfirmAutoApproveSec);
                setSettingsContextSubstrings(
                  s.actionConfirmContextSubstrings?.join('\n') ?? '',
                );
              });
            }}
          >
            <Settings className="size-4" />
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="text-xs"
            onClick={() => {
              rlog.info('ui', 'user clicked Reset to idle');
              void pilot.resetToIdle();
            }}
          >
            Reset
          </Button>
          <Button
            type="button"
            size="icon"
            variant="ghost"
            className="size-8"
            aria-label="Close window"
            onClick={() => {
              void pilot.hideToTray();
            }}
          >
            <span className="text-lg leading-none">×</span>
          </Button>
        </div>
      </header>

      {usageFooter?.nearCap && !usageFooter?.overCap ? (
        <div
          className="shrink-0 border-b border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-center text-[11px] text-amber-900 dark:text-amber-100"
          role="status"
        >
          Approaching a usage cap (about 80% of your daily or monthly limit). See Settings → Usage
          to review spend.
        </div>
      ) : null}

      {isViewingHistory ? (
        <div
          className="shrink-0 border-b border-sky-500/40 bg-sky-500/10 px-3 py-2"
          role="status"
        >
          <p className="text-center text-xs text-sky-950 dark:text-sky-100/95">
            Viewing a past session (read-only). Use Back to return to the live
            thread, or start a new conversation to clear the canvas.
          </p>
          <div className="mt-1 flex justify-center">
            <Button
              type="button"
              size="sm"
              variant="secondary"
              className="h-7 text-xs"
              onClick={() => {
                setIsViewingHistory(false);
              }}
            >
              Back to live chat
            </Button>
          </div>
        </div>
      ) : null}

      {historyPanelOpen ? (
        <button
          type="button"
          className="fixed inset-0 z-40 bg-background/50 backdrop-blur-[1px]"
          aria-label="Close history"
          onClick={() => {
            setHistoryPanelOpen(false);
          }}
        />
      ) : null}
      {historyPanelOpen ? (
        <div className="fixed inset-y-0 right-0 z-50 flex w-[min(100%,20rem)] flex-col border-l border-border bg-card shadow-lg">
          <div className="flex items-center justify-between border-b border-border px-2 py-2">
            <p className="px-1 text-sm font-medium">History</p>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="size-8"
              onClick={() => {
                setHistoryPanelOpen(false);
              }}
            >
              <X className="size-4" />
            </Button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {sessionList.length === 0 ? (
              <p className="p-2 text-center text-xs text-muted-foreground">
                No saved sessions yet.
              </p>
            ) : (
              <ul className="space-y-1.5">
                {sessionList.map((s) => (
                  <li key={s.sessionId}>
                    <button
                      type="button"
                      className="w-full rounded-md border border-border/60 bg-muted/20 px-2 py-2 text-left text-xs hover:bg-muted/50"
                      onClick={() => {
                        void pilot.loadSessionMessages(s.sessionId).then((r) => {
                          if (r.ok) {
                            setHistoryChat(persistedFileToChatItems(r.data));
                            setIsViewingHistory(true);
                            setHistoryPanelOpen(false);
                          } else {
                            rlog.info('ui', 'load session failed: %s', r.error);
                          }
                        });
                      }}
                    >
                      <span className="line-clamp-2 font-medium text-foreground/90">
                        {s.firstUserMessage || 'Untitled task'}
                      </span>
                      <span className="mt-0.5 block text-[10px] text-muted-foreground">
                        {new Date(s.updatedAt).toLocaleString()}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      ) : null}

      <ScrollArea
        data-main-chat-scroll
        className="min-h-0 flex-1 px-1"
      >
        <div className="mx-auto flex max-w-lg flex-col gap-3 px-1 py-2">
          {displayChat.length === 0 ? (
            <p className="px-1 py-4 text-center text-sm text-muted-foreground">
              Give Pilot a task below. The agent can see the screen and use the computer
              tool.
            </p>
          ) : null}
          {displayChat.map((m) => {
            if (m.kind === 'user') {
              return (
                <div key={m.id} className="flex justify-end">
                  <div className="max-w-[85%] rounded-2xl bg-zinc-700 px-3 py-2 text-left text-sm text-zinc-50 dark:bg-zinc-600/90">
                    {m.text}
                  </div>
                </div>
              );
            }
            if (m.kind === 'assistant') {
              return (
                <div key={m.id} className="flex justify-start">
                  <div className="max-w-[90%] rounded-2xl bg-muted/80 px-3 py-2 text-left text-sm text-foreground">
                    {m.text}
                  </div>
                </div>
              );
            }
            if (m.kind === 'action') {
              return (
                <ChatActionCard
                  key={m.id}
                  pilot={pilot}
                  item={m}
                  onOpenVision={openVision}
                />
              );
            }
            if (m.kind === 'vision') {
              return (
                <ChatVisionRow
                  key={m.id}
                  pilot={pilot}
                  item={m}
                  onOpenVision={openVision}
                />
              );
            }
            if (m.kind === 'status') {
              return (
                <div key={m.id} className="flex justify-center">
                  <div
                    className={cn(
                      'w-full max-w-md rounded-md border border-border/50 px-2.5 py-1.5 text-center text-[11px]',
                      m.tone === 'ok' && 'border-emerald-500/30 bg-emerald-500/5',
                      m.tone === 'err' && 'border-destructive/30 bg-destructive/5',
                      m.tone === 'warn' && 'border-amber-500/30 bg-amber-500/5',
                      m.tone === 'info' && 'bg-muted/30',
                    )}
                  >
                    {m.tone === 'info' && agentStatus === 'running' ? (
                      <Loader2 className="mb-0.5 inline size-3.5 animate-spin" />
                    ) : null}
                    <p className="text-muted-foreground">{m.text}</p>
                    {m.sub ? (
                      <p className="mt-1 max-h-40 overflow-y-auto whitespace-pre-wrap text-left text-[11px] text-foreground/80">
                        {m.sub}
                      </p>
                    ) : null}
                  </div>
                </div>
              );
            }
            return null;
          })}
          <div ref={bottomRef} className="h-px" />
        </div>
      </ScrollArea>

      {agentStatus === 'paused' ? (
        <div
          className="shrink-0 border-b border-amber-500/50 bg-amber-500/15 px-3 py-2 text-center text-xs text-amber-950 dark:text-amber-100"
          role="status"
        >
          Pilot is paused. Resume when ready, or stop to abandon this task.
        </div>
      ) : null}
      <Card className="shrink-0 rounded-none border-x-0 border-b-0 bg-card/40 py-0">
        <CardContent className="mx-auto max-w-lg space-y-1.5 px-2 pb-2 pt-2">
          {activeTask && !isViewingHistory ? (
            <div className="flex justify-center">
              <Badge
                variant="secondary"
                className="max-w-full truncate text-[10px] font-normal"
              >
                Active task: {activeTask}
              </Badge>
            </div>
          ) : null}
          {runError ? (
            <p className="text-center text-[10px] text-destructive">{runError}</p>
          ) : null}
          <div className="flex items-center justify-between gap-2 px-0.5">
            <span className="text-[10px] text-muted-foreground">Confirm actions</span>
            <Switch
              checked={actionConfirmOn}
              disabled={isViewingHistory}
              onCheckedChange={(c) => {
                const v = c === true;
                setActionConfirmOn(v);
                void pilot.setActionConfirmUserToggle(v);
              }}
              aria-label="Confirm each computer action before running"
            />
          </div>
          {pendingActionConfirm ? (
            <div className="space-y-2 rounded-lg border border-amber-500/50 bg-amber-500/10 p-2.5">
              <p className="text-[10px] font-medium text-amber-950 dark:text-amber-100">
                Pilot wants to:{' '}
                <span className="font-normal text-foreground">
                  {actionShortLabel(pendingActionConfirm.action)}
                </span>
              </p>
              {actionConfirmCountdown != null && actionConfirmCountdown > 0 ? (
                <p className="text-[10px] text-muted-foreground">
                  Auto-approves in {String(actionConfirmCountdown)}s (set to 0 in
                  Settings to disable)
                </p>
              ) : null}
              {pendingActionConfirm.autoApproveAfterSec == null ? (
                <p className="text-[10px] text-muted-foreground">
                  Auto-approve is off (set seconds in Settings to enable
                  countdown)
                </p>
              ) : null}
              <label className="block text-[10px] text-muted-foreground">
                Tell Pilot why (if rejecting)
                <Textarea
                  value={actionConfirmReasonDraft}
                  onChange={(ev) => {
                    setActionConfirmReasonDraft(ev.target.value);
                  }}
                  rows={2}
                  placeholder="e.g. wrong window — use the terminal on the right"
                  className="mt-0.5 min-h-14 text-xs"
                />
              </label>
              <div className="flex flex-wrap justify-end gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    const p = pendingActionConfirm;
                    if (!p) {
                      return;
                    }
                    void pilot
                      .respondToActionConfirm({
                        requestId: p.requestId,
                        approved: true,
                      })
                      .then((r) => {
                        if (r.ok) {
                          setPendingActionConfirm(null);
                          setActionConfirmReasonDraft('');
                          setActionConfirmCountdown(null);
                        }
                      });
                  }}
                >
                  Approve
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="destructive"
                  onClick={() => {
                    const p = pendingActionConfirm;
                    if (!p) {
                      return;
                    }
                    const reason = actionConfirmReasonDraft.trim() || undefined;
                    void pilot
                      .respondToActionConfirm({
                        requestId: p.requestId,
                        approved: false,
                        userReason: reason,
                      })
                      .then((r) => {
                        if (r.ok) {
                          setPendingActionConfirm(null);
                          setActionConfirmReasonDraft('');
                          setActionConfirmCountdown(null);
                        }
                      });
                  }}
                >
                  Reject
                </Button>
              </div>
            </div>
          ) : null}
          <div className="flex items-end gap-1.5">
            <Textarea
              value={draft}
              onChange={(ev) => {
                setDraft(ev.target.value);
              }}
              onKeyDown={(ev) => {
                if (ev.key === 'Enter' && !ev.shiftKey) {
                  ev.preventDefault();
                  send();
                }
              }}
              placeholder={
                isViewingHistory
                  ? 'Read-only — back to live chat to type'
                  : 'Ask Pilot to do something… (follow-ups use the same thread)'
              }
              disabled={isViewingHistory || agentStatus === 'running'}
              rows={1}
              className="min-h-10 max-h-[7.5rem] field-sizing-content resize-none overflow-y-auto py-2.5"
            />
            {isViewingHistory ? (
              <Button
                type="button"
                size="icon"
                className="size-9 shrink-0"
                disabled
                aria-label="Read-only"
              >
                <Send className="size-4" />
              </Button>
            ) : isAgentBusy ? (
              <div className="flex shrink-0 gap-1">
                {agentStatus === 'running' ? (
                  <Button
                    type="button"
                    size="icon"
                    className="size-9 shrink-0 bg-amber-500 text-amber-950 hover:bg-amber-600 dark:hover:bg-amber-500/90"
                    onClick={() => {
                      rlog.info('ui', 'user requested pause');
                      void pilot.requestAgentPause().then((r) => {
                        if (!r.ok) {
                          rlog.info('ui', 'pause: %s', r.error);
                        }
                      });
                    }}
                    aria-label="Pause agent"
                  >
                    <Pause className="size-4" />
                  </Button>
                ) : null}
                {agentStatus === 'paused' ? (
                  <Button
                    type="button"
                    size="icon"
                    className="size-9 shrink-0"
                    onClick={() => {
                      rlog.info('ui', 'user requested resume');
                      void pilot.requestAgentResume().then((r) => {
                        if (!r.ok) {
                          rlog.info('ui', 'resume: %s', r.error);
                        }
                      });
                    }}
                    aria-label="Resume agent"
                  >
                    <Play className="size-4" />
                  </Button>
                ) : null}
                <Button
                  type="button"
                  variant="destructive"
                  size="icon"
                  className="size-9 shrink-0"
                  onClick={() => {
                    rlog.info('ui', 'user requested stop (kill)');
                    void pilot.requestAgentStop();
                  }}
                  aria-label="Stop agent"
                >
                  <Square className="size-4" />
                </Button>
              </div>
            ) : (
              <Button
                type="button"
                size="icon"
                className="size-9 shrink-0"
                onClick={send}
                disabled={!draft.trim()}
                aria-label="Send"
              >
                <Send className="size-4" />
              </Button>
            )}
          </div>
          <p className="text-center text-[10px] leading-tight text-muted-foreground">
            {usageFooter
              ? `${formatUsageUsd(usageFooter.sessionUsd)} this session · ${formatUsageUsd(usageFooter.todayUsd)} today · ${formatUsageUsd(usageFooter.monthUsd)} this month`
              : '—'}
          </p>
          <p className="text-center text-[10px] text-muted-foreground">
            {PILOT_DEFAULT_MODEL} — Press Ctrl+Alt+Esc to stop
          </p>
        </CardContent>
      </Card>

      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent className="max-h-[min(90vh,720px)] max-w-sm overflow-y-auto sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Settings</DialogTitle>
          </DialogHeader>
          <div className="mb-3 flex gap-1 rounded-md border border-border/60 p-0.5">
            <Button
              type="button"
              size="sm"
              variant={settingsTab === 'general' ? 'default' : 'ghost'}
              className="flex-1"
              onClick={() => {
                setSettingsTab('general');
              }}
            >
              General
            </Button>
            <Button
              type="button"
              size="sm"
              variant={settingsTab === 'usage' ? 'default' : 'ghost'}
              className="flex-1"
              onClick={() => {
                setSettingsTab('usage');
              }}
            >
              Usage
            </Button>
          </div>
          {settingsTab === 'general' ? (
            <div className="space-y-4 text-sm">
              <div className="flex items-center justify-between gap-3">
                <span className="pr-2">Save screenshots</span>
                <Switch
                  checked={saveScreenshots}
                  onCheckedChange={(c) => {
                    const v = c === true;
                    setSaveScreenshots(v);
                    void pilot.setPilotSettings({ saveScreenshots: v });
                  }}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                When off, the agent still sees the screen in memory, but PNGs are not written to
                your Pilot sessions folder.
              </p>
              <div className="space-y-2 border-t border-border/60 pt-3">
                <p className="text-xs font-medium text-foreground">Spending soft caps (USD)</p>
                <div className="grid grid-cols-2 gap-2">
                  <label className="block space-y-1">
                    <span className="text-xs text-muted-foreground">Daily</span>
                    <Input
                      type="number"
                      min={0}
                      step={0.01}
                      value={String(settingsDailyCap)}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        if (Number.isFinite(v) && v >= 0) {
                          setSettingsDailyCap(v);
                          void pilot.setPilotSettings({ dailyCapUsd: v });
                        }
                      }}
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-xs text-muted-foreground">Monthly</span>
                    <Input
                      type="number"
                      min={0}
                      step={0.5}
                      value={String(settingsMonthlyCap)}
                      onChange={(e) => {
                        const v = parseFloat(e.target.value);
                        if (Number.isFinite(v) && v >= 0) {
                          setSettingsMonthlyCap(v);
                          void pilot.setPilotSettings({ monthlyCapUsd: v });
                        }
                      }}
                    />
                  </label>
                </div>
                <p className="text-xs text-muted-foreground">
                  At 80% of a cap, Pilot shows a header warning. New runs are blocked if you exceed
                  a cap until the next day or month (or a one-time override for the next run only).
                </p>
              </div>
              <div className="space-y-2 border-t border-border/60 pt-3">
                <p className="text-xs font-medium text-foreground">Action approval</p>
                <div className="space-y-1">
                  <span className="text-xs text-muted-foreground">Auto-approve after (seconds)</span>
                  <Input
                    type="number"
                    min={0}
                    step={1}
                    value={String(settingsActionConfirmSec)}
                    onChange={(e) => {
                      const v = parseInt(e.target.value, 10);
                      if (Number.isFinite(v) && v >= 0) {
                        setSettingsActionConfirmSec(v);
                        void pilot.setPilotSettings({
                          actionConfirmAutoApproveSec: v,
                        });
                      }
                    }}
                  />
                  <p className="text-xs text-muted-foreground">
                    When confirm mode is on, each action shows Approve / Reject. Set to 0 to disable
                    auto-approve (no countdown).
                  </p>
                </div>
                <label className="block space-y-1">
                  <span className="text-xs text-muted-foreground">
                    Always confirm in these contexts (window title / app, one per line)
                  </span>
                  <Textarea
                    value={settingsContextSubstrings}
                    onChange={(e) => {
                      const text = e.target.value;
                      setSettingsContextSubstrings(text);
                      const list = text
                        .split('\n')
                        .map((l) => l.trim())
                        .filter((l) => l.length > 0);
                      void pilot.setPilotSettings({
                        actionConfirmContextSubstrings: list,
                      });
                    }}
                    rows={4}
                    placeholder={'Inflowcare\nproduction\nAWS Console'}
                    className="min-h-20 text-xs"
                  />
                </label>
                <p className="text-xs text-muted-foreground">
                  If the foreground window matches, Pilot requires approval for every action, same
                  as turning on &quot;Confirm actions&quot; in the chat (you can still toggle off
                  later).
                </p>
              </div>
              <div className="space-y-2 border-t border-border/60 pt-3">
                <Button
                  type="button"
                  variant="secondary"
                  className="w-full"
                  onClick={() => {
                    setCleanupMsg(null);
                    void pilot.cleanupOldScreenshots().then((r) => {
                      setCleanupMsg(
                        r.errorMessage
                          ? `Deleted ${String(r.deleted)} file(s). ${r.errorMessage}`
                          : `Deleted ${String(r.deleted)} file(s) older than 7 days.`,
                      );
                    });
                  }}
                >
                  Cleanup
                </Button>
                {cleanupMsg ? (
                  <p className="text-xs text-muted-foreground">{cleanupMsg}</p>
                ) : null}
              </div>
              <div className="space-y-2 border-t border-border/60 pt-3">
                <Button
                  type="button"
                  variant="destructive"
                  className="w-full"
                  onClick={() => {
                    setClearAllConfirmOpen(true);
                  }}
                >
                  Clear all history…
                </Button>
                <p className="text-xs text-muted-foreground">
                  Remove every session folder (transcripts and screenshots) from disk. The current
                  in-memory conversation is also reset.
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-4 text-sm">
              {usageDetailLoading ? (
                <p className="text-xs text-muted-foreground">Loading usage…</p>
              ) : usageDetailError ? (
                <p className="text-xs text-destructive">{usageDetailError}</p>
              ) : usageDetail ? (
                <>
                  <p className="text-xs text-muted-foreground">Last 30 days (estimated cost)</p>
                  <div className="flex h-24 gap-0.5">
                    {(() => {
                      const bars = usageDetail.bars;
                      const m = Math.max(
                        0.01,
                        ...bars.map((b) => b.usd),
                      );
                      return bars.map((b) => {
                        const pct = (b.usd / m) * 100;
                        return (
                          <div
                            key={b.date}
                            className="group relative flex min-w-0 flex-1 flex-col justify-end"
                            title={`${b.date} — ${formatUsageUsd(b.usd)}`}
                          >
                            <div
                              className="w-full min-h-px rounded-t bg-primary/80"
                              style={{ height: `${pct}%` }}
                            />
                          </div>
                        );
                      });
                    })()}
                  </div>
                  <p className="text-xs font-medium text-foreground">Recent sessions</p>
                  <div className="max-h-56 space-y-1.5 overflow-y-auto pr-0.5 text-xs">
                    {usageDetail.recentSessions.length === 0 ? (
                      <p className="text-muted-foreground">No sessions recorded yet.</p>
                    ) : (
                      usageDetail.recentSessions.map((row) => (
                        <div
                          key={row.id}
                          className="flex items-start justify-between gap-2 border-b border-border/40 py-1"
                        >
                          <div className="min-w-0">
                            <p className="line-clamp-2 text-left">{row.task || '(no task)'}</p>
                            <p className="text-[10px] text-muted-foreground">
                              {row.started_at.slice(0, 19).replace('T', ' ')} — {row.status}
                            </p>
                          </div>
                          <span className="shrink-0 tabular-nums text-right">
                            {formatUsageUsd(row.cost_cents / 100)} · {row.actions_count} actions
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </>
              ) : null}
            </div>
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={capBlockOpen}
        onOpenChange={(o) => {
          setCapBlockOpen(o);
          if (!o) {
            pendingCapTaskRef.current = null;
          }
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Spending cap reached</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            {capBlockKind === 'daily'
              ? 'You are over your daily Pilot usage cap. New tasks stay blocked until tomorrow (UTC day roll) or you raise the cap in Settings — unless you use a one-time override for the next run only.'
              : 'You are over your monthly Pilot usage cap. New tasks stay blocked until next month or you raise the cap in Settings — unless you use a one-time override for the next run only.'}
          </p>
          <div className="flex flex-wrap justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setCapBlockOpen(false);
                pendingCapTaskRef.current = null;
              }}
            >
              Dismiss
            </Button>
            <Button
              type="button"
              onClick={() => {
                const t = pendingCapTaskRef.current;
                void (async () => {
                  await pilot.setUsageOverride();
                  setCapBlockOpen(false);
                  if (!t) {
                    return;
                  }
                  pendingCapTaskRef.current = null;
                  setActiveTask(t);
                  void pilot.runAgent(t).then((r) => {
                    if (r.ok) {
                      rlog.info('ui', 'agent run started after override: %s', r.sessionId);
                    } else {
                      setRunError(r.error);
                      setActiveTask(null);
                      if (r.error === 'daily_cap' || r.error === 'monthly_cap') {
                        setCapBlockOpen(true);
                        setCapBlockKind(
                          r.error === 'daily_cap' ? 'daily' : 'monthly',
                        );
                        pendingCapTaskRef.current = t;
                        return;
                      }
                      appendChat({
                        id: crypto.randomUUID(),
                        kind: 'status',
                        text: `Could not start: ${r.error}`,
                        tone: 'err',
                        at: Date.now(),
                      });
                    }
                  });
                })();
              }}
            >
              Override once and run
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={clearAllConfirmOpen} onOpenChange={setClearAllConfirmOpen}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Clear all history?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            This deletes all stored sessions (including <code className="text-xs">messages.json</code>{' '}
            and screenshots) under Pilot&apos;s data folder. This cannot be undone.
          </p>
          <div className="flex justify-end gap-2 pt-2">
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setClearAllConfirmOpen(false);
              }}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={clearAllWorking}
              onClick={() => {
                setClearAllWorking(true);
                void pilot.clearAllSessionHistory().then((r) => {
                  setClearAllWorking(false);
                  setClearAllConfirmOpen(false);
                  if (r.ok) {
                    setChat([]);
                    setHistoryChat([]);
                    setIsViewingHistory(false);
                    setSessionList([]);
                    void pilot.newConversation();
                  }
                });
              }}
            >
              {clearAllWorking ? 'Clearing…' : 'Delete everything'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {visionFilePath && visionAction ? (
        <VisionModal
          pilot={pilot}
          open={visionOpen}
          onOpenChange={setVisionOpen}
          filePath={visionFilePath}
          action={visionAction}
          timestamp={visionAt}
        />
      ) : null}
    </div>
  );
}

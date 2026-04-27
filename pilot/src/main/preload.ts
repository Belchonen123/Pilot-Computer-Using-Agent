import { contextBridge, ipcRenderer } from 'electron';

import {
  IPC_AGENT_EVENT,
  IPC_AGENT_STATUS,
  IPC_KILL_SWITCH,
  IPC_RENDERER_LOG,
} from '../shared/ipc-channels';
import type {
  PersistedSessionFileV1,
  SessionListItem,
} from '../shared/persisted-session';
import type { AgentEvent, AgentStateSnapshot } from '../shared/types';
import type { MainLogLevel } from '../shared/log-levels';
import type { AgentRunResult } from '../shared/agent-run';
import type { PilotCleanupResult, PilotSettings } from '../shared/pilot-settings';
import type { UsageDetailResponse, UsageFooterSnapshot } from '../shared/usage-snapshot';
import type { ApiPingResult } from '../shared/anthropic-ping';
import type { ExecutorTestKind, ExecutorTestResult } from '../shared/computer-action';
import type { UiScreenCaptureResult } from '../shared/screenshot-capture';

const AGENT_EVENT_TYPES: ReadonlySet<AgentEvent['type']> = new Set([
  'action_planned',
  'action_awaiting_confirm',
  'action_executed',
  'screenshot_taken',
  'claude_thinking',
  'claude_responded',
  'session_note',
  'error',
  'status_changed',
  'killed',
  'usage_updated',
  'agent_run_complete',
]);

function isAgentEvent(value: unknown): value is AgentEvent {
  if (!value || typeof value !== 'object') {
    return false;
  }
  const o = value as Record<string, unknown>;
  if (typeof o.id !== 'string' || typeof o.timestamp !== 'string') {
    return false;
  }
  if (
    typeof o.type === 'string' &&
    o.type === 'agent_run_complete' &&
    (typeof o.result !== 'object' || o.result == null)
  ) {
    return false;
  }
  if (
    typeof o.type === 'string' &&
    o.type === 'screenshot_taken' &&
    typeof (o as { sequence?: unknown }).sequence !== 'number'
  ) {
    return false;
  }
  if (typeof o.type === 'string' && o.type === 'usage_updated') {
    const u = o;
    const n = (k: string) => {
      const v = u[k];
      return typeof v === 'number' && Number.isFinite(v);
    };
    const b = (k: string) => typeof u[k] === 'boolean';
    if (
      !n('sessionUsd') ||
      !n('todayUsd') ||
      !n('monthUsd') ||
      !n('dailyLimitUsd') ||
      !n('monthlyLimitUsd') ||
      !n('dailyPercent') ||
      !n('monthlyPercent') ||
      !b('nearCap') ||
      !b('overCap') ||
      !b('overDailyCap') ||
      !b('overMonthlyCap')
    ) {
      return false;
    }
  }
  if (typeof o.type === 'string' && o.type === 'action_awaiting_confirm') {
    const u = o;
    if (typeof u.requestId !== 'string' || typeof u.planId !== 'string') {
      return false;
    }
    if (typeof u.toolUseId !== 'string' || u.action == null) {
      return false;
    }
    const aas = u.autoApproveAfterSec;
    if (aas != null && (typeof aas !== 'number' || !Number.isFinite(aas))) {
      return false;
    }
  }
  return (
    typeof o.type === 'string' && AGENT_EVENT_TYPES.has(o.type as AgentEvent['type'])
  );
}

function asAgentStateSnapshot(value: unknown): AgentStateSnapshot {
  if (!value || typeof value !== 'object') {
    throw new Error('Invalid agent state from main process');
  }
  const o = value as Record<string, unknown>;
  const status = o.status;
  const pausedAt = o.pausedAt;
  if (
    status !== 'idle' &&
    status !== 'running' &&
    status !== 'paused' &&
    status !== 'killed'
  ) {
    throw new Error('Invalid agent status from main process');
  }
  if (pausedAt === null) {
    return { status, pausedAt: null };
  }
  if (typeof pausedAt === 'string') {
    return { status, pausedAt };
  }
  throw new Error('Invalid agent pausedAt from main process');
}

contextBridge.exposeInMainWorld('pilot', {
  hideToTray: async (): Promise<void> => {
    await ipcRenderer.invoke('pilot:hide-to-tray');
  },
  getAgentStatus: async (): Promise<AgentStateSnapshot> => {
    const value: unknown = await ipcRenderer.invoke('pilot:get-agent-status');
    return asAgentStateSnapshot(value);
  },
  resetToIdle: async (): Promise<void> => {
    await ipcRenderer.invoke('pilot:reset-to-idle');
  },
  forwardRendererLog: async (
    level: MainLogLevel,
    scope: string,
    args: unknown[],
  ): Promise<void> => {
    await ipcRenderer.invoke(IPC_RENDERER_LOG, { level, scope, args });
  },
  testAnthropicConnection: (): Promise<ApiPingResult> =>
    ipcRenderer.invoke('pilot:anthropic-ping') as Promise<ApiPingResult>,
  runAgentTest: (task?: string): Promise<AgentRunResult> =>
    ipcRenderer.invoke('pilot:run-agent-test', task) as Promise<AgentRunResult>,
  runAgent: (
    task: string,
  ): Promise<
    { ok: true; sessionId: string } | { ok: false; error: string }
  > => ipcRenderer.invoke('pilot:run-agent', task) as Promise<
    { ok: true; sessionId: string } | { ok: false; error: string }
  >,
  triggerKill: async (): Promise<void> => {
    await ipcRenderer.invoke('pilot:trigger-kill');
  },
  requestAgentPause: (): Promise<
    { ok: true } | { ok: false; error: string }
  > => ipcRenderer.invoke('pilot:agent-pause') as Promise<
    { ok: true } | { ok: false; error: string }
  >,
  requestAgentResume: (): Promise<
    { ok: true } | { ok: false; error: string }
  > => ipcRenderer.invoke('pilot:agent-resume') as Promise<
    { ok: true } | { ok: false; error: string }
  >,
  requestAgentStop: async (): Promise<void> => {
    await ipcRenderer.invoke('pilot:agent-stop');
  },
  newConversation: (): Promise<{ ok: true }> =>
    ipcRenderer.invoke('pilot:new-conversation') as Promise<{ ok: true }>,
  listRecentSessions: (): Promise<{
    ok: true;
    items: SessionListItem[];
  }> =>
    ipcRenderer.invoke('pilot:list-recent-sessions') as Promise<{
      ok: true;
      items: SessionListItem[];
    }>,
  loadSessionMessages: (
    sessionId: string,
  ): Promise<
    | { ok: true; data: PersistedSessionFileV1 }
    | { ok: false; error: string }
  > =>
    ipcRenderer.invoke(
      'pilot:load-session-messages',
      sessionId,
    ) as Promise<
      | { ok: true; data: PersistedSessionFileV1 }
      | { ok: false; error: string }
    >,
  clearAllSessionHistory: (): Promise<
    { ok: true } | { ok: false; error: string }
  > => ipcRenderer.invoke('pilot:clear-all-session-history') as Promise<
    { ok: true } | { ok: false; error: string }
  >,
  readDebugScreenshot: (
    filename: string,
  ): Promise<{ ok: true; dataUrl: string } | { ok: false; dataUrl: null }> =>
    ipcRenderer.invoke('pilot:read-debug-screenshot', filename) as Promise<
      { ok: true; dataUrl: string } | { ok: false; dataUrl: null }
    >,
  readScreenshotFile: (
    absolutePath: string,
  ): Promise<{ ok: true; dataUrl: string } | { ok: false; dataUrl: null }> =>
    ipcRenderer.invoke('pilot:read-screenshot-file', absolutePath) as Promise<
      { ok: true; dataUrl: string } | { ok: false; dataUrl: null }
    >,
  getPilotSettings: (): Promise<PilotSettings> =>
    ipcRenderer.invoke('pilot:get-pilot-settings') as Promise<PilotSettings>,
  setPilotSettings: (patch: Partial<PilotSettings>): Promise<PilotSettings> =>
    ipcRenderer.invoke('pilot:set-pilot-settings', patch) as Promise<PilotSettings>,
  getUsageSnapshot: (): Promise<UsageFooterSnapshot> =>
    ipcRenderer.invoke('pilot:get-usage-snapshot') as Promise<UsageFooterSnapshot>,
  getUsageDetail: (): Promise<UsageDetailResponse> =>
    ipcRenderer.invoke('pilot:get-usage-detail') as Promise<UsageDetailResponse>,
  setActionConfirmUserToggle: (next: boolean): Promise<void> =>
    ipcRenderer.invoke(
      'pilot:set-action-confirm-user-toggle',
      next,
    ) as Promise<void>,
  getActionConfirmUserToggle: (): Promise<boolean> =>
    ipcRenderer.invoke(
      'pilot:get-action-confirm-user-toggle',
    ) as Promise<boolean>,
  respondToActionConfirm: (payload: {
    requestId: string;
    approved: boolean;
    userReason?: string;
  }): Promise<
    { ok: true } | { ok: false; error: string }
  > =>
    ipcRenderer.invoke('pilot:action-confirm-respond', payload) as Promise<{
      ok: true;
    } | { ok: false; error: string }>,
  setUsageOverride: (): Promise<void> =>
    ipcRenderer.invoke('pilot:set-usage-override') as Promise<void>,
  cleanupOldScreenshots: (): Promise<PilotCleanupResult> =>
    ipcRenderer.invoke('pilot:cleanup-old-screenshots') as Promise<PilotCleanupResult>,
  captureScreenshot: (): Promise<UiScreenCaptureResult> =>
    ipcRenderer.invoke('pilot:capture-screenshot') as Promise<UiScreenCaptureResult>,
  runExecutorTest: (kind: ExecutorTestKind): Promise<ExecutorTestResult> =>
    ipcRenderer.invoke('pilot:executor-test', kind) as Promise<ExecutorTestResult>,
  onAgentEvent: (cb: (event: AgentEvent) => void): (() => void) => {
    const handler = (_event: unknown, payload: unknown) => {
      if (isAgentEvent(payload)) {
        cb(payload);
      }
    };
    ipcRenderer.on(IPC_AGENT_EVENT, handler);
    return () => {
      ipcRenderer.removeListener(IPC_AGENT_EVENT, handler);
    };
  },
  emitTestAgentEvent: (): Promise<AgentEvent> =>
    ipcRenderer.invoke('pilot:emit-test-agent-event') as Promise<AgentEvent>,
  onAgentStatus: (cb: (snapshot: AgentStateSnapshot) => void): (() => void) => {
    const handler = (_event: unknown, payload: unknown) => {
      cb(asAgentStateSnapshot(payload));
    };
    ipcRenderer.on(IPC_AGENT_STATUS, handler);
    return () => {
      ipcRenderer.removeListener(IPC_AGENT_STATUS, handler);
    };
  },
  onKillSwitchTriggered: (cb: () => void): (() => void) => {
    const handler = () => {
      cb();
    };
    ipcRenderer.on(IPC_KILL_SWITCH, handler);
    return () => {
      ipcRenderer.removeListener(IPC_KILL_SWITCH, handler);
    };
  },
});

import type { AgentRunResult } from '../../shared/agent-run';
import type { ApiPingResult } from '../../shared/anthropic-ping';
import type { ExecutorTestResult } from '../../shared/computer-action';
import { DEFAULT_PILOT_SETTINGS } from '../../shared/pilot-settings';
import type { PilotSettings } from '../../shared/pilot-settings';
import { desktopSvgDataUrl } from '../../shared/replay/desktop-svg';
import { ReplayEngine } from '../../shared/replay/replay-engine';
import type {
  ReplayFixture,
  ReplayProgress,
  ReplayScheduler,
} from '../../shared/replay/replay-types';
import type {
  AgentEvent,
  AgentStateSnapshot,
  AgentStatus,
} from '../../shared/types';
import type { UsageFooterSnapshot } from '../../shared/usage-snapshot';
import type { PilotBridge } from '../pilot-types';

export type ReplayGuards = {
  /**
   * Times the window asked for something only the real app can do (move the
   * pointer, call the model). Each one was refused; none was forwarded.
   */
  refusedRealCalls: number;
};

export type ReplayBridge = {
  /** Stands in for the Electron preload bridge, so the normal window runs unchanged. */
  bridge: PilotBridge;
  start: () => { ok: true; sessionId: string } | { ok: false; error: string };
  stop: () => void;
  restart: () => void;
  getProgress: () => ReplayProgress;
  onProgress: (cb: (progress: ReplayProgress) => void) => () => void;
  getGuards: () => ReplayGuards;
};

export type ReplayBridgeOptions = {
  fixture: ReplayFixture;
  scheduler?: ReplayScheduler;
  stepDelayMs?: number;
  gapMs?: number;
};

const REFUSED = 'Replay mode: this needs the real desktop app and was not run.';

function toAgentStatus(p: ReplayProgress): AgentStatus {
  if (p.status === 'running') {
    return 'running';
  }
  if (p.status === 'paused') {
    return 'paused';
  }
  return 'idle';
}

function zeroUsage(settings: PilotSettings): UsageFooterSnapshot {
  return {
    sessionUsd: 0,
    todayUsd: 0,
    monthUsd: 0,
    dailyLimitUsd: settings.dailyCapUsd,
    monthlyLimitUsd: settings.monthlyCapUsd,
    dailyPercent: 0,
    monthlyPercent: 0,
    nearCap: false,
    overCap: false,
    overDailyCap: false,
    overMonthlyCap: false,
  };
}

/**
 * Build a {@link PilotBridge} that plays a recorded session instead of running
 * the agent. It lives entirely in the window: there is no main process behind
 * it, so there is nothing that could click, type, capture the screen or call a
 * model.
 */
export function createReplayBridge(opts: ReplayBridgeOptions): ReplayBridge {
  const eventListeners = new Set<(e: AgentEvent) => void>();
  const statusListeners = new Set<(s: AgentStateSnapshot) => void>();
  const progressListeners = new Set<(p: ReplayProgress) => void>();
  const screenshots = new Map<string, string>();
  const guards: ReplayGuards = { refusedRealCalls: 0 };
  let settings: PilotSettings = { ...DEFAULT_PILOT_SETTINGS };
  let confirmToggle = false;
  let lastStatus: AgentStatus = 'idle';
  let pausedAt: string | null = null;

  const emit = (e: AgentEvent): void => {
    for (const cb of [...eventListeners]) {
      cb(e);
    }
  };

  const snapshot = (): AgentStateSnapshot => ({ status: lastStatus, pausedAt });

  const engine = new ReplayEngine({
    fixture: opts.fixture,
    scheduler: opts.scheduler,
    stepDelayMs: opts.stepDelayMs,
    gapMs: opts.gapMs,
    emit,
    captureDesktop: (desktop, sequence, sessionId) => {
      const ref = `replay://${sessionId}/${String(sequence)}`;
      screenshots.set(ref, desktopSvgDataUrl(desktop));
      return ref;
    },
    onProgress: (p) => {
      const next = toAgentStatus(p);
      if (next !== lastStatus) {
        lastStatus = next;
        pausedAt = next === 'paused' ? new Date().toISOString() : null;
        const s = snapshot();
        for (const cb of [...statusListeners]) {
          cb(s);
        }
      }
      for (const cb of [...progressListeners]) {
        cb(p);
      }
    },
  });

  const refuse = (): void => {
    guards.refusedRealCalls += 1;
  };

  const bridge: PilotBridge = {
    hideToTray: () => Promise.resolve(),
    getAgentStatus: () => Promise.resolve(snapshot()),
    resetToIdle: () => {
      engine.reset();
      return Promise.resolve();
    },
    forwardRendererLog: () => Promise.resolve(),
    onAgentStatus: (cb) => {
      statusListeners.add(cb);
      return () => {
        statusListeners.delete(cb);
      };
    },
    onKillSwitchTriggered: () => () => undefined,
    testAnthropicConnection: (): Promise<ApiPingResult> => {
      refuse();
      return Promise.resolve({ ok: false, code: 'unknown', message: REFUSED });
    },
    runAgentTest: (): Promise<AgentRunResult> => {
      refuse();
      return Promise.resolve({
        sessionId: 'replay',
        status: 'error',
        summary: REFUSED,
        actionsTaken: 0,
        durationMs: 0,
        inputTokens: 0,
        outputTokens: 0,
        estimatedCostUsd: 0,
      });
    },
    // Whatever is typed, the recording is what plays: there is no agent here to read it.
    runAgent: () => Promise.resolve(engine.start()),
    triggerKill: () => {
      engine.stop();
      return Promise.resolve();
    },
    requestAgentPause: () => Promise.resolve(engine.pause()),
    requestAgentResume: () => Promise.resolve(engine.resume()),
    requestAgentStop: () => {
      engine.stop();
      return Promise.resolve();
    },
    newConversation: () => {
      engine.reset();
      return Promise.resolve({ ok: true });
    },
    listRecentSessions: () => Promise.resolve({ ok: true, items: [] }),
    loadSessionMessages: () =>
      Promise.resolve({ ok: false, error: 'Replay mode keeps no history.' }),
    clearAllSessionHistory: () => Promise.resolve({ ok: true }),
    readDebugScreenshot: () => Promise.resolve({ ok: false, dataUrl: null }),
    readScreenshotFile: (ref) => {
      const dataUrl = screenshots.get(ref);
      return Promise.resolve(
        dataUrl != null ? { ok: true, dataUrl } : { ok: false, dataUrl: null },
      );
    },
    getPilotSettings: () => Promise.resolve({ ...settings }),
    setPilotSettings: (patch) => {
      settings = { ...settings, ...patch };
      return Promise.resolve({ ...settings });
    },
    getUsageSnapshot: () => Promise.resolve(zeroUsage(settings)),
    getUsageDetail: () =>
      Promise.resolve({
        footer: zeroUsage(settings),
        bars: [],
        recentSessions: [],
      }),
    setActionConfirmUserToggle: (next) => {
      confirmToggle = next;
      return Promise.resolve();
    },
    getActionConfirmUserToggle: () => Promise.resolve(confirmToggle),
    respondToActionConfirm: () =>
      Promise.resolve({ ok: false, error: 'no_pending_action' }),
    setUsageOverride: () => Promise.resolve(),
    cleanupOldScreenshots: () => Promise.resolve({ deleted: 0 }),
    // A picture of the simulated desktop. The real screen is never captured.
    captureScreenshot: () => {
      const d = engine.getProgress().desktop;
      return Promise.resolve({
        dataUrl: desktopSvgDataUrl(d),
        takenAt: new Date().toISOString(),
        debugFilename: 'replay-simulated-desktop.svg',
        width: d.width,
        height: d.height,
        claudeMaxSide: Math.max(d.width, d.height),
      });
    },
    runExecutorTest: (): Promise<ExecutorTestResult> => {
      refuse();
      return Promise.resolve({ ok: false, reason: 'error', message: REFUSED });
    },
    onAgentEvent: (cb) => {
      eventListeners.add(cb);
      return () => {
        eventListeners.delete(cb);
      };
    },
    emitTestAgentEvent: () => {
      const e: AgentEvent = {
        type: 'claude_responded',
        id: globalThis.crypto.randomUUID(),
        summary: 'Test event from the replay bridge.',
        timestamp: new Date().toISOString(),
      };
      emit(e);
      return Promise.resolve(e);
    },
  };

  return {
    bridge,
    start: () => engine.start(),
    stop: () => {
      engine.stop();
    },
    restart: () => {
      engine.restart();
    },
    getProgress: () => engine.getProgress(),
    onProgress: (cb) => {
      progressListeners.add(cb);
      return () => {
        progressListeners.delete(cb);
      };
    },
    getGuards: () => ({ ...guards }),
  };
}

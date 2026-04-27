import fs from 'node:fs';
import path from 'node:path';
import {
  type IpcMainInvokeEvent,
  BrowserWindow,
  app,
  ipcMain,
  screen,
} from 'electron';

import { agentState } from './agent-state';
import {
  markPauseAtNextCheckpoint,
  signalResumeFromIpc,
} from './agent-pause';
import { log, registerRendererLogIpc } from './logger';
import { runAnthropicConnectionPing } from './services/anthropic-test';
import { resetAgentToIdle, triggerGlobalKillSwitch } from './kill-switch';
import { AgentSession, runAgentTest } from './services/agent';
import { emitTestAgentEvent } from './agent-bus';
import { KillSwitchTriggered, runExecutorSelfTest } from './services/executor';
import { getPilotSettings, setPilotSettings } from './services/pilot-settings';
import {
  getFooterSnapshot,
  getLast30DaysBars,
  listRecentUsageSessions,
} from './services/usage-db';
import {
  setUsageOverrideForNextAgentRun,
  takeUsageOverrideForAgentRun,
} from './services/usage-override';
import {
  getActionConfirmUserToggle,
  registerActionConfirmIpc,
  setActionConfirmUserToggle,
} from './services/action-confirm';
import { runUiScreenCaptureForRenderer } from './services/screenshot';
import {
  clearAllSessionsOnDisk,
  listRecentSessions,
  readSessionFile,
} from './services/session-messages-persistence';
import {
  deleteSessionPngsOlderThan,
  isPathUnderPilotSessions,
} from './services/session-screenshots';
import type { ApiPingResult } from '../shared/anthropic-ping';
import type { AgentRunResult } from '../shared/agent-run';
import type { ExecutorTestKind, ExecutorTestResult } from '../shared/computer-action';
import type { UiScreenCaptureResult } from '../shared/screenshot-capture';
import type {
  PilotCleanupResult,
  PilotSettings,
} from '../shared/pilot-settings';
import type { PersistedSessionFileV1, SessionListItem } from '../shared/persisted-session';
import type { UsageDetailResponse, UsageFooterSnapshot } from '../shared/usage-snapshot';
import type { AgentEvent, AgentStateSnapshot } from '../shared/types';

const WINDOW_WIDTH = 480;
const WINDOW_HEIGHT = 720;

let agentRunInFlight: Promise<void> | null = null;

/** One conversation = one `AgentSession` and id until the user starts a new one. */
let activeConversation: AgentSession | null = null;

let mainWindow: BrowserWindow | null = null;
let isQuitting = false;

/**
 * `true` when the app is really exiting. Prevents the main window "close" handler
 * from turning close into "hide" (tray).
 */
export function setIsQuitting(value: boolean): void {
  isQuitting = value;
}

function getDefaultBounds() {
  const { workArea } = screen.getPrimaryDisplay();
  return {
    x: workArea.x + workArea.width - WINDOW_WIDTH,
    y: workArea.y + workArea.height - WINDOW_HEIGHT,
    width: WINDOW_WIDTH,
    height: WINDOW_HEIGHT,
  };
}

function getTrayIconPath(): string {
  if (app.isPackaged) {
    return path.join(process.resourcesPath, 'assets', 'tray-icon.png');
  }
  return path.join(app.getAppPath(), 'assets', 'tray-icon.png');
}

export { getTrayIconPath };

function getOrCreateMainWindow(): BrowserWindow {
  /**
   * Re-register on every window access so IPC is never missing after partial
   * startup, dev HMR, or a previous failed `whenReady` path.
   */
  registerAllMainIpc();

  if (mainWindow) {
    return mainWindow;
  }

  const bounds = getDefaultBounds();
  const win = new BrowserWindow({
    ...bounds,
    show: false,
    frame: false,
    resizable: false,
    alwaysOnTop: true,
    title: 'Pilot',
    webPreferences: {
      preload: MAIN_WINDOW_PRELOAD_WEBPACK_ENTRY,
    },
  });

  void win.loadURL(MAIN_WINDOW_WEBPACK_ENTRY);

  log.scope('window').info('main BrowserWindow created');

  win.on('show', () => {
    log.scope('window').info('main window shown');
  });
  win.on('hide', () => {
    log.scope('window').info('main window hidden');
  });

  win.on('close', (event) => {
    if (isQuitting) {
      log.scope('window').info('main window closing (app quit)');
      return;
    }
    event.preventDefault();
    log.scope('window').info('main window close → hide to tray');
    win.hide();
  });

  win.on('closed', () => {
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  mainWindow = win;
  return win;
}

export function showMainWindow(): void {
  log.scope('window').info('showMainWindow()');
  const win = getOrCreateMainWindow();
  win.setBounds(getDefaultBounds());
  if (!win.isVisible()) {
    win.show();
  }
  win.focus();
}

export function hideMainWindow(): void {
  log.scope('window').info('hideMainWindow()');
  mainWindow?.hide();
}

type RunAgentIpcResult =
  | { ok: true; sessionId: string }
  | { ok: false; error: string };

function handlePilotRunAgent(
  _event: IpcMainInvokeEvent,
  task: unknown,
): Promise<RunAgentIpcResult> {
  if (typeof task !== 'string' || !task.trim()) {
    return Promise.resolve({ ok: false, error: 'invalid_task' });
  }
  if (agentRunInFlight) {
    return Promise.resolve({ ok: false, error: 'agent_busy' });
  }
  if (agentState.getStatus() === 'killed') {
    return Promise.resolve({ ok: false, error: 'killed' });
  }
  if (!takeUsageOverrideForAgentRun()) {
    const s = getPilotSettings();
    const snap = getFooterSnapshot(null, s.dailyCapUsd, s.monthlyCapUsd);
    if (snap.overCap) {
      return Promise.resolve({
        ok: false,
        error: snap.overDailyCap ? 'daily_cap' : 'monthly_cap',
      });
    }
  }
  if (!activeConversation) {
    activeConversation = new AgentSession({ onlyScreenshots: false });
  }
  const session = activeConversation;
  const taskStr = task;
  agentRunInFlight = session
    .runTask(taskStr)
    .then(() => {
      // result is emitted on bus via agent_run_complete
    })
    .finally(() => {
      agentRunInFlight = null;
    });
  return Promise.resolve({ ok: true, sessionId: session.id });
}

export function registerWindowIpc(): void {
  ipcMain.removeHandler('pilot:hide-to-tray');
  ipcMain.removeHandler('pilot:get-agent-status');
  ipcMain.removeHandler('pilot:reset-to-idle');
  ipcMain.removeHandler('pilot:anthropic-ping');
  ipcMain.removeHandler('pilot:capture-screenshot');
  ipcMain.removeHandler('pilot:executor-test');
  ipcMain.removeHandler('pilot:emit-test-agent-event');
  ipcMain.removeHandler('pilot:run-agent-test');
  ipcMain.removeHandler('pilot:run-agent');
  ipcMain.removeHandler('pilot:trigger-kill');
  ipcMain.removeHandler('pilot:agent-pause');
  ipcMain.removeHandler('pilot:agent-resume');
  ipcMain.removeHandler('pilot:agent-stop');
  ipcMain.removeHandler('pilot:read-debug-screenshot');
  ipcMain.removeHandler('pilot:read-screenshot-file');
  ipcMain.removeHandler('pilot:get-pilot-settings');
  ipcMain.removeHandler('pilot:set-pilot-settings');
  ipcMain.removeHandler('pilot:cleanup-old-screenshots');
  ipcMain.removeHandler('pilot:new-conversation');
  ipcMain.removeHandler('pilot:list-recent-sessions');
  ipcMain.removeHandler('pilot:load-session-messages');
  ipcMain.removeHandler('pilot:clear-all-session-history');
  ipcMain.removeHandler('pilot:get-usage-snapshot');
  ipcMain.removeHandler('pilot:get-usage-detail');
  ipcMain.removeHandler('pilot:set-usage-override');
  ipcMain.removeHandler('pilot:set-action-confirm-user-toggle');
  ipcMain.removeHandler('pilot:get-action-confirm-user-toggle');
  ipcMain.removeHandler('pilot:action-confirm-respond');

  registerActionConfirmIpc();

  ipcMain.handle('pilot:hide-to-tray', () => {
    hideMainWindow();
  });
  ipcMain.handle('pilot:get-agent-status', (): AgentStateSnapshot => {
    return agentState.getSnapshot();
  });
  ipcMain.handle('pilot:reset-to-idle', () => {
    resetAgentToIdle();
  });
  ipcMain.handle('pilot:anthropic-ping', async (): Promise<ApiPingResult> => {
    return runAnthropicConnectionPing();
  });
  ipcMain.handle(
    'pilot:capture-screenshot',
    async (): Promise<UiScreenCaptureResult> => {
      return runUiScreenCaptureForRenderer();
    },
  );
  ipcMain.handle(
    'pilot:executor-test',
    async (_e, kind: unknown): Promise<ExecutorTestResult> => {
      const allowed: readonly ExecutorTestKind[] = [
        'moveMouse',
        'clickLeft',
        'rightClick',
        'doubleClick',
        'typeText',
        'pressKey',
        'keyCombo',
        'scroll',
        'waitLong',
      ];
      if (typeof kind !== 'string' || !allowed.includes(kind as ExecutorTestKind)) {
        return {
          ok: false,
          reason: 'error',
          message: 'Invalid executor test kind',
        };
      }
      const testKind = kind as ExecutorTestKind;
      if (agentState.isKilled()) {
        return { ok: false, reason: 'already_killed' };
      }
      agentState.setStatus('running');
      try {
        await runExecutorSelfTest(testKind);
        return { ok: true };
      } catch (err) {
        if (err instanceof KillSwitchTriggered) {
          return { ok: false, reason: 'killed' };
        }
        return {
          ok: false,
          reason: 'error',
          message: err instanceof Error ? err.message : String(err),
        };
      } finally {
        const st = agentState.getStatus();
        if (st === 'running' || st === 'paused') {
          agentState.setStatus('idle');
        }
      }
    },
  );
  ipcMain.handle('pilot:emit-test-agent-event', (): AgentEvent => {
    return emitTestAgentEvent();
  });
  ipcMain.handle(
    'pilot:run-agent-test',
    async (_e, task: unknown): Promise<AgentRunResult> => {
      const t =
        typeof task === 'string' && task.trim().length > 0 ? task : undefined;
      return runAgentTest(t);
    },
  );
  ipcMain.handle('pilot:run-agent', handlePilotRunAgent);
  ipcMain.handle('pilot:new-conversation', (): { ok: true } => {
    activeConversation = null;
    return { ok: true };
  });
  ipcMain.handle('pilot:list-recent-sessions', (): { ok: true; items: SessionListItem[] } => {
    return { ok: true, items: listRecentSessions(20) };
  });
  ipcMain.handle(
    'pilot:load-session-messages',
    (
      _e,
      sessionId: unknown,
    ):
      | { ok: true; data: PersistedSessionFileV1 }
      | { ok: false; error: string } => {
      if (typeof sessionId !== 'string' || !sessionId.trim()) {
        return { ok: false, error: 'invalid' };
      }
      const data = readSessionFile(sessionId.trim());
      if (!data) {
        return { ok: false, error: 'not_found' };
      }
      return { ok: true, data };
    },
  );
  ipcMain.handle(
    'pilot:clear-all-session-history',
    (): { ok: true } | { ok: false; error: string } => {
      activeConversation = null;
      return clearAllSessionsOnDisk();
    },
  );
  ipcMain.handle('pilot:trigger-kill', () => {
    triggerGlobalKillSwitch();
  });
  ipcMain.handle(
    'pilot:agent-pause',
    (): { ok: true } | { ok: false; error: string } => {
      return markPauseAtNextCheckpoint();
    },
  );
  ipcMain.handle(
    'pilot:agent-resume',
    (): { ok: true } | { ok: false; error: string } => {
      if (agentState.getStatus() !== 'paused') {
        return { ok: false, error: 'not_paused' };
      }
      signalResumeFromIpc();
      return { ok: true };
    },
  );
  ipcMain.handle('pilot:agent-stop', () => {
    triggerGlobalKillSwitch();
  });
  ipcMain.handle(
    'pilot:read-debug-screenshot',
    (
      _e,
      name: unknown,
    ): { ok: true; dataUrl: string } | { ok: false; dataUrl: null } => {
      if (typeof name !== 'string' || /[\\/]/.test(name) || !/^[\w.-]+$/.test(name)) {
        return { ok: false, dataUrl: null };
      }
      const baseDir = path.join(app.getPath('appData'), 'pilot', 'debug');
      const fp = path.join(baseDir, name);
      const rel = path.relative(baseDir, path.resolve(fp));
      if (rel.startsWith('..') || path.isAbsolute(rel)) {
        return { ok: false, dataUrl: null };
      }
      if (!fs.existsSync(fp)) {
        return { ok: false, dataUrl: null };
      }
      const buf = fs.readFileSync(fp);
      return {
        ok: true,
        dataUrl: `data:image/png;base64,${buf.toString('base64')}`,
      };
    },
  );
  ipcMain.handle(
    'pilot:read-screenshot-file',
    (
      _e,
      absolutePath: unknown,
    ): { ok: true; dataUrl: string } | { ok: false; dataUrl: null } => {
      if (typeof absolutePath !== 'string' || !absolutePath) {
        return { ok: false, dataUrl: null };
      }
      if (!absolutePath.toLowerCase().endsWith('.png')) {
        return { ok: false, dataUrl: null };
      }
      if (!isPathUnderPilotSessions(absolutePath)) {
        return { ok: false, dataUrl: null };
      }
      if (!fs.existsSync(absolutePath)) {
        return { ok: false, dataUrl: null };
      }
      const buf = fs.readFileSync(absolutePath);
      return {
        ok: true,
        dataUrl: `data:image/png;base64,${buf.toString('base64')}`,
      };
    },
  );
  ipcMain.handle('pilot:get-pilot-settings', (): PilotSettings => {
    return getPilotSettings();
  });
  ipcMain.handle('pilot:set-pilot-settings', (_e, patch: unknown): PilotSettings => {
    if (!patch || typeof patch !== 'object') {
      return getPilotSettings();
    }
    const p = patch as {
      saveScreenshots?: unknown;
      dailyCapUsd?: unknown;
      monthlyCapUsd?: unknown;
      actionConfirmAutoApproveSec?: unknown;
      actionConfirmContextSubstrings?: unknown;
    };
    const out: Partial<PilotSettings> = {};
    if (typeof p.saveScreenshots === 'boolean') {
      out.saveScreenshots = p.saveScreenshots;
    }
    if (
      typeof p.dailyCapUsd === 'number' &&
      Number.isFinite(p.dailyCapUsd) &&
      p.dailyCapUsd >= 0
    ) {
      out.dailyCapUsd = p.dailyCapUsd;
    }
    if (
      typeof p.monthlyCapUsd === 'number' &&
      Number.isFinite(p.monthlyCapUsd) &&
      p.monthlyCapUsd >= 0
    ) {
      out.monthlyCapUsd = p.monthlyCapUsd;
    }
    if (
      typeof p.actionConfirmAutoApproveSec === 'number' &&
      Number.isFinite(p.actionConfirmAutoApproveSec) &&
      p.actionConfirmAutoApproveSec >= 0
    ) {
      out.actionConfirmAutoApproveSec = p.actionConfirmAutoApproveSec;
    }
    if (Array.isArray(p.actionConfirmContextSubstrings)) {
      out.actionConfirmContextSubstrings = p.actionConfirmContextSubstrings
        .map((s) => (typeof s === 'string' ? s.trim() : ''))
        .filter((s) => s.length > 0);
    }
    return setPilotSettings(out);
  });
  ipcMain.handle('pilot:set-action-confirm-user-toggle', (_e, raw: unknown) => {
    if (raw !== true && raw !== false) {
      return;
    }
    setActionConfirmUserToggle(raw);
  });
  ipcMain.handle('pilot:get-action-confirm-user-toggle', (): boolean => {
    return getActionConfirmUserToggle();
  });
  ipcMain.handle('pilot:get-usage-snapshot', (): UsageFooterSnapshot => {
    const s = getPilotSettings();
    return getFooterSnapshot(
      activeConversation?.id ?? null,
      s.dailyCapUsd,
      s.monthlyCapUsd,
    );
  });
  ipcMain.handle('pilot:get-usage-detail', (): UsageDetailResponse => {
    const s = getPilotSettings();
    return {
      footer: getFooterSnapshot(
        activeConversation?.id ?? null,
        s.dailyCapUsd,
        s.monthlyCapUsd,
      ),
      bars: getLast30DaysBars(),
      recentSessions: listRecentUsageSessions(30),
    };
  });
  ipcMain.handle('pilot:set-usage-override', () => {
    setUsageOverrideForNextAgentRun();
  });
  ipcMain.handle('pilot:cleanup-old-screenshots', (): PilotCleanupResult => {
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    const { deleted, errorMessage } = deleteSessionPngsOlderThan(sevenDaysMs);
    return { deleted, errorMessage };
  });
}

/** Renderer log IPC + window/command IPC (idempotent: removeHandler + handle). */
export function registerAllMainIpc(): void {
  registerRendererLogIpc();
  registerWindowIpc();
}

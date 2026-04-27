import type { AgentRunResult } from '../shared/agent-run';
import type { PilotCleanupResult, PilotSettings } from '../shared/pilot-settings';
import type { UsageDetailResponse, UsageFooterSnapshot } from '../shared/usage-snapshot';
import type { ApiPingResult } from '../shared/anthropic-ping';
import type { ExecutorTestKind, ExecutorTestResult } from '../shared/computer-action';
import type { UiScreenCaptureResult } from '../shared/screenshot-capture';
import type { PersistedSessionFileV1, SessionListItem } from '../shared/persisted-session';
import type { AgentEvent, AgentStateSnapshot } from '../shared/types';
import type { MainLogLevel } from '../shared/log-levels';

/** API exposed from `preload.ts` into the renderer (Electron only). */
export type PilotBridge = {
  hideToTray: () => Promise<void>;
  getAgentStatus: () => Promise<AgentStateSnapshot>;
  resetToIdle: () => Promise<void>;
  forwardRendererLog: (
    level: MainLogLevel,
    scope: string,
    args: unknown[],
  ) => Promise<void>;
  onAgentStatus: (cb: (snapshot: AgentStateSnapshot) => void) => () => void;
  onKillSwitchTriggered: (cb: () => void) => () => void;
  testAnthropicConnection: () => Promise<ApiPingResult>;
  /** Computer-use agent loop (beta API + screenshot + executor). */
  runAgentTest: (task?: string) => Promise<AgentRunResult>;
  runAgent: (
    task: string,
  ) => Promise<
    { ok: true; sessionId: string } | { ok: false; error: string }
  >;
  triggerKill: () => Promise<void>;
  requestAgentPause: () => Promise<
    { ok: true } | { ok: false; error: string }
  >;
  requestAgentResume: () => Promise<
    { ok: true } | { ok: false; error: string }
  >;
  requestAgentStop: () => Promise<void>;
  newConversation: () => Promise<{ ok: true }>;
  listRecentSessions: () => Promise<{ ok: true; items: SessionListItem[] }>;
  loadSessionMessages: (
    sessionId: string,
  ) => Promise<
    { ok: true; data: PersistedSessionFileV1 } | { ok: false; error: string }
  >;
  clearAllSessionHistory: () => Promise<
    { ok: true } | { ok: false; error: string }
  >;
  readDebugScreenshot: (
    filename: string,
  ) => Promise<{ ok: true; dataUrl: string } | { ok: false; dataUrl: null }>;
  readScreenshotFile: (
    absolutePath: string,
  ) => Promise<{ ok: true; dataUrl: string } | { ok: false; dataUrl: null }>;
  getPilotSettings: () => Promise<PilotSettings>;
  setPilotSettings: (patch: Partial<PilotSettings>) => Promise<PilotSettings>;
  getUsageSnapshot: () => Promise<UsageFooterSnapshot>;
  getUsageDetail: () => Promise<UsageDetailResponse>;
  setActionConfirmUserToggle: (next: boolean) => Promise<void>;
  getActionConfirmUserToggle: () => Promise<boolean>;
  respondToActionConfirm: (payload: {
    requestId: string;
    approved: boolean;
    userReason?: string;
  }) => Promise<
    { ok: true } | { ok: false; error: string }
  >;
  setUsageOverride: () => Promise<void>;
  cleanupOldScreenshots: () => Promise<PilotCleanupResult>;
  captureScreenshot: () => Promise<UiScreenCaptureResult>;
  runExecutorTest: (kind: ExecutorTestKind) => Promise<ExecutorTestResult>;
  onAgentEvent: (cb: (event: AgentEvent) => void) => () => void;
  emitTestAgentEvent: () => Promise<AgentEvent>;
};

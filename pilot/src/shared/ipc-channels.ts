/** Main → renderer: current {@link import("./types").AgentStateSnapshot} (see `onAgentStateChange` in main). */
export const IPC_AGENT_STATUS = 'pilot:agent-status' as const;

/** Main → renderer: global kill hotkey or equivalent was triggered. */
export const IPC_KILL_SWITCH = 'pilot:kill-switch-triggered' as const;

/** Renderer → main: structured log lines (sanitized in main before write). */
export const IPC_RENDERER_LOG = 'pilot:renderer-log' as const;

/** Main → renderer: {@link AgentEvent} from the agent bus. */
export const IPC_AGENT_EVENT = 'pilot:agent-event' as const;

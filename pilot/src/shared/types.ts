import type { AgentRunResult } from './agent-run';
import type { UsageFooterSnapshot } from './usage-snapshot';

/**
 * Cross-process (main ↔ renderer) types. Computer-use shapes follow:
 * @see https://docs.anthropic.com/en/docs/agents-and-tools/tool-use/computer-use-tool
 *
 * The `computer` tool’s tool_use `input` object uses the **`action`** string field
 * (e.g. `"left_click"`, `"type"`) as the kind discriminator, not `type`.
 */

// --- Agent process / UI ---------------------------------------------------

export type AgentStatus = 'idle' | 'running' | 'paused' | 'killed';

/** Main process agent state broadcast to the renderer (status + pause metadata). */
export type AgentStateSnapshot = {
  status: AgentStatus;
  /** ISO-8601 timestamp when `status === 'paused'`; otherwise `null`. */
  pausedAt: string | null;
};

export type MessageRole = 'user' | 'assistant';

/**
 * A tool_use block (Messages API: `type: "tool_use"`).
 * `input` is the tool-specific payload; for `name: "computer"`, it is a {@link Action}.
 * @see https://docs.anthropic.com/en/api/messages
 */
export type ToolUseBlock = {
  type: 'tool_use';
  id: string;
  name: string;
  /**
   * Opaque in the general case; the built-in `computer` tool input matches {@link Action}.
   */
  input: unknown;
};

/**
 * A tool_result block returned to the model after executing a tool use.
 * @see https://docs.anthropic.com/en/api/messages
 */
export type ToolResultBlock = {
  type: 'tool_result';
  tool_use_id: string;
  /** Text, or structured (e.g. image blocks) — matches API flexibility. */
  content: string | unknown[] | null;
  is_error?: boolean;
};

/**
 * A single user or assistant turn in the session transcript.
 * `content` can be a plain string (simple prompts) or API-style content blocks.
 */
export type ChatContentBlock =
  | ToolUseBlock
  | ToolResultBlock
  | { type: 'text'; text: string }
  | { type: 'thinking'; text?: string }
  | { type: 'redacted_thinking' };

export type AgentMessage = {
  role: MessageRole;
  /** Plain text or ordered blocks, mirroring the Messages API shape. */
  content: string | ChatContentBlock[];
  /** When this message was created or last updated (ISO-8601). */
  timestamp: string;
};

/**
 * Computer use tool: discriminated union on **`action`** (Anthropic’s field name).
 * Covers basic + `computer_20250124` + `computer_20251124` (e.g. `zoom`).
 */
export type Action =
  | { action: 'screenshot' }
  | { action: 'left_click'; coordinate: [number, number]; text?: string }
  | { action: 'right_click'; coordinate: [number, number]; text?: string }
  | { action: 'middle_click'; coordinate: [number, number]; text?: string }
  | { action: 'double_click'; coordinate: [number, number]; text?: string }
  | { action: 'triple_click'; coordinate: [number, number]; text?: string }
  | { action: 'mouse_move'; coordinate: [number, number] }
  | { action: 'type'; text: string }
  | { action: 'key'; text: string }
  | {
      action: 'scroll';
      coordinate: [number, number];
      scroll_direction: 'up' | 'down' | 'left' | 'right';
      scroll_amount: number;
      text?: string;
    }
  | {
      action: 'left_click_drag';
      start_coordinate: [number, number];
      coordinate: [number, number];
    }
  | { action: 'left_mouse_down'; coordinate: [number, number] }
  | { action: 'left_mouse_up'; coordinate: [number, number] }
  /** `duration` in seconds. */
  | { action: 'hold_key'; text: string; duration: number }
  /** `duration` in seconds. */
  | { action: 'wait'; duration: number }
  /**
   * `computer_20251124` with `enable_zoom: true` on the tool. Region: [x1, y1, x2, y2].
   */
  | { action: 'zoom'; region: [number, number, number, number] };

/** Snapshot of an agent session (UI + future agent loop). */
export type AgentSessionSnapshot = {
  id: string;
  status: AgentStatus;
  messages: AgentMessage[];
  /**
   * References to captured screenshots in this session (paths or client-side ids only; never base64 in this model).
   */
  screenshots: { id: string; createdAt: string; label?: string }[];
  /** Subset of computer actions the agent has committed to executing (for auditing). */
  actionsTaken: Action[];
};

// --- In-app event bus (main → renderer and internal subscribers) -------

/**
 * All agent/UI timeline events. Used by the agent bus and the Timeline panel.
 */
export type AgentEvent =
  | {
      type: 'action_planned';
      id: string;
      planId: string;
      action: Action;
      timestamp: string;
    }
  | {
      type: 'action_awaiting_confirm';
      id: string;
      requestId: string;
      planId: string;
      action: Action;
      toolUseId: string;
      /** `null` when auto-approve is off (settings). */
      autoApproveAfterSec: number | null;
      timestamp: string;
    }
  | {
      type: 'action_executed';
      id: string;
      planId: string;
      action: Action;
      success: boolean;
      errorMessage?: string;
      timestamp: string;
    }
  | {
      type: 'screenshot_taken';
      id: string;
      label?: string;
      /**
       * Absolute path to a PNG in `%APPDATA%/pilot/sessions/<sessionId>/screenshots/NNN.png`
       * when the user has “Save screenshots” enabled; otherwise omitted.
       */
      filePath?: string;
      /** 1-based index within this agent run (matches filename). */
      sequence: number;
      timestamp: string;
    }
  | {
      type: 'claude_thinking';
      id: string;
      /** Opaque or truncated; never log secrets at info level. */
      preview: string;
      timestamp: string;
    }
  | {
      type: 'claude_responded';
      id: string;
      /** Short summary, not full completion text, unless you intend to show it. */
      summary: string;
      timestamp: string;
    }
  | {
      type: 'session_note';
      id: string;
      text: string;
      timestamp: string;
    }
  | {
      type: 'error';
      id: string;
      code?: string;
      message: string;
      timestamp: string;
    }
  | {
      type: 'status_changed';
      id: string;
      status: AgentStatus;
      previous?: AgentStatus;
      timestamp: string;
    }
  | { type: 'killed'; id: string; reason?: string; timestamp: string }
  | ({
      type: 'usage_updated';
      id: string;
      timestamp: string;
    } & UsageFooterSnapshot)
  | {
      type: 'agent_run_complete';
      id: string;
      result: AgentRunResult;
      timestamp: string;
    };

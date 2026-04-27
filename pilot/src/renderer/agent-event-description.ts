import type { Action, AgentEvent } from '../shared/types';

function actionSummary(a: Action): string {
  switch (a.action) {
    case 'screenshot':
      return 'screenshot';
    case 'type':
      return `type text (${a.text.length} chars)`;
    case 'key':
      return `key: ${a.text}`;
    case 'wait':
      return `wait ${a.duration}s`;
    case 'mouse_move':
      return `move to [${a.coordinate[0]}, ${a.coordinate[1]}]`;
    case 'scroll':
      return `scroll ${a.scroll_direction} ×${a.scroll_amount}`;
    case 'left_click':
      return `left click [${a.coordinate[0]}, ${a.coordinate[1]}]`;
    case 'right_click':
      return `right click [${a.coordinate[0]}, ${a.coordinate[1]}]`;
    case 'double_click':
      return `double click [${a.coordinate[0]}, ${a.coordinate[1]}]`;
    case 'middle_click':
      return `middle click [${a.coordinate[0]}, ${a.coordinate[1]}]`;
    case 'triple_click':
      return `triple click [${a.coordinate[0]}, ${a.coordinate[1]}]`;
    case 'left_click_drag':
      return 'left click drag';
    case 'left_mouse_down':
      return 'left mouse down';
    case 'left_mouse_up':
      return 'left mouse up';
    case 'hold_key':
      return `hold_key ${a.duration}s`;
    case 'zoom':
      return 'zoom region';
    default: {
      const _n: never = a;
      return String(_n);
    }
  }
}

/** Short line for the Timeline list (no large payloads). */
export function formatAgentEventDescription(e: AgentEvent): string {
  switch (e.type) {
    case 'action_planned':
      return `Planned: ${actionSummary(e.action)} (plan ${e.planId})`;
    case 'action_awaiting_confirm':
      return 'Awaiting your approval for a computer action';
    case 'action_executed': {
      const err = e.success ? 'ok' : `failed${e.errorMessage ? `: ${e.errorMessage}` : ''}`;
      return `Executed: ${actionSummary(e.action)} — ${err}`;
    }
    case 'screenshot_taken': {
      const p = e.filePath ? e.filePath : 'not saved to disk';
      return e.label
        ? `Screenshot #${String(e.sequence)} (${e.label}): ${p}`
        : `Screenshot #${String(e.sequence)}: ${p}`;
    }
    case 'claude_thinking':
      return e.preview ? `Thinking: ${e.preview}` : 'Thinking';
    case 'claude_responded':
      return e.summary;
    case 'session_note':
      return e.text;
    case 'error':
      return e.code
        ? `Error [${e.code}]: ${e.message}`
        : `Error: ${e.message}`;
    case 'status_changed':
      return e.previous
        ? `Status: ${e.previous} → ${e.status}`
        : `Status: ${e.status}`;
    case 'killed':
      return e.reason ? `Killed: ${e.reason}` : 'Killed';
    case 'usage_updated':
      return 'Usage and cost updated';
    case 'agent_run_complete': {
      const s = e.result;
      return `Run ${s.status}: ${s.summary}`;
    }
    default: {
      const _u: never = e;
      return String(_u);
    }
  }
}

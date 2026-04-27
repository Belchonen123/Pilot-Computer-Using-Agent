/**
 * @deprecated import {@link Action} from `./types` — the canonical name is `Action` (`action` field, Anthropic schema).
 */
export type { Action as ComputerAction, Action } from './types';

/** What the "Test Executor" panel sends to main (hardcoded tests per control). */
export type ExecutorTestKind =
  | 'moveMouse'
  | 'clickLeft'
  | 'rightClick'
  | 'doubleClick'
  | 'typeText'
  | 'pressKey'
  | 'keyCombo'
  | 'scroll'
  | 'waitLong';

export type ExecutorTestResult =
  | { ok: true }
  | { ok: false; reason: 'killed' }
  | { ok: false; reason: 'error'; message: string }
  | { ok: false; reason: 'already_killed' };

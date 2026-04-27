import { globalShortcut } from 'electron';

import { triggerGlobalKillSwitch } from './kill-switch';
import { log } from './logger';

const DEFAULT_KILL_SWITCH = 'Control+Alt+Escape';

/**
 * Binds a global hotkey to the **kill switch** (default: Control+Alt+Escape).
 * Uses `PILOT_KILL_SWITCH` from the environment (see `.env.example`).
 * This does not quit the app — it cancels in-flight work and sets agent status to `killed`.
 */
export function registerGlobalHotkeys(): void {
  const fromEnv = process.env.PILOT_KILL_SWITCH;
  const accelerator = fromEnv && fromEnv.length > 0 ? fromEnv : DEFAULT_KILL_SWITCH;
  const success = globalShortcut.register(accelerator, () => {
    triggerGlobalKillSwitch();
  });
  if (success) {
    log
      .scope('hotkey')
      .info('registered global kill-switch: %s', accelerator);
  } else {
    log
      .scope('hotkey')
      .error('failed to register global kill-switch: %s', accelerator);
  }
}

export function unregisterGlobalHotkeys(): void {
  globalShortcut.unregisterAll();
}

import { Notification } from 'electron';

import { agentState } from './agent-state';
import { abortAllAnthropicRequests } from './anthropic-abort';
import { log } from './logger';
import { broadcastAgentState, broadcastKillSwitchTriggered } from './ipc-broadcast';
import { clearPauseRequest } from './agent-pause';

/**
 * Global emergency stop: OS hotkey, safe to call before the agent layer exists.
 */
export function triggerGlobalKillSwitch(): void {
  log.scope('kill-switch').info('global kill switch triggered');
  abortAllAnthropicRequests();
  clearPauseRequest();

  const wasAlreadyKilled = agentState.getStatus() === 'killed';
  if (!wasAlreadyKilled) {
    agentState.setStatus('killed');
  }
  broadcastKillSwitchTriggered();
  if (wasAlreadyKilled) {
    broadcastAgentState(agentState.getSnapshot());
  }

  if (Notification.isSupported()) {
    new Notification({ title: 'Pilot', body: 'Pilot stopped.' }).show();
  } else {
    console.warn('[pilot] System notifications are not available.');
  }
}

/**
 * Stops in-flight work and returns status to `idle` (tray, renderer, or future APIs).
 */
export function resetAgentToIdle(): void {
  log.scope('kill-switch').info('reset agent to idle (manual or IPC)');
  abortAllAnthropicRequests();
  clearPauseRequest();
  agentState.reset();
}

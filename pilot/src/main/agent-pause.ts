import { EventEmitter } from 'node:events';

import { agentState } from './agent-state';

const RESUME = 'resume';

const resumeBus = new EventEmitter();

let pauseRequested = false;

/**
 * When the user asks to pause, the agent loop will enter the paused state at the next
 * checkpoint (before the next Anthropic `messages.create` call).
 */
export function markPauseAtNextCheckpoint():
  | { ok: true }
  | { ok: false; error: string } {
  if (agentState.getStatus() === 'paused') {
    return { ok: true };
  }
  if (agentState.getStatus() !== 'running') {
    return { ok: false, error: 'not_running' };
  }
  pauseRequested = true;
  return { ok: true };
}

export function consumePauseRequest(): boolean {
  if (!pauseRequested) {
    return false;
  }
  pauseRequested = false;
  return true;
}

export function clearPauseRequest(): void {
  pauseRequested = false;
}

/**
 * Called from IPC when the user clicks Resume. The blocked agent loop can then
 * continue after `agentState.resumeToRunning()`.
 */
export function signalResumeFromIpc(): void {
  resumeBus.emit(RESUME);
}

/**
 * Resolves when resume is signalled, or the session must end early (kill / reset to idle).
 */
export function waitUntilResumedOrKilled():
  Promise<'resume' | 'killed' | 'aborted'> {
  if (agentState.isKilled()) {
    return Promise.resolve('killed');
  }
  return new Promise((resolve) => {
    let settled = false;
    const onResume = (): void => {
      if (settled) {
        return;
      }
      settled = true;
      clearInterval(tick);
      resumeBus.removeListener(RESUME, onResume);
      resolve('resume');
    };
    const tick = setInterval(() => {
      if (settled) {
        return;
      }
      if (agentState.isKilled()) {
        settled = true;
        clearInterval(tick);
        resumeBus.removeListener(RESUME, onResume);
        resolve('killed');
        return;
      }
      if (agentState.getStatus() === 'idle') {
        settled = true;
        clearInterval(tick);
        resumeBus.removeListener(RESUME, onResume);
        resolve('aborted');
      }
    }, 100);
    resumeBus.on(RESUME, onResume);
  });
}

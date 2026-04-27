import { EventEmitter } from 'node:events';
import { randomUUID } from 'node:crypto';

import { IPC_AGENT_EVENT } from '../shared/ipc-channels';
import type { AgentEvent } from '../shared/types';

import { sendToAllRenderers } from './ipc-broadcast';

const ee = new EventEmitter();

/**
 * Internal pub/sub for the main process (agent loop, executor, etc.).
 * Every `emitAgentEvent` also pushes to all renderer windows over IPC.
 */
export function onAgentEvent(
  listener: (event: AgentEvent) => void,
): () => void {
  ee.on('event', listener);
  return () => {
    ee.off('event', listener);
  };
}

/**
 * Emit a session event: main listeners + renderer `pilot.onAgentEvent`.
 */
export function emitAgentEvent(event: AgentEvent): void {
  ee.emit('event', event);
  sendToAllRenderers(IPC_AGENT_EVENT, event);
}

export function emitTestAgentEvent(): AgentEvent {
  const e: AgentEvent = {
    type: 'claude_responded',
    id: randomUUID(),
    summary: 'Test event (synthetic) — bus → IPC → renderer is wired.',
    timestamp: new Date().toISOString(),
  };
  emitAgentEvent(e);
  return e;
}

import { EventEmitter } from 'node:events';

import { log } from './logger';
import type { AgentStateSnapshot, AgentStatus } from '../shared/types';

const CHANGE_EVENT = 'change';

class AgentStateManager extends EventEmitter {
  private status: AgentStatus = 'idle';
  private pausedAt: string | null = null;

  getSnapshot(): AgentStateSnapshot {
    return { status: this.status, pausedAt: this.pausedAt };
  }

  getStatus(): AgentStatus {
    return this.status;
  }

  getPausedAt(): string | null {
    return this.pausedAt;
  }

  /**
   * Use `enterPaused` / `resumeToRunning` for the running ↔ paused transitions.
   * Passing `paused` here is not allowed to avoid an inconsistent `pausedAt`.
   */
  setStatus(next: AgentStatus): void {
    if (next === 'paused') {
      throw new Error('Use enterPaused() to enter paused state');
    }
    if (this.status === next) {
      return;
    }
    const previous = this.status;
    this.status = next;
    this.pausedAt = null;
    log
      .scope('agent')
      .info('status change: %s -> %s', previous, next);
    this.emit(CHANGE_EVENT, this.getSnapshot());
  }

  /**
   * Transition running → paused. Sets `paused_at` for this episode.
   */
  enterPaused(atIso: string = new Date().toISOString()): void {
    if (this.status !== 'running') {
      return;
    }
    const previous = this.status;
    this.status = 'paused';
    this.pausedAt = atIso;
    log.scope('agent').info('enter paused: %s -> paused at %s', previous, this.pausedAt);
    this.emit(CHANGE_EVENT, this.getSnapshot());
  }

  /**
   * Transition paused → running. Clears `paused_at`.
   */
  resumeToRunning(): void {
    if (this.status !== 'paused') {
      return;
    }
    const previous = this.status;
    this.status = 'running';
    this.pausedAt = null;
    log.scope('agent').info('resume: %s -> running', previous);
    this.emit(CHANGE_EVENT, this.getSnapshot());
  }

  isKilled(): boolean {
    return this.status === 'killed';
  }

  /** Clears a terminal "killed" state back to `idle` (e.g. tray reset). */
  reset(): void {
    this.setStatus('idle');
  }
}

export const agentState = new AgentStateManager();

export function onAgentStateChange(
  listener: (snapshot: AgentStateSnapshot) => void,
): void {
  agentState.on(CHANGE_EVENT, listener);
}

export function offAgentStateChange(
  listener: (snapshot: AgentStateSnapshot) => void,
): void {
  agentState.off(CHANGE_EVENT, listener);
}

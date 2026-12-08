import type { AgentRunResult } from '../agent-run';
import type { AgentEvent } from '../types';

import type {
  ReplayFixture,
  ReplayProgress,
  ReplayScheduler,
  ReplayStatus,
  SimulatedDesktopState,
} from './replay-types';
import { applyAction, cloneDesktop } from './simulated-desktop';

export type ReplayEngineOptions = {
  fixture: ReplayFixture;
  /** Receives the same {@link AgentEvent}s a live run sends to the window. */
  emit: (event: AgentEvent) => void;
  onProgress?: (progress: ReplayProgress) => void;
  /**
   * Stores a picture of the simulated desktop and returns the reference to put
   * on the `screenshot_taken` event.
   */
  captureDesktop?: (
    desktop: SimulatedDesktopState,
    sequence: number,
    sessionId: string,
  ) => string | undefined;
  scheduler?: ReplayScheduler;
  /** Time a planned step stays on screen before it is applied. */
  stepDelayMs?: number;
  /** Pause between one step finishing and the next being planned. */
  gapMs?: number;
  newId?: () => string;
  now?: () => Date;
};

type Pending = { fn: () => void; ms: number };

const DEFAULT_SCHEDULER: ReplayScheduler = {
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => {
    clearTimeout(handle as ReturnType<typeof setTimeout>);
  },
};

/**
 * Plays a recorded session against the simulated desktop, one step at a time.
 *
 * It only ever changes its own `desktop` object and calls `emit`. It has no way
 * to move the real pointer, read the real screen or call a model.
 */
export class ReplayEngine {
  private readonly fixture: ReplayFixture;
  private readonly emit: (event: AgentEvent) => void;
  private readonly onProgress?: (progress: ReplayProgress) => void;
  private readonly captureDesktop?: ReplayEngineOptions['captureDesktop'];
  private readonly scheduler: ReplayScheduler;
  private readonly stepDelayMs: number;
  private readonly gapMs: number;
  private readonly newId: () => string;
  private readonly now: () => Date;

  private status: ReplayStatus = 'idle';
  private desktop: SimulatedDesktopState;
  private stepIndex: number | null = null;
  private executed = 0;
  private runCount = 0;
  private completedRuns = 0;
  private sessionId = '';
  private startedAtMs = 0;
  private shotSequence = 0;
  private timer: unknown = null;
  private pending: Pending | null = null;

  constructor(opts: ReplayEngineOptions) {
    this.fixture = opts.fixture;
    this.emit = opts.emit;
    this.onProgress = opts.onProgress;
    this.captureDesktop = opts.captureDesktop;
    this.scheduler = opts.scheduler ?? DEFAULT_SCHEDULER;
    this.stepDelayMs = opts.stepDelayMs ?? 1500;
    this.gapMs = opts.gapMs ?? 600;
    this.newId = opts.newId ?? (() => globalThis.crypto.randomUUID());
    this.now = opts.now ?? (() => new Date());
    this.desktop = cloneDesktop(this.fixture.desktop);
  }

  getProgress(): ReplayProgress {
    const step =
      this.stepIndex != null ? this.fixture.steps[this.stepIndex] : undefined;
    return {
      status: this.status,
      fixtureId: this.fixture.id,
      totalSteps: this.fixture.steps.length,
      currentStepIndex: this.stepIndex,
      currentStepTitle: step?.title ?? null,
      executedSteps: this.executed,
      runCount: this.runCount,
      completedRuns: this.completedRuns,
      desktop: cloneDesktop(this.desktop),
    };
  }

  isBusy(): boolean {
    return this.status === 'running' || this.status === 'paused';
  }

  /** Begin a run from step one. Refused while a run is already in progress. */
  start(): { ok: true; sessionId: string } | { ok: false; error: string } {
    if (this.isBusy()) {
      return { ok: false, error: 'already_running' };
    }
    this.beginRun();
    return { ok: true, sessionId: this.sessionId };
  }

  /** Stop now. A step that was planned but not yet applied is dropped. */
  stop(): void {
    if (!this.isBusy()) {
      return;
    }
    const total = this.fixture.steps.length;
    const next = this.executed + 1;
    const summary =
      next <= total
        ? `Replay stopped after step ${String(this.executed)} of ${String(total)}. Step ${String(next)} did not run.`
        : `Replay stopped after step ${String(this.executed)} of ${String(total)}.`;
    this.finish('killed', summary);
  }

  /** Stop if needed, then run again from step one on a fresh simulated desktop. */
  restart(): { ok: true; sessionId: string } {
    this.stop();
    this.beginRun();
    return { ok: true, sessionId: this.sessionId };
  }

  pause(): { ok: true } | { ok: false; error: string } {
    if (this.status === 'paused') {
      return { ok: true };
    }
    if (this.status !== 'running') {
      return { ok: false, error: 'not_running' };
    }
    this.clearTimer();
    this.status = 'paused';
    this.notify();
    return { ok: true };
  }

  resume(): { ok: true } | { ok: false; error: string } {
    if (this.status !== 'paused') {
      return { ok: false, error: 'not_paused' };
    }
    this.status = 'running';
    const p = this.pending;
    if (p != null) {
      this.schedule(p.fn, p.ms);
    }
    this.notify();
    return { ok: true };
  }

  /** Back to the starting picture without reporting a run (used by "New"). */
  reset(): void {
    this.clearTimer();
    this.pending = null;
    this.status = 'idle';
    this.stepIndex = null;
    this.executed = 0;
    this.desktop = cloneDesktop(this.fixture.desktop);
    this.notify();
  }

  private beginRun(): void {
    this.clearTimer();
    this.pending = null;
    this.desktop = cloneDesktop(this.fixture.desktop);
    this.stepIndex = null;
    this.executed = 0;
    this.shotSequence = 0;
    this.runCount += 1;
    this.sessionId = this.newId();
    this.startedAtMs = this.now().getTime();
    this.status = 'running';
    this.emit({
      type: 'session_note',
      id: this.newId(),
      text: `Replay of "${this.fixture.title}" on a simulated desktop. Nothing on this computer is clicked or typed, and no model is called.`,
      timestamp: this.now().toISOString(),
    });
    this.notify();
    this.schedule(() => {
      this.planStep(0);
    }, this.gapMs);
  }

  private planStep(index: number): void {
    const step = this.fixture.steps[index];
    if (step == null) {
      this.finish('completed', this.completedSummary());
      return;
    }
    this.stepIndex = index;
    const timestamp = this.now().toISOString();
    this.emit({
      type: 'claude_responded',
      id: this.newId(),
      summary: step.note,
      timestamp,
    });
    this.emit({
      type: 'action_planned',
      id: this.newId(),
      planId: step.id,
      action: step.action,
      timestamp,
    });
    this.notify();
    this.schedule(() => {
      this.executeStep(index);
    }, this.stepDelayMs);
  }

  private executeStep(index: number): void {
    const step = this.fixture.steps[index];
    if (step == null) {
      return;
    }
    const result = applyAction(this.desktop, step.action);
    this.desktop = result.state;
    this.executed += 1;
    const timestamp = this.now().toISOString();
    this.emit({
      type: 'action_executed',
      id: this.newId(),
      planId: step.id,
      action: step.action,
      success: result.ok,
      errorMessage: result.message,
      timestamp,
    });
    this.shotSequence += 1;
    this.emit({
      type: 'screenshot_taken',
      id: this.newId(),
      label: step.title,
      filePath: this.captureDesktop?.(
        cloneDesktop(this.desktop),
        this.shotSequence,
        this.sessionId,
      ),
      sequence: this.shotSequence,
      timestamp,
    });
    if (!result.ok) {
      this.finish(
        'error',
        `Step ${String(index + 1)} could not be replayed: ${result.message ?? 'unknown reason'}`,
      );
      return;
    }
    if (index + 1 >= this.fixture.steps.length) {
      this.finish('completed', this.completedSummary());
      return;
    }
    this.notify();
    this.schedule(() => {
      this.planStep(index + 1);
    }, this.gapMs);
  }

  private completedSummary(): string {
    const total = this.fixture.steps.length;
    return `Replayed all ${String(total)} steps on the simulated desktop.`;
  }

  private finish(status: AgentRunResult['status'], summary: string): void {
    this.clearTimer();
    this.pending = null;
    this.stepIndex = null;
    if (status === 'completed') {
      this.completedRuns += 1;
      this.status = 'completed';
    } else {
      this.status = 'stopped';
    }
    const result: AgentRunResult = {
      sessionId: this.sessionId,
      status,
      summary,
      actionsTaken: this.executed,
      durationMs: Math.max(0, this.now().getTime() - this.startedAtMs),
      inputTokens: 0,
      outputTokens: 0,
      estimatedCostUsd: 0,
    };
    this.emit({
      type: 'agent_run_complete',
      id: this.newId(),
      result,
      timestamp: this.now().toISOString(),
    });
    this.notify();
  }

  private schedule(fn: () => void, ms: number): void {
    this.clearTimer();
    this.pending = { fn, ms };
    this.timer = this.scheduler.setTimeout(() => {
      this.timer = null;
      this.pending = null;
      fn();
    }, ms);
  }

  private clearTimer(): void {
    if (this.timer != null) {
      this.scheduler.clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private notify(): void {
    this.onProgress?.(this.getProgress());
  }
}

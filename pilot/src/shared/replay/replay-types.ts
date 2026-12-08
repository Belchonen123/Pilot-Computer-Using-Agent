import type { Action } from '../types';

/** One thing on the simulated screen that a recorded step can click or type into. */
export type SimElement = {
  id: string;
  kind: 'input' | 'button';
  label: string;
  /** `[x, y, width, height]` in simulated screen pixels. */
  rect: [number, number, number, number];
  /** Buttons only: pressing it commits the current text of this input. */
  commitsInputId?: string;
};

/**
 * The whole simulated desktop. Plain data: a recorded step is applied by
 * `applyAction`, which returns a new state and never touches the real machine.
 */
export type SimulatedDesktopState = {
  width: number;
  height: number;
  windowTitle: string;
  cursor: [number, number];
  focusedId: string | null;
  elements: SimElement[];
  /** Text held by each input, keyed by element id. */
  values: Record<string, string>;
  /** What each pressed button committed, keyed by button id. */
  committed: Record<string, string>;
};

export type ReplayStep = {
  id: string;
  /** Short name shown as "the current step". */
  title: string;
  /** What the agent said before acting (shown as an assistant message). */
  note: string;
  action: Action;
};

export type ReplayFixture = {
  id: string;
  title: string;
  /** The task the recording answers (shown as the suggested prompt). */
  task: string;
  /** True when the steps were written by hand rather than captured from a live run. */
  synthetic: boolean;
  desktop: SimulatedDesktopState;
  steps: ReplayStep[];
};

export type ReplayStatus = 'idle' | 'running' | 'paused' | 'stopped' | 'completed';

export type ReplayProgress = {
  status: ReplayStatus;
  fixtureId: string;
  totalSteps: number;
  /** 0-based index of the step in flight; `null` between runs. */
  currentStepIndex: number | null;
  currentStepTitle: string | null;
  /** Steps applied to the simulated desktop in the current run. */
  executedSteps: number;
  /** Runs started since the bridge was created. */
  runCount: number;
  /** Runs that reached the last step. */
  completedRuns: number;
  desktop: SimulatedDesktopState;
};

/** Timer functions, injectable so tests can advance the replay by hand. */
export type ReplayScheduler = {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
};

import { NOTES_THREE_STEP_FIXTURE } from '../../shared/replay/fixtures/notes-three-step';
import type { ReplayFixture } from '../../shared/replay/replay-types';

export type ReplayRequest = {
  fixture: ReplayFixture;
  /** How long each planned step stays on screen before it is applied. */
  stepDelayMs: number;
};

const FIXTURES: Record<string, ReplayFixture> = {
  [NOTES_THREE_STEP_FIXTURE.id]: NOTES_THREE_STEP_FIXTURE,
};

const DEFAULT_STEP_MS = 1500;
const MIN_STEP_MS = 200;
const MAX_STEP_MS = 10000;

/**
 * Read `?replay=<fixture id>&stepMs=<milliseconds>` from the address.
 * Returns `null` when no replay was asked for or the fixture is unknown.
 */
export function readReplayRequest(search: string): ReplayRequest | null {
  const params = new URLSearchParams(search);
  const id = params.get('replay');
  if (id == null) {
    return null;
  }
  const fixture = FIXTURES[id];
  if (fixture == null) {
    return null;
  }
  const raw = Number(params.get('stepMs'));
  const stepDelayMs =
    Number.isFinite(raw) && raw > 0
      ? Math.min(MAX_STEP_MS, Math.max(MIN_STEP_MS, Math.round(raw)))
      : DEFAULT_STEP_MS;
  return { fixture, stepDelayMs };
}

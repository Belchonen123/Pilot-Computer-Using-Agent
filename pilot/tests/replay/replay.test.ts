/**
 * NB-01 acceptance check for the Pilot replay.
 *
 *   Replay a three-step fixture. Stop after step two and verify step three never
 *   runs. Restart and complete once. Confirm zero desktop-input and provider calls.
 *
 * The replay is driven through the same `PilotBridge` contract the real UI uses,
 * so what passes here is what the window shows.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import Module from 'node:module';
import path from 'node:path';
import { after, before, test } from 'node:test';

import type { AgentEvent } from '../../src/shared/types';

/** Anything that could move the real mouse, read the real screen or reach a model. */
const FORBIDDEN_MODULES = [
  '@nut-tree-fork/nut-js',
  '@anthropic-ai/sdk',
  'electron',
  'active-win',
  'sharp',
  'better-sqlite3',
  'child_process',
  'node:child_process',
  'http',
  'node:http',
  'https',
  'node:https',
  'net',
  'node:net',
];

const loadedModules: string[] = [];
let fetchCalls = 0;
const realFetch = globalThis.fetch;
type Loader = (request: string, parent: unknown, isMain: boolean) => unknown;
const moduleInternals = Module as unknown as { _load: Loader };
const realLoad = moduleInternals._load;

before(() => {
  moduleInternals._load = function patchedLoad(request, parent, isMain) {
    loadedModules.push(request);
    return realLoad.call(this, request, parent, isMain);
  };
  globalThis.fetch = (() => {
    fetchCalls += 1;
    return Promise.reject(new Error('network is not allowed in the replay test'));
  }) as typeof fetch;
});

after(() => {
  moduleInternals._load = realLoad;
  globalThis.fetch = realFetch;
});

/** A scheduler the test advances by hand, so "after step two" is exact. */
function makeManualScheduler() {
  let nextHandle = 1;
  const pending = new Map<number, () => void>();
  return {
    scheduler: {
      setTimeout(fn: () => void): unknown {
        const h = nextHandle;
        nextHandle += 1;
        pending.set(h, fn);
        return h;
      },
      clearTimeout(h: unknown): void {
        pending.delete(h as number);
      },
    },
    pendingCount: () => pending.size,
    /** Runs the oldest pending timer. Returns false when nothing is waiting. */
    tick(): boolean {
      const first = pending.entries().next();
      if (first.done) {
        return false;
      }
      const [h, fn] = first.value;
      pending.delete(h);
      fn();
      return true;
    },
    /** Runs timers until none are left (bounded, so a runaway loop fails the test). */
    flush(): number {
      let ran = 0;
      while (this.tick()) {
        ran += 1;
        assert.ok(ran < 500, 'scheduler did not settle');
      }
      return ran;
    },
  };
}

function loadReplay() {
  // Required lazily so the module-load recorder above sees every dependency.
  /* eslint-disable @typescript-eslint/no-var-requires */
  const bridgeModule =
    require('../../src/renderer/replay/replay-bridge') as typeof import('../../src/renderer/replay/replay-bridge');
  const fixtureModule =
    require('../../src/shared/replay/fixtures/notes-three-step') as typeof import('../../src/shared/replay/fixtures/notes-three-step');
  /* eslint-enable @typescript-eslint/no-var-requires */
  return { ...bridgeModule, ...fixtureModule };
}

function executedSteps(events: AgentEvent[]) {
  return events.filter(
    (e): e is Extract<AgentEvent, { type: 'action_executed' }> =>
      e.type === 'action_executed',
  );
}

function runCompletions(events: AgentEvent[]) {
  return events.filter(
    (e): e is Extract<AgentEvent, { type: 'agent_run_complete' }> =>
      e.type === 'agent_run_complete',
  );
}

void test('the fixture is a three-step recording', () => {
  const { NOTES_THREE_STEP_FIXTURE } = loadReplay();
  assert.equal(NOTES_THREE_STEP_FIXTURE.steps.length, 3);
});

void test('stop after step two: step three never runs; restart completes once', async () => {
  const { createReplayBridge, NOTES_THREE_STEP_FIXTURE } = loadReplay();
  const manual = makeManualScheduler();
  const replay = createReplayBridge({
    fixture: NOTES_THREE_STEP_FIXTURE,
    scheduler: manual.scheduler,
  });
  const events: AgentEvent[] = [];
  const statuses: string[] = [];
  replay.bridge.onAgentEvent((e) => events.push(e));
  replay.bridge.onAgentStatus((s) => statuses.push(s.status));

  // --- First run: stop after step two -------------------------------------
  const started = await replay.bridge.runAgent('replay the recording');
  assert.equal(started.ok, true);
  assert.equal(replay.getProgress().status, 'running');

  while (replay.getProgress().executedSteps < 2) {
    assert.ok(manual.tick(), 'replay stalled before step two');
  }
  const afterTwo = replay.getProgress();
  assert.equal(afterTwo.executedSteps, 2);
  assert.equal(afterTwo.desktop.values['note-body'], 'Ship the replay demo');
  assert.deepEqual(afterTwo.desktop.committed, {});

  await replay.bridge.requestAgentStop();
  const ranAfterStop = manual.flush();
  assert.equal(ranAfterStop, 0, 'no timer may survive a stop');

  const stopped = replay.getProgress();
  assert.equal(stopped.status, 'stopped');
  assert.equal(stopped.executedSteps, 2);
  assert.equal(executedSteps(events).length, 2, 'step three must not execute');
  assert.deepEqual(
    stopped.desktop.committed,
    {},
    'the Save click (step three) must not have reached the simulated desktop',
  );
  const firstRunEnds = runCompletions(events);
  assert.equal(firstRunEnds.length, 1);
  assert.equal(firstRunEnds[0]?.result.status, 'killed');
  assert.equal(firstRunEnds[0]?.result.actionsTaken, 2);
  assert.equal((await replay.bridge.getAgentStatus()).status, 'idle');

  // --- Restart: runs from step one on a fresh desktop and completes once ---
  events.length = 0;
  replay.restart();
  const fresh = replay.getProgress();
  assert.equal(fresh.status, 'running');
  assert.equal(fresh.executedSteps, 0);
  assert.equal(fresh.desktop.values['note-body'], '');
  assert.equal(fresh.runCount, 2);

  manual.flush();

  const done = replay.getProgress();
  assert.equal(done.status, 'completed');
  assert.equal(done.executedSteps, 3);
  assert.equal(done.completedRuns, 1, 'exactly one completed run');
  assert.deepEqual(done.desktop.committed, { 'save-button': 'Ship the replay demo' });

  const ran = executedSteps(events);
  assert.equal(ran.length, 3, 'each step runs exactly once after restart');
  assert.deepEqual(
    ran.map((e) => e.action.action),
    ['left_click', 'type', 'left_click'],
  );
  assert.ok(ran.every((e) => e.success));
  const secondRunEnds = runCompletions(events);
  assert.equal(secondRunEnds.length, 1);
  assert.equal(secondRunEnds[0]?.result.status, 'completed');
  assert.equal(secondRunEnds[0]?.result.inputTokens, 0);
  assert.equal(secondRunEnds[0]?.result.outputTokens, 0);
  assert.equal(secondRunEnds[0]?.result.estimatedCostUsd, 0);

  // Nothing is left scheduled, and nothing runs a second time.
  assert.equal(manual.pendingCount(), 0);
  assert.equal(statuses.at(-1), 'idle');
});

void test('the current step is reported while it is in flight', async () => {
  const { createReplayBridge, NOTES_THREE_STEP_FIXTURE } = loadReplay();
  const manual = makeManualScheduler();
  const replay = createReplayBridge({
    fixture: NOTES_THREE_STEP_FIXTURE,
    scheduler: manual.scheduler,
  });
  const seen: Array<number | null> = [];
  replay.onProgress((p) => {
    if (seen.at(-1) !== p.currentStepIndex) {
      seen.push(p.currentStepIndex);
    }
  });
  await replay.bridge.runAgent('replay');
  manual.flush();
  assert.deepEqual(
    seen.filter((i) => i != null),
    [0, 1, 2],
  );
  assert.equal(replay.getProgress().currentStepIndex, null);
});

void test('pause holds the next step until resume', async () => {
  const { createReplayBridge, NOTES_THREE_STEP_FIXTURE } = loadReplay();
  const manual = makeManualScheduler();
  const replay = createReplayBridge({
    fixture: NOTES_THREE_STEP_FIXTURE,
    scheduler: manual.scheduler,
  });
  await replay.bridge.runAgent('replay');
  while (replay.getProgress().executedSteps < 1) {
    manual.tick();
  }
  assert.deepEqual(await replay.bridge.requestAgentPause(), { ok: true });
  assert.equal(manual.flush(), 0);
  assert.equal(replay.getProgress().executedSteps, 1);
  assert.equal((await replay.bridge.getAgentStatus()).status, 'paused');

  assert.deepEqual(await replay.bridge.requestAgentResume(), { ok: true });
  manual.flush();
  assert.equal(replay.getProgress().status, 'completed');
  assert.equal(replay.getProgress().executedSteps, 3);
});

void test('real-capability calls are refused and counted, never forwarded', async () => {
  const { createReplayBridge, NOTES_THREE_STEP_FIXTURE } = loadReplay();
  const manual = makeManualScheduler();
  const replay = createReplayBridge({
    fixture: NOTES_THREE_STEP_FIXTURE,
    scheduler: manual.scheduler,
  });
  const exec = await replay.bridge.runExecutorTest('clickLeft');
  assert.equal(exec.ok, false);
  const ping = await replay.bridge.testAnthropicConnection();
  assert.equal(ping.ok, false);
  const direct = await replay.bridge.runAgentTest('do something real');
  assert.equal(direct.status, 'error');
  assert.equal(replay.getGuards().refusedRealCalls, 3);
  assert.equal(replay.getProgress().executedSteps, 0);
});

void test('screenshots come from the simulated desktop', async () => {
  const { createReplayBridge, NOTES_THREE_STEP_FIXTURE } = loadReplay();
  const manual = makeManualScheduler();
  const replay = createReplayBridge({
    fixture: NOTES_THREE_STEP_FIXTURE,
    scheduler: manual.scheduler,
  });
  const shots: Array<Extract<AgentEvent, { type: 'screenshot_taken' }>> = [];
  replay.bridge.onAgentEvent((e) => {
    if (e.type === 'screenshot_taken') {
      shots.push(e);
    }
  });
  await replay.bridge.runAgent('replay');
  manual.flush();
  assert.equal(shots.length, 3);
  const last = shots.at(-1);
  assert.ok(last?.filePath?.startsWith('replay://'));
  const read = await replay.bridge.readScreenshotFile(last?.filePath ?? '');
  assert.equal(read.ok, true);
  assert.ok(read.dataUrl?.startsWith('data:image/svg+xml'));
  assert.ok(decodeURIComponent(read.dataUrl ?? '').includes('Ship the replay demo'));
  const missing = await replay.bridge.readScreenshotFile('C:/Windows/win.ini');
  assert.equal(missing.ok, false);
});

void test('zero desktop-input and provider calls: nothing capable of them was loaded', () => {
  const hits = loadedModules.filter((m) => FORBIDDEN_MODULES.includes(m));
  assert.deepEqual(hits, [], 'the replay loaded a module that can act for real');
  assert.equal(fetchCalls, 0, 'the replay made a network request');
});

void test('the browser entry cannot reach the main process or a provider SDK', () => {
  // Static walk of the renderer entry: every relative import is followed, every
  // package import is collected. The main process (`src/main`) holds the real
  // executor and the Anthropic client; the renderer must never import it.
  // Run from the `pilot` folder (`npm run test:replay`): this reads the TypeScript source.
  const srcRoot = path.resolve(process.cwd(), 'src');
  const seen = new Set<string>();
  const packages = new Set<string>();
  const stack = [path.join(srcRoot, 'renderer', 'main.tsx')];
  const resolveFile = (base: string): string | null => {
    for (const ext of ['', '.ts', '.tsx', '/index.ts', '/index.tsx']) {
      const p = base + ext;
      try {
        if (readFileSync(p, 'utf8') != null && !p.endsWith(path.sep)) {
          return p;
        }
      } catch {
        // try the next candidate
      }
    }
    return null;
  };
  while (stack.length > 0) {
    const file = stack.pop() as string;
    if (seen.has(file)) {
      continue;
    }
    seen.add(file);
    const text = readFileSync(file, 'utf8');
    const re = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;
    for (const m of text.matchAll(re)) {
      const spec = m[1] ?? m[2] ?? m[3] ?? '';
      if (spec.endsWith('.css')) {
        continue;
      }
      if (spec.startsWith('.') || spec.startsWith('@/')) {
        const base = spec.startsWith('@/')
          ? path.join(srcRoot, spec.slice(2))
          : path.resolve(path.dirname(file), spec);
        const resolved = resolveFile(base);
        assert.ok(resolved, `could not resolve ${spec} from ${file}`);
        stack.push(resolved);
      } else {
        packages.add(spec);
      }
    }
  }
  const mainProcessFiles = [...seen].filter((f) =>
    f.startsWith(path.join(srcRoot, 'main') + path.sep),
  );
  assert.deepEqual(mainProcessFiles, [], 'renderer imports main-process code');
  const forbidden = [...packages].filter((p) => FORBIDDEN_MODULES.includes(p));
  assert.deepEqual(forbidden, [], 'renderer imports a real-capability package');
  assert.ok(
    [...seen].some((f) => f.endsWith(path.join('replay', 'replay-bridge.ts'))),
    'the walk must have covered the replay bridge',
  );
});

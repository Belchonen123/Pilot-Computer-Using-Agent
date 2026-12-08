import { useEffect, useState } from 'react';
import { Play, RotateCcw, Square } from 'lucide-react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

import { desktopSvgDataUrl } from '../../shared/replay/desktop-svg';
import type { ReplayProgress } from '../../shared/replay/replay-types';
import { PilotApp } from '../App';

import { createReplayBridge } from './replay-bridge';
import type { ReplayRequest } from './replay-request';

type StepState = 'done' | 'now' | 'waiting' | 'skipped';

function stepState(p: ReplayProgress, index: number): StepState {
  if (index < p.executedSteps) {
    return 'done';
  }
  const busy = p.status === 'running' || p.status === 'paused';
  if (busy && p.currentStepIndex === index) {
    return 'now';
  }
  if (p.status === 'stopped') {
    return 'skipped';
  }
  return 'waiting';
}

const STEP_LABEL: Record<StepState, string> = {
  done: 'Done',
  now: 'Running now',
  waiting: 'Waiting',
  skipped: 'Did not run',
};

function headline(p: ReplayProgress): string {
  const total = String(p.totalSteps);
  switch (p.status) {
    case 'idle':
      return `Ready. ${total} recorded steps.`;
    case 'running':
    case 'paused': {
      const prefix = p.status === 'paused' ? 'Paused at' : 'Now on';
      if (p.currentStepIndex == null) {
        return 'Starting from step 1.';
      }
      const n = String(p.currentStepIndex + 1);
      if (p.currentStepIndex < p.executedSteps) {
        return `Step ${n} of ${total} finished.`;
      }
      return `${prefix} step ${n} of ${total}: ${p.currentStepTitle ?? ''}`;
    }
    case 'stopped': {
      const ran = String(p.executedSteps);
      return p.executedSteps < p.totalSteps
        ? `Stopped after step ${ran} of ${total}. Step ${String(p.executedSteps + 1)} did not run.`
        : `Stopped after step ${ran} of ${total}.`;
    }
    case 'completed':
      return `Finished. All ${total} steps ran once.`;
    default: {
      const _n: never = p.status;
      return _n;
    }
  }
}

/**
 * The normal Pilot window, fed by a recording instead of the live agent, with a
 * panel that shows the simulated desktop, the current step, Stop and Restart.
 */
export function ReplayApp({ request }: { request: ReplayRequest }) {
  const [replay] = useState(() =>
    createReplayBridge({
      fixture: request.fixture,
      stepDelayMs: request.stepDelayMs,
    }),
  );
  const [progress, setProgress] = useState<ReplayProgress>(() =>
    replay.getProgress(),
  );
  const [refused, setRefused] = useState(0);

  useEffect(() => {
    return replay.onProgress((p) => {
      setProgress(p);
      setRefused(replay.getGuards().refusedRealCalls);
    });
  }, [replay]);

  const busy = progress.status === 'running' || progress.status === 'paused';
  const hasRun = progress.runCount > 0;
  const { fixture } = request;

  return (
    <div className="flex h-screen w-screen flex-col bg-background text-foreground md:flex-row">
      <div className="min-h-0 min-w-0 flex-1">
        <PilotApp pilot={replay.bridge} embedded />
      </div>
      <aside
        aria-label="Replay"
        className="flex max-h-[55vh] w-full shrink-0 flex-col gap-3 overflow-y-auto border-t border-border bg-card/60 p-4 md:max-h-none md:w-[400px] md:border-l md:border-t-0"
      >
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-sm font-semibold tracking-tight">Replay</h1>
          <Badge variant="secondary">Simulated desktop</Badge>
          {fixture.synthetic ? <Badge variant="outline">Sample recording</Badge> : null}
        </div>
        <p className="text-sm text-muted-foreground">
          {fixture.title}. Task: {fixture.task}
        </p>

        <p
          aria-live="polite"
          data-testid="replay-headline"
          className="rounded-md border border-border bg-background px-3 py-2 text-sm font-medium"
        >
          {headline(progress)}
        </p>

        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            disabled={busy}
            onClick={() => {
              replay.start();
            }}
          >
            <Play className="size-4" aria-hidden />
            Start
          </Button>
          <Button
            type="button"
            variant="destructive"
            disabled={!busy}
            onClick={() => {
              replay.stop();
            }}
          >
            <Square className="size-4" aria-hidden />
            Stop
          </Button>
          <Button
            type="button"
            variant="outline"
            disabled={!hasRun}
            onClick={() => {
              replay.restart();
            }}
          >
            <RotateCcw className="size-4" aria-hidden />
            Restart
          </Button>
        </div>

        <ol className="flex flex-col gap-1.5" aria-label="Recorded steps">
          {fixture.steps.map((step, i) => {
            const state = stepState(progress, i);
            return (
              <li
                key={step.id}
                data-testid={`replay-step-${String(i + 1)}`}
                data-state={state}
                aria-current={state === 'now' ? 'step' : undefined}
                className={cn(
                  'flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm',
                  state === 'now'
                    ? 'border-primary bg-primary/10'
                    : 'border-border bg-background',
                )}
              >
                <span className="min-w-0">
                  <span className="text-muted-foreground">{String(i + 1)}. </span>
                  {step.title}
                </span>
                <span
                  className={cn(
                    'shrink-0 text-xs font-medium',
                    state === 'done' && 'text-emerald-600 dark:text-emerald-400',
                    state === 'now' && 'text-primary',
                    state === 'skipped' && 'text-amber-600 dark:text-amber-400',
                    state === 'waiting' && 'text-muted-foreground',
                  )}
                >
                  {STEP_LABEL[state]}
                </span>
              </li>
            );
          })}
        </ol>

        <figure className="flex flex-col gap-1.5">
          <img
            src={desktopSvgDataUrl(progress.desktop)}
            alt={`Simulated ${progress.desktop.windowTitle} window. Note text: ${
              progress.desktop.values['note-body'] || 'empty'
            }. ${
              Object.keys(progress.desktop.committed).length > 0 ? 'Saved.' : 'Not saved.'
            }`}
            className="w-full rounded-md border border-border"
          />
          <figcaption className="text-xs text-muted-foreground">
            This picture is drawn by the replay. It is not your screen.
          </figcaption>
        </figure>

        <dl className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-1 rounded-md border border-border bg-background px-3 py-2 text-xs">
          <dt className="text-muted-foreground">Runs started</dt>
          <dd data-testid="replay-runs">{String(progress.runCount)}</dd>
          <dt className="text-muted-foreground">Runs finished</dt>
          <dd data-testid="replay-completed">{String(progress.completedRuns)}</dd>
          <dt className="text-muted-foreground">Real clicks or keys sent</dt>
          <dd data-testid="replay-desktop-calls">0</dd>
          <dt className="text-muted-foreground">Model calls made</dt>
          <dd data-testid="replay-provider-calls">0</dd>
          <dt className="text-muted-foreground">Real actions asked for and refused</dt>
          <dd data-testid="replay-refused">{String(refused)}</dd>
        </dl>
        <p className="text-xs text-muted-foreground">
          The two zeros are fixed: this page has no connection to the desktop app, so
          it has nothing to click with and no model to call. Typing a task in the chat
          box starts the same recording.
        </p>
      </aside>
    </div>
  );
}

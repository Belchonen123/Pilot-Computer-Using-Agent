import type { MainLogLevel } from '../shared/log-levels';

function send(level: MainLogLevel, scope: string, args: unknown[]): void {
  const forward = window.pilot?.forwardRendererLog;
  if (!forward) {
    return;
  }
  void forward(level, scope, args);
}

/** Forward-only logger: lines are written by the main process (same file as `main-*.log`). */
export const rlog = {
  error: (scope: string, ...args: unknown[]) => send('error', scope, args),
  warn: (scope: string, ...args: unknown[]) => send('warn', scope, args),
  info: (scope: string, ...args: unknown[]) => send('info', scope, args),
  verbose: (scope: string, ...args: unknown[]) => send('verbose', scope, args),
  debug: (scope: string, ...args: unknown[]) => send('debug', scope, args),
  silly: (scope: string, ...args: unknown[]) => send('silly', scope, args),
};

import ForkTsCheckerWebpackPlugin from 'fork-ts-checker-webpack-plugin';

/**
 * Set `PILOT_SKIP_TSC=1` when the machine is short on RAM (e.g. Task Manager >90%
 * memory). TypeScript is still checked by `ts-loader` as transpile-only; this only
 * skips the *extra* project-wide typecheck process (saves 1–2+ GB during dev).
 * Run `npx tsc --noEmit` before commits if you use this.
 */
const skipTsc =
  process.env.PILOT_SKIP_TSC === '1' || process.env.PILOT_SKIP_TSC === 'true';

export const plugins = skipTsc
  ? []
  : [
      new ForkTsCheckerWebpackPlugin({
        logger: 'webpack-infrastructure',
      }),
    ];

import path from 'node:path';
import type { Configuration } from 'webpack';

import { getBaseRules } from './webpack.rules';
import { plugins } from './webpack.plugins';

export const mainConfig: Configuration = {
  entry: './src/main/index.ts',
  cache: {
    type: 'filesystem',
    buildDependencies: { config: [__filename] },
  },
  // Native image pipeline: load at runtime (avoid bundler breaking .node bindings).
  externals: {
    sharp: 'commonjs sharp',
    '@nut-tree-fork/nut-js': 'commonjs @nut-tree-fork/nut-js',
    'better-sqlite3': 'commonjs better-sqlite3',
    'active-win': 'commonjs active-win',
  },
  module: {
    rules: getBaseRules(),
  },
  plugins,
  resolve: {
    extensions: ['.js', '.ts', '.jsx', '.tsx', '.css', '.json'],
    alias: {
      '@': path.join(__dirname, 'src'),
    },
  },
};

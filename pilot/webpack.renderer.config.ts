import path from 'node:path';
import type { Configuration, RuleSetRule } from 'webpack';

import { getBaseRules } from './webpack.rules';
import { plugins } from './webpack.plugins';

const cssRule: RuleSetRule = {
  test: /\.css$/,
  use: [
    { loader: 'style-loader' },
    { loader: 'css-loader' },
    { loader: 'postcss-loader' },
  ],
};

export const rendererConfig: Configuration = {
  cache: {
    type: 'filesystem',
    buildDependencies: { config: [__filename] },
  },
  module: {
    rules: [...getBaseRules(), cssRule],
  },
  plugins,
  resolve: {
    extensions: ['.js', '.ts', '.jsx', '.tsx', '.css'],
    alias: {
      '@': path.join(__dirname, 'src'),
    },
  },
};

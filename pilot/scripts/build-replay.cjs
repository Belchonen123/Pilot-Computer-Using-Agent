/**
 * Build the replay demo as a plain static web page in `replay-preview/`.
 *
 * It bundles only the window (renderer) code. The Electron main process, which
 * holds the real mouse/keyboard executor and the model client, is not part of
 * this build, so the page cannot act on the computer or call a model.
 */
const path = require('node:path');

const HtmlWebpackPlugin = require('html-webpack-plugin');
const webpack = require('webpack');

const root = path.join(__dirname, '..');
const outDir = path.join(root, 'replay-preview');

const config = {
  mode: 'production',
  target: 'web',
  context: root,
  entry: './src/renderer/main.tsx',
  output: {
    path: outDir,
    filename: 'replay.[contenthash:8].js',
    clean: true,
  },
  module: {
    rules: [
      {
        test: /\.tsx?$/,
        exclude: /node_modules/,
        use: { loader: 'ts-loader', options: { transpileOnly: true } },
      },
      {
        test: /\.css$/,
        use: ['style-loader', 'css-loader', 'postcss-loader'],
      },
    ],
  },
  resolve: {
    extensions: ['.js', '.ts', '.jsx', '.tsx', '.css'],
    alias: { '@': path.join(root, 'src') },
  },
  plugins: [
    new HtmlWebpackPlugin({
      template: './src/renderer/index.html',
      title: 'Pilot replay',
    }),
  ],
  performance: { hints: false },
};

webpack(config, (err, stats) => {
  if (err) {
    console.error(err);
    process.exit(1);
  }
  const info = stats.toJson({ all: false, errors: true, warnings: true, modules: true });
  if (stats.hasErrors()) {
    for (const e of info.errors) {
      console.error(e.message);
    }
    process.exit(1);
  }
  // Fail the build if anything able to act for real was pulled into the page.
  const forbidden = /[\/]src[\/]main[\/]|@nut-tree-fork|@anthropic-ai|[\/]node_modules[\/](electron|active-win|sharp|better-sqlite3)[\/]/;
  const names = [];
  const collect = (mods) => {
    for (const m of mods ?? []) {
      names.push(m.name ?? '');
      collect(m.modules);
    }
  };
  collect(info.modules);
  const bad = names.filter((n) => forbidden.test(n));
  if (bad.length > 0) {
    console.error('Replay build contains real-capability modules:\n' + bad.join('\n'));
    process.exit(1);
  }
  console.log(
    `Replay preview built in ${outDir} (${String(names.length)} modules, none from the main process or a provider SDK).`,
  );
  console.log('Open it with: npm run replay:serve');
});

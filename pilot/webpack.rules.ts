import type { ModuleOptions } from 'webpack';

/**netstat -an | findstr LISTENING | findstr :3000
 * `@vercel/webpack-asset-relocator-loader` is for `.node` / asset path fixups.
 * Running it over huge pure-JS trees (React, icons, types) can add many minutes
 * to the first dev compile on Windows — exclude those packages.
 */
const ASSET_RELOCATOR_EXCLUDE: RegExp[] = [
  /node_modules[\\/]react[\\/]/,
  /node_modules[\\/]react-dom[\\/]/,
  /node_modules[\\/]scheduler[\\/]/,
  /node_modules[\\/]lucide-react[\\/]/,
  /node_modules[\\/]@types[\\/]/,
  /node_modules[\\/]radix-ui[\\/]/,
  /node_modules[\\/]@radix-ui[\\/]/,
  /node_modules[\\/]@anthropic-ai[\\/]/,
  /node_modules[\\/]@floating-ui[\\/]/,
  /node_modules[\\/]class-variance-authority[\\/]/,
  /node_modules[\\/]framer-motion[\\/]/,
  /node_modules[\\/]tw-animate-css[\\/]/,
];

export const getBaseRules = (): NonNullable<ModuleOptions['rules']> => [
  {
    test: /native_modules[/\\].+\.node$/,
    use: 'node-loader',
  },
  {
    test: /[/\\]node_modules[/\\].+\.(m?js|node)$/,
    exclude: ASSET_RELOCATOR_EXCLUDE,
    parser: { amd: false },
    use: {
      loader: '@vercel/webpack-asset-relocator-loader',
      options: {
        outputAssetBase: 'native_modules',
      },
    },
  },
  {
    test: /\.tsx?$/,
    exclude: /(node_modules|\.webpack)/,
    use: {
      loader: 'ts-loader',
      options: {
        transpileOnly: true,
      },
    },
  },
];

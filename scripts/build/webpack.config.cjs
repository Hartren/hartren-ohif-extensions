/**
 * Standalone production build of one Hartren OHIF package into
 *   <package>/dist/umd/<unscoped name>/index.umd.js
 *
 * CSS imported by the source is bundled into index.umd.js by style-loader, which injects a <style>
 * tag when the bundle loads in a browser, so consumers of the UMD entry get the styles automatically.
 *
 * The OHIF viewer normally compiles these packages from source (package.json "module").
 * This build produces the prebuilt UMD entry named by package.json "main", for installs from npm.
 *
 * Packages the OHIF viewer provides (react, react-dom, @ohif/*, @cornerstonejs/*, i18next) and the
 * Hartren client libraries listed in the package's dependencies stay external, so the bundle uses
 * the viewer's single copy of each.
 */
const path = require('path');

const packageDir = path.resolve(process.env.HARTREN_PACKAGE_DIR || '.');
const pkg = require(path.join(packageDir, 'package.json'));
const ciModules = path.resolve(__dirname, '../../ci/node_modules');

// package.json "main" is dist/umd/<unscoped name>/index.umd.js; a scoped name would nest under @hartren/.
const unscopedName = pkg.name.includes('/') ? pkg.name.split('/').pop() : pkg.name;
const expectedMain = `dist/umd/${unscopedName}/index.umd.js`;
if (pkg.main !== expectedMain) {
  throw new Error(`${pkg.name}: package.json main is ${pkg.main}, expected ${expectedMain}`);
}

const EXTERNAL_PREFIXES = [
  'react',
  'react-dom',
  '@ohif/',
  '@cornerstonejs/',
  '@hartren/',
  'i18next',
  '@state',
];

function isExternal(request) {
  return EXTERNAL_PREFIXES.some(prefix => {
    if (prefix.endsWith('/')) return request.startsWith(prefix);
    return request === prefix || request.startsWith(`${prefix}/`);
  });
}

module.exports = {
  mode: 'production',
  context: packageDir,
  entry: path.join(packageDir, pkg.module),
  devtool: false,
  output: {
    path: path.join(packageDir, 'dist', 'umd', unscopedName),
    filename: 'index.umd.js',
    library: { name: pkg.name, type: 'umd', umdNamedDefine: true },
    globalObject: 'typeof self !== "undefined" ? self : this',
    clean: true,
  },
  externals: [
    ({ request }, callback) => {
      if (request && isExternal(request)) {
        return callback(null, {
          commonjs: request,
          commonjs2: request,
          amd: request,
          root: request,
        });
      }
      callback();
    },
  ],
  module: {
    rules: [
      {
        test: /\.svg$/,
        issuer: /\.(ts|tsx|js|jsx)$/,
        type: 'javascript/auto',
        use: [path.resolve(__dirname, 'svg-loader.cjs')],
      },
      {
        test: /\.(png|gif|jpe?g)$/,
        type: 'asset/inline',
      },
      {
        test: /\.css$/,
        use: [
          'style-loader',
          // url: false keeps css url() values as written. Otherwise css-loader rewrites them to
          // new URL(..., import.meta.url), and webpack then reads self.location.href at load time,
          // which throws when the bundle is required in Node.
          { loader: 'css-loader', options: { importLoaders: 0, url: false } },
        ],
      },
      {
        test: /\.(ts|tsx|js|jsx)$/,
        exclude: /node_modules/,
        use: [
          {
            loader: 'esbuild-loader',
            options: { target: 'es2018', jsx: 'automatic' },
          },
        ],
      },
    ],
  },
  resolve: {
    modules: [ciModules, 'node_modules', path.join(packageDir, 'src')],
    extensions: ['.json', '.js', '.jsx', '.tsx', '.ts'],
  },
  resolveLoader: {
    modules: [ciModules, 'node_modules'],
  },
  performance: { hints: false },
};

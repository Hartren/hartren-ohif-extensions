/**
 * Webpack loader for .svg files imported from the extension source.
 *
 * The source uses SVG imports in two ways, and both keep working:
 *   import icon from './icon.svg'                     -> a data: URL string (for <img src>, avatars, ...)
 *   import { ReactComponent as Icon } from './x.svg'  -> a React component
 *
 * The default export is the SVG as a base64 data: URL. The named export ReactComponent is the
 * component produced by @svgr/core from the same file.
 */
const ciRequire = require('module').createRequire(require('path').resolve(__dirname, '../../ci/package.json'));
const { transform } = ciRequire('@svgr/core');
const { transformSync } = ciRequire('esbuild');

module.exports = async function svgLoader(source) {
  const callback = this.async();
  try {
    const svg = Buffer.isBuffer(source) ? source.toString('utf8') : String(source);
    const jsx = await transform(
      svg,
      {
        jsxRuntime: 'automatic',
        plugins: ['@svgr/plugin-jsx'],
        exportType: 'named',
        namedExport: 'ReactComponent',
        svgo: false,
        titleProp: true,
      },
      { filePath: this.resourcePath }
    );
    const compiled = transformSync(jsx, { loader: 'jsx', jsx: 'automatic', format: 'esm' }).code;
    const dataUrl = `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
    const code =
      compiled +
      `\nexport default ${JSON.stringify(dataUrl)};\n`;
    callback(null, code);
  } catch (error) {
    callback(error);
  }
};

/**
 * Unit tests of this mode. Run from the viewer repository root:
 *
 *   npx jest -c hartren-ohif-extensions/modes/ohif-reporting-mode/tests/jest.config.js
 */
const path = require('path');

const fromViewer = moduleName => require.resolve(moduleName, { paths: [process.cwd()] });

module.exports = {
  rootDir: path.resolve(__dirname, '..'),
  modulePaths: [path.join(process.cwd(), 'node_modules')],
  testEnvironment: fromViewer('jest-environment-jsdom'),
  testMatch: ['<rootDir>/tests/**/*.test.js', '<rootDir>/tests/**/*.test.ts'],
  moduleFileExtensions: ['js', 'jsx', 'ts', 'tsx'],
  transform: {
    '^.+\\.[jt]sx?$': [
      fromViewer('babel-jest'),
      {
        configFile: false,
        babelrc: false,
        presets: [
          [fromViewer('@babel/preset-env'), { targets: { node: 'current' } }],
          fromViewer('@babel/preset-typescript'),
        ],
      },
    ],
  },
  transformIgnorePatterns: [],
  verbose: true,
};

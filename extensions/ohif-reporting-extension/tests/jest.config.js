/**
 * Unit tests of this extension.
 *
 * The extension has no node_modules of its own: it is built with the viewer's. Run the tests with
 * the viewer's jest, from the viewer repository root:
 *
 *   npx jest -c hartren-ohif-extensions/extensions/ohif-reporting-extension/tests/jest.config.js
 *
 * All tests, mocks and fixtures live in this tests/ folder, mirroring src/; nothing test related is
 * kept under src/.
 */
const path = require('path');

const fromViewer = moduleName => require.resolve(moduleName, { paths: [process.cwd()] });

module.exports = {
  // The extension root (one level up), so <rootDir>/src is the code under test and <rootDir>/tests
  // is everything that tests it.
  rootDir: path.resolve(__dirname, '..'),
  // Packages (react, @testing-library/react, ...) come from the viewer's install.
  modulePaths: [path.join(process.cwd(), 'node_modules')],
  testEnvironment: fromViewer('jest-environment-jsdom'),
  testMatch: ['<rootDir>/tests/**/*.test.ts', '<rootDir>/tests/**/*.test.tsx'],
  moduleFileExtensions: ['js', 'jsx', 'ts', 'tsx'],
  transform: {
    // Explicit presets from the viewer's install: the extension has no Babel config of its own (the
    // viewer's build compiles it), and the tests must not pick up the viewer's.
    '^.+\\.[jt]sx?$': [
      fromViewer('babel-jest'),
      {
        configFile: false,
        babelrc: false,
        presets: [
          [fromViewer('@babel/preset-env'), { targets: { node: 'current' } }],
          [fromViewer('@babel/preset-react'), { runtime: 'automatic' }],
          fromViewer('@babel/preset-typescript'),
        ],
      },
    ],
  },
  // The Reporting UI package is a prebuilt bundle: load it as is.
  transformIgnorePatterns: ['/node_modules/@hartren/reporting-ui/'],
  moduleNameMapper: {
    // The real @ohif/core pulls in the whole viewer core; the tests only need its PubSubService.
    '^@ohif/core$': '<rootDir>/tests/__mocks__/ohifCore.ts',
    // Only the cine tool state is read (the "add image" capture refuses a playing cine).
    '^@cornerstonejs/tools$': '<rootDir>/tests/__mocks__/cornerstoneTools.ts',
    // The sign-in library (used by the shared popup sign-in) is mocked; tests inject their own fakes.
    '^@hartren/auth(/ohif|/popup)?$': '<rootDir>/../ohif-assistant-extension/tests/__mocks__/hartrenAuth.ts',
    '\\.(css|svg|png)$': '<rootDir>/tests/__mocks__/fileMock.js',
  },
  setupFiles: [path.resolve(__dirname, 'nodeGlobals.ts')],
  verbose: true,
};

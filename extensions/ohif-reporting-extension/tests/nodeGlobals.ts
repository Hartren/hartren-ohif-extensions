// The Reporting UI package is a browser UMD bundle whose wrapper reads `window`, and a library
// inside it reads `self`. Node test environments have neither, so define them before modules load.
const g = globalThis as Record<string, unknown>;
if (typeof g.self === 'undefined') g.self = globalThis;
if (typeof g.window === 'undefined') g.window = globalThis;

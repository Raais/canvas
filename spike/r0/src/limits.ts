export const LIMITS = {
  executionMs: 5_000,
  watchdogGraceMs: 250,
  compileMs: 10_000,
  guestHeapBytes: 64 * 1024 * 1024,
  wasmMemoryBytes: 128 * 1024 * 1024,
  wasmMemoryPages: (128 * 1024 * 1024) / 65_536,
  stackBytes: 512 * 1024,
  sourceBytes: 256 * 1024,
  emittedBytes: 2 * 1024 * 1024,
  inputChars: 2_000_000,
  inputBytes: 2 * 1024 * 1024,
  resultChars: 2_000_000,
  resultBytes: 2 * 1024 * 1024,
  consoleEntries: 500,
  consoleBytes: 256 * 1024,
  inspectDepth: 32,
  inspectEntries: 10_000,
  inspectStringChars: 8_192,
  inspectKeyChars: 256,
  inspectArrayItems: 1_000,
  errorChars: 8_192,
  errorBytes: 8_192,
  diagnosticCount: 50,
  diagnosticChars: 2_000,
  promiseJobs: 10_000,
  queueSize: 8,
  testOnlyGuestHeapBytes: 256 * 1024 * 1024,
} as const;

export const ENGINES = ['quickjs-wasi', 'quickjs-emscripten-ng'] as const;
export type EngineId = (typeof ENGINES)[number];

export const ENGINE_INFO: Record<EngineId, { wrapper: string; engine: string; label: string; approved: boolean }> = {
  'quickjs-wasi': {
    wrapper: 'quickjs-wasi@3.12.0',
    engine: 'QuickJS-NG 0.19.0',
    label: 'quickjs-wasi 3.12.0 / QuickJS-NG 0.19.0 capped',
    approved: true,
  },
  'quickjs-emscripten-ng': {
    wrapper: 'quickjs-emscripten@0.32.0 + @jitl/quickjs-ng-wasmfile-release-sync@0.32.0',
    engine: 'QuickJS-NG 0.12.1',
    label: 'experimental/unapproved quickjs-emscripten 0.32.0 / QuickJS-NG 0.12.1',
    approved: false,
  },
};

export const SELECTED_ENGINE: EngineId = 'quickjs-wasi';
export const CAPPED_WASM_SHA256 = '138cd1426f303b0508b0aad7f04f391eabcb919011c800f5922dc053d37f21aa';
export const CAPPED_WASM_MAX_PAGES = 2048;

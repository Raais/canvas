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
  consoleArgs: 32,
  bigintBytes: 4_096,
  draftBytes: 5 * 1024 * 1024,
} as const;

export const ENGINE_LABEL = 'quickjs-wasi 3.12.0 / QuickJS-NG 0.19.0 capped';
export const COMPILER_VERSION = '6.0.3';
export const COMPILER_TARGET = 'ES2022';
export const CAPPED_WASM_SHA256 = '138cd1426f303b0508b0aad7f04f391eabcb919011c800f5922dc053d37f21aa';
export const CAPPED_WASM_MAX_PAGES = 2048;
export const CAPPED_WASM_RAW_BYTES = 810_830;

export const EXPECTED_WASM_IMPORTS = [
  'env.host_get_timezone_offset',
  'env.host_interrupt',
  'env.host_promise_rejection',
  'env.host_module_normalize',
  'env.host_module_load',
  'env.host_call',
  'wasi_snapshot_preview1.clock_time_get',
  'wasi_snapshot_preview1.fd_close',
  'wasi_snapshot_preview1.fd_fdstat_get',
  'wasi_snapshot_preview1.fd_seek',
  'wasi_snapshot_preview1.fd_write',
  'wasi_snapshot_preview1.random_get',
] as const;

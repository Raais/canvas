import { describe, expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { inspectWasm } from '../scripts/wasm-inspect-lib';
import { CAPPED_WASM_MAX_PAGES, CAPPED_WASM_SHA256 } from '../src/limits';

const wasmPath = resolve(import.meta.dirname, '../engine/quickjs-capped.wasm');

describe('capped WASM asset', () => {
  test('defines a 128 MiB maximum and matches the pinned hash', () => {
    const inspected = inspectWasm(wasmPath, 'spike/r0/engine/quickjs-capped.wasm');
    expect(inspected.sha256).toBe(CAPPED_WASM_SHA256);
    expect(inspected.memories).toEqual([{ kind: 'defined', min: 18, max: CAPPED_WASM_MAX_PAGES }]);
    expect(inspected.imports.map((item) => `${item.module}.${item.name}`)).toEqual([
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
    ]);
  });

  test('published uncapped binary is not the selected asset', () => {
    const published = inspectWasm(resolve(import.meta.dirname, '../../../node_modules/quickjs-wasi/quickjs.wasm'), 'node_modules/quickjs-wasi/quickjs.wasm');
    expect(published.sha256).not.toBe(CAPPED_WASM_SHA256);
    expect(published.memories[0]?.max).toBeNull();
  });
});

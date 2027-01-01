import { describe, expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { inspectWasm } from './inspect-wasm';
import { CAPPED_WASM_MAX_PAGES, CAPPED_WASM_SHA256, EXPECTED_WASM_IMPORTS } from './limits';

declare const Bun: { file(path: URL): { text(): Promise<string> } };

describe('production capped WASM asset', () => {
  test('defines a 128 MiB maximum and matches the pinned hash', () => {
    const inspected = inspectWasm(resolve(import.meta.dirname, 'engine/quickjs-capped.wasm'));
    expect(inspected.sha256).toBe(CAPPED_WASM_SHA256);
    expect(inspected.memories).toEqual([{ kind: 'defined', min: 18, max: CAPPED_WASM_MAX_PAGES }]);
    expect(inspected.imports.map((item) => `${item.module}.${item.name}`)).toEqual([...EXPECTED_WASM_IMPORTS]);
  });

  test('production runtime sources omit experimental surfaces', async () => {
    const worker = await Bun.file(new URL('./runtime.worker.ts', import.meta.url)).text();
    const controller = await Bun.file(new URL('./controller.ts', import.meta.url)).text();
    expect(worker.includes('run-memory-cap-test')).toBe(false);
    expect(worker.includes('emscripten')).toBe(false);
    expect(worker.includes('guestHeapBytes')).toBe(false);
    expect(controller.includes('quickjs-emscripten')).toBe(false);
  });
});

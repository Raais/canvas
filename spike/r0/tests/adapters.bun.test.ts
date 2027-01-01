import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runEmscripten } from '../src/adapters/emscripten-adapter';
import { runWasi } from '../src/adapters/wasi-adapter';
import { LIMITS } from '../src/limits';
import { utf8Bytes } from '../src/protocol';

const repo = resolve(import.meta.dirname, '../../..');
const wasiWasm = readFileSync(resolve(repo, 'spike/r0/engine/quickjs-capped.wasm'));
const emscriptenWasm = readFileSync(resolve(repo, 'node_modules/@jitl/quickjs-ng-wasmfile-release-sync/dist/emscripten-module.wasm'));

function wasiBytes(): ArrayBuffer {
  return wasiWasm.buffer.slice(wasiWasm.byteOffset, wasiWasm.byteOffset + wasiWasm.byteLength);
}
function emscriptenBytes(): ArrayBuffer {
  return emscriptenWasm.buffer.slice(emscriptenWasm.byteOffset, emscriptenWasm.byteOffset + emscriptenWasm.byteLength);
}

describe('R0.1 adapters under Bun (not browser evidence)', () => {
  test('quickjs-wasi captures console output', async () => {
    const result = await runWasi({
      engine: 'quickjs-wasi',
      source: 'console.log("a"); console.warn("b"); 1',
      inputJson: 'null',
      timeoutMs: 5000,
      wasmBytes: wasiBytes(),
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.console.map((entry) => entry.text).join(',')).toBe('a,b');
  });

  test('quickjs-wasi evaluates arithmetic and isolates window', async () => {
    const result = await runWasi({
      engine: 'quickjs-wasi',
      source: 'typeof window + ":" + (1+2)',
      inputJson: 'null',
      timeoutMs: 5000,
      wasmBytes: wasiBytes(),
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toEqual({ tag: 'string', value: 'undefined:3' });
  });

  test('quickjs-emscripten evaluates arithmetic', async () => {
    const result = await runEmscripten({
      engine: 'quickjs-emscripten-ng',
      source: '1+2',
      inputJson: 'null',
      timeoutMs: 5000,
      wasmBytes: emscriptenBytes(),
      emscriptenWasmBytes: emscriptenBytes(),
    });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toEqual({ tag: 'number', value: 3 });
  });

  test('fresh wasi VMs do not share globals', async () => {
    const first = await runWasi({
      engine: 'quickjs-wasi',
      source: 'globalThis.secret = 99; input.n = 7; 1',
      inputJson: '{"n":1}',
      timeoutMs: 5000,
      wasmBytes: wasiBytes(),
    });
    expect(first.ok).toBe(true);
    const second = await runWasi({
      engine: 'quickjs-wasi',
      source: 'typeof secret + ":" + input.n',
      inputJson: '{"n":1}',
      timeoutMs: 5000,
      wasmBytes: wasiBytes(),
    });
    expect(second.ok).toBe(true);
    if (second.ok) expect(second.value).toEqual({ tag: 'string', value: 'undefined:1' });
  });

  test('wide objects stop at the shared entry budget', async () => {
    const result = await runWasi({
      engine: 'quickjs-wasi',
      source: 'const o = {}; for (let i = 0; i < 20000; i++) o["k"+i] = i; o',
      inputJson: 'null',
      timeoutMs: 5000,
      wasmBytes: wasiBytes(),
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.tag).toBe('object');
      const entries = result.value.value as unknown[];
      expect(entries.length).toBeLessThanOrEqual(LIMITS.inspectEntries);
      expect(result.value.truncated).toBe(true);
    }
  });

  test('console flood stays within the UTF-8 byte budget', async () => {
    const result = await runWasi({
      engine: 'quickjs-wasi',
      source: 'for (let i = 0; i < 200; i++) console.log("😀".repeat(400)); 1',
      inputJson: 'null',
      timeoutMs: 5000,
      wasmBytes: wasiBytes(),
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      const bytes = result.console.reduce((sum, entry) => sum + utf8Bytes(entry.text), 0);
      expect(bytes).toBeLessThanOrEqual(LIMITS.consoleBytes);
      expect(result.console.length).toBeLessThanOrEqual(LIMITS.consoleEntries);
      expect(result.consoleTruncated).toBe(true);
    }
  });

  test('thrown long strings are bounded and the next run succeeds', async () => {
    const thrown = await runWasi({
      engine: 'quickjs-wasi',
      source: 'throw "x".repeat(20000)',
      inputJson: 'null',
      timeoutMs: 5000,
      wasmBytes: wasiBytes(),
    });
    expect(thrown.ok).toBe(false);
    if (!thrown.ok) {
      expect(thrown.kind).toBe('runtime-error');
      expect(thrown.message.length).toBeLessThanOrEqual(LIMITS.errorChars + 1);
    }
    const next = await runWasi({
      engine: 'quickjs-wasi',
      source: '2+2',
      inputJson: 'null',
      timeoutMs: 5000,
      wasmBytes: wasiBytes(),
    });
    expect(next.ok).toBe(true);
    if (next.ok) expect(next.value).toEqual({ tag: 'number', value: 4 });
  });

  test('long keys, oversized strings, proxies, and throwing toJSON stay bounded', async () => {
    const longKey = await runWasi({
      engine: 'quickjs-wasi',
      source: '({ ["k".repeat(300)]: 1 })',
      inputJson: 'null',
      timeoutMs: 5000,
      wasmBytes: wasiBytes(),
    });
    expect(longKey.ok).toBe(true);

    const oversized = await runWasi({
      engine: 'quickjs-wasi',
      source: '"x".repeat(3000000)',
      inputJson: 'null',
      timeoutMs: 5000,
      wasmBytes: wasiBytes(),
    });
    if (oversized.ok) expect(oversized.value.tag).toBe('truncated');
    else expect(['unsupported-output', 'memory-limit', 'runtime-error']).toContain(oversized.kind);

    const proxy = await runWasi({
      engine: 'quickjs-wasi',
      source: 'new Proxy({ a: 1 }, { get() { throw new Error("proxy-get"); } })',
      inputJson: 'null',
      timeoutMs: 5000,
      wasmBytes: wasiBytes(),
    });
    expect(proxy.ok || (!proxy.ok && proxy.kind !== 'timeout')).toBe(true);

    const toJson = await runWasi({
      engine: 'quickjs-wasi',
      source: '({ a: 1, toJSON() { throw new Error("toJSON"); } })',
      inputJson: 'null',
      timeoutMs: 5000,
      wasmBytes: wasiBytes(),
    });
    expect(toJson.ok).toBe(true);
    if (toJson.ok) {
      expect(toJson.value.tag).toBe('object');
      const entries = toJson.value.value as Array<[string, { tag: string; value?: number }]>;
      expect(entries.find((item) => item[0] === 'a')?.[1].value).toBe(1);
    }
  });

  test('raised test-only heap still cannot exceed the 128 MiB WASM ceiling', async () => {
    const result = await runWasi({
      engine: 'quickjs-wasi',
      source: 'new ArrayBuffer(160*1024*1024).byteLength',
      inputJson: 'null',
      timeoutMs: 8000,
      wasmBytes: wasiBytes(),
      guestHeapBytes: LIMITS.testOnlyGuestHeapBytes,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(['memory-limit', 'runtime-error', 'internal-trap']).toContain(result.kind);
      expect(result.linearMemoryBytes ?? 0).toBeLessThanOrEqual(LIMITS.wasmMemoryBytes);
    }
  });
});

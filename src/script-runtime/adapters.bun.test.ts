import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runWasi } from './adapters/wasi-adapter';
import { LIMITS } from './limits';
import { utf8Bytes } from './utf8';

const wasm = readFileSync(resolve(import.meta.dirname, 'engine/quickjs-capped.wasm'));

function wasmBytes(): ArrayBuffer {
  return wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength);
}

describe('production QuickJS adapter under Bun', () => {
  test('evaluates arithmetic, console, and isolates window', async () => {
    const result = await runWasi({
      source: 'console.log("a"); typeof window + ":" + (1+2)',
      inputJson: 'null',
      timeoutMs: 5000,
      wasmBytes: wasmBytes(),
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toEqual({ tag: 'string', value: 'undefined:3' });
      expect(result.console[0]?.text).toBe('a');
    }
  });

  test('fresh VMs do not share globals and blank input is null', async () => {
    const first = await runWasi({
      source: 'globalThis.secret = 99; input === null',
      inputJson: 'null',
      timeoutMs: 5000,
      wasmBytes: wasmBytes(),
    });
    expect(first.ok).toBe(true);
    const second = await runWasi({
      source: 'typeof secret',
      inputJson: 'null',
      timeoutMs: 5000,
      wasmBytes: wasmBytes(),
    });
    expect(second.ok).toBe(true);
    if (second.ok) expect(second.value).toEqual({ tag: 'string', value: 'undefined' });
  });

  test('does not invoke getters, proxies, or thenables while encoding', async () => {
    const getter = await runWasi({
      source: '({ get x() { throw new Error("getter"); } })',
      inputJson: 'null',
      timeoutMs: 5000,
      wasmBytes: wasmBytes(),
    });
    expect(getter.ok).toBe(true);
    if (getter.ok) {
      expect(getter.value.tag).toBe('object');
      const entries = getter.value.value as Array<[string, { tag: string }]>;
      expect(entries[0]?.[1].tag).toBe('accessor');
    }

    const proxy = await runWasi({
      source: 'new Proxy({ a: 1 }, { get() { throw new Error("proxy-get"); }, ownKeys() { throw new Error("ownKeys"); } })',
      inputJson: 'null',
      timeoutMs: 5000,
      wasmBytes: wasmBytes(),
    });
    expect(proxy.ok).toBe(true);
    if (proxy.ok) expect(proxy.value).toEqual({ tag: 'unsupported', text: 'proxy' });

    const thenable = await runWasi({
      source: '({ then() { throw new Error("then"); }, a: 1 })',
      inputJson: 'null',
      timeoutMs: 5000,
      wasmBytes: wasmBytes(),
    });
    expect(thenable.ok).toBe(true);
    if (thenable.ok) expect(thenable.value.tag).toBe('object');
  });

  test('charges sparse holes and oversized keys against the shared budget', async () => {
    const sparse = await runWasi({
      source: 'const a = []; a[50] = 1; a',
      inputJson: 'null',
      timeoutMs: 5000,
      wasmBytes: wasmBytes(),
    });
    expect(sparse.ok).toBe(true);
    if (sparse.ok) {
      expect(sparse.value.tag).toBe('array');
      expect((sparse.value.value as unknown[]).length).toBe(51);
    }
    const longKey = await runWasi({
      source: '({ ["k".repeat(300)]: 1 })',
      inputJson: 'null',
      timeoutMs: 5000,
      wasmBytes: wasmBytes(),
    });
    expect(longKey.ok).toBe(true);
    if (longKey.ok) expect(longKey.value.truncated).toBe(true);
  });

  test('syntax and runtime errors include a source line', async () => {
    const syntax = await runWasi({
      source: 'const x = ;',
      inputJson: 'null',
      timeoutMs: 5000,
      wasmBytes: wasmBytes(),
    });
    expect(syntax.ok).toBe(false);
    if (!syntax.ok) {
      expect(syntax.kind).toBe('syntax-error');
      expect(syntax.line).not.toBeNull();
    }
    const runtime = await runWasi({
      source: 'throw new Error("boom")',
      inputJson: 'null',
      timeoutMs: 5000,
      wasmBytes: wasmBytes(),
    });
    expect(runtime.ok).toBe(false);
    if (!runtime.ok) {
      expect(runtime.kind).toBe('runtime-error');
      expect(runtime.message.includes('boom')).toBe(true);
      expect(runtime.line).not.toBeNull();
    }
  });

  test('console flood stays within budget and heap exhaustion recovers', async () => {
    const flood = await runWasi({
      source: 'for (let i = 0; i < 200; i++) console.log("😀".repeat(400)); 1',
      inputJson: 'null',
      timeoutMs: 5000,
      wasmBytes: wasmBytes(),
    });
    expect(flood.ok).toBe(true);
    if (flood.ok) {
      const bytes = flood.console.reduce((sum, entry) => sum + utf8Bytes(entry.text), 0);
      expect(bytes).toBeLessThanOrEqual(LIMITS.consoleBytes);
      expect(flood.consoleTruncated).toBe(true);
    }
    const memory = await runWasi({
      source: 'new ArrayBuffer(80*1024*1024).byteLength',
      inputJson: 'null',
      timeoutMs: 8000,
      wasmBytes: wasmBytes(),
    });
    expect(memory.ok).toBe(false);
    const next = await runWasi({
      source: '42',
      inputJson: 'null',
      timeoutMs: 5000,
      wasmBytes: wasmBytes(),
    });
    expect(next.ok).toBe(true);
    if (next.ok) expect(next.value).toEqual({ tag: 'number', value: 42 });
  });

  test('raised test-only heap still cannot exceed the 128 MiB WASM ceiling', async () => {
    const result = await runWasi({
      source: 'new ArrayBuffer(160*1024*1024).byteLength',
      inputJson: 'null',
      timeoutMs: 8000,
      wasmBytes: wasmBytes(),
      guestHeapBytes: 256 * 1024 * 1024,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.linearMemoryBytes ?? 0).toBeLessThanOrEqual(LIMITS.wasmMemoryBytes);
  });
});

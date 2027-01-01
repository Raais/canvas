import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { runEmscripten } from '../src/adapters/emscripten-adapter';
import { runWasi } from '../src/adapters/wasi-adapter';

const repo = resolve(import.meta.dirname, '../../..');
const wasiWasm = readFileSync(resolve(repo, 'node_modules/quickjs-wasi/quickjs.wasm'));
const emscriptenWasm = readFileSync(resolve(repo, 'node_modules/@jitl/quickjs-ng-wasmfile-release-sync/dist/emscripten-module.wasm'));

function wasiBytes(): ArrayBuffer {
  return wasiWasm.buffer.slice(wasiWasm.byteOffset, wasiWasm.byteOffset + wasiWasm.byteLength);
}
function emscriptenBytes(): ArrayBuffer {
  return emscriptenWasm.buffer.slice(emscriptenWasm.byteOffset, emscriptenWasm.byteOffset + emscriptenWasm.byteLength);
}

describe('R0 adapters under Bun (not browser evidence)', () => {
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
});

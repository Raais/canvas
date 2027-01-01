import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import ts from 'browser-typescript/lib/typescript.js';
import { runWasi } from './adapters/wasi-adapter';
import { mapGeneratedPosition } from './source-map';

const wasm = readFileSync(resolve(import.meta.dirname, 'engine/quickjs-capped.wasm'));

describe('TypeScript runtime source mapping', () => {
  test('maps a TypeScript runtime error back to the original line', async () => {
    const source = 'const n: number = 1;\nthrow new Error("ts-boom");\n';
    const transpiled = ts.transpileModule(source, {
      fileName: 'script.ts',
      compilerOptions: {
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
        sourceMap: true,
      },
    });
    const result = await runWasi({
      source: transpiled.outputText,
      inputJson: 'null',
      timeoutMs: 5000,
      wasmBytes: wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.byteLength),
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.kind).toBe('runtime-error');
    expect(result.message.includes('ts-boom')).toBe(true);
    expect(result.line).not.toBeNull();
    const mapped = mapGeneratedPosition(transpiled.sourceMapText ?? null, result.line ?? 1, result.column ?? 1);
    expect(mapped).not.toBeNull();
    expect(mapped?.line).toBe(2);
  });
});

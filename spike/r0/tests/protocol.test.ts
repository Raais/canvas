import { describe, expect, test } from 'bun:test';
import {
  parseInputText,
  validateCompileRequest,
  validateCompileResult,
  validateEncodedValue,
  validateMemoryCapTestRequest,
  validateRunRequest,
  validateRunResult,
} from '../src/protocol';

describe('R0.1 protocol validators', () => {
  test('accepts a bounded run request', () => {
    const checked = validateRunRequest({
      type: 'run',
      jobId: 'job-1',
      generation: 1,
      engine: 'quickjs-wasi',
      language: 'javascript',
      source: '1+1',
      inputText: '',
      timeoutMs: 5000,
    });
    expect(checked.ok).toBe(true);
  });

  test('rejects oversized source, unknown engines, and public heap overrides', () => {
    expect(validateRunRequest({
      type: 'run',
      jobId: 'job-1',
      generation: 1,
      engine: 'host',
      language: 'javascript',
      source: '1',
      inputText: '',
      timeoutMs: 5000,
    }).ok).toBe(false);
    expect(validateRunRequest({
      type: 'run',
      jobId: 'job-1',
      generation: 1,
      engine: 'quickjs-wasi',
      language: 'javascript',
      source: 'x'.repeat(3_000_000),
      inputText: '',
      timeoutMs: 5000,
    }).ok).toBe(false);
    expect(validateRunRequest({
      type: 'run',
      jobId: 'job-1',
      generation: 1,
      engine: 'quickjs-wasi',
      language: 'javascript',
      source: '1',
      inputText: '',
      timeoutMs: 5000,
      guestHeapBytes: 256 * 1024 * 1024,
    }).ok).toBe(false);
  });

  test('rejects malformed compile requests and non-JSON input', () => {
    expect(validateCompileRequest({ type: 'compile', jobId: 'bad id', generation: 1, source: '1' }).ok).toBe(false);
    expect(parseInputText('{').ok).toBe(false);
    expect(parseInputText('').ok).toBe(true);
  });

  test('rejects malformed worker results and unknown tags', () => {
    expect(validateRunResult({ type: 'result', kind: 'success' })).toBe(false);
    expect(validateEncodedValue({ tag: 'mystery' })).toBe(false);
    expect(validateRunResult({
      type: 'result',
      jobId: 'job-1',
      generation: 1,
      kind: 'success',
      engine: 'quickjs-wasi',
      engineLabel: 'quickjs-wasi',
      value: { tag: 'number', value: 3 },
      console: [],
      consoleTruncated: false,
      durationMs: 1,
      vmStartMs: 1,
      linearMemoryBytes: 1,
    })).toBe(true);
    expect(validateRunResult({
      type: 'result',
      jobId: 'job-1',
      generation: 1,
      kind: 'success',
      engine: 'quickjs-wasi',
      engineLabel: 'quickjs-wasi',
      value: { tag: 'not-a-tag' },
      console: [],
      consoleTruncated: false,
      durationMs: 1,
      vmStartMs: 1,
      linearMemoryBytes: 1,
    })).toBe(false);
  });

  test('rejects malformed compiler success and accepts a bounded compile result', () => {
    expect(validateCompileResult({
      type: 'compiled',
      jobId: 'job-1',
      generation: 1,
      ok: true,
      js: '1',
      sourceMap: null,
      diagnostics: [],
      compilerVersion: '6.0.3',
      target: 'ES2022',
      durationMs: 1,
    })).toBe(true);
    expect(validateCompileResult({
      type: 'compiled',
      jobId: 'job-1',
      generation: 1,
      ok: true,
      js: 1,
      diagnostics: [],
    })).toBe(false);
  });

  test('memory-cap test requests cannot select the unapproved engine', () => {
    expect(validateMemoryCapTestRequest({
      type: 'run-memory-cap-test',
      jobId: 'memcap-1',
      generation: 1,
      engine: 'quickjs-emscripten-ng',
      source: '1',
      timeoutMs: 1000,
    }).ok).toBe(false);
  });
});

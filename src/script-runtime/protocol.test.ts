import { describe, expect, test } from 'bun:test';
import { LIMITS } from './limits';
import {
  parseInputText,
  serializedEncodedSize,
  validateCompileRequest,
  validateEncodedValue,
  validateRunRequest,
  validateRunResult,
} from './protocol';
import { utf8Bytes } from './utf8';

describe('R1 protocol validators', () => {
  test('accepts a JS-only runtime request and rejects heap overrides', () => {
    expect(validateRunRequest({
      type: 'run',
      jobId: 'job-1',
      generation: 1,
      language: 'javascript',
      source: '1+1',
      inputText: '',
      timeoutMs: 5000,
    }).ok).toBe(true);
    expect(validateRunRequest({
      type: 'run',
      jobId: 'job-1',
      generation: 1,
      language: 'javascript',
      source: '1',
      inputText: '',
      timeoutMs: 5000,
      guestHeapBytes: 256 * 1024 * 1024,
    }).ok).toBe(false);
    expect(validateRunRequest({
      type: 'run-memory-cap-test',
      jobId: 'job-1',
      generation: 1,
      language: 'javascript',
      source: '1',
      inputText: '',
      timeoutMs: 5000,
    }).ok).toBe(false);
    expect(validateRunRequest({
      type: 'run',
      jobId: 'job-1',
      generation: 1,
      language: 'javascript',
      source: '1',
      inputText: '',
      timeoutMs: 30_000,
    }).ok).toBe(false);
    expect(validateRunRequest({
      type: 'run',
      jobId: 'job-1',
      generation: 1,
      language: 'javascript',
      source: '1',
      inputText: '',
      timeoutMs: 1_000,
    }).ok).toBe(false);
  });

  test('rejects encoded strings whose JSON serialization exceeds the transport budget', () => {
    const quotes = '"'.repeat(1_200_000);
    const encoded = { tag: 'string' as const, value: quotes };
    const serialized = serializedEncodedSize(encoded);
    expect(utf8Bytes(quotes)).toBeLessThanOrEqual(LIMITS.resultBytes);
    expect(serialized.bytes).toBeGreaterThan(LIMITS.resultBytes);
    expect(validateEncodedValue(encoded)).toBe(false);
    expect(validateRunResult({
      type: 'result',
      jobId: 'job-1',
      generation: 1,
      kind: 'success',
      engineLabel: 'quickjs-wasi',
      value: encoded,
      console: [],
      consoleTruncated: false,
      durationMs: 1,
      vmStartMs: 1,
      linearMemoryBytes: 1,
    })).toBe(false);
  });

  test('rejects malformed compile requests, extra fields, and invalid JSON input', () => {
    expect(validateCompileRequest({ type: 'compile', jobId: 'job-1', generation: 1, language: 'typescript', source: '1' }).ok).toBe(true);
    expect(validateCompileRequest({ type: 'compile', jobId: 'bad id', generation: 1, language: 'typescript', source: '1' }).ok).toBe(false);
    expect(parseInputText('{').ok).toBe(false);
    expect(parseInputText('').ok).toBe(true);
  });

  test('rejects malformed tagged results and extra fields', () => {
    expect(validateEncodedValue({ tag: 'mystery' })).toBe(false);
    expect(validateEncodedValue({ tag: 'number', value: Number.NaN })).toBe(false);
    expect(validateRunResult({
      type: 'result',
      jobId: 'job-1',
      generation: 1,
      kind: 'success',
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
      engineLabel: 'quickjs-wasi',
      value: { tag: 'number', value: 3, extra: true },
      console: [],
      consoleTruncated: false,
      durationMs: 1,
      vmStartMs: 1,
      linearMemoryBytes: 1,
    })).toBe(false);
  });
});

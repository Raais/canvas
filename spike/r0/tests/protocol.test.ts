import { describe, expect, test } from 'bun:test';
import { parseInputText, validateCompileRequest, validateRunRequest, validateRunResult } from '../src/protocol';

describe('R0 protocol validators', () => {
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

  test('rejects oversized source and unknown engines', () => {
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
      source: 'x'.repeat(300_000),
      inputText: '',
      timeoutMs: 5000,
    }).ok).toBe(false);
  });

  test('rejects malformed compile requests and non-JSON input', () => {
    expect(validateCompileRequest({ type: 'compile', jobId: 'bad id', generation: 1, source: '1' }).ok).toBe(false);
    expect(parseInputText('{').ok).toBe(false);
    expect(parseInputText('').ok).toBe(true);
  });

  test('rejects malformed worker results', () => {
    expect(validateRunResult({ type: 'result', kind: 'success' })).toBe(false);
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
  });
});

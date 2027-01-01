import { describe, expect, test } from 'bun:test';
import { formatEncodedPreview, formatResultCopy } from './copy';
import { LIMITS } from './limits';

describe('result copy and preview', () => {
  test('copies a complete long string and only previews it in the tree', () => {
    const text = 'x'.repeat(LIMITS.inspectStringChars + 50);
    const value = { tag: 'string' as const, value: text };
    const copied = formatResultCopy(value);
    expect(copied.mode).toBe('string');
    expect(copied.text).toBe(text);
    expect(copied.text.length).toBe(LIMITS.inspectStringChars + 50);
    const preview = formatEncodedPreview(value);
    expect(preview.length).toBeLessThanOrEqual(LIMITS.inspectStringChars + 8);
    expect(preview.includes('…')).toBe(true);
  });

  test('labels truncated values as preview copies', () => {
    const copied = formatResultCopy({ tag: 'string', value: 'partial', truncated: true });
    expect(copied.mode).toBe('preview');
  });
});

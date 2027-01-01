import { describe, expect, test } from 'bun:test';
import { clipToLimits, utf8Bytes } from './utf8';
import { LIMITS } from './limits';

describe('utf8 clipping', () => {
  test('counts isolated surrogates as three bytes', () => {
    expect(utf8Bytes('\uD800')).toBe(3);
    expect(utf8Bytes('😀')).toBe(4);
  });

  test('keeps ellipsis inside character and byte caps', () => {
    const exact = 'a'.repeat(LIMITS.errorChars);
    expect(clipToLimits(exact, LIMITS.errorChars, LIMITS.errorBytes)).toBe(exact);
    const over = `${exact}b`;
    const clipped = clipToLimits(over, LIMITS.errorChars, LIMITS.errorBytes);
    expect(clipped.length).toBeLessThanOrEqual(LIMITS.errorChars);
    expect(utf8Bytes(clipped)).toBeLessThanOrEqual(LIMITS.errorBytes);
    expect(clipped.endsWith('…')).toBe(true);
  });

  test('clips emoji without exceeding the byte budget', () => {
    const text = '😀'.repeat(3000);
    const clipped = clipToLimits(text, LIMITS.errorChars, LIMITS.errorBytes);
    expect(clipped.length).toBeLessThanOrEqual(LIMITS.errorChars);
    expect(utf8Bytes(clipped)).toBeLessThanOrEqual(LIMITS.errorBytes);
  });
});

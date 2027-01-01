import { describe, expect, test } from 'bun:test';
import { clipToLimits, jsonStringUtf8Bytes, utf8Bytes } from './utf8';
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

  test('counts JSON escaping for quotes, controls, and lone surrogates', () => {
    expect(jsonStringUtf8Bytes('"')).toBe(utf8Bytes(JSON.stringify('"')));
    expect(jsonStringUtf8Bytes('\n')).toBe(utf8Bytes(JSON.stringify('\n')));
    expect(jsonStringUtf8Bytes('\u0001')).toBe(utf8Bytes(JSON.stringify('\u0001')));
    expect(jsonStringUtf8Bytes('\uD800')).toBe(utf8Bytes(JSON.stringify('\uD800')));
    expect(jsonStringUtf8Bytes('😀')).toBe(utf8Bytes(JSON.stringify('😀')));
  });

  test('clips emoji without exceeding the byte budget', () => {
    const text = '😀'.repeat(3000);
    const clipped = clipToLimits(text, LIMITS.errorChars, LIMITS.errorBytes);
    expect(clipped.length).toBeLessThanOrEqual(LIMITS.errorChars);
    expect(utf8Bytes(clipped)).toBeLessThanOrEqual(LIMITS.errorBytes);
  });
});

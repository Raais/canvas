import { LIMITS } from '../limits';
import { utf8Bytes } from '../protocol';

export class BoundedGuestError extends Error {
  readonly kindHint: 'runtime-error' | 'memory-limit' | 'timeout' | 'syntax-error' | 'internal-trap';

  constructor(message: string, kindHint: BoundedGuestError['kindHint'] = 'runtime-error') {
    super(message.slice(0, LIMITS.errorChars));
    this.name = 'BoundedGuestError';
    this.kindHint = kindHint;
  }
}

export function clipHostText(text: string, maxChars = LIMITS.errorChars, maxBytes = LIMITS.errorBytes): string {
  let clipped = text.length > maxChars ? `${text.slice(0, maxChars)}…` : text;
  if (utf8Bytes(clipped) <= maxBytes) return clipped;
  let cut = Math.min(clipped.length, maxChars);
  while (cut > 0 && utf8Bytes(clipped.slice(0, cut)) > maxBytes) cut -= 1;
  return `${clipped.slice(0, cut)}…`;
}

export function conservativeUtf8Bound(utf16Length: number): number {
  return utf16Length * 3;
}

export function canCopyUtf16(length: number, maxChars: number, maxBytes: number): boolean {
  if (!Number.isFinite(length) || length < 0) return false;
  if (length > maxChars) return false;
  // UTF-8 is at least one byte per UTF-16 code unit for this bound: if the
  // UTF-16 length already exceeds the byte budget, the copy cannot fit.
  // Worst-case UTF-8 expansion is checked after the bounded copy.
  return length <= maxBytes;
}

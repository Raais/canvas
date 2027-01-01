import { LIMITS } from '../limits';
import { clipToLimits } from '../utf8';

export class BoundedGuestError extends Error {
  readonly kindHint: 'runtime-error' | 'memory-limit' | 'timeout' | 'syntax-error' | 'internal-trap';
  readonly line: number | null;
  readonly column: number | null;

  constructor(
    message: string,
    kindHint: BoundedGuestError['kindHint'] = 'runtime-error',
    line: number | null = null,
    column: number | null = null,
  ) {
    super(clipToLimits(message, LIMITS.errorChars, LIMITS.errorBytes));
    this.name = 'BoundedGuestError';
    this.kindHint = kindHint;
    this.line = line;
    this.column = column;
  }
}

export function clipError(text: string): string {
  return clipToLimits(text, LIMITS.errorChars, LIMITS.errorBytes);
}

export function canCopyUtf16(length: number, maxChars: number, maxBytes: number): boolean {
  if (!Number.isFinite(length) || length < 0) return false;
  if (length > maxChars) return false;
  return length <= maxBytes;
}

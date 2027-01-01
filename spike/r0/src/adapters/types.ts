import type { ConsoleEntry, EncodedValue, ResultKind } from '../protocol';
import { parseEncoded as parseEncodedPayload } from '../protocol';
import type { EngineId } from '../limits';

export interface AdapterSuccess {
  ok: true;
  value: EncodedValue;
  console: ConsoleEntry[];
  consoleTruncated: boolean;
  vmStartMs: number;
  linearMemoryBytes: number | null;
  engineLabel: string;
}

export interface AdapterFailure {
  ok: false;
  kind: Exclude<ResultKind, 'success' | 'cancelled' | 'invalid-request'>;
  message: string;
  line: number | null;
  column: number | null;
  console: ConsoleEntry[];
  consoleTruncated: boolean;
  engineLabel: string;
  linearMemoryBytes: number | null;
}

export type AdapterResult = AdapterSuccess | AdapterFailure;

export interface RunOptions {
  engine: EngineId;
  source: string;
  inputJson: string;
  timeoutMs: number;
  wasmBytes: ArrayBuffer;
  emscriptenWasmBytes?: ArrayBuffer;
  guestHeapBytes?: number;
}

export function parseEncoded(text: string): EncodedValue {
  return parseEncodedPayload(text);
}

export function classifyEngineError(message: string): AdapterFailure['kind'] {
  const lower = message.toLowerCase();
  if (lower.includes('out of memory') || lower.includes('memory limit')) return 'memory-limit';
  if (lower.includes('interrupted')) return 'timeout';
  if (
    lower.includes('syntaxerror')
    || lower.includes('unexpected')
    || lower.includes('expected')
    || lower.includes('unterminated')
  ) return 'syntax-error';
  if (lower.includes('aborted') || lower.includes('runtimeerror')) return 'internal-trap';
  return 'runtime-error';
}

export function extractLine(message: string): { line: number | null; column: number | null } {
  const match = message.match(/:(\d+):(\d+)/) ?? message.match(/:(\d+)(?:\D|$)/);
  if (!match) return { line: null, column: null };
  return { line: Number(match[1]), column: match[2] ? Number(match[2]) : null };
}

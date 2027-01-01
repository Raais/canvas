import { ENGINES, LIMITS, type EngineId } from './limits';

export type Language = 'javascript' | 'typescript';

export type ResultKind =
  | 'success'
  | 'cancelled'
  | 'timeout'
  | 'memory-limit'
  | 'syntax-error'
  | 'compile-error'
  | 'runtime-error'
  | 'unsupported-output'
  | 'invalid-request'
  | 'unavailable-engine'
  | 'internal-trap';

export interface ConsoleEntry {
  level: 'log' | 'info' | 'warn' | 'error';
  text: string;
}

export interface RunRequest {
  type: 'run';
  jobId: string;
  generation: number;
  engine: EngineId;
  language: Language;
  source: string;
  inputText: string;
  timeoutMs: number;
}

export interface EncodedValue {
  tag:
    | 'undefined'
    | 'null'
    | 'boolean'
    | 'number'
    | 'string'
    | 'bigint'
    | 'array'
    | 'object'
    | 'cycle'
    | 'accessor'
    | 'truncated'
    | 'unsupported';
  value?: unknown;
  text?: string;
}

export interface RunSuccess {
  type: 'result';
  jobId: string;
  generation: number;
  kind: 'success';
  engine: EngineId;
  engineLabel: string;
  value: EncodedValue;
  console: ConsoleEntry[];
  consoleTruncated: boolean;
  durationMs: number;
  vmStartMs: number;
  linearMemoryBytes: number | null;
}

export interface RunFailure {
  type: 'result';
  jobId: string;
  generation: number;
  kind: Exclude<ResultKind, 'success'>;
  engine: EngineId;
  engineLabel: string;
  message: string;
  line: number | null;
  column: number | null;
  console: ConsoleEntry[];
  consoleTruncated: boolean;
  durationMs: number;
}

export type RunResult = RunSuccess | RunFailure;

export interface CompileRequest {
  type: 'compile';
  jobId: string;
  generation: number;
  source: string;
}

export interface CompileDiagnostic {
  severity: 'error' | 'warning';
  code: number;
  message: string;
  line: number | null;
  column: number | null;
}

export interface CompileSuccess {
  type: 'compiled';
  jobId: string;
  generation: number;
  ok: true;
  js: string;
  sourceMap: string | null;
  diagnostics: CompileDiagnostic[];
  compilerVersion: string;
  target: string;
  durationMs: number;
}

export interface CompileFailure {
  type: 'compiled';
  jobId: string;
  generation: number;
  ok: false;
  kind: 'syntax-error' | 'compile-error' | 'timeout' | 'invalid-request' | 'internal-trap';
  message: string;
  diagnostics: CompileDiagnostic[];
  compilerVersion: string;
  durationMs: number;
}

export type CompileResult = CompileSuccess | CompileFailure;

const JOB_ID = /^[A-Za-z0-9._:-]{1,80}$/;

export function utf8Bytes(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}

export function validateRunRequest(value: unknown): { ok: true; request: RunRequest } | { ok: false; message: string } {
  if (!value || typeof value !== 'object') return { ok: false, message: 'request must be an object' };
  const raw = value as Record<string, unknown>;
  if (raw.type !== 'run') return { ok: false, message: 'type must be run' };
  if (typeof raw.jobId !== 'string' || !JOB_ID.test(raw.jobId)) return { ok: false, message: 'invalid jobId' };
  if (typeof raw.generation !== 'number' || !Number.isInteger(raw.generation) || raw.generation < 1) {
    return { ok: false, message: 'invalid generation' };
  }
  if (typeof raw.engine !== 'string' || !ENGINES.includes(raw.engine as EngineId)) {
    return { ok: false, message: 'unknown engine' };
  }
  if (raw.language !== 'javascript' && raw.language !== 'typescript') {
    return { ok: false, message: 'language must be javascript or typescript' };
  }
  if (typeof raw.source !== 'string') return { ok: false, message: 'source must be a string' };
  if (utf8Bytes(raw.source) > LIMITS.sourceBytes) return { ok: false, message: 'source exceeds 256 KiB' };
  if (typeof raw.inputText !== 'string') return { ok: false, message: 'inputText must be a string' };
  if (raw.inputText.length > LIMITS.inputChars) return { ok: false, message: 'input exceeds 2,000,000 characters' };
  if (utf8Bytes(raw.inputText) > LIMITS.inputBytes) return { ok: false, message: 'input exceeds 2 MiB' };
  if (typeof raw.timeoutMs !== 'number' || !Number.isFinite(raw.timeoutMs) || raw.timeoutMs < 1 || raw.timeoutMs > 30_000) {
    return { ok: false, message: 'timeoutMs out of range' };
  }
  return {
    ok: true,
    request: {
      type: 'run',
      jobId: raw.jobId,
      generation: raw.generation,
      engine: raw.engine as EngineId,
      language: raw.language,
      source: raw.source,
      inputText: raw.inputText,
      timeoutMs: raw.timeoutMs,
    },
  };
}

export function validateCompileRequest(value: unknown): { ok: true; request: CompileRequest } | { ok: false; message: string } {
  if (!value || typeof value !== 'object') return { ok: false, message: 'request must be an object' };
  const raw = value as Record<string, unknown>;
  if (raw.type !== 'compile') return { ok: false, message: 'type must be compile' };
  if (typeof raw.jobId !== 'string' || !JOB_ID.test(raw.jobId)) return { ok: false, message: 'invalid jobId' };
  if (typeof raw.generation !== 'number' || !Number.isInteger(raw.generation) || raw.generation < 1) {
    return { ok: false, message: 'invalid generation' };
  }
  if (typeof raw.source !== 'string') return { ok: false, message: 'source must be a string' };
  if (utf8Bytes(raw.source) > LIMITS.sourceBytes) return { ok: false, message: 'source exceeds 256 KiB' };
  return {
    ok: true,
    request: {
      type: 'compile',
      jobId: raw.jobId,
      generation: raw.generation,
      source: raw.source,
    },
  };
}

export function validateRunResult(value: unknown): value is RunResult {
  if (!value || typeof value !== 'object') return false;
  const raw = value as Record<string, unknown>;
  if (raw.type !== 'result') return false;
  if (typeof raw.jobId !== 'string' || !JOB_ID.test(raw.jobId)) return false;
  if (typeof raw.generation !== 'number') return false;
  if (typeof raw.kind !== 'string') return false;
  if (typeof raw.engine !== 'string' || !ENGINES.includes(raw.engine as EngineId)) return false;
  if (typeof raw.engineLabel !== 'string' || raw.engineLabel.length > 200) return false;
  if (!Array.isArray(raw.console) || raw.console.length > LIMITS.consoleEntries) return false;
  if (typeof raw.consoleTruncated !== 'boolean') return false;
  if (typeof raw.durationMs !== 'number' || !Number.isFinite(raw.durationMs)) return false;
  let consoleBytes = 0;
  for (const entry of raw.console) {
    if (!entry || typeof entry !== 'object') return false;
    const item = entry as Record<string, unknown>;
    if (item.level !== 'log' && item.level !== 'info' && item.level !== 'warn' && item.level !== 'error') return false;
    if (typeof item.text !== 'string') return false;
    consoleBytes += utf8Bytes(item.text);
    if (consoleBytes > LIMITS.consoleBytes) return false;
  }
  if (raw.kind === 'success') {
    if (!raw.value || typeof raw.value !== 'object') return false;
    if (typeof raw.vmStartMs !== 'number') return false;
    const encoded = JSON.stringify(raw.value);
    if (encoded.length > LIMITS.resultChars || utf8Bytes(encoded) > LIMITS.resultBytes) return false;
    return true;
  }
  if (typeof raw.message !== 'string' || raw.message.length > 8_192) return false;
  return true;
}

export function parseInputText(inputText: string): { ok: true; json: string } | { ok: false; message: string } {
  if (inputText.trim() === '') return { ok: true, json: 'null' };
  try {
    const parsed = JSON.parse(inputText) as unknown;
    return { ok: true, json: JSON.stringify(parsed) };
  } catch {
    return { ok: false, message: 'input must be empty or valid JSON' };
  }
}

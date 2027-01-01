import { LIMITS } from './limits';
import { jsonStringUtf8Bytes, utf8Bytes } from './utf8';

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

export const RESULT_KINDS: readonly ResultKind[] = [
  'success',
  'cancelled',
  'timeout',
  'memory-limit',
  'syntax-error',
  'compile-error',
  'runtime-error',
  'unsupported-output',
  'invalid-request',
  'unavailable-engine',
  'internal-trap',
];

export const ENCODED_TAGS = [
  'undefined',
  'null',
  'boolean',
  'number',
  'string',
  'bigint',
  'array',
  'object',
  'cycle',
  'accessor',
  'truncated',
  'unsupported',
] as const;

export type EncodedTag = (typeof ENCODED_TAGS)[number];

export interface ConsoleEntry {
  level: 'log' | 'info' | 'warn' | 'error';
  text: string;
}

export interface RunRequest {
  type: 'run';
  jobId: string;
  generation: number;
  language: 'javascript';
  source: string;
  inputText: string;
  timeoutMs: number;
}

export interface EncodedValue {
  tag: EncodedTag;
  value?: unknown;
  text?: string;
  truncated?: boolean;
}

export interface RunSuccess {
  type: 'result';
  jobId: string;
  generation: number;
  kind: 'success';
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
  engineLabel: string;
  message: string;
  line: number | null;
  column: number | null;
  locationKind: 'original' | 'generated' | 'unavailable';
  console: ConsoleEntry[];
  consoleTruncated: boolean;
  durationMs: number;
  linearMemoryBytes?: number | null;
}

export type RunResult = RunSuccess | RunFailure;

export interface CompileRequest {
  type: 'compile' | 'diagnose';
  jobId: string;
  generation: number;
  language: Language;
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
const RUN_KEYS = new Set(['type', 'jobId', 'generation', 'language', 'source', 'inputText', 'timeoutMs']);
const COMPILE_KEYS = new Set(['type', 'jobId', 'generation', 'language', 'source']);
const RUN_FAILURE_KEYS = new Set([
  'type', 'jobId', 'generation', 'kind', 'engineLabel', 'message', 'line', 'column', 'locationKind',
  'console', 'consoleTruncated', 'durationMs', 'linearMemoryBytes',
]);
const COMPILE_SUCCESS_KEYS = new Set([
  'type', 'jobId', 'generation', 'ok', 'js', 'sourceMap', 'diagnostics', 'compilerVersion', 'target', 'durationMs',
]);
const COMPILE_FAILURE_KEYS = new Set([
  'type', 'jobId', 'generation', 'ok', 'kind', 'message', 'diagnostics', 'compilerVersion', 'durationMs',
]);

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isJobIdentity(jobId: unknown, generation: unknown): boolean {
  return typeof jobId === 'string' && JOB_ID.test(jobId)
    && typeof generation === 'number' && Number.isInteger(generation) && generation >= 1;
}

function hasOnlyKeys(raw: Record<string, unknown>, allowed: Set<string>): boolean {
  return Object.keys(raw).every((key) => allowed.has(key));
}

function isPositiveLocation(value: unknown): value is number | null {
  return value === null || (typeof value === 'number' && Number.isInteger(value) && value >= 1);
}

export function serializedEncodedSize(value: EncodedValue): { chars: number; bytes: number } {
  const text = JSON.stringify(value);
  return { chars: text.length, bytes: utf8Bytes(text) };
}

export function validateEncodedValue(value: unknown): value is EncodedValue {
  const state = { entries: 0, chars: 0, bytes: 0 };
  if (!walkEncoded(value, 0, state)) return false;
  const serialized = serializedEncodedSize(value as EncodedValue);
  return serialized.chars <= LIMITS.resultChars && serialized.bytes <= LIMITS.resultBytes;
}

function walkEncoded(value: unknown, depth: number, state: { entries: number; chars: number; bytes: number }): boolean {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  if (depth > LIMITS.inspectDepth + 1) return false;
  state.entries += 1;
  if (state.entries > LIMITS.inspectEntries) return false;
  const raw = value as Record<string, unknown>;
  const keys = Object.keys(raw);
  if (keys.some((key) => key !== 'tag' && key !== 'value' && key !== 'text' && key !== 'truncated')) return false;
  if (typeof raw.tag !== 'string' || !ENCODED_TAGS.includes(raw.tag as EncodedTag)) return false;
  if (raw.truncated !== undefined && typeof raw.truncated !== 'boolean') return false;
  if (raw.text !== undefined) {
    if (typeof raw.text !== 'string' || raw.text.length > LIMITS.resultChars) return false;
    state.chars += raw.text.length;
    state.bytes += utf8Bytes(raw.text);
  }
  if (state.chars > LIMITS.resultChars || state.bytes > LIMITS.resultBytes) return false;

  switch (raw.tag) {
    case 'undefined':
    case 'null':
    case 'cycle':
    case 'accessor':
      return raw.value === undefined;
    case 'boolean':
      return typeof raw.value === 'boolean';
    case 'number':
      if (raw.text !== undefined) return raw.value === undefined && ['NaN', 'Infinity', '-Infinity', '-0'].includes(raw.text);
      return typeof raw.value === 'number' && Number.isFinite(raw.value);
    case 'string': {
      if (typeof raw.value !== 'string' || raw.value.length > LIMITS.resultChars) return false;
      const escaped = jsonStringUtf8Bytes(raw.value);
      state.chars += raw.value.length + 2;
      state.bytes += escaped;
      return state.chars <= LIMITS.resultChars && state.bytes <= LIMITS.resultBytes;
    }
    case 'bigint':
    case 'truncated':
    case 'unsupported':
      return typeof raw.text === 'string' && raw.value === undefined;
    case 'array': {
      if (!Array.isArray(raw.value) || raw.value.length > LIMITS.inspectArrayItems) return false;
      for (const item of raw.value) {
        if (!walkEncoded(item, depth + 1, state)) return false;
      }
      return true;
    }
    case 'object': {
      if (!Array.isArray(raw.value) || raw.value.length > LIMITS.inspectEntries) return false;
      for (const entry of raw.value) {
        if (!Array.isArray(entry) || entry.length !== 2) return false;
        if (typeof entry[0] !== 'string' || entry[0].length > LIMITS.inspectKeyChars) return false;
        state.chars += entry[0].length;
        state.bytes += utf8Bytes(entry[0]);
        if (state.chars > LIMITS.resultChars || state.bytes > LIMITS.resultBytes) return false;
        if (!walkEncoded(entry[1], depth + 1, state)) return false;
      }
      return true;
    }
    default:
      return false;
  }
}

function validateConsole(raw: Record<string, unknown>): boolean {
  if (!Array.isArray(raw.console) || raw.console.length > LIMITS.consoleEntries) return false;
  if (typeof raw.consoleTruncated !== 'boolean') return false;
  let consoleBytes = 0;
  for (const entry of raw.console) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return false;
    const item = entry as Record<string, unknown>;
    if (Object.keys(item).some((key) => key !== 'level' && key !== 'text')) return false;
    if (item.level !== 'log' && item.level !== 'info' && item.level !== 'warn' && item.level !== 'error') return false;
    if (typeof item.text !== 'string') return false;
    consoleBytes += utf8Bytes(item.text);
    if (consoleBytes > LIMITS.consoleBytes) return false;
  }
  return true;
}

export function validateRunRequest(value: unknown): { ok: true; request: RunRequest } | { ok: false; message: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, message: 'request must be an object' };
  const raw = value as Record<string, unknown>;
  if (!hasOnlyKeys(raw, RUN_KEYS)) return { ok: false, message: 'request contains unsupported fields' };
  if (raw.type !== 'run') return { ok: false, message: 'type must be run' };
  if (!isJobIdentity(raw.jobId, raw.generation)) return { ok: false, message: 'invalid job identity' };
  if (raw.language !== 'javascript') return { ok: false, message: 'runtime worker accepts JavaScript only' };
  if (typeof raw.source !== 'string') return { ok: false, message: 'source must be a string' };
  if (utf8Bytes(raw.source) > LIMITS.emittedBytes) return { ok: false, message: 'source exceeds emitted-code limit' };
  if (typeof raw.inputText !== 'string') return { ok: false, message: 'inputText must be a string' };
  if (raw.inputText.length > LIMITS.inputChars) return { ok: false, message: 'input exceeds 2,000,000 characters' };
  if (utf8Bytes(raw.inputText) > LIMITS.inputBytes) return { ok: false, message: 'input exceeds 2 MiB' };
  if (raw.timeoutMs !== LIMITS.executionMs) {
    return { ok: false, message: 'timeoutMs must match the fixed execution deadline' };
  }
  return {
    ok: true,
    request: {
      type: 'run',
      jobId: raw.jobId as string,
      generation: raw.generation as number,
      language: 'javascript',
      source: raw.source,
      inputText: raw.inputText,
      timeoutMs: raw.timeoutMs,
    },
  };
}

export function validatePublicSource(source: string): { ok: true } | { ok: false; message: string } {
  if (utf8Bytes(source) > LIMITS.sourceBytes) return { ok: false, message: 'source exceeds 256 KiB' };
  return { ok: true };
}

export function validateCompileRequest(value: unknown): { ok: true; request: CompileRequest } | { ok: false; message: string } {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return { ok: false, message: 'request must be an object' };
  const raw = value as Record<string, unknown>;
  if (!hasOnlyKeys(raw, COMPILE_KEYS)) return { ok: false, message: 'request contains unsupported fields' };
  if (raw.type !== 'compile' && raw.type !== 'diagnose') return { ok: false, message: 'type must be compile or diagnose' };
  if (!isJobIdentity(raw.jobId, raw.generation)) return { ok: false, message: 'invalid job identity' };
  if (raw.language !== 'javascript' && raw.language !== 'typescript') return { ok: false, message: 'language must be javascript or typescript' };
  if (typeof raw.source !== 'string') return { ok: false, message: 'source must be a string' };
  if (utf8Bytes(raw.source) > LIMITS.sourceBytes) return { ok: false, message: 'source exceeds 256 KiB' };
  return {
    ok: true,
    request: {
      type: raw.type,
      jobId: raw.jobId as string,
      generation: raw.generation as number,
      language: raw.language,
      source: raw.source,
    },
  };
}

function validateDiagnostics(value: unknown): value is CompileDiagnostic[] {
  if (!Array.isArray(value) || value.length > LIMITS.diagnosticCount) return false;
  for (const item of value) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
    const diagnostic = item as Record<string, unknown>;
    if (Object.keys(diagnostic).some((key) => !['severity', 'code', 'message', 'line', 'column'].includes(key))) return false;
    if (diagnostic.severity !== 'error' && diagnostic.severity !== 'warning') return false;
    if (typeof diagnostic.code !== 'number' || !Number.isInteger(diagnostic.code)) return false;
    if (typeof diagnostic.message !== 'string' || diagnostic.message.length > LIMITS.diagnosticChars) return false;
    if (utf8Bytes(diagnostic.message) > LIMITS.diagnosticChars) return false;
    if (!isPositiveLocation(diagnostic.line) || !isPositiveLocation(diagnostic.column)) return false;
  }
  return true;
}

export function validateCompileResult(value: unknown): value is CompileResult {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const raw = value as Record<string, unknown>;
  if (raw.type !== 'compiled') return false;
  if (!isJobIdentity(raw.jobId, raw.generation) && !(raw.jobId === 'invalid' && raw.generation === 0)) return false;
  if (typeof raw.ok !== 'boolean') return false;
  if (typeof raw.compilerVersion !== 'string' || raw.compilerVersion.length > 40) return false;
  if (!isFiniteNumber(raw.durationMs) || raw.durationMs < 0) return false;
  if (!validateDiagnostics(raw.diagnostics)) return false;
  if (raw.ok) {
    if (!hasOnlyKeys(raw, COMPILE_SUCCESS_KEYS)) return false;
    if (typeof raw.js !== 'string' || utf8Bytes(raw.js) > LIMITS.emittedBytes) return false;
    if (raw.sourceMap !== null && (typeof raw.sourceMap !== 'string' || utf8Bytes(raw.sourceMap) > LIMITS.emittedBytes)) return false;
    if (typeof raw.target !== 'string' || raw.target.length > 40) return false;
    return true;
  }
  if (!hasOnlyKeys(raw, COMPILE_FAILURE_KEYS)) return false;
  if (raw.kind !== 'syntax-error' && raw.kind !== 'compile-error' && raw.kind !== 'timeout' && raw.kind !== 'invalid-request' && raw.kind !== 'internal-trap') {
    return false;
  }
  return typeof raw.message === 'string' && raw.message.length <= LIMITS.errorChars && utf8Bytes(raw.message) <= LIMITS.errorBytes;
}

export function validateRunResult(value: unknown): value is RunResult {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const raw = value as Record<string, unknown>;
  if (raw.type !== 'result') return false;
  if (!isJobIdentity(raw.jobId, raw.generation) && !(raw.jobId === 'invalid' && raw.generation === 0)) return false;
  if (typeof raw.kind !== 'string' || !RESULT_KINDS.includes(raw.kind as ResultKind)) return false;
  if (typeof raw.engineLabel !== 'string' || raw.engineLabel.length > 200) return false;
  if (!isFiniteNumber(raw.durationMs) || raw.durationMs < 0) return false;
  if (!validateConsole(raw)) return false;
  if (raw.linearMemoryBytes !== undefined && raw.linearMemoryBytes !== null) {
    if (!isFiniteNumber(raw.linearMemoryBytes) || raw.linearMemoryBytes < 0 || raw.linearMemoryBytes > LIMITS.wasmMemoryBytes) {
      return false;
    }
  }
  if (raw.kind === 'success') {
    if (!validateEncodedValue(raw.value)) return false;
    if (!isFiniteNumber(raw.vmStartMs) || raw.vmStartMs < 0) return false;
    if (raw.linearMemoryBytes !== null && !isFiniteNumber(raw.linearMemoryBytes)) return false;
    return Object.keys(raw).every((key) => [
      'type', 'jobId', 'generation', 'kind', 'engineLabel', 'value', 'console', 'consoleTruncated', 'durationMs', 'vmStartMs', 'linearMemoryBytes',
    ].includes(key));
  }
  if (!hasOnlyKeys(raw, RUN_FAILURE_KEYS)) return false;
  if (typeof raw.message !== 'string' || raw.message.length > LIMITS.errorChars || utf8Bytes(raw.message) > LIMITS.errorBytes) return false;
  if (!isPositiveLocation(raw.line) || !isPositiveLocation(raw.column)) return false;
  if (raw.locationKind !== 'original' && raw.locationKind !== 'generated' && raw.locationKind !== 'unavailable') return false;
  return true;
}

export function parseInputText(inputText: string): { ok: true; json: string } | { ok: false; message: string } {
  if (inputText.trim() === '') return { ok: true, json: 'null' };
  if (inputText.length > LIMITS.inputChars || utf8Bytes(inputText) > LIMITS.inputBytes) {
    return { ok: false, message: 'input exceeds limit' };
  }
  try {
    const parsed = JSON.parse(inputText) as unknown;
    return { ok: true, json: JSON.stringify(parsed) };
  } catch {
    return { ok: false, message: 'input must be empty or valid JSON' };
  }
}

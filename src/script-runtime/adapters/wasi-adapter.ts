import { QuickJS, type JSValueHandle } from 'quickjs-wasi';
import { ENGINE_LABEL } from '../engine-label';
import { LIMITS } from '../limits';
import type { ConsoleEntry, EncodedValue, ResultKind } from '../protocol';
import { GUEST_BOOTSTRAP, GUEST_INSTALL_INPUT } from '../guest-runtime';
import { clipToLimits, utf8Bytes } from '../utf8';
import { BoundedGuestError } from './bounded';
import { extractResult, formatConsoleArg } from './extract';
import {
  captureErrorIntrinsics,
  evalBounded,
  executePendingJobBounded,
  readBoundedStringOrNull,
  readPromiseResult,
  releaseErrorIntrinsics,
} from './wasi-bounded';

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
  kind: Exclude<ResultKind, 'success'>;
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
  source: string;
  inputJson: string;
  timeoutMs: number;
  wasmBytes: ArrayBuffer;
  /** Test-only. Production workers never pass this. */
  guestHeapBytes?: number;
}

function denyModule(): never {
  throw new Error('imports are not available in the guest');
}

export async function runWasi(options: RunOptions): Promise<AdapterResult> {
  const started = performance.now();
  const deadline = started + options.timeoutMs;
  const logs: ConsoleEntry[] = [];
  let consoleBytes = 0;
  let consoleTruncated = false;
  let vm: QuickJS | null = null;
  let linearMemoryBytes: number | null = null;
  const interrupted = () => performance.now() > deadline;
  const guestHeapBytes = options.guestHeapBytes ?? LIMITS.guestHeapBytes;

  try {
    vm = await QuickJS.create({
      wasm: options.wasmBytes,
      memoryLimit: guestHeapBytes,
      maxStackSize: LIMITS.stackBytes,
      timezoneOffset: 0,
      interruptHandler: interrupted,
      moduleLoader: {
        normalize: () => denyModule(),
        load: () => denyModule(),
      },
    });
    const vmStartMs = performance.now() - started;
    linearMemoryBytes = vm.getLinearMemorySize();
    captureErrorIntrinsics(vm);
    const activeVm = vm;

    const hostLog = activeVm.newFunction('hostLog', function hostLog(...args: JSValueHandle[]) {
      if (logs.length >= LIMITS.consoleEntries || consoleBytes >= LIMITS.consoleBytes) {
        consoleTruncated = true;
        return activeVm.undefined;
      }
      const levelHandle = args[0];
      const levelText = levelHandle ? readBoundedStringOrNull(levelHandle, 16, 16) : null;
      const safeLevel = levelText === 'info' || levelText === 'warn' || levelText === 'error' ? levelText : 'log';
      const remaining = LIMITS.consoleBytes - consoleBytes;
      if (remaining <= 0) {
        consoleTruncated = true;
        return activeVm.undefined;
      }
      const userCount = Math.max(0, args.length - 1);
      if (userCount > LIMITS.consoleArgs) consoleTruncated = true;
      const parts: string[] = [];
      let usedChars = 0;
      let usedBytes = 0;
      const argLimit = Math.min(userCount, LIMITS.consoleArgs);
      for (let i = 0; i < argLimit; i += 1) {
        const arg = args[i + 1];
        if (!arg) continue;
        const separator = parts.length > 0 ? 1 : 0;
        const remainChars = LIMITS.inspectStringChars - usedChars - separator;
        const remainBytes = remaining - usedBytes - separator;
        if (remainChars <= 0 || remainBytes <= 0) {
          consoleTruncated = true;
          break;
        }
        const piece = formatConsoleArg(arg, remainChars, remainBytes);
        if (piece.endsWith('…') || piece === 'string exceeds preview limit' || piece === 'bigint exceeds preview limit') {
          consoleTruncated = true;
        }
        parts.push(piece);
        usedChars += separator + piece.length;
        usedBytes += separator + utf8Bytes(piece);
      }
      const joined = parts.join(' ');
      const text = clipToLimits(joined, LIMITS.inspectStringChars, remaining);
      if (text !== joined) consoleTruncated = true;
      const bytes = utf8Bytes(text);
      if (bytes > remaining) {
        consoleTruncated = true;
        return activeVm.undefined;
      }
      logs.push({ level: safeLevel, text });
      consoleBytes += bytes;
      linearMemoryBytes = activeVm.getLinearMemorySize();
      return activeVm.undefined;
    });
    vm.setProp(vm.global, '__hostLog', hostLog);
    hostLog.dispose();

    evalBounded(vm, GUEST_BOOTSTRAP, 'playground-bootstrap.js', interrupted).dispose();
    evalBounded(vm, GUEST_INSTALL_INPUT(options.inputJson), 'playground-input.js', interrupted).dispose();

    let completion: JSValueHandle;
    try {
      completion = evalBounded(vm, options.source, 'script.js', interrupted);
    } catch (error) {
      linearMemoryBytes = vm.getLinearMemorySize();
      return failFromUnknown(error, logs, consoleTruncated, linearMemoryBytes);
    }

    try {
      let jobs = 0;
      while (vm.hasPendingJob()) {
        if (interrupted()) {
          completion.dispose();
          return failure('timeout', 'promise jobs exceeded the execution deadline', logs, consoleTruncated, vm.getLinearMemorySize());
        }
        if (jobs >= LIMITS.promiseJobs) {
          completion.dispose();
          return failure('timeout', 'promise job limit reached', logs, consoleTruncated, vm.getLinearMemorySize());
        }
        executePendingJobBounded(vm, interrupted);
        jobs += 1;
      }

      let settled = completion;
      if (completion.isPromise) {
        const state = completion.promiseState;
        if (state === 0) {
          completion.dispose();
          return failure('runtime-error', 'promise remained unresolved', logs, consoleTruncated, vm.getLinearMemorySize());
        }
        settled = readPromiseResult(vm, completion);
        completion.dispose();
        if (state === 2) {
          const encoded = extractResult(settled);
          const message = clipToLimits(`rejected promise: ${JSON.stringify(encoded)}`, LIMITS.errorChars, LIMITS.errorBytes);
          settled.dispose();
          return failure('runtime-error', message, logs, consoleTruncated, vm.getLinearMemorySize());
        }
      }

      const value = extractResult(settled);
      settled.dispose();
      linearMemoryBytes = vm.getLinearMemorySize();
      if (linearMemoryBytes > LIMITS.wasmMemoryBytes) {
        return failure('memory-limit', 'linear memory exceeded the 128 MiB WASM ceiling', logs, consoleTruncated, linearMemoryBytes);
      }
      if (value.tag === 'truncated' && value.text === 'encoded result exceeds transport limit') {
        return failure('unsupported-output', value.text, logs, consoleTruncated, linearMemoryBytes);
      }
      return {
        ok: true,
        value,
        console: logs,
        consoleTruncated,
        vmStartMs,
        linearMemoryBytes,
        engineLabel: `${ENGINE_LABEL} (${vm.versions.quickjs ?? 'unknown'})`,
      };
    } catch (error) {
      return failFromUnknown(error, logs, consoleTruncated, vm.getLinearMemorySize());
    }
  } catch (error) {
    return failFromUnknown(error, logs, consoleTruncated, linearMemoryBytes);
  } finally {
    releaseErrorIntrinsics();
    vm?.dispose();
  }
}

function failure(
  kind: AdapterFailure['kind'],
  message: string,
  logs: ConsoleEntry[],
  consoleTruncated: boolean,
  linearMemoryBytes: number | null,
  line: number | null = null,
  column: number | null = null,
): AdapterFailure {
  return {
    ok: false,
    kind,
    message: clipToLimits(message, LIMITS.errorChars, LIMITS.errorBytes),
    line,
    column,
    console: logs,
    consoleTruncated,
    engineLabel: ENGINE_LABEL,
    linearMemoryBytes,
  };
}

function failFromUnknown(
  error: unknown,
  logs: ConsoleEntry[],
  consoleTruncated: boolean,
  linearMemoryBytes: number | null,
): AdapterFailure {
  if (error instanceof BoundedGuestError) {
    return failure(error.kindHint, error.message, logs, consoleTruncated, linearMemoryBytes, error.line, error.column);
  }
  if (error instanceof WebAssembly.RuntimeError) {
    return failure('internal-trap', 'WebAssembly trap', logs, consoleTruncated, linearMemoryBytes);
  }
  const message = error instanceof Error ? `${error.name}: ${error.message}` : 'internal runtime failure';
  const lower = message.toLowerCase();
  const kind = lower.includes('out of memory') ? 'memory-limit' : 'runtime-error';
  return failure(kind, message, logs, consoleTruncated, linearMemoryBytes);
}

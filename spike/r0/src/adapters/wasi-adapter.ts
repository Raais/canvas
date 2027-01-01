import { QuickJS, type JSValueHandle } from 'quickjs-wasi';
import { ENGINE_INFO, LIMITS } from '../limits';
import type { ConsoleEntry } from '../protocol';
import { utf8Bytes } from '../protocol';
import { GUEST_BOOTSTRAP, GUEST_INSTALL_INPUT, GUEST_LIMITS_INSTALL } from '../guest-runtime';
import { BoundedGuestError, canCopyUtf16, clipHostText } from './bounded';
import {
  callBounded,
  evalBounded,
  executePendingJobBounded,
  readBoundedString,
  readBoundedStringOrNull,
} from './wasi-bounded';
import {
  classifyEngineError,
  extractLine,
  parseEncoded,
  type AdapterResult,
  type RunOptions,
} from './types';

function callGlobal(vm: QuickJS, name: string, ...args: JSValueHandle[]): JSValueHandle {
  const fn = evalBounded(vm, name, 'r0-host.js');
  try {
    return callBounded(vm, fn, vm.undefined, ...args);
  } finally {
    fn.dispose();
  }
}

export async function runWasi(options: RunOptions): Promise<AdapterResult> {
  const started = performance.now();
  const deadline = started + options.timeoutMs;
  const logs: ConsoleEntry[] = [];
  let consoleBytes = 0;
  let consoleTruncated = false;
  let vm: QuickJS | null = null;
  let linearMemoryBytes: number | null = null;
  const engineLabel = ENGINE_INFO['quickjs-wasi'].label;
  const guestHeapBytes = options.guestHeapBytes ?? LIMITS.guestHeapBytes;

  try {
    vm = await QuickJS.create({
      wasm: options.wasmBytes,
      memoryLimit: guestHeapBytes,
      maxStackSize: LIMITS.stackBytes,
      timezoneOffset: 0,
      interruptHandler: () => performance.now() > deadline,
    });
    const vmStartMs = performance.now() - started;
    linearMemoryBytes = vm.getLinearMemorySize();

    const activeVm = vm;
    const hostLog = activeVm.newFunction('hostLog', (levelHandle, textHandle) => {
      if (logs.length >= LIMITS.consoleEntries || consoleBytes >= LIMITS.consoleBytes) {
        consoleTruncated = true;
        return activeVm.undefined;
      }
      const levelText = readBoundedStringOrNull(levelHandle, 16, 16);
      const safeLevel = levelText === 'info' || levelText === 'warn' || levelText === 'error' ? levelText : 'log';
      if (!textHandle.isString || !canCopyUtf16(textHandle.length, LIMITS.consoleBytes, LIMITS.consoleBytes)) {
        consoleTruncated = true;
        return activeVm.undefined;
      }
      const remaining = LIMITS.consoleBytes - consoleBytes;
      if (textHandle.length > remaining) {
        consoleTruncated = true;
        return activeVm.undefined;
      }
      const text = textHandle.toString();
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

    evalBounded(vm, GUEST_LIMITS_INSTALL, 'r0-limits.js').dispose();
    evalBounded(vm, GUEST_BOOTSTRAP, 'r0-bootstrap.js').dispose();
    evalBounded(vm, GUEST_INSTALL_INPUT(options.inputJson), 'r0-input.js').dispose();

    let completion: JSValueHandle;
    try {
      completion = evalBounded(vm, options.source, 'script.js');
    } catch (error) {
      linearMemoryBytes = vm.getLinearMemorySize();
      return failFromUnknown(error, logs, consoleTruncated, engineLabel, linearMemoryBytes);
    }

    try {
      const kindHandle = callGlobal(vm, '__r0Begin', completion);
      const kind = readBoundedString(kindHandle, 16, 16);
      kindHandle.dispose();
      completion.dispose();

      let jobs = 0;
      while (vm.hasPendingJob()) {
        if (performance.now() > deadline) {
          return failure('timeout', 'promise jobs exceeded the execution deadline', logs, consoleTruncated, engineLabel, vm.getLinearMemorySize());
        }
        if (jobs >= LIMITS.promiseJobs) {
          return failure('timeout', 'promise job limit reached', logs, consoleTruncated, engineLabel, vm.getLinearMemorySize());
        }
        executePendingJobBounded(vm);
        jobs += 1;
      }
      void kind;

      const statusHandle = evalBounded(vm, '__r0Take()', 'r0-take.js');
      const status = readBoundedString(statusHandle, 16, 16);
      statusHandle.dispose();
      if (status === 'pending') {
        return failure('runtime-error', 'promise remained unresolved', logs, consoleTruncated, engineLabel, vm.getLinearMemorySize());
      }

      const settled = evalBounded(vm, '__r0SettledValue()', 'r0-settled.js');
      if (status === 'rejected') {
        const encoded = encodeHandle(vm, settled, logs, consoleTruncated, engineLabel);
        settled.dispose();
        if (!encoded.ok) return encoded;
        return failure('runtime-error', clipHostText(`rejected promise: ${JSON.stringify(encoded.value)}`), logs, consoleTruncated, engineLabel, vm.getLinearMemorySize());
      }

      const encoded = encodeHandle(vm, settled, logs, consoleTruncated, engineLabel);
      settled.dispose();
      if (!encoded.ok) return encoded;
      const truncatedFlag = evalBounded(vm, '__r0ConsoleTruncated', 'r0-console.js');
      consoleTruncated = consoleTruncated || truncatedFlag.toString() === 'true';
      truncatedFlag.dispose();
      linearMemoryBytes = vm.getLinearMemorySize();
      if (linearMemoryBytes > LIMITS.wasmMemoryBytes) {
        return failure('memory-limit', 'linear memory exceeded the 128 MiB WASM ceiling', logs, consoleTruncated, engineLabel, linearMemoryBytes);
      }
      return {
        ok: true,
        value: encoded.value,
        console: logs,
        consoleTruncated,
        vmStartMs,
        linearMemoryBytes,
        engineLabel: `${engineLabel} (${vm.versions.quickjs ?? 'unknown'})`,
      };
    } catch (error) {
      return failFromUnknown(error, logs, consoleTruncated, engineLabel, vm.getLinearMemorySize());
    }
  } catch (error) {
    return failFromUnknown(error, logs, consoleTruncated, engineLabel, linearMemoryBytes);
  } finally {
    vm?.dispose();
  }
}

function encodeHandle(
  vm: QuickJS,
  value: JSValueHandle,
  logs: ConsoleEntry[],
  consoleTruncated: boolean,
  engineLabel: string,
): { ok: true; value: ReturnType<typeof parseEncoded> } | AdapterResult {
  try {
    const encodedHandle = callGlobal(vm, '__r0Encode', value);
    try {
      const parsed = parseEncoded(readBoundedString(encodedHandle, LIMITS.resultChars, LIMITS.resultBytes));
      if (parsed.tag === 'unsupported' && parsed.text === 'encoder returned an invalid payload') {
        return failure('unsupported-output', 'encoder returned an invalid payload', logs, consoleTruncated, engineLabel, vm.getLinearMemorySize());
      }
      return { ok: true, value: parsed };
    } finally {
      encodedHandle.dispose();
    }
  } catch (error) {
    return failFromUnknown(error, logs, consoleTruncated, engineLabel, vm.getLinearMemorySize());
  }
}

function failure(
  kind: Exclude<AdapterResult, { ok: true }>['kind'],
  message: string,
  logs: ConsoleEntry[],
  consoleTruncated: boolean,
  engineLabel: string,
  linearMemoryBytes: number | null,
): AdapterResult {
  const clipped = clipHostText(message);
  const loc = extractLine(clipped);
  return {
    ok: false,
    kind,
    message: clipped,
    line: loc.line,
    column: loc.column,
    console: logs,
    consoleTruncated,
    engineLabel,
    linearMemoryBytes,
  };
}

function failFromUnknown(
  error: unknown,
  logs: ConsoleEntry[],
  consoleTruncated: boolean,
  engineLabel: string,
  linearMemoryBytes: number | null,
): AdapterResult {
  if (error instanceof BoundedGuestError) {
    return failure(error.kindHint, error.message, logs, consoleTruncated, engineLabel, linearMemoryBytes);
  }
  if (error instanceof WebAssembly.RuntimeError) {
    return failure('internal-trap', 'WebAssembly trap', logs, consoleTruncated, engineLabel, linearMemoryBytes);
  }
  const message = error instanceof Error ? clipHostText(`${error.name}: ${error.message}`) : 'internal runtime failure';
  return failure(classifyEngineError(message), message, logs, consoleTruncated, engineLabel, linearMemoryBytes);
}

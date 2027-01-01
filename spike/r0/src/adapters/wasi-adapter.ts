import { QuickJS, type JSValueHandle } from 'quickjs-wasi';
import { ENGINE_INFO, LIMITS } from '../limits';
import type { ConsoleEntry } from '../protocol';
import { utf8Bytes } from '../protocol';
import { GUEST_BOOTSTRAP, GUEST_INSTALL_INPUT } from '../guest-runtime';
import {
  classifyEngineError,
  extractLine,
  parseEncoded,
  type AdapterResult,
  type RunOptions,
} from './types';

function readBoundedString(handle: JSValueHandle): string {
  if (!handle.isString) throw new Error('encoder did not return a string');
  if (handle.length > LIMITS.resultChars) throw new Error('encoded result exceeds character limit');
  const text = handle.toString();
  if (utf8Bytes(text) > LIMITS.resultBytes) throw new Error('encoded result exceeds byte limit');
  return text;
}

function callGlobal(vm: QuickJS, name: string, ...args: JSValueHandle[]): JSValueHandle {
  const fn = vm.evalCode(name, 'r0-host.js');
  try {
    return vm.callFunction(fn, vm.undefined, ...args);
  } finally {
    fn.dispose();
  }
}

export async function runWasi(options: RunOptions): Promise<AdapterResult> {
  const started = performance.now();
  const deadline = started + options.timeoutMs;
  const logs: ConsoleEntry[] = [];
  let consoleTruncated = false;
  let vm: QuickJS | null = null;
  const engineLabel = ENGINE_INFO['quickjs-wasi'].label;

  try {
    vm = await QuickJS.create({
      wasm: options.wasmBytes,
      memoryLimit: LIMITS.guestHeapBytes,
      maxStackSize: LIMITS.stackBytes,
      timezoneOffset: 0,
      interruptHandler: () => performance.now() > deadline,
    });
    const vmStartMs = performance.now() - started;

    const activeVm = vm;
    const hostLog = activeVm.newFunction('hostLog', (levelHandle, textHandle) => {
      if (logs.length >= LIMITS.consoleEntries) {
        consoleTruncated = true;
        return activeVm.undefined;
      }
      const level = levelHandle.isString ? levelHandle.toString() : 'log';
      const text = textHandle.isString ? textHandle.toString() : '';
      const safeLevel = level === 'info' || level === 'warn' || level === 'error' ? level : 'log';
      logs.push({ level: safeLevel, text: text.slice(0, LIMITS.inspectStringChars + 1) });
      return activeVm.undefined;
    });
    vm.setProp(vm.global, '__hostLog', hostLog);
    hostLog.dispose();

    vm.evalCode(GUEST_BOOTSTRAP, 'r0-bootstrap.js').dispose();
    vm.evalCode(GUEST_INSTALL_INPUT(options.inputJson), 'r0-input.js').dispose();

    let completion: JSValueHandle;
    try {
      completion = vm.evalCode(options.source, 'script.js');
    } catch (error) {
      return failFromUnknown(error, logs, consoleTruncated, engineLabel);
    }

    try {
      const kindHandle = callGlobal(vm, '__r0Begin', completion);
      const kind = kindHandle.toString();
      kindHandle.dispose();
      completion.dispose();

      let jobs = 0;
      while (vm.hasPendingJob()) {
        if (performance.now() > deadline) {
          return failure('timeout', 'promise jobs exceeded the execution deadline', logs, consoleTruncated, engineLabel);
        }
        if (jobs >= LIMITS.promiseJobs) {
          return failure('timeout', 'promise job limit reached', logs, consoleTruncated, engineLabel);
        }
        vm.executePendingJob();
        jobs += 1;
      }
      if (kind !== 'promise' && jobs > 0) {
        // Finite leftover jobs are allowed; an unbounded chain hits the deadline or job cap above.
      }

      const statusHandle = vm.evalCode('__r0Take()', 'r0-take.js');
      const status = statusHandle.toString();
      statusHandle.dispose();
      if (status === 'pending') {
        return failure('runtime-error', 'promise remained unresolved', logs, consoleTruncated, engineLabel);
      }

      const settled = vm.evalCode('__r0SettledValue()', 'r0-settled.js');
      if (status === 'rejected') {
        const encoded = encodeHandle(vm, settled, logs, consoleTruncated, engineLabel);
        settled.dispose();
        if (!encoded.ok) return encoded;
        return failure('runtime-error', `rejected promise: ${JSON.stringify(encoded.value)}`, logs, consoleTruncated, engineLabel);
      }

      const encoded = encodeHandle(vm, settled, logs, consoleTruncated, engineLabel);
      settled.dispose();
      if (!encoded.ok) return encoded;
      const truncatedFlag = vm.evalCode('__r0ConsoleTruncated', 'r0-console.js');
      consoleTruncated = consoleTruncated || truncatedFlag.toString() === 'true';
      truncatedFlag.dispose();
      return {
        ok: true,
        value: encoded.value,
        console: logs,
        consoleTruncated,
        vmStartMs,
        linearMemoryBytes: vm.getLinearMemorySize(),
        engineLabel: `${engineLabel} (${vm.versions.quickjs ?? 'unknown'})`,
      };
    } catch (error) {
      return failFromUnknown(error, logs, consoleTruncated, engineLabel);
    }
  } catch (error) {
    return failFromUnknown(error, logs, consoleTruncated, engineLabel);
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
      return { ok: true, value: parseEncoded(readBoundedString(encodedHandle)) };
    } finally {
      encodedHandle.dispose();
    }
  } catch (error) {
    return failFromUnknown(error, logs, consoleTruncated, engineLabel);
  }
}

function failure(
  kind: Exclude<AdapterResult, { ok: true }>['kind'],
  message: string,
  logs: ConsoleEntry[],
  consoleTruncated: boolean,
  engineLabel: string,
): AdapterResult {
  const loc = extractLine(message);
  return {
    ok: false,
    kind,
    message: message.slice(0, 8_192),
    line: loc.line,
    column: loc.column,
    console: logs,
    consoleTruncated,
    engineLabel,
  };
}

function failFromUnknown(
  error: unknown,
  logs: ConsoleEntry[],
  consoleTruncated: boolean,
  engineLabel: string,
): AdapterResult {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  const kind = error instanceof WebAssembly.RuntimeError ? 'internal-trap' : classifyEngineError(message);
  return failure(kind, message, logs, consoleTruncated, engineLabel);
}

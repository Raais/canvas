import {
  newQuickJSWASMModuleFromVariant,
  newVariant,
  type QuickJSContext,
  type QuickJSHandle,
  type QuickJSRuntime,
} from 'quickjs-emscripten-core';
import variant from '@jitl/quickjs-ng-wasmfile-release-sync';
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

function unwrap(context: QuickJSContext, result: ReturnType<QuickJSContext['evalCode']>): QuickJSHandle {
  if (result.error) {
    const dumped = context.dump(result.error);
    result.error.dispose();
    const message =
      dumped && typeof dumped === 'object' && dumped !== null && 'message' in dumped
        ? String((dumped as { message: unknown }).message)
        : String(dumped);
    const name =
      dumped && typeof dumped === 'object' && dumped !== null && 'name' in dumped
        ? String((dumped as { name: unknown }).name)
        : 'Error';
    throw new Error(`${name}: ${message}`);
  }
  return result.value;
}

function readBoundedString(context: QuickJSContext, handle: QuickJSHandle): string {
  const text = context.getString(handle);
  if (text.length > LIMITS.resultChars) throw new Error('encoded result exceeds character limit');
  if (utf8Bytes(text) > LIMITS.resultBytes) throw new Error('encoded result exceeds byte limit');
  return text;
}

function callGlobal(context: QuickJSContext, name: string, ...args: QuickJSHandle[]): QuickJSHandle {
  const fn = unwrap(context, context.evalCode(name, 'r0-host.js'));
  try {
    return unwrap(context, context.callFunction(fn, context.undefined, ...args));
  } finally {
    fn.dispose();
  }
}

export async function runEmscripten(options: RunOptions): Promise<AdapterResult> {
  const started = performance.now();
  const deadline = started + options.timeoutMs;
  const logs: ConsoleEntry[] = [];
  let consoleTruncated = false;
  const engineLabel = ENGINE_INFO['quickjs-emscripten-ng'].label;
  const wasmBinary = options.emscriptenWasmBytes ?? options.wasmBytes;
  const memory = new WebAssembly.Memory({
    initial: 256,
    maximum: LIMITS.wasmMemoryPages,
  });

  let runtime: QuickJSRuntime | null = null;
  let context: QuickJSContext | null = null;

  try {
    const customized = newVariant(variant, { wasmBinary, wasmMemory: memory });
    const module = await newQuickJSWASMModuleFromVariant(customized);
    const vmStartMs = performance.now() - started;
    runtime = module.newRuntime();
    runtime.setMemoryLimit(LIMITS.guestHeapBytes);
    runtime.setMaxStackSize(LIMITS.stackBytes);
    runtime.setInterruptHandler(() => performance.now() > deadline);
    context = runtime.newContext();

    const hostLog = context.newFunction('hostLog', (levelHandle, textHandle) => {
      if (!context) return;
      if (logs.length >= LIMITS.consoleEntries) {
        consoleTruncated = true;
        return;
      }
      const level = context.getString(levelHandle);
      const text = context.getString(textHandle);
      const safeLevel = level === 'info' || level === 'warn' || level === 'error' ? level : 'log';
      logs.push({ level: safeLevel, text: text.slice(0, LIMITS.inspectStringChars + 1) });
    });
    context.setProp(context.global, '__hostLog', hostLog);
    hostLog.dispose();

    unwrap(context, context.evalCode(GUEST_BOOTSTRAP, 'r0-bootstrap.js')).dispose();
    unwrap(context, context.evalCode(GUEST_INSTALL_INPUT(options.inputJson), 'r0-input.js')).dispose();

    let completion: QuickJSHandle;
    try {
      completion = unwrap(context, context.evalCode(options.source, 'script.js'));
    } catch (error) {
      return failFromUnknown(error, logs, consoleTruncated, engineLabel);
    }

    try {
      const kindHandle = callGlobal(context, '__r0Begin', completion);
      const kind = context.getString(kindHandle);
      kindHandle.dispose();
      completion.dispose();

      let jobs = 0;
      while (true) {
        if (performance.now() > deadline) {
          return failure('timeout', 'promise jobs exceeded the execution deadline', logs, consoleTruncated, engineLabel);
        }
        const pending = runtime.executePendingJobs(1);
        if (pending.error) {
          const dumped = context.dump(pending.error);
          pending.error.dispose();
          return failFromUnknown(dumped, logs, consoleTruncated, engineLabel);
        }
        if (pending.value === 0) break;
        jobs += pending.value;
        if (jobs >= LIMITS.promiseJobs) {
          return failure('timeout', 'promise job limit reached', logs, consoleTruncated, engineLabel);
        }
      }
      void kind;

      const statusHandle = unwrap(context, context.evalCode('__r0Take()', 'r0-take.js'));
      const status = context.getString(statusHandle);
      statusHandle.dispose();
      if (status === 'pending' || status === 'none') {
        return failure('runtime-error', 'promise remained unresolved', logs, consoleTruncated, engineLabel);
      }

      const settled = unwrap(context, context.evalCode('__r0SettledValue()', 'r0-settled.js'));
      if (status === 'rejected') {
        const encoded = encodeHandle(context, settled, logs, consoleTruncated, engineLabel);
        settled.dispose();
        if (!encoded.ok) return encoded;
        return failure('runtime-error', `rejected promise: ${JSON.stringify(encoded.value)}`, logs, consoleTruncated, engineLabel);
      }

      const encoded = encodeHandle(context, settled, logs, consoleTruncated, engineLabel);
      settled.dispose();
      if (!encoded.ok) return encoded;
      const truncatedHandle = unwrap(context, context.evalCode('__r0ConsoleTruncated', 'r0-console.js'));
      consoleTruncated = consoleTruncated || context.dump(truncatedHandle) === true;
      truncatedHandle.dispose();
      return {
        ok: true,
        value: encoded.value,
        console: logs,
        consoleTruncated,
        vmStartMs,
        linearMemoryBytes: memory.buffer.byteLength,
        engineLabel,
      };
    } catch (error) {
      return failFromUnknown(error, logs, consoleTruncated, engineLabel);
    }
  } catch (error) {
    return failFromUnknown(error, logs, consoleTruncated, engineLabel);
  } finally {
    try {
      context?.dispose();
    } catch {
      // A stack overflow or abort can leave the runtime unsafe to free cleanly.
    }
    try {
      runtime?.dispose();
    } catch {
      // The parent worker is discarded after a trap; the next run creates a fresh instance.
    }
  }
}

function encodeHandle(
  context: QuickJSContext,
  value: QuickJSHandle,
  logs: ConsoleEntry[],
  consoleTruncated: boolean,
  engineLabel: string,
): { ok: true; value: ReturnType<typeof parseEncoded> } | AdapterResult {
  try {
    const encodedHandle = callGlobal(context, '__r0Encode', value);
    try {
      return { ok: true, value: parseEncoded(readBoundedString(context, encodedHandle)) };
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
  const lower = message.toLowerCase();
  const kind =
    error instanceof WebAssembly.RuntimeError || lower.includes('aborted')
      ? lower.includes('stack')
        ? 'runtime-error'
        : 'internal-trap'
      : classifyEngineError(message);
  return failure(kind, message, logs, consoleTruncated, engineLabel);
}

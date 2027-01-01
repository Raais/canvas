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
import { GUEST_BOOTSTRAP, GUEST_INSTALL_INPUT, GUEST_LIMITS_INSTALL } from '../guest-runtime';
import { canCopyUtf16, clipHostText } from './bounded';
import {
  classifyEngineError,
  extractLine,
  parseEncoded,
  type AdapterResult,
  type RunOptions,
} from './types';

function stringLength(context: QuickJSContext, handle: QuickJSHandle): number | null {
  if (context.typeof(handle) !== 'string') return null;
  const lengthHandle = context.getProp(handle, 'length');
  try {
    const length = context.getNumber(lengthHandle);
    return Number.isFinite(length) ? length : null;
  } finally {
    lengthHandle.dispose();
  }
}

function readBoundedString(context: QuickJSContext, handle: QuickJSHandle, maxChars: number, maxBytes: number): string {
  const length = stringLength(context, handle);
  if (length === null || !canCopyUtf16(length, maxChars, maxBytes)) {
    throw new Error('guest string exceeds host copy limit');
  }
  const text = context.getString(handle);
  if (text.length > maxChars || utf8Bytes(text) > maxBytes) {
    throw new Error('guest string exceeds host copy limit');
  }
  return text;
}

function boundedErrorFromHandle(context: QuickJSContext, handle: QuickJSHandle): Error {
  if (context.typeof(handle) === 'string') {
    try {
      return new Error(readBoundedString(context, handle, LIMITS.errorChars, LIMITS.errorBytes));
    } catch {
      return new Error('thrown string exceeds error limit');
    }
  }
  const nameHandle = context.getProp(handle, 'name');
  const messageHandle = context.getProp(handle, 'message');
  try {
    const name = context.typeof(nameHandle) === 'string'
      ? (() => {
          try { return readBoundedString(context, nameHandle, 80, 80); } catch { return 'Error'; }
        })()
      : 'Error';
    if (context.typeof(messageHandle) !== 'string') return new Error(`${name}: thrown object`);
    try {
      return new Error(`${name}: ${readBoundedString(context, messageHandle, LIMITS.errorChars, LIMITS.errorBytes)}`);
    } catch {
      return new Error(`${name}: thrown message exceeds error limit`);
    }
  } finally {
    nameHandle.dispose();
    messageHandle.dispose();
  }
}

function unwrap(context: QuickJSContext, result: ReturnType<QuickJSContext['evalCode']>): QuickJSHandle {
  if (result.error) {
    const error = boundedErrorFromHandle(context, result.error);
    result.error.dispose();
    throw error;
  }
  return result.value;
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
  let consoleBytes = 0;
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
    runtime.setMemoryLimit(options.guestHeapBytes ?? LIMITS.guestHeapBytes);
    runtime.setMaxStackSize(LIMITS.stackBytes);
    runtime.setInterruptHandler(() => performance.now() > deadline);
    context = runtime.newContext();

    const active = context;
    const hostLog = context.newFunction('hostLog', (levelHandle, textHandle) => {
      if (logs.length >= LIMITS.consoleEntries || consoleBytes >= LIMITS.consoleBytes) {
        consoleTruncated = true;
        return;
      }
      const length = stringLength(active, textHandle);
      const remaining = LIMITS.consoleBytes - consoleBytes;
      if (length === null || !canCopyUtf16(length, remaining, remaining)) {
        consoleTruncated = true;
        return;
      }
      const text = active.getString(textHandle);
      const bytes = utf8Bytes(text);
      if (bytes > remaining) {
        consoleTruncated = true;
        return;
      }
      let level: ConsoleEntry['level'] = 'log';
      const levelLength = stringLength(active, levelHandle);
      if (levelLength !== null && canCopyUtf16(levelLength, 16, 16)) {
        const rawLevel = active.getString(levelHandle);
        if (rawLevel === 'info' || rawLevel === 'warn' || rawLevel === 'error') level = rawLevel;
      }
      logs.push({ level, text });
      consoleBytes += bytes;
    });
    context.setProp(context.global, '__hostLog', hostLog);
    hostLog.dispose();

    unwrap(context, context.evalCode(GUEST_LIMITS_INSTALL, 'r0-limits.js')).dispose();
    unwrap(context, context.evalCode(GUEST_BOOTSTRAP, 'r0-bootstrap.js')).dispose();
    unwrap(context, context.evalCode(GUEST_INSTALL_INPUT(options.inputJson), 'r0-input.js')).dispose();

    let completion: QuickJSHandle;
    try {
      completion = unwrap(context, context.evalCode(options.source, 'script.js'));
    } catch (error) {
      return failFromUnknown(error, logs, consoleTruncated, engineLabel, memory.buffer.byteLength);
    }

    try {
      const kindHandle = callGlobal(context, '__r0Begin', completion);
      const kind = readBoundedString(context, kindHandle, 16, 16);
      kindHandle.dispose();
      completion.dispose();
      void kind;

      let jobs = 0;
      while (true) {
        if (performance.now() > deadline) {
          return failure('timeout', 'promise jobs exceeded the execution deadline', logs, consoleTruncated, engineLabel, memory.buffer.byteLength);
        }
        const pending = runtime.executePendingJobs(1);
        if (pending.error) {
          const error = boundedErrorFromHandle(context, pending.error);
          pending.error.dispose();
          return failFromUnknown(error, logs, consoleTruncated, engineLabel, memory.buffer.byteLength);
        }
        if (pending.value === 0) break;
        jobs += pending.value;
        if (jobs >= LIMITS.promiseJobs) {
          return failure('timeout', 'promise job limit reached', logs, consoleTruncated, engineLabel, memory.buffer.byteLength);
        }
      }

      const statusHandle = unwrap(context, context.evalCode('__r0Take()', 'r0-take.js'));
      const status = readBoundedString(context, statusHandle, 16, 16);
      statusHandle.dispose();
      if (status === 'pending' || status === 'none') {
        return failure('runtime-error', 'promise remained unresolved', logs, consoleTruncated, engineLabel, memory.buffer.byteLength);
      }

      const settled = unwrap(context, context.evalCode('__r0SettledValue()', 'r0-settled.js'));
      if (status === 'rejected') {
        const encoded = encodeHandle(context, settled, logs, consoleTruncated, engineLabel, memory);
        settled.dispose();
        if (!encoded.ok) return encoded;
        return failure('runtime-error', clipHostText(`rejected promise: ${JSON.stringify(encoded.value)}`), logs, consoleTruncated, engineLabel, memory.buffer.byteLength);
      }

      const encoded = encodeHandle(context, settled, logs, consoleTruncated, engineLabel, memory);
      settled.dispose();
      if (!encoded.ok) return encoded;
      const truncatedHandle = unwrap(context, context.evalCode('__r0ConsoleTruncated', 'r0-console.js'));
      consoleTruncated = consoleTruncated || readBoolean(context, truncatedHandle);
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
      return failFromUnknown(error, logs, consoleTruncated, engineLabel, memory.buffer.byteLength);
    }
  } catch (error) {
    return failFromUnknown(error, logs, consoleTruncated, engineLabel, memory.buffer.byteLength);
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

function readBoolean(context: QuickJSContext, handle: QuickJSHandle): boolean {
  return context.typeof(handle) === 'boolean' && context.dump(handle) === true;
}

function encodeHandle(
  context: QuickJSContext,
  value: QuickJSHandle,
  logs: ConsoleEntry[],
  consoleTruncated: boolean,
  engineLabel: string,
  memory: WebAssembly.Memory,
): { ok: true; value: ReturnType<typeof parseEncoded> } | AdapterResult {
  try {
    const encodedHandle = callGlobal(context, '__r0Encode', value);
    try {
      return { ok: true, value: parseEncoded(readBoundedString(context, encodedHandle, LIMITS.resultChars, LIMITS.resultBytes)) };
    } finally {
      encodedHandle.dispose();
    }
  } catch (error) {
    return failFromUnknown(error, logs, consoleTruncated, engineLabel, memory.buffer.byteLength);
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
  if (error instanceof WebAssembly.RuntimeError) {
    return failure('internal-trap', 'WebAssembly trap', logs, consoleTruncated, engineLabel, linearMemoryBytes);
  }
  const message = error instanceof Error ? clipHostText(`${error.name}: ${error.message}`) : 'internal runtime failure';
  const lower = message.toLowerCase();
  const kind =
    lower.includes('aborted')
      ? lower.includes('stack')
        ? 'runtime-error'
        : 'internal-trap'
      : classifyEngineError(message);
  return failure(kind, message, logs, consoleTruncated, engineLabel, linearMemoryBytes);
}

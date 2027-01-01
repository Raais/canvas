import { JSValueHandle, type QuickJS } from 'quickjs-wasi';
import { LIMITS } from '../limits';
import { utf8Bytes } from '../protocol';
import { BoundedGuestError, canCopyUtf16, clipHostText } from './bounded';

export function readBoundedString(
  handle: JSValueHandle,
  maxChars: number,
  maxBytes: number,
): string {
  if (!handle.isString) throw new BoundedGuestError('expected a guest string');
  if (!canCopyUtf16(handle.length, maxChars, maxBytes)) {
    throw new BoundedGuestError('guest string exceeds host copy limit');
  }
  if (handle.length * 3 > maxBytes && handle.length > maxBytes) {
    throw new BoundedGuestError('guest string exceeds host copy limit');
  }
  const text = handle.toString();
  if (text.length > maxChars || utf8Bytes(text) > maxBytes) {
    throw new BoundedGuestError('guest string exceeds host copy limit');
  }
  return text;
}

export function readBoundedStringOrNull(
  handle: JSValueHandle,
  maxChars: number,
  maxBytes: number,
): string | null {
  if (!handle.isString) return null;
  if (!canCopyUtf16(handle.length, maxChars, maxBytes)) return null;
  const text = handle.toString();
  if (text.length > maxChars || utf8Bytes(text) > maxBytes) return null;
  return text;
}

function readOwnStringProp(handle: JSValueHandle, key: string): string | null {
  if (handle.isProxy) return null;
  const descriptor = handle.getOwnPropertyDescriptor(key);
  if (!descriptor) return null;
  try {
    if (descriptor.get || descriptor.set || !descriptor.value) return null;
    return readBoundedStringOrNull(descriptor.value, LIMITS.errorChars, LIMITS.errorBytes);
  } finally {
    descriptor.value?.dispose();
    descriptor.get?.dispose();
    descriptor.set?.dispose();
  }
}

export function formatExceptionHandle(handle: JSValueHandle): string {
  if (handle.isString) {
    const text = readBoundedStringOrNull(handle, LIMITS.errorChars, LIMITS.errorBytes);
    return text === null ? 'thrown string exceeds error limit' : text;
  }
  if (!handle.isObject) return `thrown ${handle.typeof}`;
  const name = readOwnStringProp(handle, 'name') ?? 'Error';
  const message = readOwnStringProp(handle, 'message');
  if (message === null) return clipHostText(`${name}: thrown object`);
  return clipHostText(`${name}: ${message}`);
}

export function takeBoundedException(vm: QuickJS): BoundedGuestError {
  const exc = vm.getException();
  try {
    const message = formatExceptionHandle(exc);
    const lower = message.toLowerCase();
    const kind = lower.includes('out of memory') || lower.includes('memory limit')
      ? 'memory-limit'
      : lower.includes('interrupted')
        ? 'timeout'
        : lower.includes('syntaxerror') || lower.includes('unexpected') || lower.includes('expected') || lower.includes('unterminated')
          ? 'syntax-error'
          : 'runtime-error';
    return new BoundedGuestError(message, kind);
  } finally {
    exc.dispose();
  }
}

export function evalBounded(vm: QuickJS, code: string, filename: string): JSValueHandle {
  const exports = vm._getExports();
  const codeStr = vm._writeString(code);
  const fnStr = vm._writeString(filename);
  try {
    const resultPtr = exports.qjs_eval(codeStr.ptr, codeStr.len, fnStr.ptr, 0);
    if (exports.qjs_is_exception(resultPtr) !== 0) throw takeBoundedException(vm);
    return new JSValueHandle(vm, resultPtr);
  } finally {
    exports.wasm_free(codeStr.ptr);
    exports.wasm_free(fnStr.ptr);
  }
}

export function callBounded(vm: QuickJS, fn: JSValueHandle, thisVal: JSValueHandle, ...args: JSValueHandle[]): JSValueHandle {
  const rawCall = (vm as unknown as {
    callFunctionRaw: (func: JSValueHandle, thisVal: JSValueHandle, ...callArgs: JSValueHandle[]) => JSValueHandle;
  }).callFunctionRaw;
  const result = rawCall.call(vm, fn, thisVal, ...args);
  if (vm._getExports().qjs_is_exception(result.ptr) !== 0) {
    result.dispose();
    throw takeBoundedException(vm);
  }
  return result;
}

export function executePendingJobBounded(vm: QuickJS): boolean {
  const result = vm._getExports().qjs_execute_pending_job();
  if (result < 0) throw takeBoundedException(vm);
  return result > 0;
}

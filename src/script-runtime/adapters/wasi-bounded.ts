import { JSValueHandle, type QuickJS } from 'quickjs-wasi';
import { LIMITS } from '../limits';
import { utf8Bytes } from '../utf8';
import { BoundedGuestError, canCopyUtf16, clipError } from './bounded';

export function readBoundedString(handle: JSValueHandle, maxChars: number, maxBytes: number): string {
  if (!handle.isString) throw new BoundedGuestError('expected a guest string');
  if (!canCopyUtf16(handle.length, maxChars, maxBytes)) {
    throw new BoundedGuestError('guest string exceeds host copy limit');
  }
  const text = handle.toString();
  if (text.length > maxChars || utf8Bytes(text) > maxBytes) {
    throw new BoundedGuestError('guest string exceeds host copy limit');
  }
  return text;
}

export function readBoundedStringOrNull(handle: JSValueHandle, maxChars: number, maxBytes: number): string | null {
  if (!handle.isString) return null;
  if (!canCopyUtf16(handle.length, maxChars, maxBytes)) return null;
  const text = handle.toString();
  if (text.length > maxChars || utf8Bytes(text) > maxBytes) return null;
  return text;
}

let capturedStackGetter: JSValueHandle | null = null;

function readDataStringProp(handle: JSValueHandle, key: string): string | null {
  if (!handle.isObject || handle.isProxy) return null;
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

function readErrorName(handle: JSValueHandle): string | null {
  const own = readDataStringProp(handle, 'name');
  if (own) return own;
  let current = handle;
  let owned = false;
  for (let depth = 0; depth < 6; depth += 1) {
    if (!current.isObject || current.isProxy) break;
    const proto = current.getPrototypeOf();
    if (owned) current.dispose();
    current = proto;
    owned = true;
    if (current.isNull || current.isUndefined) break;
    const name = readDataStringProp(current, 'name');
    if (name) {
      current.dispose();
      return name;
    }
  }
  if (owned) current.dispose();
  return null;
}

export function captureErrorIntrinsics(vm: QuickJS): void {
  releaseErrorIntrinsics();
  const errorProto = vm.evalCode('Error.prototype');
  try {
    const descriptor = errorProto.getOwnPropertyDescriptor('stack');
    if (descriptor?.get && descriptor.get.isFunction) capturedStackGetter = descriptor.get;
    else descriptor?.get?.dispose();
    descriptor?.value?.dispose();
    descriptor?.set?.dispose();
  } finally {
    errorProto.dispose();
  }
}

export function releaseErrorIntrinsics(): void {
  capturedStackGetter?.dispose();
  capturedStackGetter = null;
}

function readCapturedStack(vm: QuickJS, handle: JSValueHandle): string | null {
  if (!capturedStackGetter || !handle.isError) return readDataStringProp(handle, 'stack');
  try {
    const rawCall = (vm as unknown as {
      callFunctionRaw: (func: JSValueHandle, thisVal: JSValueHandle, ...callArgs: JSValueHandle[]) => JSValueHandle;
    }).callFunctionRaw;
    const result = rawCall.call(vm, capturedStackGetter, handle);
    try {
      if (vm._getExports().qjs_is_exception(result.ptr) !== 0) {
        vm.getException().dispose();
        return null;
      }
      return readBoundedStringOrNull(result, LIMITS.errorChars, LIMITS.errorBytes);
    } finally {
      result.dispose();
    }
  } catch {
    return null;
  }
}

function parseStackLocation(stack: string): { line: number | null; column: number | null } {
  const match = stack.match(/script\.js:(\d+)(?::(\d+))?/)
    ?? stack.match(/:(\d+):(\d+)/)
    ?? stack.match(/:(\d+)(?:\D|$)/);
  if (!match) return { line: null, column: null };
  const line = Number(match[1]);
  const column = match[2] ? Number(match[2]) : 1;
  if (!Number.isInteger(line) || line < 1) return { line: null, column: null };
  return { line, column: Number.isInteger(column) && column >= 1 ? column : 1 };
}

export function formatExceptionHandle(vm: QuickJS, handle: JSValueHandle): { message: string; line: number | null; column: number | null; syntax: boolean; memory: boolean } {
  if (handle.isString) {
    const text = readBoundedStringOrNull(handle, LIMITS.errorChars, LIMITS.errorBytes);
    return {
      message: text === null ? 'thrown string exceeds error limit' : text,
      line: null,
      column: null,
      syntax: false,
      memory: false,
    };
  }
  if (!handle.isObject || handle.isProxy) {
    return { message: `thrown ${handle.typeof}`, line: null, column: null, syntax: false, memory: false };
  }
  const name = readErrorName(handle) ?? (handle.isError ? 'Error' : handle.className ?? 'Error');
  const message = readDataStringProp(handle, 'message');
  const stack = readCapturedStack(vm, handle);
  const location = stack ? parseStackLocation(stack) : { line: null, column: null };
  const text = message === null ? clipError(`${name}: thrown object`) : clipError(`${name}: ${message}`);
  return {
    message: text,
    line: location.line,
    column: location.column,
    syntax: name === 'SyntaxError',
    memory: name === 'InternalError' && (message ?? '').toLowerCase().includes('out of memory'),
  };
}

export function takeBoundedException(vm: QuickJS, interrupted: boolean): BoundedGuestError {
  const exc = vm.getException();
  try {
    const formatted = formatExceptionHandle(vm, exc);
    const kind = interrupted
      ? 'timeout'
      : formatted.memory
        ? 'memory-limit'
        : formatted.syntax
          ? 'syntax-error'
          : 'runtime-error';
    return new BoundedGuestError(formatted.message, kind, formatted.line, formatted.column);
  } finally {
    exc.dispose();
  }
}

export function evalBounded(vm: QuickJS, code: string, filename: string, interrupted: () => boolean): JSValueHandle {
  const exports = vm._getExports();
  const codeStr = vm._writeString(code);
  const fnStr = vm._writeString(filename);
  try {
    const resultPtr = exports.qjs_eval(codeStr.ptr, codeStr.len, fnStr.ptr, 0);
    if (exports.qjs_is_exception(resultPtr) !== 0) throw takeBoundedException(vm, interrupted());
    return new JSValueHandle(vm, resultPtr);
  } finally {
    exports.wasm_free(codeStr.ptr);
    exports.wasm_free(fnStr.ptr);
  }
}

export function callBounded(
  vm: QuickJS,
  fn: JSValueHandle,
  thisVal: JSValueHandle,
  interrupted: () => boolean,
  ...args: JSValueHandle[]
): JSValueHandle {
  const rawCall = (vm as unknown as {
    callFunctionRaw: (func: JSValueHandle, thisVal: JSValueHandle, ...callArgs: JSValueHandle[]) => JSValueHandle;
  }).callFunctionRaw;
  const result = rawCall.call(vm, fn, thisVal, ...args);
  if (vm._getExports().qjs_is_exception(result.ptr) !== 0) {
    result.dispose();
    throw takeBoundedException(vm, interrupted());
  }
  return result;
}

export function executePendingJobBounded(vm: QuickJS, interrupted: () => boolean): boolean {
  const result = vm._getExports().qjs_execute_pending_job();
  if (result < 0) throw takeBoundedException(vm, interrupted());
  return result > 0;
}

export function readPromiseResult(vm: QuickJS, promise: JSValueHandle): JSValueHandle {
  const ptr = vm._getExports().qjs_promise_result(promise.ptr);
  return new JSValueHandle(vm, ptr);
}

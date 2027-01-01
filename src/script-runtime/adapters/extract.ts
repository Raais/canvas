import type { JSValueHandle } from 'quickjs-wasi';
import { LIMITS } from '../limits';
import type { EncodedValue } from '../protocol';
import { clipToLimits, utf8Bytes } from '../utf8';

type Budget = {
  entries: number;
  chars: number;
  bytes: number;
  truncated: boolean;
  stop: boolean;
  maxChars: number;
  maxBytes: number;
  maxStringChars: number;
  maxCopyChars: number;
  maxEntries: number;
  maxDepth: number;
  maxArrayItems: number;
  maxKeyChars: number;
};

function resultBudget(): Budget {
  return {
    entries: 0,
    chars: 0,
    bytes: 0,
    truncated: false,
    stop: false,
    maxChars: LIMITS.resultChars,
    maxBytes: LIMITS.resultBytes,
    maxStringChars: LIMITS.resultChars,
    maxCopyChars: LIMITS.resultChars,
    maxEntries: LIMITS.inspectEntries,
    maxDepth: LIMITS.inspectDepth,
    maxArrayItems: LIMITS.inspectArrayItems,
    maxKeyChars: LIMITS.inspectKeyChars,
  };
}

function consoleBudget(maxChars: number, maxBytes: number): Budget {
  return {
    entries: 0,
    chars: 0,
    bytes: 0,
    truncated: false,
    stop: false,
    maxChars,
    maxBytes,
    maxStringChars: Math.min(maxChars, LIMITS.inspectStringChars),
    maxCopyChars: Math.min(Math.max(maxChars, LIMITS.inspectStringChars), LIMITS.resultChars),
    maxEntries: LIMITS.inspectEntries,
    maxDepth: LIMITS.inspectDepth,
    maxArrayItems: LIMITS.inspectArrayItems,
    maxKeyChars: LIMITS.inspectKeyChars,
  };
}

const NODE_OVERHEAD_CHARS = 18;
const NODE_OVERHEAD_BYTES = 18;

function exhausted(budget: Budget): boolean {
  return budget.stop
    || budget.entries >= budget.maxEntries
    || budget.chars >= budget.maxChars
    || budget.bytes >= budget.maxBytes;
}

function charge(budget: Budget, chars: number, bytes: number): boolean {
  if (budget.chars + chars > budget.maxChars || budget.bytes + bytes > budget.maxBytes) {
    budget.truncated = true;
    budget.stop = true;
    return false;
  }
  budget.chars += chars;
  budget.bytes += bytes;
  return true;
}

function truncated(budget: Budget, reason: string): EncodedValue {
  budget.truncated = true;
  budget.stop = true;
  return { tag: 'truncated', text: reason };
}

function beginNode(budget: Budget): EncodedValue | null {
  if (exhausted(budget)) return truncated(budget, 'shared traversal budget exhausted');
  budget.entries += 1;
  if (!charge(budget, NODE_OVERHEAD_CHARS, NODE_OVERHEAD_BYTES)) {
    return truncated(budget, 'encoded result exceeds remaining budget');
  }
  return null;
}

function disposeDescriptor(descriptor: { value?: JSValueHandle; get?: JSValueHandle; set?: JSValueHandle } | undefined): void {
  descriptor?.value?.dispose();
  descriptor?.get?.dispose();
  descriptor?.set?.dispose();
}

function readArrayLength(handle: JSValueHandle): number {
  const descriptor = handle.getOwnPropertyDescriptor('length');
  try {
    if (!descriptor?.value || !descriptor.value.isNumber) return 0;
    const length = descriptor.value.toNumber();
    if (!Number.isFinite(length) || length < 0) return 0;
    return Math.min(Math.floor(length), 0xffff_ffff);
  } finally {
    disposeDescriptor(descriptor);
  }
}

function guestStringLength(handle: JSValueHandle): number {
  const length = handle.length;
  if (!Number.isFinite(length) || length < 0) return 0;
  return Math.floor(length);
}

function boundedBigIntDecimal(handle: JSValueHandle, maxChars: number): string | null {
  const internal = handle as unknown as {
    vm: { _getExports: () => {
      wasm_malloc: (size: number) => number;
      wasm_free: (ptr: number) => void;
      qjs_get_big_int_bytes: (valPtr: number, lenOutPtr: number) => number;
      memory: { buffer: ArrayBuffer };
    } };
    ptr: number;
  };
  const exports = internal.vm._getExports();
  const lenOutPtr = exports.wasm_malloc(4);
  let bufPtr = 0;
  try {
    bufPtr = exports.qjs_get_big_int_bytes(internal.ptr, lenOutPtr);
    if (bufPtr === 0) return null;
    const len = new DataView(exports.memory.buffer).getUint32(lenOutPtr, true);
    const maxBytes = Math.min(LIMITS.bigintBytes, Math.ceil((maxChars + 2) / Math.log10(256)) + 2);
    if (len > maxBytes) return null;
  } finally {
    exports.wasm_free(lenOutPtr);
    if (bufPtr) exports.wasm_free(bufPtr);
  }
  const text = handle.toBigInt().toString();
  if (text.length > maxChars) return null;
  return text;
}

function encodeString(handle: JSValueHandle, budget: Budget): EncodedValue {
  const length = guestStringLength(handle);
  if (length > budget.maxCopyChars) return truncated(budget, 'string exceeds preview limit');
  const text = handle.toString();
  if (text.length > budget.maxStringChars) {
    const clipped = clipToLimits(text, budget.maxStringChars, budget.maxBytes);
    const encoded = JSON.stringify(clipped);
    if (!charge(budget, encoded.length, utf8Bytes(encoded))) {
      return truncated(budget, 'encoded result exceeds remaining budget');
    }
    budget.truncated = true;
    return { tag: 'string', value: clipped, truncated: true };
  }
  const encoded = JSON.stringify(text);
  if (!charge(budget, encoded.length, utf8Bytes(encoded))) {
    return truncated(budget, 'encoded result exceeds remaining budget');
  }
  return { tag: 'string', value: text };
}

function unsupported(text: string): EncodedValue {
  return { tag: 'unsupported', text };
}

function typedArrayName(className: string | undefined): boolean {
  if (!className) return false;
  return className.endsWith('Array') && className !== 'Array';
}

export function extractValue(handle: JSValueHandle, depth: number, seen: number[], budget: Budget): EncodedValue {
  const early = beginNode(budget);
  if (early) return early;
  if (handle.isUndefined) return { tag: 'undefined' };
  if (handle.isNull) return { tag: 'null' };
  if (handle.isBool) return { tag: 'boolean', value: handle.toBoolean() };
  if (handle.isNumber) {
    const value = handle.toNumber();
    if (Number.isNaN(value)) return { tag: 'number', text: 'NaN' };
    if (value === Infinity) return { tag: 'number', text: 'Infinity' };
    if (value === -Infinity) return { tag: 'number', text: '-Infinity' };
    if (Object.is(value, -0)) return { tag: 'number', text: '-0' };
    return { tag: 'number', value };
  }
  if (handle.isString) return encodeString(handle, budget);
  if (handle.isBigInt) {
    const text = boundedBigIntDecimal(handle, LIMITS.inspectStringChars);
    if (text === null) return truncated(budget, 'bigint exceeds preview limit');
    if (!charge(budget, text.length, utf8Bytes(text))) return truncated(budget, 'encoded result exceeds remaining budget');
    return { tag: 'bigint', text };
  }
  if (handle.isSymbol) return unsupported('symbol');
  if (handle.isFunction) return unsupported('function');
  if (!handle.isObject) return unsupported(handle.typeof);
  if (handle.isProxy) return unsupported('proxy');
  if (handle.isPromise) return unsupported('promise');
  if (handle.isMap) return unsupported('Map');
  if (handle.isSet) return unsupported('Set');
  if (handle.isDate) return unsupported('Date');
  if (handle.isRegExp) return unsupported('RegExp');
  if (handle.isArrayBuffer || handle.isDataView) return unsupported(handle.className ?? 'buffer');
  if (handle.isWeakMap || handle.isWeakSet || handle.isWeakRef) return unsupported(handle.className ?? 'weak');
  if (typedArrayName(handle.className)) return unsupported(handle.className ?? 'typed array');
  if (depth >= budget.maxDepth) return truncated(budget, 'depth limit');
  const identity = handle.identity;
  if (identity !== 0 && seen.includes(identity)) return { tag: 'cycle' };
  if (identity !== 0) seen.push(identity);

  if (handle.isArray) {
    const items: EncodedValue[] = [];
    const length = readArrayLength(handle);
    const capped = length > budget.maxArrayItems ? budget.maxArrayItems : length;
    if (length > budget.maxArrayItems) budget.truncated = true;
    for (let i = 0; i < capped; i += 1) {
      if (exhausted(budget)) {
        budget.truncated = true;
        break;
      }
      const descriptor = handle.getOwnPropertyDescriptor(String(i));
      if (!descriptor) {
        const hole = beginNode(budget);
        items.push(hole ?? { tag: 'undefined' });
        continue;
      }
      try {
        if (descriptor.get || descriptor.set) {
          const accessor = beginNode(budget);
          items.push(accessor ?? { tag: 'accessor' });
        } else if (descriptor.value) {
          items.push(extractValue(descriptor.value, depth + 1, seen, budget));
        } else {
          const missing = beginNode(budget);
          items.push(missing ?? { tag: 'undefined' });
        }
      } finally {
        disposeDescriptor(descriptor);
      }
    }
    if (identity !== 0) seen.pop();
    return { tag: 'array', value: items, truncated: length > budget.maxArrayItems || budget.truncated ? true : undefined };
  }

  const className = handle.className;
  if (className && className !== 'Object' && className !== 'Array') {
    if (identity !== 0) seen.pop();
    return unsupported(className);
  }

  const out: Array<[string, EncodedValue]> = [];
  const names = handle.keys();
  for (const key of names) {
    if (exhausted(budget)) {
      budget.truncated = true;
      break;
    }
    if (key.length > budget.maxKeyChars) {
      const marker = beginNode(budget);
      const clipped = clipToLimits(key, budget.maxKeyChars, budget.maxKeyChars);
      if (!charge(budget, clipped.length, utf8Bytes(clipped))) {
        budget.truncated = true;
        break;
      }
      out.push([clipped, marker ?? { tag: 'truncated', text: 'key exceeds limit' }]);
      budget.truncated = true;
      continue;
    }
    if (!charge(budget, key.length, utf8Bytes(key))) {
      budget.truncated = true;
      break;
    }
    const descriptor = handle.getOwnPropertyDescriptor(key);
    if (!descriptor) continue;
    try {
      if (descriptor.get || descriptor.set) {
        const accessor = beginNode(budget);
        out.push([key, accessor ?? { tag: 'accessor' }]);
      } else if (descriptor.value) {
        out.push([key, extractValue(descriptor.value, depth + 1, seen, budget)]);
      }
    } finally {
      disposeDescriptor(descriptor);
    }
  }
  if (identity !== 0) seen.pop();
  return budget.truncated ? { tag: 'object', value: out, truncated: true } : { tag: 'object', value: out };
}

function finishExtract(handle: JSValueHandle, budget: Budget, transportChars: number, transportBytes: number): EncodedValue {
  const encoded = extractValue(handle, 0, [], budget);
  const measured = measureEncoded(encoded);
  if (measured.chars > transportChars || measured.bytes > transportBytes) {
    return { tag: 'truncated', text: 'encoded result exceeds transport limit', truncated: true };
  }
  if (budget.truncated && encoded.truncated !== true && encoded.tag !== 'truncated') encoded.truncated = true;
  return encoded;
}

export function extractResult(handle: JSValueHandle): EncodedValue {
  return finishExtract(handle, resultBudget(), LIMITS.resultChars, LIMITS.resultBytes);
}

export function extractConsolePreview(handle: JSValueHandle, maxChars: number, maxBytes: number): EncodedValue {
  return finishExtract(handle, consoleBudget(maxChars, maxBytes), maxChars, maxBytes);
}

export function formatConsoleArg(handle: JSValueHandle, maxChars: number = LIMITS.inspectStringChars, maxBytes: number = LIMITS.consoleBytes): string {
  if (maxChars <= 0 || maxBytes <= 0) return '';
  if (handle.isString) {
    const length = guestStringLength(handle);
    if (length > Math.max(maxChars, LIMITS.inspectStringChars)) {
      return clipToLimits('string exceeds preview limit', maxChars, maxBytes);
    }
    return clipToLimits(handle.toString(), maxChars, maxBytes);
  }
  if (handle.isUndefined) return clipToLimits('undefined', maxChars, maxBytes);
  if (handle.isNull) return clipToLimits('null', maxChars, maxBytes);
  if (handle.isBool) return clipToLimits(handle.toBoolean() ? 'true' : 'false', maxChars, maxBytes);
  if (handle.isNumber) {
    const value = handle.toNumber();
    if (Number.isNaN(value)) return clipToLimits('NaN', maxChars, maxBytes);
    if (value === Infinity) return clipToLimits('Infinity', maxChars, maxBytes);
    if (value === -Infinity) return clipToLimits('-Infinity', maxChars, maxBytes);
    if (Object.is(value, -0)) return clipToLimits('-0', maxChars, maxBytes);
    return clipToLimits(String(value), maxChars, maxBytes);
  }
  if (handle.isBigInt) {
    const text = boundedBigIntDecimal(handle, Math.max(1, maxChars - 1));
    if (text === null) return clipToLimits('bigint exceeds preview limit', maxChars, maxBytes);
    return clipToLimits(`${text}n`, maxChars, maxBytes);
  }
  const encoded = extractConsolePreview(handle, maxChars, maxBytes);
  const text = JSON.stringify(encoded);
  const clipped = clipToLimits(text, maxChars, maxBytes);
  if ((encoded.truncated === true || encoded.tag === 'truncated') && !clipped.endsWith('…')) {
    return clipToLimits(`${clipped}…`, maxChars, maxBytes);
  }
  return clipped;
}

export function measureEncoded(value: EncodedValue): { chars: number; bytes: number } {
  const text = JSON.stringify(value);
  return { chars: text.length, bytes: utf8Bytes(text) };
}

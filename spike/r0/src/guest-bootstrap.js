(() => {
  const LIMITS = globalThis.__r0Limits;
  const hostLog = globalThis.__hostLog;
  const getOwn = Object.getOwnPropertyDescriptor;
  const keysOf = Object.keys;
  const isArray = Array.isArray;
  const stringify = JSON.stringify;
  const objectToString = Object.prototype.toString;
  const charCodeAt = String.prototype.charCodeAt;
  const slice = String.prototype.slice;
  const indexOf = Array.prototype.indexOf;
  const push = Array.prototype.push;
  const pop = Array.prototype.pop;
  const join = Array.prototype.join;
  const numberIsNaN = Number.isNaN;
  const objectIs = Object.is;
  const defineProperty = Object.defineProperty;

  let consoleCount = 0;
  let consoleBytes = 0;
  let consoleTruncated = false;

  function utf8Bytes(text) {
    let bytes = 0;
    for (let i = 0; i < text.length; i += 1) {
      const code = charCodeAt.call(text, i);
      if (code < 0x80) bytes += 1;
      else if (code < 0x800) bytes += 2;
      else if (code >= 0xd800 && code <= 0xdbff) {
        bytes += 4;
        i += 1;
      } else bytes += 3;
    }
    return bytes;
  }

  function clip(text, maxChars) {
    if (text.length <= maxChars) return text;
    return slice.call(text, 0, maxChars) + '…';
  }

  function budgetExceeded(state) {
    return state.stop || state.entries >= LIMITS.inspectEntries || state.chars >= LIMITS.resultChars || state.bytes >= LIMITS.resultBytes;
  }

  function charge(state, chars, bytes) {
    if (state.chars + chars > LIMITS.resultChars || state.bytes + bytes > LIMITS.resultBytes) {
      state.truncated = true;
      state.stop = true;
      return false;
    }
    state.chars += chars;
    state.bytes += bytes;
    return true;
  }

  function truncated(state, reason) {
    state.truncated = true;
    state.stop = true;
    return { tag: 'truncated', text: reason };
  }

  function encodeString(value, state) {
    if (value.length > LIMITS.resultChars) return truncated(state, 'string exceeds result character limit');
    const encoded = stringify(value);
    if (!charge(state, encoded.length, utf8Bytes(encoded))) {
      return truncated(state, 'encoded result exceeds remaining budget');
    }
    return { tag: 'string', value };
  }

  function encode(value, depth, seen, state) {
    if (budgetExceeded(state)) return truncated(state, 'shared traversal budget exhausted');
    state.entries += 1;
    if (value === undefined) return { tag: 'undefined' };
    if (value === null) return { tag: 'null' };
    const type = typeof value;
    if (type === 'boolean') return { tag: 'boolean', value };
    if (type === 'number') {
      if (numberIsNaN(value)) return { tag: 'number', text: 'NaN' };
      if (value === Infinity) return { tag: 'number', text: 'Infinity' };
      if (value === -Infinity) return { tag: 'number', text: '-Infinity' };
      if (objectIs(value, -0)) return { tag: 'number', text: '-0' };
      return { tag: 'number', value };
    }
    if (type === 'string') return encodeString(value, state);
    if (type === 'bigint') {
      const text = value.toString();
      if (text.length > LIMITS.inspectStringChars) return truncated(state, 'bigint exceeds preview limit');
      if (!charge(state, text.length, utf8Bytes(text))) return truncated(state, 'encoded result exceeds remaining budget');
      return { tag: 'bigint', text };
    }
    if (type === 'symbol') return { tag: 'unsupported', text: 'symbol' };
    if (type === 'function') return { tag: 'unsupported', text: 'function' };
    if (type !== 'object') return { tag: 'unsupported', text: type };
    if (depth >= LIMITS.inspectDepth) return truncated(state, 'depth limit');
    if (indexOf.call(seen, value) !== -1) return { tag: 'cycle' };

    const brand = objectToString.call(value);
    if (!isArray(value) && brand !== '[object Object]') {
      return { tag: 'unsupported', text: brand };
    }

    push.call(seen, value);
    if (isArray(value)) {
      const items = [];
      const length = value.length >>> 0;
      const capped = length > LIMITS.inspectArrayItems ? LIMITS.inspectArrayItems : length;
      if (length > LIMITS.inspectArrayItems) state.truncated = true;
      for (let i = 0; i < capped; i += 1) {
        if (budgetExceeded(state)) {
          state.truncated = true;
          break;
        }
        const desc = getOwn(value, i);
        if (!desc) push.call(items, { tag: 'undefined' });
        else if (desc.get || desc.set) push.call(items, { tag: 'accessor' });
        else push.call(items, encode(desc.value, depth + 1, seen, state));
      }
      pop.call(seen);
      return { tag: 'array', value: items, truncated: length > LIMITS.inspectArrayItems || state.truncated ? true : undefined };
    }

    const out = [];
    const names = keysOf(value);
    for (let i = 0; i < names.length; i += 1) {
      if (budgetExceeded(state)) {
        state.truncated = true;
        break;
      }
      const key = names[i];
      if (typeof key !== 'string' || key.length > LIMITS.inspectKeyChars) {
        state.truncated = true;
        push.call(out, [clip(String(key), LIMITS.inspectKeyChars), { tag: 'truncated', text: 'key exceeds limit' }]);
        continue;
      }
      const desc = getOwn(value, key);
      if (!desc) continue;
      if (desc.get || desc.set) push.call(out, [key, { tag: 'accessor' }]);
      else push.call(out, [key, encode(desc.value, depth + 1, seen, state)]);
    }
    pop.call(seen);
    return { tag: 'object', value: out };
  }

  function encodeText(value) {
    const state = { entries: 0, chars: 0, bytes: 0, truncated: false, stop: false };
    const encoded = encode(value, 0, [], state);
    if (state.truncated && encoded.tag !== 'truncated') encoded.truncated = true;
    const text = stringify(encoded);
    const bytes = utf8Bytes(text);
    if (text.length > LIMITS.resultChars || bytes > LIMITS.resultBytes) {
      return stringify({ tag: 'truncated', text: 'encoded result exceeds character or byte limit' });
    }
    return text;
  }

  function formatArg(value) {
    try {
      if (typeof value === 'string') return clip(value, LIMITS.inspectStringChars);
      const encoded = encode(value, 0, [], { entries: 0, chars: 0, bytes: 0, truncated: false, stop: false });
      if (encoded.tag === 'string') return clip(encoded.value, LIMITS.inspectStringChars);
      if (encoded.tag === 'undefined') return 'undefined';
      if (encoded.tag === 'null') return 'null';
      if (encoded.tag === 'bigint') return encoded.text + 'n';
      if (encoded.tag === 'number') return encoded.text || String(encoded.value);
      if (encoded.tag === 'boolean') return String(encoded.value);
      return clip(stringify(encoded), LIMITS.inspectStringChars);
    } catch (error) {
      return '[console conversion failed]';
    }
  }

  function write(level, args) {
    if (consoleCount >= LIMITS.consoleEntries || consoleBytes >= LIMITS.consoleBytes) {
      consoleTruncated = true;
      return;
    }
    const parts = [];
    const argc = args.length > 32 ? 32 : args.length;
    if (args.length > 32) consoleTruncated = true;
    for (let i = 0; i < argc; i += 1) push.call(parts, formatArg(args[i]));
    let text = join.call(parts, ' ');
    const remaining = LIMITS.consoleBytes - consoleBytes;
    const bytes = utf8Bytes(text);
    if (bytes > remaining) {
      let cut = 0;
      let used = 0;
      while (cut < text.length) {
        const code = charCodeAt.call(text, cut);
        const width = code < 0x80 ? 1 : code < 0x800 ? 2 : (code >= 0xd800 && code <= 0xdbff) ? 4 : 3;
        const next = (code >= 0xd800 && code <= 0xdbff) ? cut + 2 : cut + 1;
        if (used + width + 3 > remaining) break;
        used += width;
        cut = next;
      }
      text = slice.call(text, 0, cut) + '…';
      consoleTruncated = true;
    }
    const written = utf8Bytes(text);
    if (written > remaining) {
      consoleTruncated = true;
      return;
    }
    consoleCount += 1;
    consoleBytes += written;
    hostLog(level, text);
  }

  const consoleObj = {
    log: function () { write('log', arguments); },
    info: function () { write('info', arguments); },
    warn: function () { write('warn', arguments); },
    error: function () { write('error', arguments); },
  };
  const promiseThen = Promise.prototype.then;
  let settlement = { status: 'none', value: undefined };
  function begin(value) {
    if (value !== null && (typeof value === 'object' || typeof value === 'function') && typeof value.then === 'function') {
      settlement = { status: 'pending', value: undefined };
      promiseThen.call(value, function (resolved) {
        settlement = { status: 'fulfilled', value: resolved };
      }, function (rejected) {
        settlement = { status: 'rejected', value: rejected };
      });
      return 'promise';
    }
    settlement = { status: 'fulfilled', value: value };
    return 'value';
  }
  function take() {
    return settlement.status;
  }
  function settledValue() {
    return settlement.value;
  }

  defineProperty(globalThis, 'console', { value: consoleObj, writable: false, configurable: false });
  defineProperty(globalThis, '__r0Encode', { value: encodeText, writable: false, configurable: false });
  defineProperty(globalThis, '__r0Begin', { value: begin, writable: false, configurable: false });
  defineProperty(globalThis, '__r0Take', { value: take, writable: false, configurable: false });
  defineProperty(globalThis, '__r0SettledValue', { value: settledValue, writable: false, configurable: false });
  defineProperty(globalThis, '__r0ConsoleTruncated', { get: function () { return consoleTruncated; }, configurable: false });
  try { delete globalThis.__hostLog; } catch (error) {}
  try { delete globalThis.__r0Limits; } catch (error) {}
})()

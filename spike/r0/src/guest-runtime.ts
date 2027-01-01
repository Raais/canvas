import { LIMITS } from './limits';

/** Guest bootstrap. Uses only guest intrinsics. Host provides __hostLog(level, text). */
export const GUEST_BOOTSTRAP = `(() => {
  const LIMITS = ${JSON.stringify({
    consoleEntries: LIMITS.consoleEntries,
    consoleBytes: LIMITS.consoleBytes,
    inspectDepth: LIMITS.inspectDepth,
    inspectEntries: LIMITS.inspectEntries,
    inspectStringChars: LIMITS.inspectStringChars,
    resultChars: LIMITS.resultChars,
  })};
  const hostLog = globalThis.__hostLog;
  const getOwn = Object.getOwnPropertyDescriptor;
  const keysOf = Object.keys;
  const isArray = Array.isArray;
  const stringify = JSON.stringify;
  let consoleCount = 0;
  let consoleBytes = 0;
  let consoleTruncated = false;

  function clip(text) {
    const value = String(text);
    if (value.length <= LIMITS.inspectStringChars) return value;
    return value.slice(0, LIMITS.inspectStringChars) + '…';
  }

  function encode(value, depth, seen, state) {
    if (state.entries >= LIMITS.inspectEntries) {
      state.truncated = true;
      return { tag: 'truncated', text: 'entry limit' };
    }
    state.entries += 1;
    if (value === undefined) return { tag: 'undefined' };
    if (value === null) return { tag: 'null' };
    const type = typeof value;
    if (type === 'boolean') return { tag: 'boolean', value };
    if (type === 'number') {
      if (Number.isNaN(value)) return { tag: 'number', text: 'NaN' };
      if (value === Infinity) return { tag: 'number', text: 'Infinity' };
      if (value === -Infinity) return { tag: 'number', text: '-Infinity' };
      if (Object.is(value, -0)) return { tag: 'number', text: '-0' };
      return { tag: 'number', value };
    }
    if (type === 'string') {
      if (value.length > LIMITS.resultChars) {
        state.truncated = true;
        return { tag: 'truncated', text: 'string exceeds result character limit' };
      }
      return { tag: 'string', value };
    }
    if (type === 'bigint') return { tag: 'bigint', text: value.toString() };
    if (type === 'symbol') return { tag: 'unsupported', text: 'symbol' };
    if (type === 'function') return { tag: 'unsupported', text: 'function' };
    if (type !== 'object') return { tag: 'unsupported', text: type };
    if (depth >= LIMITS.inspectDepth) {
      state.truncated = true;
      return { tag: 'truncated', text: 'depth limit' };
    }
    if (seen.indexOf(value) !== -1) return { tag: 'cycle' };
    seen.push(value);
    if (isArray(value)) {
      const items = [];
      const length = value.length;
      const capped = length > 1000 ? 1000 : length;
      if (length > 1000) state.truncated = true;
      for (let i = 0; i < capped; i += 1) {
        const desc = getOwn(value, i);
        if (!desc) items.push({ tag: 'undefined' });
        else if (desc.get || desc.set) items.push({ tag: 'accessor' });
        else items.push(encode(desc.value, depth + 1, seen, state));
      }
      seen.pop();
      return { tag: 'array', value: items };
    }
    const out = [];
    const names = keysOf(value);
    for (let i = 0; i < names.length; i += 1) {
      const key = names[i];
      const desc = getOwn(value, key);
      if (!desc) continue;
      if (desc.get || desc.set) out.push([key, { tag: 'accessor' }]);
      else out.push([key, encode(desc.value, depth + 1, seen, state)]);
    }
    seen.pop();
    return { tag: 'object', value: out };
  }

  function encodeText(value) {
    const state = { entries: 0, truncated: false };
    const encoded = encode(value, 0, [], state);
    if (state.truncated && encoded.tag !== 'truncated') encoded.truncated = true;
    const text = stringify(encoded);
    if (text.length > LIMITS.resultChars) {
      return stringify({ tag: 'truncated', text: 'encoded result exceeds character limit' });
    }
    return text;
  }

  function formatArg(value) {
    try {
      const encoded = encode(value, 0, [], { entries: 0, truncated: false });
      if (encoded.tag === 'string') return clip(encoded.value);
      if (encoded.tag === 'undefined') return 'undefined';
      if (encoded.tag === 'null') return 'null';
      if (encoded.tag === 'bigint') return encoded.text + 'n';
      if (encoded.tag === 'number') return encoded.text || String(encoded.value);
      if (encoded.tag === 'boolean') return String(encoded.value);
      return clip(stringify(encoded));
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
    for (let i = 0; i < args.length; i += 1) parts.push(formatArg(args[i]));
    let text = parts.join(' ');
    const bytes = text.length;
    if (consoleBytes + bytes > LIMITS.consoleBytes) {
      text = text.slice(0, Math.max(0, LIMITS.consoleBytes - consoleBytes)) + '…';
      consoleTruncated = true;
    }
    consoleCount += 1;
    consoleBytes += text.length;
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
  Object.defineProperty(globalThis, 'console', { value: consoleObj, writable: false, configurable: false });
  Object.defineProperty(globalThis, '__r0Encode', { value: encodeText, writable: false, configurable: false });
  Object.defineProperty(globalThis, '__r0Begin', { value: begin, writable: false, configurable: false });
  Object.defineProperty(globalThis, '__r0Take', { value: take, writable: false, configurable: false });
  Object.defineProperty(globalThis, '__r0SettledValue', { value: settledValue, writable: false, configurable: false });
  Object.defineProperty(globalThis, '__r0ConsoleTruncated', { get: function () { return consoleTruncated; }, configurable: false });
  try { delete globalThis.__hostLog; } catch (error) {}
})()`;

export const GUEST_INSTALL_INPUT = (json: string) =>
  `(() => { const parsed = JSON.parse(${JSON.stringify(json)}); Object.defineProperty(globalThis, 'input', { value: parsed, writable: true, configurable: true }); })()`;

import bootstrap from './guest-bootstrap.js?raw';
import { LIMITS } from './limits';

/** Guest bootstrap. Uses only guest intrinsics captured before user code. */
export const GUEST_LIMITS_INSTALL = `Object.defineProperty(globalThis, '__r0Limits', { value: ${JSON.stringify({
  consoleEntries: LIMITS.consoleEntries,
  consoleBytes: LIMITS.consoleBytes,
  inspectDepth: LIMITS.inspectDepth,
  inspectEntries: LIMITS.inspectEntries,
  inspectStringChars: LIMITS.inspectStringChars,
  inspectKeyChars: LIMITS.inspectKeyChars,
  inspectArrayItems: LIMITS.inspectArrayItems,
  resultChars: LIMITS.resultChars,
  resultBytes: LIMITS.resultBytes,
})}, writable: false, configurable: true });`;

export const GUEST_BOOTSTRAP = bootstrap;

export const GUEST_INSTALL_INPUT = (json: string) =>
  `(() => { const parsed = JSON.parse(${JSON.stringify(json)}); Object.defineProperty(globalThis, 'input', { value: parsed, writable: true, configurable: true }); })()`;

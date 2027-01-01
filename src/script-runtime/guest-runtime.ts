import bootstrap from './guest/bootstrap.js?raw';

export const GUEST_BOOTSTRAP = bootstrap;

export const GUEST_INSTALL_INPUT = (json: string) =>
  `(() => { const parsed = JSON.parse(${JSON.stringify(json)}); Object.defineProperty(globalThis, 'input', { value: parsed, writable: true, configurable: true }); })()`;

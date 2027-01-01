export const GUEST_AMBIENT = `/** Explicit JSON input. Narrow before property access. */
declare const input: unknown;

interface Console {
  log(...args: unknown[]): void;
  info(...args: unknown[]): void;
  warn(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

declare const console: Console;
`;

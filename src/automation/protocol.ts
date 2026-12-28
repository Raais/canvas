/** Shared by the page and the local MCP server. Must stay free of DOM and Bun APIs. */
export const BRIDGE_PORT = 47821;
export const BRIDGE_URL = `ws://127.0.0.1:${BRIDGE_PORT}`;

/** Pages allowed to connect. The browser sets Origin, so another site cannot claim one of these. */
export const BRIDGE_ORIGINS: readonly string[] = [
  'https://raais.github.io',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
  'http://localhost:4173',
  'http://127.0.0.1:4173',
];

export type BridgeRole = 'page' | 'peer' | 'server';

/**
 * hello -> challenge -> proof -> ready. Each side proves it holds the key without sending it,
 * so a program that takes the port first learns nothing.
 */
export type BridgeMessage =
  | { type: 'hello'; role: 'page' | 'peer'; nonce: string }
  | { type: 'challenge'; nonce: string; proof: string }
  | { type: 'proof'; proof: string }
  | { type: 'ready' }
  | { type: 'taken' }
  | { type: 'call'; id: string; method: string; params: unknown }
  | { type: 'reply'; id: string; reply: unknown };

export function randomToken(bytes = 32): string {
  const values = crypto.getRandomValues(new Uint8Array(bytes));
  return Array.from(values, (value) => value.toString(16).padStart(2, '0')).join('');
}

export async function bridgeProof(key: string, role: BridgeRole, clientNonce: string, serverNonce: string): Promise<string> {
  const encoder = new TextEncoder();
  const secret = await crypto.subtle.importKey('raw', encoder.encode(key), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('HMAC', secret, encoder.encode(`canvas-bridge-1|${role}|${clientNonce}|${serverNonce}`));
  return Array.from(new Uint8Array(signature), (value) => value.toString(16).padStart(2, '0')).join('');
}

export function sameProof(left: string, right: string): boolean {
  if (left.length !== right.length) return false;
  let difference = 0;
  for (let index = 0; index < left.length; index += 1) difference |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return difference === 0;
}

export function readBridgeMessage(data: unknown): BridgeMessage | null {
  if (typeof data !== 'string') return null;
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const message = value as Record<string, unknown>;
  const text = (key: string) => typeof message[key] === 'string';
  switch (message.type) {
    case 'hello':
      return (message.role === 'page' || message.role === 'peer') && text('nonce') ? (message as BridgeMessage) : null;
    case 'challenge':
      return text('nonce') && text('proof') ? (message as BridgeMessage) : null;
    case 'proof':
      return text('proof') ? (message as BridgeMessage) : null;
    case 'ready':
    case 'taken':
      return message as BridgeMessage;
    case 'call':
      return text('id') && text('method') ? (message as BridgeMessage) : null;
    case 'reply':
      return text('id') ? (message as BridgeMessage) : null;
    default:
      return null;
  }
}

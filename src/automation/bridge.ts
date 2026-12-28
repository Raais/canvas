import { callCanvas, type CanvasApi } from './canvas-api';
import { BRIDGE_URL, bridgeProof, randomToken, readBridgeMessage, sameProof, type BridgeMessage } from './protocol';

export type BridgeState = 'off' | 'waiting' | 'connected' | 'wrong-key' | 'taken';

const RETRY_MS = 3000;
const KEY_ITEM = 'canvas-ai-access-key';
const ENABLED_ITEM = 'canvas-ai-access';

/** Keeps trying the local server until closed. The server can start before or after the page. */
export function openBridge(options: { key: string; api: () => CanvasApi | null; onState: (state: BridgeState) => void; url?: string }): { close(): void } {
  let closed = false;
  let socket: WebSocket | null = null;
  let session: AbortController | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function open() {
    if (closed) return;
    const current = new WebSocket(options.url ?? BRIDGE_URL);
    socket = current;
    // Work that is still waiting when this connection ends must not reach the board.
    const live = new AbortController();
    session = live;
    const nonce = randomToken(16);
    let trusted = false;
    let ready = false;
    let ending: BridgeState = 'waiting';
    const send = (message: BridgeMessage) => {
      if (current.readyState === WebSocket.OPEN) current.send(JSON.stringify(message));
    };
    current.onopen = () => send({ type: 'hello', role: 'page', nonce });
    current.onmessage = async (event) => {
      const message = readBridgeMessage(event.data);
      if (closed || !message) return;
      if (message.type === 'challenge' && !trusted) {
        void answer(message.nonce, message.proof);
        return;
      }
      if (message.type === 'taken' && trusted) {
        ending = 'taken';
        return;
      }
      if (message.type === 'ready' && trusted) {
        ready = true;
        options.onState('connected');
        return;
      }
      if (message.type !== 'call' || !ready) return;
      const api = options.api();
      let reply: unknown;
      try {
        reply = api ? await callCanvas(api, message.method, message.params, live.signal) : { ok: false, error: 'canvas is still opening.' };
      } catch {
        reply = { ok: false, error: 'canvas could not finish that request.' };
      }
      send({ type: 'reply', id: message.id, reply });
    };
    current.onclose = () => {
      live.abort();
      if (closed || socket !== current) return;
      options.onState(ending);
      timer = setTimeout(open, RETRY_MS);
    };

    async function answer(serverNonce: string, proof: string) {
      const expected = await bridgeProof(options.key, 'server', nonce, serverNonce);
      if (closed || socket !== current) return;
      if (!sameProof(expected, proof)) {
        ending = 'wrong-key';
        current.close();
        return;
      }
      trusted = true;
      send({ type: 'proof', proof: await bridgeProof(options.key, 'page', nonce, serverNonce) });
    }
  }

  options.onState('waiting');
  open();
  return {
    close() {
      closed = true;
      session?.abort();
      clearTimeout(timer);
      socket?.close();
    },
  };
}

export function readAccess(storage: Storage | null): { key: string; enabled: boolean } {
  try {
    const saved = storage?.getItem(KEY_ITEM);
    if (saved && /^[0-9a-f]{64}$/.test(saved)) return { key: saved, enabled: storage?.getItem(ENABLED_ITEM) === 'on' };
    const key = randomToken();
    storage?.setItem(KEY_ITEM, key);
    return { key, enabled: false };
  } catch {
    return { key: randomToken(), enabled: false };
  }
}

export function writeAccess(storage: Storage | null, enabled: boolean): void {
  try {
    if (enabled) storage?.setItem(ENABLED_ITEM, 'on');
    else storage?.removeItem(ENABLED_ITEM);
  } catch {
    // The choice still applies until the page reloads.
  }
}

/** False when connecting now would show Chrome's local-network prompt without a click. */
export async function mayReconnectQuietly(): Promise<boolean> {
  if (location.protocol !== 'https:') return true;
  try {
    const status = await navigator.permissions.query({ name: 'loopback-network' as PermissionName });
    return status.state === 'granted';
  } catch {
    return true;
  }
}

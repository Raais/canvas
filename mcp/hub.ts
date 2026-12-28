import { BRIDGE_ORIGINS, BRIDGE_PORT, bridgeProof, randomToken, readBridgeMessage, sameProof, type BridgeMessage } from '../src/automation/protocol';

export type Reply = { ok: boolean; [key: string]: unknown };

type Client = { role: 'page' | 'peer' | null; browser: boolean; clientNonce: string; serverNonce: string; ready: boolean };
type Socket = { data: Client; send(text: string): unknown; close(): void };
/** `lost` means the connection dropped before an answer came back. */
type Result = { reply: Reply; lost: boolean };
type Pending = { resolve: (result: Result) => void; timer: ReturnType<typeof setTimeout> };

const CALL_TIMEOUT_MS = 15_000;
const READS = ['get_board', 'find', 'view_image'];
const NOT_CONNECTED = 'No canvas tab is connected. Open canvas, then turn on Project → AI access. If it is already on, give it a few seconds and try again.';

/**
 * The first server to start owns the port and holds the canvas tab. Servers started later by
 * other agent sessions join it as peers, and one of them takes over when it exits.
 */
export function startHub(options: { key: string; port?: number; origins?: readonly string[]; waitMs?: number }) {
  const port = options.port ?? BRIDGE_PORT;
  const origins = options.origins ?? BRIDGE_ORIGINS;
  const waitMs = options.waitMs ?? 5000;
  const pending = new Map<string, Pending>();
  let server: ReturnType<typeof Bun.serve> | null = null;
  let page: Socket | null = null;
  let owner: WebSocket | null = null;
  let ownerReady = false;
  let stopped = false;
  let retry: ReturnType<typeof setTimeout> | undefined;

  function start() {
    if (stopped) return;
    try {
      server = Bun.serve<Client>({
        hostname: '127.0.0.1',
        port,
        fetch(request, current) {
          const origin = request.headers.get('origin');
          if (origin !== null && !origins.includes(origin)) return new Response('Forbidden', { status: 403 });
          const data: Client = { role: null, browser: origin !== null, clientNonce: '', serverNonce: randomToken(16), ready: false };
          return current.upgrade(request, { data }) ? undefined : new Response('canvas bridge', { status: 426 });
        },
        websocket: {
          maxPayloadLength: 32 * 1024 * 1024,
          message: (socket, data) => void receive(socket as unknown as Socket, data),
          close(socket) {
            if (page !== null && page.data === socket.data) {
              page = null;
              failPending('The canvas tab disconnected. Read the board before retrying, because the last edit may have been applied.');
            }
          },
        },
      });
    } catch {
      server = null;
      join();
    }
  }

  async function receive(socket: Socket, data: unknown) {
    const message = readBridgeMessage(data);
    const client = socket.data;
    if (!message) return;
    if (message.type === 'hello' && client.role === null) {
      // A browser always sends Origin, so a web page cannot pose as a peer.
      if (client.browser !== (message.role === 'page')) return socket.close();
      client.role = message.role;
      client.clientNonce = message.nonce;
      const proof = await bridgeProof(options.key, 'server', client.clientNonce, client.serverNonce);
      post(socket, { type: 'challenge', nonce: client.serverNonce, proof });
      return;
    }
    if (message.type === 'proof' && client.role !== null && !client.ready) {
      const expected = await bridgeProof(options.key, client.role, client.clientNonce, client.serverNonce);
      if (!sameProof(expected, message.proof)) return socket.close();
      if (client.role === 'page') {
        if (page) {
          post(socket, { type: 'taken' });
          return socket.close();
        }
        page = socket;
      }
      client.ready = true;
      post(socket, { type: 'ready' });
      return;
    }
    if (!client.ready) return;
    if (message.type === 'reply' && client.role === 'page') settle(message.id, message.reply);
    if (message.type === 'call' && client.role === 'peer') {
      const reply = await call(message.method, message.params);
      post(socket, { type: 'reply', id: message.id, reply });
    }
  }

  function join() {
    const socket = new WebSocket(`ws://127.0.0.1:${port}`);
    const nonce = randomToken(16);
    let trusted = false;
    owner = socket;
    socket.onopen = () => socket.send(JSON.stringify({ type: 'hello', role: 'peer', nonce } satisfies BridgeMessage));
    socket.onmessage = async (event) => {
      const message = readBridgeMessage(event.data);
      if (!message) return;
      if (message.type === 'challenge' && !trusted) {
        if (!sameProof(await bridgeProof(options.key, 'server', nonce, message.nonce), message.proof)) return socket.close();
        trusted = true;
        socket.send(JSON.stringify({ type: 'proof', proof: await bridgeProof(options.key, 'peer', nonce, message.nonce) } satisfies BridgeMessage));
      } else if (message.type === 'ready' && trusted) ownerReady = true;
      else if (message.type === 'reply' && ownerReady) settle(message.id, message.reply);
    };
    socket.onclose = () => {
      if (owner !== socket) return;
      owner = null;
      ownerReady = false;
      failPending('The connection to canvas was interrupted. Read the board before retrying, because the last edit may have been applied.');
      if (!stopped) retry = setTimeout(start, 300 + Math.random() * 700);
    };
  }

  async function call(method: string, params: unknown): Promise<Reply> {
    const first = await attempt(method, params);
    // A read changes nothing, so it is safe to repeat once another server or tab takes over.
    if (!first.lost || !READS.includes(method) || stopped) return first.reply;
    return (await attempt(method, params)).reply;
  }

  async function attempt(method: string, params: unknown): Promise<Result> {
    const deadline = Date.now() + waitMs;
    while (!page && !ownerReady && !stopped && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
    const send = page ? (text: string) => page?.send(text) : ownerReady ? (text: string) => owner?.send(text) : null;
    if (!send) return { reply: { ok: false, error: NOT_CONNECTED }, lost: false };
    const id = randomToken(8);
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        pending.delete(id);
        resolve({ reply: { ok: false, error: 'canvas did not answer in time. Read the board before retrying, because the edit may have been applied.' }, lost: false });
      }, CALL_TIMEOUT_MS);
      pending.set(id, { resolve, timer });
      send(JSON.stringify({ type: 'call', id, method, params } satisfies BridgeMessage));
    });
  }

  function settle(id: string, reply: unknown, lost = false) {
    const waiting = pending.get(id);
    if (!waiting) return;
    pending.delete(id);
    clearTimeout(waiting.timer);
    const valid = typeof reply === 'object' && reply !== null && typeof (reply as Reply).ok === 'boolean';
    waiting.resolve({ reply: valid ? (reply as Reply) : { ok: false, error: 'canvas sent an unreadable answer.' }, lost });
  }

  function failPending(error: string) {
    for (const id of [...pending.keys()]) settle(id, { ok: false, error }, true);
  }

  start();
  return {
    call,
    stop() {
      stopped = true;
      clearTimeout(retry);
      failPending('The canvas MCP server stopped.');
      owner?.close();
      server?.stop(true);
    },
  };
}

function post(socket: Socket, message: BridgeMessage) {
  socket.send(JSON.stringify(message));
}

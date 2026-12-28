import { afterEach, describe, expect, test } from 'bun:test';
import { openBridge, type BridgeState } from '../src/automation/bridge';
import { headlessCanvas } from '../src/automation/headless';
import { randomToken } from '../src/automation/protocol';
import { startHub } from './hub';

const NativeWebSocket = globalThis.WebSocket;
const cleanup: (() => void)[] = [];

afterEach(() => {
  globalThis.WebSocket = NativeWebSocket;
  for (const stop of cleanup.splice(0)) stop();
});

/** Bun sends no Origin on its own, so this makes later sockets look like a browser page. */
function actAsPage(origin: string) {
  globalThis.WebSocket = class extends NativeWebSocket {
    constructor(url: string) {
      super(url, { headers: { Origin: origin } } as never);
    }
  } as typeof WebSocket;
}

function page(port: number, key: string) {
  const { state, api } = headlessCanvas();
  const states: BridgeState[] = [];
  const bridge = openBridge({ key, api: () => api, onState: (state) => states.push(state), url: `ws://127.0.0.1:${port}` });
  cleanup.push(() => bridge.close());
  return { states, api, board: () => state.board, close: () => bridge.close() };
}

function hub(port: number, key: string, waitMs = 2000) {
  const started = startHub({ key, port, waitMs });
  cleanup.push(() => started.stop());
  return started;
}

const freePort = () => 48000 + Math.floor(Math.random() * 10000);
const NOTE = { command: 'create_note', x: 0, y: 0, text: 'From a server' };

describe('canvas MCP hub', () => {
  test('two servers share one page, and the second takes over', async () => {
    const port = freePort();
    const key = randomToken();
    const first = hub(port, key);
    const second = hub(port, key, 8000);
    actAsPage('https://raais.github.io');
    const tab = page(port, key);

    const read = await first.call('get_board', {});
    expect(read.ok).toBe(true);
    const edit = await second.call('apply', { version: read.version, commands: [NOTE] });
    expect(edit.ok).toBe(true);
    expect(tab.board().nodes.length).toBe(1);

    globalThis.WebSocket = NativeWebSocket;
    first.stop();
    actAsPage('https://raais.github.io');
    const after = await second.call('get_board', {});
    expect((after.nodes as unknown[] | undefined)?.length).toBe(1);
  }, 15_000);

  test('an edit still waiting when AI access goes off never reaches the board', async () => {
    const port = freePort();
    const key = randomToken();
    const server = hub(port, key);
    actAsPage('https://raais.github.io');
    const tab = page(port, key);
    const { version } = await server.call('find', {});
    const { createDiagram } = tab.api;
    let work: Promise<unknown> = Promise.resolve();
    // Switches off right after the diagram starts, while its layout engine is still loading.
    tab.api.createDiagram = (diagram, options) => {
      const running = createDiagram(diagram, options);
      work = running;
      tab.close();
      return running;
    };
    expect((await server.call('create_diagram', { version, notes: [{ text: 'Late' }] })).ok).toBe(false);
    expect(((await work) as { ok: boolean }).ok).toBe(false);
    expect(tab.board().nodes.length).toBe(0);
  });

  test('a page with another key is never connected', async () => {
    const port = freePort();
    const server = hub(port, randomToken(), 600);
    actAsPage('https://raais.github.io');
    const tab = page(port, randomToken());
    expect((await server.call('get_board', {})).ok).toBe(false);
    expect(tab.states.includes('connected')).toBe(false);
    expect(tab.states.includes('wrong-key')).toBe(true);
  });

  test('another website is refused even with the right key', async () => {
    const port = freePort();
    const key = randomToken();
    const server = hub(port, key, 600);
    actAsPage('https://example.com');
    const tab = page(port, key);
    expect((await server.call('get_board', {})).ok).toBe(false);
    expect(tab.states.includes('connected')).toBe(false);
  });
});

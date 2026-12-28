import { describe, expect, test } from 'bun:test';
import { addNodes, createEmptyBoard, createTextNode, parseBoard, setViewport } from '../domain/board';
import { worldTopLeft } from '../domain/geometry';
import type { Board } from '../domain/types';
import { callCanvas, cameraFor } from './canvas-api';
import { applyCommands, commandGuide, COMMANDS } from './commands';
import { headlessCanvas } from './headless';

const NOW = '2026-12-28T00:00:00.000Z';

function run(board: Board, commands: unknown): Extract<ReturnType<typeof applyCommands>, { ok: true }> {
  const result = applyCommands(board, commands, NOW);
  if (!result.ok) throw new Error(result.error);
  return result;
}

function problem(board: Board, commands: unknown): string {
  const result = applyCommands(board, commands, NOW);
  return result.ok ? '' : result.error;
}

function nodeOf(board: Board, id: string | undefined) {
  const node = board.nodes.find((entry) => entry.id === id);
  if (!node) throw new Error(`missing ${id}`);
  return node;
}

const PAIR = [
  { command: 'create_note', ref: 'a', x: 100, y: 200, text: 'One' },
  { command: 'create_note', ref: 'b', x: 700, y: 200, width: 300, height: 180, text: 'Two', background: 'sage' },
  { command: 'link', ref: 'ab', from: 'a', to: 'b', label: 'then', style: 'dashed' },
];

describe('automation commands', () => {
  test('one batch creates, places and links notes', () => {
    const board = createEmptyBoard(NOW);
    const result = run(board, PAIR);
    const a = nodeOf(result.board, result.refs.a);
    const b = nodeOf(result.board, result.refs.b);
    expect([a.x, a.y, a.width, a.height]).toEqual([100, 200, 240, 140]);
    expect([b.x, b.y, b.width, b.height]).toEqual([700, 200, 300, 180]);
    const edge = result.board.edges[0];
    expect([edge?.sourceId, edge?.targetId, edge?.sourceHandle, edge?.targetHandle, edge?.label, edge?.style]).toEqual([a.id, b.id, 'right', 'left', 'then', 'dashed']);
    expect(result.refs.ab).toBe(edge?.id);
    expect(board.nodes).toHaveLength(0);
    expect(parseBoard(result.board) === null).toBe(false);
  });

  test('a failed command rejects the whole batch', () => {
    const board = createEmptyBoard(NOW);
    expect(problem(board, [...PAIR, { command: 'move', id: 'nobody', x: 1, y: 1 }])).toContain('Command 3');
    expect(board.nodes).toHaveLength(0);
    expect(problem(board, [{ command: 'constructor' }])).toContain('is not a command');
    expect(problem(board, [{ command: 'create_note', x: 0, y: 0, text: 'a', colour: 'red' }])).toContain('unknown field');
    expect(problem(board, [{ command: 'create_note', x: Number.NaN, y: 0, text: 'a' }])).toContain('"x"');
    expect(problem(board, [{ command: 'create_website', x: 0, y: 0, url: 'javascript:alert(1)' }]).length).toBeGreaterThan(0);
    expect(problem(board, [])).toContain('at least one');
  });

  test('moving inside a group uses world coordinates', () => {
    const made = run(createEmptyBoard(NOW), [...PAIR, { command: 'group', ref: 'g', ids: ['a', 'b'], label: 'Plan' }]);
    const moved = run(made.board, [{ command: 'move', id: made.refs.b, x: 900, y: 420 }]).board;
    expect(worldTopLeft(moved.nodes, nodeOf(moved, made.refs.b))).toEqual({ x: 900, y: 420 });
    expect(worldTopLeft(moved.nodes, nodeOf(moved, made.refs.a))).toEqual({ x: 100, y: 200 });
    const shifted = run(moved, [{ command: 'move', id: made.refs.g, dx: 50, dy: -20 }]).board;
    expect(worldTopLeft(shifted.nodes, nodeOf(shifted, made.refs.b))).toEqual({ x: 950, y: 400 });
  });

  test('deleting a group keeps its notes unless contents is set', () => {
    const made = run(createEmptyBoard(NOW), [...PAIR, { command: 'group', ref: 'g', ids: ['a', 'b'] }]);
    expect(run(made.board, [{ command: 'delete', ids: [made.refs.g] }]).board.nodes).toHaveLength(2);
    expect(run(made.board, [{ command: 'delete', ids: [made.refs.g], contents: true }]).board.nodes).toHaveLength(0);
  });

  test('deleting a mirrored note needs a choice', () => {
    const made = run(createEmptyBoard(NOW), [PAIR[0], { command: 'mirror', ref: 'm', id: 'a', x: 500, y: 500 }]);
    expect(problem(made.board, [{ command: 'delete', ids: [made.refs.a] }])).toContain('mirror');
    const kept = run(made.board, [{ command: 'delete', ids: [made.refs.a], mirrors: 'keep' }]).board;
    expect(kept.nodes.map((node) => [node.id, node.kind])).toEqual([[made.refs.m, 'text']]);
    expect(run(made.board, [{ command: 'delete', ids: [made.refs.a], mirrors: 'delete' }]).board.nodes).toHaveLength(0);
  });

  test('the guide covers every command', () => {
    const guide = commandGuide();
    for (const name of Object.keys(COMMANDS)) expect(guide).toContain(`${name}: `);
  });
});

describe('canvas api', () => {
  test('a stale version is rejected, but panning does not make one stale', async () => {
    const { state, api } = headlessCanvas(createEmptyBoard(NOW));
    const first = api.getBoard();
    const version = first.ok ? first.version : null;
    state.board = setViewport(state.board, { x: 40, y: 40, zoom: 2 }, NOW);
    expect((await callCanvas(api, 'apply', { version, commands: PAIR })).ok).toBe(true);
    expect((await callCanvas(api, 'apply', { version, commands: PAIR })).ok).toBe(false);
    expect((await callCanvas(api, 'apply', { commands: PAIR })).ok).toBe(false);
    expect(state.board.nodes).toHaveLength(2);
    expect(state.undone).toHaveLength(1);
    expect(api.undo().ok).toBe(true);
    expect(state.board.nodes).toHaveLength(0);
  });

  test('board settings do not add an undo step', () => {
    const { state, api } = headlessCanvas(createEmptyBoard(NOW));
    expect(api.apply([{ command: 'edit_board', appearance: 'light' }]).ok).toBe(true);
    expect(state.board.appearance).toBe('light');
    expect(state.undone).toHaveLength(0);
  });

  test('an open note is protected while other notes stay editable', () => {
    const { state, api } = headlessCanvas(createEmptyBoard(NOW));
    api.apply(PAIR);
    const [a, b] = state.board.nodes;
    state.editing = a?.id ?? null;
    expect(api.apply([{ command: 'edit_note', id: a?.id, text: 'Replaced' }]).ok).toBe(false);
    expect(api.apply([{ command: 'delete', ids: [a?.id] }]).ok).toBe(false);
    expect(api.apply([{ command: 'edit_note', id: b?.id, text: 'Replaced' }]).ok).toBe(true);
    expect(api.apply([{ command: 'move', id: a?.id, dx: 10 }]).ok).toBe(true);
    state.busy = 'Busy.';
    expect(api.apply([{ command: 'move', id: b?.id, dx: 10 }])).toEqual({ ok: false, error: 'Busy.' });
  });

  test('a protected note reveals neither text nor ciphertext', () => {
    const note = {
      ...createTextNode({ x: 0, y: 0 }, '', NOW),
      protection: { version: 1 as const, cipher: 'xchacha20poly1305' as const, kdf: 'argon2id' as const, salt: 'SALT', nonce: 'NONCE', ciphertext: 'CIPHER', iterations: 3, memoryKiB: 32768, parallelism: 1 },
    };
    const { api } = headlessCanvas(addNodes(createEmptyBoard(NOW), [note], NOW));
    const text = JSON.stringify(api.getBoard());
    expect(text).toContain('"locked":true');
    for (const secret of ['SALT', 'NONCE', 'CIPHER']) expect(text.includes(secret)).toBe(false);
    expect(api.apply([{ command: 'edit_note', id: note.id, text: 'x' }]).ok).toBe(false);
  });

  test('the camera centers on world points and clamps zoom', () => {
    const board = createEmptyBoard(NOW);
    const pane = { width: 1000, height: 800 };
    expect(cameraFor(board, { x: 100, y: 50, zoom: 2 }, board.viewport, pane)).toEqual({ x: 300, y: 300, zoom: 2 });
    const far = cameraFor(board, { zoom: 99 }, board.viewport, pane);
    expect('error' in far ? 0 : far.zoom).toBe(6);
    expect('error' in cameraFor(board, { fit: 'all' }, board.viewport, pane)).toBe(true);
    expect('error' in cameraFor(board, {}, board.viewport, pane)).toBe(true);
  });
});

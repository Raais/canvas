import { describe, expect, test } from 'bun:test';
import { parseBoard, updateText } from '../domain/board';
import { worldBounds } from '../domain/geometry';
import type { Board, ImageNode, Rect } from '../domain/types';
import { callCanvas, type CanvasApi, type Reply } from './canvas-api';
import { headlessCanvas } from './headless';
import { emptySpot } from './layout';
import { pictureSize } from './picture';

type Listed = { id: string; steps?: number; text?: string };

function must(reply: Reply): Extract<Reply, { ok: true }> {
  if (!reply.ok) throw new Error(reply.error);
  return reply;
}

function seeded(commands: Record<string, unknown>[]) {
  const canvas = headlessCanvas();
  const refs = must(canvas.api.apply(commands)).refs as Record<string, string>;
  return { ...canvas, refs };
}

function found(api: CanvasApi, query: unknown, refs: Record<string, string>): string[] {
  const nodes = must(api.find(query)).nodes as Listed[];
  return nodes.map(({ id }) => Object.keys(refs).find((name) => refs[name] === id) ?? id);
}

function rect(board: Board, id: string | undefined): Rect {
  const node = board.nodes.find((entry) => entry.id === id);
  if (!node) throw new Error(`missing ${id}`);
  return worldBounds(board.nodes, node);
}

const note = (ref: string, text: string, x: number, y: number, more: Record<string, unknown> = {}) => ({ command: 'create_note', ref, text, x, y, ...more });
const CHAIN = [
  note('a', 'Alpha start', 0, 0), note('b', 'Beta', 400, 0), note('c', 'Gamma\nholds the budget', 800, 0), note('d', 'Delta', 1200, 0), note('z', 'Alone', 0, 900),
  { command: 'link', from: 'a', to: 'b' }, { command: 'link', from: 'c', to: 'b' },
  { command: 'group', ref: 'g', ids: ['d'], label: 'Depot' }, { command: 'link', from: 'c', to: 'g' },
];

describe('find', () => {
  test('follows links in both directions and into groups', () => {
    const { api, refs } = seeded(CHAIN);
    expect(found(api, { connectedTo: [refs.a] }, refs)).toEqual(['a', 'b', 'c', 'g', 'd']);
    expect(found(api, { connectedTo: [refs.a], steps: 1 }, refs)).toEqual(['a', 'b']);
    // A note inside a group is not linked to anything itself.
    expect(found(api, { connectedTo: [refs.d] }, refs)).toEqual(['d']);
    expect((must(api.find({ connectedTo: [refs.a] })).nodes as Listed[]).map((node) => node.steps)).toEqual([0, 1, 2, 3, 3]);
  });

  test('filters by text, group, kind and area, and combines them', () => {
    const { api, refs } = seeded(CHAIN);
    expect(found(api, { text: 'budget' }, refs)).toEqual(['c']);
    expect(found(api, { text: 'BETA' }, refs)).toEqual(['b']);
    // Scattered letters are not a match.
    expect(found(api, { text: 'hbdg' }, refs)).toEqual([]);
    expect(found(api, { group: refs.g }, refs)).toEqual(['g', 'd']);
    expect(found(api, { kind: 'group' }, refs)).toEqual(['g']);
    expect(found(api, { x: 0, y: 0, width: 500, height: 100 }, refs)).toEqual(['a', 'b']);
    expect(found(api, { x: 0, y: 0, width: 500, height: 100, connectedTo: [refs.c], text: 'beta' }, refs)).toEqual(['b']);
    expect(api.find({ x: 0 }).ok).toBe(false);
    expect(api.find({ words: 'a' }).ok).toBe(false);
    const limited = must(api.find({ kind: 'text', limit: 2 }));
    expect([limited.found, (limited.nodes as Listed[]).length]).toEqual([5, 2]);
  });

  test('without filters it outlines clusters and loose nodes', () => {
    const { api, refs } = seeded(CHAIN);
    const outline = must(api.find());
    const clusters = outline.clusters as { name: string; size: number }[];
    expect(clusters.map(({ name, size }) => [name, size])).toEqual([['Depot', 5]]);
    expect(outline.loose).toEqual([{ id: refs.z, kind: 'text', title: 'Alone' }]);
    expect(typeof outline.version).toBe('string');
  });

  test('a protected note stays private in results, outlines and searches', () => {
    const { api, state, refs } = seeded([note('s', 'Launch code 1234', 0, 0), note('t', 'Other', 400, 0), { command: 'link', from: 's', to: 't' }]);
    state.board = {
      ...state.board,
      nodes: state.board.nodes.map((node) => (node.id === refs.s && node.kind === 'text'
        ? { ...node, protection: { version: 1 as const, cipher: 'xchacha20poly1305' as const, kdf: 'argon2id' as const, salt: 'SALT', nonce: 'NONCE', ciphertext: 'CIPHER', iterations: 3, memoryKiB: 32768, parallelism: 1 } }
        : node)),
    };
    const seen = JSON.stringify([api.find(), api.find({ connectedTo: [refs.t] }), api.find({ text: 'launch' }), api.apply([{ command: 'move', id: refs.s, x: 390, y: 0 }])]);
    expect(seen).toContain('Locked note');
    for (const secret of ['Launch', '1234', 'SALT', 'CIPHER']) expect(seen.includes(secret)).toBe(false);
  });
});

describe('create_diagram', () => {
  test('places a tree without overlap, away from what is there, as one undo step', async () => {
    const { api, state } = seeded([note('old', 'Existing', -120, -70)]);
    const steps = state.undone.length;
    const long = 'A long explanation that needs more room than one line. '.repeat(8);
    const made = must(await api.createDiagram({
      notes: [{ ref: 'a', text: 'Top' }, { ref: 'b', text: long }, { ref: 'c', text: 'Right' }, { ref: 'd', text: 'Inside', group: 'Box' }, { ref: 'e', text: 'Inside too', group: 'Box' }],
      links: [{ from: 'a', to: 'b', label: 'first' }, { from: 'a', to: 'c' }, { from: 'c', to: 'd' }, { from: 'd', to: 'e' }],
    }));
    const refs = made.refs as Record<string, string>;
    expect(made.warnings).toBe(undefined);
    expect(state.undone).toHaveLength(steps + 1);
    expect(parseBoard(state.board) === null).toBe(false);
    const top = rect(state.board, refs.a);
    expect(rect(state.board, refs.b).y).toBeGreaterThan(top.y + top.height);
    expect(rect(state.board, refs.Box).y).toBeGreaterThan(rect(state.board, refs.c).y);
    const first = state.board.edges.find((edge) => edge.sourceId === refs.a);
    expect([first?.sourceHandle, first?.targetHandle, first?.label]).toEqual(['bottom', 'top', 'first']);
    must(api.undo());
    expect(state.board.nodes).toHaveLength(1);
  });

  test('links to existing nodes land next to them', async () => {
    const { api, state, refs } = seeded([note('far', 'Far away', 9000, 9000)]);
    const made = must(await api.createDiagram({ notes: [{ ref: 'n', text: 'New' }], links: [{ from: refs.far, to: 'n' }] }));
    const spot = rect(state.board, (made.refs as Record<string, string>).n);
    expect(Math.hypot(spot.x - 9000, spot.y - 9000) < 800).toBe(true);
    expect(made.warnings).toBe(undefined);
  });

  test('cycles are fine, and mistakes are named without changing anything', async () => {
    const { api, state } = headlessCanvas();
    const notes = [{ ref: 'a', text: 'A' }, { ref: 'b', text: 'B' }, { ref: 'c', text: 'C' }];
    must(await api.createDiagram({ notes, links: [{ from: 'a', to: 'b' }, { from: 'b', to: 'c' }, { from: 'c', to: 'a' }], direction: 'right' }));
    const before = state.board;
    const problem = async (diagram: unknown) => {
      const reply = await api.createDiagram(diagram);
      return reply.ok ? '' : reply.error;
    };
    expect(await problem({ notes, links: [{ from: 'a', to: 'nobody' }] })).toContain('links[0]: "nobody"');
    expect(await problem({ notes, links: [{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }] })).toContain('already linked');
    expect(await problem({ notes: [{ ref: 'a', text: 'A' }, { ref: 'a', text: 'B' }] })).toContain('notes[1]');
    expect(await problem({ notes: [{ ref: 'a', text: 'A', colour: 'red' }] })).toContain('Known fields');
    expect(await problem({ notes: [] })).toContain('at least one');
    expect(state.board).toBe(before);
  });
});

describe('arrange', () => {
  const MESS = [
    note('r', 'Root', 0, 0), note('x', 'X', 20, 20), note('y', 'Y', 40, 40), note('q', 'Q', 60, 10),
    { command: 'link', from: 'x', to: 'r' }, { command: 'link', from: 'r', to: 'y' }, { command: 'link', from: 'x', to: 'q' },
  ];

  test('a tree grows from its root, which stays in place, whatever way the links point', async () => {
    const { api, state, refs } = seeded(MESS);
    const reply = must(await api.arrange({ layout: 'tree', root: refs.r }));
    expect(reply.warnings).toBe(undefined);
    const root = rect(state.board, refs.r);
    expect([root.x, root.y]).toEqual([0, 0]);
    for (const child of ['x', 'y']) expect(rect(state.board, refs[child]).y).toBeGreaterThan(root.y + root.height);
    const x = rect(state.board, refs.x);
    expect(rect(state.board, refs.q).y).toBeGreaterThan(x.y + x.height);
    const inward = state.board.edges[0];
    expect([inward?.sourceHandle, inward?.targetHandle]).toEqual(['top', 'bottom']);
    expect(parseBoard(state.board) === null).toBe(false);
  });

  test('groups in a tree move as blocks and keep their contents', async () => {
    const { api, state, refs } = seeded([
      ...MESS, note('i', 'In 1', 30, 90), note('j', 'In 2', 90, 95), { command: 'group', ref: 'g', ids: ['i', 'j'], label: 'Set' }, { command: 'link', from: 'y', to: 'i' }, { command: 'link', from: 'i', to: 'j' },
    ]);
    const reply = must(await api.arrange({ layout: 'tree', ids: ['r', 'x', 'y', 'q', 'g', 'i', 'j'].map((name) => refs[name] ?? '') }));
    expect(reply.warnings).toBe(undefined);
    const group = rect(state.board, refs.g);
    for (const child of ['i', 'j']) {
      const inside = rect(state.board, refs[child]);
      expect(inside.x >= group.x && inside.y >= group.y && inside.x + inside.width <= group.x + group.width && inside.y + inside.height <= group.y + group.height).toBe(true);
    }
    // Only the first of them is chosen, so the group itself is what moves.
    const inner = rect(state.board, refs.j).x - group.x;
    must(await api.arrange({ layout: 'column', ids: [refs.r ?? '', refs.i ?? ''] }));
    expect(rect(state.board, refs.j).x - rect(state.board, refs.g).x).toBe(inner);
    expect(rect(state.board, refs.g).x).toBe(rect(state.board, refs.r).x);
  });

  test('row, grid, align and beside', async () => {
    const { api, state, refs } = seeded([note('a', 'A', 0, 0), note('b', 'B', 900, 300, { width: 300 }), note('c', 'C', -500, 700)]);
    const ids = [refs.b ?? '', refs.a ?? '', refs.c ?? ''];
    const corner = (name: string) => [rect(state.board, refs[name]).x, rect(state.board, refs[name]).y];
    must(await api.arrange({ layout: 'row', ids, gap: 10 }));
    expect([corner('b'), corner('a'), corner('c')]).toEqual([[-500, 0], [-190, 0], [60, 0]]);
    must(await api.arrange({ layout: 'grid', ids, columns: 2, gap: 10 }));
    expect([corner('b'), corner('a'), corner('c')]).toEqual([[-500, 0], [-190, 0], [-500, 150]]);
    must(await api.arrange({ layout: 'beside', ids: [refs.c ?? ''], of: refs.a, side: 'below', gap: 20 }));
    expect(corner('c')).toEqual([-190, 160]);
    const stacked = must(await api.arrange({ layout: 'align', ids, edge: 'left' }));
    expect(corner('a')[0]).toBe(-500);
    expect(JSON.stringify(stacked.warnings)).toContain('overlaps');
    expect((await api.arrange({ layout: 'beside', ids, of: refs.a, side: 'below' })).ok).toBe(false);
    expect((await api.arrange({ layout: 'align', ids })).ok).toBe(false);
  });
});

describe('view_image', () => {
  const image = (id: string, source: ImageNode['source']): ImageNode => ({ id, kind: 'image', x: 0, y: 0, width: 200, height: 100, mode: 'aspect', intrinsicWidth: 4000, intrinsicHeight: 2000, sizedFromImage: true, source });

  test('returns stored images, and only the address of linked ones', async () => {
    const { api, state, refs } = seeded([note('n', 'Note', 500, 0)]);
    state.board = { ...state.board, nodes: [...state.board.nodes, image('in', { type: 'embedded', assetId: 'x' }), image('out', { type: 'external', url: 'https://example.com/a.png' })] };
    const seen = must(await callCanvas(api, 'view_image', { id: 'in', maxSize: 300 }));
    expect([seen.image, seen.originalWidth]).toEqual([{ mimeType: 'image/jpeg', data: 'AAAA', width: 300, height: 300 }, 4000]);
    const linked = await callCanvas(api, 'view_image', { id: 'out' });
    expect([linked.ok, linked.url]).toEqual([false, 'https://example.com/a.png']);
    expect((await callCanvas(api, 'view_image', { id: refs.n })).ok).toBe(false);
    expect((await callCanvas(api, 'view_image', { id: 'in', maxSize: 9000 })).ok).toBe(false);
  });

  test('copies fit the limit, turn with the image, and are never enlarged', () => {
    const size = (width: number, height: number, degrees: number) => {
      const made = pictureSize(width, height, degrees, 1000);
      return [made.width, made.height];
    };
    expect(size(4000, 2000, 0)).toEqual([1000, 500]);
    expect(size(4000, 2000, 90)).toEqual([500, 1000]);
    expect(size(100, 50, 0)).toEqual([100, 50]);
  });
});

describe('feedback on edits', () => {
  test('warnings name overlaps, cut-off text and hidden group names, only for what changed', () => {
    const { api, refs } = seeded([note('a', 'A', 0, 0), note('b', 'B', 500, 0)]);
    const warn = (commands: Record<string, unknown>[]) => JSON.stringify(must(api.apply(commands)).warnings ?? []);
    expect(warn([{ command: 'move', id: refs.b, x: 100, y: 0 }])).toContain('overlaps');
    expect(warn([note('far', 'Fine', 2000, 0)])).toBe('[]');
    expect(warn([note('long', 'word '.repeat(300), 3000, 0)])).toContain('cut off');
    const grouped = must(api.apply([note('n', 'N', 4000, 0), { command: 'group', ref: 'g', ids: ['n'], label: 'Name' }]));
    expect(grouped.warnings).toBe(undefined);
    const inside = grouped.refs as Record<string, string>;
    expect(warn([{ command: 'move', id: inside.n, dy: -30 }])).toContain('hidden');
    expect(warn([{ command: 'move', id: inside.g, dx: 50 }])).toBe('[]');
  });

  test('an edit made before the board was renamed cannot overwrite the new title', async () => {
    const { state, api } = headlessCanvas();
    const { version } = must(api.find());
    state.board = { ...state.board, title: 'Chosen by the user' };
    const commands = [{ command: 'edit_board', title: 'Chosen by the AI' }];
    const refused = await callCanvas(api, 'apply', { version, commands });
    expect(refused.ok).toBe(false);
    expect((refused.changes as { board?: { title: string } }).board?.title).toBe('Chosen by the user');
    expect(state.board.title).toBe('Chosen by the user');
    expect((await callCanvas(api, 'apply', { version: refused.version, commands })).ok).toBe(true);
    expect(state.board.title).toBe('Chosen by the AI');
  });

  test('an outdated edit is refused with the differences, and works with the new version', async () => {
    const { api, state, refs } = seeded([note('a', 'A', 0, 0), note('b', 'B', 500, 0)]);
    const { version } = must(api.find());
    state.board = updateText(state.board, refs.a ?? '', 'Typed by the user');
    const commands = [{ command: 'edit_note', id: refs.b, text: 'By the agent' }];
    const refused = await callCanvas(api, 'apply', { version, commands });
    expect(refused.ok).toBe(false);
    const changes = refused.changes as { changedNodes?: Listed[] };
    expect(changes.changedNodes?.map((node) => [node.id, node.text])).toEqual([[refs.a, 'Typed by the user']]);
    expect((await callCanvas(api, 'apply', { version: refused.version, commands })).ok).toBe(true);
    const unknown = await callCanvas(api, 'arrange', { version: 'other-1', layout: 'row', ids: [refs.a] });
    expect([unknown.ok, unknown.changes]).toEqual([false, undefined]);
    expect((await callCanvas(api, 'create_diagram', { notes: [{ text: 'x' }] })).ok).toBe(false);
  });

  test('empty space is found next to what is already there', () => {
    const wall = { x: -500, y: -500, width: 1000, height: 1000 };
    const spot = emptySpot([wall], { width: 200, height: 100 }, { x: 0, y: 0 });
    const clear = spot.x >= 560 || spot.x + 200 <= -560 || spot.y >= 560 || spot.y + 100 <= -560;
    expect(clear).toBe(true);
    expect(Math.hypot(spot.x, spot.y) < 900).toBe(true);
  });
});

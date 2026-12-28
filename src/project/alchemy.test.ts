import './happy-dom-setup';
import { describe, expect, test } from 'bun:test';
import { findFunctions, NOTE_FUNCTIONS, runFunction } from '../alchemy/functions';
import { addResultNote, dressNote, findIngredient, replaceNoteText, type Ingredient } from '../alchemy/note';
import { createEmptyBoard } from '../domain/board';
import type { Board, BoardNode, TextNode } from '../domain/types';
import { alchemyKey } from '../editor/shortcuts';

async function run(id: string, text: string): Promise<string> {
  const outcome = await outcomeOf(id, text);
  if (!outcome.ok) throw new Error(outcome.error);
  return outcome.text;
}

function outcomeOf(id: string, text: string) {
  const fn = NOTE_FUNCTIONS.find((entry) => entry.id === id);
  if (!fn) throw new Error(`No function ${id}`);
  return runFunction(fn, text);
}

async function errorOf(id: string, text: string): Promise<string> {
  const outcome = await outcomeOf(id, text);
  return outcome.ok ? '' : outcome.error;
}

describe('text and line functions', () => {
  test('letter cases', async () => {
    expect(await run('upper', 'straße é')).toBe('STRASSE É');
    expect(await run('title', "don't STOP the élan")).toBe("Don't Stop The Élan");
    expect(await run('sentence', 'HELLO there. next ONE!\n- a 1st item')).toBe('Hello there. Next one!\n- A 1st item');
  });

  test('names are made line by line and split at capitals', async () => {
    expect(await run('camel', 'user first name\n  parse HTMLDocument')).toBe('userFirstName\n  parseHtmlDocument');
    expect(await run('pascal', 'user_first-name')).toBe('UserFirstName');
    expect(await run('snake', 'userFirstName')).toBe('user_first_name');
    expect(await run('kebab', "What's New?")).toBe('whats-new');
    expect(await run('constant', 'maxRetry count')).toBe('MAX_RETRY_COUNT');
  });

  test('spaces', async () => {
    expect(await run('trim', '\n  a b \n')).toBe('a b');
    expect(await run('collapse', '  a   b\t c\n  d')).toBe('  a b c\n  d');
    expect(await run('trim-lines', '  a \n\tb')).toBe('a\nb');
  });

  test('reversing keeps emoji and accents whole', async () => {
    expect(await run('reverse', 'ab👨‍👩‍👧e\u0301')).toBe('e\u0301👨‍👩‍👧ba');
  });

  test('lines sort by number value and keep the final line break', async () => {
    expect(await run('sort', 'item 10\nitem 2\nitem 1\n')).toBe('item 1\nitem 2\nitem 10\n');
    expect(await run('sort-down', 'a\r\nc\r\nb')).toBe('c\nb\na');
    expect(await run('reverse-lines', '1\n2\n3')).toBe('3\n2\n1');
    expect(await run('dedupe', 'a\n\nb\na\n\nb')).toBe('a\n\nb\n');
    expect(await run('no-empty', 'a\n \n\nb')).toBe('a\nb');
    expect((await run('shuffle', '1\n2\n3\n4')).split('\n').sort()).toEqual(['1', '2', '3', '4']);
  });
});

describe('encoding', () => {
  const sample = 'Tëst 👋 <a href="?x=1&y=2">\'100%\'</a>\n';

  test('every encoder can be undone', async () => {
    for (const id of ['base64', 'url', 'hex', 'html']) {
      expect(await run(`${id}-decode`, await run(id, sample))).toBe(sample);
    }
  });

  test('Base64 accepts line breaks, the URL-safe alphabet and missing padding', async () => {
    expect(await run('base64', '👋')).toBe('8J+Riw==');
    expect(await run('base64-decode', '8J-R\niw')).toBe('👋');
    expect(await run('base64', 'x'.repeat(100_000))).toBe(btoa('x'.repeat(100_000)));
  });

  test('hex accepts common ways of writing bytes', async () => {
    expect(await run('hex-decode', '0x48 0x69')).toBe('Hi');
    expect(await run('hex-decode', '48:69')).toBe('Hi');
  });

  test('HTML decoding knows named codes and never creates elements', async () => {
    expect(await run('html-decode', '&eacute; &#x1F44B; &lt;img src=x&gt; <b>&notacode;')).toBe('é 👋 <img src=x> <b>&notacode;');
  });

  test('bad input is explained', async () => {
    expect(await errorOf('base64-decode', 'not base64!')).toBe('This is not valid Base64.');
    expect(await errorOf('base64-decode', '/9j/4A==')).toContain('other than text');
    expect(await errorOf('url-decode', '100% sure')).toContain('not valid URL encoding');
    expect(await errorOf('hex-decode', 'abc')).toContain('not valid hex');
    expect(await errorOf('url', '\ud83d')).toContain('broken emoji');
  });
});

describe('JSON', () => {
  const tricky = '{"b":12345678901234567890,"a":1.50,"2":[],"1":{"z":"a, {b}: \\"c\\"","y":[1,{}]},"a":-0}';

  test('formatting keeps numbers, key order and repeated keys', async () => {
    const formatted = await run('json-format', tricky);
    expect(formatted).toBe('{\n  "b": 12345678901234567890,\n  "a": 1.50,\n  "2": [],\n  "1": {\n    "z": "a, {b}: \\"c\\"",\n    "y": [\n      1,\n      {}\n    ]\n  },\n  "a": -0\n}');
    expect(await run('json-minify', formatted)).toBe(tricky);
  });

  test('keys sort at every level and lists keep their order', async () => {
    expect(await run('json-minify', await run('json-sort', '{"b":[2,1],"a":{"d":1,"c":2}}'))).toBe('{"a":{"c":2,"d":1},"b":[2,1]}');
  });

  test('reads a fenced block and single values', async () => {
    expect(await run('json-minify', '```json\n[ 1, 2 ]\n```')).toBe('[1,2]');
    expect(await run('json-format', ' "a" ')).toBe('"a"');
  });

  test('bad or very deep JSON is explained', async () => {
    expect(await errorOf('json-format', '{"a":}')).toContain('This is not valid JSON.');
    const deep = '['.repeat(200_000) + ']'.repeat(200_000);
    expect((await outcomeOf('json-format', deep)).ok).toBe(false);
  });
});

describe('hashes, tokens and counts', () => {
  test('hashes match known values', async () => {
    expect(await run('md5', 'abc')).toBe('900150983cd24fb0d6963f7d28e17f72');
    expect(await run('sha1', 'abc')).toBe('a9993e364706816aba3e25717850c26c9cd0d89d');
    expect(await run('sha256', 'abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    expect((await run('sha512', 'abc')).slice(0, 16)).toBe('ddaf35a193617aba');
  });

  test('a JWT shows its two readable parts', async () => {
    const token = `${btoa('{"alg":"HS256"}')}.${btoa('{"sub":"1"}')}.signature`.replaceAll('=', '');
    expect(await run('jwt', `Bearer ${token}`)).toBe('{\n  "header": {\n    "alg": "HS256"\n  },\n  "payload": {\n    "sub": "1"\n  }\n}');
    expect(await errorOf('jwt', 'one.two')).toContain('This is not a JWT.');
    expect(await errorOf('jwt', 'a.b.c')).toContain('This is not a JWT.');
  });

  test('counts what people see as characters', async () => {
    expect(await run('count', 'Hi there 👋\nyou')).toBe('Characters: 14\nWords: 3\nLines: 2\nBytes: 17');
  });
});

describe('finding a function', () => {
  const names = (query: string) => findFunctions(query).map((fn) => fn.name);

  test('lists everything first and has no repeated ids', () => {
    expect(findFunctions(' ')).toHaveLength(NOTE_FUNCTIONS.length);
    expect(NOTE_FUNCTIONS).toHaveLength(37);
    expect(new Set(NOTE_FUNCTIONS.map((fn) => fn.id)).size).toBe(NOTE_FUNCTIONS.length);
  });

  test('matches names, other words and any word order', () => {
    expect(names('base64')).toEqual(['Base64 encode', 'Base64 decode']);
    expect(names('decode base')).toEqual(['Base64 decode']);
    expect(names('sha256')).toEqual(['SHA-256']);
    expect(names('snake case')).toEqual(['snake_case']);
    expect(names('sortlines')).toEqual(['Sort lines A to Z', 'Sort lines Z to A']);
    expect(names('pretty')).toEqual(['Format JSON']);
    expect(names('sort')[0]).toBe('Sort lines A to Z');
    expect(names('zzz')).toEqual([]);
  });
});

describe('using a result', () => {
  const place = { x: 0, y: 0, width: 240, height: 140 };
  const note = (extra: Partial<TextNode> = {}): TextNode => ({ id: 'n', kind: 'text', ...place, text: 'b\na', ...extra });
  const mirror = (id: string): BoardNode => ({ id, kind: 'mirror', sourceId: 'n', ...place, x: 900, lastEditedAt: '2026-12-28T14:00:00.000Z' });
  const boardOf = (...nodes: BoardNode[]): Board => ({ ...createEmptyBoard(), nodes });
  const measure = () => 100;
  const pick = (board: Board, id = 'n', unlocked?: string): Ingredient => {
    const found = findIngredient(board, [id], () => unlocked);
    if ('reason' in found) throw new Error(found.reason);
    return found;
  };
  const textOf = (board: Board, id: string) => board.nodes.find((node): node is TextNode => node.id === id && node.kind === 'text');

  test('uses the original behind a mirror and counts its mirrors', () => {
    const board = boardOf(note(), mirror('m1'), mirror('m2'));
    expect(pick(board, 'm1')).toEqual({ id: 'm1', note: note(), text: 'b\na', look: { presentation: 'text' }, isProtected: false, isMirror: true, mirrors: 2 });
    expect(pick(board).isMirror).toBe(false);
  });

  test('says why a selection cannot be used', () => {
    const locked = note({ text: '', protection: {} as NonNullable<TextNode['protection']> });
    const reason = (board: Board, ids: string[]) => findIngredient(board, ids, () => undefined);
    expect(reason(boardOf(locked), ['n'])).toEqual({ reason: 'Unlock this note first.' });
    expect(reason(boardOf(note({ text: '' })), ['n'])).toEqual({ reason: 'This note is empty.' });
    expect(reason(boardOf(note(), mirror('m')), ['n', 'm'])).toEqual({ reason: 'Select one note to change its text.' });
    expect(pick(boardOf(locked), 'n', 'secret')).toEqual({ id: 'n', note: locked, text: 'secret', look: { presentation: 'text' }, isProtected: true, isMirror: false, mirrors: 0 });
  });

  test('a new note goes beside the original, without a link unless asked', () => {
    const board = boardOf(note({ presentation: 'markdown' }));
    const added = addResultNote(board, pick(board), 'a\nb', 'keep', false, measure);
    const created = textOf(added.board, added.id);
    expect({ x: created?.x, y: created?.y, text: created?.text, presentation: created?.presentation }).toEqual({ x: 268, y: 0, text: 'a\nb', presentation: 'markdown' });
    expect(textOf(added.board, 'n')).toEqual(note({ presentation: 'markdown' }));
    expect(added.board.edges).toHaveLength(0);
    const linked = addResultNote(board, pick(board), 'a', 'plain', true, measure);
    expect(linked.board.edges.map((edge) => [edge.sourceId, edge.targetId])).toEqual([['n', linked.id]]);
  });

  test('a new note avoids what is already there and has a height limit', () => {
    const board = boardOf(note(), { ...note(), id: 'other', x: 270 });
    const added = addResultNote(board, pick(board), 'a', 'plain', false, () => 5000);
    const created = textOf(added.board, added.id)!;
    expect(created.height).toBe(480);
    for (const node of board.nodes) {
      const apart = created.x >= node.x + node.width || node.x >= created.x + created.width || created.y >= node.y + node.height || node.y >= created.y + created.height;
      expect(apart).toBe(true);
    }
  });

  test('replacing shows the result in a fitting format', () => {
    const board = boardOf(note({ presentation: 'markdown' }));
    expect(textOf(replaceNoteText(board, 'n', '&lt;b&gt;', 'plain'), 'n')?.presentation).toBe(undefined);
    expect(textOf(replaceNoteText(board, 'n', 'a\nb', 'keep'), 'n')?.presentation).toBe('markdown');
    const json = textOf(replaceNoteText(board, 'n', '{}', 'json'), 'n');
    expect([json?.presentation, json?.codeLanguage]).toEqual(['code', 'json']);
    expect(replaceNoteText(board, 'n', 'b\na', 'json')).toBe(board);
  });

  test('changing the format of a protected note never writes its text', () => {
    const board = boardOf(note({ text: '', protection: {} as NonNullable<TextNode['protection']> }));
    expect(textOf(dressNote(board, 'n', 'json', '{"secret":1}'), 'n')?.text).toBe('');
  });

  test('F needs a selection', () => {
    expect(alchemyKey('f', 1)).toBe(true);
    expect(alchemyKey('F', 2)).toBe(true);
    expect(alchemyKey('f', 0)).toBe(false);
    expect(alchemyKey('g', 1)).toBe(false);
  });
});

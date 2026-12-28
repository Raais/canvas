import { describe, expect, test } from 'bun:test';
import { addNodes, createEmptyBoard } from '../domain/board';
import type { BoardNode, ImageNode, TextNode } from '../domain/types';
import { planCopy } from '../editor/copy-contents';
import { copyContentsKey } from '../editor/shortcuts';

const now = '2026-12-28T14:00:00.000Z';
const place = { x: 0, y: 0, width: 200, height: 120 };
const note = (id: string, text: string): TextNode => ({ id, kind: 'text', ...place, text });
const image = (id: string, source: ImageNode['source']): ImageNode => ({
  id, kind: 'image', ...place, mode: 'aspect', intrinsicWidth: 200, intrinsicHeight: 120, sizedFromImage: true, source,
});
const plan = (nodes: BoardNode[], selected: string[], unlocked?: string) =>
  planCopy({ ...createEmptyBoard(now), nodes }, selected, () => unlocked);

describe('copying contents with Shift+C', () => {
  test('a stored image copies the picture and a linked image copies its address', () => {
    const stored = image('a', { type: 'embedded', assetId: 'asset' });
    expect(plan([stored], ['a'])).toEqual({ kind: 'image', node: stored, done: 'Image copied.' });
    const linked = image('b', { type: 'external', url: 'https://example.com/cat.png' });
    expect(plan([linked], ['b'])).toEqual({ kind: 'text', text: 'https://example.com/cat.png', done: 'Image link copied.' });
  });

  test('a website copies its address', () => {
    const site: BoardNode = { id: 'w', kind: 'website', ...place, url: 'https://example.com/', title: 'Example', lastEditedAt: now };
    expect(plan([site], ['w'])).toEqual({ kind: 'text', text: 'https://example.com/', done: 'Website link copied.' });
  });

  test('a note and its mirror copy the same text', () => {
    const mirror: BoardNode = { id: 'm', kind: 'mirror', sourceId: 'n', ...place, lastEditedAt: now };
    const nodes = [note('n', '# Plan'), mirror];
    expect(plan(nodes, ['n'])).toEqual({ kind: 'text', text: '# Plan', done: 'Note text copied.' });
    expect(plan(nodes, ['m'])).toEqual(plan(nodes, ['n']));
    expect(plan([mirror], ['m']).kind).toBe('none');
  });

  test('a protected note copies only while it is unlocked', () => {
    const locked = { ...note('p', ''), protection: {} as NonNullable<TextNode['protection']> };
    expect(plan([locked], ['p']).kind).toBe('none');
    expect(plan([locked], ['p'], 'secret')).toEqual({ kind: 'text', text: 'secret', done: 'Note text copied.' });
  });

  test('nothing is copied for an empty note, no selection, or several nodes', () => {
    const nodes = addNodes(createEmptyBoard(now), [note('a', ''), note('b', 'text')], now).nodes;
    expect(plan(nodes, ['a']).kind).toBe('none');
    expect(plan(nodes, []).kind).toBe('none');
    expect(plan(nodes, ['a', 'b']).kind).toBe('none');
  });

  test('needs Shift and a selection', () => {
    expect(copyContentsKey('C', true, 1)).toBe(true);
    expect(copyContentsKey('c', true, 1)).toBe(true);
    expect(copyContentsKey('c', false, 1)).toBe(false);
    expect(copyContentsKey('C', true, 0)).toBe(false);
  });
});

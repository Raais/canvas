import { describe, expect, test } from 'bun:test';
import { addNodes, createEmptyBoard } from '../domain/board';
import type { BoardNode, SavedView } from '../domain/types';
import { buildContentIndex, queryBoard } from '../search/query';

const now = new Date('2026-12-29T12:00:00.000Z');
const stamp = now.toISOString();

function view(name: string): SavedView {
  return { id: name.toLowerCase(), name, viewport: { x: 0, y: 0, zoom: 1 } };
}

function note(id: string, text: string): BoardNode {
  return { id, kind: 'text', x: 0, y: 0, width: 200, height: 100, text, lastEditedAt: stamp };
}

function search(query: string, views: SavedView[], ...nodes: BoardNode[]) {
  const board = addNodes(createEmptyBoard(stamp), nodes, stamp);
  return queryBoard(board.nodes, buildContentIndex(board.nodes), query, now, views);
}

describe('saved views in search', () => {
  test('are listed first, best match first, without joining the X-ray matches', () => {
    const found = search('road', [view('Old road map'), view('Roadmap'), view('Budget')], note('n', 'Road trip'));
    expect(found.results.map((result) => result.id)).toEqual(['view:roadmap', 'view:old road map', 'n']);
    expect(found.results.map((result) => result.section)).toEqual(['view', 'view', 'content']);
    expect(found.matchIds).toEqual(['n']);
  });

  test('ignore case, accents and word order, but not loose letters', () => {
    const views = [view('Café Launch Plan')];
    for (const query of ['cafe', 'CAFÉ', 'plan launch', '  launch  ']) expect(search(query, views).results).toHaveLength(1);
    for (const query of ['', '   ', 'cln', 'budget']) expect(search(query, views).results).toEqual([]);
  });

  test('can be found by a name that is also a date', () => {
    const found = search('today', [view('Today')], note('n', 'Lunch'));
    expect(found.results.map((result) => result.id)).toEqual(['view:today', 'n']);
    expect(found.matchIds).toEqual(['n']);
  });

  test('leave room for notes', () => {
    const many = Array.from({ length: 32 }, (_, index) => view(`View ${index + 1}`));
    const found = search('view', many, note('n', 'A room with a view'));
    expect(found.results).toHaveLength(9);
    expect(found.results[8]?.id).toBe('n');
    expect(search('view 27', many).results[0]?.title).toBe('View 27');
  });
});

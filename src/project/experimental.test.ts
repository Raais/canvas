import { describe, expect, test } from 'bun:test';
import { editAge, groupSummary, hiddenLines, linkCounts, noteFacts, noteKind, overviewTitle } from '../domain/note-facts';
import { addNodes, createEmptyBoard } from '../domain/board';
import type { BoardEdge, BoardNode } from '../domain/types';
import { EXPERIMENTAL_KEY, NO_EXPERIMENTS, experimentAttributes, readExperiments, writeExperiments } from './experimental';

declare const Bun: { file(path: URL): { text(): Promise<string> } };

const now = '2026-12-29T12:00:00.000Z';

function memory(initial: Record<string, string> = {}) {
  const store = { ...initial };
  return {
    getItem: (key: string) => store[key] ?? null,
    setItem: (key: string, value: string) => { store[key] = value; },
    store,
  };
}

describe('experimental preferences', () => {
  test('start off, keep only known switches, and survive a bad value', () => {
    expect(readExperiments(null)).toEqual(NO_EXPERIMENTS);
    expect(readExperiments(memory())).toEqual(NO_EXPERIMENTS);
    expect(readExperiments(memory({ [EXPERIMENTAL_KEY]: 'nope' }))).toEqual(NO_EXPERIMENTS);
    expect(readExperiments(memory({ [EXPERIMENTAL_KEY]: JSON.stringify({ titles: true, facts: 'yes', extra: true }) }))).toEqual({
      ...NO_EXPERIMENTS,
      titles: true,
    });
    const storage = memory();
    writeExperiments(storage, { ...NO_EXPERIMENTS, dates: true, groups: true });
    expect(readExperiments(storage)).toEqual({ ...NO_EXPERIMENTS, dates: true, groups: true });
    expect(experimentAttributes(NO_EXPERIMENTS)).toEqual({});
    expect(experimentAttributes({ ...NO_EXPERIMENTS, hidden: true })).toEqual({ 'data-x-hidden': '' });
  });
});

describe('note facts', () => {
  test('names the note, counts its contents, and keeps a locked note unnamed', () => {
    expect(noteKind({ presentation: 'text' })).toBe('Text');
    expect(noteKind({ presentation: 'markdown', mirror: true })).toBe('Mirror · Markdown');
    expect(noteKind({ presentation: 'code', codeLanguage: 'javascript' })).toBe('Code · JavaScript');
    expect(noteKind({ presentation: 'text', protected: true })).toBe('Protected note');
    expect(noteFacts('one two three', 'text', 2, 1)).toEqual(['3 words', '2 links', '1 mirror']);
    expect(noteFacts('- [x] done\n- [ ] later\nhello', 'markdown', 0)).toEqual(['1/2 done', '8 words']);
    expect(noteFacts('const a = 1;\nconst b = 2;\n', 'code', 1)).toEqual(['2 lines', '1 link']);
    expect(noteFacts('', 'text', 0)).toEqual(['Empty']);
    expect(overviewTitle('# Road map\nmore', 'markdown')).toBe('Road map');
    expect(overviewTitle('- [ ] Buy milk', 'markdown')).toBe('Buy milk');
    expect(overviewTitle('', 'text')).toBe('Untitled note');
  });

  test('counts hidden lines, recent edits, links and group contents', () => {
    expect(hiddenLines(0, 100, 100, 20)).toBe(0);
    expect(hiddenLines(0, 100, 160, 20)).toBe(3);
    expect(hiddenLines(40, 100, 160, 20)).toBe(1);
    const today = new Date(now);
    expect(editAge(now, today)).toBe('today');
    expect(editAge('2026-12-26T12:00:00.000Z', today)).toBe('week');
    expect(editAge('2026-12-01T12:00:00.000Z', today)).toBe('older');
    expect(editAge(undefined, today)).toBe('older');

    const note = (id: string, parentId?: string): BoardNode => ({ id, kind: 'text', x: 0, y: 0, width: 200, height: 120, text: id, parentId });
    const group: BoardNode = { id: 'g', kind: 'group', x: 0, y: 0, width: 400, height: 300, label: 'Ideas' };
    const mirror: BoardNode = { id: 'm', kind: 'mirror', sourceId: 'a', x: 240, y: 0, width: 200, height: 120, lastEditedAt: now };
    const edge = (id: string, sourceId: string, targetId: string): BoardEdge => ({
      id, sourceId, targetId, sourceHandle: 'right', targetHandle: 'left', restLength: 80,
    });
    const nodes = [group, note('a', 'g'), note('b', 'g'), note('c'), mirror];
    const edges = [edge('e1', 'a', 'c'), edge('e2', 'b', 'c')];
    const board = addNodes(createEmptyBoard(now), nodes, now);
    expect(groupSummary(board.nodes, edges, 'g')).toBe('2 items · 2 links');
    expect(groupSummary(board.nodes, [], 'g')).toBe('2 items');
    const links = linkCounts(nodes, edges, [{ sourceId: 'c', targetId: 'a' }]);
    expect(links.get('a')).toBe(2);
    expect(links.get('m')).toBe(2);
    expect(links.get('c')).toBe(3);
  });
});

describe('experimental menu source', () => {
  test('lives in the project panel and stays a browser preference', async () => {
    const menu = await Bun.file(new URL('../components/ProjectMenu.tsx', import.meta.url)).text();
    const board = await Bun.file(new URL('../components/BoardView.tsx', import.meta.url)).text();
    const css = await Bun.file(new URL('../styles/app.css', import.meta.url)).text();
    expect(menu.includes('Experimental features')).toBe(true);
    expect(menu.includes('Readable titles when zoomed out')).toBe(false);
    expect(menu.includes('EXPERIMENTS.map')).toBe(true);
    expect(board.includes('readExperiments')).toBe(true);
    expect(board.includes('writeExperiments')).toBe(true);
    expect(board.includes('experimentAttributes')).toBe(true);
    expect(css.includes('container-type: size')).toBe(false);
    expect(css.includes('[data-x-titles][data-far]')).toBe(true);
    expect(css.includes('[data-x-dates] .node-date')).toBe(true);
  });
});

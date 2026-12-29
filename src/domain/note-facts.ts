import { isContentNode } from './geometry';
import { noteTitle } from './search';
import type { BoardEdge, BoardNode, CodeLanguage, NotePresentation } from './types';

const LANGUAGE_NAMES: Record<CodeLanguage, string> = {
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  python: 'Python',
  json: 'JSON',
  html: 'HTML',
  css: 'CSS',
  shell: 'Shell',
  plain: 'Plain text',
};

const TASK = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]/gm;
const DAY = 86_400_000;

/** What a note is, for its header. */
export function noteKind(note: { presentation: NotePresentation; codeLanguage?: CodeLanguage; language?: string; mirror?: boolean; protected?: boolean }): string {
  if (note.protected) return 'Protected note';
  const kind = note.presentation === 'code'
    ? `Code · ${note.codeLanguage ? LANGUAGE_NAMES[note.codeLanguage] : note.language ?? 'Code'}`
    : note.presentation === 'markdown' ? 'Markdown' : 'Text';
  return note.mirror ? `Mirror · ${kind}` : kind;
}

/** Header plus footer. A shorter note keeps its ordinary look, because both rows would crowd the text. */
export const FACTS_CHROME = 50;
export const FACTS_MIN_HEIGHT = 112;

/** Short facts for a note's footer: tasks done, words or lines, links, and mirrors. */
export function noteFacts(text: string, presentation: NotePresentation, links: number, mirrors = 0): string[] {
  const facts: string[] = [];
  if (presentation === 'code') {
    const lines = text.replace(/\n+$/, '').split('\n').length;
    facts.push(text.trim() ? count(lines, 'line') : 'Empty');
  } else {
    if (presentation === 'markdown') {
      const tasks = [...text.matchAll(TASK)];
      if (tasks.length > 0) facts.push(`${tasks.filter((task) => task[1] !== ' ').length}/${tasks.length} done`);
    }
    const words = text.split(/\s+/).filter(Boolean).length;
    facts.push(words > 0 ? count(words, 'word') : 'Empty');
  }
  if (links > 0) facts.push(count(links, 'link'));
  if (mirrors > 0) facts.push(count(mirrors, 'mirror'));
  return facts;
}

/** The line a zoomed-out note shows: its first line, without Markdown marks. */
export function overviewTitle(text: string, presentation: NotePresentation): string {
  const title = noteTitle(text);
  if (presentation !== 'markdown' || title === 'Untitled note') return title;
  const plain = title
    .replace(/^#{1,6}\s+/, '')
    .replace(/^(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?/, '')
    .replace(/^>\s*/, '')
    .replace(/[*_`~]/g, '')
    .trim();
  return plain || title;
}

/** How many lines of a scrolled note are below the visible part. */
export function hiddenLines(scrollTop: number, clientHeight: number, scrollHeight: number, lineHeight: number): number {
  const below = scrollHeight - clientHeight - scrollTop;
  if (below <= 2 || !(lineHeight > 0)) return 0;
  return Math.max(1, Math.round(below / lineHeight));
}

/** Links touching each node, and for a mirror also the links of its original. */
export function linkCounts(nodes: readonly BoardNode[], edges: readonly BoardEdge[], inputs: readonly { sourceId: string; targetId: string }[]): Map<string, number> {
  const counts = new Map<string, number>();
  const add = (id: string) => counts.set(id, (counts.get(id) ?? 0) + 1);
  for (const edge of edges) {
    add(edge.sourceId);
    add(edge.targetId);
  }
  for (const line of inputs) {
    add(line.sourceId);
    add(line.targetId);
  }
  for (const node of nodes) {
    if (node.kind === 'mirror') counts.set(node.id, (counts.get(node.id) ?? 0) + (counts.get(node.sourceId) ?? 0));
  }
  return counts;
}

/** What a group holds: its items, and the links with at least one end inside it. */
export function groupSummary(nodes: readonly BoardNode[], edges: readonly BoardEdge[], groupId: string): string {
  const inside = new Set(nodes.filter((node) => isContentNode(node) && node.parentId === groupId).map((node) => node.id));
  inside.add(groupId);
  const links = edges.filter((edge) => inside.has(edge.sourceId) || inside.has(edge.targetId)).length;
  const items = inside.size - 1;
  return links > 0 ? `${count(items, 'item')} · ${count(links, 'link')}` : count(items, 'item');
}

/** How recently a note was edited, for the always-shown date. */
export function editAge(iso: string | undefined, now: Date): 'today' | 'week' | 'older' {
  const elapsed = iso ? now.getTime() - Date.parse(iso) : Number.NaN;
  if (Number.isNaN(elapsed)) return 'older';
  return elapsed < DAY ? 'today' : elapsed < 7 * DAY ? 'week' : 'older';
}

function count(value: number, noun: string): string {
  return `${value.toLocaleString('en')} ${noun}${value === 1 ? '' : 's'}`;
}

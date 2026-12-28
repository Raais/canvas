import { physicsIsEnabled } from '../domain/board';
import { childrenOf, isContentNode, worldBounds } from '../domain/geometry';
import type { Board, BoardNode, Rect } from '../domain/types';
import { GROUP_HEADER } from './commands';
import { describeLink, describeNode, nodeTitle } from './describe';
import type { MeasureNote, NoteContent } from './layout';

const MAX_WARNINGS = 12;
const MAX_MEASURED = 200;
const MAX_CHANGES = 60;
const CHANGE_TEXT_LIMIT = 500;
const TOUCHING = 4;

type Content = Pick<Board, 'nodes' | 'edges'>;

/** The settings `edit_board` can change, in the words get_board uses for them. */
export type BoardSettings = Record<'title' | 'appearance' | 'background' | 'physics', string | boolean>;

export function settingsOf(board: Board): BoardSettings {
  return { title: board.title, appearance: board.appearance, background: board.backgroundPattern, physics: physicsIsEnabled(board) };
}

export function sameSettings(a: BoardSettings, b: BoardSettings): boolean {
  return a.title === b.title && a.appearance === b.appearance && a.background === b.background && a.physics === b.physics;
}

/** What the note shows, with a mirror showing its source. Null when there is nothing to measure. */
export function noteContent(nodes: readonly BoardNode[], node: BoardNode): NoteContent | null {
  const source = node.kind === 'mirror' ? nodes.find((entry) => entry.id === node.sourceId) : node;
  if (!source || source.kind !== 'text' || source.protection) return null;
  return {
    text: source.text,
    presentation: source.presentation ?? 'text',
    ...(source.sourceFilename && node.kind === 'text' ? { filename: source.sourceFilename } : {}),
    ...(node.kind === 'mirror' || nodes.some((entry) => entry.kind === 'mirror' && entry.sourceId === node.id) ? { mirror: true } : {}),
  };
}

/** Problems on nodes this edit created or changed. Older problems elsewhere are not repeated. */
export function warningsFor(before: Content, after: Board, measure: MeasureNote): string[] {
  const old = new Map(before.nodes.map((node) => [node.id, node]));
  const rects = new Map(after.nodes.map((node) => [node.id, worldBounds(after.nodes, node)]));
  const rectOf = (node: BoardNode): Rect => rects.get(node.id) ?? worldBounds(after.nodes, node);
  const name = (node: BoardNode) => `${node.id} "${nodeTitle(after, node).slice(0, 40)}"`;
  const placed = new Set<string>();
  const reworded = new Set<string>();
  for (const node of after.nodes) {
    const past = old.get(node.id);
    if (past === node) continue;
    // Positions are compared within the group, so moving a group does not repeat old problems inside it.
    if (!past || !sameRect(past, node) || parentOf(past) !== parentOf(node)) placed.add(node.id);
    if (JSON.stringify(past ? noteContent(before.nodes, past) : null) !== JSON.stringify(noteContent(after.nodes, node))) reworded.add(node.id);
  }
  for (const node of after.nodes) if (node.kind === 'mirror' && reworded.has(node.sourceId)) reworded.add(node.id);

  const warnings: string[] = [];
  const solid = after.nodes.filter((node) => node.kind !== 'drawing');
  solid.forEach((a, index) => {
    for (const b of solid.slice(index + 1)) {
      if (!placed.has(a.id) && !placed.has(b.id)) continue;
      // Neighbours are compared, so a crossed group is reported once rather than for each note in it.
      if (parentOf(a) !== parentOf(b)) continue;
      const [first, second] = [rectOf(a), rectOf(b)];
      const x = Math.min(first.x + first.width, second.x + second.width) - Math.max(first.x, second.x);
      const y = Math.min(first.y + first.height, second.y + second.height) - Math.max(first.y, second.y);
      if (x > TOUCHING && y > TOUCHING) warnings.push(`${name(a)} overlaps ${name(b)} by ${Math.round(x)} by ${Math.round(y)}.`);
    }
  });

  let measured = 0;
  for (const node of after.nodes) {
    if ((!placed.has(node.id) && !reworded.has(node.id)) || measured >= MAX_MEASURED) continue;
    const past = old.get(node.id);
    if (past && !reworded.has(node.id) && past.width === node.width && past.height === node.height) continue;
    const content = noteContent(after.nodes, node);
    if (!content) continue;
    measured += 1;
    const needed = Math.ceil(measure(content, node.width));
    if (needed > node.height + 1) warnings.push(`Text in ${name(node)} is cut off and has to be scrolled. Its height is ${Math.round(node.height)}; showing all of it takes ${needed}.`);
  }

  for (const group of after.nodes) {
    if (group.kind !== 'group') continue;
    const labelEnd = 24 + (group.label || 'Group').length * 7;
    const cover = childrenOf(after.nodes, group.id)
      .filter((child) => child.kind !== 'drawing' && child.y < GROUP_HEADER - TOUCHING && child.x < labelEnd && placed.has(child.id))
      .sort((a, b) => a.y - b.y)[0];
    if (cover) warnings.push(`The name of group ${name(group)} is hidden behind ${name(cover)}. Moving that node down by ${Math.ceil(GROUP_HEADER - cover.y)} shows it.`);
  }
  return warnings.length > MAX_WARNINGS ? [...warnings.slice(0, MAX_WARNINGS), `${warnings.length - MAX_WARNINGS} more like these.`] : warnings;
}

/** The difference an agent needs after its view went stale. Null when a full read is simpler. */
export function changesBetween(before: Content & { settings: BoardSettings }, after: Board): Record<string, unknown> | null {
  const past: Board = { ...after, nodes: before.nodes, edges: before.edges };
  const compare = <T extends { id: string }>(old: readonly T[], current: readonly T[], describeOld: (item: T) => unknown, describeNew: (item: T) => unknown) => {
    const known = new Map(old.map((item) => [item.id, item]));
    const live = new Set(current.map((item) => item.id));
    return {
      added: current.filter((item) => !known.has(item.id)),
      changed: current.filter((item) => {
        const earlier = known.get(item.id);
        return earlier !== undefined && JSON.stringify(describeOld(earlier)) !== JSON.stringify(describeNew(item));
      }),
      removed: old.filter((item) => !live.has(item.id)).map((item) => item.id),
    };
  };
  const nodes = compare(before.nodes, after.nodes, (node) => describeNode(past, node, Infinity), (node) => describeNode(after, node, Infinity));
  const links = compare(before.edges, after.edges, describeLink, describeLink);
  const total = [nodes, links].reduce((sum, part) => sum + part.added.length + part.changed.length + part.removed.length, 0);
  if (total > MAX_CHANGES) return null;
  const settings = settingsOf(after);
  const report: Record<string, unknown> = {
    addedNodes: nodes.added.map((node) => describeNode(after, node, CHANGE_TEXT_LIMIT)),
    changedNodes: nodes.changed.map((node) => describeNode(after, node, CHANGE_TEXT_LIMIT)),
    removedNodes: nodes.removed,
    addedLinks: links.added.map(describeLink),
    changedLinks: links.changed.map(describeLink),
    removedLinks: links.removed,
  };
  return {
    ...Object.fromEntries(Object.entries(report).filter(([, list]) => Array.isArray(list) && list.length > 0)),
    ...(sameSettings(before.settings, settings) ? {} : { board: settings }),
  };
}

function parentOf(node: BoardNode): string | null {
  return isContentNode(node) ? node.parentId ?? null : null;
}

function sameRect(a: Rect, b: Rect): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

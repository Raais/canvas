import { GROUP_MIN_HEIGHT, GROUP_MIN_WIDTH, GROUP_PAD, TEXT_MIN_HEIGHT, type HandleSide, type NotePresentation, type Point, type Rect } from '../domain/types';
import { GROUP_HEADER } from './commands';

export type Dagre = typeof import('@dagrejs/dagre');
export const DIRECTIONS = ['down', 'right', 'up', 'left'] as const;
export type Direction = (typeof DIRECTIONS)[number];

export type NoteContent = { text: string; presentation: NotePresentation; filename?: string; mirror?: boolean };
/** The height a note needs at a given width to show all of its content. */
export type MeasureNote = (note: NoteContent, width: number) => number;

export type Box = { id: string; width: number; height: number; group?: string };
export type Line = { from: string; to: string; label?: string };

export const GAP = 40;
const RANK_GAP = 70;
const LABEL_CHARACTER = 7;
const RANK: Record<Direction, 'TB' | 'LR' | 'BT' | 'RL'> = { down: 'TB', right: 'LR', up: 'BT', left: 'RL' };
const NOTE_WIDTHS = [240, 320, 420, 560];

/** Loaded on first use, because most visits never need it. */
export const loadLayout = (): Promise<Dagre> => import('@dagrejs/dagre');

/** Picks the narrowest width at which the note is not taller than it is wide. */
export function sizeNote(measure: MeasureNote, note: NoteContent, width?: number): { width: number; height: number } {
  let size = { width: width ?? 240, height: TEXT_MIN_HEIGHT };
  for (const option of width === undefined ? NOTE_WIDTHS : [width]) {
    size = { width: option, height: Math.max(TEXT_MIN_HEIGHT, Math.ceil(measure(note, option))) };
    if (size.height <= size.width * 0.85) break;
  }
  return size;
}

/**
 * Lays out each group on its own, then treats it as one block. Links that cross a group
 * border only shape the outer level. Positions are world-relative with the top-left at 0, 0.
 */
export function layoutTree(dagre: Dagre, boxes: readonly Box[], lines: readonly Line[], direction: Direction, gap = GAP): { boxes: Map<string, Point>; groups: Map<string, Rect> } {
  const groupOf = new Map(boxes.map((box) => [box.id, box.group]));
  const members = new Map<string, Box[]>();
  for (const box of boxes) if (box.group !== undefined) members.set(box.group, [...(members.get(box.group) ?? []), box]);

  const inner = new Map<string, Level>();
  const outer: Box[] = [];
  for (const box of boxes) {
    if (box.group === undefined) {
      outer.push({ id: `node:${box.id}`, width: box.width, height: box.height });
    } else if (!inner.has(box.group)) {
      const { group } = box;
      const level = layoutLevel(dagre, members.get(group) ?? [], lines.filter((line) => groupOf.get(line.from) === group && groupOf.get(line.to) === group), direction, gap);
      inner.set(group, level);
      outer.push({
        id: `group:${group}`,
        width: Math.max(GROUP_MIN_WIDTH, level.width + GROUP_PAD * 2),
        height: Math.max(GROUP_MIN_HEIGHT, level.height + GROUP_HEADER + GROUP_PAD),
      });
    }
  }
  const block = (id: string) => {
    const group = groupOf.get(id);
    if (group !== undefined) return `group:${group}`;
    return groupOf.has(id) ? `node:${id}` : `group:${id}`;
  };
  const lifted = lines.map((line) => ({ ...line, from: block(line.from), to: block(line.to) })).filter((line) => line.from !== line.to);
  const top = layoutLevel(dagre, outer, lifted, direction, gap);

  const placed = new Map<string, Point>();
  const groups = new Map<string, Rect>();
  for (const box of outer) {
    const at = top.places.get(box.id) ?? { x: 0, y: 0 };
    if (box.id.startsWith('node:')) {
      placed.set(box.id.slice(5), at);
      continue;
    }
    const group = box.id.slice(6);
    groups.set(group, { ...at, width: box.width, height: box.height });
    for (const [id, point] of inner.get(group)?.places ?? []) placed.set(id, { x: at.x + GROUP_PAD + point.x, y: at.y + GROUP_HEADER + point.y });
  }
  return { boxes: placed, groups };
}

type Level = { places: Map<string, Point>; width: number; height: number };

function layoutLevel(dagre: Dagre, boxes: readonly Box[], lines: readonly Line[], direction: Direction, gap: number): Level {
  const known = new Set(boxes.map((box) => box.id));
  const usable = lines.filter((line) => known.has(line.from) && known.has(line.to));
  const linked = new Set(usable.flatMap((line) => [line.from, line.to]));
  const tree = boxes.filter((box) => linked.has(box.id));
  const loose = boxes.filter((box) => !linked.has(box.id));
  const places = new Map<string, Point>();
  let width = 0;
  let height = 0;

  if (tree.length > 0) {
    const graph = new dagre.Graph();
    graph.setGraph({ rankdir: RANK[direction], nodesep: gap, edgesep: 20, ranksep: Math.max(RANK_GAP, gap) });
    for (const box of tree) graph.setNode(box.id, { width: box.width, height: box.height });
    for (const line of usable) {
      const earlier = graph.edge(line.from, line.to) as { width?: number } | undefined;
      const width = Math.max(earlier?.width ?? 0, line.label ? line.label.length * LABEL_CHARACTER + 16 : 0);
      graph.setEdge(line.from, line.to, width > 0 ? { width, height: 24, labelpos: 'c' } : {});
    }
    dagre.layout(graph);
    const corners = tree.map((box) => {
      const center = graph.node(box.id) as { x: number; y: number };
      return { box, x: center.x - box.width / 2, y: center.y - box.height / 2 };
    });
    const left = Math.min(...corners.map((corner) => corner.x));
    const top = Math.min(...corners.map((corner) => corner.y));
    for (const { box, x, y } of corners) {
      const point = { x: Math.round(x - left), y: Math.round(y - top) };
      places.set(box.id, point);
      width = Math.max(width, point.x + box.width);
      height = Math.max(height, point.y + box.height);
    }
  }
  if (loose.length > 0) {
    const grid = layoutGrid(loose, undefined, gap);
    const top = height > 0 ? height + gap : 0;
    for (const [id, point] of grid.places) places.set(id, { x: point.x, y: point.y + top });
    width = Math.max(width, grid.width);
    height = top + grid.height;
  }
  return { places, width, height };
}

/** Rows and columns are as large as their largest item. One row is `columns: items.length`. */
export function layoutGrid(boxes: readonly Box[], columns = Math.ceil(Math.sqrt(boxes.length)), gap = GAP): Level {
  const across = Math.max(1, Math.min(Math.floor(columns), boxes.length));
  const widths: number[] = [];
  const heights: number[] = [];
  boxes.forEach((box, index) => {
    const column = index % across;
    const row = Math.floor(index / across);
    widths[column] = Math.max(widths[column] ?? 0, box.width);
    heights[row] = Math.max(heights[row] ?? 0, box.height);
  });
  const before = (sizes: number[], index: number) => sizes.slice(0, index).reduce((total, size) => total + size + gap, 0);
  const places = new Map(boxes.map((box, index) => [box.id, { x: before(widths, index % across), y: before(heights, Math.floor(index / across)) }]));
  return { places, width: before(widths, widths.length) - gap, height: before(heights, heights.length) - gap };
}

/** The free place closest to `center`. Falls back to the right of everything. */
export function emptySpot(taken: readonly Rect[], size: { width: number; height: number }, center: Point, margin = 60): Point {
  const start = { x: Math.round(center.x - size.width / 2), y: Math.round(center.y - size.height / 2) };
  const free = (x: number, y: number) =>
    taken.every((rect) => x >= rect.x + rect.width + margin || rect.x >= x + size.width + margin || y >= rect.y + rect.height + margin || rect.y >= y + size.height + margin);
  if (free(start.x, start.y)) return start;
  const step = Math.max(80, Math.round(Math.min(size.width, size.height) / 4));
  for (let ring = 1; ring <= 60; ring += 1) {
    let best: Point | null = null;
    let nearest = Infinity;
    for (let column = -ring; column <= ring; column += 1) {
      const edge = Math.abs(column) === ring;
      for (let row = -ring; row <= ring; row += edge ? 1 : ring * 2) {
        const distance = Math.hypot(column, row);
        if (distance >= nearest || !free(start.x + column * step, start.y + row * step)) continue;
        best = { x: start.x + column * step, y: start.y + row * step };
        nearest = distance;
      }
    }
    if (best) return best;
  }
  return {
    x: Math.max(...taken.map((rect) => rect.x + rect.width)) + margin,
    y: Math.min(...taken.map((rect) => rect.y)),
  };
}

/** Sides that make a link follow the layout direction, or face each other when it cannot. */
export function linkSides(from: Rect, to: Rect, direction?: Direction): { from: HandleSide; to: HandleSide } {
  const dx = to.x + to.width / 2 - (from.x + from.width / 2);
  const dy = to.y + to.height / 2 - (from.y + from.height / 2);
  const vertical = to.y >= from.y + from.height || from.y >= to.y + to.height;
  const horizontal = to.x >= from.x + from.width || from.x >= to.x + to.width;
  const upright = direction === 'down' || direction === 'up' ? vertical : direction ? !horizontal : Math.abs(dy) > Math.abs(dx);
  if (upright) return dy >= 0 ? { from: 'bottom', to: 'top' } : { from: 'top', to: 'bottom' };
  return dx >= 0 ? { from: 'right', to: 'left' } : { from: 'left', to: 'right' };
}

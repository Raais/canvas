import { unionRect, worldBounds } from './geometry';
import { MAX_ZOOM, MIN_ZOOM, type Board, type Rect, type Viewport } from './types';

export function noteJumpZoom(currentZoom: number): number {
  const readable = currentZoom < 0.85 ? 1 : currentZoom;
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, readable));
}

export function cameraDuration(milliseconds: number): number {
  if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return 0;
  return milliseconds;
}

export function frameViewport(bounds: Rect, width: number, height: number, padding = 0.2): Viewport {
  const availableWidth = Math.max(1, width * (1 - padding * 2));
  const availableHeight = Math.max(1, height * (1 - padding * 2));
  const zoom = Math.min(1, availableWidth / Math.max(bounds.width, 1), availableHeight / Math.max(bounds.height, 1));
  const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
  return {
    x: width / 2 - (bounds.x + bounds.width / 2) * clamped,
    y: height / 2 - (bounds.y + bounds.height / 2) * clamped,
    zoom: clamped,
  };
}

export function farthestZoom(viewport: Viewport, width: number, height: number): Viewport {
  const current = viewport.zoom || 1;
  const worldX = (width / 2 - viewport.x) / current;
  const worldY = (height / 2 - viewport.y) / current;
  return {
    x: width / 2 - worldX * MIN_ZOOM,
    y: height / 2 - worldY * MIN_ZOOM,
    zoom: MIN_ZOOM,
  };
}

export function clampCamera(viewport: Viewport): Viewport {
  return {
    x: viewport.x,
    y: viewport.y,
    zoom: Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, viewport.zoom)),
  };
}

const ZOOM_STEP = 1.2;

/** Turns repeated zoom steps into one target, so a step taken during the animation still counts in full. */
export function createZoomSteps(milliseconds: number) {
  let target = 1;
  let until = -Infinity;
  return (direction: 'in' | 'out', current: number, now: number): number => {
    const from = now < until ? target : current;
    target = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, direction === 'in' ? from * ZOOM_STEP : from / ZOOM_STEP));
    until = now + milliseconds;
    return target;
  };
}

/** How much of a change has to be on screen, in pixels, before it counts as seen. */
const SEEN = 24;

/** Where to move so an undone change can be seen, or null when part of it already is. */
export function revealChange(before: Board, after: Board, viewport: Viewport, width: number, height: number): Viewport | null {
  const gone = changedRects(before, after);
  const here = changedRects(after, before);
  const { x, y, zoom } = viewport;
  const seen = (rect: Rect) => {
    const left = Math.max(0, rect.x * zoom + x);
    const top = Math.max(0, rect.y * zoom + y);
    const right = Math.min(width, (rect.x + rect.width) * zoom + x);
    const bottom = Math.min(height, (rect.y + rect.height) * zoom + y);
    return right - left >= Math.min(SEEN, rect.width * zoom) && bottom - top >= Math.min(SEEN, rect.height * zoom);
  };
  const target = unionRect(here.length > 0 ? here : gone);
  if (!target || [...here, ...gone].some(seen)) return null;
  if (target.width * zoom > width * 0.8 || target.height * zoom > height * 0.8) return frameViewport(target, width, height);
  return {
    x: width / 2 - (target.x + target.width / 2) * zoom,
    y: height / 2 - (target.y + target.height / 2) * zoom,
    zoom,
  };
}

/** Bounds in `board` of everything that is missing from `other` or different there. A changed link counts as its two ends. */
function changedRects(board: Board, other: Board): Rect[] {
  const nodes = new Map(other.nodes.map((node) => [node.id, JSON.stringify(node)]));
  const edges = new Map(other.edges.map((edge) => [edge.id, JSON.stringify(edge)]));
  const ids = new Set(board.nodes.filter((node) => nodes.get(node.id) !== JSON.stringify(node)).map((node) => node.id));
  for (const edge of board.edges) {
    if (edges.get(edge.id) !== JSON.stringify(edge)) ids.add(edge.sourceId).add(edge.targetId);
  }
  return board.nodes.filter((node) => ids.has(node.id)).map((node) => worldBounds(board.nodes, node));
}

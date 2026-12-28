import { commitInteraction } from '../domain/board';
import { boundsOfNodes, childrenOf, findNode, isContentNode, worldBounds } from '../domain/geometry';
import { expandGroup } from '../domain/groups';
import type { Board, BoardNode, Point, Rect } from '../domain/types';
import { readFields, type Failure, type Fields } from './fields';
import { inputLines } from '../alchemy/steps';
import { stepsFrom } from './find';
import { DIRECTIONS, GAP, layoutGrid, layoutTree, linkSides, type Box, type Dagre, type Direction, type Line } from './layout';

export const ARRANGE_FIELDS = {
  layout: {
    type: 'string',
    about: 'tree follows the links. row, column and grid place nodes in the order of ids. align lines them up with the first id. beside places them next to another node.',
    options: ['tree', 'row', 'column', 'grid', 'align', 'beside'],
  },
  ids: { type: 'ids', about: 'Nodes to arrange. Groups move with their contents. May be left out for a tree with a root, which then takes everything linked to it.', optional: true },
  direction: { type: 'string', about: 'tree: which way it grows. Default: down.', options: DIRECTIONS, optional: true },
  root: { type: 'id', about: 'tree: the node to start from. It stays in place. Default: follow the direction of the links.', optional: true },
  gap: { type: 'number', about: `Space between nodes. Default: ${GAP}.`, min: 0, max: 4000, optional: true },
  columns: { type: 'number', about: 'grid: how many columns.', min: 1, optional: true },
  edge: { type: 'string', about: 'align: which line to share. left, center and right line up x. top, middle and bottom line up y.', options: ['left', 'center', 'right', 'top', 'middle', 'bottom'], optional: true },
  of: { type: 'id', about: 'beside: the node to sit next to. It does not move.', optional: true },
  side: { type: 'string', about: 'beside: where to sit. Centered on that side.', options: ['above', 'below', 'left', 'right'], optional: true },
} as const satisfies Fields;

type Place = Point & { width?: number; height?: number };

/** `dagre` is only needed for a tree. */
export function arrangeNodes(board: Board, input: unknown, dagre: Dagre | null, now?: string): { board: Board } | Failure {
  const read = readFields(ARRANGE_FIELDS, input);
  if ('error' in read) return read;
  const { values } = read;
  const gap = values.gap ?? GAP;
  const world = (node: BoardNode) => worldBounds(board.nodes, node);
  const named = [...(values.ids ?? []), values.root, values.of].filter((id) => id !== undefined);
  const absent = named.find((id) => !findNode(board, id));
  if (absent) return { error: `${absent} is not a node on this board.` };

  const treeRoot = values.layout === 'tree' ? values.root : undefined;
  const ids = values.ids ? [...new Set([...(treeRoot ? [treeRoot] : []), ...values.ids])] : treeRoot ? [...stepsFrom(board, [treeRoot]).keys()] : null;
  if (!ids) return { error: 'ids is required.' };
  const units = movableUnits(board, ids);
  const [first] = units;
  if (!first) return { error: 'There is nothing to arrange.' };
  const boxes: Box[] = units.map((unit) => ({ id: unit.id, width: unit.width, height: unit.height }));
  const old = boundsOfNodes(board.nodes, units.map((unit) => unit.id)) ?? world(first);
  const places = new Map<string, Place>();

  switch (values.layout) {
    case 'row':
    case 'column':
    case 'grid': {
      const columns = values.layout === 'row' ? boxes.length : values.layout === 'column' ? 1 : values.columns;
      for (const [id, point] of layoutGrid(boxes, columns, gap).places) places.set(id, { x: old.x + point.x, y: old.y + point.y });
      break;
    }
    case 'align': {
      if (!values.edge) return { error: 'align needs an edge.' };
      const target = world(first);
      for (const unit of units) places.set(unit.id, alignTo(target, world(unit), values.edge));
      break;
    }
    case 'beside': {
      if (values.of === undefined || !values.side) return { error: 'beside needs of and side.' };
      const reference = findNode(board, values.of);
      if (!reference) return { error: `${values.of} is not a node on this board.` };
      const home = parentOf(first);
      if (units.some((unit) => unit.id === reference.id || unit.id === parentOf(reference))) return { error: 'Nodes cannot be placed beside themselves. Leave the of node out of ids.' };
      if (home && parentOf(reference) !== home) return { error: `Those nodes are inside group ${home} and ${reference.id} is not. Arrange the group instead, or take the nodes out with remove_from_group first.` };
      const target = besideRect(world(reference), old, values.side, gap);
      for (const unit of units) {
        const at = world(unit);
        places.set(unit.id, { x: at.x + target.x - old.x, y: at.y + target.y - old.y });
      }
      break;
    }
    case 'tree': {
      if (!dagre) return { error: 'The layout engine is not available.' };
      const chosen = new Set(ids);
      const open = new Set(units.filter((unit) => {
        const children = unit.kind === 'group' ? childrenOf(board.nodes, unit.id) : [];
        return children.length > 0 && children.every((child) => chosen.has(child.id));
      }).map((unit) => unit.id));
      const parts: Box[] = units.flatMap((unit) => open.has(unit.id)
        ? childrenOf(board.nodes, unit.id).map(({ id, width, height }) => ({ id, width, height, group: unit.id }))
        : [{ id: unit.id, width: unit.width, height: unit.height }]);
      const partIds = new Set([...parts.map((part) => part.id), ...open]);
      const partOf = (id: string) => {
        if (partIds.has(id)) return id;
        const node = findNode(board, id);
        const parent = node && parentOf(node);
        return parent && partIds.has(parent) ? parent : null;
      };
      const distance = treeRoot ? stepsFrom(board, [treeRoot]) : null;
      const lines: Line[] = [];
      const joined: { sourceId: string; targetId: string; label?: string }[] = [...board.edges, ...inputLines(board.nodes)];
      for (const edge of joined) {
        const from = partOf(edge.sourceId);
        const to = partOf(edge.targetId);
        if (!from || !to || from === to) continue;
        const inward = distance !== null && (distance.get(edge.sourceId) ?? 0) > (distance.get(edge.targetId) ?? 0);
        lines.push({ from: inward ? to : from, to: inward ? from : to, ...(edge.label ? { label: edge.label } : {}) });
      }
      const plan = layoutTree(dagre, parts, lines, values.direction ?? 'down', gap);
      const spots = new Map<string, Place>([...plan.boxes, ...plan.groups]);
      const anchor = treeRoot ? partOf(treeRoot) : null;
      const anchorNode = anchor ? findNode(board, anchor) : null;
      const anchorSpot = anchor ? spots.get(anchor) : null;
      const from = anchorNode && anchorSpot ? { x: world(anchorNode).x - anchorSpot.x, y: world(anchorNode).y - anchorSpot.y } : old;
      for (const [id, spot] of spots) places.set(id, { ...spot, x: spot.x + from.x, y: spot.y + from.y });
      break;
    }
  }
  return { board: moveTo(board, places, values.layout === 'tree' ? values.direction ?? 'down' : undefined, now) };
}

/** Contents go with their group. When the nodes come from different places, whole groups move. */
function movableUnits(board: Board, ids: readonly string[]): BoardNode[] {
  const chosen = new Set(ids);
  const nodes = ids.map((id) => findNode(board, id)).filter((node) => node !== undefined).filter((node) => !chosen.has(parentOf(node) ?? ''));
  if (new Set(nodes.map(parentOf)).size <= 1) return nodes;
  const units = new Set(nodes.map((node) => findNode(board, parentOf(node) ?? node.id) ?? node));
  return [...units];
}

function parentOf(node: BoardNode): string | null {
  return isContentNode(node) ? node.parentId ?? null : null;
}

function moveTo(board: Board, places: ReadonlyMap<string, Place>, direction: Direction | undefined, now?: string): Board {
  const groups = new Map(board.nodes.filter((node) => node.kind === 'group').map((node) => [node.id, places.get(node.id) ?? node]));
  let changed = false;
  let next: Board = {
    ...board,
    nodes: board.nodes.map((node) => {
      const place = places.get(node.id);
      if (!place) return node;
      const parent = groups.get(parentOf(node) ?? '') ?? { x: 0, y: 0 };
      const size = { width: place.width ?? node.width, height: place.height ?? node.height };
      const x = Math.round(place.x - parent.x);
      const y = Math.round(place.y - parent.y);
      if (node.x === x && node.y === y && node.width === size.width && node.height === size.height) return node;
      changed = true;
      return { ...node, x, y, ...size };
    }),
  };
  for (const id of groups.keys()) if (!places.has(id) && childrenOf(next.nodes, id).some((child) => places.has(child.id))) next = expandGroup(next, id);

  const shift = (id: string) => {
    const before = findNode(board, id);
    const after = findNode(next, id);
    if (!before || !after) return '0 0';
    const from = worldBounds(board.nodes, before);
    const to = worldBounds(next.nodes, after);
    return `${Math.round(to.x - from.x)} ${Math.round(to.y - from.y)}`;
  };
  const edges = board.edges.map((edge) => {
    const flows = direction !== undefined && places.has(edge.sourceId) && places.has(edge.targetId);
    // A link whose ends moved together still looks right, so its sides are left alone.
    if (!flows && shift(edge.sourceId) === shift(edge.targetId)) return edge;
    const source = findNode(next, edge.sourceId);
    const target = findNode(next, edge.targetId);
    if (!source || !target) return edge;
    const sides = linkSides(worldBounds(next.nodes, source), worldBounds(next.nodes, target), flows ? direction : undefined);
    if (sides.from === edge.sourceHandle && sides.to === edge.targetHandle) return edge;
    changed = true;
    return { ...edge, sourceHandle: sides.from, targetHandle: sides.to };
  });
  return changed ? commitInteraction({ ...next, edges }, now) : board;
}

function alignTo(target: Rect, rect: Rect, edge: 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom'): Point {
  switch (edge) {
    case 'left':
      return { x: target.x, y: rect.y };
    case 'center':
      return { x: target.x + (target.width - rect.width) / 2, y: rect.y };
    case 'right':
      return { x: target.x + target.width - rect.width, y: rect.y };
    case 'top':
      return { x: rect.x, y: target.y };
    case 'middle':
      return { x: rect.x, y: target.y + (target.height - rect.height) / 2 };
    case 'bottom':
      return { x: rect.x, y: target.y + target.height - rect.height };
  }
}

function besideRect(target: Rect, size: Rect, side: 'above' | 'below' | 'left' | 'right', gap: number): Point {
  const x = target.x + (target.width - size.width) / 2;
  const y = target.y + (target.height - size.height) / 2;
  if (side === 'above') return { x, y: target.y - gap - size.height };
  if (side === 'below') return { x, y: target.y + target.height + gap };
  if (side === 'left') return { x: target.x - gap - size.width, y };
  return { x: target.x + target.width + gap, y };
}

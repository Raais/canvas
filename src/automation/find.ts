import { NO_RESULTS, type StepResults } from '../alchemy/run-steps';
import { inputLines, stepReader } from '../alchemy/steps';
import { boundsOfNodes, childrenOf, isContentNode, worldBounds } from '../domain/geometry';
import { buildSearchIndex, rankContent } from '../domain/search';
import type { Board, BoardNode, Rect } from '../domain/types';
import { DEFAULT_TEXT_LIMIT, describeLink, describeNode, nodeTitle } from './describe';
import { isRecord, readFields, type Failure, type Fields } from './fields';

const DEFAULT_LIMIT = 100;
const MAX_CLUSTERS = 40;
const MAX_LOOSE = 40;
const CLUSTER_SAMPLE = 8;
/** Leaves out the scattered-letter matches that suit a search box but mislead an agent. */
const MIN_SCORE = 250;

const KINDS = ['text', 'group', 'image', 'file', 'website', 'voice', 'suitcase', 'drawing', 'mirror', 'step', 'script'] as const;

export const FIND_FIELDS = {
  text: { type: 'string', about: 'Words to look for in notes, group names, file names, website titles and addresses, and the results of live steps.', max: 500, optional: true },
  connectedTo: { type: 'ids', about: 'Return everything linked to these nodes, or feeding or using them as live steps, directly or through other nodes. Each result says how many steps away it is. Reaching a group also returns its contents.', optional: true },
  steps: { type: 'number', about: 'With connectedTo: how many links away to go. Default: no limit.', min: 1, optional: true },
  group: { type: 'id', about: 'Return this group and everything inside it.', optional: true },
  kind: { type: 'string', about: 'Return only this kind of node.', options: KINDS, optional: true },
  x: { type: 'number', about: 'Left edge of an area to look in. Give x, y, width and height together.', optional: true },
  y: { type: 'number', about: 'Top edge of the area.', optional: true },
  width: { type: 'number', about: 'Width of the area.', min: 1, optional: true },
  height: { type: 'number', about: 'Height of the area.', min: 1, optional: true },
  textLimit: { type: 'number', about: `Characters of text per note. Default: ${DEFAULT_TEXT_LIMIT}.`, min: 0, optional: true },
  limit: { type: 'number', about: `Most nodes to return. Default: ${DEFAULT_LIMIT}.`, min: 1, optional: true },
} as const satisfies Fields;

const FILTERS = ['text', 'connectedTo', 'group', 'kind', 'x', 'y', 'width', 'height'];

/** Filters combine, so every result matches all of them. Without any filter the answer is an outline. */
export function findOnBoard(board: Board, query: unknown, results: StepResults = NO_RESULTS): Record<string, unknown> | Failure {
  const input = isRecord(query) ? query : {};
  const read = readFields(FIND_FIELDS, input);
  if ('error' in read) return read;
  const { values } = read;
  if (FILTERS.every((key) => input[key] === undefined || input[key] === null)) return overview(board);

  let nodes: BoardNode[] = [...board.nodes];
  let steps: Map<string, number> | null = null;

  const corners = [values.x, values.y, values.width, values.height];
  if (corners.some((value) => value !== undefined)) {
    const [x, y, width, height] = corners;
    if (x === undefined || y === undefined || width === undefined || height === undefined) return { error: 'An area needs x, y, width and height.' };
    nodes = nodes.filter((node) => overlaps(worldBounds(board.nodes, node), { x, y, width, height }));
  }
  if (values.group !== undefined) {
    const { group } = values;
    if (!board.nodes.some((node) => node.id === group && node.kind === 'group')) return { error: `${group} is not a group on this board.` };
    nodes = nodes.filter((node) => node.id === group || (isContentNode(node) && node.parentId === group));
  }
  if (values.kind) nodes = nodes.filter((node) => node.kind === values.kind);
  if (values.connectedTo) {
    const absent = values.connectedTo.find((id) => !board.nodes.some((node) => node.id === id));
    if (absent) return { error: `${absent} is not a node on this board.` };
    const reached = stepsFrom(board, values.connectedTo, values.steps);
    nodes = nodes.filter((node) => reached.has(node.id));
    steps = reached;
  }

  const place = new Map(board.nodes.map((node) => [node.id, worldBounds(board.nodes, node)]));
  const at = (node: BoardNode) => place.get(node.id) ?? node;
  nodes.sort((a, b) => (steps?.get(a.id) ?? 0) - (steps?.get(b.id) ?? 0) || at(a).y - at(b).y || at(a).x - at(b).x);

  if (values.text !== undefined) {
    if (!values.text.trim()) return { error: 'text is empty.' };
    const scores = new Map(rankContent(buildSearchIndex(board.nodes, stepReader(results)), values.text).filter((hit) => hit.score >= MIN_SCORE).map((hit) => [hit.id, hit.score]));
    const score = (node: BoardNode) => scores.get(node.kind === 'mirror' ? node.sourceId : node.id) ?? 0;
    nodes = nodes.filter((node) => score(node) > 0);
    if (!steps) nodes.sort((a, b) => score(b) - score(a));
  }

  const shown = nodes.slice(0, Math.floor(values.limit ?? DEFAULT_LIMIT));
  const ids = new Set(shown.map((node) => node.id));
  return {
    found: nodes.length,
    ...(shown.length < nodes.length ? { note: `Only the first ${shown.length} are listed. Narrow the search or raise limit.` } : {}),
    nodes: shown.map((node) => ({ ...describeNode(board, node, values.textLimit ?? DEFAULT_TEXT_LIMIT, results), ...(steps ? { steps: steps.get(node.id) } : {}) })),
    links: board.edges.filter((edge) => ids.has(edge.sourceId) && ids.has(edge.targetId)).map(describeLink),
  };
}

/** Walks links in both directions. A group brings its contents, but a member does not bring its group. */
export function stepsFrom(board: Pick<Board, 'nodes' | 'edges'>, start: readonly string[], limit = Infinity): Map<string, number> {
  const neighbours = new Map<string, string[]>();
  for (const { sourceId, targetId } of [...board.edges, ...inputLines(board.nodes)]) {
    neighbours.set(sourceId, [...(neighbours.get(sourceId) ?? []), targetId]);
    neighbours.set(targetId, [...(neighbours.get(targetId) ?? []), sourceId]);
  }
  const contents = new Map<string, string[]>();
  for (const node of board.nodes) {
    if (isContentNode(node) && node.parentId) contents.set(node.parentId, [...(contents.get(node.parentId) ?? []), node.id]);
  }
  const steps = new Map<string, number>();
  let level = new Set(start);
  for (let distance = 0; level.size > 0 && distance <= limit; distance += 1) {
    for (const id of [...level]) for (const child of contents.get(id) ?? []) level.add(child);
    const next = new Set<string>();
    for (const id of level) if (!steps.has(id)) steps.set(id, distance);
    for (const id of level) for (const other of neighbours.get(id) ?? []) if (!steps.has(other)) next.add(other);
    level = next;
  }
  return steps;
}

function overview(board: Board): Record<string, unknown> {
  const counts: Record<string, number> = {};
  for (const node of board.nodes) counts[node.kind] = (counts[node.kind] ?? 0) + 1;
  const linkCount = new Map<string, number>();
  for (const edge of board.edges) for (const id of [edge.sourceId, edge.targetId]) linkCount.set(id, (linkCount.get(id) ?? 0) + 1);

  const clusters: { nodes: BoardNode[]; ids: Set<string> }[] = [];
  const loose: BoardNode[] = [];
  for (const nodes of connectedSets(board)) {
    const only = nodes[0];
    if (nodes.length === 1 && only && only.kind !== 'group') loose.push(only);
    else clusters.push({ nodes, ids: new Set(nodes.map((node) => node.id)) });
  }
  clusters.sort((a, b) => b.nodes.length - a.nodes.length);
  const brief = (node: BoardNode) => ({ id: node.id, kind: node.kind, title: nodeTitle(board, node) });
  const listed = loose.filter((node) => node.kind !== 'drawing');

  return {
    title: board.title,
    counts,
    links: board.edges.length,
    clusters: clusters.slice(0, MAX_CLUSTERS).map(({ nodes, ids }) => {
      const groups = nodes.filter((node) => node.kind === 'group');
      const byLinks = nodes.filter((node) => node.kind !== 'group').sort((a, b) => (linkCount.get(b.id) ?? 0) - (linkCount.get(a.id) ?? 0));
      const named = groups[0] ?? byLinks[0];
      return {
        name: named ? nodeTitle(board, named) : 'Untitled',
        size: nodes.length,
        links: board.edges.filter((edge) => ids.has(edge.sourceId)).length,
        ...boundsOfNodes(board.nodes, [...ids]),
        ...(groups.length > 0 ? { groups: groups.map((group) => ({ id: group.id, label: nodeTitle(board, group), size: childrenOf(board.nodes, group.id).length })) } : {}),
        mostLinked: byLinks.slice(0, CLUSTER_SAMPLE).map(brief),
      };
    }),
    ...(clusters.length > MAX_CLUSTERS ? { moreClusters: clusters.length - MAX_CLUSTERS } : {}),
    loose: listed.slice(0, MAX_LOOSE).map(brief),
    ...(listed.length > MAX_LOOSE ? { moreLoose: listed.length - MAX_LOOSE } : {}),
    note: 'A cluster is a set of nodes joined by links, step inputs or groups. Call find with connectedTo, group or text to read one.',
  };
}

/** Here a group and its contents count as joined, in both directions. */
function connectedSets(board: Board): BoardNode[][] {
  const parent = new Map(board.nodes.map((node) => [node.id, node.id]));
  const rootOf = (id: string): string => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root) ?? root;
    let step = id;
    while (step !== root) {
      const next = parent.get(step) ?? root;
      parent.set(step, root);
      step = next;
    }
    return root;
  };
  const join = (a: string, b: string) => {
    if (parent.has(a) && parent.has(b)) parent.set(rootOf(a), rootOf(b));
  };
  for (const node of board.nodes) if (isContentNode(node) && node.parentId) join(node.id, node.parentId);
  for (const edge of [...board.edges, ...inputLines(board.nodes)]) join(edge.sourceId, edge.targetId);
  const sets = new Map<string, BoardNode[]>();
  for (const node of board.nodes) {
    const root = rootOf(node.id);
    const set = sets.get(root);
    if (set) set.push(node);
    else sets.set(root, [node]);
  }
  return [...sets.values()];
}

function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

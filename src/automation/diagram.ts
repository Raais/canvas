import { boundsOfNodes, findNode, isContentNode, worldBounds } from '../domain/geometry';
import { TEXT_MIN_WIDTH, type Board, type Point, type Rect } from '../domain/types';
import { applyCommands } from './commands';
import { BACKGROUND_TONES, CODE_LANGUAGES, EDGE_STYLES, MAX_TEXT, PRESENTATIONS, readFields, TEXT_TONES, type Args, type Failure, type Fields } from './fields';
import { DIRECTIONS, emptySpot, layoutTree, linkSides, sizeNote, type Dagre, type MeasureNote } from './layout';

const MAX_NOTES = 200;
const MAX_LINKS = 250;
const MAX_GROUPS = 50;

export const DIAGRAM_NOTE_FIELDS = {
  ref: { type: 'ref', about: 'Short name for this note, used by links.', optional: true },
  text: { type: 'string', about: 'Note content.', max: MAX_TEXT },
  group: { type: 'string', about: 'Name of a group to put this note in. Notes with the same group name share one new group.', max: 200, optional: true },
  presentation: { type: 'string', about: 'How the text is shown. Default: text.', options: PRESENTATIONS, optional: true },
  codeLanguage: { type: 'string', about: 'Highlighting for code notes.', options: CODE_LANGUAGES, optional: true },
  background: { type: 'string', about: 'Background tone.', options: BACKGROUND_TONES, optional: true },
  textTone: { type: 'string', about: 'Text tone.', options: TEXT_TONES, optional: true },
  width: { type: 'number', about: 'Leave out to size the note to its text.', min: TEXT_MIN_WIDTH, max: 4000, optional: true },
} as const satisfies Fields;

export const DIAGRAM_LINK_FIELDS = {
  from: { type: 'string', about: 'A note ref, a group name, or the id of a node already on the board.', max: 200 },
  to: { type: 'string', about: 'A note ref, a group name, or the id of a node already on the board.', max: 200 },
  label: { type: 'string', about: 'Text on the link.', max: 80, optional: true },
  style: { type: 'string', about: 'Default: solid.', options: EDGE_STYLES, optional: true },
} as const satisfies Fields;

export const DIAGRAM_FIELDS = {
  direction: { type: 'string', about: 'Which way links flow. Default: down.', options: DIRECTIONS, optional: true },
  near: { type: 'id', about: 'Existing node to place the diagram close to.', optional: true },
  x: { type: 'number', about: 'Exact left edge. Leave x and y out to use empty space.', optional: true },
  y: { type: 'number', about: 'Exact top edge.', optional: true },
} as const satisfies Fields;

export type DiagramResult = { board: Board; refs: Record<string, string>; ids: string[]; bounds: Rect } | Failure;

export function buildDiagram(board: Board, spec: Record<string, unknown>, tools: { dagre: Dagre; measure: MeasureNote; center: Point; now?: string }): DiagramResult {
  const { notes: rawNotes, links: rawLinks = [], ...rest } = spec;
  const options = readFields(DIAGRAM_FIELDS, rest);
  if ('error' in options) return options;
  const { direction = 'down', near, x, y } = options.values;
  if ((x === undefined) !== (y === undefined)) return { error: 'Give both x and y, or neither.' };
  if (!Array.isArray(rawNotes) || rawNotes.length === 0) return { error: 'notes must be a list with at least one note.' };
  if (!Array.isArray(rawLinks)) return { error: 'links must be a list.' };
  if (rawNotes.length > MAX_NOTES || rawLinks.length > MAX_LINKS) return { error: `A diagram can have at most ${MAX_NOTES} notes and ${MAX_LINKS} links.` };

  const notes: Args<typeof DIAGRAM_NOTE_FIELDS>[] = [];
  for (const [index, entry] of rawNotes.entries()) {
    const read = readFields(DIAGRAM_NOTE_FIELDS, entry);
    if ('error' in read) return { error: `notes[${index}]: ${read.error}` };
    notes.push(read.values);
  }

  // Every item gets a private key, so a ref can never collide with an id or a group name.
  const keys = new Map<string, string>();
  const groups = new Map<string, string>();
  for (const [index, note] of notes.entries()) {
    if (note.ref === undefined) continue;
    if (keys.has(note.ref) || findNode(board, note.ref)) return { error: `notes[${index}]: ref "${note.ref}" is already in use.` };
    keys.set(note.ref, `note ${index}`);
  }
  for (const [index, note] of notes.entries()) {
    const name = note.group?.trim();
    if (!name || groups.has(name)) continue;
    if (findNode(board, name)) return { error: `notes[${index}]: group is the name of a new group, not an id. To fill an existing group, create the notes first, then use apply with add_to_group.` };
    if (keys.has(name)) return { error: `"${name}" is both a note ref and a group name. Rename one of them.` };
    groups.set(name, `group ${groups.size}`);
  }
  if (groups.size > MAX_GROUPS) return { error: `A diagram can have at most ${MAX_GROUPS} groups.` };
  for (const [name, key] of groups) keys.set(name, key);
  const groupKey = (note: { group?: string }) => groups.get(note.group?.trim() ?? '');

  const links: { from: string; to: string; label?: string; style?: (typeof EDGE_STYLES)[number] }[] = [];
  const pairs = new Set<string>();
  for (const [index, entry] of rawLinks.entries()) {
    const read = readFields(DIAGRAM_LINK_FIELDS, entry);
    if ('error' in read) return { error: `links[${index}]: ${read.error}` };
    const ends: string[] = [];
    for (const end of [read.values.from, read.values.to]) {
      const key = keys.get(end) ?? keys.get(end.trim()) ?? findNode(board, end)?.id;
      if (!key) return { error: `links[${index}]: "${end}" is not a note ref, a group name, or a node on the board. Known names: ${[...keys.keys()].slice(0, 40).join(', ') || 'none'}.` };
      ends.push(key);
    }
    const [from = '', to = ''] = ends;
    if (from === to) return { error: `links[${index}]: a node cannot link to itself.` };
    const pair = [from, to].sort().join('\n');
    if (pairs.has(pair)) return { error: `links[${index}]: "${read.values.from}" and "${read.values.to}" are already linked. Each pair can have one link, so combine the labels.` };
    pairs.add(pair);
    links.push({ ...read.values, from, to });
  }

  const boxes = notes.map((note, index) => {
    const group = groupKey(note);
    const size = sizeNote(tools.measure, { text: note.text, presentation: note.presentation ?? 'text' }, note.width);
    return { id: `note ${index}`, ...size, ...(group ? { group } : {}) };
  });
  const own = new Set([...keys.values(), ...boxes.map((box) => box.id)]);
  const plan = layoutTree(tools.dagre, boxes, links.filter((link) => own.has(link.from) && own.has(link.to)), direction);

  const rects = new Map<string, Rect>(plan.groups);
  for (const box of boxes) rects.set(box.id, { ...(plan.boxes.get(box.id) ?? { x: 0, y: 0 }), width: box.width, height: box.height });
  const size = {
    width: Math.max(...[...rects.values()].map((rect) => rect.x + rect.width)),
    height: Math.max(...[...rects.values()].map((rect) => rect.y + rect.height)),
  };

  const joined = links.flatMap((link) => [link.from, link.to]).find((id) => !own.has(id));
  const neighbour = findNode(board, near ?? joined ?? '');
  if (near !== undefined && !neighbour) return { error: `${near} is not a node on this board.` };
  const beside = neighbour && worldBounds(board.nodes, neighbour);
  const center = beside ? { x: beside.x + beside.width / 2, y: beside.y + beside.height / 2 } : tools.center;
  const taken = board.nodes.filter((node) => !isContentNode(node) || !node.parentId).map((node) => worldBounds(board.nodes, node));
  const origin = x !== undefined && y !== undefined ? { x, y } : emptySpot(taken, size, center);
  for (const [id, rect] of rects) rects.set(id, { ...rect, x: rect.x + origin.x, y: rect.y + origin.y });

  const rectOf = (id: string): Rect | null => {
    const node = findNode(board, id);
    return rects.get(id) ?? (node ? worldBounds(board.nodes, node) : null);
  };
  const commands: Record<string, unknown>[] = notes.map((note, index) => {
    const { group: _group, ref: _ref, ...content } = note;
    return { command: 'create_note', ...content, ...rects.get(`note ${index}`), ref: `note ${index}` };
  });
  for (const [label, key] of groups) {
    commands.push({ command: 'group', ref: key, label, ids: boxes.filter((box) => box.group === key).map((box) => box.id) });
  }
  for (const link of links) {
    const from = rectOf(link.from);
    const to = rectOf(link.to);
    if (!from || !to) continue;
    const sides = linkSides(from, to, own.has(link.from) && own.has(link.to) ? direction : undefined);
    commands.push({ command: 'link', ...link, fromSide: sides.from, toSide: sides.to });
  }
  const result = applyCommands(board, commands, tools.now);
  if (!result.ok) return { error: result.error };
  const ids = Object.values(result.refs);
  const bounds = boundsOfNodes(result.board.nodes, ids);
  if (!bounds) return { error: 'The diagram could not be placed.' };
  return {
    board: result.board,
    refs: Object.fromEntries([...keys].map(([name, key]) => [name, result.refs[key] ?? ''])),
    ids,
    bounds,
  };
}

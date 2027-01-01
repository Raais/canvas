import { NOTE_FUNCTIONS, findFunction, runFunction } from '../alchemy/functions';
import { addResultNote, findIngredient, replaceNoteText, type Ingredient } from '../alchemy/note';
import type { StepResults } from '../alchemy/run-steps';
import { STEP_OPTION_LIMIT } from '../domain/types';
import { parseBoard } from '../domain/board';
import { frameViewport } from '../domain/camera';
import { boundsOfNodes, findNode, worldBounds } from '../domain/geometry';
import { textEditTarget } from '../domain/mirrors';
import { MAX_ZOOM, MIN_ZOOM, type Board, type ImageNode, type Rect, type Viewport } from '../domain/types';
import { arrangeNodes, ARRANGE_FIELDS } from './arrange';
import { changesBetween, sameSettings, settingsOf, warningsFor, type BoardSettings } from './checks';
import { applyCommands, commandGuide } from './commands';
import { DEFAULT_TEXT_LIMIT, describeLink, describeNode } from './describe';
import { buildDiagram, DIAGRAM_FIELDS, DIAGRAM_LINK_FIELDS, DIAGRAM_NOTE_FIELDS } from './diagram';
import { describeFields, isRecord, readFields, type Fields } from './fields';
import { FIND_FIELDS, findOnBoard } from './find';
import { loadLayout, type Dagre, type MeasureNote } from './layout';
import type { Picture } from './picture';

/** What the live board lends to automation. BoardView keeps undo, saving and the write lock. */
export type CanvasHost = {
  board(): Board;
  selection(): readonly string[];
  editingId(): string | null;
  viewport(): Viewport;
  pane(): { width: number; height: number };
  /** Why edits have to wait, or null when they can go ahead. */
  busy(): string | null;
  /** `before` is the undo step. It is null when only board settings changed. */
  commit(next: Board, before: Board | null): void;
  moveCamera(viewport: Viewport): void;
  select(ids: string[]): void;
  undo(): void;
  redo(): void;
  noteHeight: MeasureNote;
  /** What the live steps show right now. */
  results?(): StepResults;
  /** Waits until they match the board. Null when they already do. */
  settle?(): Promise<void> | null;
  /** A copy of an image stored on the board. Null when its bytes are missing. */
  picture(node: ImageNode, limit: number): Promise<Picture | null>;
};

export const VIEW_IMAGE_FIELDS = {
  id: { type: 'id', about: 'Image node.' },
  maxSize: { type: 'number', about: 'Longest side of the copy in pixels. Default: 1280. Use more only for small print.', min: 64, max: 2048, optional: true },
} as const satisfies Fields;

export const TRANSFORM_FIELDS = {
  id: { type: 'id', about: 'Note, mirror or live step to read.' },
  function: { type: 'string', about: 'What to do with the text.', options: NOTE_FUNCTIONS.map((fn) => fn.id) },
  option: { type: 'string', about: 'Needed by json-field: the field to take, such as user.items[0].email.', max: STEP_OPTION_LIMIT, optional: true },
  output: { type: 'string', about: 'reply only returns the result. note puts it in a new note beside the original. replace changes the note itself, also when id is one of its mirrors. Default: reply.', options: ['reply', 'note', 'replace'], optional: true },
  link: { type: 'boolean', about: 'With output note: also link the two.', optional: true },
  textLimit: { type: 'number', about: `Most characters of the result to return. Default: ${DEFAULT_TEXT_LIMIT}.`, min: 0, optional: true },
} as const satisfies Fields;

export type Reply = { ok: true; [key: string]: unknown } | { ok: false; error: string; [key: string]: unknown };

type Content = Pick<Board, 'id' | 'nodes' | 'edges'> & { settings: BoardSettings };

export type CanvasApi = {
  /** Lists every method, command and field. */
  help(): string;
  getBoard(options?: unknown): Reply;
  /** Searches by text, links, group, kind or area. With no filter it returns an outline. */
  find(query?: unknown): Reply;
  /** Returns the picture as base64 in `image.data`. */
  viewImage(request: unknown): Promise<Reply>;
  /** Runs one function on the text of a note, once. */
  transform(request: unknown, options?: unknown): Promise<Reply>;
  /** Waits until live steps show results for the board as it is now. Null when they already do. */
  settle(): Promise<void> | null;
  apply(batch: unknown, options?: unknown): Reply;
  createDiagram(diagram: unknown, options?: unknown): Promise<Reply>;
  arrange(arrangement: unknown, options?: unknown): Promise<Reply>;
  setCamera(target: unknown): Reply;
  select(ids: unknown): Reply;
  undo(options?: unknown): Reply;
  redo(options?: unknown): Reply;
};

/** How many earlier versions can still be compared after an edit is refused as outdated. */
const REMEMBERED_VERSIONS = 30;

export function createCanvasApi(host: CanvasHost, session: string = crypto.randomUUID().slice(0, 8)): CanvasApi {
  let count = 0;
  let seen: Content | null = null;
  const past = new Map<string, Content>();

  /** Changes with the content and board settings, so panning around does not make an agent's view stale. */
  function version(): string {
    const board = host.board();
    const settings = settingsOf(board);
    if (!seen || seen.id !== board.id || seen.nodes !== board.nodes || seen.edges !== board.edges || !sameSettings(seen.settings, settings)) {
      seen = { id: board.id, nodes: board.nodes, edges: board.edges, settings };
      count += 1;
      past.set(`${session}-${count}`, seen);
      past.delete(`${session}-${count - REMEMBERED_VERSIONS}`);
    }
    return `${session}-${count}`;
  }

  function outdated(expected: unknown): Reply {
    const current = version();
    const board = host.board();
    const known = typeof expected === 'string' ? past.get(expected) : undefined;
    const changes = known && known.id === board.id ? changesBetween(known, board) : null;
    if (!changes) return { ok: false, error: 'The board changed since you read it. Read it again, then retry. Nothing was done.' };
    return {
      ok: false,
      error: 'The board changed since you read it, so nothing was done. The differences are in changes. If your edit still makes sense, send it again with this version.',
      version: current,
      changes,
    };
  }

  /** Runs right before an edit, after any waiting, so it sees the board and the connection as they are now. */
  function blocked(options: unknown): Reply | null {
    if (isRecord(options) && options.signal instanceof AbortSignal && options.signal.aborted) return DISCONNECTED;
    const expected = isRecord(options) ? options.version : undefined;
    if (expected !== undefined && expected !== version()) return outdated(expected);
    const reason = host.busy();
    return reason ? { ok: false, error: reason } : null;
  }

  /** Publishes one finished edit as one undo step and reports what it left behind. */
  function finish(before: Board, after: Board, extra: Record<string, unknown>): Reply {
    const editing = host.editingId();
    if (editing && touchesOpenNote(before, after, editing)) {
      return { ok: false, error: 'Someone is typing in one of those notes. Nothing was changed.' };
    }
    const content = after.nodes !== before.nodes || after.edges !== before.edges;
    if (after !== before) {
      host.commit(after, content ? before : null);
      if (host.board() !== after) return { ok: false, error: 'The board did not accept the change.' };
    }
    let warnings: string[] = [];
    try {
      if (content) warnings = warningsFor(before, after, host.noteHeight);
    } catch {
      // The edit is already on the board, so a failed check must not report it as failed.
    }
    return { ok: true, version: version(), ...extra, ...(warnings.length > 0 ? { warnings } : {}) };
  }

  function ingredient(id: string): Ingredient | { error: string } {
    const node = findNode(host.board(), id);
    if (node?.kind !== 'text' && node?.kind !== 'mirror' && node?.kind !== 'step') return { error: `${id} is not a note, mirror or live step on this board.` };
    if (textEditTarget(host.board(), id)?.protection) return { error: `Note ${id} is password protected.` };
    const found = findIngredient(host.board(), [id], () => undefined, host.results?.());
    return 'reason' in found ? { error: found.reason } : found;
  }

  /** The engine loads before anything is read, so the edit itself still runs in one go. */
  async function withLayout(run: (dagre: Dagre) => Reply): Promise<Reply> {
    let dagre: Dagre;
    try {
      dagre = await loadLayout();
    } catch {
      return { ok: false, error: 'canvas could not load its layout engine. Reload the canvas tab and try again.' };
    }
    return run(dagre);
  }

  function step(direction: 'undo' | 'redo', options: unknown): Reply {
    const stop = blocked(options);
    if (stop) return stop;
    if (host.editingId()) return { ok: false, error: 'Someone is typing in a note. Try again when they finish.' };
    const before = host.board();
    host[direction]();
    if (host.board() === before) return { ok: false, error: `There is nothing to ${direction}.` };
    return { ok: true, version: version() };
  }

  return {
    help: guide,

    getBoard(options) {
      const board = host.board();
      const input = isRecord(options) ? options : {};
      const limit = typeof input.textLimit === 'number' && input.textLimit >= 0 ? input.textLimit : DEFAULT_TEXT_LIMIT;
      const wanted = isIds(input.ids) ? new Set(input.ids) : null;
      const nodes = wanted ? board.nodes.filter((node) => wanted.has(node.id)) : board.nodes;
      const edges = wanted ? board.edges.filter((edge) => wanted.has(edge.id) || wanted.has(edge.sourceId) || wanted.has(edge.targetId)) : board.edges;
      return {
        ok: true,
        version: version(),
        title: board.title,
        appearance: board.appearance,
        background: board.backgroundPattern,
        camera: describeCamera(host.viewport(), host.pane()),
        selection: [...host.selection()],
        editing: host.editingId(),
        nodes: nodes.map((node) => describeNode(board, node, limit, host.results?.(), Boolean(wanted))),
        links: edges.map(describeLink),
      };
    },

    find(query) {
      const found = findOnBoard(host.board(), query, host.results?.());
      if (typeof found.error === 'string') return { ok: false, error: found.error };
      return { ok: true, version: version(), camera: describeCamera(host.viewport(), host.pane()), selection: [...host.selection()], ...found };
    },

    async viewImage(request) {
      const read = readFields(VIEW_IMAGE_FIELDS, request);
      if ('error' in read) return { ok: false, error: read.error };
      const { id, maxSize = 1280 } = read.values;
      const node = findNode(host.board(), id);
      if (node?.kind !== 'image') return { ok: false, error: `${id} is not an image on this board. Call find with kind "image" to list them.` };
      if (node.source.type === 'external') {
        return { ok: false, error: 'This image is a link to another website, so canvas has no copy of it. Its address is in url.', url: node.source.url };
      }
      try {
        const image = await host.picture(node, maxSize);
        if (!image) return { ok: false, error: 'The file for this image is missing from the board.' };
        return { ok: true, id, originalWidth: node.intrinsicWidth, originalHeight: node.intrinsicHeight, image };
      } catch {
        return { ok: false, error: 'canvas could not read this image.' };
      }
    },

    async transform(request, options) {
      const read = readFields(TRANSFORM_FIELDS, request);
      if ('error' in read) return { ok: false, error: read.error };
      const { id, function: functionId, option = '', output = 'reply', link = false, textLimit = DEFAULT_TEXT_LIMIT } = read.values;
      const fn = findFunction(functionId);
      if (!fn) return { ok: false, error: 'That function does not exist.' };
      if (output !== 'reply') {
        const stop = blocked(options);
        if (stop) return stop;
      }
      await host.settle?.();
      const source = ingredient(id);
      if ('error' in source) return { ok: false, error: source.error };
      const outcome = await runFunction(fn, source.text, option);
      if (!outcome.ok) return outcome;
      const { text } = outcome;
      const result = { text: text.slice(0, textLimit), ...(text.length > textLimit ? { textLength: text.length } : {}) };
      if (output === 'reply') return { ok: true, version: version(), ...result };
      // The function took a moment, so everything is checked again right before the edit.
      const stop = blocked(options);
      if (stop) return stop;
      const from = ingredient(id);
      if ('error' in from) return { ok: false, error: from.error };
      if (from.text !== source.text) return { ok: false, error: 'The text changed in the meantime. Nothing was done.' };
      const before = host.board();
      if (output === 'note') {
        const added = addResultNote(before, from, text, fn.format, link, host.noteHeight);
        return finish(before, added.board, { id: added.id, ...result });
      }
      if (!from.note) return { ok: false, error: 'A live step has no text of its own to replace. Use output note, or freeze_step.' };
      return finish(before, replaceNoteText(before, from.note.id, text, fn.format), { id: from.note.id, ...result });
    },

    settle: () => host.settle?.() ?? null,

    apply(batch, options) {
      const stop = blocked(options);
      if (stop) return stop;
      const before = host.board();
      const result = applyCommands(before, batch, undefined, host.results?.());
      if (!result.ok) return result;
      return finish(before, result.board, { refs: result.refs, created: result.created });
    },

    createDiagram: (diagram, options) => withLayout((dagre) => {
      const stop = blocked(options);
      if (stop) return stop;
      if (!isRecord(diagram)) return { ok: false, error: 'Send an object with notes and links.' };
      const before = host.board();
      const { x, y } = describeCamera(host.viewport(), host.pane());
      const result = buildDiagram(before, diagram, { dagre, measure: host.noteHeight, center: { x, y } });
      if ('error' in result) return { ok: false, error: `${result.error} Nothing was changed.` };
      return finish(before, result.board, { refs: result.refs, ids: result.ids, bounds: result.bounds });
    }),

    async arrange(arrangement, options) {
      const run = (dagre: Dagre | null): Reply => {
        const stop = blocked(options);
        if (stop) return stop;
        const before = host.board();
        const result = arrangeNodes(before, arrangement, dagre);
        if ('error' in result) return { ok: false, error: `${result.error} Nothing was changed.` };
        if (!parseBoard(result.board)) return { ok: false, error: 'That would leave the board invalid. Nothing was changed.' };
        const moved = result.board.nodes.filter((node, index) => node !== before.nodes[index]);
        return finish(before, result.board, { moved: moved.map((node) => ({ id: node.id, ...worldBounds(result.board.nodes, node) })) });
      };
      return isRecord(arrangement) && arrangement.layout === 'tree' ? withLayout(run) : run(null);
    },

    setCamera(target) {
      const next = cameraFor(host.board(), target, host.viewport(), host.pane());
      if ('error' in next) return { ok: false, error: next.error };
      host.moveCamera(next);
      return { ok: true, camera: describeCamera(next, host.pane()) };
    },

    select(ids) {
      if (!Array.isArray(ids) || !ids.every((id) => typeof id === 'string')) return { ok: false, error: 'Send a list of ids.' };
      const absent = ids.find((id) => !findNode(host.board(), id));
      if (absent) return { ok: false, error: `${absent} is not a node on this board.` };
      if (host.editingId()) return { ok: false, error: 'Someone is typing in a note. Try again when they finish.' };
      host.select([...new Set(ids)]);
      return { ok: true };
    },

    undo: (options) => step('undo', options),
    redo: (options) => step('redo', options),
  };
}

function guide(): string {
  return [
    'canvas.find({ ... }): search the board. Without fields it returns an outline.',
    ...describeFields(FIND_FIELDS),
    'await canvas.createDiagram({ notes: [...], links: [...], ... }): add linked notes and place them automatically.',
    ...describeFields(DIAGRAM_FIELDS),
    ' Each note:',
    ...describeFields(DIAGRAM_NOTE_FIELDS),
    ' Each link:',
    ...describeFields(DIAGRAM_LINK_FIELDS),
    'await canvas.arrange({ ... }): move existing nodes into a layout.',
    ...describeFields(ARRANGE_FIELDS),
    'await canvas.viewImage({ ... }): get a copy of an image as base64.',
    ...describeFields(VIEW_IMAGE_FIELDS),
    'await canvas.transform({ ... }): run one function on the text of a note.',
    ...describeFields(TRANSFORM_FIELDS),
    'await canvas.settle(): wait until live steps are up to date. Until then find and getBoard mark them as pending.',
    'canvas.getBoard({ ids, textLimit }), canvas.setCamera({ x, y, zoom } or { ids } or { fit: "all" }), canvas.select([ids]), canvas.undo(), canvas.redo()',
    'canvas.apply([{ command: "...", ... }]): run these commands as one undo step.',
    '',
    commandGuide(),
  ].join('\n');
}

const DISCONNECTED: Reply = { ok: false, error: 'AI access was turned off or the connection dropped. Nothing was changed.' };
const NEEDS_VERSION: Reply = { ok: false, error: 'version is required. Call find or get_board first.' };

/**
 * Entry point for messages from outside the page. Only these methods can be reached.
 * An edit that is still waiting when `signal` aborts is dropped.
 */
export async function callCanvas(api: CanvasApi, method: unknown, params: unknown, signal?: AbortSignal): Promise<Reply> {
  const input = isRecord(params) ? params : {};
  const { version, ...rest } = input;
  if (method === 'get_board' || method === 'find' || method === 'apply') {
    // The version in the reply has to belong to the same moment as the results.
    const updating = api.settle();
    if (updating) await updating;
  }
  switch (method) {
    case 'get_board':
      return api.getBoard(input);
    case 'find':
      return api.find(input);
    case 'view_image':
      return api.viewImage(input);
    case 'transform':
      return typeof version === 'string' || input.output === undefined || input.output === 'reply' ? api.transform(rest, { version, signal }) : NEEDS_VERSION;
    case 'apply':
      return typeof version === 'string' ? api.apply(input.commands, { version, signal }) : NEEDS_VERSION;
    case 'create_diagram':
      return typeof version === 'string' ? api.createDiagram(rest, { version, signal }) : NEEDS_VERSION;
    case 'arrange':
      return typeof version === 'string' ? api.arrange(rest, { version, signal }) : NEEDS_VERSION;
    case 'set_camera':
      return api.setCamera(input);
    case 'select':
      return api.select(input.ids);
    case 'undo':
    case 'redo':
      return typeof version === 'string' ? api[method]({ version, signal }) : NEEDS_VERSION;
    default:
      return { ok: false, error: 'That method does not exist.' };
  }
}

export function cameraFor(board: Board, target: unknown, viewport: Viewport, pane: { width: number; height: number }): Viewport | { error: string } {
  if (!isRecord(target)) return { error: 'Give a camera target.' };
  if (target.fit === 'all' || target.ids !== undefined) {
    const ids = target.ids === undefined ? board.nodes.map((node) => node.id) : target.ids;
    if (!isIds(ids)) return { error: 'ids must be a list of node ids.' };
    const absent = ids.find((id) => !findNode(board, id));
    if (absent) return { error: `${absent} is not a node on this board.` };
    const bounds = boundsOfNodes(board.nodes, ids);
    return bounds ? frameViewport(bounds, pane.width, pane.height, 0.1) : { error: 'There is nothing to frame.' };
  }
  const current = describeCamera(viewport, pane);
  const x = target.x ?? current.x;
  const y = target.y ?? current.y;
  const zoom = target.zoom ?? current.zoom;
  if (!isFinite(x) || !isFinite(y) || !isFinite(zoom)) return { error: 'x, y and zoom must be numbers.' };
  if (target.x === undefined && target.y === undefined && target.zoom === undefined) return { error: 'Give x and y, a zoom, ids, or fit: "all".' };
  const clamped = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom));
  return { x: pane.width / 2 - x * clamped, y: pane.height / 2 - y * clamped, zoom: clamped };
}

function describeCamera(viewport: Viewport, pane: { width: number; height: number }): { x: number; y: number; zoom: number; visible: Rect } {
  const zoom = viewport.zoom || 1;
  const visible = { x: -viewport.x / zoom, y: -viewport.y / zoom, width: pane.width / zoom, height: pane.height / zoom };
  return { x: visible.x + visible.width / 2, y: visible.y + visible.height / 2, zoom, visible };
}

function touchesOpenNote(before: Board, after: Board, editingId: string): boolean {
  if (!findNode(after, editingId)) return true;
  const old = textEditTarget(before, editingId);
  if (!old) return false;
  const next = textEditTarget(after, editingId);
  return !next || next.id !== old.id || next.text !== old.text || next.presentation !== old.presentation;
}

function isFinite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1_000_000;
}

function isIds(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((id) => typeof id === 'string');
}

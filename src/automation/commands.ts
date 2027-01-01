import { NOTE_FUNCTIONS } from '../alchemy/functions';
import { changedSteps, NO_RESULTS, type StepResults } from '../alchemy/run-steps';
import { addStep, connectStep, disconnectStep, freezeStep, inputProblem, setStepFunction } from '../alchemy/steps';
import {
  addDrawing,
  addNodes,
  commitInteraction,
  createTextNode,
  createWebsiteNode,
  deleteNodes,
  parseBoard,
  placeNode,
  renameBoard,
  setAppearance,
  setBackgroundPattern,
  setCodeLanguage,
  setCornerStyle,
  setGroupBackgroundTone,
  setImageMode,
  setImageRotation,
  setNoteTone,
  setPhysicsEnabled,
  setPresentation,
  toggleImageFlip,
  updateText,
  updateWebsite,
} from '../domain/board';
import { drawingFromWorld, DRAWING_COLORS, excessDrawings, countDrawings, selectedDrawingCount } from '../domain/drawing';
import { childrenOf, facingHandles, findNode, isContentNode, worldTopLeft } from '../domain/geometry';
import { connectNodes, deleteEdges, hasUndirectedLink } from '../domain/graph';
import { detachNodes, duplicateSelection, expandGroup, groupSelection, moveToGroup, renameGroup, ungroup } from '../domain/groups';
import { createMirror, detachMirror, expandDeletedMirrors, keepLinkedMirrors, mirrorDeletePlan, MIRROR_LIMIT_MESSAGE, textEditTarget } from '../domain/mirrors';
import { setEdgeLabel, setEdgeStyle } from '../domain/relationships';
import { createScriptNode, scriptFieldsProblem, updateScript } from '../domain/script';
import { DRAWING_STROKE_MAX, DRAWING_STROKE_MIN, MAX_DRAWING_POINTS, SCRIPT_MIN_HEIGHT, SCRIPT_MIN_WIDTH, STEP_OPTION_LIMIT, TEXT_MIN_HEIGHT, TEXT_MIN_WIDTH, type Board, type BoardNode } from '../domain/types';
import { websiteFromExplicit } from '../domain/websites';
import { BACKGROUND_TONES, CODE_LANGUAGES, describeFields, EDGE_STYLES, isRecord, MAX_TEXT, PRESENTATIONS, readFields, TEXT_TONES, type Args, type Failure, type Fields } from './fields';

export const MAX_BATCH = 500;
/** Room above a group's contents so its name stays visible. */
export const GROUP_HEADER = 44;

type Outcome = Board | Failure;

type Context = {
  now: string;
  /** The board as it was before this batch. `results` belong to it. */
  before: Board;
  results: StepResults;
  /** Lets later commands in the same batch use `ref` in place of the generated id. */
  name(ref: string | undefined, id: string): void;
};

export type Command = {
  about: string;
  fields: Fields;
  run: (board: Board, args: Record<string, unknown>, context: Context) => Outcome;
};

function command<const S extends Fields>(spec: {
  about: string;
  fields: S;
  run: (board: Board, args: Args<S>, context: Context) => Outcome;
}): Command {
  return { about: spec.about, fields: spec.fields, run: spec.run as unknown as Command['run'] };
}

const STEP_FUNCTIONS = NOTE_FUNCTIONS.filter((fn) => fn.live !== false);
const STEP_OPTION = { type: 'string', about: 'Needed by json-field: the field to take, such as user.items[0].email.', max: STEP_OPTION_LIMIT, optional: true } as const;

const SIDES = ['top', 'right', 'bottom', 'left'] as const;

const REF = { type: 'ref', about: 'Temporary name for the new item. Later commands in this batch can use it as an id.', optional: true } as const;
const X = { type: 'number', about: 'Left edge in world coordinates. x grows to the right.' } as const;
const Y = { type: 'number', about: 'Top edge in world coordinates. y grows downward.' } as const;

/**
 * Every board edit an outside agent can make. A new canvas feature becomes available to
 * the console API and the MCP server by adding one entry here.
 */
export const COMMANDS: Record<string, Command> = {
  create_note: command({
    about: 'Create a text note at an exact place. Default size is 240 by 140, and longer text scrolls inside the note unless it is given more height.',
    fields: {
      ref: REF,
      x: X,
      y: Y,
      width: { type: 'number', about: `Width, at least ${TEXT_MIN_WIDTH}.`, min: 1, optional: true },
      height: { type: 'number', about: `Height, at least ${TEXT_MIN_HEIGHT}.`, min: 1, optional: true },
      text: { type: 'string', about: 'Note content.', max: MAX_TEXT },
      presentation: { type: 'string', about: 'How the text is shown. Default: text.', options: PRESENTATIONS, optional: true },
      codeLanguage: { type: 'string', about: 'Highlighting for code notes.', options: CODE_LANGUAGES, optional: true },
      background: { type: 'string', about: 'Background tone.', options: BACKGROUND_TONES, optional: true },
      textTone: { type: 'string', about: 'Text tone.', options: TEXT_TONES, optional: true },
      group: { type: 'id', about: 'Group to place the note in. x and y are still world coordinates.', optional: true },
    },
    run(board, args, context) {
      const presentation = args.presentation ?? 'text';
      const node = {
        ...createTextNode({ x: args.x, y: args.y }, args.text, context.now, { presentation }),
        x: args.x,
        y: args.y,
      };
      node.width = Math.max(TEXT_MIN_WIDTH, args.width ?? node.width);
      node.height = Math.max(TEXT_MIN_HEIGHT, args.height ?? node.height);
      let next = addNodes(board, [node], context.now);
      if (args.codeLanguage && presentation === 'code') next = setCodeLanguage(next, node.id, args.codeLanguage, context.now);
      if (args.background) next = setNoteTone(next, node.id, 'background', args.background, context.now);
      if (args.textTone) next = setNoteTone(next, node.id, 'text', args.textTone, context.now);
      context.name(args.ref, node.id);
      if (!args.group) return next;
      const placed = moveToGroup(next, [node.id], args.group, context.now);
      return 'error' in placed ? placed : placed.board;
    },
  }),

  edit_note: command({
    about: 'Change a note. Editing the text of a mirror edits its source note. Password-protected notes cannot be edited.',
    fields: {
      id: { type: 'id', about: 'Note or mirror.' },
      text: { type: 'string', about: 'Replaces the whole text.', max: MAX_TEXT, optional: true },
      presentation: { type: 'string', about: 'How the text is shown.', options: PRESENTATIONS, optional: true },
      codeLanguage: { type: 'string', about: 'Highlighting for code notes.', options: CODE_LANGUAGES, optional: true },
      background: { type: 'string', about: 'Background tone.', options: BACKGROUND_TONES, optional: true },
      textTone: { type: 'string', about: 'Text tone.', options: TEXT_TONES, optional: true },
    },
    run(board, args, context) {
      const node = findNode(board, args.id);
      if (!node || (node.kind !== 'text' && node.kind !== 'mirror')) return missing(args.id, 'a text note');
      const source = textEditTarget(board, args.id);
      if (!source || source.protection) return { error: `Note ${args.id} is password protected.` };
      let next = board;
      if (args.text !== undefined) next = updateText(next, source.id, args.text, context.now);
      if (args.presentation) next = setPresentation(next, source.id, args.presentation, context.now);
      if (args.codeLanguage) next = setCodeLanguage(next, source.id, args.codeLanguage, context.now);
      if (args.background) next = setNoteTone(next, args.id, 'background', args.background, context.now);
      if (args.textTone) next = setNoteTone(next, args.id, 'text', args.textTone, context.now);
      return next;
    },
  }),

  create_script: command({
    about: 'Create an inert JavaScript or TypeScript script node. Default language is javascript. Source and input are saved, but this command never runs the script. Empty source and invalid JSON input can be stored; a later user Run is required to execute.',
    fields: {
      ref: REF,
      x: X,
      y: Y,
      width: { type: 'number', about: `Width, at least ${SCRIPT_MIN_WIDTH}.`, min: 1, optional: true },
      height: { type: 'number', about: `Height, at least ${SCRIPT_MIN_HEIGHT}.`, min: 1, optional: true },
      title: { type: 'string', about: 'Optional name. Empty shows as Script.', max: 120, optional: true },
      language: { type: 'string', about: 'javascript or typescript. Default: javascript.', options: ['javascript', 'typescript'], optional: true },
      source: { type: 'string', about: 'Single-file snippet. At most 256 KiB. Not executed by this command.', optional: true },
      inputText: { type: 'string', about: 'Raw JSON editor text. Default: null. Invalid JSON can be stored.', optional: true },
      background: { type: 'string', about: 'Background tone.', options: BACKGROUND_TONES, optional: true },
      textTone: { type: 'string', about: 'Text tone.', options: TEXT_TONES, optional: true },
      group: { type: 'id', about: 'Group to place the script in. x and y are still world coordinates.', optional: true },
    },
    run(board, args, context) {
      const problem = scriptFieldsProblem({
        title: args.title ?? '',
        language: args.language ?? 'javascript',
        source: args.source,
        inputText: args.inputText,
      });
      if (problem) return { error: problem };
      const node = {
        ...createScriptNode({ x: args.x, y: args.y }, context.now, {
          title: args.title ?? '',
          language: args.language === 'typescript' ? 'typescript' : 'javascript',
          ...(args.source !== undefined ? { source: args.source } : {}),
          ...(args.inputText !== undefined ? { inputText: args.inputText } : {}),
        }),
        x: args.x,
        y: args.y,
      };
      node.width = Math.max(SCRIPT_MIN_WIDTH, args.width ?? node.width);
      node.height = Math.max(SCRIPT_MIN_HEIGHT, args.height ?? node.height);
      let next = addNodes(board, [node], context.now);
      if (args.background || args.textTone) {
        const toned = updateScript(next, node.id, {
          ...(args.background ? { backgroundTone: args.background === 'default' ? 'default' : args.background } : {}),
          ...(args.textTone ? { textTone: args.textTone === 'default' ? 'default' : args.textTone } : {}),
        }, context.now);
        if ('error' in toned) return toned;
        next = toned;
      }
      context.name(args.ref, node.id);
      if (!args.group) return next;
      const placed = moveToGroup(next, [node.id], args.group, context.now);
      return 'error' in placed ? placed : placed.board;
    },
  }),

  edit_script: command({
    about: 'Replace a script title, language, source or input. This never runs the script. Geometry and colors do not change the content date.',
    fields: {
      id: { type: 'id', about: 'Script node.' },
      title: { type: 'string', about: 'Replaces the name.', max: 120, optional: true },
      language: { type: 'string', about: 'javascript or typescript. Source and input stay as they are.', options: ['javascript', 'typescript'], optional: true },
      source: { type: 'string', about: 'Replaces the whole snippet. Not executed.', optional: true },
      inputText: { type: 'string', about: 'Replaces the raw JSON input. Invalid JSON can be stored.', optional: true },
      background: { type: 'string', about: 'Background tone.', options: BACKGROUND_TONES, optional: true },
      textTone: { type: 'string', about: 'Text tone.', options: TEXT_TONES, optional: true },
    },
    run(board, args, context) {
      const node = findNode(board, args.id);
      if (node?.kind !== 'script') return missing(args.id, 'a script');
      const next = updateScript(board, args.id, {
        ...(args.title !== undefined ? { title: args.title } : {}),
        ...(args.language === 'javascript' || args.language === 'typescript' ? { language: args.language } : {}),
        ...(args.source !== undefined ? { source: args.source } : {}),
        ...(args.inputText !== undefined ? { inputText: args.inputText } : {}),
        ...(args.background ? { backgroundTone: args.background === 'default' ? 'default' : args.background } : {}),
        ...(args.textTone ? { textTone: args.textTone === 'default' ? 'default' : args.textTone } : {}),
      }, context.now);
      return next;
    },
  }),

  create_step: command({
    about: 'Create a live step: it runs a function on the text of a note, mirror or other step and shows the result, which updates by itself. Chain steps by using one as the input of the next. Read the result with find or get_board after this call.',
    fields: {
      ref: REF,
      input: { type: 'id', about: 'Note, mirror or step to read. Protected notes cannot be used.' },
      function: { type: 'string', about: 'What to do with the text.', options: STEP_FUNCTIONS.map((fn) => fn.id) },
      option: STEP_OPTION,
      x: { ...X, about: 'Left edge in world coordinates. Default: beside the input.', optional: true },
      y: { ...Y, optional: true },
    },
    run(board, args, context) {
      const fn = STEP_FUNCTIONS.find((entry) => entry.id === args.function);
      const problem = inputProblem(board, null, args.input);
      if (!fn || problem) return { error: problem ?? 'That function does not exist.' };
      const added = addStep(board, args.input, fn, args.option ?? '', null, () => 0);
      context.name(args.ref, added.id);
      return placeNode(added.board, added.id, {
        ...(args.x === undefined ? {} : { x: args.x }),
        ...(args.y === undefined ? {} : { y: args.y }),
      });
    },
  }),

  edit_step: command({
    about: 'Change what a live step does or reads. To change its result, edit the note it reads.',
    fields: {
      id: { type: 'id', about: 'Step.' },
      input: { type: 'id', about: 'New note, mirror or step to read.', optional: true },
      function: { type: 'string', about: 'New function.', options: STEP_FUNCTIONS.map((fn) => fn.id), optional: true },
      option: STEP_OPTION,
      disconnect: { type: 'boolean', about: 'Remove the input and keep the step.', optional: true },
    },
    run(board, args, context) {
      const node = findNode(board, args.id);
      if (node?.kind !== 'step') return missing(args.id, 'a live step');
      const fn = STEP_FUNCTIONS.find((entry) => entry.id === (args.function ?? node.functionId));
      let next = board;
      if (args.function !== undefined || args.option !== undefined) next = setStepFunction(next, node.id, args.function ?? node.functionId, fn?.option ? args.option ?? node.option ?? '' : '', context.now);
      if (args.disconnect) next = disconnectStep(next, node.id, context.now);
      if (args.input === undefined) return next;
      const problem = inputProblem(next, node.id, args.input);
      return problem ? { error: problem } : connectStep(next, node.id, args.input, context.now);
    },
  }),

  freeze_step: command({
    about: 'Turn a live step into a normal note that keeps its current result and its id. Steps that read it keep working. Fails while the step has no result.',
    fields: { id: { type: 'id', about: 'Step.' } },
    run(board, args, context) {
      if (findNode(board, args.id)?.kind !== 'step') return missing(args.id, 'a live step');
      if (changedSteps(context.before.nodes, board.nodes).has(args.id)) return { error: 'This batch changes what that step shows. Freeze it in a separate call.' };
      const result = context.results.get(args.id);
      if (!result?.ok) return { error: `That step has no result to keep. ${result?.error ?? ''}`.trim() };
      return freezeStep(board, args.id, result, context.now);
    },
  }),

  create_website: command({
    about: 'Create a website card for an http or https address.',
    fields: {
      ref: REF,
      x: X,
      y: Y,
      url: { type: 'string', about: 'Address.', max: 2048 },
      title: { type: 'string', about: 'Card title. Default: the site name.', max: 120, optional: true },
    },
    run(board, args, context) {
      const site = websiteFromExplicit(args.url, args.title ?? '');
      if (!site.ok) return { error: site.message };
      const node = { ...createWebsiteNode({ center: { x: 0, y: 0 }, url: site.url, title: site.title, now: context.now }), x: args.x, y: args.y };
      context.name(args.ref, node.id);
      return addNodes(board, [node], context.now);
    },
  }),

  edit_website: command({
    about: 'Change the address or title of a website card.',
    fields: {
      id: { type: 'id', about: 'Website card.' },
      url: { type: 'string', about: 'New address.', max: 2048, optional: true },
      title: { type: 'string', about: 'New title.', max: 120, optional: true },
    },
    run(board, args, context) {
      const node = findNode(board, args.id);
      if (!node || node.kind !== 'website') return missing(args.id, 'a website card');
      const site = websiteFromExplicit(args.url ?? node.url, args.title ?? node.title);
      if (!site.ok) return { error: site.message };
      return updateWebsite(board, args.id, { url: site.url, title: site.title }, context.now);
    },
  }),

  draw: command({
    about: 'Draw one ink stroke through a list of world points.',
    fields: {
      ref: REF,
      points: { type: 'numbers', about: 'Flat list of world coordinates: x0, y0, x1, y1, and so on.', max: MAX_DRAWING_POINTS * 2 },
      color: { type: 'string', about: 'Ink color. Default: ink.', options: DRAWING_COLORS, optional: true },
      brush: { type: 'string', about: 'Default: fineliner.', options: ['fineliner', 'fountain', 'brush'], optional: true },
      width: { type: 'number', about: 'Stroke width in world units. Default: 3.', min: DRAWING_STROKE_MIN, max: DRAWING_STROKE_MAX, optional: true },
    },
    run(board, args, context) {
      if (args.points.length < 2 || args.points.length % 2 !== 0) return { error: 'points needs an even number of values, at least two.' };
      const points = [];
      for (let index = 0; index < args.points.length; index += 2) points.push({ x: args.points[index] ?? 0, y: args.points[index + 1] ?? 0 });
      const node = drawingFromWorld(points, args.color ?? 'ink', args.width ?? 3, context.now, undefined, args.brush ?? 'fineliner');
      if (!node) return { error: 'That stroke cannot be drawn.' };
      context.name(args.ref, node.id);
      return addDrawing(board, node, context.now);
    },
  }),

  move: command({
    about: 'Move a node or a whole group. Give x and y for an exact position, or dx and dy to shift it.',
    fields: {
      id: { type: 'id', about: 'Node or group.' },
      x: { ...X, optional: true },
      y: { ...Y, optional: true },
      dx: { type: 'number', about: 'Horizontal shift.', optional: true },
      dy: { type: 'number', about: 'Vertical shift.', optional: true },
    },
    run(board, args, context) {
      const node = findNode(board, args.id);
      if (!node) return missing(args.id, 'a node');
      const world = worldTopLeft(board.nodes, node);
      const x = (args.x ?? world.x) + (args.dx ?? 0);
      const y = (args.y ?? world.y) + (args.dy ?? 0);
      return settle(board, placeNode(board, args.id, { x: node.x + x - world.x, y: node.y + y - world.y }), node, context.now);
    },
  }),

  resize: command({
    about: 'Resize a node or group. Each kind has a minimum size, and a group never shrinks below its contents. Images in aspect mode keep their proportions.',
    fields: {
      id: { type: 'id', about: 'Node or group. Drawings cannot be resized.' },
      width: { type: 'number', about: 'New width.', min: 1, optional: true },
      height: { type: 'number', about: 'New height.', min: 1, optional: true },
    },
    run(board, args, context) {
      const node = findNode(board, args.id);
      if (!node) return missing(args.id, 'a node');
      if (node.kind === 'drawing') return { error: 'Drawings cannot be resized.' };
      if (args.width === undefined && args.height === undefined) return { error: 'Give a width, a height, or both.' };
      let width = args.width;
      let height = args.height;
      if (node.kind === 'image' && node.mode === 'aspect') {
        const ratio = node.height / node.width;
        if (width !== undefined) height = width * ratio;
        else if (height !== undefined) width = height / ratio;
      }
      const next = placeNode(board, args.id, {
        ...(width === undefined ? {} : { width }),
        ...(height === undefined ? {} : { height }),
        lockImageSize: true,
      });
      return settle(board, next, node, context.now);
    },
  }),

  link: command({
    about: 'Connect two nodes. Each pair can have one link. Position nodes first, because the default sides are chosen from where the nodes are now.',
    fields: {
      ref: REF,
      from: { type: 'id', about: 'Start node or group.' },
      to: { type: 'id', about: 'End node or group.' },
      label: { type: 'string', about: 'Text on the link.', max: 80, optional: true },
      style: { type: 'string', about: 'Default: solid.', options: EDGE_STYLES, optional: true },
      fromSide: { type: 'string', about: 'Side of the start node.', options: SIDES, optional: true },
      toSide: { type: 'string', about: 'Side of the end node.', options: SIDES, optional: true },
    },
    run(board, args, context) {
      const facing = facingHandles(board.nodes, args.from, args.to);
      if (!facing) return { error: 'Link two different nodes that are on the board.' };
      if (hasUndirectedLink(board, args.from, args.to)) return { error: `${args.from} and ${args.to} are already linked.` };
      const next = connectNodes(board, args.from, args.to, args.fromSide ?? facing.source, args.toSide ?? facing.target, context.now);
      const edge = next?.edges[next.edges.length - 1];
      if (!next || !edge) return { error: 'Those nodes cannot be linked. Drawings cannot have links.' };
      context.name(args.ref, edge.id);
      return decorate(next, edge.id, args.label, args.style);
    },
  }),

  edit_link: command({
    about: 'Change the label or style of a link. An empty label removes it.',
    fields: {
      id: { type: 'id', about: 'Link.' },
      label: { type: 'string', about: 'New label.', max: 80, optional: true },
      style: { type: 'string', about: 'New style.', options: EDGE_STYLES, optional: true },
    },
    run(board, args) {
      if (!board.edges.some((edge) => edge.id === args.id)) return missing(args.id, 'a link');
      return decorate(board, args.id, args.label, args.style);
    },
  }),

  unlink: command({
    about: 'Remove links. The linked nodes stay.',
    fields: { ids: { type: 'ids', about: 'Links to remove.' } },
    run(board, args, context) {
      const absent = args.ids.find((id) => !board.edges.some((edge) => edge.id === id));
      return absent ? missing(absent, 'a link') : deleteEdges(board, args.ids, context.now);
    },
  }),

  group: command({
    about: 'Put ungrouped nodes in a new group sized to fit them, with room for its name. Groups cannot be nested.',
    fields: {
      ref: REF,
      ids: { type: 'ids', about: 'Nodes to group.' },
      label: { type: 'string', about: 'Group name.', max: 200, optional: true },
      background: { type: 'string', about: 'Background tone.', options: BACKGROUND_TONES, optional: true },
    },
    run(board, args, context) {
      const result = groupSelection(board, args.ids, context.now);
      if ('error' in result) return result;
      const created = result.board.nodes[result.board.nodes.length - 1];
      if (!created) return { error: 'The group could not be created.' };
      context.name(args.ref, created.id);
      return dressGroup(clearGroupName(result.board, created.id), created.id, args.label, args.background, context.now);
    },
  }),

  edit_group: command({
    about: 'Rename or recolor a group.',
    fields: {
      id: { type: 'id', about: 'Group.' },
      label: { type: 'string', about: 'New name.', max: 200, optional: true },
      background: { type: 'string', about: 'Background tone.', options: BACKGROUND_TONES, optional: true },
    },
    run(board, args, context) {
      if (findNode(board, args.id)?.kind !== 'group') return missing(args.id, 'a group');
      return dressGroup(board, args.id, args.label, args.background, context.now);
    },
  }),

  ungroup: command({
    about: 'Remove a group and leave its contents where they are.',
    fields: { id: { type: 'id', about: 'Group.' } },
    run(board, args, context) {
      if (findNode(board, args.id)?.kind !== 'group') return missing(args.id, 'a group');
      return ungroup(board, [args.id], context.now);
    },
  }),

  add_to_group: command({
    about: 'Move nodes into an existing group without changing where they appear. The group grows to fit.',
    fields: {
      ids: { type: 'ids', about: 'Nodes to move.' },
      group: { type: 'id', about: 'Destination group.' },
    },
    run(board, args, context) {
      const result = moveToGroup(board, args.ids, args.group, context.now);
      return 'error' in result ? result : result.board;
    },
  }),

  remove_from_group: command({
    about: 'Take nodes out of their group without changing where they appear.',
    fields: { ids: { type: 'ids', about: 'Nodes to take out.' } },
    run(board, args, context) {
      const absent = args.ids.find((id) => !findNode(board, id));
      return absent ? missing(absent, 'a node') : detachNodes(board, args.ids, context.now);
    },
  }),

  duplicate: command({
    about: 'Copy nodes with the links between them. Copies are offset by 32 and their ids are returned.',
    fields: { ids: { type: 'ids', about: 'Nodes or groups to copy.' } },
    run(board, args, context) {
      const absent = args.ids.find((id) => !findNode(board, id));
      if (absent) return missing(absent, 'a node');
      const limit = excessDrawings(countDrawings(board.nodes), selectedDrawingCount(board.nodes, args.ids));
      if (limit) return { error: limit };
      const next = duplicateSelection(board, args.ids, context.now);
      return next === board ? { error: MIRROR_LIMIT_MESSAGE } : next;
    },
  }),

  mirror: command({
    about: 'Create a live mirror of a text note. Both show the same text.',
    fields: {
      ref: REF,
      id: { type: 'id', about: 'Note to mirror.' },
      x: { ...X, optional: true },
      y: { ...Y, optional: true },
    },
    run(board, args, context) {
      const result = createMirror(board, args.id, context.now);
      if ('error' in result) return result;
      context.name(args.ref, result.id);
      return placeNode(result.board, result.id, {
        ...(args.x === undefined ? {} : { x: args.x }),
        ...(args.y === undefined ? {} : { y: args.y }),
      });
    },
  }),

  detach_mirror: command({
    about: 'Turn a mirror into an independent note with the same text.',
    fields: { id: { type: 'id', about: 'Mirror.' } },
    run: (board, args, context) => detachMirror(board, args.id, context.now),
  }),

  edit_image: command({
    about: 'Change how an image is shown.',
    fields: {
      id: { type: 'id', about: 'Image.' },
      mode: { type: 'string', about: 'aspect keeps proportions; stretch fills the frame.', options: ['aspect', 'stretch'], optional: true },
      rotation: { type: 'number', about: 'Degrees clockwise.', min: -180, max: 180, optional: true },
      flipX: { type: 'boolean', about: 'Mirrored left to right.', optional: true },
      flipY: { type: 'boolean', about: 'Mirrored top to bottom.', optional: true },
      corners: { type: 'string', about: 'Corner shape.', options: ['rounded', 'square'], optional: true },
    },
    run(board, args, context) {
      const node = findNode(board, args.id);
      if (!node || node.kind !== 'image') return missing(args.id, 'an image');
      let next = board;
      if (args.mode) next = setImageMode(next, args.id, args.mode, context.now);
      if (args.rotation !== undefined) next = setImageRotation(next, args.id, Math.round(args.rotation), context.now);
      if (args.flipX !== undefined && args.flipX !== Boolean(node.flipX)) next = toggleImageFlip(next, args.id, 'x', context.now);
      if (args.flipY !== undefined && args.flipY !== Boolean(node.flipY)) next = toggleImageFlip(next, args.id, 'y', context.now);
      if (args.corners) next = setCornerStyle(next, args.id, args.corners, context.now);
      return next;
    },
  }),

  delete: command({
    about: 'Delete nodes and their links. Deleting a group keeps its contents unless contents is true.',
    fields: {
      ids: { type: 'ids', about: 'Nodes or groups to delete.' },
      contents: { type: 'boolean', about: 'Also delete everything inside the listed groups.', optional: true },
      mirrors: { type: 'string', about: 'Needed when a note has mirrors elsewhere: keep them as notes, or delete them too.', options: ['keep', 'delete'], optional: true },
    },
    run(board, args, context) {
      const chosen = new Set<string>();
      const groups: string[] = [];
      for (const id of args.ids) {
        const node = findNode(board, id);
        if (!node) return missing(id, 'a node');
        if (node.kind !== 'group') chosen.add(id);
        else {
          groups.push(id);
          if (args.contents) for (const child of childrenOf(board.nodes, id)) chosen.add(child.id);
        }
      }
      const ids = [...chosen];
      const plan = mirrorDeletePlan(board, ids);
      if (plan.kind === 'choose' && !args.mirrors) {
        return { error: `This would delete a note that has ${plan.outside} mirror(s) elsewhere. Set mirrors to keep or delete.` };
      }
      const open = groups.length > 0 ? ungroup(board, groups, context.now) : board;
      const prepared = args.mirrors === 'keep' ? keepLinkedMirrors(open, ids) : open;
      const removal = args.mirrors === 'delete' ? expandDeletedMirrors(prepared, ids) : ids;
      return deleteNodes(prepared, removal, context.now).board;
    },
  }),

  edit_board: command({
    about: 'Change board settings. As in the app itself, undo does not cover these.',
    fields: {
      title: { type: 'string', about: 'Board title.', max: 200, optional: true },
      appearance: { type: 'string', about: 'Color theme.', options: ['dark', 'light'], optional: true },
      background: { type: 'string', about: 'Canvas background.', options: ['dots', 'grid', 'cross', 'blank', 'dither-atlas', 'topographic-contours'], optional: true },
      physics: { type: 'boolean', about: 'Whether dragging a node pulls the nodes linked to it.', optional: true },
    },
    run(board, args, context) {
      let next = board;
      if (args.title !== undefined) next = renameBoard(next, args.title, context.now);
      if (args.appearance) next = setAppearance(next, args.appearance, context.now);
      if (args.background) next = setBackgroundPattern(next, args.background, context.now);
      if (args.physics !== undefined) next = setPhysicsEnabled(next, args.physics, context.now);
      return next;
    },
  }),
};

export type BatchResult =
  | { ok: true; board: Board; refs: Record<string, string>; created: { command: number; ids: string[] }[] }
  | { ok: false; error: string };

/** Runs every command or none of them. The board passed in is never modified. */
export function applyCommands(board: Board, batch: unknown, now = new Date().toISOString(), results: StepResults = NO_RESULTS): BatchResult {
  if (!Array.isArray(batch) || batch.length === 0) return { ok: false, error: 'Send a list with at least one command.' };
  if (batch.length > MAX_BATCH) return { ok: false, error: `Send at most ${MAX_BATCH} commands at a time.` };
  const refs = new Map<string, string>();
  const created: { command: number; ids: string[] }[] = [];
  let current = board;
  for (const [index, entry] of batch.entries()) {
    const fail = (reason: string): BatchResult => ({ ok: false, error: `Command ${index}: ${reason} Nothing was changed.` });
    if (!isRecord(entry) || typeof entry.command !== 'string') return fail('needs a "command" name.');
    const spec = Object.hasOwn(COMMANDS, entry.command) ? COMMANDS[entry.command] : undefined;
    if (!spec) return fail(`"${entry.command}" is not a command.`);
    const args = readFields(spec.fields, entry, { refs, ignore: 'command' });
    if ('error' in args) return fail(`${entry.command}: ${args.error}`);
    const values: Record<string, unknown> = args.values;
    if (typeof values.ref === 'string' && (refs.has(values.ref) || hasId(current, values.ref))) {
      return fail(`ref "${values.ref}" is already in use.`);
    }
    const next = spec.run(current, values, { now, before: board, results, name: (ref, id) => { if (ref) refs.set(ref, id); } });
    if ('error' in next) return fail(`${entry.command}: ${next.error}`);
    const ids = newIds(current, next);
    if (ids.length > 0) created.push({ command: index, ids });
    current = next;
  }
  if (current !== board && !parseBoard(current)) return { ok: false, error: 'Those commands would leave the board invalid. Nothing was changed.' };
  return { ok: true, board: current, refs: Object.fromEntries(refs), created };
}

/** Written from the same fields the validator uses, so the guide cannot drift from what is accepted. */
export function commandGuide(): string {
  return Object.entries(COMMANDS)
    .map(([name, spec]) => [`${name}: ${spec.about}`, ...describeFields(spec.fields)].join('\n'))
    .join('\n');
}

function settle(board: Board, moved: Board, node: BoardNode, now: string): Board {
  if (moved === board) return board;
  const grown = isContentNode(node) && node.parentId ? expandGroup(moved, node.parentId) : moved;
  return commitInteraction(grown, now);
}

function decorate(board: Board, id: string, label: string | undefined, style: (typeof EDGE_STYLES)[number] | undefined): Outcome {
  let next: Board | null = board;
  if (label !== undefined) next = setEdgeLabel(next, id, label);
  if (!next) return { error: 'That label cannot be used.' };
  if (style) next = setEdgeStyle(next, id, style);
  return next ?? { error: 'That link style cannot be used.' };
}

function dressGroup(board: Board, id: string, label: string | undefined, tone: (typeof BACKGROUND_TONES)[number] | undefined, now: string): Board {
  const named = label === undefined ? board : renameGroup(board, id, label, now);
  return tone ? setGroupBackgroundTone(named, id, tone, now) : named;
}

/** Extends a group upward, without moving its contents, until nothing covers its name. */
function clearGroupName(board: Board, id: string): Board {
  const top = Math.min(...childrenOf(board.nodes, id).map((child) => child.y));
  const room = GROUP_HEADER - top;
  if (!Number.isFinite(room) || room <= 0) return board;
  return {
    ...board,
    nodes: board.nodes.map((node) => {
      if (node.id === id) return { ...node, y: node.y - room, height: node.height + room };
      return isContentNode(node) && node.parentId === id ? { ...node, y: node.y + room } : node;
    }),
  };
}

function newIds(before: Board, after: Board): string[] {
  if (before.nodes === after.nodes && before.edges === after.edges) return [];
  const known = new Set([...before.nodes, ...before.edges].map((entry) => entry.id));
  return [...after.nodes, ...after.edges].filter((entry) => !known.has(entry.id)).map((entry) => entry.id);
}

function hasId(board: Board, id: string): boolean {
  return board.nodes.some((node) => node.id === id) || board.edges.some((edge) => edge.id === id);
}

function missing(id: string, kind: string): Failure {
  return { error: `${id} is not ${kind} on this board.` };
}

import { emptySpot, sizeNote, type MeasureNote } from '../automation/layout';
import { addNodes, createTextNode, updateText } from '../domain/board';
import { facingHandles, findNode, worldBounds } from '../domain/geometry';
import { connectNodes } from '../domain/graph';
import { mirrorsOf, textEditTarget } from '../domain/mirrors';
import type { Board, Point, TextNode } from '../domain/types';
import type { ResultFormat } from './functions';
import { lookOfNote, noteLook, resultLook, type Look } from './look';
import type { StepResults } from './run-steps';

/** Longer results scroll inside the note instead of covering the board. */
const MAX_HEIGHT = 480;
const GAP = 28;

export type Ingredient = {
  /** The selected node, which can be a mirror or a live step. */
  id: string;
  /** The note that holds the text. Null for a step, whose text is a result. */
  note: TextNode | null;
  text: string;
  look: Look;
  isProtected: boolean;
  isMirror: boolean;
  mirrors: number;
};

/** The text a function would use, or the reason there is none. */
export function findIngredient(board: Board, selected: readonly string[], unlockedText: (id: string) => string | undefined, steps?: StepResults): Ingredient | { reason: string } {
  const node = selected.length === 1 && selected[0] ? findNode(board, selected[0]) : undefined;
  if (node?.kind === 'step') {
    const result = steps?.get(node.id);
    if (!result?.ok) return { reason: 'This step has no result yet.' };
    if (!result.text) return { reason: 'The result of this step is empty.' };
    return { id: node.id, note: null, text: result.text, look: result.look, isProtected: false, isMirror: false, mirrors: 0 };
  }
  if (node?.kind !== 'text' && node?.kind !== 'mirror') return { reason: 'Select one note to change its text.' };
  const note = textEditTarget(board, node.id);
  if (!note) return { reason: 'The original of this mirror is missing.' };
  const text = note.protection ? unlockedText(note.id) : note.text;
  if (text === undefined) return { reason: 'Unlock this note first.' };
  if (!text) return { reason: 'This note is empty.' };
  return { id: node.id, note, text, look: lookOfNote(note), isProtected: Boolean(note.protection), isMirror: node.kind === 'mirror', mirrors: mirrorsOf(board, note.id).length };
}

/** Shows a note the way the result needs. The text itself stays as it is. */
export function dressNote(board: Board, id: string, format: ResultFormat, text: string): Board {
  if (format === 'keep') return board;
  return {
    ...board,
    nodes: board.nodes.map((node) => {
      if (node.id !== id || node.kind !== 'text') return node;
      const { presentation: _presentation, language: _language, codeLanguage: _codeLanguage, ...rest } = node;
      return { ...rest, ...noteLook(resultLook(lookOfNote(node), format, text)) };
    }),
  };
}

export function replaceNoteText(board: Board, id: string, text: string, format: ResultFormat): Board {
  const next = updateText(board, id, text);
  return next === board ? board : dressNote(next, id, format, text);
}

/** The nearest free place to the right of a node. */
export function placeBeside(board: Board, id: string, size: { width: number; height: number }): Point {
  const node = findNode(board, id);
  if (!node) return { x: 0, y: 0 };
  const bounds = worldBounds(board.nodes, node);
  const left = Math.ceil(bounds.x + bounds.width) + GAP;
  const taken = board.nodes.map((entry) => worldBounds(board.nodes, entry));
  return emptySpot(taken, size, { x: left + size.width / 2, y: bounds.y + size.height / 2 }, GAP - 1);
}

/** Puts the result in a new note beside the selected one. */
export function addResultNote(board: Board, from: Ingredient, text: string, format: ResultFormat, link: boolean, measure: MeasureNote): { board: Board; id: string } {
  const { presentation, ...code } = resultLook(from.look, format, text);
  const size = sizeNote(measure, { text, presentation });
  size.height = Math.min(size.height, MAX_HEIGHT);
  const place = placeBeside(board, from.id, size);
  const node = { ...createTextNode(place, text, undefined, { presentation, ...code }), ...place, ...size };
  const added = addNodes(board, [node]);
  const sides = link ? facingHandles(added.nodes, from.id, node.id) : null;
  return { board: (sides && connectNodes(added, from.id, node.id, sides.source, sides.target)) || added, id: node.id };
}

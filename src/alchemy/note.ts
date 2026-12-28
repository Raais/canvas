import { emptySpot, sizeNote, type MeasureNote } from '../automation/layout';
import { addNodes, createTextNode, updateText } from '../domain/board';
import { classifyPlainText } from '../domain/code';
import { facingHandles, findNode, worldBounds } from '../domain/geometry';
import { connectNodes } from '../domain/graph';
import { mirrorsOf, textEditTarget } from '../domain/mirrors';
import type { Board, CodeLanguage, NotePresentation, TextNode } from '../domain/types';
import type { ResultFormat } from './functions';

/** Longer results scroll inside the note instead of covering the board. */
const MAX_HEIGHT = 480;
const GAP = 28;

export type Ingredient = {
  /** The selected node, which can be a mirror. */
  id: string;
  /** The note that holds the text. */
  note: TextNode;
  text: string;
  isProtected: boolean;
  isMirror: boolean;
  mirrors: number;
};

/** The note whose text a function would use, or the reason there is none. */
export function findIngredient(board: Board, selected: readonly string[], unlockedText: (id: string) => string | undefined): Ingredient | { reason: string } {
  const node = selected.length === 1 && selected[0] ? findNode(board, selected[0]) : undefined;
  if (node?.kind !== 'text' && node?.kind !== 'mirror') return { reason: 'Select one note to change its text.' };
  const note = textEditTarget(board, node.id);
  if (!note) return { reason: 'The original of this mirror is missing.' };
  const text = note.protection ? unlockedText(note.id) : note.text;
  if (text === undefined) return { reason: 'Unlock this note first.' };
  if (!text) return { reason: 'This note is empty.' };
  return { id: node.id, note, text, isProtected: Boolean(note.protection), isMirror: node.kind === 'mirror', mirrors: mirrorsOf(board, note.id).length };
}

type Look = { presentation: NotePresentation; language?: string; codeLanguage?: CodeLanguage };

function lookOf(original: TextNode, format: ResultFormat, text: string): Look {
  if (format === 'plain') return { presentation: 'text' };
  if (format === 'json') return { presentation: 'code', language: 'JSON', codeLanguage: 'json' };
  if (format === 'guess') return classifyPlainText(text);
  return {
    presentation: original.presentation ?? 'text',
    ...(original.language ? { language: original.language } : {}),
    ...(original.codeLanguage ? { codeLanguage: original.codeLanguage } : {}),
  };
}

/** Shows a note the way the result needs. The text itself stays as it is. */
export function dressNote(board: Board, id: string, format: ResultFormat, text: string): Board {
  if (format === 'keep') return board;
  return {
    ...board,
    nodes: board.nodes.map((node) => {
      if (node.id !== id || node.kind !== 'text') return node;
      const { presentation: _presentation, language: _language, codeLanguage: _codeLanguage, ...rest } = node;
      const look = lookOf(node, format, text);
      return look.presentation === 'text' ? rest : { ...rest, ...look };
    }),
  };
}

export function replaceNoteText(board: Board, id: string, text: string, format: ResultFormat): Board {
  const next = updateText(board, id, text);
  return next === board ? board : dressNote(next, id, format, text);
}

/** Puts the result in a new note, in the nearest free place to the right of the selected one. */
export function addResultNote(board: Board, from: Ingredient, text: string, format: ResultFormat, link: boolean, measure: MeasureNote): { board: Board; id: string } {
  const selected = findNode(board, from.id) ?? from.note;
  const bounds = worldBounds(board.nodes, selected);
  const { presentation, ...code } = lookOf(from.note, format, text);
  const size = sizeNote(measure, { text, presentation });
  size.height = Math.min(size.height, MAX_HEIGHT);
  const left = Math.ceil(bounds.x + bounds.width) + GAP;
  const taken = board.nodes.map((node) => worldBounds(board.nodes, node));
  const place = emptySpot(taken, size, { x: left + size.width / 2, y: bounds.y + size.height / 2 }, GAP - 1);
  const node = { ...createTextNode(place, text, undefined, { presentation, ...code }), ...place, ...size };
  const added = addNodes(board, [node]);
  const sides = link ? facingHandles(added.nodes, from.id, node.id) : null;
  return { board: (sides && connectNodes(added, from.id, node.id, sides.source, sides.target)) || added, id: node.id };
}

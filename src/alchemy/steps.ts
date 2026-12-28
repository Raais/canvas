import { sizeNote, type MeasureNote } from '../automation/layout';
import { addNodes, mapNode, placeNode } from '../domain/board';
import { findNode } from '../domain/geometry';
import { STEP_MIN_HEIGHT, STEP_MIN_WIDTH, STEP_OPEN_HEIGHT, TEXT_NOTE_HEIGHT, type Board, type BoardNode, type StepNode, type TextNode } from '../domain/types';
import { noteLook } from './look';
import { placeBeside } from './note';
import type { ReadStep } from '../domain/search';
import { findFunction } from './functions';
import type { StepResult, StepResults } from './run-steps';

/** These match the header and field heights in app.css. */
const HEAD = 38;
const OPTION_ROW = 38;
const MAX_HEIGHT = 320;
const LINE = 'input:';

/** The arrow from an input to its step. It is drawn from the step itself, so it is not a stored link and never pulls. */
export type InputLine = { id: string; sourceId: string; targetId: string };

export function inputLines(nodes: readonly BoardNode[]): InputLine[] {
  const steps = nodes.filter((node) => node.kind === 'step');
  if (steps.length === 0) return [];
  const usable = new Set(nodes.filter(canFeed).map((node) => node.id));
  return steps.flatMap(({ id, inputId }) => (inputId !== undefined && usable.has(inputId) ? [{ id: LINE + id, sourceId: inputId, targetId: id }] : []));
}

export function stepOfLine(lineId: string): string | null {
  return lineId.startsWith(LINE) ? lineId.slice(LINE.length) : null;
}

export function stepName(step: StepNode): string {
  return findFunction(step.functionId)?.name ?? 'Unknown step';
}

export function stepTitle(step: StepNode): string {
  return step.option ? `${stepName(step)}: ${step.option}` : stepName(step);
}

export function stepReader(results: StepResults): ReadStep {
  return (step) => {
    const result = results.get(step.id);
    return { title: stepTitle(step), body: result?.ok ? result.text : '' };
  };
}

/** True when a line dropped on the target should become its input instead of a normal link. */
export function takesInput(board: Board, sourceId: string, targetId: string): boolean {
  const source = findNode(board, sourceId);
  return sourceId !== targetId && findNode(board, targetId)?.kind === 'step' && source !== undefined && canFeed(source);
}

function canFeed(node: BoardNode): boolean {
  return node.kind === 'text' || node.kind === 'mirror' || node.kind === 'step';
}

/** Why this input cannot be used, or null when it can. */
export function inputProblem(board: Board, stepId: string | null, inputId: string): string | null {
  const input = findNode(board, inputId);
  if (!input || !canFeed(input)) return 'Only notes, mirrors and other steps can be the input of a step.';
  if (input.kind === 'text' && input.protection) return 'A protected note cannot be used in a live step.';
  const seen = new Set<string>();
  for (let node: BoardNode | undefined = input; node?.kind === 'step' && !seen.has(node.id); node = findNode(board, node.inputId ?? '')) {
    if (node.id === stepId) return 'A step cannot use its own result.';
    seen.add(node.id);
  }
  return null;
}

export function connectStep(board: Board, stepId: string, inputId: string, now?: string): Board {
  if (inputProblem(board, stepId, inputId)) return board;
  return mapNode(board, stepId, (node) => (node.kind === 'step' && node.inputId !== inputId ? { ...node, inputId } : node), now);
}

export function disconnectStep(board: Board, stepId: string, now?: string): Board {
  return mapNode(board, stepId, (node) => {
    if (node.kind !== 'step' || node.inputId === undefined) return node;
    const { inputId: _inputId, ...rest } = node;
    return rest;
  }, now);
}

export function setStepFunction(board: Board, stepId: string, functionId: string, option: string, now?: string): Board {
  return mapNode(board, stepId, (node) => {
    if (node.kind !== 'step' || (node.functionId === functionId && (node.option ?? '') === option)) return node;
    const { option: _option, ...rest } = node;
    return { ...rest, functionId, ...(option ? { option } : {}) };
  }, now);
}

/** Adds a step in the nearest free place to the right of its input. */
export function addStep(board: Board, inputId: string, fn: { id: string; option?: unknown }, option: string, preview: StepResult | null, measure: MeasureNote): { board: Board; id: string } {
  const size = stepSize(preview, Boolean(fn.option), measure);
  const node: StepNode = {
    id: crypto.randomUUID(),
    kind: 'step',
    inputId,
    functionId: fn.id,
    ...(fn.option && option ? { option } : {}),
    ...placeBeside(board, inputId, size),
    ...size,
  };
  return { board: addNodes(board, [node]), id: node.id };
}

function stepSize(result: StepResult | null, hasOption: boolean, measure: MeasureNote, width?: number): { width: number; height: number } {
  const extra = HEAD + (hasOption ? OPTION_ROW : 0);
  const content = result?.ok ? sizeNote(measure, { text: result.text, presentation: result.look.presentation }, width) : { width: width ?? 240, height: 104 };
  return { width: content.width, height: Math.min(MAX_HEIGHT, content.height + extra) };
}

export function isShrunk(step: { height: number }): boolean {
  return step.height < STEP_OPEN_HEIGHT;
}

/** Shrinks a step to its name, or opens it again with room for its result. */
export function toggleStep(board: Board, stepId: string, result: StepResult | null, hasOption: boolean, measure: MeasureNote): Board {
  const node = findNode(board, stepId);
  if (node?.kind !== 'step') return board;
  return placeNode(board, stepId, { height: isShrunk(node) ? stepSize(result, hasOption, measure, node.width).height : STEP_MIN_HEIGHT });
}

/** Turns a step into a normal note with the same id, so links and later steps keep working. */
export function freezeStep(board: Board, stepId: string, result: StepResult | undefined, now = new Date().toISOString()): Board {
  if (!result?.ok) return board;
  return mapNode(board, stepId, (node) => {
    if (node.kind !== 'step') return node;
    const note: TextNode = {
      id: node.id,
      kind: 'text',
      ...(node.parentId ? { parentId: node.parentId } : {}),
      x: node.x,
      y: node.y,
      width: Math.max(STEP_MIN_WIDTH, node.width),
      height: isShrunk(node) ? TEXT_NOTE_HEIGHT : node.height,
      text: result.text,
      ...noteLook(result.look),
      lastEditedAt: now,
    };
    return note;
  }, now);
}

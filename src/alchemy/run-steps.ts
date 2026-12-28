import type { BoardNode, StepNode } from '../domain/types';
import { findFunction, runFunction } from './functions';
import { lookOfNote, resultLook, type Look } from './look';

/** Longer text would make every edit slow, and a chain of encoders can double it at each step. */
export const STEP_TEXT_LIMIT = 2_000_000;

/** `waiting` means nothing is wrong with the step itself. */
export type StepResult = { ok: true; text: string; look: Look } | { ok: false; error: string; waiting: boolean };
export type StepResults = ReadonlyMap<string, StepResult>;

export const NO_RESULTS: StepResults = new Map();

type Cached = { input: string; look: Look; functionId: string; option: string; result: StepResult };

const waiting = (error: string): StepResult => ({ ok: false, error, waiting: true });
const failed = (error: string): StepResult => ({ ok: false, error, waiting: false });

export type StepRunner = {
  /** Cheap to call on every board change. It only runs when a step or its input changed. */
  update(nodes: readonly BoardNode[], delay?: number): void;
  stop(): void;
};

/** Keeps the result of every step up to date. Results live in memory and are never part of the board. */
export function createStepRunner(onChange: (results: StepResults) => void): StepRunner {
  let results = NO_RESULTS;
  let cache = new Map<string, Cached>();
  let watched: unknown[] = [];
  let turn = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  async function run(nodes: readonly BoardNode[], mine: number) {
    const next = await runSteps(nodes, cache);
    if (mine !== turn) return;
    cache = next.cache;
    let changed = next.results.size !== results.size;
    for (const [id, result] of next.results) {
      const old = results.get(id);
      if (old && sameResult(old, result)) next.results.set(id, old);
      else changed = true;
    }
    if (!changed) return;
    results = next.results;
    onChange(results);
  }

  return {
    update(nodes, delay = 0) {
      const next = inputsOf(nodes);
      if (next.length === watched.length && next.every((value, index) => value === watched[index])) return;
      watched = next;
      turn += 1;
      const mine = turn;
      clearTimeout(timer);
      timer = setTimeout(() => void run(nodes, mine), delay);
    },
    stop() {
      clearTimeout(timer);
      turn += 1;
      watched = [];
    },
  };
}

function sameResult(a: StepResult, b: StepResult): boolean {
  return a === b || (!a.ok && !b.ok && a.error === b.error);
}

/** Everything a result depends on, so moving nodes around never runs anything. */
function inputsOf(nodes: readonly BoardNode[]): unknown[] {
  const steps = nodes.filter((node) => node.kind === 'step');
  if (steps.length === 0) return [];
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const values: unknown[] = [];
  for (const step of steps) {
    values.push(step.id, step.inputId, step.functionId, step.option);
    const input = byId.get(step.inputId ?? '');
    const note = input?.kind === 'mirror' ? byId.get(input.sourceId) : input;
    if (note?.kind === 'text') values.push(note.id, note.text, Boolean(note.protection), note.presentation, note.language, note.codeLanguage);
    else values.push(note?.id);
  }
  return values;
}

export async function runSteps(nodes: readonly BoardNode[], known: ReadonlyMap<string, Cached> = new Map()): Promise<{ results: Map<string, StepResult>; cache: Map<string, Cached> }> {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const cache = new Map<string, Cached>();
  const started = new Map<string, Promise<StepResult>>();

  function resultOf(step: StepNode): Promise<StepResult> {
    let result = started.get(step.id);
    if (!result) {
      result = compute(step);
      started.set(step.id, result);
    }
    return result;
  }

  async function read(id: string | undefined): Promise<StepResult> {
    const node = byId.get(id ?? '');
    if (node?.kind === 'step') {
      const result = await resultOf(node);
      return result.ok ? result : waiting('Waiting for the step before this one.');
    }
    const note = node?.kind === 'mirror' ? byId.get(node.sourceId) : node;
    if (note?.kind !== 'text') return waiting('Not connected. Drag from a note or another step onto this one.');
    if (note.protection) return failed('A protected note cannot be used in a live step.');
    return { ok: true, text: note.text, look: lookOfNote(note) };
  }

  async function compute(step: StepNode): Promise<StepResult> {
    if (leadsIntoLoop(byId, step.id)) return failed('This step depends on its own result.');
    const input = await read(step.inputId);
    if (!input.ok) return input;
    if (!input.text) return waiting('Waiting for text.');
    if (input.text.length > STEP_TEXT_LIMIT) return failed('This text is too long for a live step.');
    const option = step.option ?? '';
    const old = known.get(step.id);
    if (old && old.input === input.text && old.functionId === step.functionId && old.option === option && sameLook(old.look, input.look)) {
      cache.set(step.id, old);
      return old.result;
    }
    const fn = findFunction(step.functionId);
    if (!fn || fn.live === false) return failed('This version of canvas cannot run this step.');
    const outcome = await runFunction(fn, input.text, option);
    let result: StepResult;
    if (!outcome.ok) result = failed(outcome.error);
    else if (outcome.text.length > STEP_TEXT_LIMIT) result = failed('The result is too long for a live step.');
    else result = { ok: true, text: outcome.text, look: resultLook(input.look, fn.format, outcome.text) };
    cache.set(step.id, { input: input.text, look: input.look, functionId: step.functionId, option, result });
    return result;
  }

  const results = new Map<string, StepResult>();
  for (const node of nodes) if (node.kind === 'step') results.set(node.id, await resultOf(node));
  return { results, cache };
}

function sameLook(a: Look, b: Look): boolean {
  return a.presentation === b.presentation && a.language === b.language && a.codeLanguage === b.codeLanguage;
}

function leadsIntoLoop(byId: ReadonlyMap<string, BoardNode>, start: string): boolean {
  const seen = new Set<string>();
  let id: string | undefined = start;
  while (id !== undefined) {
    if (seen.has(id)) return true;
    seen.add(id);
    const node = byId.get(id);
    id = node?.kind === 'step' ? node.inputId : undefined;
  }
  return false;
}

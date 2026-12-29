import type { BoardNode, StepNode } from '../domain/types';
import { findFunction, runFunction } from './functions';
import { lookOfNote, resultLook, type Look } from './look';

/** Longer text would make every edit slow, and a chain of encoders can double it at each step. */
export const STEP_TEXT_LIMIT = 2_000_000;
/** What all results on a board may hold together, so many large steps cannot fill the memory. */
export const STEP_TOTAL_LIMIT = 20_000_000;
/** How long steps may work before the page gets a turn. */
const SLICE = 12;
const SETTLE_LIMIT = 2000;

type Ready = { ok: true; text: string; look: Look };
/**
 * `waiting` means nothing is wrong with the step itself. While `pending`, `last` is the outdated
 * result. It may only be shown, never copied, saved or sent anywhere.
 */
type NotReady = { ok: false; error: string; waiting: boolean; pending?: true; last?: Ready };
export type StepResult = Ready | NotReady;
export type StepResults = ReadonlyMap<string, StepResult>;

export const NO_RESULTS: StepResults = new Map();

type Cached = { input: string; look: Look; functionId: string; option: string; result: StepResult };

const waiting = (error: string): NotReady => ({ ok: false, error, waiting: true });
const failed = (error: string): NotReady => ({ ok: false, error, waiting: false });
const pending = (last?: Ready): NotReady => ({ ok: false, error: 'This step is still updating. Try again in a moment.', waiting: true, pending: true, ...(last ? { last } : {}) });

export function isPending(result: StepResult | undefined): boolean {
  return result !== undefined && !result.ok && result.pending === true;
}

/** What to draw: the result, or the outdated one while a new one is on its way. */
export function shownResult(result: StepResult | undefined): Ready | null {
  if (!result) return null;
  return result.ok ? result : result.last ?? null;
}

export type StepRunner = {
  /** Marks results that no longer match these nodes right away, and works out new ones after the delay. Cheap when nothing changed. */
  update(nodes: readonly BoardNode[], delay?: number): void;
  results(): StepResults;
  /** Skips the delay and waits for current results. Null when they already are. Gives up after two seconds of constant changes. */
  settle(nodes: () => readonly BoardNode[]): Promise<void> | null;
  stop(): void;
};

/** Keeps the result of every step up to date. Results live in memory and are never part of the board. */
export function createStepRunner(onChange: (results: StepResults) => void): StepRunner {
  let results = NO_RESULTS;
  let cache = new Map<string, Cached>();
  let sources = new Map<string, Source>();
  let latest: readonly BoardNode[] = [];
  let turn = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> = Promise.resolve();
  let stopped = false;

  function publish(next: Map<string, StepResult>) {
    let changed = next.size !== results.size;
    for (const [id, result] of next) {
      const old = results.get(id);
      if (old && sameResult(old, result)) next.set(id, old);
      else changed = true;
    }
    if (!changed) return;
    results = next;
    onChange(results);
  }

  function start() {
    clearTimeout(timer);
    timer = undefined;
    const mine = turn;
    running = runSteps(latest, cache, () => mine === turn).then((next) => {
      if (mine !== turn) return;
      cache = next.cache;
      publish(next.results);
    });
  }

  const unfinished = () => [...results.values()].some(isPending);

  function update(nodes: readonly BoardNode[], delay = 0) {
    if (stopped) return;
    if (nodes !== latest) {
      latest = nodes;
      const next = sourcesOf(nodes);
      const outdated = affected(sources, next);
      const removed = [...sources.keys()].some((id) => !next.has(id));
      sources = next;
      if (outdated.size > 0 || removed) {
        turn += 1;
        const secret = downstream(next, [...next].filter(([, source]) => source.isProtected).map(([id]) => id));
        for (const id of secret) cache.delete(id);
        publish(new Map([...next.keys()].map((id) => {
          const old = results.get(id);
          if (old && !outdated.has(id)) return [id, old];
          return [id, pending(secret.has(id) ? undefined : shownResult(old) ?? undefined)];
        })));
        clearTimeout(timer);
        timer = unfinished() ? setTimeout(start, delay) : undefined;
        return;
      }
    }
    // Typing ended, so there is nothing left to wait for.
    if (timer !== undefined && delay === 0) {
      clearTimeout(timer);
      timer = setTimeout(start, 0);
    }
  }

  return {
    update,
    results: () => results,
    settle(nodes) {
      update(nodes());
      if (stopped || !unfinished()) return null;
      return (async () => {
        const end = Date.now() + SETTLE_LIMIT;
        while (!stopped && unfinished() && Date.now() < end) {
          if (timer !== undefined) start();
          let limit: ReturnType<typeof setTimeout> | undefined;
          await Promise.race([running, new Promise((resolve) => { limit = setTimeout(resolve, end - Date.now()); })]);
          clearTimeout(limit);
          update(nodes());
        }
      })();
    },
    stop() {
      stopped = true;
      clearTimeout(timer);
      turn += 1;
    },
  };
}

function sameResult(a: StepResult, b: StepResult): boolean {
  if (a === b) return true;
  return !a.ok && !b.ok && a.error === b.error && a.last === b.last;
}

/** Everything a result depends on, so moving nodes around never runs anything. */
type Source = { inputId: string | undefined; isProtected: boolean; values: unknown[] };

function sourcesOf(nodes: readonly BoardNode[]): Map<string, Source> {
  const sources = new Map<string, Source>();
  const steps = nodes.filter((node) => node.kind === 'step');
  if (steps.length === 0) return sources;
  const byId = new Map(nodes.map((node) => [node.id, node]));
  for (const step of steps) {
    const input = byId.get(step.inputId ?? '');
    const note = input?.kind === 'mirror' ? byId.get(input.sourceId) : input;
    const isProtected = note?.kind === 'text' && Boolean(note.protection);
    sources.set(step.id, {
      inputId: step.inputId,
      isProtected,
      values: [step.inputId, step.functionId, step.option, note?.id, note?.kind, isProtected, ...(note?.kind === 'text' ? [note.text, note.presentation, note.language, note.codeLanguage] : [])],
    });
  }
  return sources;
}

/** Steps whose result can differ between two boards, including every step that reads one of them. */
export function changedSteps(before: readonly BoardNode[], after: readonly BoardNode[]): Set<string> {
  return affected(sourcesOf(before), sourcesOf(after));
}

function affected(before: ReadonlyMap<string, Source>, after: ReadonlyMap<string, Source>): Set<string> {
  const changed = [...after].filter(([id, { values }]) => {
    const old = before.get(id)?.values;
    return !old || old.length !== values.length || values.some((value, index) => value !== old[index]);
  });
  return downstream(after, changed.map(([id]) => id));
}

function downstream(sources: ReadonlyMap<string, Source>, start: string[]): Set<string> {
  const found = new Set(start);
  if (start.length === 0) return found;
  const readers = new Map<string, string[]>();
  for (const [id, { inputId }] of sources) if (inputId !== undefined) readers.set(inputId, [...(readers.get(inputId) ?? []), id]);
  for (const id of found) for (const reader of readers.get(id) ?? []) found.add(reader);
  return found;
}

/** Lets clicks, typing and drawing go first. Unlike a timer, this is not slowed down in a hidden tab. */
function giveWay(): Promise<void> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });
}

/** Stops early once `isWanted` turns false. The results are incomplete then and must be dropped. */
export async function runSteps(nodes: readonly BoardNode[], known: ReadonlyMap<string, Cached> = new Map(), isWanted: () => boolean = () => true): Promise<{ results: Map<string, StepResult>; cache: Map<string, Cached> }> {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const cache = new Map<string, Cached>();
  const started = new Map<string, Promise<StepResult>>();
  let total = 0;
  let sliceStart = performance.now();

  function resultOf(step: StepNode): Promise<StepResult> {
    let result = started.get(step.id);
    if (!result) {
      result = compute(step).then(withinTotal);
      started.set(step.id, result);
    }
    return result;
  }

  function withinTotal(result: StepResult): StepResult {
    if (!result.ok) return result;
    if (total + result.text.length > STEP_TOTAL_LIMIT) return failed('The live steps on this board hold too much text together.');
    total += result.text.length;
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
    if (input.text.length > STEP_TEXT_LIMIT) return failed('This text is too long for a live step.');
    const option = step.option ?? '';
    const old = known.get(step.id);
    if (old && old.input === input.text && old.functionId === step.functionId && old.option === option && sameLook(old.look, input.look)) {
      cache.set(step.id, old);
      return old.result;
    }
    const fn = findFunction(step.functionId);
    if (!fn || fn.live === false) return failed('This version of canvas cannot run this step.');
    if (performance.now() - sliceStart > SLICE) {
      await giveWay();
      sliceStart = performance.now();
    }
    if (!isWanted()) return pending();
    const outcome = await runFunction(fn, input.text, option, STEP_TEXT_LIMIT);
    const result: StepResult = outcome.ok ? { ok: true, text: outcome.text, look: resultLook(input.look, fn.format, outcome.text) } : failed(outcome.error);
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

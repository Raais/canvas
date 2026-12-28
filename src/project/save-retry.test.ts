import { describe, expect, test } from 'bun:test';
import { createEmptyBoard } from '../domain/board';
import type { Board } from '../domain/types';
import { SaveQueue } from '../persistence/save-queue';

const now = '2026-12-28T12:00:00.000Z';
const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** A stand-in database that refuses the first `failures` writes. */
function flakyDatabase(stored: Board, failures: number, readRevision = stored.revision) {
  const seen = { attempts: 0, written: null as Board | null };
  const database = {
    transaction() {
      seen.attempts += 1;
      const fails = seen.attempts <= failures;
      return {
        objectStore: () => ({
          get: () => Promise.resolve(seen.written ?? { ...stored, revision: readRevision }),
          put: (value: Board) => { if (!fails) seen.written = value; },
          delete: () => undefined,
        }),
        abort() {},
        get done() { return fails ? Promise.reject(new Error('disk full')) : Promise.resolve(); },
      };
    },
  } as unknown as ConstructorParameters<typeof SaveQueue>[0];
  return { database, seen };
}

function queueOn(database: ConstructorParameters<typeof SaveQueue>[0], getBoard: () => Board, delays: number[]) {
  const log: Array<[string, string | undefined]> = [];
  const queue = new SaveQueue(database, getBoard, (status, message) => log.push([status, message]), undefined, delays);
  return { queue, log };
}

describe('save retries', () => {
  test('a failed save is tried again until it lands, and only the first failure speaks', async () => {
    const board = createEmptyBoard(now);
    const { database, seen } = flakyDatabase(board, 2);
    const { queue, log } = queueOn(database, () => board, [5, 5]);
    queue.adopt(board);
    queue.saveNow();
    await wait(80);
    expect(seen.attempts).toBe(3);
    expect(log.filter(([status]) => status === 'error')).toEqual([['error', 'disk full'], ['error', undefined]]);
    expect(log[log.length - 1]?.[0]).toBe('saved');
    expect(queue.hasUnpersisted()).toBe(false);
  });

  test('trying again by hand saves without waiting for the timer', async () => {
    const board = createEmptyBoard(now);
    const { database, seen } = flakyDatabase(board, 1);
    const { queue, log } = queueOn(database, () => board, [60_000]);
    queue.adopt(board);
    queue.saveNow();
    await queue.idle();
    expect(log[log.length - 1]?.[0]).toBe('error');
    queue.retryNow();
    await queue.idle();
    expect(seen.attempts).toBe(2);
    expect(log[log.length - 1]?.[0]).toBe('saved');
  });

  test('a board changed by another tab is never retried', async () => {
    const board = createEmptyBoard(now);
    const { database, seen } = flakyDatabase(board, 0, board.revision + 5);
    const { queue } = queueOn(database, () => board, [5]);
    queue.adopt(board);
    queue.saveNow();
    await wait(60);
    expect(seen.attempts).toBe(1);
    expect(seen.written).toBeNull();
    expect(queue.hasUnsavedEdits()).toBe(true);
  });
});

describe('leaving the page', () => {
  test('waiting work is written at once, and nothing is written when all is saved', async () => {
    let board = createEmptyBoard(now);
    const { database, seen } = flakyDatabase(board, 0);
    const { queue } = queueOn(database, () => board, []);
    queue.adopt(board);
    queue.flushPending();
    await queue.idle();
    expect(seen.attempts).toBe(0);
    board = { ...board, title: 'Changed', revision: board.revision + 1 };
    queue.schedule(60_000);
    queue.flushPending();
    await queue.idle();
    expect(seen.written?.title).toBe('Changed');
    expect(queue.hasUnpersisted()).toBe(false);
  });

  test('an edit is worth a warning and a camera move is not', () => {
    let board = createEmptyBoard(now);
    const { queue } = queueOn(flakyDatabase(board, 0).database, () => board, []);
    queue.adopt(board);
    board = { ...board, viewport: { x: 40, y: 0, zoom: 2 }, revision: board.revision + 1 };
    queue.schedule(60_000);
    expect(queue.hasUnpersisted()).toBe(true);
    expect(queue.hasUnsavedEdits()).toBe(false);
    board = { ...board, title: 'Changed' };
    expect(queue.hasUnsavedEdits()).toBe(true);
    queue.discardPending();
  });
});

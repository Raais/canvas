import { describe, expect, test } from 'bun:test';
import { createEmptyBoard } from '../domain/board';
import type { Board } from '../domain/types';
import { backupReminder, readBackupRecord, recordExport, snoozeBackupReminder } from './backup-reminder';

const DAY = 24 * 60 * 60 * 1000;
const created = Date.parse('2026-11-01T12:00:00.000Z');

function boardWith(count: number, updatedAt: number): Board {
  const board = createEmptyBoard(new Date(created).toISOString());
  const nodes = Array.from({ length: count }, (_, index) => ({ id: `n${index}` })) as unknown as Board['nodes'];
  return { ...board, nodes, updatedAt: new Date(updatedAt).toISOString() };
}

function memoryStorage() {
  const items = new Map<string, string>();
  return {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => { items.set(key, value); },
  };
}

describe('backup reminder', () => {
  test('waits for a board with something in it and two weeks without an export', () => {
    const storage = memoryStorage();
    const now = created + 20 * DAY;
    const board = boardWith(8, now);
    const record = readBackupRecord(storage, board.id);
    expect(backupReminder(board, record, now)).toEqual({ days: null });
    expect(backupReminder(board, record, created + 3 * DAY)).toBeNull();
    expect(backupReminder({ ...board, nodes: board.nodes.slice(0, 2) }, record, now)).toBeNull();
  });

  test('an export quiets it until the board changes and two more weeks pass', () => {
    const storage = memoryStorage();
    const exported = created + 20 * DAY;
    const later = exported + 16 * DAY;
    const board = boardWith(8, exported + DAY);
    recordExport(storage, board.id, exported);
    expect(backupReminder(board, readBackupRecord(storage, board.id), exported + 2 * DAY)).toBeNull();
    expect(backupReminder(board, readBackupRecord(storage, board.id), later)).toEqual({ days: 16 });
    const untouched = { ...board, updatedAt: new Date(exported - DAY).toISOString() };
    expect(backupReminder(untouched, readBackupRecord(storage, board.id), later)).toBeNull();
  });

  test('Later hides it for a week and keeps the export date', () => {
    const storage = memoryStorage();
    const exported = created + DAY;
    const now = exported + 30 * DAY;
    const board = boardWith(8, now);
    recordExport(storage, board.id, exported);
    snoozeBackupReminder(storage, board.id, now);
    expect(backupReminder(board, readBackupRecord(storage, board.id), now + 6 * DAY)).toBeNull();
    expect(backupReminder(board, readBackupRecord(storage, board.id), now + 8 * DAY)).toEqual({ days: 38 });
  });

  test('ignores a damaged record and one for another board', () => {
    const storage = memoryStorage();
    storage.setItem('raais-canvas-backup-v1', '{broken');
    expect(readBackupRecord(storage, 'a').exportedAt).toBeNull();
    recordExport(storage, 'b', created);
    expect(readBackupRecord(storage, 'a').exportedAt).toBeNull();
    expect(readBackupRecord(null, 'a').exportedAt).toBeNull();
  });
});

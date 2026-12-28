import type { Board } from '../domain/types';
import type { PreferenceStorage } from '../ingest/image-optimizer-config';

export const BACKUP_RECORD_KEY = 'raais-canvas-backup-v1';

const DAY = 24 * 60 * 60 * 1000;
/** How long a changed board can go without an export before canvas mentions it. */
export const REMIND_AFTER_DAYS = 14;
export const SNOOZE_DAYS = 7;
const MIN_NODES = 5;

/** `exportedAt` is null when this browser has never exported the board. */
export type BackupRecord = { boardId: string; exportedAt: number | null; snoozedUntil: number };

export type BackupReminder = { days: number | null };

export function readBackupRecord(storage: PreferenceStorage | null, boardId: string): BackupRecord {
  const empty: BackupRecord = { boardId, exportedAt: null, snoozedUntil: 0 };
  try {
    const value: unknown = JSON.parse(storage?.getItem(BACKUP_RECORD_KEY) ?? 'null');
    if (typeof value !== 'object' || value === null) return empty;
    const record = value as Partial<BackupRecord>;
    if (record.boardId !== boardId) return empty;
    return {
      boardId,
      exportedAt: typeof record.exportedAt === 'number' ? record.exportedAt : null,
      snoozedUntil: typeof record.snoozedUntil === 'number' ? record.snoozedUntil : 0,
    };
  } catch {
    return empty;
  }
}

function writeBackupRecord(storage: PreferenceStorage | null, record: BackupRecord): void {
  try {
    storage?.setItem(BACKUP_RECORD_KEY, JSON.stringify(record));
  } catch {
    // Without storage the reminder can come back early, which does no harm.
  }
}

export function recordExport(storage: PreferenceStorage | null, boardId: string, now: number): void {
  writeBackupRecord(storage, { boardId, exportedAt: now, snoozedUntil: 0 });
}

export function snoozeBackupReminder(storage: PreferenceStorage | null, boardId: string, now: number): void {
  writeBackupRecord(storage, { ...readBackupRecord(storage, boardId), snoozedUntil: now + SNOOZE_DAYS * DAY });
}

/** Null when there is nothing worth saying: a small, new, unchanged, or recently exported board. */
export function backupReminder(board: Board, record: BackupRecord, now: number): BackupReminder | null {
  if (board.nodes.length < MIN_NODES || now < record.snoozedUntil) return null;
  const since = record.exportedAt ?? Date.parse(board.createdAt);
  if (!Number.isFinite(since) || now - since < REMIND_AFTER_DAYS * DAY) return null;
  if (record.exportedAt === null) return { days: null };
  if (Date.parse(board.updatedAt) <= record.exportedAt) return null;
  return { days: Math.floor((now - record.exportedAt) / DAY) };
}

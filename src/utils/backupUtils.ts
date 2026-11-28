import { validateRecordValues } from './backupValidation';
import { isDatabaseSnapshot, type DatabaseSnapshot } from './database';
import { syncMatchClock } from './matchClock';

export const MAX_BACKUP_BYTES = 10 * 1024 * 1024;
export interface DatabaseBackup {
  format: 'letty-squash-backup';
  version: 1;
  exportedAt: string;
  data: DatabaseSnapshot;
}

const uniqueIds = (values: { id: string }[]) => new Set(values.map(value => value.id)).size === values.length;

export function validateBackupData(data: unknown): asserts data is DatabaseSnapshot {
  if (!isDatabaseSnapshot(data)) throw new Error('This backup contains missing or invalid data. Nothing was changed.');
  if (![data.players, data.matches, data.competitions, data.folders].every(uniqueIds)) {
    throw new Error('This backup contains duplicate records. Nothing was changed.');
  }
  if (data.activeMatchState && data.matches.some(match => match.id === data.activeMatchState!.match.id)) {
    throw new Error('This backup contains a duplicate active match. Nothing was changed.');
  }
  validateRecordValues(data);
  for (const competition of data.competitions) {
    const fixtures = competition.fixtures ?? [];
    const slots = new Set(fixtures.map(fixture => fixture.slot));
    if (slots.size !== fixtures.length || new Set(competition.participantIds).size !== competition.participantIds.length) {
      throw new Error('This backup contains duplicate competition entries. Nothing was changed.');
    }
    for (const fixture of fixtures) {
      const references = [fixture.player1FromSlot, fixture.player2FromSlot, fixture.player1LoserFromSlot, fixture.player2LoserFromSlot];
      // Letty creates feeder slots before their dependants. Enforcing that ordering also
      // prevents imported cycles from causing unbounded recursive bracket resolution.
      if (references.some(slot => slot !== undefined && (!slots.has(slot) || slot >= fixture.slot))) {
        throw new Error('This backup contains invalid competition links. Nothing was changed.');
      }
    }
  }
}

export const createBackup = (data: DatabaseSnapshot, now = Date.now()): string => {
  validateBackupData(data);
  const snapshot = { ...data, activeMatchState: data.activeMatchState ? syncMatchClock(data.activeMatchState, now) : null };
  return JSON.stringify({ format: 'letty-squash-backup', version: 1, exportedAt: new Date(now).toISOString(), data: snapshot } satisfies DatabaseBackup, null, 2);
};

export const parseBackup = (contents: string): DatabaseBackup => {
  if (new Blob([contents]).size > MAX_BACKUP_BYTES) throw new Error('This backup is too large. The limit is 10 MB.');
  let value: unknown;
  try { value = JSON.parse(contents.replace(/^\uFEFF/, '')); }
  catch { throw new Error('This file is not valid JSON. Choose a Letty backup file.'); }
  if (!value || typeof value !== 'object' || (value as DatabaseBackup).format !== 'letty-squash-backup') {
    throw new Error('This is not a Letty database backup.');
  }
  const backup = value as DatabaseBackup;
  if (backup.version !== 1) throw new Error('This backup version is not supported. Update Letty before importing it.');
  if (typeof backup.exportedAt !== 'string' || !Number.isFinite(Date.parse(backup.exportedAt))) throw new Error('This backup has an invalid date.');
  validateBackupData(backup.data);
  return backup;
};

/** Import preserves the saved score, but does not count the age of a backup as play. */
export const prepareRestoredDatabase = (data: DatabaseSnapshot, now = Date.now()): DatabaseSnapshot => ({
  ...data,
  activeMatchState: data.activeMatchState ? { ...data.activeMatchState, clockUpdatedAt: now,
    isTimerRunning: false, isGameBreakPaused: !!data.activeMatchState.isGameBreakActive } : null,
});

export const downloadBackup = (contents: string, filename = `letty-squash-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`): void => {
  const url = URL.createObjectURL(new Blob([contents], { type: 'application/json' }));
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
};

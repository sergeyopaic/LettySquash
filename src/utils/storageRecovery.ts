import { appStorage } from './demoMode';
import type { StorageLoadIssue } from './storage';
import { downloadBackup } from './backupUtils';

const STORAGE_KEYS = ['letty_squash_database_v1', 'letty_squash_players_v5', 'letty_squash_matches_v7',
  'letty_squash_competitions_v4', 'letty_squash_folders_v1', 'letty_squash_settings_v2', 'letty_squash_active_match_v1'];
interface RecoveryRecord { key: string; raw: string; source: 'current-load' | 'saved-recovery' }

export const getStorageRecoveryRecords = (issues: StorageLoadIssue[] = []): RecoveryRecord[] => {
  const records: RecoveryRecord[] = [];
  const add = (record: RecoveryRecord) => {
    if (!records.some(previous => previous.key === record.key && previous.raw === record.raw)) records.push(record);
  };
  for (const issue of issues) if (issue.raw !== null) add({ key: issue.key, raw: issue.raw, source: 'current-load' });
  for (const key of STORAGE_KEYS) {
    try {
      for (const suffix of ['_recovery', '_recovery_latest']) {
        const raw = appStorage().getItem(key + suffix);
        if (raw !== null) add({ key, raw, source: 'saved-recovery' });
      }
    } catch { /* The current-load copy is still downloadable if storage is blocked. */ }
  }
  return records;
};

export const downloadStorageRecovery = (issues: StorageLoadIssue[] = []): void => {
  const records = getStorageRecoveryRecords(issues);
  if (!records.length) throw new Error('Original records are not accessible in this browser. Keep this tab open and check storage access.');
  const exportedAt = new Date().toISOString();
  downloadBackup(JSON.stringify({ format: 'letty-storage-recovery', version: 1, exportedAt, records }, null, 2),
    `letty-storage-recovery-${exportedAt.replace(/[:.]/g, '-')}.json`);
};

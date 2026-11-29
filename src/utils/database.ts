import type { AppSettings, Competition, Folder, LiveMatchState, Player, SquashMatch } from '../types/squash';
import { INITIAL_COMPETITIONS, INITIAL_FOLDERS, INITIAL_MATCHES, INITIAL_PLAYERS } from '../data/mockData';
import { arrayOf, isCompetition, isFolder, isLiveMatch, isMatch, isPlayer, isSettings, loadFromStorage, type StorageLoadIssue } from './storage';

export interface DatabaseSnapshot {
  originId?: string;
  players: Player[];
  matches: SquashMatch[];
  competitions: Competition[];
  folders: Folder[];
  settings: AppSettings;
  activeMatchState: LiveMatchState | null;
}

export const DATABASE_KEY = 'letty_squash_database_v1';
export const DEFAULT_SETTINGS: AppSettings = {
  showMascotTips: true, quickMatchFormat: 'BEST_OF_3', quickMatchTargetPoints: 11, quickMatchTwoPointGap: true,
};

export const isDatabaseSnapshot = (value: unknown): value is DatabaseSnapshot => {
  if (!value || typeof value !== 'object') return false;
  const data = value as Record<string, unknown>;
  return (data.originId === undefined || (typeof data.originId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.originId)))
    && arrayOf(isPlayer)(data.players) && arrayOf(isMatch)(data.matches)
    && arrayOf(isCompetition)(data.competitions) && arrayOf(isFolder)(data.folders)
    && isSettings(data.settings) && isLiveMatch(data.activeMatchState);
};

interface StoredDatabase { version: 1; data: DatabaseSnapshot }
const isStoredDatabase = (value: unknown): value is StoredDatabase => !!value && typeof value === 'object'
  && (value as StoredDatabase).version === 1 && isDatabaseSnapshot((value as StoredDatabase).data);

/** Old keys remain intact during migration. Only the single snapshot is written now. */
export const loadDatabaseWithDiagnostics = (): { data: DatabaseSnapshot; issues: StorageLoadIssue[] } => {
  const issues: StorageLoadIssue[] = [];
  const read = <T,>(key: string, fallback: T, valid: (value: unknown) => value is T) => loadFromStorage(key, fallback, valid, issue => issues.push(issue));
  const stored = read<StoredDatabase | null>(DATABASE_KEY, null, (value): value is StoredDatabase | null => isStoredDatabase(value));
  if (stored) return { data: stored.data, issues };
  return { issues, data: {
    players: read('letty_squash_players_v5', INITIAL_PLAYERS, arrayOf(isPlayer)),
    matches: read('letty_squash_matches_v7', INITIAL_MATCHES, arrayOf(isMatch)),
    competitions: read('letty_squash_competitions_v4', INITIAL_COMPETITIONS, arrayOf(isCompetition)),
    folders: read('letty_squash_folders_v1', INITIAL_FOLDERS, arrayOf(isFolder)),
    settings: read('letty_squash_settings_v2', DEFAULT_SETTINGS, isSettings),
    activeMatchState: read<LiveMatchState | null>('letty_squash_active_match_v1', null, isLiveMatch),
  } };
};

export const loadDatabase = (): DatabaseSnapshot => loadDatabaseWithDiagnostics().data;

/** setItem replaces one value atomically; a quota failure cannot leave half a restore. */
export const saveDatabase = (data: DatabaseSnapshot): void => {
  localStorage.setItem(DATABASE_KEY, JSON.stringify({ version: 1, data } satisfies StoredDatabase));
};

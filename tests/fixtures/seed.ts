import { DEFAULT_SETTINGS, DATABASE_KEY, type DatabaseSnapshot } from '../../src/utils/database';
import { INITIAL_COMPETITIONS, INITIAL_FOLDERS, INITIAL_MATCHES, INITIAL_PLAYERS } from './demoData';

export const demoSnapshot = (): DatabaseSnapshot => structuredClone({
  players: INITIAL_PLAYERS, matches: INITIAL_MATCHES, competitions: INITIAL_COMPETITIONS, folders: INITIAL_FOLDERS,
  settings: DEFAULT_SETTINGS, activeMatchState: null,
});
export const demoStorage = () => ({ key: DATABASE_KEY, value: JSON.stringify({ version: 1, data: demoSnapshot() }) });

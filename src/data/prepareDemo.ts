import { DATABASE_KEY, DEFAULT_SETTINGS, saveDatabase } from '../utils/database';
import { appStorage } from '../utils/demoMode';
import { INITIAL_COMPETITIONS, INITIAL_FOLDERS, INITIAL_MATCHES, INITIAL_PLAYERS } from './demoData';

/** Fills an empty demo with the samples. A reload keeps what the visitor has already done. */
export const prepareDemo = (): void => {
  if (appStorage().getItem(DATABASE_KEY) !== null) return;
  saveDatabase({
    players: INITIAL_PLAYERS, matches: INITIAL_MATCHES, competitions: INITIAL_COMPETITIONS, folders: INITIAL_FOLDERS,
    settings: DEFAULT_SETTINGS, activeMatchState: null,
  });
};

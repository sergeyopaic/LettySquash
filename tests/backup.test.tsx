import React from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SquashProvider, useSquash } from '../src/context/SquashContext';
import { DATABASE_KEY, DEFAULT_SETTINGS, loadDatabase, saveDatabase, type DatabaseSnapshot } from '../src/utils/database';
import { createBackup, parseBackup, prepareRestoredDatabase } from '../src/utils/backupUtils';
import { INITIAL_COMPETITIONS, INITIAL_FOLDERS, INITIAL_MATCHES, INITIAL_PLAYERS } from '../src/data/mockData';
vi.mock('canvas-confetti', () => ({ default: vi.fn() }));

const wrapper = ({ children }: { children: React.ReactNode }) => <SquashProvider>{children}</SquashProvider>;
const data = (): DatabaseSnapshot => structuredClone({ players: INITIAL_PLAYERS, matches: INITIAL_MATCHES,
  competitions: INITIAL_COMPETITIONS, folders: INITIAL_FOLDERS, settings: DEFAULT_SETTINGS, activeMatchState: null });
beforeEach(() => { localStorage.clear(); vi.useFakeTimers(); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('database backup', () => {
  it('round-trips every data category including player notes and tournament fixtures', () => {
    const snapshot = data();
    snapshot.players[0].notes = 'Important club notes';
    expect(parseBackup(createBackup(snapshot)).data).toEqual(snapshot);
  });
  it('accepts a UTF-8 BOM added by file tools', () => {
    expect(parseBackup('\uFEFF' + createBackup(data())).version).toBe(1);
  });
  it.each(['{broken', 'null', '{}', '[]', '{"format":"another-app"}'])('rejects invalid or unrelated files: %s', contents => {
    expect(() => parseBackup(contents)).toThrow();
  });
  it('rejects future backup versions without guessing a migration', () => {
    const backup = JSON.parse(createBackup(data()));
    backup.version = 2;
    expect(() => parseBackup(JSON.stringify(backup))).toThrow(/version/);
  });
  it('rejects duplicate IDs and recursive bracket feeders', () => {
    const backup = JSON.parse(createBackup(data()));
    backup.data.players.push(backup.data.players[0]);
    expect(() => parseBackup(JSON.stringify(backup))).toThrow(/duplicate/);
    backup.data.players.pop();
    backup.data.competitions[0].fixtures = [{ slot: 1, player1Id: '', player2Id: '', player1FromSlot: 1 }];
    expect(() => parseBackup(JSON.stringify(backup))).toThrow(/links/);
  });
  it('rejects invalid optional fields that components would otherwise render or use', () => {
    const backup = JSON.parse(createBackup(data()));
    backup.data.players[0].nickname = { unsafe: true };
    expect(() => parseBackup(JSON.stringify(backup))).toThrow(/invalid data/);
  });
  it('migrates old separate keys and prefers the new complete snapshot afterward', () => {
    localStorage.setItem('letty_squash_players_v5', JSON.stringify(INITIAL_PLAYERS.slice(0, 2)));
    const migrated = loadDatabase();
    expect(migrated.players).toHaveLength(2);
    saveDatabase(migrated);
    localStorage.setItem('letty_squash_players_v5', JSON.stringify(INITIAL_PLAYERS));
    expect(loadDatabase().players).toHaveLength(2);
    expect(localStorage.getItem('letty_squash_players_v5')).toBeTruthy();
  });
  it('rejects a corrupted complete snapshot and retains the raw recovery copy', () => {
    localStorage.setItem(DATABASE_KEY, '{broken');
    expect(loadDatabase().players).toHaveLength(INITIAL_PLAYERS.length);
    expect(localStorage.getItem(`${DATABASE_KEY}_recovery`)).toBe('{broken');
  });
  it('restores all categories and keeps the replacement across reload', () => {
    const { result, unmount } = renderHook(() => useSquash(), { wrapper });
    const snapshot = data();
    snapshot.players = snapshot.players.slice(0, 2);
    snapshot.matches = [];
    snapshot.competitions = [];
    snapshot.folders = [];
    snapshot.settings.quickMatchTargetPoints = 15;
    act(() => result.current.restoreDatabaseBackup(createBackup(snapshot)));
    expect(result.current.players).toHaveLength(2);
    expect(result.current.matches).toEqual([]);
    expect(result.current.competitions).toEqual([]);
    expect(result.current.folders).toEqual([]);
    expect(result.current.settings.quickMatchTargetPoints).toBe(15);
    unmount();
    const restored = renderHook(() => useSquash(), { wrapper });
    expect(restored.result.current.players).toHaveLength(2);
    expect(restored.result.current.matches).toEqual([]);
  });
  it('leaves disk and live state unchanged when storage rejects a restore', () => {
    const { result } = renderHook(() => useSquash(), { wrapper });
    const before = localStorage.getItem(DATABASE_KEY);
    const oldPlayers = result.current.players;
    const snapshot = data(); snapshot.players = [];
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Full', 'QuotaExceededError'); });
    expect(() => act(() => result.current.restoreDatabaseBackup(createBackup(snapshot)))).toThrow(/Nothing was changed/);
    expect(result.current.players).toEqual(oldPlayers);
    expect(localStorage.getItem(DATABASE_KEY)).toBe(before);
  });
  it('settles elapsed time on export, then restores the active match paused with working Undo', () => {
    const { result } = renderHook(() => useSquash(), { wrapper });
    const [p1, p2] = result.current.players;
    act(() => result.current.startMatch(p1.id, p2.id, 'BEST_OF_3', 'FRIENDLY', p1.id, 'L'));
    act(() => result.current.recordPoint(p2.id));
    vi.setSystemTime(Date.now() + 93000);
    const backup = result.current.exportDatabaseBackup();
    expect(parseBackup(backup).data.activeMatchState!.timerSeconds).toBe(93);
    vi.setSystemTime(Date.now() + 7 * 86400000);
    act(() => result.current.restoreDatabaseBackup(backup));
    expect(result.current.activeMatchState).toMatchObject({ p2CurrentScore: 1, timerSeconds: 93, isTimerRunning: false });
    act(() => vi.advanceTimersByTime(5000));
    expect(result.current.activeMatchState!.timerSeconds).toBe(93);
    act(() => result.current.undoLastAction());
    expect(result.current.activeMatchState!.p2CurrentScore).toBe(0);
    expect(result.current.activeMatchState!.isTimerRunning).toBe(false);
  });
  it('pauses a restored break as well as the game clock', () => {
    const { result } = renderHook(() => useSquash(), { wrapper });
    const [p1, p2] = result.current.players;
    act(() => result.current.startMatch(p1.id, p2.id, 'BEST_OF_3', 'FRIENDLY', p1.id, 'R'));
    for (let i = 0; i < 11; i++) act(() => result.current.recordPoint(p1.id));
    act(() => result.current.proceedToGameBreak());
    const prepared = prepareRestoredDatabase(parseBackup(result.current.exportDatabaseBackup()).data);
    expect(prepared.activeMatchState).toMatchObject({ isGameBreakActive: true, isGameBreakPaused: true, isTimerRunning: false });
  });
});


describe('backup record consistency', () => {
  const parseChanged = (change: (snapshot: DatabaseSnapshot) => void) => {
    const snapshot = data(); change(snapshot);
    return () => parseBackup(JSON.stringify({ format: 'letty-squash-backup', version: 1, exportedAt: new Date().toISOString(), data: snapshot }));
  };
  it.each<[string, (snapshot: DatabaseSnapshot) => void]>([
    ['fractional target', value => { value.settings.quickMatchTargetPoints = 11.5; }],
    ['blank player ID', value => { value.players[0].id = ' '; }],
    ['blank name', value => { value.players[0].name = ' '; }],
    ['invalid date', value => { value.players[0].createdAt = 'not-a-date'; }],
    ['fractional player stats', value => { value.players[0].wins = 0.25; }],
    ['foreign match winner', value => { value.matches[0].winnerId = 'stranger'; }],
    ['foreign game winner', value => { value.matches[0].games[0].winnerId = 'stranger'; }],
    ['inconsistent game totals', value => { value.matches[0].p1GamesWon = 0; }],
    ['fractional score', value => { value.matches[0].games[0].p1Score = 10.5; }],
    ['out of order games', value => { value.matches[0].games[0].gameNumber = 2; }],
    ['foreign scorer', value => { value.matches[0].pointLog![0].scoringPlayerId = 'stranger'; }],
    ['foreign initial server', value => { value.matches[0].initialServerId = 'stranger'; }],
    ['fractional fixture slot', value => { value.matches[0].fixtureSlot = 1.5; }],
    ['immediate handicap winner', value => { value.matches[0].p1HandicapStart = value.matches[0].targetPoints; }],
    ['fractional feeder slot', value => { value.competitions[0].fixtures = [{ slot: 2, player1Id: '', player2Id: '', player1FromSlot: 1.5 }]; }],
  ])('rejects %s before restore', (_label, change) => {
    expect(parseChanged(change)).toThrow(/inconsistent/);
  });
  it('preserves historical snapshots and long names after a player is removed from the roster', () => {
    const snapshot = data(); snapshot.players = [];
    snapshot.matches[0].player1.name = 'Historical player with a name longer than the current form limit';
    expect(parseBackup(createBackup(snapshot)).data.matches).toEqual(snapshot.matches);
  });
  it('preserves partial and drawn historical Save & Exit results from older releases', () => {
    const snapshot = data(); const match = snapshot.matches[0];
    match.games = match.games.slice(0, 2); match.p1GamesWon = 1; match.p2GamesWon = 1; delete match.winnerId;
    expect(parseBackup(createBackup(snapshot)).data.matches[0].winnerId).toBeUndefined();
    match.games = match.games.slice(0, 1); match.p2GamesWon = 0; match.winnerId = match.player1.id;
    expect(parseBackup(createBackup(snapshot)).data.matches[0].p1GamesWon).toBe(1);
  });
  it('round-trips every engine lifecycle stage including decisions, interval, completion and Undo', () => {
    const { result } = renderHook(() => useSquash(), { wrapper });
    const [p1, p2] = result.current.players;
    act(() => result.current.startMatch(p1.id, p2.id, 'BEST_OF_3', 'FRIENDLY', p1.id, 'R'));
    const check = () => expect(parseBackup(result.current.exportDatabaseBackup()).data.activeMatchState).not.toBeNull();
    check();
    act(() => result.current.recordDecision(p2.id, 'YES_LET')); check();
    act(() => result.current.recordDecision(p2.id, 'STROKE')); check();
    act(() => result.current.recordDecision(p2.id, 'NO_LET')); check();
    for (let i = 0; i < 3; i++) { act(() => result.current.undoLastAction()); check(); }
    for (let i = 0; i < 11; i++) act(() => result.current.recordPoint(p1.id));
    check(); act(() => result.current.proceedToGameBreak()); check();
    act(() => result.current.skipGameBreak()); check();
    for (let i = 0; i < 11; i++) act(() => result.current.recordPoint(p1.id));
    check(); act(() => result.current.undoLastAction()); check();
  });
  it.each(['blocked winner dialog', 'wrong live game', 'foreign undo server', 'fractional undo score', 'foreign decision player'])(
    'rejects unusable active state: %s', kind => {
      const { result } = renderHook(() => useSquash(), { wrapper });
      const [p1, p2] = result.current.players;
      act(() => result.current.startMatch(p1.id, p2.id, 'BEST_OF_3', 'FRIENDLY', p1.id, 'R'));
      act(() => result.current.recordPoint(p1.id));
      act(() => result.current.recordDecision(p2.id, 'YES_LET'));
      const backup = JSON.parse(result.current.exportDatabaseBackup());
      const live = backup.data.activeMatchState;
      if (kind === 'blocked winner dialog') { live.isGameWonModalOpen = true; live.lastGameWon = null; }
      if (kind === 'wrong live game') live.currentGameIndex = 3;
      if (kind === 'foreign undo server') live.history[0].serverId = 'stranger';
      if (kind === 'fractional undo score') live.history[0].p1Score = 0.5;
      if (kind === 'foreign decision player') live.match.decisions[0].requestingPlayerId = 'stranger';
      const before = localStorage.getItem(DATABASE_KEY);
      expect(() => act(() => result.current.restoreDatabaseBackup(JSON.stringify(backup)))).toThrow(/inconsistent/);
      expect(localStorage.getItem(DATABASE_KEY)).toBe(before);
    });
});


describe('damaged database protection', () => {
  it('does not overwrite unreadable saved data until fallback is explicitly accepted', () => {
    const raw = '{damaged original'; localStorage.setItem(DATABASE_KEY, raw);
    const { result } = renderHook(() => useSquash(), { wrapper });
    expect(result.current.savedDataNeedsReview).toBe(true);
    expect(result.current.loadIssues).toEqual([{ key: DATABASE_KEY, raw }]);
    act(() => result.current.addPlayer('Pending player'));
    act(() => result.current.retrySave());
    expect(localStorage.getItem(DATABASE_KEY)).toBe(raw);
    act(() => result.current.acceptFallbackData());
    expect(result.current.savedDataNeedsReview).toBe(false);
    expect(JSON.parse(localStorage.getItem(DATABASE_KEY)!).data.players[0].name).toBe('Pending player');
    expect(localStorage.getItem(`${DATABASE_KEY}_recovery`)).toBe(raw);
  });
  it('protects newer database versions from automatic downgrade writes', () => {
    const future = JSON.stringify({ version: 99, data: { futureField: 'preserve me' } });
    localStorage.setItem(DATABASE_KEY, future);
    const { result } = renderHook(() => useSquash(), { wrapper });
    expect(result.current.savedDataNeedsReview).toBe(true);
    expect(localStorage.getItem(DATABASE_KEY)).toBe(future);
    expect(localStorage.getItem(`${DATABASE_KEY}_recovery`)).toBe(future);
  });
  it('an explicitly confirmed restore resolves recovery mode without accepting fallback', () => {
    localStorage.setItem(DATABASE_KEY, '{broken');
    const { result } = renderHook(() => useSquash(), { wrapper });
    const snapshot = data(); snapshot.players = snapshot.players.slice(0, 2); snapshot.matches = []; snapshot.competitions = [];
    act(() => result.current.restoreDatabaseBackup(createBackup(snapshot)));
    expect(result.current.savedDataNeedsReview).toBe(false);
    expect(result.current.players).toHaveLength(2);
    expect(loadDatabase()).toEqual({ ...snapshot, originId: expect.any(String) });
    expect(localStorage.getItem(`${DATABASE_KEY}_recovery`)).toBe('{broken');
  });
  it('keeps the first and latest damaged versions when recovery already existed', () => {
    localStorage.setItem(`${DATABASE_KEY}_recovery`, '{first damaged');
    localStorage.setItem(DATABASE_KEY, '{latest damaged');
    const { result } = renderHook(() => useSquash(), { wrapper });
    act(() => result.current.acceptFallbackData());
    expect(localStorage.getItem(`${DATABASE_KEY}_recovery`)).toBe('{first damaged');
    expect(localStorage.getItem(`${DATABASE_KEY}_recovery_latest`)).toBe('{latest damaged');
  });
  it('retains the current raw value in memory if a recovery copy cannot be written', () => {
    localStorage.setItem(DATABASE_KEY, '{broken');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Full', 'QuotaExceededError'); });
    const { result } = renderHook(() => useSquash(), { wrapper });
    expect(result.current.loadIssues[0].raw).toBe('{broken');
    expect(result.current.savedDataNeedsReview).toBe(true);
    expect(localStorage.getItem(DATABASE_KEY)).toBe('{broken');
  });
});


it('rejects a backup that contains the active match again in saved history', () => {
  const { result } = renderHook(() => useSquash(), { wrapper }); const [p1, p2] = result.current.players;
  act(() => result.current.startMatch(p1.id, p2.id, 'SINGLE_GAME', 'FRIENDLY', p1.id, 'R'));
  const snapshot = data(); snapshot.activeMatchState = result.current.activeMatchState;
  snapshot.matches.push(snapshot.activeMatchState!.match);
  expect(() => createBackup(snapshot)).toThrow(/duplicate active match/);
});

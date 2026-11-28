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

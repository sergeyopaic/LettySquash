import React from 'react';
import { act, cleanup, render, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SquashProvider, useSquash } from '../src/context/SquashContext';
import { INITIAL_MATCHES, INITIAL_PLAYERS, INITIAL_COMPETITIONS, INITIAL_FOLDERS } from './fixtures/demoData';
import { arrayOf, isMatch, isCompetition, isFolder, loadFromStorage, isPlayer } from '../src/utils/storage';
import { LettyBanner } from '../src/components/LettyBanner';

const wrapper = ({ children }: { children: React.ReactNode }) => <SquashProvider>{children}</SquashProvider>;
beforeEach(() => { localStorage.clear(); vi.spyOn(console, 'warn').mockImplementation(() => {}); });
afterEach(cleanup);

it.each(['{broken', 'null', '{}', '[null]', '[{}]', '"text"', '42'])('recovers roster from invalid saved value %s without losing the raw value', value => {
  localStorage.setItem('letty_squash_players_v5', value);
  const { result } = renderHook(() => useSquash(), { wrapper });
  expect(result.current.players).toEqual([]);
  expect(localStorage.getItem('letty_squash_players_v5_recovery')).toBe(value);
});

it.each(['{}', '[]', '{"match":{}}', '{"match":null}'])('ignores invalid live state %s', value => {
  localStorage.setItem('letty_squash_active_match_v1', value);
  const { result } = renderHook(() => useSquash(), { wrapper });
  expect(result.current.activeMatchState).toBeNull();
});

it('starts a new installation with no sample records', () => {
  const { result } = renderHook(() => useSquash(), { wrapper });
  expect([result.current.players, result.current.matches, result.current.competitions, result.current.folders]).toEqual([[], [], [], []]);
});

it('accepts existing demo records without migration or deletion', () => {
  expect(arrayOf(isMatch)(INITIAL_MATCHES)).toBe(true);
  expect(arrayOf(isPlayer)(INITIAL_PLAYERS)).toBe(true);
  expect(arrayOf(isCompetition)(INITIAL_COMPETITIONS)).toBe(true);
  expect(arrayOf(isFolder)(INITIAL_FOLDERS)).toBe(true);
});

it('keeps the first recovery copy when invalid data is loaded again', () => {
  localStorage.setItem('roster_recovery', 'original damaged data');
  localStorage.setItem('roster', '{}');
  expect(loadFromStorage('roster', INITIAL_PLAYERS, arrayOf(isPlayer))).toEqual(INITIAL_PLAYERS);
  expect(localStorage.getItem('roster_recovery')).toBe('original damaged data');
});

it('can render the provider and live banner when the browser blocks storage', () => {
  vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => { throw new DOMException('Blocked', 'SecurityError'); });
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Blocked', 'SecurityError'); });
  const view = render(<SquashProvider><LettyBanner variant="match" customMessage="Still running" /></SquashProvider>);
  expect(view.getByText('Still running')).toBeTruthy();
});


it('reports failed ordinary writes, retains live changes and retries the latest snapshot', () => {
  const { result } = renderHook(() => useSquash(), { wrapper });
  const before = localStorage.getItem('letty_squash_database_v1');
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('Full', 'QuotaExceededError'); });
  act(() => result.current.addPlayer('Unsaved Referee'));
  expect(result.current.hasStorageError).toBe(true);
  expect(result.current.players[0].name).toBe('Unsaved Referee');
  expect(localStorage.getItem('letty_squash_database_v1')).toBe(before);
  const leaving = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(leaving);
  expect(leaving.defaultPrevented).toBe(true);
  write.mockRestore();
  act(() => result.current.retrySave());
  expect(result.current.hasStorageError).toBe(false);
  expect(JSON.parse(localStorage.getItem('letty_squash_database_v1')!).data.players[0].name).toBe('Unsaved Referee');
  const safeToLeave = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(safeToLeave);
  expect(safeToLeave.defaultPrevented).toBe(false);
});

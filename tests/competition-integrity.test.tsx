import React from 'react';
import { cleanup, render, act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { hasPlayedDependentFixture } from '../src/utils/competitionIntegrity';
import { INITIAL_PLAYERS } from '../src/data/mockData';
import { SquashProvider, useSquash } from '../src/context/SquashContext';
import { CompetitionDetailModal } from '../src/components/CompetitionDetailModal';
import { DEFAULT_SETTINGS, saveDatabase } from '../src/utils/database';
import type { Competition, CompetitionFixture, SquashMatch } from '../src/types/squash';
vi.mock('canvas-confetti', () => ({ default: vi.fn() }));
const [p1, p2] = INITIAL_PLAYERS;
const result = (slot: number): SquashMatch => ({ id: `result-${slot}`, date: '2026-11-28T00:00:00Z', player1: p1, player2: p2,
  p1GamesWon: 1, p2GamesWon: 0, games: [{ gameNumber: 1, p1Score: 11, p2Score: 0, winnerId: p1.id, durationSeconds: 10 }],
  decisions: [], matchFormat: 'SINGLE_GAME', matchType: 'TOURNAMENT', targetPoints: 11, status: 'COMPLETED', winnerId: p1.id,
  totalDurationSeconds: 10, competitionId: 'integrity', fixtureSlot: slot });
const competition = (fixtures: CompetitionFixture[]): Competition => ({ id: 'integrity', name: 'Integrity bracket', format: 'SINGLE_ELIMINATION',
  status: 'ACTIVE', participantIds: [p1.id, p2.id], createdAt: '2026-11-28T00:00:00Z', fixtures });
const fixture = (slot: number, from?: number): CompetitionFixture => ({ slot, player1Id: '', player2Id: '', player1FromSlot: from });
beforeEach(() => localStorage.clear()); afterEach(cleanup);

it('protects transitive winner feeders and allows unrelated results', () => {
  const bracket = competition([fixture(1), fixture(2), fixture(3, 1), fixture(4, 3)]);
  expect(hasPlayedDependentFixture(result(1), bracket, [result(1), result(4)])).toBe(true);
  expect(hasPlayedDependentFixture(result(1), bracket, [result(1), result(2)])).toBe(false);
});
it('protects losers-bracket feeders', () => {
  const bracket = competition([fixture(1), { ...fixture(2), player1LoserFromSlot: 1 }]);
  expect(hasPlayedDependentFixture(result(1), bracket, [result(1), result(2)])).toBe(true);
});
it('protects group standings once the corresponding qualifier has played knockout', () => {
  const bracket = competition([{ ...fixture(1), stage: 'GROUP', groupIndex: 0 },
    { ...fixture(2), stage: 'KNOCKOUT', player1GroupIndex: 0, player1GroupRank: 1 },
    { ...fixture(3), stage: 'KNOCKOUT', player1GroupIndex: 1, player1GroupRank: 1 }]);
  bracket.format = 'GROUPS_PLAYOFF';
  expect(hasPlayedDependentFixture(result(1), bracket, [result(1), result(2)])).toBe(true);
  expect(hasPlayedDependentFixture(result(1), bracket, [result(1), result(3)])).toBe(false);
});
it('terminates even if an old local fixture graph is cyclic', () => {
  expect(hasPlayedDependentFixture(result(1), competition([fixture(1, 2), fixture(2, 1)]), [result(1), result(2)])).toBe(true);
});
it('blocks deleting a feeder through the data API until dependent results are removed', () => {
  vi.spyOn(window, 'alert').mockImplementation(() => {});
  const bracket = competition([fixture(1), fixture(2, 1)]);
  saveDatabase({ players: [p1, p2], matches: [result(1), result(2)], competitions: [bracket], folders: [], settings: DEFAULT_SETTINGS, activeMatchState: null });
  const { result: hook } = renderHook(() => useSquash(), { wrapper: ({ children }) => <SquashProvider>{children}</SquashProvider> });
  act(() => hook.current.deleteMatch('result-1'));
  expect(hook.current.matches).toHaveLength(2);
  act(() => hook.current.deleteMatch('result-2'));
  act(() => hook.current.deleteMatch('result-1'));
  expect(hook.current.matches).toHaveLength(0);
});
it('shows archived fixture names from historical snapshots after roster removal', () => {
  const bracket = competition([{ slot: 1, player1Id: p1.id, player2Id: p2.id }]);
  bracket.format = 'LEAGUE'; bracket.status = 'COMPLETED';
  saveDatabase({ players: [p2], matches: [result(1)], competitions: [bracket], folders: [], settings: DEFAULT_SETTINGS, activeMatchState: null });
  const view = render(<SquashProvider><CompetitionDetailModal competitionId={bracket.id} onClose={() => {}} /></SquashProvider>);
  expect(view.getAllByText(p1.name).length).toBeGreaterThan(0);
});

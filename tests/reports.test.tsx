import React from 'react';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { INITIAL_MATCHES } from '../src/data/mockData';
import { getEarnedGamePoints, getMatchPointCount, getMatchRallyCount } from '../src/utils/matchUtils';
import { calculateGameRallyRibbon } from '../src/utils/rallyStatsUtils';
import { SquashProvider } from '../src/context/SquashContext';
import { MatchDetailModal } from '../src/components/MatchDetailModal';
import type { SquashMatch } from '../src/types/squash';

const match = (): SquashMatch => {
  const original = structuredClone(INITIAL_MATCHES[0]);
  return { ...original, p1HandicapStart: 3, p2HandicapStart: 0, p1GamesWon: 1, p2GamesWon: 0,
    matchFormat: 'SINGLE_GAME', winnerId: original.player1.id,
    games: [{ gameNumber: 1, p1Score: 11, p2Score: 0, winnerId: original.player1.id, durationSeconds: 60 }],
    decisions: [], pointLog: Array.from({ length: 8 }, (_, i) => ({ gameIndex: 1, scoringPlayerId: original.player1.id,
      p1Score: i + 4, p2Score: 0, isHandout: false, timestamp: original.date })) };
};
const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
beforeEach(() => localStorage.clear());
afterEach(() => { cleanup(); if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard); else Reflect.deleteProperty(navigator, 'clipboard'); });

describe('handicap match reports', () => {
  it('counts earned points separately from the starting handicap', () => {
    const m = match();
    expect(getEarnedGamePoints(m, m.games[0])).toEqual({ p1: 8, p2: 0 });
    expect(getMatchPointCount(m)).toBe(8);
    expect(getMatchRallyCount(m)).toBe(8);
  });
  it('counts lets as replays without double-counting strokes as extra rallies', () => {
    const m = match();
    m.decisions = ['YES_LET', 'YES_LET', 'STROKE', 'NO_LET'].map((decision, i) => ({
      id: String(i), timestamp: m.date, gameIndex: 1, requestingPlayerId: m.player1.id,
      decision: decision as 'YES_LET' | 'STROKE' | 'NO_LET', p1Score: 3, p2Score: 0,
    }));
    expect(getMatchRallyCount(m)).toBe(10);
    expect(getMatchPointCount(m)).toBe(8);
  });
  it('uses actual absolute scores in the real rally log and excludes handicap from streaks', () => {
    const ribbon = calculateGameRallyRibbon(match(), 1, true);
    expect(ribbon.isEstimated).toBe(false);
    expect(ribbon.rallies).toHaveLength(8);
    expect(ribbon.rallies[0].winnerScore).toBe(4);
    expect(ribbon.rallies.at(-1)).toMatchObject({ winnerScore: 11, loserScore: 0, isGameBall: true });
    expect(ribbon.winnerMaxStreak).toBe(8);
  });
  it('starts an estimated ribbon at the handicap rather than inventing extra rallies', () => {
    const m = match(); delete m.pointLog;
    const ribbon = calculateGameRallyRibbon(m, 1, true);
    expect(ribbon.isEstimated).toBe(true);
    expect(ribbon.rallies).toHaveLength(8);
    expect(ribbon.rallies.at(-1)?.winnerScore).toBe(11);
  });
  it('keeps the correct orientation when player 2 won the match', () => {
    const ribbon = calculateGameRallyRibbon(match(), 1, false);
    expect(ribbon.rallies[0]).toMatchObject({ winnerScore: 0, loserScore: 4, scorer: 'LOSER' });
  });
  it('does not simulate an unbounded ribbon from corrupt huge scores', () => {
    const m = match(); delete m.pointLog; m.games[0].p1Score = 1e12;
    expect(calculateGameRallyRibbon(m, 1, true).rallies).toEqual([]);
  });
});

describe('copy summary', () => {
  it('shows Copied only after a successful clipboard write', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    const view = render(<SquashProvider><MatchDetailModal match={match()} onClose={() => {}} /></SquashProvider>);
    fireEvent.click(view.getByRole('button', { name: 'Copy Summary', exact: true }));
    await view.findByRole('button', { name: 'Copied!', exact: true });
    expect(writeText).toHaveBeenCalledWith(expect.stringContaining('Rallies: 8'));
  });
  it('offers selectable text after a clipboard permission rejection', async () => {
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: vi.fn().mockRejectedValue(new Error('Denied')) } });
    const view = render(<SquashProvider><MatchDetailModal match={match()} onClose={() => {}} /></SquashProvider>);
    fireEvent.click(view.getByRole('button', { name: 'Copy Summary', exact: true }));
    await view.findByRole('alert');
    expect((view.getByRole('textbox', { name: 'Match summary text' }) as HTMLTextAreaElement).value).toContain('Rallies: 8');
    expect(view.queryByRole('button', { name: 'Copied!', exact: true })).toBeNull();
  });
});

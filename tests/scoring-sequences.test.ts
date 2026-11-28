import { describe, expect, it } from 'vitest';
import { INITIAL_PLAYERS } from '../src/data/mockData';
import type { LiveMatchState, MatchFormat, DecisionType } from '../src/types/squash';
import { applyPoint, applyDecision, applyUndo, resetGame, restartMatch, GAME_BREAK_SECONDS } from '../src/utils/scoringEngine';
import { updateClockedMatch } from '../src/utils/matchClock';
import { createBackup, parseBackup } from '../src/utils/backupUtils';
import { DEFAULT_SETTINGS } from '../src/utils/database';

const [p1, p2] = INITIAL_PLAYERS;
describe('reproducible mixed scoring sequences', () => {
  it.each(Array.from({ length: 24 }, (_, index) => index + 1))('keeps a restorable state through 250 actions (seed %i)', seed => {
    let randomState = seed;
    const random = (max: number) => { randomState = (Math.imul(randomState, 1664525) + 1013904223) >>> 0; return randomState % max; };
    const target = [11, 15, 1, 7][seed % 4];
    const format: MatchFormat = (['BEST_OF_5', 'BEST_OF_3', 'SINGLE_GAME'] as const)[seed % 3];
    const p1Start = random(target); const p2Start = random(target);
    let now = Date.parse('2026-11-28T00:00:00Z');
    let state: LiveMatchState = {
      match: { id: `sequence-${seed}`, date: new Date(now).toISOString(), player1: p1, player2: p2,
        p1GamesWon: 0, p2GamesWon: 0, games: [], decisions: [], matchFormat: format, matchType: 'FRIENDLY',
        targetPoints: target, twoPointGap: seed % 2 === 0, p1HandicapStart: p1Start, p2HandicapStart: p2Start,
        initialServerId: p2.id, initialServeSide: 'L', status: 'IN_PROGRESS', totalDurationSeconds: 0 },
      currentGameIndex: 1, p1CurrentScore: p1Start, p2CurrentScore: p2Start, currentServerId: p2.id, currentServeSide: 'L',
      timerSeconds: 0, clockUpdatedAt: now, isPaused: false, isTimerRunning: true, history: [], decisions: [], pointLog: [],
    };
    for (let step = 0; step < 250; step++) {
      // Include callback suspension and a backwards system-clock adjustment.
      now += step % 37 === 0 ? 300000 : step % 53 === 0 ? -30000 : random(5000);
      state = updateClockedMatch(state, current => {
        const value = current!; const action = random(100);
        if (value.match.status === 'COMPLETED') return action < 50 ? applyUndo(value) : restartMatch(value);
        if (value.isGameWonModalOpen) return action < 20 ? applyUndo(value) : { ...value,
          isGameWonModalOpen: false, isGameBreakActive: true, isGameBreakPaused: false, gameBreakTimerSeconds: GAME_BREAK_SECONDS };
        if (value.isGameBreakActive) return action < 50 ? { ...value, isGameBreakActive: false, isGameBreakPaused: false, isTimerRunning: true }
          : { ...value, isGameBreakPaused: !value.isGameBreakPaused };
        const playerId = random(2) ? p1.id : p2.id;
        if (action < 75) return applyPoint(value, playerId);
        if (action < 85) return applyDecision(value, playerId, (['YES_LET', 'STROKE', 'NO_LET'] as DecisionType[])[random(3)]);
        if (action < 93) return applyUndo(value);
        if (action < 96) return resetGame(value);
        if (action < 98) return restartMatch(value);
        return { ...value, isTimerRunning: !value.isTimerRunning };
      }, now)!;
      expect(state.match.games.length, `seed ${seed}, step ${step}`).toBe(state.match.p1GamesWon + state.match.p2GamesWon);
      expect([p1.id, p2.id]).toContain(state.currentServerId);
      expect(state.timerSeconds).toBeGreaterThanOrEqual(0);
      if (step % 10 === 0 || step === 249) {
        const contents = createBackup({ players: [p1, p2], matches: [], competitions: [], folders: [], settings: DEFAULT_SETTINGS, activeMatchState: state }, now);
        expect(parseBackup(contents).data.activeMatchState, `seed ${seed}, step ${step}`).toEqual(state);
      }
    }
  });
});

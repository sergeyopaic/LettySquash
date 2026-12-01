import React from 'react';
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SquashProvider, useSquash } from '../src/context/SquashContext';
import type { MatchFormat } from '../src/types/squash';
import { demoStorage } from './fixtures/seed';

vi.mock('canvas-confetti', () => ({ default: vi.fn() }));
const wrapper = ({ children }: { children: React.ReactNode }) => <SquashProvider>{children}</SquashProvider>;
beforeEach(() => { localStorage.clear(); const demo = demoStorage(); localStorage.setItem(demo.key, demo.value); vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); });

function setup(format: MatchFormat = 'BEST_OF_3', target = 11, gap = true, handicap = 0) {
  const hook = renderHook(() => useSquash(), { wrapper });
  const [p1, p2] = hook.result.current.players;
  act(() => hook.result.current.startMatch(p1.id, p2.id, format, 'FRIENDLY', p2.id, 'L', false, undefined, target, undefined, gap, '#EF4444', '#10B981', handicap));
  const point = (id = p1.id, n = 1) => { for (let i = 0; i < n; i++) act(() => hook.result.current.recordPoint(id)); };
  const state = () => hook.result.current.activeMatchState!;
  return { ...hook, p1, p2, point, state };
}

describe('live squash scoring', () => {
  it('catches up immediately after the screen locks without receiving timer callbacks', () => {
    const { state } = setup();
    vi.setSystemTime(Date.now() + 5 * 60 * 1000 + 450);
    act(() => window.dispatchEvent(new Event('pageshow')));
    expect(state().timerSeconds).toBe(300);
    expect(state().match.totalDurationSeconds).toBe(300);
    act(() => window.dispatchEvent(new Event('focus')));
    expect(state().timerSeconds).toBe(300);
  });
  it('settles locked-screen time before a game-winning point', () => {
    const { point, state } = setup();
    point(undefined, 10);
    vi.setSystemTime(Date.now() + 93000);
    point();
    expect(state().match.games[0].durationSeconds).toBe(93);
    expect(state().match.totalDurationSeconds).toBe(93);
    expect(state().timerSeconds).toBe(0);
  });
  it('does not count locked-screen time while manually paused', () => {
    const { result, state } = setup();
    vi.setSystemTime(Date.now() + 12500);
    act(() => result.current.toggleTimer());
    expect(state().timerSeconds).toBe(12);
    vi.setSystemTime(Date.now() + 3600000);
    act(() => window.dispatchEvent(new Event('focus')));
    expect(state().timerSeconds).toBe(12);
    act(() => result.current.toggleTimer());
    vi.setSystemTime(Date.now() + 3000);
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(state().timerSeconds).toBe(15);
  });
  it('restores running elapsed time after the page was closed', () => {
    const { state, unmount } = setup();
    expect(state().timerSeconds).toBe(0);
    unmount();
    vi.setSystemTime(Date.now() + 180000);
    const restored = renderHook(() => useSquash(), { wrapper });
    expect(restored.result.current.activeMatchState!.timerSeconds).toBe(180);
    expect(restored.result.current.activeMatchState!.match.totalDurationSeconds).toBe(180);
  });
  it('preserves fractional seconds across frequent points and decisions', () => {
    const { result, point, p1, state } = setup();
    for (let i = 0; i < 5; i++) {
      vi.setSystemTime(Date.now() + 250);
      point();
      act(() => result.current.recordDecision(p1.id, 'YES_LET'));
    }
    expect(state().timerSeconds).toBe(1);
    expect(state().match.totalDurationSeconds).toBe(1);
  });
  it('resumes from the exact end of a break that expired while the screen was locked', () => {
    const { result, point, state } = setup();
    point(undefined, 11);
    act(() => result.current.proceedToGameBreak());
    vi.setSystemTime(Date.now() + 150000);
    act(() => window.dispatchEvent(new Event('pageshow')));
    expect(state().isGameBreakActive).toBe(false);
    expect(state().gameBreakTimerSeconds).toBe(0);
    expect(state().timerSeconds).toBe(30);
    expect(state().match.totalDurationSeconds).toBe(30);
  });
  it('does not consume a paused break or the game-won screen in the background', () => {
    const { result, point, state } = setup();
    point(undefined, 11);
    vi.setSystemTime(Date.now() + 60000);
    act(() => window.dispatchEvent(new Event('focus')));
    expect(state().timerSeconds).toBe(0);
    act(() => result.current.proceedToGameBreak());
    vi.setSystemTime(Date.now() + 30000);
    act(() => result.current.toggleGameBreakPause());
    expect(state().gameBreakTimerSeconds).toBe(90);
    vi.setSystemTime(Date.now() + 600000);
    act(() => window.dispatchEvent(new Event('pageshow')));
    expect(state().gameBreakTimerSeconds).toBe(90);
    expect(state().timerSeconds).toBe(0);
  });
  it('starts a new clock epoch even when restarting within the first second', () => {
    const { result, state } = setup();
    vi.setSystemTime(Date.now() + 900);
    act(() => result.current.resetWholeMatch());
    vi.setSystemTime(Date.now() + 200);
    act(() => window.dispatchEvent(new Event('focus')));
    expect(state().timerSeconds).toBe(0);
  });
  it('changes server on hand-out and alternates boxes on retained serve', () => {
    const { p1, point, state } = setup();
    point();
    expect(state()).toMatchObject({ p1CurrentScore: 1, currentServerId: p1.id, currentServeSide: 'R', isHandout: true });
    point();
    expect(state()).toMatchObject({ p1CurrentScore: 2, currentServeSide: 'L', isHandout: false });
  });
  it.each([11, 15])('requires two clear points at PAR %i', (target) => {
    const { p1, p2, point, state } = setup('SINGLE_GAME', target);
    for (let i = 0; i < target; i++) { point(p1.id); point(p2.id); }
    expect(state().match.status).toBe('IN_PROGRESS');
    point(); expect(state().match.status).toBe('IN_PROGRESS');
    point(); expect(state().match.winnerId).toBe(p1.id);
    expect(state().match.games[0].p1Score).toBe(target + 2);
  });
  it('supports sudden death', () => {
    const { p1, p2, point, state } = setup('SINGLE_GAME', 11, false);
    for (let i = 0; i < 10; i++) { point(p1.id); point(p2.id); }
    point(); expect(state().match.winnerId).toBe(p1.id);
  });
  it.each(['YES_LET', 'STROKE', 'NO_LET'] as const)('%s applies the correct score and undoes atomically', (decision) => {
    const { result, p1, p2, state } = setup();
    const before = structuredClone(state());
    act(() => result.current.recordDecision(p1.id, decision));
    expect(state().p1CurrentScore).toBe(decision === 'STROKE' ? 1 : 0);
    expect(state().p2CurrentScore).toBe(decision === 'NO_LET' ? 1 : 0);
    expect(state().match.decisions).toHaveLength(1);
    expect(state().currentServerId).toBe(decision === 'STROKE' ? p1.id : p2.id);
    if (decision === 'YES_LET') expect(state().currentServeSide).toBe('L');
    act(() => result.current.undoLastAction());
    expect(state().p1CurrentScore).toBe(before.p1CurrentScore);
    expect(state().p2CurrentScore).toBe(before.p2CurrentScore);
    expect(state().currentServeSide).toBe(before.currentServeSide);
    expect(state().match.decisions).toHaveLength(0);
    expect(state().pointLog).toHaveLength(0);
  });
  it.each(['BEST_OF_3', 'BEST_OF_5', 'SINGLE_GAME'] as const)('finishes %s at the correct game count', (format) => {
    const { result, p1, point, state } = setup(format);
    const needed = format === 'BEST_OF_5' ? 3 : format === 'BEST_OF_3' ? 2 : 1;
    for (let i = 0; i < needed; i++) {
      point(p1.id, 11);
      if (i < needed - 1) act(() => result.current.skipGameBreak());
    }
    expect(state().match.games).toHaveLength(needed);
    expect(state().match.winnerId).toBe(p1.id);
    expect(state().isTimerRunning).toBe(false);
    act(() => result.current.undoLastAction());
    expect(state().match.status).toBe('IN_PROGRESS');
    expect(state().match.games).toHaveLength(needed - 1);
    expect(state().p1CurrentScore).toBe(10);
    point(); expect(state().match.games).toHaveLength(needed);
  });
  it('rejects points during intervals and after completion', () => {
    const { result, p1, point, state } = setup();
    point(p1.id, 11);
    const before = structuredClone(state());
    point(); expect(state()).toEqual(before);
    act(() => result.current.proceedToGameBreak());
    point(); expect(state().pointLog).toHaveLength(11);
    act(() => result.current.skipGameBreak());
    point(p1.id, 11);
    const completed = structuredClone(state());
    point(); expect(state()).toEqual(completed);
  });
  it('does not lose two actions in one React batch', () => {
    const { result, p1, state } = setup();
    act(() => { result.current.recordPoint(p1.id); result.current.recordDecision(p1.id, 'STROKE'); });
    expect(state().p1CurrentScore).toBe(2);
    expect(state().pointLog).toHaveLength(2);
    expect(state().match.decisions).toHaveLength(1);
  });
  it('resets only the current game, including its appeals, undo history, timer and rally banner', () => {
    const { result, p1, p2, point, state } = setup();
    point(p1.id, 11);
    act(() => result.current.skipGameBreak());
    act(() => vi.advanceTimersByTime(4000));
    point(p2.id, 2);
    act(() => result.current.recordDecision(p2.id, 'YES_LET'));
    act(() => result.current.resetCurrentGame());
    expect(state()).toMatchObject({ currentGameIndex: 2, p1CurrentScore: 0, p2CurrentScore: 0, currentServerId: p1.id, timerSeconds: 0, lastRallyLog: null, isTimerRunning: true });
    expect(state().match.games).toHaveLength(1);
    expect(state().match.decisions).toHaveLength(0);
    expect(state().pointLog).toHaveLength(11);
    expect(state().history).toHaveLength(11);
  });
  it('restarts the whole match with the original server, side and handicap', () => {
    const { result, p2, point, state } = setup('BEST_OF_3', 11, true, 3);
    point(undefined, 8);
    act(() => result.current.proceedToGameBreak());
    act(() => result.current.toggleGameBreakPause());
    act(() => result.current.resetWholeMatch());
    expect(state()).toMatchObject({ currentGameIndex: 1, p1CurrentScore: 3, p2CurrentScore: 0, currentServerId: p2.id, currentServeSide: 'L', isTimerRunning: true, isGameBreakPaused: false, lastRallyLog: null });
    expect(state().match).toMatchObject({ games: [], decisions: [], totalDurationSeconds: 0, status: 'IN_PROGRESS' });
    expect(state().history).toEqual([]);
    act(() => vi.advanceTimersByTime(2000));
    expect(state().timerSeconds).toBe(2);
  });
  it('measures each game separately and restores the game clock on undo', () => {
    const { result, point, state } = setup();
    act(() => vi.advanceTimersByTime(5000));
    point(undefined, 11);
    expect(state().match.games[0].durationSeconds).toBe(5);
    expect(state().timerSeconds).toBe(0);
    act(() => result.current.undoLastAction());
    expect(state().timerSeconds).toBe(5);
    point();
    act(() => result.current.skipGameBreak());
    act(() => vi.advanceTimersByTime(3000));
    point(undefined, 11);
    expect(state().match.games[1].durationSeconds).toBe(3);
    expect(state().match.totalDurationSeconds).toBe(8);
  });
  it('persists and restores score, decisions and Undo after reload', () => {
    const { result, p1, state, unmount } = setup();
    act(() => result.current.recordDecision(p1.id, 'STROKE'));
    const saved = JSON.parse(JSON.stringify(state()));
    unmount();
    const restored = renderHook(() => useSquash(), { wrapper });
    expect(restored.result.current.activeMatchState).toEqual(saved);
    act(() => restored.result.current.undoLastAction());
    expect(restored.result.current.activeMatchState!.p1CurrentScore).toBe(0);
  });
  it('ignores unknown scoring players', () => {
    const { point, state } = setup();
    point('unknown'); expect(state().pointLog).toHaveLength(0);
  });
  it('keeps jersey overrides local to the match', () => {
    const { result, p1, state } = setup();
    expect(state().match.player1.avatarBgColor).toBe('#EF4444');
    expect(result.current.players.find(p => p.id === p1.id)!.avatarBgColor).toBe(p1.avatarBgColor);
  });
  it('preserves match-only jerseys when the roster colour is changed later', () => {
    const { result, p1, point, state } = setup('SINGLE_GAME');
    act(() => result.current.updatePlayer(p1.id, { name: 'Renamed Player', avatarBgColor: '#000000' }));
    expect(state().match.player1.name).toBe('Renamed Player');
    expect(state().match.player1.avatarBgColor).toBe('#EF4444');
    point(undefined, 11);
    act(() => result.current.finishActiveMatch());
    act(() => result.current.updatePlayer(p1.id, { name: 'Renamed Again', avatarBgColor: '#FFFFFF' }));
    expect(result.current.matches[0].player1.name).toBe('Renamed Again');
    expect(result.current.matches[0].player1.avatarBgColor).toBe('#EF4444');
  });
  it('updates a default jersey when no match-specific override was chosen', () => {
    const { result, p1, p2, state } = setup();
    act(() => result.current.cancelActiveMatch());
    act(() => result.current.startMatch(p1.id, p2.id, 'SINGLE_GAME', 'FRIENDLY', p1.id, 'R'));
    act(() => result.current.updatePlayer(p1.id, { name: p1.name, avatarBgColor: '#ABCDEF' }));
    expect(state().match.player1.avatarBgColor).toBe('#ABCDEF');
    expect(state().match.player1ColorOverride).toBe(false);
  });
  it('runs the full two-minute break, supports pause and extra time, then resumes', () => {
    const { result, point, state } = setup();
    point(undefined, 11);
    act(() => result.current.proceedToGameBreak());
    expect(state().gameBreakTimerSeconds).toBe(120);
    act(() => vi.advanceTimersByTime(30000));
    expect(state().gameBreakTimerSeconds).toBe(90);
    act(() => result.current.toggleGameBreakPause());
    act(() => vi.advanceTimersByTime(15000));
    expect(state().gameBreakTimerSeconds).toBe(90);
    act(() => result.current.addGameBreakTime());
    expect(state().gameBreakTimerSeconds).toBe(120);
    act(() => result.current.toggleGameBreakPause());
    act(() => vi.advanceTimersByTime(120000));
    expect(state().isGameBreakActive).toBe(false);
    expect(state().isTimerRunning).toBe(true);
    expect(state().match.totalDurationSeconds).toBe(0);
    act(() => vi.advanceTimersByTime(1000));
    expect(state().timerSeconds).toBe(1);
  });
  it('undoing an ordinary rally preserves elapsed time', () => {
    const { result, point, state } = setup();
    point();
    act(() => vi.advanceTimersByTime(5000));
    act(() => result.current.undoLastAction());
    expect(state().timerSeconds).toBe(5);
    expect(state().match.totalDurationSeconds).toBe(5);
  });
  it('reset removes a completed final game and allows playing it again', () => {
    const { result, point, state } = setup('SINGLE_GAME');
    point(undefined, 11);
    act(() => result.current.resetCurrentGame());
    expect(state().match.games).toEqual([]);
    expect(state().match.p1GamesWon).toBe(0);
    expect(state().match.status).toBe('IN_PROGRESS');
    point(undefined, 11);
    expect(state().match.games).toHaveLength(1);
  });
  it('cannot save an unfinished match as a completed result', () => {
    const { result, point, state } = setup();
    point();
    const previous = result.current.matches.length;
    act(() => result.current.finishActiveMatch());
    expect(result.current.matches).toHaveLength(previous);
    expect(state().match.status).toBe('IN_PROGRESS');
  });
  it('creates unique player IDs even within the same millisecond', () => {
    const { result } = setup();
    act(() => { result.current.addPlayer('A'); result.current.addPlayer('B'); });
    expect(new Set(result.current.players.map(p => p.id)).size).toBe(result.current.players.length);
  });
  it('rejects overlong names through the shared data API too', () => {
    const { result, p1 } = setup();
    expect(() => result.current.addPlayer('A'.repeat(41))).toThrow(/40 characters/);
    expect(() => result.current.updatePlayer(p1.id, { name: 'A'.repeat(41), avatarBgColor: '#000000' })).toThrow(/40 characters/);
    expect(() => result.current.addPlayer('Alex', { nickname: 'A'.repeat(19) })).toThrow(/18 characters/);
  });
});


describe('match and competition action guards', () => {
  beforeEach(() => { vi.spyOn(window, 'alert').mockImplementation(() => {}); });
  it('does not replace an active match with a new setup', () => {
    const { result, p1, p2, state } = setup(); const originalId = state().match.id;
    act(() => result.current.startMatch(p2.id, p1.id, 'SINGLE_GAME', 'FRIENDLY', p1.id, 'R'));
    expect(state().match.id).toBe(originalId);
    expect(window.alert).toHaveBeenCalledWith(expect.stringMatching(/already active/));
  });
  it.each(['missing', 'same player', 'fractional target', 'invalid handicap', 'foreign server'])(
    'rejects invalid setup without substituting a roster player: %s', kind => {
      const { result } = renderHook(() => useSquash(), { wrapper });
      const [p1, p2] = result.current.players;
      act(() => result.current.startMatch(kind === 'missing' ? 'missing-player' : p1.id, kind === 'same player' ? p1.id : p2.id,
        'SINGLE_GAME', 'FRIENDLY', kind === 'foreign server' ? 'stranger' : p1.id, 'R', false, undefined,
        kind === 'fractional target' ? 11.5 : 11, undefined, true, undefined, undefined, kind === 'invalid handicap' ? 11 : 0));
      expect(result.current.activeMatchState).toBeNull();
      expect(window.alert).toHaveBeenCalled();
    });
  it('keeps the first match when two starts are batched', () => {
    const { result } = renderHook(() => useSquash(), { wrapper }); const [p1, p2] = result.current.players;
    act(() => {
      result.current.startMatch(p1.id, p2.id, 'BEST_OF_3', 'FRIENDLY', p1.id, 'L');
      result.current.startMatch(p2.id, p1.id, 'SINGLE_GAME', 'FRIENDLY', p2.id, 'R');
    });
    expect(result.current.activeMatchState!.match).toMatchObject({ matchFormat: 'BEST_OF_3', player1: { id: p1.id }, initialServeSide: 'L' });
  });
  it('does not delete a player from the live match or an active competition', () => {
    const { result, p1 } = setup();
    act(() => result.current.deletePlayer(p1.id));
    expect(result.current.players.some(player => player.id === p1.id)).toBe(true);
    act(() => result.current.cancelActiveMatch());
    const memberId = result.current.competitions.find(competition => competition.status === 'ACTIVE')!.participantIds[0];
    act(() => result.current.deletePlayer(memberId));
    expect(result.current.players.some(player => player.id === memberId)).toBe(true);
  });
  it('protects an active fixture from archive and competition deletion', () => {
    const { result } = renderHook(() => useSquash(), { wrapper }); const [p1, p2] = result.current.players;
    const competition = result.current.competitions.find(item => item.status === 'ACTIVE')!;
    act(() => result.current.startMatch(p1.id, p2.id, 'SINGLE_GAME', 'FRIENDLY', p1.id, 'R', true, competition.id));
    act(() => result.current.setCompetitionStatus(competition.id, 'COMPLETED'));
    act(() => result.current.deleteCompetition(competition.id));
    expect(result.current.competitions.find(item => item.id === competition.id)?.status).toBe('ACTIVE');
    act(() => result.current.cancelActiveMatch());
    act(() => result.current.setCompetitionStatus(competition.id, 'COMPLETED'));
    expect(result.current.competitions.find(item => item.id === competition.id)?.status).toBe('COMPLETED');
  });
  it('allows deleting an unrelated profile while keeping its historical snapshots', () => {
    const { result } = renderHook(() => useSquash(), { wrapper });
    for (const competition of result.current.competitions) act(() => result.current.setCompetitionStatus(competition.id, 'COMPLETED'));
    const id = result.current.matches[0].player1.id; const history = result.current.matches;
    act(() => result.current.deletePlayer(id));
    expect(result.current.players.some(player => player.id === id)).toBe(false);
    expect(result.current.matches).toEqual(history);
  });
});


describe('result persistence consistency', () => {
  it('saves a completed match once when finish is submitted twice in one batch', () => {
    const { result, point, state } = setup('SINGLE_GAME'); point(undefined, 11);
    const id = state().match.id; const before = result.current.matches.length;
    act(() => { result.current.finishActiveMatch(); result.current.finishActiveMatch(); });
    expect(result.current.matches).toHaveLength(before + 1);
    expect(result.current.matches.filter(match => match.id === id)).toHaveLength(1);
    expect(result.current.activeMatchState).toBeNull();
  });
  it('cannot remove a result from the competition currently being refereed', () => {
    vi.spyOn(window, 'alert').mockImplementation(() => {});
    const { result, p1, p2, point, state } = setup('SINGLE_GAME');
    act(() => result.current.cancelActiveMatch());
    let competitionId = '';
    act(() => { competitionId = result.current.addCompetition({ name: 'Return legs', format: 'LEAGUE', participantIds: [p1.id, p2.id],
      fixtures: [{ slot: 1, player1Id: p1.id, player2Id: p2.id }, { slot: 2, player1Id: p2.id, player2Id: p1.id }] }).id; });
    act(() => result.current.startMatch(p1.id, p2.id, 'SINGLE_GAME', 'FRIENDLY', p1.id, 'R', true, competitionId, 11, 1));
    point(undefined, 11); const firstId = state().match.id;
    act(() => result.current.finishActiveMatch());
    act(() => result.current.startMatch(p2.id, p1.id, 'SINGLE_GAME', 'FRIENDLY', p2.id, 'R', true, competitionId, 11, 2));
    act(() => result.current.deleteMatch(firstId));
    expect(result.current.matches.some(match => match.id === firstId)).toBe(true);
    expect(window.alert).toHaveBeenCalledWith(expect.stringMatching(/active match/));
    act(() => result.current.cancelActiveMatch());
    act(() => result.current.deleteMatch(firstId));
    expect(result.current.matches.some(match => match.id === firstId)).toBe(false);
  });
});

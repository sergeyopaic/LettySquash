import type { LiveMatchState } from '../types/squash';
import { GAME_BREAK_SECONDS } from './scoringEngine';

export const getClockMode = (state: LiveMatchState): 'game' | 'break' | null => {
  if (state.match.status !== 'IN_PROGRESS') return null;
  if (state.isGameBreakActive) return state.isGameBreakPaused ? null : 'break';
  return state.isTimerRunning && !state.isGameWonModalOpen ? 'game' : null;
};

/** Timer callbacks only refresh the display. Persisted wall time measures elapsed time. */
export const syncMatchClock = (state: LiveMatchState, now: number): LiveMatchState => {
  const checkpoint = state.clockUpdatedAt;
  if (checkpoint === undefined || now < checkpoint) return { ...state, clockUpdatedAt: now };
  const mode = getClockMode(state);
  if (!mode) return state;
  const seconds = Math.floor((now - checkpoint) / 1000);
  if (seconds < 1) return state;
  // Keep fractional seconds between refreshes; frequent points must not lose time.
  const clockUpdatedAt = checkpoint + seconds * 1000;
  if (mode === 'break') {
    const remaining = state.gameBreakTimerSeconds ?? GAME_BREAK_SECONDS;
    if (seconds < remaining) return { ...state, clockUpdatedAt, gameBreakTimerSeconds: remaining - seconds };
    // Preserve the existing automatic resume at the exact end of the break, even offline.
    const playingSeconds = seconds - remaining;
    return { ...state, clockUpdatedAt, gameBreakTimerSeconds: 0,
      isGameBreakActive: false, isGameBreakPaused: false, isTimerRunning: true,
      timerSeconds: state.timerSeconds + playingSeconds,
      match: { ...state.match, totalDurationSeconds: state.match.totalDurationSeconds + playingSeconds } };
  }
  return { ...state, clockUpdatedAt, timerSeconds: state.timerSeconds + seconds,
    match: { ...state.match, totalDurationSeconds: state.match.totalDurationSeconds + seconds } };
};

export type LiveMatchUpdate = LiveMatchState | null | ((state: LiveMatchState | null) => LiveMatchState | null);

/** Settle elapsed time before any point, pause, reset or decision changes clock mode. */
export const updateClockedMatch = (previous: LiveMatchState | null, action: LiveMatchUpdate, now: number): LiveMatchState | null => {
  const current = previous ? syncMatchClock(previous, now) : null;
  const next = typeof action === 'function' ? action(current) : action;
  if (!next) return null;
  if (!current || next.clockUpdatedAt === undefined || current.match.id !== next.match.id || getClockMode(current) !== getClockMode(next)
    || current.timerSeconds !== next.timerSeconds || current.gameBreakTimerSeconds !== next.gameBreakTimerSeconds) {
    return { ...next, clockUpdatedAt: now };
  }
  return next;
};

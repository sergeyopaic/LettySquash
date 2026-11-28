import type { GameResult, SquashMatch } from '../types/squash';

export const getEarnedGamePoints = (match: SquashMatch, game: GameResult): { p1: number; p2: number } => ({
  p1: Math.max(0, game.p1Score - (match.p1HandicapStart ?? 0)),
  p2: Math.max(0, game.p2Score - (match.p2HandicapStart ?? 0)),
});

/** Awarded points exclude a handicap's head start; lets add rallies but no points. */
export const getMatchPointCount = (match: SquashMatch): number => match.games.reduce((sum, game) => {
  const points = getEarnedGamePoints(match, game);
  return sum + points.p1 + points.p2;
}, 0);

export const getMatchRallyCount = (match: SquashMatch): number => {
  const gameNumbers = new Set(match.games.map(game => game.gameNumber));
  return getMatchPointCount(match) + match.decisions.filter(decision => decision.decision === 'YES_LET' && gameNumbers.has(decision.gameIndex)).length;
};

/**
 * Single source of truth for "who won this match" — prefers the explicit winnerId,
 * falling back to whoever has more games won. Returns undefined for a match with no
 * decided outcome (e.g. saved early via "Save & Exit" while games were still level).
 */
export const getMatchWinnerId = (match: SquashMatch): string | undefined => {
  if (match.winnerId) return match.winnerId;
  if (match.p1GamesWon > match.p2GamesWon) return match.player1.id;
  if (match.p2GamesWon > match.p1GamesWon) return match.player2.id;
  return undefined;
};

/**
 * Sorts matches most-recent-first by their `date` field. Returns a new array.
 */
export const sortMatchesByDateDesc = (matches: SquashMatch[]): SquashMatch[] => {
  return [...matches].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
};

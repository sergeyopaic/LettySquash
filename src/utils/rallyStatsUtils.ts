import type { SquashMatch } from '../types/squash';
import { checkGameWinner } from './scoringEngine';

export interface RallySegment {
  idx: number;
  scorer: 'WINNER' | 'LOSER';
  winnerScore: number;
  loserScore: number;
  diff: number;
  isHandout: boolean;
  isGameBall: boolean;
}

export const calculateGameRallyRibbon = (
  match: SquashMatch,
  gameNumber: number,
  isP1Winner: boolean
): { rallies: RallySegment[]; winnerMaxStreak: number; loserMaxStreak: number; isEstimated: boolean } => {
  const targetGame = (match.games || []).find((g) => g.gameNumber === gameNumber);
  if (!targetGame) return { rallies: [], winnerMaxStreak: 0, loserMaxStreak: 0, isEstimated: false };

  const winnerFinal = isP1Winner ? targetGame.p1Score : targetGame.p2Score;
  const loserFinal = isP1Winner ? targetGame.p2Score : targetGame.p1Score;

  // Real per-point log recorded live during the match (see SquashContext.recordPoint).
  // Matches recorded before this field existed (e.g. seed data) won't have it — those
  // fall back to a deterministic estimate below, clearly flagged via `isEstimated`.
  const gameHistory = (match.pointLog || []).filter((e) => e.gameIndex === gameNumber);
  const isEstimated = gameHistory.length === 0;

  const winnerStart = Math.min(winnerFinal, isP1Winner ? match.p1HandicapStart ?? 0 : match.p2HandicapStart ?? 0);
  const loserStart = Math.min(loserFinal, isP1Winner ? match.p2HandicapStart ?? 0 : match.p1HandicapStart ?? 0);
  if (isEstimated && winnerFinal + loserFinal - winnerStart - loserStart > 2000) {
    return { rallies: [], winnerMaxStreak: 0, loserMaxStreak: 0, isEstimated: true };
  }

  let rawRallies: { winnerScore?: number; loserScore?: number; scorer: 'WINNER' | 'LOSER'; isHandout: boolean }[] = [];

  if (gameHistory.length > 0) {
    rawRallies = gameHistory.map((h) => {
      const p1Scored = h.scoringPlayerId === (match.player1?.id || 'p1');
      const scorer = isP1Winner ? (p1Scored ? 'WINNER' : 'LOSER') : (p1Scored ? 'LOSER' : 'WINNER');
      return { scorer, isHandout: Boolean(h.isHandout), winnerScore: isP1Winner ? h.p1Score : h.p2Score, loserScore: isP1Winner ? h.p2Score : h.p1Score };
    });
  } else {
    // Deterministic simulation based on game score
    let w = winnerStart;
    let l = loserStart;
    let server: 'WINNER' | 'LOSER' = 'WINNER';
    while (w < winnerFinal || l < loserFinal) {
      let scorer: 'WINNER' | 'LOSER';
      if (w === winnerFinal) scorer = 'LOSER';
      else if (l === loserFinal) scorer = 'WINNER';
      else {
        const wRem = winnerFinal - w;
        const lRem = loserFinal - l;
        const pWin = wRem / (wRem + lRem);
        const pseudoRand = (Math.sin(gameNumber * 100 + rawRallies.length * 13) + 1) / 2;
        scorer = pseudoRand < pWin ? 'WINNER' : 'LOSER';
      }

      if (scorer === 'WINNER') w++;
      else l++;

      const isHandout = scorer !== server;
      server = scorer;
      rawRallies.push({ scorer, isHandout });
    }
  }

  // Calculate cumulative scores, lead differentials, game balls, and max streaks
  const rallies: RallySegment[] = [];
  let wScore = winnerStart;
  let lScore = loserStart;
  let winnerMaxStreak = 0;
  let loserMaxStreak = 0;
  let currentWinnerStreak = 0;
  let currentLoserStreak = 0;

  const target = match.targetPoints || 11;
  const gap = match.twoPointGap ?? true;

  rawRallies.forEach((r, i) => {
    const isGameBall = checkGameWinner(wScore + 1, lScore, target, gap) !== null || checkGameWinner(wScore, lScore + 1, target, gap) !== null;

    if (r.scorer === 'WINNER') {
      wScore++;
      currentWinnerStreak++;
      currentLoserStreak = 0;
      if (currentWinnerStreak > winnerMaxStreak) winnerMaxStreak = currentWinnerStreak;
    } else {
      lScore++;
      currentLoserStreak++;
      currentWinnerStreak = 0;
      if (currentLoserStreak > loserMaxStreak) loserMaxStreak = currentLoserStreak;
    }

    wScore = r.winnerScore ?? wScore;
    lScore = r.loserScore ?? lScore;
    const diff = Math.abs(wScore - lScore);

    rallies.push({
      idx: i + 1,
      scorer: r.scorer,
      winnerScore: wScore,
      loserScore: lScore,
      diff,
      isHandout: r.isHandout,
      isGameBall
    });
  });

  return { rallies, winnerMaxStreak, loserMaxStreak, isEstimated };
};


import type { DecisionType, DecisionHistoryEntry, GameWonInfo, LiveMatchState, PointEvent, PointHistoryEntry, RefereeDecision, SquashMatch } from '../types/squash';

export const GAME_BREAK_SECONDS = 120;

/** Reset is a transaction: discarded rallies must also disappear from Undo and appeals. */
export const resetGame = (state: LiveMatchState): LiveMatchState => {
  // After match completion the last game still occupies the live scoreboard.
  const gameIndex = state.currentGameIndex;
  const games = state.match.games.filter(game => game.gameNumber < gameIndex);
  const cutoff = state.history.findLastIndex(entry => entry.type === 'POINT' && entry.currentGameIndex < gameIndex) + 1;
  return {
    ...state,
    p1CurrentScore: state.match.p1HandicapStart ?? 0,
    p2CurrentScore: state.match.p2HandicapStart ?? 0,
    currentServerId: games.at(-1)?.winnerId ?? state.match.initialServerId ?? state.match.player1.id,
    currentServeSide: gameIndex === 1 ? state.match.initialServeSide ?? 'R' : 'R',
    timerSeconds: 0,
    clockUpdatedAt: undefined,
    isTimerRunning: true,
    isPaused: false,
    isHandout: false,
    isGameWonModalOpen: false,
    isGameBreakActive: false,
    isGameBreakPaused: false,
    gameBreakTimerSeconds: GAME_BREAK_SECONDS,
    lastRallyLog: null,
    lastGameWon: null,
    history: state.history.slice(0, cutoff),
    decisions: [],
    pointLog: state.pointLog.filter(point => point.gameIndex < gameIndex),
    match: {
      ...state.match,
      games,
      p1GamesWon: games.filter(game => game.winnerId === state.match.player1.id).length,
      p2GamesWon: games.filter(game => game.winnerId === state.match.player2.id).length,
      decisions: state.match.decisions.filter(decision => decision.gameIndex < gameIndex),
      status: 'IN_PROGRESS',
      winnerId: undefined,
      totalDurationSeconds: games.reduce((sum, game) => sum + game.durationSeconds, 0),
    },
  };
};

export const restartMatch = (state: LiveMatchState): LiveMatchState => resetGame({
  ...state,
  currentGameIndex: 1,
});

export const checkGameWinner = (
  p1Score: number,
  p2Score: number,
  target: number,
  requireTwoPointGap: boolean
): 'p1' | 'p2' | null => {
  if (requireTwoPointGap) {
    if (p1Score >= target && p1Score - p2Score >= 2) return 'p1';
    if (p2Score >= target && p2Score - p1Score >= 2) return 'p2';
  } else {
    if (p1Score >= target) return 'p1';
    if (p2Score >= target) return 'p2';
  }
  return null;
};

export const applyPoint = (activeMatchState: LiveMatchState, scoringPlayerId: string, decisionsOverride?: RefereeDecision[]): LiveMatchState => {
  if (activeMatchState.match.status !== 'IN_PROGRESS' || activeMatchState.isGameWonModalOpen || activeMatchState.isGameBreakActive) return activeMatchState;
  if (![activeMatchState.match.player1.id, activeMatchState.match.player2.id].includes(scoringPlayerId)) return activeMatchState;

  const { match, currentGameIndex, p1CurrentScore, p2CurrentScore, currentServerId, currentServeSide } = activeMatchState;

  const historyEntry: PointHistoryEntry = {
    type: 'POINT',
    p1Score: p1CurrentScore,
    p2Score: p2CurrentScore,
    serverId: currentServerId,
    serveSide: currentServeSide,
    p1GamesWon: match.p1GamesWon,
    p2GamesWon: match.p2GamesWon,
    currentGameIndex,
    lastRallyLog: activeMatchState.lastRallyLog || null,
    decisionsCountBefore: match.decisions.length,
    isTimerRunningBefore: activeMatchState.isTimerRunning ?? true,
    isHandoutBefore: activeMatchState.isHandout ?? false,
  };

  let newP1Score = p1CurrentScore;
  let newP2Score = p2CurrentScore;
  let newServerId = currentServerId;
  let newServeSide = currentServeSide;
  let isHandout = false;

  if (scoringPlayerId === match.player1.id) {
    newP1Score += 1;
  } else {
    newP2Score += 1;
  }

  if (scoringPlayerId === currentServerId) {
    newServeSide = currentServeSide === 'L' ? 'R' : 'L';
  } else {
    newServerId = scoringPlayerId;
    newServeSide = 'R';
    isHandout = true;
  }

  const scoringPlayer = scoringPlayerId === match.player1.id ? match.player1 : match.player2;
  const rallyLog = {
    p1Score: newP1Score,
    p2Score: newP2Score,
    scoringPlayerName: scoringPlayer.name,
    isHandout,
    timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
  };

  // Real point-by-point record for this rally, kept for an accurate post-match Rally Flow.
  // Captured before any next-game score reset below, so it reflects the actual in-game score.
  const pointEvent: PointEvent = {
    gameIndex: currentGameIndex,
    scoringPlayerId,
    p1Score: newP1Score,
    p2Score: newP2Score,
    isHandout,
    timestamp: new Date().toISOString(),
  };

  const gameWinner = checkGameWinner(newP1Score, newP2Score, match.targetPoints, match.twoPointGap ?? true);

  let updatedP1GamesWon = match.p1GamesWon;
  let updatedP2GamesWon = match.p2GamesWon;
  const updatedGames = [...match.games];
  let nextGameIndex = currentGameIndex;
  let matchWinnerId: string | undefined = undefined;
  let isMatchCompleted = false;
  let gameWonInfo: GameWonInfo | null = activeMatchState.lastGameWon || null;
  let shouldOpenGameWonModal = false;

  if (gameWinner) {
    const winnerPlayerId = gameWinner === 'p1' ? match.player1.id : match.player2.id;
    const winnerPlayerName = gameWinner === 'p1' ? match.player1.name : match.player2.name;

    updatedGames.push({
      gameNumber: currentGameIndex,
      p1Score: newP1Score,
      p2Score: newP2Score,
      winnerId: winnerPlayerId,
      durationSeconds: activeMatchState.timerSeconds,
    });

    if (gameWinner === 'p1') updatedP1GamesWon += 1;
    else updatedP2GamesWon += 1;

    gameWonInfo = {
      gameNumber: currentGameIndex,
      winnerId: winnerPlayerId,
      winnerName: winnerPlayerName,
      p1Score: newP1Score,
      p2Score: newP2Score,
    };

    const gamesNeeded = match.matchFormat === 'BEST_OF_5' ? 3 : match.matchFormat === 'BEST_OF_3' ? 2 : 1;

    if (updatedP1GamesWon >= gamesNeeded) {
      matchWinnerId = match.player1.id;
      isMatchCompleted = true;
    } else if (updatedP2GamesWon >= gamesNeeded) {
      matchWinnerId = match.player2.id;
      isMatchCompleted = true;
    } else {
      nextGameIndex += 1;
      newP1Score = match.p1HandicapStart ?? 0;
      newP2Score = match.p2HandicapStart ?? 0;
      shouldOpenGameWonModal = true;
    }
  }

  const updatedMatch: SquashMatch = {
    ...match,
    p1GamesWon: updatedP1GamesWon,
    p2GamesWon: updatedP2GamesWon,
    games: updatedGames,
    decisions: decisionsOverride ?? match.decisions,
    status: isMatchCompleted ? 'COMPLETED' : 'IN_PROGRESS',
    winnerId: matchWinnerId,
  };

  return {
    ...activeMatchState,
    match: updatedMatch,
    currentGameIndex: nextGameIndex,
    p1CurrentScore: newP1Score,
    p2CurrentScore: newP2Score,
    currentServerId: shouldOpenGameWonModal ? gameWonInfo!.winnerId : newServerId,
    currentServeSide: shouldOpenGameWonModal ? 'R' : newServeSide,
    timerSeconds: shouldOpenGameWonModal ? 0 : activeMatchState.timerSeconds,
    isHandout,
    history: [...activeMatchState.history, historyEntry],
    pointLog: [...activeMatchState.pointLog, pointEvent],
    isTimerRunning: !isMatchCompleted && !shouldOpenGameWonModal,
    isGameWonModalOpen: shouldOpenGameWonModal,
    isGameBreakActive: false,
    isGameBreakPaused: false,
    gameBreakTimerSeconds: GAME_BREAK_SECONDS,
    lastGameWon: gameWonInfo,
    lastRallyLog: rallyLog,
  };
};

export const applyDecision = (activeMatchState: LiveMatchState, requestingPlayerId: string, decision: DecisionType): LiveMatchState => {
  if (activeMatchState.match.status !== 'IN_PROGRESS' || activeMatchState.isGameWonModalOpen || activeMatchState.isGameBreakActive) return activeMatchState;
  if (![activeMatchState.match.player1.id, activeMatchState.match.player2.id].includes(requestingPlayerId)) return activeMatchState;

  const newDecision = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    gameIndex: activeMatchState.currentGameIndex,
    requestingPlayerId,
    decision,
    p1Score: activeMatchState.p1CurrentScore,
    p2Score: activeMatchState.p2CurrentScore,
  };

  const updatedDecisions = [...activeMatchState.match.decisions, newDecision];

  if (decision === 'STROKE' || decision === 'NO_LET') {
    const opponentId = requestingPlayerId === activeMatchState.match.player1.id
      ? activeMatchState.match.player2.id : activeMatchState.match.player1.id;
    return applyPoint(activeMatchState, decision === 'STROKE' ? requestingPlayerId : opponentId, updatedDecisions);
  }

  // A let replays the rally from the same service box with no score change.
  const decisionEntry: DecisionHistoryEntry = { type: 'DECISION' };

  return {
    ...activeMatchState,
    match: {
      ...activeMatchState.match,
      decisions: updatedDecisions,
    },
    history: [...activeMatchState.history, decisionEntry],
  };
};

export const applyUndo = (activeMatchState: LiveMatchState): LiveMatchState => {
  if (activeMatchState.history.length === 0) return activeMatchState;

  const previousHistory = [...activeMatchState.history];
  const lastEntry = previousHistory.pop();

  if (!lastEntry) return activeMatchState;

  if (lastEntry.type === 'DECISION') {
    // No score/server/game state to restore — just drop the most recent referee call.
    return {
      ...activeMatchState,
      history: previousHistory,
      match: {
        ...activeMatchState.match,
        decisions: activeMatchState.match.decisions.slice(0, -1),
      },
    };
  }

  const lastState = lastEntry;

  const previousPointLog = [...activeMatchState.pointLog];
  previousPointLog.pop();

  // If the undone point completed a game (games-won total is higher now than it was
  // before that point), the GameResult it pushed onto `match.games` must be undone too,
  // otherwise it lingers as a phantom entry and a later replay of that game duplicates it.
  const gamesWonBeforeUndonePoint = lastState.p1GamesWon + lastState.p2GamesWon;
  const gamesWonNow = activeMatchState.match.p1GamesWon + activeMatchState.match.p2GamesWon;
  const undonePointWonAGame = gamesWonNow > gamesWonBeforeUndonePoint;
  const restoredGames = undonePointWonAGame
    ? activeMatchState.match.games.slice(0, -1)
    : activeMatchState.match.games;

  return {
    ...activeMatchState,
    p1CurrentScore: lastState.p1Score,
    p2CurrentScore: lastState.p2Score,
    currentServerId: lastState.serverId,
    currentServeSide: lastState.serveSide,
    currentGameIndex: lastState.currentGameIndex,
    timerSeconds: undonePointWonAGame
      ? activeMatchState.match.totalDurationSeconds - restoredGames.reduce((sum, game) => sum + game.durationSeconds, 0)
      : activeMatchState.timerSeconds,
    isHandout: lastState.isHandoutBefore ?? false,
    lastGameWon: null,
    lastRallyLog: lastState.lastRallyLog || null,
    // A point that finished a game/match always pauses the timer (recordPoint) — restore
    // whatever it actually was right before that point, instead of leaving it silently
    // paused now that the match is back to IN_PROGRESS with nothing on screen to explain
    // why the clock isn't running.
    isTimerRunning: undonePointWonAGame ? lastState.isTimerRunningBefore : activeMatchState.isTimerRunning,
    isGameWonModalOpen: false,
    isGameBreakActive: false,
    isGameBreakPaused: false,
    match: {
      ...activeMatchState.match,
      p1GamesWon: lastState.p1GamesWon,
      p2GamesWon: lastState.p2GamesWon,
      games: restoredGames,
      // A STROKE or NO_LET call awards its point through this same POINT entry (see
      // recordDecision) instead of a separate DECISION one, so undoing the point must
      // also drop the STROKE record it carried — otherwise it lingers in the final
      // scorecard's stroke count even though the point that came with it was undone.
      decisions: activeMatchState.match.decisions.slice(0, lastState.decisionsCountBefore),
      // Undoing a match- or game-winning point un-completes the match — its status was
      // only ever COMPLETED because that specific point pushed it there.
      status: 'IN_PROGRESS',
      winnerId: undefined,
    },
    history: previousHistory,
    pointLog: previousPointLog,
  };
};


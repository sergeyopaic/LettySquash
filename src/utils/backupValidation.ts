import { checkGameWinner } from './scoringEngine';
import type { LiveMatchState, SquashMatch } from '../types/squash';
import type { DatabaseSnapshot } from './database';

const integer = (value: number) => Number.isSafeInteger(value) && value >= 0;
const positive = (value: number) => integer(value) && value > 0;
const validDate = (value: string) => Number.isFinite(Date.parse(value));
const fail = (): never => { throw new Error('This backup contains inconsistent match data or invalid record values. Nothing was changed.'); };

/** Import-only checks: old local records are retained, never silently rewritten. */
const validateMatch = (match: SquashMatch) => {
  if (match.clubId && (match.player1.clubId !== match.clubId || match.player2.clubId !== match.clubId
    || !match.player1.cloudPlayerId || !match.player2.cloudPlayerId)) fail();
  const players = new Set([match.player1.id, match.player2.id]);
  const maxGames = match.matchFormat === 'BEST_OF_5' ? 5 : match.matchFormat === 'BEST_OF_3' ? 3 : 1;
  const needed = Math.ceil(maxGames / 2);
  if (!match.id.trim() || !validDate(match.date) || !positive(match.targetPoints)
    || ![match.p1GamesWon, match.p2GamesWon, match.p1HandicapStart ?? 0, match.p2HandicapStart ?? 0].every(integer)
    || (match.p1HandicapStart ?? 0) >= match.targetPoints || (match.p2HandicapStart ?? 0) >= match.targetPoints
    || match.p1GamesWon > needed || match.p2GamesWon > needed || match.games.length > maxGames
    || (match.initialServerId !== undefined && !players.has(match.initialServerId))
    || (match.winnerId !== undefined && !players.has(match.winnerId))
    || (match.fixtureSlot !== undefined && !positive(match.fixtureSlot))) fail();
  for (const [index, game] of match.games.entries()) {
    if (game.gameNumber !== index + 1 || ![game.p1Score, game.p2Score].every(integer) || !players.has(game.winnerId)) fail();
  }
  if (match.games.filter(game => game.winnerId === match.player1.id).length !== match.p1GamesWon
    || match.games.filter(game => game.winnerId === match.player2.id).length !== match.p2GamesWon) fail();
  if (match.status === 'COMPLETED') {
    // Older releases allowed Save & Exit before the format was finished. Preserve
    // those historical partial/drawn results and optional winner IDs.
    const winner = match.p1GamesWon > match.p2GamesWon ? match.player1.id : match.p2GamesWon > match.p1GamesWon ? match.player2.id : undefined;
    if ((match.winnerId !== undefined && match.winnerId !== winner) || (match.p1GamesWon === needed && match.p2GamesWon === needed)) fail();
  } else if (match.p1GamesWon === needed || match.p2GamesWon === needed || match.winnerId !== undefined) fail();
  for (const point of match.pointLog ?? []) {
    if (!positive(point.gameIndex) || point.gameIndex > maxGames || ![point.p1Score, point.p2Score].every(integer)
      || !players.has(point.scoringPlayerId) || !validDate(point.timestamp)) fail();
  }
  for (const decision of match.decisions) {
    if (!decision.id.trim() || !positive(decision.gameIndex) || decision.gameIndex > maxGames
      || ![decision.p1Score, decision.p2Score].every(integer) || !players.has(decision.requestingPlayerId)
      || !validDate(decision.timestamp)) fail();
  }
};

const validateLive = (state: LiveMatchState) => {
  const { match } = state;
  validateMatch(match);
  const players = new Set([match.player1.id, match.player2.id]);
  const gamesNeeded = match.matchFormat === 'BEST_OF_5' ? 3 : match.matchFormat === 'BEST_OF_3' ? 2 : 1;
  if (match.status === 'COMPLETED' && (!match.winnerId || Math.max(match.p1GamesWon, match.p2GamesWon) !== gamesNeeded)) fail();
  const expectedIndex = match.games.length + (match.status === 'COMPLETED' ? 0 : 1);
  if (!['IN_PROGRESS', 'COMPLETED'].includes(match.status) || state.currentGameIndex !== expectedIndex
    || ![state.p1CurrentScore, state.p2CurrentScore].every(integer)
    || (state.isGameWonModalOpen && (!state.lastGameWon || state.isGameBreakActive || match.status === 'COMPLETED'))
    || (state.isGameBreakActive && match.status === 'COMPLETED')
    || (match.status === 'IN_PROGRESS' && checkGameWinner(state.p1CurrentScore, state.p2CurrentScore, match.targetPoints, match.twoPointGap ?? true))) fail();
  if (state.lastGameWon && (!players.has(state.lastGameWon.winnerId)
    || !match.games.some(game => game.gameNumber === state.lastGameWon!.gameNumber
      && game.winnerId === state.lastGameWon!.winnerId
      && game.p1Score === state.lastGameWon!.p1Score && game.p2Score === state.lastGameWon!.p2Score))) fail();
  for (const entry of state.history) {
    if (entry.type === 'POINT' && (!players.has(entry.serverId)
      || ![entry.p1Score, entry.p2Score, entry.p1GamesWon, entry.p2GamesWon].every(integer)
      || !positive(entry.currentGameIndex) || entry.currentGameIndex > state.currentGameIndex
      || (entry.decisionsCountBefore !== undefined && (!integer(entry.decisionsCountBefore) || entry.decisionsCountBefore > match.decisions.length)))) fail();
  }
  // Live logs live outside match until save; validate them against the same players/rules.
  validateMatch({ ...match, decisions: state.decisions, pointLog: state.pointLog });
};

export const validateRecordValues = (data: DatabaseSnapshot): void => {
  if (!positive(data.settings.quickMatchTargetPoints)) fail();
  const profiles = [...data.players, ...data.matches.flatMap(match => [match.player1, match.player2]),
    ...(data.activeMatchState ? [data.activeMatchState.match.player1, data.activeMatchState.match.player2] : [])];
  for (const player of profiles) {
    // Historical names may exceed today's form limits; preserve them without truncation.
    if (!player.id.trim() || !player.name.trim() || !validDate(player.createdAt)
      || ![player.totalMatches, player.wins, player.losses].every(integer)) fail();
  }
  for (const folder of data.folders) {
    if (!folder.id.trim() || !folder.name.trim() || !validDate(folder.createdAt) || !validDate(folder.updatedAt)) fail();
  }
  for (const match of data.matches) validateMatch(match);
  if (data.activeMatchState) validateLive(data.activeMatchState);
  for (const competition of data.competitions) {
    if (!competition.id.trim() || !competition.name.trim() || !validDate(competition.createdAt)
      || (competition.targetPoints !== undefined && !positive(competition.targetPoints))
      || competition.participantIds.some(id => !id.trim())) fail();
    for (const fixture of competition.fixtures ?? []) {
      if ([fixture.round, fixture.player1FromSlot, fixture.player2FromSlot, fixture.player1LoserFromSlot, fixture.player2LoserFromSlot,
        fixture.player1GroupRank, fixture.player2GroupRank].some(value => value !== undefined && !positive(value))
        || [fixture.groupIndex, fixture.player1GroupIndex, fixture.player2GroupIndex].some(value => value !== undefined && !integer(value))) fail();
    }
  }
};

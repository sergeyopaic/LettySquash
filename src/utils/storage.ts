import type { AppSettings, Competition, Folder, LiveMatchState, Player, SquashMatch } from '../types/squash';

const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const number = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value >= 0;
const text = (value: unknown): value is string => typeof value === 'string';
const list = (value: unknown, valid: (item: unknown) => boolean) => Array.isArray(value) && value.every(valid);
const optionalText = (value: unknown) => value === undefined || text(value);
const optionalUuid = (value: unknown) => value === undefined || (text(value) && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value));
const optionalNumber = (value: unknown) => value === undefined || number(value);
const optionalBoolean = (value: unknown) => value === undefined || typeof value === 'boolean';
const optionalEnum = (value: unknown, options: string[]) => value === undefined || options.includes(String(value));

export const isPlayer = (value: unknown): value is Player => object(value)
  && text(value.id) && text(value.name) && text(value.avatarBgColor)
  && number(value.totalMatches) && number(value.wins) && number(value.losses) && text(value.createdAt)
  && optionalText(value.nickname) && optionalText(value.notes) && optionalText(value.uuid) && optionalText(value.folderId)
  && optionalUuid(value.clubId) && optionalUuid(value.cloudPlayerId)
  && ((value.clubId === undefined) === (value.cloudPlayerId === undefined))
  && optionalEnum(value.handedness, ['Right', 'Left']);

const isDecision = (value: unknown) => object(value) && text(value.id) && text(value.timestamp)
  && number(value.gameIndex) && text(value.requestingPlayerId)
  && ['YES_LET', 'NO_LET', 'STROKE'].includes(String(value.decision)) && number(value.p1Score) && number(value.p2Score);
const isPoint = (value: unknown) => object(value) && number(value.gameIndex) && text(value.scoringPlayerId)
  && number(value.p1Score) && number(value.p2Score) && typeof value.isHandout === 'boolean' && text(value.timestamp);
const isGame = (value: unknown) => object(value) && number(value.gameNumber) && number(value.p1Score)
  && number(value.p2Score) && number(value.durationSeconds) && text(value.winnerId);
const isRallyLog = (value: unknown) => value == null || (object(value) && number(value.p1Score)
  && number(value.p2Score) && text(value.scoringPlayerName) && typeof value.isHandout === 'boolean' && text(value.timestamp));
const isWonGame = (value: unknown) => value == null || (object(value) && number(value.gameNumber)
  && text(value.winnerId) && text(value.winnerName) && number(value.p1Score) && number(value.p2Score));

export const isMatch = (value: unknown): value is SquashMatch => object(value)
  && text(value.id) && text(value.date) && isPlayer(value.player1) && isPlayer(value.player2)
  && value.player1.id !== value.player2.id && number(value.p1GamesWon) && number(value.p2GamesWon)
  && list(value.games, isGame) && list(value.decisions, isDecision)
  && ['BEST_OF_3', 'BEST_OF_5', 'SINGLE_GAME'].includes(String(value.matchFormat))
  && ['FRIENDLY', 'TOURNAMENT', 'LEAGUE', 'PRACTICE'].includes(String(value.matchType))
  && ['NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'PAUSED'].includes(String(value.status))
  && number(value.targetPoints) && value.targetPoints > 0 && number(value.totalDurationSeconds)
  && (value.pointLog === undefined || list(value.pointLog, isPoint))
  && optionalText(value.winnerId) && optionalText(value.initialServerId) && optionalEnum(value.initialServeSide, ['L', 'R'])
  && optionalText(value.notes) && optionalText(value.competitionId) && optionalNumber(value.fixtureSlot)
  && optionalUuid(value.clubId)
  && optionalNumber(value.p1HandicapStart) && optionalNumber(value.p2HandicapStart)
  && optionalBoolean(value.twoPointGap) && optionalBoolean(value.isRated)
  && optionalBoolean(value.player1ColorOverride) && optionalBoolean(value.player2ColorOverride);

const isHistory = (value: unknown) => object(value) && (value.type === 'DECISION'
  || (value.type === 'POINT' && number(value.p1Score) && number(value.p2Score) && text(value.serverId)
    && ['L', 'R'].includes(String(value.serveSide)) && number(value.p1GamesWon) && number(value.p2GamesWon)
    && number(value.currentGameIndex) && isRallyLog(value.lastRallyLog)
    && optionalNumber(value.decisionsCountBefore) && optionalBoolean(value.isTimerRunningBefore) && optionalBoolean(value.isHandoutBefore)));

export const isLiveMatch = (value: unknown): value is LiveMatchState | null => value === null || (object(value)
  && isMatch(value.match) && number(value.currentGameIndex) && value.currentGameIndex >= 1
  && number(value.p1CurrentScore) && number(value.p2CurrentScore) && number(value.timerSeconds)
  && (value.clockUpdatedAt === undefined || number(value.clockUpdatedAt))
  && typeof value.isPaused === 'boolean'
  && [value.isTimerRunning, value.isGameWonModalOpen, value.isGameBreakActive, value.isGameBreakPaused, value.isHandout].every(optionalBoolean)
  && optionalNumber(value.gameBreakTimerSeconds)
  && [value.match.player1.id, value.match.player2.id].includes(String(value.currentServerId))
  && ['L', 'R'].includes(String(value.currentServeSide)) && list(value.history, isHistory)
  && list(value.pointLog, isPoint) && list(value.decisions, isDecision)
  && isRallyLog(value.lastRallyLog) && isWonGame(value.lastGameWon));

export const isSettings = (value: unknown): value is AppSettings => object(value)
  && typeof value.showMascotTips === 'boolean'
  && ['BEST_OF_3', 'BEST_OF_5', 'SINGLE_GAME'].includes(String(value.quickMatchFormat))
  && number(value.quickMatchTargetPoints) && value.quickMatchTargetPoints > 0 && typeof value.quickMatchTwoPointGap === 'boolean';
export const isFolder = (value: unknown): value is Folder => object(value) && text(value.id) && text(value.name)
  && text(value.createdAt) && text(value.updatedAt) && optionalText(value.icon);
const isFixture = (value: unknown) => object(value) && number(value.slot) && Number.isInteger(value.slot) && value.slot > 0
  && text(value.player1Id) && text(value.player2Id) && optionalNumber(value.round) && optionalBoolean(value.isBye)
  && [value.player1FromSlot, value.player2FromSlot, value.player1LoserFromSlot, value.player2LoserFromSlot,
    value.groupIndex, value.player1GroupIndex, value.player2GroupIndex, value.player1GroupRank, value.player2GroupRank].every(optionalNumber)
  && optionalEnum(value.bracketSide, ['WB', 'LB', 'GF']) && optionalEnum(value.stage, ['GROUP', 'KNOCKOUT']);
export const isCompetition = (value: unknown): value is Competition => object(value) && text(value.id) && text(value.name)
  && ['INTERCLUB_4VS4', 'LEAGUE', 'GROUPS_PLAYOFF', 'SINGLE_ELIMINATION', 'DOUBLE_ELIMINATION'].includes(String(value.format))
  && ['ACTIVE', 'COMPLETED'].includes(String(value.status)) && list(value.participantIds, text)
  && text(value.createdAt) && optionalText(value.folderAId) && optionalText(value.folderBId) && optionalNumber(value.targetPoints)
  && optionalEnum(value.matchFormat, ['BEST_OF_3', 'BEST_OF_5', 'SINGLE_GAME'])
  && (value.fixtures === undefined || list(value.fixtures, isFixture));

export const arrayOf = <T,>(valid: (value: unknown) => value is T) => (value: unknown): value is T[] => list(value, valid);

export interface StorageLoadIssue { key: string; raw: string | null }

/** Invalid data is retained for recovery before the app writes fallback state. */
export const loadFromStorage = <T,>(key: string, fallback: T, valid: (value: unknown) => value is T, onIssue?: (issue: StorageLoadIssue) => void): T => {
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(key);
    if (saved === null) return fallback;
    const parsed: unknown = JSON.parse(saved);
    if (!valid(parsed)) throw new Error('Invalid stored data shape');
    return parsed;
  } catch (error) {
    try {
      if (saved !== null) {
        const first = localStorage.getItem(`${key}_recovery`);
        if (first === null) localStorage.setItem(`${key}_recovery`, saved);
        else if (first !== saved) localStorage.setItem(`${key}_recovery_latest`, saved);
      }
    } catch { /* Storage may be blocked or full. */ }
    onIssue?.({ key, raw: saved });
    console.warn(`Letty Squash: failed to load "${key}", using defaults.`, error);
    return fallback;
  }
};

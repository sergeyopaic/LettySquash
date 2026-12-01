/**
 * King of the Court: players share one court. Two play a rally, the winner scores a
 * point, stays on and serves; the loser joins the back of the queue and the next
 * waiting player comes on. Players may join or leave between rallies. Only the starting
 * order and the event log are stored — everything else is replayed from them, so undo
 * is just "drop the last event".
 */
export interface KingPlayer { id: string; name: string; color: string }
export type KingEvent =
  | { type: 'rally'; winnerId: string }
  | { type: 'join'; player: KingPlayer }
  | { type: 'leave'; playerId: string };
export interface KingSession { players: KingPlayer[]; events: KingEvent[]; isFinished: boolean }

export const KING_STORAGE_KEY = 'letty_squash_king_of_court_v1';
/** A session starts with at least three, but carries on if only two stay. */
export const KING_START_PLAYERS = 3;
export const KING_MIN_PLAYERS = 2;
export const KING_MAX_PLAYERS = 4;

export interface KingState {
  /** [0] serves, [1] receives, the rest wait in order. */
  queue: KingPlayer[];
  /** Everyone who has taken part, including players who have left. */
  members: KingPlayer[];
  points: Record<string, number>;
  /** Rallies the current server has won in a row. */
  streak: number;
  bestStreaks: Record<string, number>;
  rallies: number;
}

/** Throws when an event could not have happened, which marks saved data as damaged. */
export const getKingState = ({ players, events }: KingSession): KingState => {
  let queue = players;
  let streak = 0;
  let rallies = 0;
  const members = new Map(players.map(p => [p.id, p]));
  const points: Record<string, number> = Object.fromEntries(players.map(p => [p.id, 0]));
  const bestStreaks: Record<string, number> = { ...points };
  for (const event of events) {
    if (event.type === 'join') {
      const { player } = event;
      if (queue.length >= KING_MAX_PLAYERS || queue.some(p => p.id === player.id)) throw new Error('Player cannot join');
      queue = [...queue, player];
      members.set(player.id, player);
      // A returning player keeps the score they left with.
      points[player.id] ??= 0;
      bestStreaks[player.id] ??= 0;
    } else if (event.type === 'leave') {
      const index = queue.findIndex(p => p.id === event.playerId);
      if (index < 0 || queue.length <= KING_MIN_PLAYERS) throw new Error('Player cannot leave');
      // Everyone behind moves up one place; a new server starts a new run.
      queue = queue.filter(p => p.id !== event.playerId);
      if (index === 0) streak = 0;
    } else {
      const [server, receiver, ...waiting] = queue;
      const serverWon = event.winnerId === server.id;
      if (!serverWon && event.winnerId !== receiver.id) throw new Error('Rally winner was not on court');
      const winner = serverWon ? server : receiver;
      const loser = serverWon ? receiver : server;
      streak = serverWon ? streak + 1 : 1;
      rallies += 1;
      points[winner.id] += 1;
      bestStreaks[winner.id] = Math.max(bestStreaks[winner.id], streak);
      queue = [winner, ...waiting, loser];
    }
  }
  return { queue, members: [...members.values()], points, streak, bestStreaks, rallies };
};

/** Returns the session unchanged when the event is not allowed right now. */
const apply = (session: KingSession, event: KingEvent): KingSession => {
  if (session.isFinished) return session;
  const next = { ...session, events: [...session.events, event] };
  try { getKingState(next); return next; } catch { return session; }
};

export const recordRally = (session: KingSession, winnerId: string) => apply(session, { type: 'rally', winnerId });
export const joinPlayer = (session: KingSession, player: KingPlayer) => apply(session, { type: 'join', player });
export const removePlayer = (session: KingSession, playerId: string) => apply(session, { type: 'leave', playerId });

export const undoLast = (session: KingSession): KingSession =>
  ({ ...session, events: session.events.slice(0, -1), isFinished: false });

export interface KingStanding { player: KingPlayer; points: number; bestStreak: number; rank: number; hasLeft: boolean }

/** Players level on points share a rank. */
export const getStandings = (session: KingSession): KingStanding[] => {
  const { queue, members, points, bestStreaks } = getKingState(session);
  const sorted = [...members].sort((a, b) => points[b.id] - points[a.id]);
  return sorted.map(player => ({
    player,
    points: points[player.id],
    bestStreak: bestStreaks[player.id],
    rank: 1 + sorted.filter(other => points[other.id] > points[player.id]).length,
    hasLeft: !queue.some(p => p.id === player.id),
  }));
};

const isPlayerRecord = (value: unknown): value is KingPlayer => {
  const p = value as KingPlayer;
  return !!p && typeof p.id === 'string' && typeof p.name === 'string' && typeof p.color === 'string';
};
const isEvent = (value: unknown): value is KingEvent => {
  const event = value as KingEvent;
  if (!event) return false;
  if (event.type === 'rally') return typeof event.winnerId === 'string';
  if (event.type === 'leave') return typeof event.playerId === 'string';
  return event.type === 'join' && isPlayerRecord(event.player);
};

export const isKingSession = (value: unknown): value is KingSession | null => {
  if (value === null) return true;
  const session = value as KingSession;
  if (!session || !Array.isArray(session.players) || !Array.isArray(session.events)
    || typeof session.isFinished !== 'boolean') return false;
  const { players, events } = session;
  if (players.length < KING_START_PLAYERS || players.length > KING_MAX_PLAYERS) return false;
  if (!players.every(isPlayerRecord) || !events.every(isEvent)) return false;
  if (new Set(players.map(p => p.id)).size !== players.length) return false;
  try { getKingState(session); return true; } catch { return false; }
};

import type { Player } from '../types/squash';

export const MAX_PLAYER_NAME_LENGTH = 40;
export const MAX_NICKNAME_LENGTH = 18;

export const normalizePlayerName = (name: string): string => name.trim().replace(/\s+/g, ' ');

export const validatePlayerName = (name: string, nickname?: string): string | undefined => {
  const normalized = normalizePlayerName(name);
  if (!normalized) return 'Please enter a player name.';
  if (normalized.length > MAX_PLAYER_NAME_LENGTH) return `Full name must be ${MAX_PLAYER_NAME_LENGTH} characters or fewer.`;
  if (nickname && normalizePlayerName(nickname).length > MAX_NICKNAME_LENGTH) return `Nickname must be ${MAX_NICKNAME_LENGTH} characters or fewer.`;
  return undefined;
};

/** Keep the stored full name intact; a referee needs a clear, short label on court. */
export const getScoreboardName = (player: Pick<Player, 'name' | 'nickname'>): string => {
  const nickname = normalizePlayerName(player.nickname ?? '');
  return nickname || normalizePlayerName(player.name).split(' ')[0] || 'Player';
};

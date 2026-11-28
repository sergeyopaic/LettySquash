import { describe, expect, it } from 'vitest';
import { getScoreboardName, MAX_NICKNAME_LENGTH, MAX_PLAYER_NAME_LENGTH, normalizePlayerName, validatePlayerName } from '../src/utils/playerNameUtils';

describe('player names', () => {
  it.each(['Alexandra van Loggerenberg', 'Christopher van Loggerenberg', 'Anna-Maria van Loggerenberg'])('accepts the club surname in %s', name => {
    expect(validatePlayerName(name)).toBeUndefined();
  });
  it('allows names at the boundary and rejects longer names', () => {
    expect(validatePlayerName('A'.repeat(MAX_PLAYER_NAME_LENGTH))).toBeUndefined();
    expect(validatePlayerName('A'.repeat(MAX_PLAYER_NAME_LENGTH + 1))).toBeTruthy();
    expect(validatePlayerName('Alex', 'A'.repeat(MAX_NICKNAME_LENGTH))).toBeUndefined();
    expect(validatePlayerName('Alex', 'A'.repeat(MAX_NICKNAME_LENGTH + 1))).toBeTruthy();
    expect(validatePlayerName('   ')).toBeTruthy();
  });
  it('normalizes whitespace and preserves surname prefixes', () => {
    expect(normalizePlayerName('  Alexandra   van  Loggerenberg ')).toBe('Alexandra van Loggerenberg');
  });
  it('uses the nickname on court without modifying the full name', () => {
    const player = { name: 'Alexandra van Loggerenberg', nickname: 'Alex' };
    expect(getScoreboardName(player)).toBe('Alex');
    expect(player.name).toBe('Alexandra van Loggerenberg');
  });
  it('uses the first word if there is no nickname', () => {
    expect(getScoreboardName({ name: 'Alexandra van Loggerenberg' })).toBe('Alexandra');
    expect(getScoreboardName({ name: 'Alexandra van Loggerenberg', nickname: '  ' })).toBe('Alexandra');
    expect(getScoreboardName({ name: 'Анна-Мария Иванова' })).toBe('Анна-Мария');
  });
  it('keeps legacy long names available for profiles and history', () => {
    const name = 'Alexandra ' + 'Long'.repeat(20);
    expect(getScoreboardName({ name })).toBe('Alexandra');
    expect(name.length).toBeGreaterThan(MAX_PLAYER_NAME_LENGTH);
  });
});

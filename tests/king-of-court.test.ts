import { describe, expect, it } from 'vitest';
import { getKingState, getStandings, isKingSession, joinPlayer, recordRally, removePlayer, undoLast, type KingSession } from '../src/utils/kingOfCourt';

const player = (id: string) => ({ id, name: id, color: '#000' });
const session = (ids: string[]): KingSession => ({ players: ids.map(player), events: [], isFinished: false });
const order = (s: KingSession) => getKingState(s).queue.map(p => p.id).join('');
const play = (s: KingSession, winners: string) => [...winners].reduce(recordRally, s);

describe('King of the Court', () => {
  it('rotates four players when the server keeps winning', () => {
    let s = session(['a', 'b', 'c', 'd']);
    const seen = ['abcd'];
    for (let i = 0; i < 3; i++) { s = recordRally(s, 'a'); seen.push(order(s)); }
    expect(seen).toEqual(['abcd', 'acdb', 'adbc', 'abcd']);
    expect(getKingState(s).points.a).toBe(3);
  });

  it('rotates when the receiver keeps winning', () => {
    let s = session(['a', 'b', 'c']);
    const seen: string[] = [];
    for (const winner of 'bca') { s = recordRally(s, winner); seen.push(order(s)); }
    expect(seen).toEqual(['bca', 'cab', 'abc']);
    expect(getKingState(s).streak).toBe(1);
  });

  it('counts points and runs over a sequence', () => {
    const next = play(session(['a', 'b', 'c']), 'aabba');
    expect(getKingState(next).points).toEqual({ a: 3, b: 2, c: 0 });
    expect(getKingState(next).bestStreaks).toEqual({ a: 2, b: 2, c: 0 });
  });

  it('adds a late player to the back of the queue, up to four', () => {
    const joined = joinPlayer(play(session(['a', 'b', 'c']), 'a'), player('d'));
    expect(order(joined)).toBe('acbd');
    expect(joinPlayer(joined, player('e'))).toBe(joined);
    expect(joinPlayer(joined, player('a'))).toBe(joined);
  });

  it('moves everyone up when the server, receiver or a waiting player leaves', () => {
    const start = play(session(['a', 'b', 'c', 'd']), 'aa'); // a serves: adbc
    expect(order(removePlayer(start, 'a'))).toBe('dbc');
    expect(getKingState(removePlayer(start, 'a')).streak).toBe(0);
    expect(order(removePlayer(start, 'd'))).toBe('abc');
    expect(getKingState(removePlayer(start, 'd')).streak).toBe(2);
    expect(order(removePlayer(start, 'c'))).toBe('adb');
  });

  it('carries on with two but not one', () => {
    const two = removePlayer(session(['a', 'b', 'c']), 'c');
    expect(order(play(two, 'b'))).toBe('ba');
    expect(removePlayer(two, 'a')).toBe(two);
  });

  it('keeps the score of a player who leaves and returns', () => {
    const left = removePlayer(play(session(['a', 'b', 'c']), 'a'), 'a');
    expect(getStandings(left)[0]).toMatchObject({ points: 1, hasLeft: true });
    const back = joinPlayer(left, player('a'));
    expect(getKingState(back).points.a).toBe(1);
    expect(order(back).endsWith('a')).toBe(true);
    expect(getKingState(back).members).toHaveLength(3);
  });

  it('ignores waiting players and finished sessions', () => {
    const start = session(['a', 'b', 'c']);
    expect(recordRally(start, 'c')).toBe(start);
    const done = { ...start, isFinished: true };
    expect(recordRally(done, 'a')).toBe(done);
    expect(joinPlayer(done, player('d'))).toBe(done);
  });

  it('undoes rallies and player changes one at a time', () => {
    const start = removePlayer(joinPlayer(play(session(['a', 'b', 'c']), 'b'), player('d')), 'b');
    expect(order(undoLast(start))).toBe('bcad');
    expect(order(undoLast(undoLast(start)))).toBe('bca');
    expect(order(undoLast(undoLast(undoLast(start))))).toBe('abc');
  });

  it('keeps every rotation consistent over a long mixed session', () => {
    let s = session(['a', 'b', 'c', 'd']);
    for (let i = 0; i < 500; i++) {
      const { queue } = getKingState(s);
      if (i % 17 === 5 && queue.length > 2) s = removePlayer(s, queue[i % queue.length].id);
      else if (i % 11 === 3 && queue.length < 4) s = joinPlayer(s, player('abcd'.split('').find(id => !queue.some(p => p.id === id))!));
      else s = recordRally(s, queue[(i * 7) % 3 === 0 ? 1 : 0].id);
      const state = getKingState(s);
      expect(new Set(state.queue.map(p => p.id)).size).toBe(state.queue.length);
      expect(Object.values(state.points).reduce((sum, n) => sum + n, 0)).toBe(state.rallies);
    }
    expect(isKingSession(JSON.parse(JSON.stringify(s)))).toBe(true);
  });

  it('shares a rank between players level on points', () => {
    expect(getStandings(play(session(['a', 'b', 'c']), 'ac')).map(s => s.rank)).toEqual([1, 1, 3]);
  });

  it('rejects damaged saved sessions', () => {
    expect(isKingSession(null)).toBe(true);
    expect(isKingSession(session(['a', 'b', 'c']))).toBe(true);
    expect(isKingSession(session(['a', 'b']))).toBe(false);
    expect(isKingSession(session(['a', 'a', 'b']))).toBe(false);
    expect(isKingSession({ ...session(['a', 'b', 'c']), events: [{ type: 'rally', winnerId: 'c' }] })).toBe(false);
    expect(isKingSession({ ...session(['a', 'b', 'c']), events: [null] })).toBe(false);
  });
});

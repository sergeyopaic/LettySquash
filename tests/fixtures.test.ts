import { describe, expect, it } from 'vitest';
import { generateRoundRobinFixtures, generateSingleEliminationBracket, generateDoubleEliminationBracket, generateGroupsPlayoffBracket, resolveFixturePlayers, getFixtureWinnerId, findFixtureMatch } from '../src/utils/fixtureUtils';
import { INITIAL_PLAYERS } from '../src/data/mockData';
import { computePlayerStats } from '../src/utils/folderUtils';
import { computeClubRatings } from '../src/utils/ratingUtils';
import { computeStandingsForFixtures } from '../src/utils/standingsUtils';
import type { CompetitionFixture, SquashMatch } from '../src/types/squash';

const ids = (n: number) => Array.from({ length: n }, (_, i) => `p${i + 1}`);
const player = (id: string) => ({ ...INITIAL_PLAYERS[0], id });
const result = (a: string, b: string, slot: number): SquashMatch => ({
  id: `m${slot}`, date: new Date(slot * 1000).toISOString(), player1: player(a), player2: player(b),
  p1GamesWon: 1, p2GamesWon: 0, games: [{ gameNumber: 1, p1Score: 11, p2Score: 5, winnerId: a, durationSeconds: 60 }],
  decisions: [], matchFormat: 'SINGLE_GAME', matchType: 'TOURNAMENT', targetPoints: 11, status: 'COMPLETED', winnerId: a,
  totalDurationSeconds: 60, competitionId: 'c', fixtureSlot: slot, isRated: true,
});

describe('competition scheduling and result resolution', () => {
  it.each([2, 3, 4, 5, 7, 8, 11, 16])('round robin covers every pair exactly once for %i players', n => {
    const fixtures = generateRoundRobinFixtures(ids(n));
    expect(fixtures).toHaveLength(n * (n - 1) / 2);
    expect(new Set(fixtures.map(f => [f.player1Id, f.player2Id].sort().join(':'))).size).toBe(fixtures.length);
    for (const round of new Set(fixtures.map(f => f.round))) {
      const entrants = fixtures.filter(f => f.round === round).flatMap(f => [f.player1Id, f.player2Id]);
      expect(new Set(entrants).size).toBe(entrants.length);
    }
  });
  it('return leg uses distinct slots and reversed sides', () => {
    const first = generateRoundRobinFixtures(ids(5));
    const both = generateRoundRobinFixtures(ids(5), { doubleRound: true });
    expect(both).toHaveLength(first.length * 2);
    expect(new Set(both.map(f => f.slot)).size).toBe(both.length);
    first.forEach((f, i) => expect(both[i + first.length]).toMatchObject({ player1Id: f.player2Id, player2Id: f.player1Id }));
  });
  const generators = { single: generateSingleEliminationBracket, double: generateDoubleEliminationBracket, groups: generateGroupsPlayoffBracket };
  for (const [name, generate] of Object.entries(generators)) {
    it.each(name === 'groups' ? [4, 5, 6, 7, 8, 11, 16] : [2, 3, 5, 7, 8, 11, 16])(`${name} resolves every fixture to distinct players for %i entrants`, n => {
      const fixtures = generate(ids(n));
      const completed: SquashMatch[] = [];
      const remaining = new Set(fixtures.filter(f => !f.isBye));
      for (let pass = 0; remaining.size > 0 && pass < fixtures.length; pass++) {
        for (const f of remaining) {
          const { player1Id, player2Id } = resolveFixturePlayers(f, fixtures, 'c', completed);
          if (!player1Id || !player2Id) continue;
          expect(player1Id).not.toBe(player2Id);
          completed.push(result(player1Id, player2Id, f.slot));
          remaining.delete(f);
        }
      }
      expect([...remaining]).toEqual([]);
      const final = fixtures.at(-1)!;
      expect(getFixtureWinnerId(final, fixtures, 'c', completed)).toBeTruthy();
      if (name === 'single') expect(completed).toHaveLength(n - 1);
    });
  }
  it('rejects undersized group-plus-knockout fields', () => {
    expect(generateGroupsPlayoffBracket(ids(3))).toEqual([]);
  });
  it('does not reuse first-leg result for the same pair in a return leg', () => {
    const fixture: CompetitionFixture = { slot: 2, player1Id: 'p2', player2Id: 'p1' };
    expect(findFixtureMatch(fixture, 'p2', 'p1', 'c', [result('p1', 'p2', 1)])).toBeUndefined();
  });
});

describe('standings and ratings', () => {
  it('does not count an undecided match as two defeats', () => {
    const match = { ...result('p1', 'p2', 1), p1GamesWon: 0, p2GamesWon: 0, games: [], winnerId: undefined };
    const stats = computePlayerStats([player('p1'), player('p2')], [match]);
    expect(stats.map(p => [p.totalMatches, p.wins, p.losses])).toEqual([[0, 0, 0], [0, 0, 0]]);
  });
  it('scopes standings by competition and participants', () => {
    const matches = [result('p1', 'p2', 1), { ...result('p2', 'p1', 2), competitionId: 'other' }, result('p3', 'p1', 3)];
    expect(computeStandingsForFixtures(['p1', 'p2'], 'c', matches).map(row => [row.playerId, row.played, row.wins])).toEqual([['p1', 1, 1], ['p2', 1, 0]]);
  });
  it('rates matches chronologically and excludes casual matches', () => {
    const players = [player('p1'), player('p2')];
    const matches = [result('p1', 'p2', 1), result('p2', 'p1', 2)];
    const ratings = computeClubRatings(players, matches);
    expect(computeClubRatings(players, [...matches].reverse())).toEqual(ratings);
    expect(ratings.p1.ratedMatches).toBe(2);
    expect(computeClubRatings(players, matches.map(m => ({ ...m, isRated: false }))).p1.rating).toBe(1000);
    expect(ratings.p1.rating + ratings.p2.rating).toBeCloseTo(2000);
  });
});


describe('imported rating identifiers', () => {
  it.each(['__proto__', 'constructor', 'toString'])('ignores a removed historical participant named %s without inherited-property lookup', id => {
    const inherited = ({} as Record<string, object>)[id];
    const saved = ['rating', 'ratedMatches'].map(key => [key, Object.getOwnPropertyDescriptor(inherited, key)] as const);
    let rating: number | undefined; let ratedMatches: number | undefined;
    try {
      const values = computeClubRatings([player('p2')], [result(id, 'p2', 1)]);
      rating = values.p2.rating; ratedMatches = values.p2.ratedMatches;
      for (const [key, descriptor] of saved) expect(Object.getOwnPropertyDescriptor(inherited, key)).toEqual(descriptor);
    } finally {
      for (const [key, descriptor] of saved) {
        if (descriptor) Object.defineProperty(inherited, key, descriptor);
        else Reflect.deleteProperty(inherited, key);
      }
    }
    expect(rating).toBe(1000);
    expect(ratedMatches).toBe(0);
  });
  it.each(['__proto__', 'constructor', 'toString'])('stores a registered participant named %s as its own rating entry', id => {
    const values = computeClubRatings([player(id), player('p2')], [result(id, 'p2', 1)]);
    expect(Object.hasOwn(values, id)).toBe(true);
    expect(values[id].ratedMatches).toBe(1);
    expect(Number.isFinite(values[id].rating)).toBe(true);
  });
});

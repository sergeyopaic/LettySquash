import type { Competition, SquashMatch } from '../types/squash';

/** A saved later round must not silently lose a winner/loser or group qualifier feeder. */
export const hasPlayedDependentFixture = (match: SquashMatch, competition: Competition, matches: SquashMatch[]): boolean => {
  if (match.fixtureSlot === undefined) return false;
  const fixtures = competition.fixtures ?? [];
  const removed = fixtures.find(fixture => fixture.slot === match.fixtureSlot);
  if (!removed) return false;
  const affected = new Set<number>([removed.slot]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const fixture of fixtures) {
      if (affected.has(fixture.slot)) continue;
      const references = [fixture.player1FromSlot, fixture.player2FromSlot, fixture.player1LoserFromSlot, fixture.player2LoserFromSlot];
      const groupFeeds = removed.stage === 'GROUP' && removed.groupIndex !== undefined && fixture.stage === 'KNOCKOUT'
        && [fixture.player1GroupIndex, fixture.player2GroupIndex].includes(removed.groupIndex);
      if (groupFeeds || references.some(slot => slot !== undefined && affected.has(slot))) {
        affected.add(fixture.slot); changed = true;
      }
    }
  }
  affected.delete(removed.slot);
  return matches.some(result => result.id !== match.id && result.competitionId === competition.id
    && result.status === 'COMPLETED' && result.fixtureSlot !== undefined && affected.has(result.fixtureSlot));
};

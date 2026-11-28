import type { Competition, SquashMatch } from '../types/squash';

/** A saved later round must not silently lose a winner/loser or group qualifier feeder. */
export const hasPlayedDependentFixture = (match: SquashMatch, competition: Competition, matches: SquashMatch[]): boolean => {
  if (match.fixtureSlot === undefined) return false;
  const fixtures = competition.fixtures ?? [];
  const removed = fixtures.find(fixture => fixture.slot === match.fixtureSlot);
  if (!removed) return false;
  const dependents = new Map<number, number[]>();
  const pending = [removed.slot];
  for (const fixture of fixtures) {
    const references = [fixture.player1FromSlot, fixture.player2FromSlot, fixture.player1LoserFromSlot, fixture.player2LoserFromSlot];
    for (const slot of references) if (slot !== undefined) {
      const targets = dependents.get(slot) ?? [];
      targets.push(fixture.slot); dependents.set(slot, targets);
    }
    if (removed.stage === 'GROUP' && removed.groupIndex !== undefined && fixture.stage === 'KNOCKOUT'
      && [fixture.player1GroupIndex, fixture.player2GroupIndex].includes(removed.groupIndex)) pending.push(fixture.slot);
  }
  const affected = new Set<number>();
  for (let index = 0; index < pending.length; index++) {
    const slot = pending[index];
    if (affected.has(slot)) continue;
    affected.add(slot);
    pending.push(...(dependents.get(slot) ?? []));
  }
  affected.delete(removed.slot);
  return matches.some(result => result.id !== match.id && result.competitionId === competition.id
    && result.status === 'COMPLETED' && result.fixtureSlot !== undefined && affected.has(result.fixtureSlot));
};

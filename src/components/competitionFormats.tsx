import React from 'react';
import type { CompetitionFormat } from '../types/squash';
import { Zap, Award, Users, Trophy, Shield } from 'lucide-react';

export const COMPETITION_FORMATS: {
  id: CompetitionFormat;
  title: string;
  desc: string;
  icon: React.ReactNode;
}[] = [
  {
    id: 'INTERCLUB_4VS4',
    title: 'Interclub 4 vs 4',
    desc: 'Club vs Club team fixture. 4 players per club matched 1vs1.',
    icon: <Zap className="w-5 h-5 text-amber-400" />,
  },
  {
    id: 'LEAGUE',
    title: 'League (Round-Robin)',
    desc: 'Every player plays against every other player in the league.',
    icon: <Award className="w-5 h-5 text-blue-500" />,
  },
  {
    id: 'GROUPS_PLAYOFF',
    title: 'Groups + Knockout',
    desc: 'Group stage qualification followed by playoff bracket.',
    icon: <Users className="w-5 h-5 text-emerald-500" />,
  },
  {
    id: 'SINGLE_ELIMINATION',
    title: 'Single Elimination',
    desc: 'Classic knockout tournament (1 loss = eliminated).',
    icon: <Trophy className="w-5 h-5 text-purple-500" />,
  },
  {
    id: 'DOUBLE_ELIMINATION',
    title: 'Double Elimination',
    desc: 'Winners and Losers brackets with one decisive Grand Final (no reset final).',
    icon: <Shield className="w-5 h-5 text-indigo-500" />,
  },
];

export const COMPETITION_FORMAT_LABELS: Record<CompetitionFormat, string> = COMPETITION_FORMATS.reduce(
  (acc, f) => ({ ...acc, [f.id]: f.title }),
  {} as Record<CompetitionFormat, string>
);


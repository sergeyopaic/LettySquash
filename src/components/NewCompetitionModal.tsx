import { ModalOverlay } from './ModalOverlay';
import React, { useState, useEffect } from 'react';
import { useSquash } from '../context/SquashContext';
import type { CompetitionFormat, Competition, CompetitionFixture, MatchFormat, Player } from '../types/squash';
import { getPlayersForFolder } from '../utils/folderUtils';
import {
  generateRoundRobinFixtures,
  generateSingleEliminationBracket,
  generateDoubleEliminationBracket,
  generateGroupsPlayoffBracket,
  computeGroupCount,
  nextPowerOfTwo,
} from '../utils/fixtureUtils';

// Applies to every bracket-based format (Single/Double Elimination, Groups+Knockout) — a
// mobile-first competition detail screen doesn't have room for a much bigger bracket, so
// this is a hard UI cap, not a rule of squash.
const BRACKET_MAX_PARTICIPANTS = 16;

// Seeding no longer has a grade to sort by (see REWORK_TODO.md Phase 1 — players are
// self-added offline, no external rating source). Win rate is the next-best proxy for
// "who's stronger" from data the app actually has; brand-new players (no matches yet)
// rank below anyone with a track record rather than being seeded as if average.
const getSeedScore = (p: Player): number => (p.totalMatches > 0 ? p.wins / p.totalMatches : -1);

const compareBySeed = (a: Player, b: Player): number =>
  getSeedScore(b) - getSeedScore(a) || b.wins - a.wins || a.name.localeCompare(b.name);
import {
  X,
  Trophy,
  Users,
  Shield,
  Award,
  Check,
  Zap,
  ChevronDown,
  ChevronLeft,
} from 'lucide-react';

interface NewCompetitionModalProps {
  isOpen: boolean;
  onClose: () => void;
  onCreated?: (competition: Competition) => void;
}

export type { CompetitionFormat };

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

type WizardStep = 'FORMAT' | 'RULES';

export const NewCompetitionModal: React.FC<NewCompetitionModalProps> = ({ isOpen, onClose, onCreated }) => {
  const { players, addCompetition, folders } = useSquash();

  const [step, setStep] = useState<WizardStep>('FORMAT');
  const [competitionName, setCompetitionName] = useState('');
  const [selectedFormat, setSelectedFormat] = useState<CompetitionFormat>('INTERCLUB_4VS4');
  const [matchFormat, setMatchFormat] = useState<MatchFormat>('BEST_OF_5');
  const [targetPoints, setTargetPoints] = useState<number>(11);

  // Standard format selected players
  const [selectedPlayerIds, setSelectedPlayerIds] = useState<string[]>(players.map((p) => p.id));

  // League-only: play every pairing twice (a "return match", second half of rounds with
  // sides swapped) instead of once.
  const [isDoubleRoundRobin, setIsDoubleRoundRobin] = useState(false);

  // Interclub 4vs4 folder selection IDs
  const [selectedFolderAId, setSelectedFolderAId] = useState<string>(folders[1]?.id ?? folders[0]?.id ?? '');
  const [selectedFolderBId, setSelectedFolderBId] = useState<string>(folders[2]?.id ?? folders[0]?.id ?? '');

  const [isCreatedToast, setIsCreatedToast] = useState(false);

  // Fresh wizard every time it's opened — this modal never unmounts between opens
  // (App.tsx always renders it), so state would otherwise carry over from last time.
  useEffect(() => {
    if (isOpen) {
      setStep('FORMAT');
      setCompetitionName('');
      setSelectedFormat('INTERCLUB_4VS4');
      setMatchFormat('BEST_OF_5');
      setTargetPoints(11);
      setSelectedPlayerIds(players.map((p) => p.id));
      setSelectedFolderAId(folders[1]?.id ?? folders[0]?.id ?? '');
      setSelectedFolderBId(folders[2]?.id ?? folders[0]?.id ?? '');
      setIsDoubleRoundRobin(false);
      setIsCreatedToast(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen]);

  const folderA = folders.find((f) => f.id === selectedFolderAId) || folders[1];
  const folderB = folders.find((f) => f.id === selectedFolderBId) || folders[2];

  const folderAName = folderA ? folderA.name : 'Folder A';
  const folderBName = folderB ? folderB.name : 'Folder B';

  // Top 4 players per folder by win rate, drawn from the real live roster (not a mock snapshot)
  const teamAPlayers = getPlayersForFolder(players, selectedFolderAId)
    .sort(compareBySeed)
    .slice(0, 4);

  const teamBPlayers = getPlayersForFolder(players, selectedFolderBId)
    .sort(compareBySeed)
    .slice(0, 4);

  // Auto-generate competition name when Interclub format or folder names change
  useEffect(() => {
    if (selectedFormat === 'INTERCLUB_4VS4' && folderAName && folderBName) {
      setCompetitionName(`${folderAName} vs ${folderBName}`);
    }
  }, [selectedFormat, selectedFolderAId, selectedFolderBId, folderAName, folderBName]);

  if (!isOpen) return null;

  const selectedFormatMeta = COMPETITION_FORMATS.find((f) => f.id === selectedFormat);

  const isBracketFormat =
    selectedFormat === 'SINGLE_ELIMINATION' || selectedFormat === 'DOUBLE_ELIMINATION' || selectedFormat === 'GROUPS_PLAYOFF';

  const handleToggleStandardPlayer = (id: string) => {
    if (selectedPlayerIds.includes(id)) {
      if (selectedPlayerIds.length > 2) {
        setSelectedPlayerIds(selectedPlayerIds.filter((pId) => pId !== id));
      } else {
        alert('Competition requires at least 2 players!');
      }
    } else {
      if (isBracketFormat && selectedPlayerIds.length >= BRACKET_MAX_PARTICIPANTS) {
        alert(`This format supports at most ${BRACKET_MAX_PARTICIPANTS} participants!`);
        return;
      }
      setSelectedPlayerIds([...selectedPlayerIds, id]);
    }
  };

  // Seeded best-to-worst by win rate, so byes (when the field isn't a power of two) go to
  // the strongest players — same fix real single-elimination draws use.
  const seededPlayerIds = [...selectedPlayerIds].sort((a, b) => {
    const playerA = players.find((p) => p.id === a);
    const playerB = players.find((p) => p.id === b);
    if (!playerA || !playerB) return 0;
    return compareBySeed(playerA, playerB);
  });

  const executeCreate = () => {
    const participantIds =
      selectedFormat === 'INTERCLUB_4VS4'
        ? [...teamAPlayers, ...teamBPlayers].map((p) => p.id)
        : selectedPlayerIds;

    // Interclub: rank #1 plays rank #1, #2 plays #2, etc. League: full round-robin, every
    // participant plays every other once. Single/Double Elimination: seeded knockout
    // bracket(s), padded to the next power of two with byes for the top seeds. Groups+
    // Knockout: seeded into groups, round-robin per group, top finishers advance to a
    // knockout bracket built the same way.
    const fixtures: CompetitionFixture[] | undefined =
      selectedFormat === 'INTERCLUB_4VS4'
        ? teamAPlayers
            .map((p, idx): CompetitionFixture | null => {
              const opponent = teamBPlayers[idx];
              return opponent ? { slot: idx + 1, round: 1, player1Id: p.id, player2Id: opponent.id } : null;
            })
            .filter((f): f is CompetitionFixture => f !== null)
        : selectedFormat === 'LEAGUE'
        ? generateRoundRobinFixtures(selectedPlayerIds, { doubleRound: isDoubleRoundRobin })
        : selectedFormat === 'SINGLE_ELIMINATION'
        ? generateSingleEliminationBracket(seededPlayerIds)
        : selectedFormat === 'DOUBLE_ELIMINATION'
        ? generateDoubleEliminationBracket(seededPlayerIds)
        : selectedFormat === 'GROUPS_PLAYOFF'
        ? generateGroupsPlayoffBracket(seededPlayerIds)
        : undefined;

    const created = addCompetition({
      name: competitionName.trim(),
      format: selectedFormat,
      participantIds,
      folderAId: selectedFormat === 'INTERCLUB_4VS4' ? selectedFolderAId : undefined,
      folderBId: selectedFormat === 'INTERCLUB_4VS4' ? selectedFolderBId : undefined,
      fixtures,
      matchFormat,
      targetPoints,
    });

    setIsCreatedToast(true);
    setTimeout(() => {
      setIsCreatedToast(false);
      onClose();
      onCreated?.(created);
    }, 1500);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!competitionName.trim()) {
      alert('Please enter a competition name!');
      return;
    }
    if (selectedFormat === 'INTERCLUB_4VS4' && (teamAPlayers.length === 0 || teamBPlayers.length === 0)) {
      alert('Both folders need at least 1 registered player to start an Interclub fixture!');
      return;
    }
    if (selectedFormat === 'LEAGUE' && selectedPlayerIds.length < 3) {
      alert('A League needs at least 3 participants — there\'s no point in a round-robin of 2!');
      return;
    }
    if (selectedFormat === 'GROUPS_PLAYOFF' && selectedPlayerIds.length < 4) {
      alert('Groups + Knockout needs at least 4 participants — enough for one real group!');
      return;
    }
    if (
      (selectedFormat === 'SINGLE_ELIMINATION' ||
        selectedFormat === 'DOUBLE_ELIMINATION' ||
        selectedFormat === 'GROUPS_PLAYOFF') &&
      selectedPlayerIds.length > BRACKET_MAX_PARTICIPANTS
    ) {
      alert(`This format supports at most ${BRACKET_MAX_PARTICIPANTS} participants — deselect a few first!`);
      return;
    }
    executeCreate();
  };

  return (
    <ModalOverlay label="Create competition" onClose={onClose} className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 cursor-pointer">
      <div
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-t-3xl sm:rounded-3xl p-5 max-w-md w-full max-h-[90vh] overflow-y-auto shadow-2xl space-y-4 animate-in slide-in-from-bottom duration-200 cursor-default"
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center space-x-2 min-w-0">
            {step === 'RULES' && !isCreatedToast && (
              <button
                type="button"
                onClick={() => setStep('FORMAT')}
                className="p-1.5 -ml-1 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer flex-shrink-0"
                title="Back to format selection"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}
            <div className="w-8 h-8 rounded-full bg-slate-900 text-amber-400 flex items-center justify-center font-bold shadow-sm flex-shrink-0">
              <Trophy className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-lg font-black text-slate-900 leading-none truncate">
                {step === 'FORMAT' ? 'Create Competition' : selectedFormatMeta?.title || 'Competition Rules'}
              </h2>
              <span className="text-[10px] font-bold text-amber-600 block mt-0.5">
                {step === 'FORMAT' ? 'Competition Formats' : 'Step 2 of 2 — Rules & Participants'}
              </span>
            </div>
          </div>
          <button aria-label="Close dialog"
            onClick={onClose}
            className="p-1 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer flex-shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Success Toast */}
        {isCreatedToast ? (
          <div className="p-6 text-center space-y-3 animate-in zoom-in duration-200">
            <div className="w-14 h-14 bg-amber-100 text-amber-700 rounded-full flex items-center justify-center mx-auto shadow-sm">
              <Check className="w-8 h-8 stroke-[3]" />
            </div>
            <h3 className="text-base font-black text-slate-900">Competition Created!</h3>
            <p className="text-xs text-slate-500 font-medium">
              "{competitionName}" has been successfully configured.
            </p>
          </div>
        ) : step === 'FORMAT' ? (
          /* ------------------------------------------------------------- */
          /* STEP 1 — FORMAT SELECTION ONLY                                 */
          /* ------------------------------------------------------------- */
          <div className="space-y-2">
            {COMPETITION_FORMATS.map((f) => (
              <button
                type="button"
                key={f.id}
                onClick={() => {
                  setSelectedFormat(f.id);
                  setStep('RULES');
                }}
                className="w-full p-3 rounded-2xl border text-left flex items-start space-x-3 transition-all cursor-pointer border-slate-200 bg-slate-50/70 hover:bg-slate-100 hover:border-slate-300 text-slate-900"
              >
                <div className="p-2 rounded-xl flex-shrink-0 mt-0.5 bg-white shadow-2xs">{f.icon}</div>
                <div className="flex-1 min-w-0">
                  <p className="text-xs font-black text-slate-900">{f.title}</p>
                  <p className="text-[10px] mt-1 leading-relaxed text-slate-500">{f.desc}</p>
                </div>
                <ChevronDown className="w-4 h-4 text-slate-300 -rotate-90 flex-shrink-0 mt-1" />
              </button>
            ))}
          </div>
        ) : (
          /* ------------------------------------------------------------- */
          /* STEP 2 — RULES + PARTICIPANTS FOR THE CHOSEN FORMAT            */
          /* ------------------------------------------------------------- */
          <form onSubmit={handleSubmit} className="space-y-4">
            {/* Competition Name */}
            <div className="space-y-1">
              <label className="text-xs font-bold text-slate-600 block">Competition Name</label>
              <input
                type="text"
                placeholder="e.g. Remuera Rackets Club vs Belmont Squash Club"
                aria-label="Competition Name"
                value={competitionName}
                onChange={(e) => setCompetitionName(e.target.value)}
                className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-900"
                required
              />
            </div>

            {/* Match Rules — same building blocks as starting a single match, just
                applied to every fixture this competition generates. */}
            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-600 block">Match Format</label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: 'BEST_OF_5', label: 'Best of 5', desc: 'First to 3 games' },
                  { id: 'BEST_OF_3', label: 'Best of 3', desc: 'First to 2 games' },
                  { id: 'SINGLE_GAME', label: 'Single Game', desc: '1 game decides it' },
                ].map((f) => (
                  <button
                    type="button"
                    key={f.id}
                    onClick={() => setMatchFormat(f.id as MatchFormat)}
                    className={`p-2.5 rounded-xl border text-center transition-all cursor-pointer ${
                      matchFormat === f.id
                        ? 'border-blue-900 bg-blue-50/80 text-blue-900 font-bold shadow-sm'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <p className="text-xs">{f.label}</p>
                    <p className="text-[9px] text-slate-400 mt-0.5">{f.desc}</p>
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-bold text-slate-600 block">Points per Game</label>
              <div className="grid grid-cols-2 gap-2">
                {[
                  { pts: 11, label: 'PARS-11', desc: 'Standard scoring' },
                  { pts: 15, label: 'PARS-15', desc: 'Some interclub leagues' },
                ].map((opt) => (
                  <button
                    type="button"
                    key={opt.pts}
                    onClick={() => setTargetPoints(opt.pts)}
                    className={`p-2.5 rounded-xl border text-center transition-all cursor-pointer ${
                      targetPoints === opt.pts
                        ? 'border-amber-500 bg-amber-50 text-amber-950 font-bold'
                        : 'border-slate-200 text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    <p className="text-xs">{opt.label}</p>
                    <p className="text-[9px] text-slate-400 mt-0.5">{opt.desc}</p>
                  </button>
                ))}
              </div>
            </div>

            {/* ------------------------------------------------------------- */}
            {/* INTERCLUB 4VS4 SPECIAL CONFIGURATOR                           */}
            {/* ------------------------------------------------------------- */}
            {selectedFormat === 'INTERCLUB_4VS4' ? (
              <div className="space-y-4 pt-2 border-t border-slate-200">
                {/* Folder Select Dropdowns */}
                <div className="grid grid-cols-2 gap-2">
                  {/* Folder A Select Dropdown */}
                  <div className="space-y-1">
                    <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block">
                      Folder A
                    </label>
                    <div className="relative">
                      <select
                        aria-label="Folder A"
                        value={selectedFolderAId}
                        onChange={(e) => {
                          const newAId = e.target.value;
                          setSelectedFolderAId(newAId);
                          if (newAId === selectedFolderBId) {
                            const other = folders.find((f) => f.id !== newAId);
                            if (other) setSelectedFolderBId(other.id);
                          }
                        }}
                        className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-900 focus:outline-none focus:ring-2 focus:ring-slate-900 appearance-none pr-8 cursor-pointer truncate"
                      >
                        {folders.map((folder) => (
                          <option key={folder.id} value={folder.id}>
                            {folder.name}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="w-4 h-4 text-slate-400 absolute right-2.5 top-3 pointer-events-none" />
                    </div>
                  </div>

                  {/* Folder B Select Dropdown */}
                  <div className="space-y-1">
                    <label className="text-[10px] font-bold text-amber-700 uppercase tracking-wider block">
                      Folder B
                    </label>
                    <div className="relative">
                      <select
                        aria-label="Folder B"
                        value={selectedFolderBId}
                        onChange={(e) => {
                          const newBId = e.target.value;
                          setSelectedFolderBId(newBId);
                          if (newBId === selectedFolderAId) {
                            const other = folders.find((f) => f.id !== newBId);
                            if (other) setSelectedFolderAId(other.id);
                          }
                        }}
                        className="w-full p-2.5 bg-amber-50/60 border border-amber-300 rounded-xl text-xs font-bold text-amber-900 focus:outline-none focus:ring-2 focus:ring-amber-500 appearance-none pr-8 cursor-pointer truncate"
                      >
                        {folders.map((folder) => (
                          <option key={folder.id} value={folder.id}>
                            {folder.name}
                          </option>
                        ))}
                      </select>
                      <ChevronDown className="w-4 h-4 text-amber-600 absolute right-2.5 top-3 pointer-events-none" />
                    </div>
                  </div>
                </div>

                {/* Team Rosters Overview (4 dedicated independent players per folder) */}
                <div className="grid grid-cols-2 gap-2">
                  {/* Folder A Roster */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold text-slate-700 uppercase truncate max-w-[120px]">
                        {folderAName}
                      </span>
                      <span className="text-[10px] font-mono font-bold text-slate-900 bg-slate-100 px-1.5 py-0.5 rounded-md">
                        {teamAPlayers.length}/4 Lineup
                      </span>
                    </div>

                    <div className="space-y-1 p-1.5 bg-slate-50 border border-slate-200 rounded-xl">
                      {teamAPlayers.length === 0 ? (
                        <div className="p-2 text-[10px] text-slate-400 font-semibold text-center">
                          No registered players in this folder yet
                        </div>
                      ) : (
                        teamAPlayers.map((p, idx) => (
                          <div
                            key={p.id}
                            className="p-1.5 rounded-lg text-xs bg-slate-900 text-white font-bold flex items-center justify-between shadow-2xs"
                          >
                            <span className="truncate text-[11px]">
                              <strong className="text-slate-400 font-mono mr-1">#{idx + 1}</strong>
                              {p.name}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  {/* Folder B Roster */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-bold text-amber-700 uppercase truncate max-w-[120px]">
                        {folderBName}
                      </span>
                      <span className="text-[10px] font-mono font-bold text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded-md border border-amber-200">
                        {teamBPlayers.length}/4 Lineup
                      </span>
                    </div>

                    <div className="space-y-1 p-1.5 bg-slate-50 border border-slate-200 rounded-xl">
                      {teamBPlayers.length === 0 ? (
                        <div className="p-2 text-[10px] text-slate-400 font-semibold text-center">
                          No registered players in this folder yet
                        </div>
                      ) : (
                        teamBPlayers.map((p, idx) => (
                          <div
                            key={p.id}
                            className="p-1.5 rounded-lg text-xs bg-amber-500 text-slate-950 font-bold flex items-center justify-between shadow-2xs"
                          >
                            <span className="truncate text-[11px]">
                              <strong className="text-slate-900 font-mono mr-1">#{idx + 1}</strong>
                              {p.name}
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>

                {(teamAPlayers.length < 4 || teamBPlayers.length < 4) && (
                  <div className="text-[10px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 font-medium leading-snug">
                    Interclub 4v4 needs 4 registered players per folder — add more players to {teamAPlayers.length < 4 ? folderAName : folderBName} first.
                  </div>
                )}

                {/* 1vs1 Automated Interclub Fixtures Preview Table */}
                <div className="space-y-1.5 bg-slate-900 text-white p-3 rounded-2xl shadow-md border border-slate-800">
                  <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                    <span className="text-[10px] font-black uppercase tracking-wider text-amber-400 flex items-center space-x-1">
                      <span>⚖️ 1vs1 Interclub Fixtures (#1 vs #1 ... #4 vs #4)</span>
                    </span>
                    <span className="text-[9px] text-slate-400 font-mono">
                      4 Matches
                    </span>
                  </div>

                  <div className="space-y-1.5 pt-1 text-xs">
                    {[0, 1, 2, 3].map((idx) => {
                      const pA = teamAPlayers[idx];
                      const pB = teamBPlayers[idx];

                      return (
                        <div
                          key={idx}
                          className="p-2 rounded-xl border bg-slate-800/80 border-slate-700/80 text-white flex items-center justify-between transition-colors"
                        >
                          <span className="text-[10px] font-mono font-bold text-slate-400 w-12 flex-shrink-0">
                            Rank #{idx + 1}
                          </span>

                          <div className="flex items-center justify-between flex-1 px-2 font-mono">
                            {/* Player A */}
                            <span className="font-bold text-white text-xs truncate max-w-[110px]">
                              {pA ? pA.name : '—'}
                            </span>

                            <span className="text-amber-400 font-black text-xs px-1">vs</span>

                            {/* Player B */}
                            <span className="font-bold text-amber-400 text-xs truncate max-w-[110px] text-right">
                              {pB ? pB.name : '—'}
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : (
              /* Standard Participants Selector for non-Interclub formats */
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="text-xs font-bold text-slate-600 block">Participants</label>
                  <span className="text-[10px] font-bold text-slate-900 bg-slate-100 px-2 py-0.5 rounded-md">
                    {selectedPlayerIds.length} / {players.length} Players
                  </span>
                </div>
                <div className="max-h-36 overflow-y-auto space-y-1 pr-1 border border-slate-200 rounded-xl p-2 bg-slate-50">
                  {players.map((p) => {
                    const isSelected = selectedPlayerIds.includes(p.id);
                    return (
                      <button
                        type="button"
                        key={p.id}
                        onClick={() => handleToggleStandardPlayer(p.id)}
                        className={`w-full p-2 rounded-xl text-xs flex items-center justify-between transition-colors cursor-pointer ${
                          isSelected
                            ? 'bg-white text-slate-900 font-bold shadow-2xs border border-slate-200'
                            : 'text-slate-500 opacity-60'
                        }`}
                      >
                        <div className="flex items-center space-x-2">
                          <span>{p.name}</span>
                        </div>
                      </button>
                    );
                  })}
                </div>

                {selectedFormat === 'LEAGUE' && (
                  <>
                    <button
                      type="button"
                      onClick={() => setIsDoubleRoundRobin(!isDoubleRoundRobin)}
                      className={`w-full p-3 rounded-xl border text-left flex items-center justify-between transition-all cursor-pointer ${
                        isDoubleRoundRobin
                          ? 'border-blue-900 bg-blue-50/80'
                          : 'border-slate-200 bg-slate-50/70 hover:bg-slate-100'
                      }`}
                    >
                      <div className="pr-2">
                        <p className="text-xs font-bold text-slate-900">Play two legs (return matches)</p>
                        <p className="text-[10px] text-slate-500 mt-0.5">
                          Every pairing is played twice — doubles the rounds and fixtures.
                        </p>
                      </div>
                      <div
                        className={`w-9 h-5 rounded-full flex-shrink-0 flex items-center px-0.5 transition-colors ${
                          isDoubleRoundRobin ? 'bg-blue-900 justify-end' : 'bg-slate-300 justify-start'
                        }`}
                      >
                        <div className="w-4 h-4 rounded-full bg-white shadow-2xs" />
                      </div>
                    </button>

                    {selectedPlayerIds.length >= 3 && (
                      <p className="text-[10px] text-slate-500 font-medium px-0.5">
                        {(() => {
                          const preview = generateRoundRobinFixtures(selectedPlayerIds, { doubleRound: isDoubleRoundRobin });
                          const roundCount = new Set(preview.map((f) => f.round ?? 1)).size;
                          return `${preview.length} fixtures across ${roundCount} round${roundCount === 1 ? '' : 's'}.`;
                        })()}
                      </p>
                    )}
                  </>
                )}

                {(selectedFormat === 'SINGLE_ELIMINATION' || selectedFormat === 'DOUBLE_ELIMINATION') &&
                  selectedPlayerIds.length >= 2 && (
                    <p className="text-[10px] text-slate-500 font-medium px-0.5">
                      {(() => {
                        const n = selectedPlayerIds.length;
                        const bracketSize = nextPowerOfTwo(n);
                        const byes = bracketSize - n;
                        const byeNote =
                          byes > 0
                            ? `${n} players don't fill a bracket of ${bracketSize} — top ${byes} seed${byes === 1 ? '' : 's'} get a bye into round 2.`
                            : `${n} players — a clean bracket of ${bracketSize}, no byes needed.`;
                        return selectedFormat === 'DOUBLE_ELIMINATION'
                          ? `${byeNote} A single loss drops you to the Losers bracket instead of eliminating you — the Grand Final is one decisive match.`
                          : byeNote;
                      })()}
                    </p>
                  )}

                {selectedFormat === 'GROUPS_PLAYOFF' && selectedPlayerIds.length >= 4 && (
                  <p className="text-[10px] text-slate-500 font-medium px-0.5">
                    {(() => {
                      const n = selectedPlayerIds.length;
                      const groupCount = computeGroupCount(n);
                      const base = Math.floor(n / groupCount);
                      const remainder = n % groupCount;
                      const sizes = Array.from({ length: groupCount }, (_, i) => base + (i < remainder ? 1 : 0));
                      const qualifiersPerGroup = groupCount === 1 ? Math.min(4, n) : 2;
                      const qualifiers = qualifiersPerGroup * groupCount;
                      const bracketSize = nextPowerOfTwo(qualifiers);
                      const groupWord = groupCount === 1 ? 'group' : 'groups';
                      return `${n} players → ${groupCount} ${groupWord} of ${sizes.join('+')} → top ${
                        groupCount === 1 ? qualifiersPerGroup : 2
                      } per group advance to a bracket of ${bracketSize}.`;
                    })()}
                  </p>
                )}
              </div>
            )}

            <button
              type="submit"
              className="w-full py-3.5 bg-slate-900 hover:bg-slate-800 text-amber-400 font-black text-xs rounded-xl shadow-md transition-transform active:scale-98 cursor-pointer flex items-center justify-center space-x-2 border border-slate-800"
            >
              <Trophy className="w-4 h-4 text-amber-400" />
              <span>Create Competition</span>
            </button>
          </form>
        )}
      </div>
    </ModalOverlay>
  );
};

import { hasPlayedDependentFixture } from '../utils/competitionIntegrity';
import type { StorageLoadIssue } from '../utils/storage';
import React, { createContext, useContext, useState, useEffect } from 'react';
import type {
  Player,
  SquashMatch,
  LiveMatchState,
  MatchFormat,
  MatchType,
  ServeSide,
  DecisionType,
  Handedness,
  AppSettings,
  Competition,
  CompetitionFormat,
  CompetitionStatus,
  CompetitionFixture,
  Folder,
} from '../types/squash';
import { loadDatabaseWithDiagnostics, saveDatabase } from '../utils/database';
import { createBackup, parseBackup, prepareRestoredDatabase } from '../utils/backupUtils';
import { computePlayerStats } from '../utils/folderUtils';
import { normalizePlayerName, validatePlayerName } from '../utils/playerNameUtils';
import confetti from 'canvas-confetti';
import { applyPoint, applyDecision, applyUndo, resetGame, restartMatch, GAME_BREAK_SECONDS } from '../utils/scoringEngine';
import { getClockMode, syncMatchClock, updateClockedMatch, type LiveMatchUpdate } from '../utils/matchClock';

export interface AddPlayerInput {
  nickname?: string;
  handedness?: Handedness;
  notes?: string;
  avatarBgColor?: string;
  folderId?: string;
}

interface SquashContextType {
  players: Player[];
  matches: SquashMatch[];
  competitions: Competition[];
  folders: Folder[];
  activeMatchState: LiveMatchState | null;
  settings: AppSettings;
  updateSettings: (newSettings: Partial<AppSettings>) => void;
  addPlayer: (name: string, options?: AddPlayerInput) => Player;
  updatePlayer: (playerId: string, updates: AddPlayerInput & { name: string; avatarBgColor: string }) => void;
  deletePlayer: (id: string) => void;
  updatePlayerFolder: (playerId: string, folderId: string) => void;
  addFolder: (name: string) => Folder;
  updateFolder: (folderId: string, name: string) => void;
  deleteFolder: (folderId: string) => void;
  startMatch: (
    player1Id: string,
    player2Id: string,
    format: MatchFormat,
    matchType: MatchType,
    initialServerId: string,
    serveSide: ServeSide,
    isRated?: boolean,
    competitionId?: string,
    targetPoints?: number,
    fixtureSlot?: number,
    twoPointGap?: boolean,
    // Per-match jersey-color overrides. Only this match's player1/player2 snapshot uses
    // them (SquashMatch stores a full copy, not a reference) — the roster Player's own
    // avatarBgColor, shown everywhere else, is never touched. Next time this player is
    // picked, their own default color is back.
    player1Color?: string,
    player2Color?: string,
    p1HandicapStart?: number,
    p2HandicapStart?: number
  ) => void;
  recordPoint: (scoringPlayerId: string) => void;
  recordDecision: (requestingPlayerId: string, decision: DecisionType) => void;
  undoLastAction: () => void;
  toggleTimer: () => void;
  pauseForHandoff: () => void;
  proceedToGameBreak: () => void;
  skipGameBreak: () => void;
  toggleGameBreakPause: () => void;
  addGameBreakTime: (secondsToAdd?: number) => void;
  toggleServeSide: () => void;
  resetCurrentGame: () => void;
  resetWholeMatch: () => void;
  finishActiveMatch: () => void;
  cancelActiveMatch: () => void;
  deleteMatch: (matchId: string) => void;
  getMatchById: (matchId: string) => SquashMatch | undefined;
  getPlayerById: (playerId: string) => Player | undefined;
  addCompetition: (input: {
    name: string;
    format: CompetitionFormat;
    participantIds: string[];
    folderAId?: string;
    folderBId?: string;
    fixtures?: CompetitionFixture[];
    matchFormat?: MatchFormat;
    targetPoints?: number;
  }) => Competition;
  setCompetitionStatus: (competitionId: string, status: CompetitionStatus) => void;
  deleteCompetition: (competitionId: string) => void;
  savedDataNeedsReview: boolean;
  loadIssues: StorageLoadIssue[];
  acceptFallbackData: () => void;
  hasStorageError: boolean;
  retrySave: () => void;
  exportDatabaseBackup: () => string;
  restoreDatabaseBackup: (contents: string) => void;
}

const SquashContext = createContext<SquashContextType | undefined>(undefined);

export const SquashProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [initialLoad] = useState(loadDatabaseWithDiagnostics);
  const initialDatabase = initialLoad.data;
  const [originId, setOriginId] = useState(() => initialDatabase.originId ?? crypto.randomUUID());
  const [savedDataNeedsReview, setSavedDataNeedsReview] = useState(initialLoad.issues.length > 0);
  const [players, setPlayers] = useState<Player[]>(initialDatabase.players);
  const [matches, setMatches] = useState<SquashMatch[]>(initialDatabase.matches);
  const [competitions, setCompetitions] = useState<Competition[]>(initialDatabase.competitions);
  const [folders, setFolders] = useState<Folder[]>(initialDatabase.folders);

  // Dynamically compute player W/L statistics based on actual matches in the log
  const computedPlayers = React.useMemo(() => {
    return computePlayerStats(players, matches);
  }, [players, matches]);

  const [settings, setSettings] = useState<AppSettings>(initialDatabase.settings);

  // Persisted so an in-progress match (and its point-by-point log) survives a page
  // reload/tab crash instead of being silently lost — previously this was purely
  // in-memory state.
  const [activeMatchState, setRawActiveMatchState] = useState<LiveMatchState | null>(() => {
    const saved = initialDatabase.activeMatchState;
    return saved ? syncMatchClock(saved, Date.now()) : null;
  });
  const setActiveMatchState = React.useCallback((action: LiveMatchUpdate) => {
    const now = Date.now();
    setRawActiveMatchState(previous => updateClockedMatch(previous, action, now));
  }, []);

  const [hasStorageError, setHasStorageError] = useState(false);
  const retrySave = React.useCallback(() => {
    if (savedDataNeedsReview) return;
    try {
      saveDatabase({ originId, players, matches, competitions, folders, settings, activeMatchState });
      setHasStorageError(false);
    } catch (error) {
      setHasStorageError(true);
      console.warn('Letty Squash: failed to save database.', error);
    }
  }, [originId, players, matches, competitions, folders, settings, activeMatchState, savedDataNeedsReview]);
  useEffect(retrySave, [retrySave]);
  useEffect(() => {
    if (!hasStorageError && !savedDataNeedsReview) return;
    const warnBeforeLeaving = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = ''; };
    window.addEventListener('beforeunload', warnBeforeLeaving);
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving);
  }, [hasStorageError, savedDataNeedsReview]);

  const exportDatabaseBackup = () => createBackup({ originId, players, matches, competitions, folders, settings, activeMatchState });
  const restoreDatabaseBackup = (contents: string) => {
    const restored = prepareRestoredDatabase(parseBackup(contents).data);
    restored.originId ??= crypto.randomUUID();
    // Commit one complete snapshot before touching live React state. Storage failure
    // leaves both the previous database and the current screen unchanged.
    try { saveDatabase(restored); }
    catch { throw new Error('Could not save the restored database. Storage may be full or blocked. Nothing was changed.'); }
    setSavedDataNeedsReview(false);
    setOriginId(restored.originId);
    previousGames.current = restored.activeMatchState?.match.games.length ?? 0;
    setPlayers(restored.players);
    setMatches(restored.matches);
    setCompetitions(restored.competitions);
    setFolders(restored.folders);
    setSettings(restored.settings);
    setRawActiveMatchState(restored.activeMatchState);
  };

  const previousGames = React.useRef(activeMatchState?.match.games.length ?? 0);
  useEffect(() => {
    const games = activeMatchState?.match.games.length ?? 0;
    if (games > previousGames.current) {
      confetti({ particleCount: activeMatchState?.match.status === 'COMPLETED' ? 100 : 60, spread: 70, origin: { y: 0.6 } });
    }
    previousGames.current = games;
  }, [activeMatchState?.match.games.length, activeMatchState?.match.status]);

  const updateSettings = (newSettings: Partial<AppSettings>) => {
    setSettings((prev) => ({ ...prev, ...newSettings }));
  };

  const clockMode = activeMatchState ? getClockMode(activeMatchState) : null;

  useEffect(() => {
    if (!clockMode) return;
    const interval = setInterval(() => setActiveMatchState(previous => previous), 1000);
    return () => clearInterval(interval);
  }, [clockMode, setActiveMatchState]);

  useEffect(() => {
    const refresh = () => setActiveMatchState(previous => previous);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('focus', refresh);
    window.addEventListener('pageshow', refresh);
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('focus', refresh);
      window.removeEventListener('pageshow', refresh);
    };
  }, [setActiveMatchState]);

  const addPlayer = (name: string, options: AddPlayerInput = {}): Player => {
    const nameError = validatePlayerName(name, options.nickname);
    if (nameError) throw new Error(nameError);
    const colors = ['#3B82F6', '#EC4899', '#10B981', '#F59E0B', '#8B5CF6', '#EF4444', '#06B6D4'];
    const randomColor = options.avatarBgColor || colors[Math.floor(Math.random() * colors.length)];
    const newPlayer: Player = {
      id: crypto.randomUUID(),
      uuid: `local_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`,
      name: normalizePlayerName(name),
      nickname: options.nickname ? normalizePlayerName(options.nickname) || undefined : undefined,
      handedness: options.handedness,
      notes: options.notes,
      avatarBgColor: randomColor,
      folderId: options.folderId,
      totalMatches: 0,
      wins: 0,
      losses: 0,
      createdAt: new Date().toISOString(),
    };
    setPlayers((prev) => [newPlayer, ...prev]);
    return newPlayer;
  };

  // Edits the roster profile AND backfills every already-played match's player1/player2
  // snapshot (SquashMatch stores a full Player copy at match-creation time, not a live
  // reference — see startMatch — so without this, a rename would only show up going
  // forward and every past match would keep displaying the old name/avatar forever).
  const updatePlayer = (playerId: string, updates: AddPlayerInput & { name: string; avatarBgColor: string }) => {
    const nameError = validatePlayerName(updates.name, updates.nickname);
    if (nameError) throw new Error(nameError);
    const patch = {
      name: normalizePlayerName(updates.name),
      nickname: updates.nickname ? normalizePlayerName(updates.nickname) || undefined : undefined,
      handedness: updates.handedness,
      notes: updates.notes,
      avatarBgColor: updates.avatarBgColor,
      folderId: updates.folderId,
    };
    const previousColor = players.find(player => player.id === playerId)?.avatarBgColor;
    const updateSnapshot = (match: SquashMatch): SquashMatch => {
      const isP1 = match.player1.id === playerId;
      const isP2 = match.player2.id === playerId;
      if (!isP1 && !isP2) return match;
      const preserveP1 = match.player1ColorOverride ?? (match.player1.avatarBgColor !== previousColor);
      const preserveP2 = match.player2ColorOverride ?? (match.player2.avatarBgColor !== previousColor);
      return { ...match,
        player1: isP1 ? { ...match.player1, ...patch, avatarBgColor: preserveP1 ? match.player1.avatarBgColor : patch.avatarBgColor } : match.player1,
        player2: isP2 ? { ...match.player2, ...patch, avatarBgColor: preserveP2 ? match.player2.avatarBgColor : patch.avatarBgColor } : match.player2,
        player1ColorOverride: isP1 ? preserveP1 : match.player1ColorOverride,
        player2ColorOverride: isP2 ? preserveP2 : match.player2ColorOverride };
    };
    setPlayers((prev) => prev.map((p) => (p.id === playerId ? { ...p, ...patch } : p)));
    setMatches(previous => previous.map(updateSnapshot));
    setActiveMatchState(previous => previous ? { ...previous, match: updateSnapshot(previous.match) } : previous);
  };

  const deletePlayer = (id: string) => {
    if (activeMatchState && [activeMatchState.match.player1.id, activeMatchState.match.player2.id].includes(id)) {
      alert('This player is in the active match. Finish or abandon it before deleting the profile.');
      return;
    }
    if (competitions.some(competition => competition.status === 'ACTIVE' && competition.participantIds.includes(id))) {
      alert('This player belongs to an active competition. Archive or delete that competition before deleting the profile.');
      return;
    }
    setPlayers((prev) => prev.filter((p) => p.id !== id));
  };

  const updatePlayerFolder = (playerId: string, folderId: string) => {
    setPlayers((prev) => prev.map((p) => (p.id === playerId ? { ...p, folderId } : p)));
  };

  const addFolder = (name: string): Folder => {
    const newFolder: Folder = {
      id: crypto.randomUUID(),
      name,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    setFolders((prev) => [newFolder, ...prev]);
    return newFolder;
  };

  const updateFolder = (folderId: string, name: string) => {
    setFolders((prev) =>
      prev.map((f) => (f.id === folderId ? { ...f, name, updatedAt: new Date().toISOString() } : f))
    );
  };

  const deleteFolder = (folderId: string) => {
    setFolders((prev) => prev.filter((f) => f.id !== folderId));
    // Players in a deleted folder aren't deleted — they just fall back to unsorted,
    // same as a player who was never filed into a folder at all.
    setPlayers((prev) =>
      prev.map((p) => (p.folderId === folderId ? { ...p, folderId: undefined } : p))
    );
  };

  const startMatch = (
    player1Id: string,
    player2Id: string,
    format: MatchFormat,
    matchType: MatchType,
    initialServerId: string,
    serveSide: ServeSide,
    isRated: boolean = false,
    competitionId?: string,
    targetPoints: number = 11,
    fixtureSlot?: number,
    twoPointGap: boolean = true,
    player1Color?: string,
    player2Color?: string,
    p1HandicapStart: number = 0,
    p2HandicapStart: number = 0
  ) => {
    if (activeMatchState) {
      alert('A match is already active. Finish or abandon it before starting another one.');
      return;
    }
    const foundP1 = players.find((p) => p.id === player1Id);
    const foundP2 = players.find((p) => p.id === player2Id);

    if (!foundP1 || !foundP2 || foundP1.id === foundP2.id) {
      alert('Choose two different players who are still in the roster before starting a match.');
      return;
    }

    if (!Number.isSafeInteger(targetPoints) || targetPoints < 1
      || ![p1HandicapStart, p2HandicapStart].every(value => Number.isSafeInteger(value) && value >= 0 && value < targetPoints)
      || !['L', 'R'].includes(serveSide)
      || (initialServerId && ![foundP1.id, foundP2.id].includes(initialServerId))) {
      alert('The match rules or starting server are invalid. Check the setup before starting.');
      return;
    }

    // Match-only jersey-color override: applied to this match's player snapshot, never to
    // the roster record (foundP1/foundP2 in `players` stay exactly as they were).
    const p1 = player1Color ? { ...foundP1, avatarBgColor: player1Color } : foundP1;
    const p2 = player2Color ? { ...foundP2, avatarBgColor: player2Color } : foundP2;

    const serverId = initialServerId && (initialServerId === p1.id || initialServerId === p2.id) ? initialServerId : p1.id;

    const newMatch: SquashMatch = {
      id: crypto.randomUUID(),
      date: new Date().toISOString(),
      clubId: p1.clubId && p1.clubId === p2.clubId ? p1.clubId : undefined,
      player1: p1,
      player2: p2,
      player1ColorOverride: !!player1Color,
      player2ColorOverride: !!player2Color,
      p1GamesWon: 0,
      p2GamesWon: 0,
      games: [],
      decisions: [],
      matchFormat: format,
      matchType: matchType,
      targetPoints,
      initialServerId: serverId,
      initialServeSide: serveSide,
      twoPointGap,
      p1HandicapStart: p1HandicapStart || undefined,
      p2HandicapStart: p2HandicapStart || undefined,
      status: 'IN_PROGRESS',
      totalDurationSeconds: 0,
      isRated,
      competitionId,
      fixtureSlot,
    };

    // A batched double submission also keeps the first accepted match.
    setActiveMatchState(previous => previous ?? {
      match: newMatch,
      currentGameIndex: 1,
      p1CurrentScore: p1HandicapStart,
      p2CurrentScore: p2HandicapStart,
      currentServerId: serverId,
      currentServeSide: serveSide,
      isPaused: false,
      decisions: [],
      isHandout: false,
      history: [],
      pointLog: [],
      timerSeconds: 0,
      isTimerRunning: true,
      isGameWonModalOpen: false,
      isGameBreakActive: false,
      isGameBreakPaused: false,
      gameBreakTimerSeconds: GAME_BREAK_SECONDS,
      lastGameWon: null,
    });
  };

  const recordPoint = (scoringPlayerId: string) => {
    setActiveMatchState(prev => prev ? applyPoint(prev, scoringPlayerId) : prev);
  };

  const recordDecision = (requestingPlayerId: string, decision: DecisionType) => {
    setActiveMatchState(prev => prev ? applyDecision(prev, requestingPlayerId, decision) : prev);
  };

  const undoLastAction = () => {
    setActiveMatchState(prev => prev ? applyUndo(prev) : prev);
  };

  const toggleTimer = () => {
    setActiveMatchState(previous => previous ? { ...previous, isTimerRunning: !previous.isTimerRunning } : previous);
  };
  const pauseForHandoff = () => {
    setActiveMatchState(previous => previous ? {...previous,isTimerRunning:false,isGameBreakPaused:true} : previous);
  };

  const proceedToGameBreak = () => {
    setActiveMatchState(previous => previous ? {
      ...previous,
      isGameWonModalOpen: false,
      isGameBreakActive: true,
      isGameBreakPaused: false,
      gameBreakTimerSeconds: GAME_BREAK_SECONDS,
    } : previous);
  };

  const toggleGameBreakPause = () => {
    setActiveMatchState(previous => previous ? { ...previous, isGameBreakPaused: !previous.isGameBreakPaused } : previous);
  };

  const addGameBreakTime = (secondsToAdd: number = 30) => {
    setActiveMatchState(previous => previous ? {
      ...previous,
      gameBreakTimerSeconds: Math.max(0, (previous.gameBreakTimerSeconds || 0) + secondsToAdd),
    } : previous);
  };

  const toggleServeSide = () => {
    setActiveMatchState(previous => previous ? {
      ...previous,
      currentServeSide: previous.currentServeSide === 'L' ? 'R' : 'L',
    } : previous);
  };

  const skipGameBreak = () => {
    setActiveMatchState(previous => previous ? {
      ...previous,
      isGameWonModalOpen: false,
      isGameBreakActive: false,
      isGameBreakPaused: false,
      isTimerRunning: true,
    } : previous);
  };

  const resetCurrentGame = () => {
    setActiveMatchState(prev => prev ? resetGame(prev) : prev);
  };

  const resetWholeMatch = () => {
    setActiveMatchState(prev => prev ? restartMatch(prev) : prev);
  };

  const finishActiveMatch = () => {
    if (!activeMatchState || activeMatchState.match.status !== 'COMPLETED' || !activeMatchState.match.winnerId) return;

    const finalMatch = {
      ...activeMatchState.match,
      status: 'COMPLETED' as const,
      pointLog: activeMatchState.pointLog,
    };

    setMatches((prev) => prev.some(match => match.id === finalMatch.id) ? prev : [finalMatch, ...prev]);

    setActiveMatchState(null);
  };

  const cancelActiveMatch = () => {
    setActiveMatchState(null);
  };

  const deleteMatch = (matchId: string) => {
    const competitionId = activeMatchState?.match.competitionId;
    if (competitionId && matches.find(match => match.id === matchId)?.competitionId === competitionId) {
      alert('Finish or abandon the active match before changing results in its competition.');
      return;
    }
    const removed = matches.find(match => match.id === matchId);
    const competition = competitions.find(item => item.id === removed?.competitionId);
    if (removed && competition && hasPlayedDependentFixture(removed, competition, matches)) {
      alert('Later rounds already use this result. Remove the dependent results first before deleting this match.');
      return;
    }
    setMatches((prev) => prev.filter((m) => m.id !== matchId));
  };

  const getMatchById = (matchId: string) => matches.find((m) => m.id === matchId);
  const getPlayerById = (playerId: string) => computedPlayers.find((p) => p.id === playerId);

  const addCompetition = (input: {
    name: string;
    format: CompetitionFormat;
    participantIds: string[];
    folderAId?: string;
    folderBId?: string;
    fixtures?: CompetitionFixture[];
    matchFormat?: MatchFormat;
    targetPoints?: number;
  }): Competition => {
    const newCompetition: Competition = {
      id: crypto.randomUUID(),
      name: input.name,
      format: input.format,
      status: 'ACTIVE',
      participantIds: input.participantIds,
      folderAId: input.folderAId,
      folderBId: input.folderBId,
      fixtures: input.fixtures,
      matchFormat: input.matchFormat,
      targetPoints: input.targetPoints,
      createdAt: new Date().toISOString(),
    };
    setCompetitions((prev) => [newCompetition, ...prev]);
    return newCompetition;
  };

  const setCompetitionStatus = (competitionId: string, status: CompetitionStatus) => {
    if (activeMatchState?.match.competitionId === competitionId && status === 'COMPLETED') {
      alert('Finish or abandon the active match before archiving its competition.');
      return;
    }
    setCompetitions((prev) =>
      prev.map((c) => (c.id === competitionId ? { ...c, status } : c))
    );
  };

  const deleteCompetition = (competitionId: string) => {
    if (activeMatchState?.match.competitionId === competitionId) {
      alert('Finish or abandon the active match before deleting its competition.');
      return;
    }
    setCompetitions((prev) => prev.filter((c) => c.id !== competitionId));
  };

  return (
    <SquashContext.Provider
      value={{
        players: computedPlayers,
        matches,
        competitions,
        folders,
        activeMatchState,
        settings,
        updateSettings,
        addPlayer,
        updatePlayer,
        deletePlayer,
        updatePlayerFolder,
        addFolder,
        updateFolder,
        deleteFolder,
        startMatch,
        recordPoint,
        recordDecision,
        undoLastAction,
        toggleTimer,
        pauseForHandoff,
        proceedToGameBreak,
        skipGameBreak,
        toggleGameBreakPause,
        addGameBreakTime,
        toggleServeSide,
        resetCurrentGame,
        resetWholeMatch,
        finishActiveMatch,
        cancelActiveMatch,
        deleteMatch,
        getMatchById,
        getPlayerById,
        addCompetition,
        setCompetitionStatus,
        deleteCompetition,
        savedDataNeedsReview,
        loadIssues: initialLoad.issues,
        acceptFallbackData: () => setSavedDataNeedsReview(false),
        hasStorageError,
        retrySave,
        exportDatabaseBackup,
        restoreDatabaseBackup,
      }}
    >
      {children}
    </SquashContext.Provider>
  );
};

export const useSquash = () => {
  const context = useContext(SquashContext);
  if (!context) {
    throw new Error('useSquash must be used within a SquashProvider');
  }
  return context;
};

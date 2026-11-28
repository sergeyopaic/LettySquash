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
import { INITIAL_PLAYERS, INITIAL_MATCHES, INITIAL_COMPETITIONS, INITIAL_FOLDERS } from '../data/mockData';
import { loadFromStorage, arrayOf, isPlayer, isMatch, isCompetition, isFolder, isSettings, isLiveMatch } from '../utils/storage';
import { computePlayerStats } from '../utils/folderUtils';
import { normalizePlayerName, validatePlayerName } from '../utils/playerNameUtils';
import confetti from 'canvas-confetti';
import { applyPoint, applyDecision, applyUndo, resetGame, restartMatch, GAME_BREAK_SECONDS } from '../utils/scoringEngine';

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
}

const SquashContext = createContext<SquashContextType | undefined>(undefined);

const LOCAL_STORAGE_PLAYERS = 'letty_squash_players_v5';
const LOCAL_STORAGE_MATCHES = 'letty_squash_matches_v7';
const LOCAL_STORAGE_SETTINGS = 'letty_squash_settings_v2';
const LOCAL_STORAGE_COMPETITIONS = 'letty_squash_competitions_v4';
const LOCAL_STORAGE_ACTIVE_MATCH = 'letty_squash_active_match_v1';
const LOCAL_STORAGE_FOLDERS = 'letty_squash_folders_v1';

const saveToStorage = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (err) {
    console.warn(`Letty Squash: failed to save "${key}" to localStorage.`, err);
  }
};

export const SquashProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [players, setPlayers] = useState<Player[]>(() =>
    loadFromStorage(LOCAL_STORAGE_PLAYERS, INITIAL_PLAYERS, arrayOf(isPlayer))
  );

  const [matches, setMatches] = useState<SquashMatch[]>(() =>
    loadFromStorage(LOCAL_STORAGE_MATCHES, INITIAL_MATCHES, arrayOf(isMatch))
  );

  const [competitions, setCompetitions] = useState<Competition[]>(() =>
    loadFromStorage(LOCAL_STORAGE_COMPETITIONS, INITIAL_COMPETITIONS, arrayOf(isCompetition))
  );

  const [folders, setFolders] = useState<Folder[]>(() =>
    loadFromStorage(LOCAL_STORAGE_FOLDERS, INITIAL_FOLDERS, arrayOf(isFolder))
  );

  // Dynamically compute player W/L statistics based on actual matches in the log
  const computedPlayers = React.useMemo(() => {
    return computePlayerStats(players, matches);
  }, [players, matches]);

  const [settings, setSettings] = useState<AppSettings>(() =>
    loadFromStorage(LOCAL_STORAGE_SETTINGS, {
      showMascotTips: true,
      quickMatchFormat: 'BEST_OF_3' as MatchFormat,
      quickMatchTargetPoints: 11,
      quickMatchTwoPointGap: true,
    }, isSettings)
  );

  // Persisted so an in-progress match (and its point-by-point log) survives a page
  // reload/tab crash instead of being silently lost — previously this was purely
  // in-memory state.
  const [activeMatchState, setActiveMatchState] = useState<LiveMatchState | null>(() =>
    loadFromStorage<LiveMatchState | null>(LOCAL_STORAGE_ACTIVE_MATCH, null, isLiveMatch)
  );

  useEffect(() => {
    saveToStorage(LOCAL_STORAGE_PLAYERS, players);
  }, [players]);

  useEffect(() => {
    saveToStorage(LOCAL_STORAGE_MATCHES, matches);
  }, [matches]);

  useEffect(() => {
    saveToStorage(LOCAL_STORAGE_COMPETITIONS, competitions);
  }, [competitions]);

  useEffect(() => {
    saveToStorage(LOCAL_STORAGE_FOLDERS, folders);
  }, [folders]);

  useEffect(() => {
    saveToStorage(LOCAL_STORAGE_ACTIVE_MATCH, activeMatchState);
  }, [activeMatchState]);

  useEffect(() => {
    saveToStorage(LOCAL_STORAGE_SETTINGS, settings);
  }, [settings]);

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

  const clockMode = activeMatchState?.match.status !== 'IN_PROGRESS' ? null
    : activeMatchState.isGameBreakActive ? (activeMatchState.isGameBreakPaused ? null : 'break')
    : activeMatchState.isTimerRunning && !activeMatchState.isGameWonModalOpen ? 'game' : null;

  useEffect(() => {
    if (!clockMode) return;
    const interval = setInterval(() => {
      setActiveMatchState(prev => {
        if (!prev || prev.match.status !== 'IN_PROGRESS') return prev;
        if (clockMode === 'break') {
          if (!prev.isGameBreakActive || prev.isGameBreakPaused) return prev;
          const remaining = Math.max(0, (prev.gameBreakTimerSeconds ?? GAME_BREAK_SECONDS) - 1);
          return { ...prev, gameBreakTimerSeconds: remaining,
            isGameBreakActive: remaining > 0, isGameBreakPaused: false,
            isTimerRunning: remaining === 0 ? true : prev.isTimerRunning };
        }
        if (!prev.isTimerRunning || prev.isGameWonModalOpen || prev.isGameBreakActive) return prev;
        return { ...prev, timerSeconds: prev.timerSeconds + 1,
          match: { ...prev.match, totalDurationSeconds: prev.match.totalDurationSeconds + 1 } };
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [clockMode]);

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
    setPlayers((prev) => prev.map((p) => (p.id === playerId ? { ...p, ...patch } : p)));
    setMatches((prev) =>
      prev.map((m) => {
        const isP1 = m.player1 && m.player1.id === playerId;
        const isP2 = m.player2 && m.player2.id === playerId;
        if (!isP1 && !isP2) return m;
        return {
          ...m,
          player1: isP1 ? { ...m.player1, ...patch } : m.player1,
          player2: isP2 ? { ...m.player2, ...patch } : m.player2,
        };
      })
    );
  };

  const deletePlayer = (id: string) => {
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
    const foundP1 = players.find((p) => p.id === player1Id) || players[0];
    const foundP2 = players.find((p) => p.id === player2Id) || players.find((p) => p.id !== foundP1?.id) || players[1];

    if (!foundP1 || !foundP2 || foundP1.id === foundP2.id) {
      alert('Please add at least 2 players before starting a match!');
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
      player1: p1,
      player2: p2,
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

    setActiveMatchState({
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
    if (!activeMatchState) return;
    setActiveMatchState({
      ...activeMatchState,
      isTimerRunning: !activeMatchState.isTimerRunning,
    });
  };

  const proceedToGameBreak = () => {
    if (!activeMatchState) return;
    setActiveMatchState({
      ...activeMatchState,
      isGameWonModalOpen: false,
      isGameBreakActive: true,
      isGameBreakPaused: false,
      gameBreakTimerSeconds: GAME_BREAK_SECONDS,
    });
  };

  const toggleGameBreakPause = () => {
    if (!activeMatchState) return;
    setActiveMatchState({
      ...activeMatchState,
      isGameBreakPaused: !activeMatchState.isGameBreakPaused,
    });
  };

  const addGameBreakTime = (secondsToAdd: number = 30) => {
    if (!activeMatchState) return;
    setActiveMatchState({
      ...activeMatchState,
      gameBreakTimerSeconds: Math.max(0, (activeMatchState.gameBreakTimerSeconds || 0) + secondsToAdd),
    });
  };

  const toggleServeSide = () => {
    if (!activeMatchState) return;
    const newSide: ServeSide = activeMatchState.currentServeSide === 'L' ? 'R' : 'L';
    setActiveMatchState({
      ...activeMatchState,
      currentServeSide: newSide,
    });
  };

  const skipGameBreak = () => {
    if (!activeMatchState) return;
    setActiveMatchState({
      ...activeMatchState,
      isGameWonModalOpen: false,
      isGameBreakActive: false,
      isGameBreakPaused: false,
      isTimerRunning: true,
    });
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

    setMatches((prev) => [finalMatch, ...prev]);

    setActiveMatchState(null);
  };

  const cancelActiveMatch = () => {
    setActiveMatchState(null);
  };

  const deleteMatch = (matchId: string) => {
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
    setCompetitions((prev) =>
      prev.map((c) => (c.id === competitionId ? { ...c, status } : c))
    );
  };

  const deleteCompetition = (competitionId: string) => {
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

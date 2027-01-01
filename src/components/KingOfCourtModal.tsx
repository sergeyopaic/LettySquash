import { appStorage } from '../utils/demoMode';
import React, { useState } from 'react';
import { Crown, Undo2, UserMinus, Users, X } from 'lucide-react';
import { useSquash } from '../context/SquashContext';
import { ModalOverlay } from './ModalOverlay';
import { loadFromStorage } from '../utils/storage';
import { MAX_PLAYER_NAME_LENGTH } from '../utils/playerNameUtils';
import {
  KING_MAX_PLAYERS, KING_MIN_PLAYERS, KING_START_PLAYERS, KING_STORAGE_KEY, getKingState, getStandings,
  isKingSession, joinPlayer, recordRally, removePlayer, undoLast, type KingPlayer, type KingSession,
} from '../utils/kingOfCourt';

const GUEST_COLORS = ['#3B82F6', '#EC4899', '#10B981', '#F59E0B'];
const primary = 'w-full py-3 bg-slate-900 hover:bg-slate-800 text-amber-400 font-bold text-sm rounded-xl disabled:opacity-40';
const secondary = 'w-full min-h-11 py-2.5 bg-white border border-slate-200 text-slate-700 font-bold text-xs rounded-xl flex items-center justify-center gap-1.5 disabled:opacity-40';
/** Equal side columns keep the middle column on the true centre of the row. */
const row = 'grid grid-cols-[2.75rem_minmax(0,1fr)_2.75rem] items-center rounded-xl border px-1.5 min-h-12';

interface PickerProps {
  candidates: KingPlayer[];
  selected?: KingPlayer[];
  disabled?: boolean;
  onPick: (player: KingPlayer) => void;
  onAddGuest: (name: string) => void;
  takenNames: string[];
}

/** Guest name field plus the roster; used both to set up and to add a late arrival. */
const PlayerPicker: React.FC<PickerProps> = ({ candidates, selected, disabled, onPick, onAddGuest, takenNames }) => {
  const [guestName, setGuestName] = useState('');
  const trimmed = guestName.trim();
  const isDuplicate = takenNames.some(name => name.toLowerCase() === trimmed.toLowerCase());
  return (
    <>
      <form
        className="flex gap-2"
        onSubmit={event => {
          event.preventDefault();
          if (!trimmed || isDuplicate || disabled) return;
          onAddGuest(trimmed);
          setGuestName('');
        }}
      >
        <input
          value={guestName}
          onChange={e => setGuestName(e.target.value)}
          maxLength={MAX_PLAYER_NAME_LENGTH}
          placeholder="Guest name"
          aria-label="Guest name"
          className="flex-1 min-w-0 px-3 py-2 rounded-xl border border-slate-200 text-sm text-center text-slate-900"
        />
        <button type="submit" disabled={!trimmed || isDuplicate || disabled} className="px-4 rounded-xl bg-slate-100 text-slate-800 text-xs font-bold disabled:opacity-40">Add</button>
      </form>
      {trimmed && isDuplicate && <p className="text-xs text-center text-rose-600 font-semibold">That name is already in the list.</p>}
      <div className="space-y-1.5 max-h-56 overflow-y-auto [scrollbar-gutter:stable_both-edges]">
        {candidates.map(player => {
          const position = selected?.findIndex(p => p.id === player.id) ?? -1;
          return (
            <button
              key={player.id}
              type="button"
              aria-pressed={selected ? position >= 0 : undefined}
              disabled={disabled && position < 0}
              onClick={() => onPick(player)}
              className={`${row} w-full text-center disabled:opacity-40 ${position >= 0 ? 'bg-amber-50 border-amber-300' : 'bg-white border-slate-200'}`}
            >
              <span className="mx-auto w-3 h-3 rounded-full" style={{ backgroundColor: player.color }} />
              <span className="text-xs font-bold text-slate-900 truncate">{player.name}</span>
              {position >= 0 && <span className="mx-auto w-6 h-6 rounded-full bg-slate-900 text-amber-400 text-[11px] font-black flex items-center justify-center">{position + 1}</span>}
            </button>
          );
        })}
      </div>
    </>
  );
};

export const KingOfCourtModal: React.FC<{ onClose: () => void }> = ({ onClose }) => {
  const { players: roster } = useSquash();
  const [session, setSession] = useState<KingSession | null>(() => loadFromStorage<KingSession | null>(KING_STORAGE_KEY, null, isKingSession));
  const [selected, setSelected] = useState<KingPlayer[]>([]);
  const [guests, setGuests] = useState<KingPlayer[]>([]);
  const [isManaging, setIsManaging] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);

  const update = (next: KingSession | null) => {
    setSession(next);
    setConfirmReset(false);
    try {
      appStorage().setItem(KING_STORAGE_KEY, JSON.stringify(next));
      setSaveFailed(false);
    } catch { setSaveFailed(true); }
  };

  const toggle = (player: KingPlayer) => setSelected(current => current.some(p => p.id === player.id)
    ? current.filter(p => p.id !== player.id)
    : current.length < KING_MAX_PLAYERS ? [...current, player] : current);

  const rosterPlayers: KingPlayer[] = roster.map(p => ({ id: p.id, name: p.name, color: p.avatarBgColor }));
  const createGuest = (name: string, index: number): KingPlayer =>
    ({ id: `guest-${Date.now()}-${index}`, name, color: GUEST_COLORS[index % GUEST_COLORS.length] });

  const renderSetup = () => {
    const candidates = [...guests, ...rosterPlayers];
    return (
      <>
        <p className="text-xs text-center text-slate-500 font-medium leading-relaxed">
          Pick {KING_START_PLAYERS} or {KING_MAX_PLAYERS} players in playing order. The first serves, the second receives, the rest wait.
          Win a rally to score, stay on and serve. For a let, replay without tapping.
        </p>
        <PlayerPicker
          candidates={candidates}
          selected={selected}
          disabled={selected.length >= KING_MAX_PLAYERS}
          onPick={toggle}
          onAddGuest={name => {
            const guest = createGuest(name, guests.length);
            setGuests(current => [guest, ...current]);
            toggle(guest);
          }}
          takenNames={candidates.map(p => p.name)}
        />
        <button type="button" className={primary} disabled={selected.length < KING_START_PLAYERS} onClick={() => { setIsManaging(false); update({ players: selected, events: [], isFinished: false }); }}>
          Start King of the Court ({selected.length}/{KING_MAX_PLAYERS})
        </button>
      </>
    );
  };

  const renderManage = (live: KingSession) => {
    const { queue, members, points } = getKingState(live);
    const isPlaying = (player: KingPlayer) => queue.some(p => p.id === player.id);
    // Players who left come first so they can return to their old score.
    const gone = members.filter(p => !isPlaying(p));
    const others = rosterPlayers.filter(p => !members.some(m => m.id === p.id));
    const isFull = queue.length >= KING_MAX_PLAYERS;
    return (
      <>
        <h3 className="text-xs font-black text-center text-slate-900">In rotation ({queue.length}/{KING_MAX_PLAYERS})</h3>
        <ol aria-label="Players in rotation" className="space-y-1.5">
          {queue.map((player, index) => (
            <li key={player.id} className={`${row} bg-slate-50 border-slate-100 text-center`}>
              <span className="text-xs font-black text-slate-500">{index + 1}</span>
              <span className="text-xs font-bold text-slate-900 truncate">{player.name} • {points[player.id]}</span>
              <button
                type="button"
                aria-label={`Remove ${player.name}`}
                disabled={queue.length <= KING_MIN_PLAYERS}
                onClick={() => update(removePlayer(live, player.id))}
                className="mx-auto w-10 h-10 rounded-lg flex items-center justify-center text-rose-600 disabled:opacity-30"
              >
                <UserMinus className="w-4 h-4" />
              </button>
            </li>
          ))}
        </ol>
        <h3 className="text-xs font-black text-center text-slate-900">Add a player</h3>
        <p className="text-[11px] text-center text-slate-500">
          {isFull ? 'The rotation is full. Remove someone first.' : 'A new player joins the back of the queue.'}
        </p>
        <PlayerPicker
          candidates={[...gone, ...others]}
          disabled={isFull}
          onPick={player => update(joinPlayer(live, player))}
          onAddGuest={name => update(joinPlayer(live, createGuest(name, members.length)))}
          takenNames={[...members, ...rosterPlayers].map(p => p.name)}
        />
        <button type="button" className={primary} onClick={() => setIsManaging(false)}>Back to the game</button>
      </>
    );
  };

  const renderLive = (live: KingSession) => {
    const { queue, points, streak, rallies } = getKingState(live);
    const [server, receiver, ...waiting] = queue;
    return (
      <>
        <p className="text-xs text-slate-500 font-semibold text-center">Rally {rallies + 1} • Tap the rally winner</p>
        <div className="grid grid-cols-2 gap-2">
          {[server, receiver].map((player, index) => (
            <button
              key={player.id}
              type="button"
              data-testid={index === 0 ? 'king-server' : 'king-challenger'}
              onClick={() => update(recordRally(live, player.id))}
              className="min-w-0 rounded-2xl px-2 py-3 min-h-44 grid grid-rows-[2rem_2.5rem_1fr] justify-items-center items-center text-center bg-slate-900 text-white active:scale-98"
            >
              <span className="text-[10px] leading-tight font-black uppercase tracking-wider text-amber-400">
                {index === 0 ? 'Serving' : 'Receiving'}
                {index === 0 && streak > 1 && <span className="block text-slate-300">{streak} in a row</span>}
              </span>
              <span className="w-full min-w-0 flex flex-col items-center gap-1">
                <span className="max-w-full text-sm font-bold truncate">{player.name}</span>
                <span className="w-8 h-1.5 rounded-full ring-1 ring-white/50" style={{ backgroundColor: player.color }} />
              </span>
              <span className="text-6xl leading-none font-black tabular-nums">{points[player.id]}</span>
            </button>
          ))}
        </div>
        {waiting.length > 0 && (
          <div className="space-y-1.5">
            <h3 className="text-xs font-black text-center text-slate-900">Waiting</h3>
            <ol className="space-y-1.5">
              {waiting.map((player, index) => (
                <li key={player.id} className={`${row} bg-slate-50 border-slate-100 text-center`}>
                  <span className="text-[10px] font-black uppercase text-slate-500">{index === 0 ? 'Next' : 'Then'}</span>
                  <span className="text-xs font-bold text-slate-800 truncate">{player.name}</span>
                  <span className="text-sm font-black text-slate-900 tabular-nums">{points[player.id]}</span>
                </li>
              ))}
            </ol>
          </div>
        )}
        <div className="grid grid-cols-2 gap-2">
          <button type="button" className={secondary} disabled={!live.events.length} onClick={() => update(undoLast(live))}>
            <Undo2 className="w-3.5 h-3.5" /><span>Undo</span>
          </button>
          <button type="button" className={secondary} onClick={() => setIsManaging(true)}>
            <Users className="w-3.5 h-3.5" /><span>Players</span>
          </button>
        </div>
        <button type="button" className={primary} disabled={!rallies} onClick={() => update({ ...live, isFinished: true })}>
          Finish session
        </button>
        <button type="button" className="w-full py-2 text-xs text-center font-semibold text-slate-500" onClick={() => confirmReset ? update(null) : setConfirmReset(true)}>
          {confirmReset ? 'Tap again to discard these scores' : 'Discard session'}
        </button>
      </>
    );
  };

  const renderResults = (finished: KingSession) => {
    const { queue, rallies } = getKingState(finished);
    return (
      <>
        <p className="text-xs text-slate-500 font-semibold text-center">Final standings • Rallies played: {rallies}</p>
        <ol className="space-y-1.5">
          {getStandings(finished).map(({ player, points, bestStreak, rank, hasLeft }) => (
            <li key={player.id} className={`${row} py-1.5 text-center ${rank === 1 ? 'bg-amber-50 border-amber-300' : 'bg-white border-slate-200'}`}>
              <span className="flex flex-col items-center text-xs font-black text-slate-500">
                {rank === 1 && <Crown className="w-4 h-4 text-amber-500" />}{rank}
              </span>
              <span className="min-w-0">
                <span className="block text-xs font-bold text-slate-900 truncate">{player.name}</span>
                <span className="block text-[10px] text-slate-500">Best run: {bestStreak}{hasLeft && ' • Left'}</span>
              </span>
              <span className="text-xl font-black text-slate-900 tabular-nums">{points}</span>
            </li>
          ))}
        </ol>
        <button type="button" className={primary} onClick={() => { setSelected(queue.length >= KING_START_PLAYERS ? queue : []); setGuests(queue.filter(p => p.id.startsWith('guest-'))); update(null); }}>
          New session
        </button>
        <button type="button" className={secondary} onClick={() => update({ ...finished, isFinished: false })}>
          Continue playing
        </button>
      </>
    );
  };

  return (
    <ModalOverlay label="King of the Court" onClose={onClose} className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-md flex items-center justify-center p-4">
      <div className="bg-white rounded-3xl p-4 max-w-sm w-full shadow-2xl space-y-3">
        <div className="grid grid-cols-[2.25rem_minmax(0,1fr)_2.25rem] items-center">
          <span aria-hidden="true" />
          <h2 className="text-base font-black text-slate-900 flex items-center justify-center gap-2">
            <Crown className="w-5 h-5 text-amber-500" /><span>King of the Court</span>
          </h2>
          <button type="button" onClick={onClose} aria-label="Close King of the Court" className="w-9 h-9 rounded-full bg-slate-100 flex items-center justify-center text-slate-600">
            <X className="w-4 h-4" />
          </button>
        </div>
        {saveFailed && <p role="alert" className="text-xs text-center text-rose-600 font-semibold">Scores could not be saved on this device. Keep this tab open.</p>}
        {!session ? renderSetup() : session.isFinished ? renderResults(session) : isManaging ? renderManage(session) : renderLive(session)}
      </div>
    </ModalOverlay>
  );
};

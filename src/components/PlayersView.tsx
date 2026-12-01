import { CardKeyboardAction } from './CardKeyboardAction';
import React from 'react';
import { useSquash } from '../context/SquashContext';
import type { Player } from '../types/squash';
import { Plus, Trash2, Pencil, ChevronRight } from 'lucide-react';
import { computeClubRatings } from '../utils/ratingUtils';

interface PlayersViewProps {
  openAddPlayerModal: () => void;
  openEditPlayerModal: (player: Player) => void;
  onSelectPlayerProfile?: (player: Player) => void;
  // Folder system disabled for now — roster is unified. See the matching note in
  // DashboardView.tsx to re-enable (this prop, and the per-player folder <select>
  // further down, both come back together).
  // activeFolder?: Folder;
}

export const PlayersView: React.FC<PlayersViewProps> = ({
  openAddPlayerModal,
  openEditPlayerModal,
  onSelectPlayerProfile,
}) => {
  const { players, matches, deletePlayer } = useSquash();

  // Roster is unified for now — every player counts, not just whichever folder happened
  // to be active (see the disabled activeFolder prop above).
  const folderPlayers = players;
  const folderMatches = matches;
  const ratings = computeClubRatings(folderPlayers, folderMatches);

  const getWinRate = (wins: number, total: number) => {
    if (!total) return '0%';
    return `${Math.round((wins / total) * 100)}%`;
  };

  return (
    <div className="pb-24 pt-2 px-4 space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-black text-slate-900 tracking-tight">Players</h1>
          <p className="text-xs text-slate-500">{folderPlayers.length} active profiles</p>
        </div>
        <button
          onClick={openAddPlayerModal}
          className="bg-slate-900 hover:bg-slate-800 text-amber-400 font-bold text-xs px-3.5 py-2 rounded-xl flex items-center space-x-1.5 shadow-sm transition-transform active:scale-95 border border-slate-800"
        >
          <Plus className="w-4 h-4 stroke-[3]" />
          <span>Add Player</span>
        </button>
      </div>

      <div className="space-y-3">
        {folderPlayers.length === 0 && (
          <p className="ios-card rounded-2xl p-6 text-center text-xs font-semibold text-slate-500">No players yet. Add the first player to get started.</p>
        )}
        {folderPlayers.map((player) => {
          const winRate = getWinRate(player.wins, player.totalMatches);
          return (
            <div
              key={player.id}
              onClick={() => {
                if (onSelectPlayerProfile) onSelectPlayerProfile(player);
              }}
              className="relative group ios-card p-4 space-y-3 hover:border-slate-300 transition-colors cursor-pointer" data-card-action
            >
              <CardKeyboardAction label={`Open profile for ${player.name}`} onActivate={() => {
                if (onSelectPlayerProfile) onSelectPlayerProfile(player);
              }} disabled={!onSelectPlayerProfile} />
              <div className="flex items-center justify-between">
                <div className="flex items-center space-x-3">
                  <div
                    className="w-12 h-12 rounded-2xl text-white font-black flex items-center justify-center text-lg shadow-md"
                    style={{ backgroundColor: player.avatarBgColor }}
                  >
                    {player.name.charAt(0)}
                  </div>

                  <div>
                    <div className="flex items-center space-x-1.5">
                      <h3 className="font-bold text-slate-900 text-sm group-hover:text-amber-700 transition-colors">
                        {player.name}
                      </h3>
                    </div>
                    {player.handedness && (
                      <div className="flex items-center space-x-2 text-[10px] text-slate-500 mt-0.5">
                        <span>{player.handedness === 'Right' ? 'Right-handed' : 'Left-handed'}</span>
                      </div>
                    )}

                    {/* Per-player folder reassignment — disabled along with the rest of
                        the folder system (see the note near the activeFolder prop above).
                    <div className="flex items-center space-x-1 mt-1" onClick={(e) => e.stopPropagation()}>
                      <MapPin className="w-3 h-3 text-slate-400 flex-shrink-0" />
                      <select
                        value={getPlayerFolderId(player) ?? ''}
                        onChange={(e) => updatePlayerFolder(player.id, e.target.value)}
                        className="text-[10px] font-semibold text-slate-500 bg-transparent border-none focus:outline-none cursor-pointer -ml-0.5 py-0"
                        title="Reassign this player to a different folder"
                      >
                        <option value="">No folder</option>
                        {folders.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    */}
                  </div>
                </div>

                <div className="flex items-center space-x-1">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      openEditPlayerModal(player);
                    }}
                    className="text-slate-300 hover:text-blue-700 p-1.5 rounded-lg transition-colors"
                    title="Edit profile"
                  >
                    <Pencil className="w-4 h-4" />
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      if (confirm(`Delete profile for ${player.name}?`)) {
                        deletePlayer(player.id);
                      }
                    }}
                    className="text-slate-300 hover:text-rose-500 p-1.5 rounded-lg transition-colors mr-1"
                    title="Delete profile"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                  <ChevronRight className="w-4 h-4 text-slate-400 group-hover:text-slate-700 transition-transform flex-shrink-0" />
                </div>
              </div>

              {/* Player Stats Grid */}
              <div className="grid grid-cols-4 gap-2 pt-2 border-t border-slate-100 text-center">
                <div className="bg-slate-50 p-2 rounded-xl">
                  <p className="text-[10px] font-semibold text-slate-400">Matches</p>
                  <p className="text-xs font-bold text-slate-800 mt-0.5">{player.totalMatches}</p>
                </div>
                <div className="bg-slate-50 p-2 rounded-xl">
                  <p className="text-[10px] font-semibold text-slate-400">W / L</p>
                  <p className="text-xs font-bold text-slate-900 mt-0.5">
                    {player.wins} / {player.losses}
                  </p>
                </div>
                <div className="bg-amber-50 p-2 rounded-xl border border-amber-100">
                  <p className="text-[10px] font-semibold text-amber-800">Win Rate</p>
                  <p className="text-xs font-bold text-amber-900 mt-0.5">{winRate}</p>
                </div>
                <div
                  className="bg-blue-50 p-2 rounded-xl border border-blue-100"
                  title="Rating — from rated matches recorded in this app."
                >
                  <p className="text-[10px] font-semibold text-blue-700">Rating</p>
                  <p className="text-xs font-bold text-blue-900 mt-0.5">
                    {ratings[player.id]?.ratedMatches ? Math.round(ratings[player.id].rating) : 'New'}
                  </p>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};

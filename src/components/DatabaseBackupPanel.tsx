import { downloadStorageRecovery, getStorageRecoveryRecords } from '../utils/storageRecovery';
import React, { useEffect, useRef, useState } from 'react';
import { useSquash } from '../context/SquashContext';
import { downloadBackup, MAX_BACKUP_BYTES, parseBackup, type DatabaseBackup } from '../utils/backupUtils';

export const DatabaseBackupPanel: React.FC = () => {
  const { players, matches, loadIssues, exportDatabaseBackup, restoreDatabaseBackup } = useSquash();
  const input = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<{ backup: DatabaseBackup; contents: string; name: string } | null>(null);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [offlineReady, setOfflineReady] = useState(false);
  const [hasRecovery] = useState(() => getStorageRecoveryRecords(loadIssues).length > 0);
  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
    let disposed = false;
    void navigator.serviceWorker.ready.then(() => { if (!disposed) setOfflineReady(true); });
    return () => { disposed = true; };
  }, []);

  const exportBackup = () => {
    setError('');
    try { downloadBackup(exportDatabaseBackup()); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not create a backup.'); }
  };

  const chooseFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setPreview(null);
    setMessage('');
    setError('');
    setBusy(true);
    try {
      if (file.size > MAX_BACKUP_BYTES) throw new Error('This backup is too large. The limit is 10 MB.');
      const contents = await file.text();
      setPreview({ backup: parseBackup(contents), contents, name: file.name });
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not read this backup.'); }
    finally { setBusy(false); }
  };

  const restore = () => {
    if (!preview) return;
    setError('');
    try {
      restoreDatabaseBackup(preview.contents);
      setPreview(null);
      setMessage('Backup restored. Any saved match is paused and ready to resume.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not restore this backup.'); }
  };

  return (
    <div className="space-y-3 text-xs">
      {import.meta.env.PROD && 'serviceWorker' in navigator && (
        <p role="status" aria-label="Offline availability" className="text-slate-600 px-1">
          {offlineReady ? 'Offline startup is ready on this device.' : 'Preparing offline startup. Keep Letty open while online.'}
        </p>
      )}
      <div className="p-3 bg-slate-50 rounded-2xl space-y-2">
        <h3 className="font-bold text-slate-900">Back up your database</h3>
        <p className="text-slate-600">Save players, match history, competitions, folders, settings and any active match to a file. Keep it somewhere safe; it includes player notes.</p>
        <button type="button" onClick={exportBackup} className="w-full rounded-xl bg-slate-900 text-white font-bold px-3 py-3">Download database backup</button>
      </div>
      <div className="p-3 bg-slate-50 rounded-2xl space-y-2">
        <h3 className="font-bold text-slate-900">Restore a backup</h3>
        <p className="text-slate-600">Choose a Letty backup to review before replacing this device’s data. Backups transfer a copy; they do not sync devices.</p>
        <input ref={input} type="file" accept=".json,application/json" aria-label="Choose database backup file" onChange={chooseFile} className="hidden" />
        <button type="button" disabled={busy} onClick={() => input.current?.click()} className="w-full rounded-xl border border-slate-300 text-slate-900 font-bold px-3 py-3 disabled:opacity-50">
          {busy ? 'Checking backup…' : 'Choose backup file'}
        </button>
      </div>
      {hasRecovery && <div className="p-3 bg-amber-50 border border-amber-200 rounded-2xl space-y-2">
        <h3 className="font-bold text-slate-900">Original recovery records</h3>
        <p className="text-slate-700">Download original records retained after a loading error. These files are for repair, include private player notes, and cannot be restored here as a normal backup.</p>
        <button type="button" onClick={() => {
          try { downloadStorageRecovery(loadIssues); setError(''); }
          catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not download recovery records.'); }
        }} className="w-full rounded-xl border border-amber-400 text-amber-950 font-bold px-3 py-3">Download recovery records</button>
      </div>}
      {preview && (
        <div className="border border-amber-300 bg-amber-50 rounded-2xl p-3 space-y-3" role="region" aria-label="Backup preview">
          <h3 className="font-black text-slate-900">Replace this device’s data?</h3>
          <p className="text-slate-600 break-words">{preview.name} · {new Date(preview.backup.exportedAt).toLocaleString()}</p>
          <dl className="grid grid-cols-2 gap-1 text-slate-800">
            <dt>Players</dt><dd>{preview.backup.data.players.length}</dd>
            <dt>Saved matches</dt><dd>{preview.backup.data.matches.length}</dd>
            <dt>Competitions</dt><dd>{preview.backup.data.competitions.length}</dd>
            <dt>Folders</dt><dd>{preview.backup.data.folders.length}</dd>
            <dt>Active match</dt><dd>{preview.backup.data.activeMatchState ? 'Included — restored paused' : 'None'}</dd>
          </dl>
          <p className="font-semibold text-amber-950">This replaces your current {players.length} players and {matches.length} saved matches, all competitions and settings, and any active match. It does not merge records. Download your current backup first if you want to keep it.</p>
          <button type="button" onClick={restore} className="w-full rounded-xl bg-rose-600 text-white font-bold px-3 py-3">Replace data and restore</button>
          <button type="button" onClick={() => setPreview(null)} className="w-full rounded-xl border border-amber-300 text-slate-900 font-bold px-3 py-2">Cancel restore</button>
        </div>
      )}
      {error && <p role="alert" className="rounded-xl bg-rose-50 text-rose-800 p-3 font-semibold">{error}</p>}
      {message && <p role="status" className="rounded-xl bg-emerald-50 text-emerald-800 p-3 font-semibold">{message}</p>}
    </div>
  );
};

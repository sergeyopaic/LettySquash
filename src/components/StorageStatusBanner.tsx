import React, { useState } from 'react';
import { useSquash } from '../context/SquashContext';
import { downloadBackup } from '../utils/backupUtils';

/** A real failed write must never look like a successfully saved score. */
export const StorageStatusBanner: React.FC = () => {
  const { hasStorageError, retrySave, exportDatabaseBackup } = useSquash();
  const [backupError, setBackupError] = useState('');
  if (!hasStorageError) return null;
  const backup = () => {
    try { downloadBackup(exportDatabaseBackup()); setBackupError(''); }
    catch (cause) { setBackupError(cause instanceof Error ? cause.message : 'Could not create a backup.'); }
  };
  return <div role="alert" aria-label="Unsaved changes" className="bg-rose-50 border-b border-rose-200 px-4 py-3 text-xs text-rose-950 space-y-2">
    <p className="font-bold">Changes are not saved on this device.</p>
    <p>Keep Letty open. Retry saving or download a backup before leaving.</p>
    <div className="flex flex-wrap gap-2">
      <button type="button" onClick={retrySave} className="rounded-xl bg-rose-800 text-white font-bold px-3 py-2">Retry saving</button>
      <button type="button" onClick={backup} className="rounded-xl border border-rose-300 font-bold px-3 py-2">Download unsaved backup</button>
    </div>
    {backupError && <p>{backupError}</p>}
  </div>;
};

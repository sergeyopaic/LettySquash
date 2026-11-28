import React, { useState } from 'react';
import { useSquash } from '../context/SquashContext';
import { downloadStorageRecovery } from '../utils/storageRecovery';

export const StorageRecoveryNotice: React.FC = () => {
  const { savedDataNeedsReview, loadIssues, acceptFallbackData } = useSquash();
  const [error, setError] = useState('');
  if (!savedDataNeedsReview) return null;
  const download = () => {
    try { downloadStorageRecovery(loadIssues); setError(''); }
    catch (cause) { setError(cause instanceof Error ? cause.message : 'Could not download original records.'); }
  };
  return <section role="alert" aria-label="Saved data needs review" className="bg-amber-50 border-b border-amber-300 px-4 py-3 text-xs text-amber-950 space-y-2">
    <h2 className="font-bold">Some saved data could not be loaded.</h2>
    <p>Letty is showing fallback data. Saving is paused to protect the original database.</p>
    <p>Download the original records for repair, or restore a known backup in Settings → Data. A recovery file is not a normal backup.</p>
    <div className="flex flex-wrap gap-2">
      <button type="button" onClick={download} className="rounded-xl bg-amber-950 text-white font-bold px-3 py-2">Download original records</button>
      <button type="button" onClick={acceptFallbackData} className="rounded-xl border border-amber-500 font-bold px-3 py-2">Replace saved database with fallback data</button>
    </div>
    {error && <p>{error}</p>}
  </section>;
};

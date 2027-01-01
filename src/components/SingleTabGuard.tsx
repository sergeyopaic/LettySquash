import React, { useEffect, useState } from 'react';
import { isDemo } from '../utils/demoMode';

/** Mount storage writers only while this tab owns the origin-wide editing lock. */
export const SingleTabGuard: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [status, setStatus] = useState<'checking' | 'ready' | 'blocked' | 'unsupported' | 'error'>('checking');
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    // Every demo tab has its own records, so there is nothing to lock.
    if (isDemo()) { setStatus('ready'); return; }
    if (!navigator.locks) {
      setStatus('unsupported');
      return;
    }
    let disposed = false;
    let release: (() => void) | undefined;
    setStatus('checking');
    void navigator.locks.request('letty-squash-database-editor', { mode: 'exclusive', ifAvailable: true }, async lock => {
      if (disposed) return;
      if (!lock) { setStatus('blocked'); return; }
      setStatus('ready');
      await new Promise<void>(resolve => { release = resolve; });
    }).catch(() => { if (!disposed) setStatus('error'); });
    return () => {
      disposed = true;
      release?.();
    };
  }, [attempt]);

  if (status === 'ready') return <>{children}</>;
  return (
    <main className="min-h-screen bg-slate-950 flex items-center justify-center p-6">
      <section className="bg-white rounded-3xl p-6 max-w-sm w-full space-y-4 text-center" role="status" aria-live="polite">
        <h1 className="text-xl font-black text-slate-900">
          {status === 'checking' ? 'Opening Letty…' : status === 'blocked' ? 'Letty is open in another tab' : 'Unable to open Letty safely'}
        </h1>
        <p className="text-sm text-slate-600">
          {status === 'checking' ? 'Checking that your match has one scorekeeper.'
            : status === 'blocked' ? 'Keep scoring in the other tab. To use this one, close the other Letty tab first, then check again. Your saved match will be loaded here.'
              : status === 'unsupported' ? 'This browser cannot protect your match from changes in another tab. Open Letty over HTTPS in a current browser.'
                : 'Could not secure access to your saved matches. Please try again.'}
        </p>
        {(status === 'blocked' || status === 'error') && (
          <button type="button" onClick={() => setAttempt(value => value + 1)} className="w-full py-3 px-4 bg-amber-400 text-slate-950 font-bold rounded-xl">
            Check again
          </button>
        )}
      </section>
    </main>
  );
};

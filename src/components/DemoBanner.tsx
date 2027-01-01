import React from 'react';
import { isDemo } from '../utils/demoMode';

export const DemoBanner: React.FC = () => {
  if (!isDemo()) return null;
  return <div role="note" aria-label="Demo" className="bg-slate-900 px-4 py-2 text-xs text-slate-100 flex items-center justify-between gap-3">
    <p><strong className="text-amber-400">Demo</strong> with sample matches. Changes go when you close the tab.</p>
    <a href="/" className="shrink-0 font-bold text-amber-400 underline underline-offset-2 py-1">Start empty</a>
  </div>;
};

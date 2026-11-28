import React, { useEffect, useState } from 'react';

export const OfflineUpdateBanner: React.FC<{ hasActiveMatch: boolean; hasUnsavedChanges?: boolean }> = ({ hasActiveMatch, hasUnsavedChanges = false }) => {
  const [waiting, setWaiting] = useState<ServiceWorker | null>(null);
  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
    let disposed = false;
    let registration: ServiceWorkerRegistration | undefined;
    let installing: ServiceWorker | null = null;
    const check = () => {
      if (!disposed) setWaiting(navigator.serviceWorker.controller && registration?.waiting?.state === 'installed' ? registration.waiting : null);
    };
    const onStateChange = () => check();
    const onUpdate = () => {
      installing?.removeEventListener('statechange', onStateChange);
      installing = registration?.installing ?? null;
      installing?.addEventListener('statechange', onStateChange);
    };
    void navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then(value => {
      registration = value;
      if (disposed) return;
      check();
      registration.addEventListener('updatefound', onUpdate);
      onUpdate();
    }).catch(error => console.warn('Letty Squash: offline setup is unavailable.', error));
    return () => {
      disposed = true;
      registration?.removeEventListener('updatefound', onUpdate);
      installing?.removeEventListener('statechange', onStateChange);
    };
  }, []);

  const applyUpdate = () => {
    if (!waiting || hasActiveMatch || hasUnsavedChanges) return;
    navigator.serviceWorker.addEventListener('controllerchange', () => window.location.reload(), { once: true });
    waiting.postMessage({ type: 'APPLY_UPDATE' });
  };

  if (!waiting) return null;
  return (
    <div role="status" className="bg-amber-50 border-b border-amber-200 px-4 py-3 text-xs text-slate-900 flex items-center gap-3">
      <p className="flex-1">{hasUnsavedChanges ? 'An update is ready. Save your changes successfully before updating.' : hasActiveMatch ? 'An update is ready. Save or abandon your match before updating.' : 'An update is ready. Your saved data will be kept.'}</p>
      <button type="button" disabled={hasActiveMatch || hasUnsavedChanges} onClick={applyUpdate} className="bg-slate-900 text-white font-bold rounded-xl px-3 py-2 disabled:opacity-40">Update Letty</button>
    </div>
  );
};

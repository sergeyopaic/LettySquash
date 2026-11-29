import { useEffect, useRef, useState } from 'react';

interface Turnstile {
  render(element: HTMLElement, options: { sitekey: string; callback(token: string): void; 'expired-callback'(): void; 'error-callback'(): void }): string;
  remove(id: string): void;
}
declare global { interface Window { turnstile?: Turnstile } }

let scriptReady: Promise<void> | undefined;
function loadScript() {
  if (window.turnstile) return Promise.resolve();
  scriptReady ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => { script.remove(); scriptReady = undefined; reject(new Error('Verification could not load. Reopen Club access to retry.')); };
    document.head.append(script);
  });
  return scriptReady;
}

export function ClubCaptcha({ siteKey, onToken }: { siteKey: string; onToken(token: string): void }) {
  const container = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let cancelled = false;
    let widget: string | undefined;
    void loadScript().then(() => {
      if (cancelled || !container.current || !window.turnstile) return;
      widget = window.turnstile.render(container.current, {
        sitekey: siteKey, callback: token => { if (!cancelled) { onToken(token); setError(''); } },
        'expired-callback': () => { if (!cancelled) onToken(''); },
        'error-callback': () => { if (!cancelled) { onToken(''); setError('Verification failed. Reopen Club access to retry.'); } },
      });
    }).catch(reason => { if (!cancelled) setError(reason instanceof Error ? reason.message : 'Verification failed.'); });
    return () => { cancelled = true; if (widget) window.turnstile?.remove(widget); };
  }, [siteKey, onToken]);
  return <div><div ref={container} />{error && <p role="alert" className="text-sm text-red-700">{error}</p>}</div>;
}

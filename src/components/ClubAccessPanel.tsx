import { useEffect, useRef, useState } from 'react';
import { getClubAccessApi, type AdminAccess, type ClubAccessApi, type ClubDevice, type ClubRole, type MyAccess } from '../lib/clubAccess';
import { ModalOverlay } from './ModalOverlay';
import { ClubCaptcha } from './ClubCaptcha';
import { ClubDataPanel } from './ClubDataPanel';
import { ClubSyncPanel, LocalClubSyncControls } from './ClubSyncPanel';
import { getClubSyncEngine } from '../lib/clubSyncClient';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const input = 'w-full rounded-xl border border-slate-300 p-2 text-sm text-slate-900 bg-white';
const button = 'rounded-xl bg-blue-900 px-3 py-2 text-sm font-bold text-white disabled:opacity-50';
interface Draft { id: string; code: string }
const draftKey = (device: string, club: string) => `letty-club-request:${device}:${club}`;
function readDraft(device: string, club: string): Draft | null {
  try {
    const value = JSON.parse(sessionStorage.getItem(draftKey(device, club)) ?? 'null');
    return value && uuid.test(value.id) && /^[A-F0-9]{8}$/.test(value.code) ? value : null;
  } catch { return null; }
}
const date = (value: string | null) => value ? new Date(value).toLocaleString() : 'No expiry';
function deviceStatus(device: ClubDevice) {
  if (device.revoked_at || device.membership_status !== 'active') return 'Revoked';
  if (!device.session_active) return 'Signed out or expired';
  if ([device.expires_at, device.membership_expires_at].some(value => value && Date.parse(value) <= Date.now())) return 'Expired';
  return 'Active';
}

export function ClubAccessPanel({ api = getClubAccessApi() }: { api?: ClubAccessApi | null }) {
  const engine=api?getClubSyncEngine(api):null;
  return api ? <>{engine&&<LocalClubSyncControls engine={engine}/>}<ConnectedClubAccess api={api} /></> : null;
}

function ConnectedClubAccess({ api }: { api: ClubAccessApi }) {
  const [access, setAccess] = useState<MyAccess | null>(null);
  const [admin, setAdmin] = useState<AdminAccess | null>(null);
  const [club, setClub] = useState('');
  const [syncClub,setSyncClub]=useState('');
  const [name, setName] = useState('');
  const [clubCode, setClubCode] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [captchaToken, setCaptchaToken] = useState('');
  const [captchaEpoch, setCaptchaEpoch] = useState(0);
  const [confirmation, setConfirmation] = useState<{ device: ClubDevice; all: boolean } | null>(null);
  const busyRef = useRef(false);
  const generation = useRef(0);
  const adminGeneration = useRef(0);
  const mounted = useRef(false);
  const captchaKey = import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined;
  const current = access?.clubs.find(value => value.club_id === club);
  const isAdmin = current?.role === 'owner' || current?.role === 'manager';

  useEffect(() => {
    mounted.current = true;
    const restore = async () => {
      if (busyRef.current || document.visibilityState === 'hidden') return;
      const version = ++generation.current;
      try {
        const value = await api.restore();
        if (mounted.current && version === generation.current) { setAccess(value); setError(''); }
      } catch (reason) {
        if (mounted.current && version === generation.current) {
          setAccess(null); setAdmin(null); setError(reason instanceof Error ? reason.message : 'Could not refresh access.');
        }
      } finally { if (mounted.current && version === generation.current) setBusy(false); }
    };
    void restore();
    const timer = window.setInterval(() => { void restore(); }, 15_000);
    window.addEventListener('focus', restore);
    return () => { mounted.current = false; clearInterval(timer); window.removeEventListener('focus', restore); };
  }, [api]);

  useEffect(() => {
    let cancelled = false;
    const version = ++adminGeneration.current;
    setAdmin(null);
    if (club && isAdmin) void api.admin(club).then(value => { if (!cancelled && version === adminGeneration.current) setAdmin(value); })
      .catch(reason => { if (!cancelled && version === adminGeneration.current) setError(reason instanceof Error ? reason.message : 'Could not load devices.'); });
    return () => { cancelled = true; };
  }, [api, club, isAdmin]);

  async function run(action: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true; generation.current++; adminGeneration.current++; setBusy(true); setError(''); setNotice('');
    try { await action(); }
    catch (reason) { if (mounted.current) { setAdmin(null); setError(reason instanceof Error ? reason.message : 'The request failed. Try again.'); } }
    finally { busyRef.current = false; if (mounted.current) setBusy(false); }
  }
  async function refresh() {
    const value = await api.refresh();
    if (!mounted.current) return;
    setAccess(value);
    if (club && value.clubs.some(grant => grant.club_id === club && ['owner', 'manager'].includes(grant.role))) {
      const version = ++adminGeneration.current;
      const result = await api.admin(club);
      if (mounted.current && version === adminGeneration.current) setAdmin(result);
    } else setAdmin(null);
  }
  async function submitRequest() {
    if (!access) return;
    if (!uuid.test(clubCode.trim())) throw new Error('Enter the club code supplied by your organizer.');
    const target = clubCode.trim();
    let draft = readDraft(access.device_id, target);
    if (!draft || access.requests.some(request => request.id === draft?.id && request.status !== 'pending')) {
      draft = { id: crypto.randomUUID(), code: crypto.randomUUID().replaceAll('-', '').slice(0, 8).toUpperCase() };
    }
    try { sessionStorage.setItem(draftKey(access.device_id, target), JSON.stringify(draft)); }
    catch { throw new Error('Session storage is unavailable. Enable it to keep your verification code before submitting a request.'); }
    await api.request(target, draft.id, draft.code);
    await refresh();
    setNotice('Request sent. Show the verification code to your organizer.');
  }

  return <section aria-label="Club access" className="space-y-3 rounded-2xl border border-slate-200 p-3">
    <h3 className="font-bold text-slate-900">Club access</h3>
    <p className="text-sm text-slate-600">The organizer approves each device separately. Club access does not upload your local matches or backups.</p>
    {error && <p role="alert" className="rounded-xl bg-red-50 p-2 text-sm text-red-800">{error}</p>}
    {notice && <p role="status" className="text-sm text-emerald-800">{notice}</p>}
    {!access ? <form className="space-y-2" onSubmit={event => { event.preventDefault(); void run(async () => {
      try { const value = await api.connect(name.trim(), captchaToken || undefined); if (mounted.current) setAccess(value); }
      finally { setCaptchaToken(''); setCaptchaEpoch(value => value + 1); }
    }); }}>
      <label className="block text-sm font-semibold">Device name<input className={input} required maxLength={80} value={name} onChange={event => setName(event.target.value)} placeholder="Alex’s phone, court 2" /></label>
      {captchaKey && <ClubCaptcha key={captchaEpoch} siteKey={captchaKey} onToken={setCaptchaToken} />}
      <button className={button} disabled={busy || !name.trim() || Boolean(captchaKey && !captchaToken)}>Connect this device</button>
      <p className="text-xs text-slate-600">No Google or Apple account is needed. Connecting alone gives no club permissions.</p>
    </form> : <>
      <p className="break-all text-xs text-slate-600">Setup reference: <span>{access.device_id}</span></p>
      <button className={button} disabled={busy} onClick={() => { void run(refresh); }}>Refresh access</button>
      <form className="space-y-2" onSubmit={event => { event.preventDefault(); void run(submitRequest); }}>
        <label className="block text-sm font-semibold">Club code<input className={input} required value={clubCode} onChange={event => setClubCode(event.target.value)} autoCapitalize="none" spellCheck={false} /></label>
        <button className={button} disabled={busy || !clubCode.trim()}>Request referee access</button>
      </form>
      <ul className="space-y-2" aria-label="Your access requests">{access.requests.map(request => {
        const draft = request.club_id ? readDraft(access.device_id, request.club_id) : null;
        return <li key={request.id} className="rounded-xl bg-slate-50 p-2 text-sm">
          <p className="break-words font-semibold">{request.club_name}: {request.status}</p>
          {request.status === 'pending' && <>
            <p>Expires: {date(request.expires_at)}</p>
            <p>{draft?.id === request.id ? <>Verification code: <strong className="font-mono text-lg tracking-widest">{draft.code}</strong></> : 'Code unavailable on this tab. Wait for expiry, then submit a new request.'}</p>
          </>}
        </li>;
      })}</ul>
      {access.clubs.length > 0 && <label className="block text-sm font-semibold">Approved club<select className={input} value={club} onChange={event => setClub(event.target.value)}>
        <option value="">Choose a club</option>{access.clubs.map(grant => <option key={grant.club_id} value={grant.club_id}>{grant.club_name} — {grant.role}</option>)}
      </select></label>}
      {current && <p className="text-sm">Your role: {current.role}. Access expires: {date(current.expires_at)}.</p>}
      {current && current.role!=='viewer' && api.sync && <ClubSyncPanel key={`sync:${club}:${current.role}`} api={api} club={club} role={current.role} onEnabled={enabled=>setSyncClub(enabled?club:'')} />}
      {current && api.data && <ClubDataPanel key={`${club}:${current.role}`} api={api.data} club={club} role={current.role} syncEnabled={syncClub===club} />}
      {isAdmin && admin && <div className="space-y-3">
        <h4 className="font-bold">Pending device requests</h4>
        {admin.requests.filter(request => request.status === 'pending').length === 0 && <p className="text-sm">No pending requests.</p>}
        {admin.requests.filter(request => request.status === 'pending').map(request => <DecisionForm key={request.id} name={request.device_name ?? 'Device'} busy={busy} owner={current?.role === 'owner'} onDecide={(approve, code, role, days) => {
          void run(async () => { await api.decide(request.id, approve, code, role, days); await refresh(); setNotice(approve ? 'Device approved.' : 'Request rejected.'); });
        }} />)}
        <h4 className="font-bold">Approved devices</h4>
        <ul className="space-y-2" aria-label="Approved devices">{admin.devices.map(device => <li key={device.device_id} className="space-y-1 rounded-xl bg-slate-50 p-2 text-sm">
          <p className="break-words font-semibold">{device.name} — {device.role} — {deviceStatus(device)}</p>
          <p>Approved: {date(device.approved_at)}. Last seen: {date(device.last_seen_at)}.</p>
          <p>Expires: {date(device.expires_at)}</p>
          {device.membership_expires_at && <p>Membership expires: {date(device.membership_expires_at)}</p>}
          {device.role !== 'owner' && (device.role !== 'manager' || current?.role === 'owner') && deviceStatus(device) === 'Active' && <div className="flex flex-wrap gap-2">
            <button className={button} disabled={busy} onClick={() => setConfirmation({ device, all: false })}>Revoke this device</button>
            {device.membership_role !== 'owner' && (device.membership_role !== 'manager' || current?.role === 'owner') && <button className={button} disabled={busy} onClick={() => setConfirmation({ device, all: true })}>Revoke all devices for this member</button>}
          </div>}
        </li>)}</ul>
      </div>}
    </>}
    {confirmation && <ModalOverlay label="Revoke club access" onClose={() => { if (!busy) setConfirmation(null); }} className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-900/60 p-4">
      <div className="w-full max-w-sm space-y-3 rounded-2xl bg-white p-4">
        <h3 className="font-bold">Revoke club access</h3>
        <p className="break-words text-sm">{confirmation.all ? 'Revoke every device for this member in this club?' : `Revoke ${confirmation.device.name} in this club?`} Local drafts remain on the device.</p>
        <button className={button} disabled={busy} onClick={() => { void run(async () => {
          try { await api.revoke(club, confirmation.all ? null : confirmation.device.device_id, confirmation.all ? confirmation.device.principal_id : null); await refresh(); setNotice('Access revoked.'); }
          finally { setConfirmation(null); }
        }); }}>Confirm revoke</button>
        <button className="ml-2 p-2 text-sm font-bold" disabled={busy} onClick={() => setConfirmation(null)}>Cancel</button>
      </div>
    </ModalOverlay>}
  </section>;
}

function DecisionForm({ name, owner, busy, onDecide }: { name: string; owner: boolean; busy: boolean; onDecide(approve: boolean, code: string, role: ClubRole, days: number): void }) {
  const [code, setCode] = useState('');
  const [role, setRole] = useState<ClubRole>('referee');
  const [days, setDays] = useState(30);
  return <form aria-label={`Review ${name}`} className="space-y-2 rounded-xl border border-slate-200 p-2" onSubmit={event => { event.preventDefault(); onDecide(true, code, role, days); }}>
    <p className="break-words text-sm font-semibold">{name}</p>
    <label className="block text-sm">Verification code<input className={input} required maxLength={8} pattern="[A-Fa-f0-9]{8}" value={code} onChange={event => setCode(event.target.value.replaceAll(' ', '').toUpperCase())} /></label>
    <label className="block text-sm">Role<select className={input} value={role} onChange={event => setRole(event.target.value as ClubRole)}>
      <option value="referee">Referee</option><option value="viewer">Viewer</option>{owner && <option value="manager">Manager</option>}
    </select></label>
    <label className="block text-sm">Access duration in days<input className={input} type="number" required min={1} max={365} value={days} onChange={event => setDays(Number(event.target.value))} /></label>
    <button className={button} disabled={busy}>Approve device</button>
    <button className="ml-2 p-2 text-sm font-bold" type="button" disabled={busy} onClick={() => onDecide(false, '', 'referee', 30)}>Reject request</button>
  </form>;
}

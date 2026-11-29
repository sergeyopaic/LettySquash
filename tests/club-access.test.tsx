import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ClubAccessPanel } from '../src/components/ClubAccessPanel';
import { createClubAccessApi, validClubConfig, type ClubAccessApi, type MyAccess, type AdminAccess } from '../src/lib/clubAccess';
import { createBackup } from '../src/utils/backupUtils';
import { DEFAULT_SETTINGS } from '../src/utils/database';
import { assertClubEnvironment, clubAuthStorageKey } from '../src/lib/clubConfig';

const clubId = '10000000-0000-4000-8000-000000000001';
const deviceId = '20000000-0000-4000-8000-000000000001';
const requestId = '30000000-0000-4000-8000-000000000001';
const empty = (): MyAccess => ({ device_id: deviceId, clubs: [], requests: [] });
const ownerAccess = (): MyAccess => ({ ...empty(), clubs: [{ club_id: clubId, club_name: 'Court Club', role: 'owner', expires_at: null }] });
const adminData = (): AdminAccess => ({
  requests: [{ id: requestId, device_name: '<script>Phone</script>', status: 'pending', expires_at: '2030-01-01T00:00:00Z' }],
  devices: [{ device_id: 'referee-device', principal_id: 'referee-principal', name: 'Court 2 phone', role: 'referee', membership_role: 'referee',
    membership_status: 'active', session_active: true, expires_at: null, membership_expires_at: null, revoked_at: null,
    approved_at: '2026-11-29T00:00:00Z', approved_by: 'organizer', last_seen_at: '2026-11-29T01:00:00Z' }],
});
function mockApi(): ClubAccessApi {
  return { restore: vi.fn().mockResolvedValue(null), connect: vi.fn().mockResolvedValue(empty()), refresh: vi.fn().mockResolvedValue(empty()),
    request: vi.fn().mockResolvedValue(undefined), admin: vi.fn().mockResolvedValue(adminData()), decide: vi.fn().mockResolvedValue(undefined), revoke: vi.fn().mockResolvedValue(undefined) };
}
beforeEach(() => { sessionStorage.clear(); localStorage.clear(); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllEnvs(); delete window.turnstile; });

describe('club Auth and RPC transport', () => {
  it('starts anonymous Auth only after connect and forwards CAPTCHA to Auth, not application RPCs', async () => {
    const transport = {
      auth: { getSession: vi.fn().mockResolvedValue({ data: { session: null }, error: null }), signInAnonymously: vi.fn().mockResolvedValue({ error: null }) },
      rpc: vi.fn().mockResolvedValue({ data: empty(), error: null }),
    };
    const api = createClubAccessApi(transport);
    expect(await api.restore()).toBeNull();
    expect(transport.auth.signInAnonymously).not.toHaveBeenCalled();
    await api.connect('Court phone', 'captcha-token');
    expect(transport.auth.signInAnonymously).toHaveBeenCalledWith({ options: { captchaToken: 'captcha-token' } });
    expect(transport.rpc).toHaveBeenCalledWith('club_register_device', { device_name: 'Court phone' });
    expect(JSON.stringify(transport.rpc.mock.calls)).not.toContain('captcha-token');
  });

  it('reuses an existing identity and never replaces it after a restore error', async () => {
    const transport = {
      auth: { getSession: vi.fn().mockResolvedValue({ data: { session: { access_token: 'secret' } }, error: null }), signInAnonymously: vi.fn() },
      rpc: vi.fn().mockResolvedValue({ data: empty(), error: null }),
    };
    const api = createClubAccessApi(transport);
    await api.connect('Existing');
    expect(transport.auth.signInAnonymously).not.toHaveBeenCalled();
    transport.auth.getSession.mockResolvedValueOnce({ data: { session: null }, error: new Error('offline') });
    await expect(api.connect('Existing')).rejects.toThrow(/restore/);
    expect(transport.auth.signInAnonymously).not.toHaveBeenCalled();
  });

  it('maps business and permission failures without leaking server details', async () => {
    const transport = { auth: { getSession: vi.fn(), signInAnonymously: vi.fn() }, rpc: vi.fn() };
    const api = createClubAccessApi(transport);
    transport.rpc.mockResolvedValueOnce({ data: { error: 'verification_mismatch' }, error: null });
    await expect(api.decide(requestId, true, 'BADCODE!', 'referee', 30)).rejects.toThrow(/code does not match/);
    transport.rpc.mockResolvedValueOnce({ data: null, error: { code: '42501', message: 'secret SQL detail' } });
    await expect(api.refresh()).rejects.toThrow(/Permission denied/);
    transport.rpc.mockResolvedValueOnce({ data: null, error: null });
    await expect(api.refresh()).rejects.toThrow(/invalid response/);
  });

  it.each(['sb_secret_test', 'service_role_key', 'eyJhbGciOiJIUzI1NiJ9'])('rejects unsuitable browser credentials %s', key => {
    expect(validClubConfig('https://example.supabase.co', key)).toBe(false);
  });
  it('permits HTTPS or local development with a publishable key', () => {
    expect(validClubConfig('https://example.supabase.co', 'sb_publishable_test')).toBe(true);
    expect(validClubConfig('http://127.0.0.1:54321', 'sb_publishable_test')).toBe(true);
    expect(validClubConfig('http://example.com', 'sb_publishable_test')).toBe(false);
    expect(validClubConfig('https://user:password@example.com', 'sb_publishable_test')).toBe(false);
  });

  it('stops invalid/secret build configuration without printing the supplied credential', () => {
    expect(() => assertClubEnvironment({})).not.toThrow();
    expect(() => assertClubEnvironment({ VITE_SUPABASE_URL: 'https://example.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_test' })).not.toThrow();
    expect(() => assertClubEnvironment({ VITE_SUPABASE_URL: 'https://example.supabase.co' })).toThrow(/configuration/);
    try { assertClubEnvironment({ VITE_SUPABASE_URL: 'https://example.supabase.co', VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_secret_do_not_print_me' }); }
    catch (error) { expect(String(error)).not.toContain('sb_secret_do_not_print_me'); return; }
    throw new Error('Secret build configuration was accepted');
  });

  it('keeps Auth tokens and request codes outside match backups', () => {
    localStorage.setItem(clubAuthStorageKey('https://example.supabase.co'), JSON.stringify({ access_token: 'access-secret', refresh_token: 'refresh-secret' }));
    sessionStorage.setItem('letty-club-request:test', JSON.stringify({ code: 'CODESECRET' }));
    const backup = createBackup({ players: [], matches: [], competitions: [], folders: [], settings: DEFAULT_SETTINGS, activeMatchState: null });
    expect(backup).not.toMatch(/access-secret|refresh-secret|CODESECRET|letty-club/);
  });

  it('isolates saved Auth credentials when an installation changes project or local port', () => {
    const urls = ['https://first.supabase.co', 'https://second.supabase.co', 'http://localhost:54321', 'http://localhost:54322', 'https://proxy.example/a', 'https://proxy.example/b'];
    expect(new Set(urls.map(clubAuthStorageKey)).size).toBe(urls.length);
    expect(clubAuthStorageKey('https://first.supabase.co/')).toBe(clubAuthStorageKey('https://first.supabase.co'));
  });
});

describe('club device interface', () => {
  it('requires a CAPTCHA token when configured and clears it on expiry', async () => {
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'site-fixture');
    const widget: NonNullable<Window['turnstile']> = { render: vi.fn().mockReturnValue('widget'), remove: vi.fn() };
    window.turnstile = widget;
    const api = mockApi();
    const view = render(<ClubAccessPanel api={api} />);
    fireEvent.change(screen.getByLabelText('Device name'), { target: { value: 'Court phone' } });
    await waitFor(() => expect(widget.render).toHaveBeenCalled());
    const options = vi.mocked(widget.render).mock.calls[0][1];
    expect((screen.getByRole('button', { name: 'Connect this device' }) as HTMLButtonElement).disabled).toBe(true);
    act(() => options.callback('captcha-fixture'));
    expect((screen.getByRole('button', { name: 'Connect this device' }) as HTMLButtonElement).disabled).toBe(false);
    act(() => options['expired-callback']());
    expect((screen.getByRole('button', { name: 'Connect this device' }) as HTMLButtonElement).disabled).toBe(true);
    act(() => options.callback('captcha-fixture'));
    fireEvent.click(screen.getByRole('button', { name: 'Connect this device' }));
    await waitFor(() => expect(api.connect).toHaveBeenCalledWith('Court phone', 'captcha-fixture'));
    view.unmount();
    expect(widget.remove).toHaveBeenCalledWith('widget');
  });
  it('keeps club access hidden on installations without configuration', () => {
    render(<ClubAccessPanel api={null} />);
    expect(screen.queryByRole('region', { name: 'Club access' })).toBeNull();
  });

  it('connects explicitly, preserves a verification code across remount and does not grant local permissions', async () => {
    const api = mockApi();
    const view = render(<ClubAccessPanel api={api} />);
    await waitFor(() => expect((screen.getByRole('button', { name: 'Connect this device' }) as HTMLButtonElement).disabled).toBe(true));
    fireEvent.change(screen.getByLabelText('Device name'), { target: { value: 'Court phone' } });
    await waitFor(() => expect((screen.getByRole('button', { name: 'Connect this device' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Connect this device' }));
    await screen.findByLabelText('Club code');
    const pending: MyAccess = { ...empty(), requests: [{ id: requestId, club_id: clubId, club_name: 'Court Club', status: 'pending', expires_at: '2030-01-01T00:00:00Z' }] };
    vi.mocked(api.request).mockImplementation(async (_club, id) => { pending.requests[0].id = id; });
    vi.mocked(api.refresh).mockResolvedValue(pending);
    fireEvent.change(screen.getByLabelText('Club code'), { target: { value: clubId } });
    fireEvent.click(screen.getByRole('button', { name: 'Request referee access' }));
    await screen.findByText('Court Club: pending');
    const [calledClub, generatedId, code] = vi.mocked(api.request).mock.calls[0];
    expect(calledClub).toBe(clubId);
    expect(generatedId).toMatch(/^[0-9a-f-]{36}$/);
    expect(code).toMatch(/^[A-F0-9]{8}$/);
    expect(screen.getByText(code)).toBeTruthy();
    expect(screen.queryByLabelText('Approved club')).toBeNull();
    view.unmount();
    vi.mocked(api.restore).mockResolvedValue(pending);
    render(<ClubAccessPanel api={api} />);
    expect(await screen.findByText(code)).toBeTruthy();
  });

  it('uses the same request ID and code when retrying an ambiguous network failure', async () => {
    const api = mockApi();
    vi.mocked(api.restore).mockResolvedValue(empty());
    vi.mocked(api.request).mockRejectedValueOnce(new Error('Offline')).mockResolvedValueOnce(undefined);
    render(<ClubAccessPanel api={api} />);
    await screen.findByLabelText('Club code');
    fireEvent.change(screen.getByLabelText('Club code'), { target: { value: clubId } });
    fireEvent.click(screen.getByRole('button', { name: 'Request referee access' }));
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: 'Request referee access' }));
    await waitFor(() => expect(api.request).toHaveBeenCalledTimes(2));
    expect(vi.mocked(api.request).mock.calls[0]).toEqual(vi.mocked(api.request).mock.calls[1]);
  });

  it('lets an owner verify requests and confirms device or membership revocation separately', async () => {
    const api = mockApi();
    vi.mocked(api.restore).mockResolvedValue(ownerAccess());
    vi.mocked(api.refresh).mockResolvedValue(ownerAccess());
    const details = adminData(); details.devices[0].membership_expires_at = '2030-01-01T00:00:00Z';
    vi.mocked(api.admin).mockResolvedValue(details);
    render(<ClubAccessPanel api={api} />);
    fireEvent.change(await screen.findByLabelText('Approved club'), { target: { value: clubId } });
    const form = await screen.findByRole('form', { name: 'Review <script>Phone</script>' });
    expect(screen.getByText(/Membership expires:/)).toBeTruthy();
    expect(form.querySelector('script')).toBeNull();
    fireEvent.change(within(form).getByLabelText('Verification code'), { target: { value: 'a1b2c3d4' } });
    fireEvent.change(within(form).getByLabelText('Role'), { target: { value: 'manager' } });
    fireEvent.click(within(form).getByRole('button', { name: 'Approve device' }));
    await waitFor(() => expect(api.decide).toHaveBeenCalledWith(requestId, true, 'A1B2C3D4', 'manager', 30));
    await screen.findByText('Device approved.');
    fireEvent.click(screen.getByRole('button', { name: 'Revoke this device' }));
    expect(api.revoke).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Revoke club access' })).getByRole('button', { name: 'Cancel' }));
    expect(api.revoke).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Revoke this device' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm revoke' }));
    await waitFor(() => expect(api.revoke).toHaveBeenCalledWith(clubId, 'referee-device', null));
    await screen.findByText('Access revoked.');
    fireEvent.click(screen.getByRole('button', { name: 'Revoke all devices for this member' }));
    fireEvent.click(screen.getByRole('button', { name: 'Confirm revoke' }));
    await waitFor(() => expect(api.revoke).toHaveBeenLastCalledWith(clubId, null, 'referee-principal'));
  });

  it('never offers manager/owner grants to a manager', async () => {
    const api = mockApi();
    const access = ownerAccess(); access.clubs[0].role = 'manager';
    vi.mocked(api.restore).mockResolvedValue(access);
    render(<ClubAccessPanel api={api} />);
    fireEvent.change(await screen.findByLabelText('Approved club'), { target: { value: clubId } });
    const role = await screen.findByLabelText('Role');
    expect([...role.querySelectorAll('option')].map(option => option.value)).toEqual(['referee', 'viewer']);
  });

  it('refreshes after focus and removes administrative controls after revocation', async () => {
    const api = mockApi();
    vi.mocked(api.restore).mockResolvedValueOnce(ownerAccess()).mockResolvedValue(empty());
    render(<ClubAccessPanel api={api} />);
    fireEvent.change(await screen.findByLabelText('Approved club'), { target: { value: clubId } });
    await screen.findByText('Pending device requests');
    await act(async () => { fireEvent.focus(window); });
    await waitFor(() => expect(screen.queryByText('Pending device requests')).toBeNull());
    expect(screen.queryByLabelText('Approved club')).toBeNull();
  });
});

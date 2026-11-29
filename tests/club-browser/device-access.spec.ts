import { test, expect } from '@playwright/test';
import type { Page } from '@playwright/test';

const club = '10000000-0000-4000-8000-000000000001';
const device = '20000000-0000-4000-8000-000000000001';
const request = '30000000-0000-4000-8000-000000000001';
const token = () => [
  { alg: 'HS256', typ: 'JWT' },
  { sub: '40000000-0000-4000-8000-000000000001', session_id: '50000000-0000-4000-8000-000000000001', role: 'authenticated', is_anonymous: true, exp: Math.floor(Date.now() / 1000) + 3600 },
].map(value => Buffer.from(JSON.stringify(value)).toString('base64url')).join('.') + '.fixture-signature';

async function openAccess(page: Page) {
  await page.goto('/');
  await page.getByTitle('Settings', { exact: true }).click();
  await page.getByRole('button', { name: 'Data', exact: true }).click();
  await page.getByLabel('Device name').fill('Court 2 phone');
  await page.getByRole('button', { name: 'Connect this device', exact: true }).click();
  await expect(page.getByLabel('Club code')).toBeVisible();
}

test('anonymous device requests approval, retains its code after reload and refreshes approved access', async ({ page }, testInfo) => {
  let signups = 0;
  let pending: { id: string; code: string } | null = null;
  let approved = false;
  await page.route('https://club-test.invalid/**', async route => {
    const path = new URL(route.request().url()).pathname;
    let body: unknown;
    if (path === '/auth/v1/signup') {
      signups++;
      body = { access_token: token(), refresh_token: 'fixture-refresh', token_type: 'bearer', expires_in: 3600,
        user: { id: '40000000-0000-4000-8000-000000000001', aud: 'authenticated', role: 'authenticated', is_anonymous: true, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() } };
    } else if (path === '/rest/v1/rpc/club_register_device') body = { device_id: device };
    else if (path === '/rest/v1/rpc/club_request_access') {
      const args = route.request().postDataJSON();
      expect(args.target_club).toBe(club);
      pending = { id: args.request_id, code: args.verification_code };
      body = { request_id: pending.id, status: 'pending' };
    } else if (path === '/rest/v1/rpc/club_my_access') body = { device_id: device,
      requests: pending ? [{ id: pending.id, club_id: club, club_name: 'Court Club', status: approved ? 'approved' : 'pending', expires_at: '2030-01-01T00:00:00Z' }] : [],
      clubs: approved ? [{ club_id: club, club_name: 'Court Club', role: 'referee', expires_at: '2030-01-01T00:00:00Z' }] : [] };
    else if(path==='/rest/v1/rpc/club_workspace')body={players:[],competitions:[],matches:[],policy:{public_results:false,auto_publish_reports:false},has_more:false};
    else throw new Error(`Unexpected Auth/RPC request: ${path}`);
    await route.fulfill({ json: body, headers: { 'access-control-allow-origin': '*' } });
  });
  await openAccess(page);
  await page.getByLabel('Club code').fill(club);
  await page.getByRole('button', { name: 'Request referee access', exact: true }).click();
  await expect(page.getByText('Court Club: pending', { exact: true })).toBeVisible();
  expect(pending!.code).toMatch(/^[A-F0-9]{8}$/);
  await expect(page.getByText(pending!.code, { exact: true })).toBeVisible();
  await expect(page.getByLabel('Approved club')).toHaveCount(0);
  await page.reload();
  await page.getByTitle('Settings', { exact: true }).click();
  await page.getByRole('button', { name: 'Data', exact: true }).click();
  await expect(page.getByText(pending!.code, { exact: true })).toBeVisible();
  expect(signups).toBe(1);
  approved = true;
  await page.getByRole('button', { name: 'Refresh access', exact: true }).click();
  await page.getByLabel('Approved club').selectOption(club);
  await expect(page.getByText(/Your role: referee/)).toBeVisible();
  await expect(page.getByText('Pending device requests')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('club-referee.png'), fullPage: true });
});

test('organizer verifies a request and explicitly confirms device revocation', async ({ page }, testInfo) => {
  let decided = false;
  let revoked = false;
  await page.route('https://club-test.invalid/**', async route => {
    const path = new URL(route.request().url()).pathname;
    let body: unknown;
    if (path === '/auth/v1/signup') body = { access_token: token(), refresh_token: 'fixture-refresh', token_type: 'bearer', expires_in: 3600,
      user: { id: '40000000-0000-4000-8000-000000000001', aud: 'authenticated', role: 'authenticated', is_anonymous: true, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() } };
    else if (path === '/rest/v1/rpc/club_register_device') body = { device_id: device };
    else if (path === '/rest/v1/rpc/club_my_access') body = { device_id: device, requests: [], clubs: [{ club_id: club, club_name: 'Court Club', role: 'owner', expires_at: null }] };
    else if (path === '/rest/v1/rpc/club_admin_access') body = {
      requests: decided ? [] : [{ id: request, device_name: 'Visiting referee', status: 'pending', expires_at: '2030-01-01T00:00:00Z' }],
      devices: decided ? [{ device_id: 'referee-device', principal_id: 'referee-principal', name: 'Visiting referee', role: 'referee', membership_role: 'referee',
        membership_status: 'active', session_active: true, revoked_at: revoked ? new Date().toISOString() : null, expires_at: null, membership_expires_at: null,
        approved_at: new Date().toISOString(), approved_by: 'owner', last_seen_at: new Date().toISOString() }] : [],
    };
    else if (path === '/rest/v1/rpc/club_decide_access') {
      const args = route.request().postDataJSON();
      expect(args.request_id).toBe(request);
      if (args.verification_code === 'A1B2C3D4') { decided = true; body = { status: 'approved' }; }
      else body = { error: 'verification_mismatch' };
    } else if (path === '/rest/v1/rpc/club_revoke_access') {
      expect(route.request().postDataJSON()).toEqual({ target_club: club, target_device: 'referee-device', target_principal: null });
      revoked = true; body = { status: 'revoked' };
    } else if(path==='/rest/v1/rpc/club_workspace')body={players:[],competitions:[],matches:[],policy:{public_results:false,auto_publish_reports:false},has_more:false};
    else throw new Error(`Unexpected Auth/RPC request: ${path}`);
    await route.fulfill({ json: body, headers: { 'access-control-allow-origin': '*' } });
  });
  await openAccess(page);
  await page.getByLabel('Approved club').selectOption(club);
  await page.getByLabel('Verification code', { exact: true }).fill('FFFFFFFF');
  await page.getByRole('button', { name: 'Approve device', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('does not match');
  await page.getByRole('button', { name: 'Refresh access', exact: true }).click();
  await page.getByLabel('Verification code', { exact: true }).fill('A1B2C3D4');
  await page.getByRole('button', { name: 'Approve device', exact: true }).click();
  await expect(page.getByText('Device approved.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Revoke this device', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Revoke club access', exact: true });
  await dialog.getByRole('button', { name: 'Cancel', exact: true }).click();
  expect(revoked).toBe(false);
  await page.getByRole('button', { name: 'Revoke this device', exact: true }).click();
  await dialog.getByRole('button', { name: 'Confirm revoke', exact: true }).click();
  await expect(page.getByText('Access revoked.', { exact: true })).toBeVisible();
  await expect(page.getByText('Visiting referee — referee — Revoked', { exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: testInfo.outputPath('club-organizer.png'), fullPage: true });
});

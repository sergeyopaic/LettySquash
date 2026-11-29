# Club device access — issue #22

The implementation is optional. With no club environment variables, the local referee application behaves as before and makes no Auth requests. Club access appears under **Settings → Data** only when a Supabase URL and publishable key are configured. Approving a device does not upload or replace local data; shared roster/result operations are described in the [#23 runbook](CLUB_SHARED_DATA.md).

## Referee and organizer flow

1. The referee opens Club access, names the device and chooses **Connect this device**. An existing Auth identity is reused. A new anonymous Auth identity is created only on this explicit action; Google/Apple are not required.
2. The organizer supplies the club code (the club UUID for this initial interface). Knowing that code only lets someone request access.
3. A request gets an eight-character verification code. The referee shows it to the organizer. The organizer compares the person/device, enters the code and approves a role for 1–365 days (default: referee, 30 days), or rejects the request.
4. The requester refreshes access or waits for the 15-second refresh while the panel is visible. Returning focus also refreshes access. Approved clubs and the effective role come from the server, never from local profile names.
5. Owner/manager selects an approved club to see its pending requests and device list. **Revoke this device** and **Revoke all devices for this member** have separate confirmations. Both act only inside that club. Local match drafts remain available.

The code is a human verification aid, not a bearer invitation. It expires after 30 minutes, is hashed in PostgreSQL, and cannot grant access without an authorized organizer. Its browser copy uses sessionStorage to survive reload in the same tab. Auth tokens use the SDK's separate `letty-club-auth:<project-url>` storage, so changing projects cannot reuse another project's credentials; neither is serialized into match backups. Losing a code requires waiting for expiry and requesting again. Retrying an uncertain network response reuses the same request ID/code.

## Server authorization

Migration `202611290002_device_access.sql` follows the foundation migration from #21. It adds device registrations, per-club device grants, access requests and an append-only-for-clients audit table. The new tables have RLS enabled and no client table grants; clients call the explicitly granted functions below.

| RPC | Caller | Purpose |
| --- | --- | --- |
| `club_register_device(device_name)` | Live authenticated session | Bind the signed session to a stable principal and app device ID |
| `club_request_access(target_club, request_id, verification_code)` | Registered live session | Submit/retry a bounded request |
| `club_my_access()` | Registered live session | Read own safe request states and effective club grants |
| `club_admin_access(target_club)` | Effective owner/manager | Read safe club request/device lists |
| `club_decide_access(request_id, approve, verification_code, granted_role, access_days)` | Effective owner/manager | Verify, approve or reject atomically |
| `club_revoke_access(target_club, target_device, target_principal)` | Effective owner/manager | Revoke one device grant or all grants for a membership |

A signed `session_id` must match an existing `auth.sessions` row for `auth.uid()`, with `not_after` unset or in the future. The device registration, club grant and membership must all remain active. Membership expiry and device expiry are checked independently, even with an unchanged access token. Deleting an Auth session or marking the registered device revoked also denies subsequent access. This supplements the gateway's JWT signature/expiry checks; the database is not a JWT verifier.

The effective role is the lower of the membership role and this session's role cap. A new session of the same user receives no inherited device approval. Approving one session as manager cannot promote sibling sessions. Manager may approve referee/viewer; only owner may approve manager. No client can grant owner, approve itself or change access tables directly. Owner-session enrollment/recovery is deliberately operator-only. Manager cannot approve an existing administrative identity or revoke administrative membership. After membership revocation or expiry, reapproving one session keeps sibling grants revoked.

Administrative RPCs serialize per club and lock their authorization rows. A decision queued behind a committed revocation must recheck permission. Already running transactions retain PostgreSQL transaction semantics; this does not erase data already downloaded to a device. The native PostgreSQL CI includes a two-connection test for this race. The main RLS isolation suite runs against both migrations, so #21 protections are rechecked with the stricter session requirement.

Limits are server-side, including concurrent callers: one new request per principal per minute, five per hour across clubs/sessions, 100 per club/hour, and ten new device registrations per principal/day. Exact request retries do not consume another slot. Five incorrect code checks reject the request; those failures return business errors rather than rolling back their counter. Approval/rejection/revocation and verification failures are audited without raw codes or tokens. Fresh anonymous identities can bypass per-principal limits, so Auth-level CAPTCHA/rate limits remain necessary.

## Development setup

1. Use a dedicated development Supabase project with current Auth schema (`auth.uid()`, `auth.jwt()`, `auth.sessions.id/user_id/not_after`). Apply both SQL migrations, in filename order, as a trusted database owner. Keep `club_private` out of API-exposed schemas and deny browser roles schema creation, table ownership and `BYPASSRLS`.
2. Enable anonymous sign-in. Configure Auth request limits and Turnstile CAPTCHA before allowing public enrollment. The Turnstile secret belongs in Supabase Auth configuration, never in Vite variables.
3. Copy `.env.example` to `.env.local`, set `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` and, for CAPTCHA, `VITE_TURNSTILE_SITE_KEY`. Only `sb_publishable_…` keys are accepted. Vite rejects incomplete/secret configuration before emitting a browser bundle, without printing the credential. Restart/build Vite. Keep the actual project and keys out of git. This task does not create a cloud project, change Vercel variables or deploy a real backend.
4. In Settings → Data, connect the verified organizer's device. Give its displayed **Setup reference** to the trusted operator. This is an opaque app device ID, not an access token or Auth session ID.
5. Bootstrap the owner using the operator procedure below. The owner then approves normal referee devices through the interface.

The client downloads the Supabase SDK only when club access is configured. It delegates session refresh to that SDK. CAPTCHA loads directly from Cloudflare only on the connection form when its site key is set, and passes its token to anonymous sign-in. Configure CSP `script-src`/`frame-src`/`connect-src` for your project and Cloudflare when deploying with CSP. CAPTCHA tokens remain in component memory and are never sent to application RPCs.

## First owner and recovery — trusted operator only

There is no “first visitor wins” path. An operator verifies the club organizer outside the app and verifies their live Setup reference. With a trusted database-owner connection, supply the intended club UUID/name and verified app device ID:

```sql
begin;
select club_private.bootstrap_owner(
  'CLUB_UUID'::uuid,
  'Verified club name',
  'VERIFIED_DEVICE_UUID'::uuid
);
commit;
```

The invoker function has no client execute grant. It checks the device's live Auth session, creates the club if absent, grants owner to that membership/device, and records `session_user` as the operator in the audit table. Existing club names are not overwritten. The organizer refreshes access to see the club. Owner grants have no app expiry; Auth sign-out/deletion and operator revocation still invalidate them.

For loss/theft, the operator first verifies the organizer again through the club's established contact, has the replacement device connect, and records the support decision. In one trusted transaction, take the same club lock, revoke the old owner's membership and its device grants, then bootstrap the newly verified device. If adding a separately verified backup owner instead, preserve the existing owner only deliberately.

```sql
begin;
select pg_advisory_xact_lock(hashtextextended('club-admin:' || 'CLUB_UUID', 0));
update public.club_memberships set status = 'revoked'
  where club_id = 'CLUB_UUID'::uuid and principal_id = 'OLD_OWNER_PRINCIPAL_UUID'::uuid;
update public.club_device_access set revoked_at = coalesce(revoked_at, now())
  where club_id = 'CLUB_UUID'::uuid and principal_id = 'OLD_OWNER_PRINCIPAL_UUID'::uuid;
select club_private.bootstrap_owner('CLUB_UUID'::uuid, 'Verified club name', 'VERIFIED_NEW_DEVICE_UUID'::uuid);
commit;
```

Use the operator audit/support record to explain the revocation; the bootstrap records its operator in the database. Do not accept an IP address, device name, player profile or possession of the public club code as ownership proof. Never issue a service-role key to the organizer. Self-service owner recovery (passkey/email/recovery codes), the operator's identity-verification policy and production support access must be agreed before release. The repository supplies a restricted manual procedure, not a claim of secure automatic recovery.

## Verification and remaining deployment checks

```sh
npm run test:db
npm test
npm run lint
npm run build
npm run test:e2e
npm run test:club:e2e
```

PGlite tests execute actual migrations/RPCs under a role without superuser or RLS bypass. CI repeats them on PostgreSQL 17 and adds the concurrency test requiring two connections. Browser tests build to ignored `.club-test-dist`, with a reserved `.invalid` Auth/RPC URL intercepted by Playwright; they exercise the real SDK and UI in Chromium/WebKit, including reload and 320px layout. They do **not** verify a deployed Supabase Auth/gateway or real CAPTCHA.

Before production, repeat on the chosen staging provider with two real devices and two clubs: anonymous Auth + CAPTCHA, operator bootstrap, reject/approve, renewal, live-token revocation, sign-out, access expiry, protected owner recovery and local-data preservation. Size the provider's anonymous sign-in rate limit for legitimate devices sharing club Wi-Fi; an IP is not a device identity. Roster/history migration and match writes are #23; offline delivery and referee handoff are #24. Result visibility and cloud deployment remain separate release decisions.

References: [Supabase sessions and signed session IDs](https://supabase.com/docs/guides/auth/sessions), [anonymous sign-in and abuse protection](https://supabase.com/docs/guides/auth/auth-anonymous), [Auth not_after schema](https://github.com/supabase/auth/blob/master/migrations/20221114143122_add_session_not_after_column.up.sql), [Turnstile rendering](https://developers.cloudflare.com/turnstile/get-started/client-side-rendering/).

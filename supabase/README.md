# Club database foundation

Implements [#21](https://github.com/sergeyopaic/LettySquash/issues/21), [#22](https://github.com/sergeyopaic/LettySquash/issues/22) and [#23](https://github.com/sergeyopaic/LettySquash/issues/23), parts of [#4](https://github.com/sergeyopaic/LettySquash/issues/4). Local scoring remains available; configured installations can share a roster and explicitly submit/publish completed results. See the [device-access/operator runbook](../docs/notes/CLUB_DEVICE_ACCESS.md) and [shared-data/migration runbook](../docs/notes/CLUB_SHARED_DATA.md). No cloud project or automatic data migration is created.

## Schema and trust boundary

Apply the SQL files in `migrations/` once, in filename order, as the database owner in a **new development database** with current Supabase Auth (`auth.users`, `auth.sessions`, `auth.uid()`, `auth.jwt()`, `anon` and `authenticated` roles). No provider resources or credentials are created by this repository. Plain PostgreSQL needs an authentication adapter; the test adapter is not production authentication.

| Table | Purpose | Authenticated client access |
| --- | --- | --- |
| `clubs` | Tenant identity | Active staff read their clubs |
| `club_principals` | Stable actor, separate from a player profile | Read own auth binding |
| `club_memberships` | Role, expiry and revocation per club | Read own memberships; owner/manager read club memberships |
| `club_players` | Club roster including private staff notes | Active staff read; owner/manager edit/archive via RPC |
| `club_competitions` | Competition metadata | Active staff read |
| `club_matches` | Match references, state, revision and publication status | Active staff read |

Raw membership, roster and match writes are denied to clients. Restricted RPCs implement device decisions, revision-checked roster/result edits and reasoned publication/withdrawal. Viewer has no raw roster/match/note access; `club_published_results` returns an allowlisted projection. Private/member visibility and organizer confirmation are defaults; owner explicitly chooses public/automatic-publication policy.

Authorization checks live membership, registered Auth session and device grant on each statement. Authenticated anonymous identities can be approved without requiring Google/Apple login. A JWT role claim does not grant a club role. A session's effective role is capped by both membership and device grant. Revocation/expiry blocks subsequent statements with the same token; PostgreSQL transaction snapshots still apply to already running transactions. Owner bootstrapping and recovery are trusted operator tasks documented in the runbook.

`club_private` functions use a fixed empty search path, qualified references, and explicit execute grants. The helpers accept the caller identity only, never an arbitrary user ID. They run as the migration owner to avoid recursive membership RLS; deploy them under a trusted non-client owner. Keep `club_private` out of exposed API schemas. Never give the browser a service-role key, table ownership, `BYPASSRLS`, or permission to execute arbitrary SQL/choose JWT claims. RLS is a boundary for authenticated API roles, not for trusted administrators.

Composite foreign keys keep both players, competition and assigned referee in the match's club. New/refreshed assignments require a linked, active, unexpired staff identity. Revoking an assignment's actor does not destroy the historical match. Deleting an Auth account detaches the stable principal's auth binding, retaining referee attribution and denying subsequent access. Retention, erasure and principal recovery require their own audited server procedures; re-creating a club roster player never grants login access.

Player/club identity cannot change through profile updates; players are archived instead of deleted. Server names allow 40 characters and nicknames 18; migration rejects oversized historical names instead of truncating. Origin-scoped mappings allocate server UUIDs for old local IDs. Completed result RPCs validate a bounded summary contract; raw state is never exposed as public JSON. Detailed local scoring logs and bracket scheduling remain in the original backup.

## Repeatable tests

```sh
npm ci
npm run test:db
npm test
```

Without `LETTY_TEST_DATABASE_URL`, the database suite uses an ephemeral in-memory [PGlite PostgreSQL engine](https://pglite.dev/docs/api). It applies the actual migration, seeds two clubs and switches to `authenticated NOSUPERUSER NOBYPASSRLS` for access assertions. The Auth stub supplies only test identity, not real tokens, approval or refresh flows.

The `club-database` CI job runs the same tests on a fresh PostgreSQL 17 service. To repeat that path with your own disposable local PostgreSQL instance, create an empty database named `letty_test`, set `LETTY_TEST_DATABASE_URL` to `postgres://USER:PASSWORD@127.0.0.1:5432/letty_test`, then run `npm run test:db`. Setup refuses non-loopback URLs, other database names, URL query/fragment overrides and existing Auth/club schemas. It creates test roles and schemas, never drops them; reset the disposable database outside the harness before another run. This is deliberately unsuitable for any shared or production database.

Tests cover roster revisions, tenant isolation, roles, expiry/revocation, device enrollment, operation idempotency, completed-score validation, publication/correction/withdrawal, public projection privacy and atomic/repeatable migration. PostgreSQL CI also tests concurrent revocation and competing result submissions. Browser fixtures exercise actual scoring with shared roster copies and public viewing without signup. A deployed Supabase gateway, real CAPTCHA and production migration acceptance still require staging verification.

## Offline checkpoints and referee handoff

[Issue #24](https://github.com/sergeyopaic/LettySquash/issues/24) adds migration `202611300001_live_sync.sql`: private live checkpoints, unique event receipts and expiring transfer offers. Raw table access is denied. RPCs check live device access, expected revision and assignment epoch; a confirmed target takes the lease. Legacy result submission cannot bypass an active lease. Organizer recovery fences the old lease and pauses the last known checkpoint.

The client stores immutable outgoing batches in IndexedDB before sending them. Replays acknowledge the same snapshot instead of adding points again. This is explicit opt-in per club/device; no background signup or automatic migration occurs. A checkpoint includes detailed local logs, while the published result still uses the #23 projection. See the [offline-sync runbook](../docs/notes/CLUB_OFFLINE_SYNC.md) for conflicts, backups, handoffs and staging acceptance. PostgreSQL CI also tests a stale request blocked behind a concurrent handoff commit.

Provider/deployment selection, owner recovery and public-result visibility remain release decisions. Do not deploy the foundation as a finished club service.

References: [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [anonymous Auth](https://supabase.com/docs/guides/auth/auth-anonymous), [PostgreSQL row security](https://www.postgresql.org/docs/17/ddl-rowsecurity.html), [security-definer functions](https://www.postgresql.org/docs/17/sql-createfunction.html).

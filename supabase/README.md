# Club database foundation

Implements [#21](https://github.com/sergeyopaic/LettySquash/issues/21) and [#22](https://github.com/sergeyopaic/LettySquash/issues/22), the first parts of [#4](https://github.com/sergeyopaic/LettySquash/issues/4). The browser still stores match data locally. Optional club Auth/approval is described in the [device-access setup and operator runbook](../docs/notes/CLUB_DEVICE_ACCESS.md). No cloud project or data migration is created automatically.

## Schema and trust boundary

Apply the SQL files in `migrations/` once, in filename order, as the database owner in a **new development database** with current Supabase Auth (`auth.users`, `auth.sessions`, `auth.uid()`, `auth.jwt()`, `anon` and `authenticated` roles). No provider resources or credentials are created by this repository. Plain PostgreSQL needs an authentication adapter; the test adapter is not production authentication.

| Table | Purpose | Authenticated client access |
| --- | --- | --- |
| `clubs` | Tenant identity | Active staff read their clubs |
| `club_principals` | Stable actor, separate from a player profile | Read own auth binding |
| `club_memberships` | Role, expiry and revocation per club | Read own memberships; owner/manager read club memberships |
| `club_players` | Club roster including private staff notes | Active staff read; owner/manager insert, edit and archive |
| `club_competitions` | Competition metadata | Active staff read |
| `club_matches` | Match references, state, revision and publication status | Active staff read |

The role matrix is an initial conservative policy for the referee application. Owner and manager cannot change memberships through raw table writes. Client match and competition writes are denied until checked server operations exist; the `revision` column alone does not implement concurrency control. A viewer has no access to raw roster, match state or notes, even when a match says `published`. A separate safe projection must implement the agreed visibility policy in #23.

Authorization checks live membership, registered Auth session and device grant on each statement. Authenticated anonymous identities can be approved without requiring Google/Apple login. A JWT role claim does not grant a club role. A session's effective role is capped by both membership and device grant. Revocation/expiry blocks subsequent statements with the same token; PostgreSQL transaction snapshots still apply to already running transactions. Owner bootstrapping and recovery are trusted operator tasks documented in the runbook.

`club_private` functions use a fixed empty search path, qualified references, and explicit execute grants. The helpers accept the caller identity only, never an arbitrary user ID. They run as the migration owner to avoid recursive membership RLS; deploy them under a trusted non-client owner. Keep `club_private` out of exposed API schemas. Never give the browser a service-role key, table ownership, `BYPASSRLS`, or permission to execute arbitrary SQL/choose JWT claims. RLS is a boundary for authenticated API roles, not for trusted administrators.

Composite foreign keys keep both players, competition and assigned referee in the match's club. New/refreshed assignments require a linked, active, unexpired staff identity. Revoking an assignment's actor does not destroy the historical match. Deleting an Auth account detaches the stable principal's auth binding, retaining referee attribution and denying subsequent access. Retention, erasure and principal recovery require their own audited server procedures; re-creating a club roster player never grants login access.

Player identifiers and club identifiers cannot be changed through profile updates. Players are archived rather than deleted by clients. Server names allow 40 PostgreSQL characters and optional nicknames 18; the application must normalize text on migration. Existing local IDs (including demo IDs) need an explicit mapping to server UUIDs. Full match JSON is provisional storage, not a validated scoring contract or public payload. There are no client result-write operations in this stage.

## Repeatable tests

```sh
npm ci
npm run test:db
npm test
```

Without `LETTY_TEST_DATABASE_URL`, the database suite uses an ephemeral in-memory [PGlite PostgreSQL engine](https://pglite.dev/docs/api). It applies the actual migration, seeds two clubs and switches to `authenticated NOSUPERUSER NOBYPASSRLS` for access assertions. The Auth stub supplies only test identity, not real tokens, approval or refresh flows.

The `club-database` CI job runs the same tests on a fresh PostgreSQL 17 service. To repeat that path with your own disposable local PostgreSQL instance, create an empty database named `letty_test`, set `LETTY_TEST_DATABASE_URL` to `postgres://USER:PASSWORD@127.0.0.1:5432/letty_test`, then run `npm run test:db`. Setup refuses non-loopback URLs, other database names, URL query/fragment overrides and existing Auth/club schemas. It creates test roles and schemas, never drops them; reset the disposable database outside the harness before another run. This is deliberately unsuitable for any shared or production database.

The tests cover positive roster management, tenant filtering and write denial, per-club roles, expiry/revocation, self-promotion, direct match writes, foreign-key isolation, referee eligibility and identity deletion. They also cover device enrollment, approval, verification attempts, request limits, per-session role caps and operator bootstrap. PostgreSQL CI tests concurrent administrative revocation. CI retains the local-mode browser suite and adds a configured club UI fixture. This does not test a deployed Supabase gateway, real CAPTCHA, concurrent result writes or backup restoration into a server.

## Following PRs

1. [#23 — shared roster and results](https://github.com/sergeyopaic/LettySquash/issues/23): match-data integration, safe published projection, result revisions and migration from local backups.
2. [#24 — offline synchronization](https://github.com/sergeyopaic/LettySquash/issues/24): expected versions, idempotent operations and referee handoff.

Provider/deployment selection, owner recovery and public-result visibility remain release decisions. Do not deploy the foundation as a finished club service.

References: [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [anonymous Auth](https://supabase.com/docs/guides/auth/auth-anonymous), [PostgreSQL row security](https://www.postgresql.org/docs/17/ddl-rowsecurity.html), [security-definer functions](https://www.postgresql.org/docs/17/sql-createfunction.html).

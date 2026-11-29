# Shared club data — issue #23

This follows #21/#22. Configured installations expose shared data under **Settings → Data → Club access → Approved club**. Without server configuration, the referee application remains local. No cloud project or production credentials are created automatically.

With #24's explicit live-sync opt-in, new linked matches use the [offline queue and handoff workflow](CLUB_OFFLINE_SYNC.md), including submission after Save & Exit. The manual workflow below applies when live sync is disabled. A live match's assigned device must finish its synced checkpoint; manual submission cannot bypass that lease.

## Referee workflow

1. Obtain device approval and select the club. Its roster/history are read from the server with live session and club checks.
2. **Copy club roster to this device** downloads a local backup first and atomically merges active club profiles into the local database. Local players/history are preserved. Namespaced local IDs and explicit club/server IDs keep identities distinct. Private player notes are not copied. Finish/abandon an active match and resolve local recovery first.
3. Close Settings and use the normal scorer with two copied players from the same club. The match records its club. Existing timers, restart, Undo and local recovery remain in use.
4. Save the completed match locally, return to the workspace and choose **Submit completed result**. This creates a server `reported` result at revision 1. Saving locally alone never uploads/publishes it.
5. Organizer confirms publication with a reason. Corrections and withdrawal also retain a reason and previous revisions.

The server stores completed game summaries, rules, duration, private match notes, historical player-name snapshots and publication revisions. Local rally/decision logs stay in the local database/backup. A cloud correction does not overwrite the original local scoring record. Offline queues, ownership and referee handoff are #24.

## Roles and visibility

| Action | Referee | Manager | Owner | Viewer |
| --- | --- | --- | --- | --- |
| Read own private club roster/history | Yes | Yes | Yes | No |
| Create/edit/archive roster profiles | No | Yes | Yes | No |
| Report completed match | Yes | Yes | Yes | No |
| Correct own unreviewed report | Server permits with reason/revision | Yes | Yes | No |
| Correct published result, publish/withdraw | No | Yes | Yes | No |
| Import local backup | No | Yes | Yes | No |
| Choose public/automatic-publication policy | No | No | Yes | No |
| Read safe published projection | Approved club session | Approved club session | Approved club session | Approved club session |

Defaults: **approved club sessions only**, **organizer confirmation required**. Owner may explicitly enable internet visibility and/or immediate publication for **all approved referees**, with a confirmation explaining both choices. This is a club policy, not a per-referee trust list. Imported history always starts as reported, even with automatic publication enabled.

An internet-visible club has a `?clubResults=CLUB_UUID` page. It reads the published projection without creating an Auth identity or initializing the local referee database. The allowlist includes names, date, game scores, winner, rules and revision. Nested games are allowlisted too. It excludes notes, audit reasons, principal/device/Auth IDs and unpublished/withdrawn results. Turning public visibility off blocks subsequent unauthenticated reads. Previously downloaded information cannot be recalled. Revocation denies private access; explicitly public results remain available to anyone.

## Server operations

Apply all migrations in order, including `202611290003_shared_data.sql` and `202611290004_local_import.sql`. Direct client roster writes are now denied, as are direct match writes.

- `club_workspace`: staff-only roster, competition metadata and pages of 50 matches.
- `club_save_player`: organizer writes with expected player revision; archive instead of delete.
- `club_report_result`: completed submission/permitted correction with expected revision and operation UUID.
- `club_publish_result`: organizer publication/withdrawal with reason and expected revision.
- `club_result_history`: staff-only revision snapshots/reasons, 50 per page.
- `club_published_results`: safe projection for approved members or explicitly public clubs, 50 results/page; private/unavailable clubs return no results to unauthenticated callers.
- `club_data_policy`: owner-only explicit visibility/publication policy.
- `club_import_local`: organizer-only atomic migration, at most 1,000 records/category and 2 MB of summaries.

Mutations use the same per-club transaction lock as revocation. Expected revisions prevent stale overwrites. Operation UUIDs bind action payload and actor so uncertain network retries replay a committed response. Permission checks precede replay; changing an action while keeping its operation ID is rejected. PostgreSQL CI tests competing submissions and an administrative action queued behind revocation.

Server validation covers complete Best of 3/5 or Single Game, deuce/sudden death, handicap starts, game termination and no extra games after victory. Targets are 1–99, individual scores are bounded, duration is at most seven days, and private notes at most 10,000 characters. Players/competition cannot change after result creation; same-club foreign keys remain enforced. Snapshot names survive later roster renaming. Provisional foundation records cannot be published without a valid summary.

Result revisions are append-only to clients. Withdrawal preserves referenced players/competitions and all prior result states. Shared bracket advancement/scheduling is not implemented here; existing local dependency protection remains. This summary workspace is not a shared tournament/ladder engine.

## Migration and backups

Choose a Letty backup file, review counts, then **Keep original backup** before **Confirm atomic import** becomes available. The full original file preserves details outside the server summary model. Server migration never clears or replaces the local database.

New exports carry optional persistent `data.originId` in the existing version-1 envelope. It survives save, reload, backup and restore, including export from memory during quota recovery. Old files remain accepted. A legacy file without origin gets a namespace from its parsed data: identical legacy data can be retried across devices. Editing that legacy data creates a different source namespace; use a fresh export with a stable origin for continuing transfers.

Mappings are scoped by club, origin, record kind and old local ID. Fresh server UUIDs are allocated even for IDs such as `dev1`. Same-name players are never guessed/merged. Identical records are skipped on repeat. Changed source records cause an explicit conflict; repeat import never overwrites club edits. Failure in the last row rolls back all players, competitions, matches, mappings and the operation receipt.

Transferred:

- Unlinked local roster profiles and historical player snapshots needed by eligible matches.
- Competition names/formats and match-to-competition links.
- Fully completed supported summaries, initially reported with a migration revision. The importing organizer is the server submitter/assignee, not evidence of the original referee.

Retained in the original backup: incomplete/legacy partial matches, active drafts, rally/decision logs, folders/settings, tournament participant/fixture/bracket scheduling and existing club-linked copies. The preview reports skipped matches. Oversized names/rules are rejected for review rather than truncated. Verify counts against the retained original before treating the server as club history. Migration is a deliberate transfer, not bidirectional sync.

## Verification and deployment

```sh
npm test
npm run test:db
npm run lint
npm run build
npm run test:e2e
npm run test:club:e2e
```

Run browser suites **sequentially**: they share a Playwright artifact directory and Vite disallows concurrent previews in one project. Club browser tests use an isolated fixture build with real SDK/UI and intercepted `.invalid` Auth/RPC. They exercise local scoring with the shared roster, submission, publication/correction/withdrawal, public viewing without signup, and migration confirmation/local preservation. PGlite executes actual SQL; CI repeats it on PostgreSQL 17 with multi-connection races.

Before production, verify on the chosen staging Supabase project with real devices: Auth/CAPTCHA, RPC grants, two-club isolation, public opt-in/off, expiry/revocation, uncertain network retries and migration counts against backups. Keep private/manual-publication defaults until the owner confirms production policy. Provider credentials, cloud deployment and real-device acceptance were not performed here. #24 covers offline delivery, active ownership and handoff.

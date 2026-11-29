// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { clubLiveFixture } from '../helpers/clubLiveFixture';
import { applyPoint } from '../../src/utils/scoringEngine';

interface Database {
  query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  exec(sql: string): Promise<unknown>;
  close(): Promise<unknown>;
}

let db: Database;
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const clubA = id(1), clubB = id(2);
const owner = 10, manager = 11, referee = 12, viewer = 13, outsider = 14;
const dual = 15, revoked = 16, expired = 17, ownerB = 18;
const principal = (user: number) => id(user + 100);
const players = [id(201), id(202), id(203), id(204)];
const sessionId = (user: number) => id(user + 1000);
const deviceId = (user: number) => id(user + 2000);
const profile = (name = 'Shared Player') => ({ name, nickname: null, handedness: 'Right', avatar_color: '#22c55e', notes: 'Private roster note', active: true });
const completedResult = () => ({ date: '2026-11-29T00:00:00.000Z', matchFormat: 'SINGLE_GAME', matchType: 'FRIENDLY', targetPoints: 11,
  twoPointGap: true, p1HandicapStart: 0, p2HandicapStart: 0, games: [{ p1Score: 11, p2Score: 5 }], durationSeconds: 600, notes: 'Private match note' });

async function asUser<T>(user: number | null, action: () => Promise<T>, role = 'authenticated'): Promise<T> {
  await db.exec('begin');
  try {
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [user === null ? '' : id(user)]);
    await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify(user === null ? {} : { sub: id(user), session_id: sessionId(user) })]);
    await db.exec(`set local role ${role === 'anon' ? 'anon' : 'authenticated'}`);
    return await action();
  } finally {
    await db.exec('rollback');
  }
}

async function visible(table: string, user: number | null, club?: string) {
  // Table names are test constants; never input from an application client.
  return asUser(user, async () => (await db.query(
    `select * from public.${table}${club ? ' where club_id = $1' : ''}`, club ? [club] : [],
  )).rows);
}

async function addMatch(overrides: Partial<{ club: string; p1: string; p2: string; competition: string | null; ref: string }> = {}) {
  return db.query(`insert into public.club_matches
    (club_id, player1_id, player2_id, competition_id, referee_principal_id)
    values ($1, $2, $3, $4, $5) returning id`, [
    overrides.club ?? clubA, overrides.p1 ?? players[0], overrides.p2 ?? players[1],
    overrides.competition ?? null, overrides.ref ?? principal(referee),
  ]);
}

beforeAll(async () => {
  const databaseUrl = process.env.LETTY_TEST_DATABASE_URL;
  if (databaseUrl) {
    const url = new URL(databaseUrl);
    if (!['postgres:', 'postgresql:'].includes(url.protocol)
      || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      || url.pathname !== '/letty_test' || url.search || url.hash) {
      throw new Error('Refusing database setup: use a disposable loopback database named letty_test');
    }
    const client = new pg.Client({ connectionString: databaseUrl });
    await client.connect();
    db = { query: (sql, params) => client.query(sql, params), exec: sql => client.query(sql), close: () => client.end() };
  } else {
    db = await PGlite.create();
  }
  // Refuse an existing database, including an earlier test run. Never drop schemas.
  const existing = await db.query("select to_regnamespace('auth') as auth, to_regclass('public.clubs') as clubs");
  if (existing.rows[0].auth || existing.rows[0].clubs) throw new Error('Use a fresh disposable database');
  await db.exec(`
    create role anon nologin nosuperuser nobypassrls;
    create role authenticated nologin nosuperuser nobypassrls;
    create schema auth;
    create table auth.users (id uuid primary key);
    create table auth.sessions (id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade, not_after timestamptz);
    create function auth.jwt() returns jsonb language sql stable as $$
      select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
    $$;
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    grant usage on schema auth to authenticated;
    grant execute on function auth.uid() to authenticated;
    -- Exercise explicit revocation, even with permissive provider-style defaults.
    alter default privileges in schema public grant all on tables to anon, authenticated;
  `);
  await db.exec(await readFile(new URL('../../supabase/migrations/202611290001_club_foundation.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../../supabase/migrations/202611290002_device_access.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../../supabase/migrations/202611290003_shared_data.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../../supabase/migrations/202611290004_local_import.sql', import.meta.url), 'utf8'));
  await db.exec(await readFile(new URL('../../supabase/migrations/202611300001_live_sync.sql', import.meta.url), 'utf8'));
  await db.query('insert into public.clubs (id, name) values ($1, $2), ($3, $4)', [clubA, 'Club A', clubB, 'Club B']);
  for (const user of [owner, manager, referee, viewer, outsider, dual, revoked, expired, ownerB]) {
    await db.query('insert into auth.users (id) values ($1)', [id(user)]);
    await db.query('insert into public.club_principals (id, auth_user_id) values ($1, $2)', [principal(user), id(user)]);
    await db.query('insert into auth.sessions (id, user_id) values ($1, $2)', [sessionId(user), id(user)]);
    await db.query('insert into public.club_device_sessions (id, auth_session_id, principal_id, name) values ($1, $2, $3, $4)', [deviceId(user), sessionId(user), principal(user), `Device ${user}`]);
  }
  for (const [user, club, role] of [
    [owner, clubA, 'owner'], [manager, clubA, 'manager'], [referee, clubA, 'referee'],
    [viewer, clubA, 'viewer'], [dual, clubA, 'referee'], [dual, clubB, 'viewer'],
    [revoked, clubA, 'referee'], [expired, clubA, 'referee'], [ownerB, clubB, 'owner'],
  ] as const) {
    await db.query('insert into public.club_memberships (club_id, principal_id, role) values ($1, $2, $3)', [club, principal(user), role]);
    await db.query('insert into public.club_device_access (club_id, device_id, principal_id, role) values ($1, $2, $3, $4)', [club, deviceId(user), principal(user), role]);
  }
  await db.query("update public.club_memberships set status = 'revoked' where principal_id = $1", [principal(revoked)]);
  await db.query("update public.club_memberships set expires_at = now() - interval '1 second' where principal_id = $1", [principal(expired)]);
  for (let i = 0; i < players.length; i++) {
    await db.query('insert into public.club_players (id, club_id, name, notes) values ($1, $2, $3, $4)',
      [players[i], i < 2 ? clubA : clubB, `Player ${i}`, 'Private staff note']);
  }
  await db.query(`insert into public.club_competitions (id, club_id, name, format)
    values ($1, $2, 'A league', 'LEAGUE'), ($3, $4, 'B league', 'LEAGUE')`, [id(301), clubA, id(302), clubB]);
  await addMatch();
  await addMatch({ club: clubB, p1: players[2], p2: players[3], ref: principal(ownerB) });
  await db.exec("update public.club_matches set publication_status = 'published'");
}, 30_000);

afterAll(async () => { await db?.close(); });

describe('club foundation: actual PostgreSQL grants, RLS and constraints', () => {
  it('runs assertions as a nonprivileged role, with RLS on every table', async () => {
    await asUser(owner, async () => {
      const { rows } = await db.query(`select current_user, rolsuper, rolbypassrls from pg_roles where rolname = current_user`);
      expect(rows[0]).toEqual({ current_user: 'authenticated', rolsuper: false, rolbypassrls: false });
      const tables = await db.query(`select relname, relrowsecurity from pg_class where oid in (
        'public.clubs'::regclass, 'public.club_principals'::regclass, 'public.club_memberships'::regclass,
        'public.club_players'::regclass, 'public.club_competitions'::regclass, 'public.club_matches'::regclass)`);
      expect(tables.rows).toHaveLength(6);
      expect(tables.rows.every(row => row.relrowsecurity === true)).toBe(true);
    });
  });

  it.each([owner, manager, referee])('staff %s sees only its club roster, matches and competitions', async user => {
    for (const table of ['club_players', 'club_matches', 'club_competitions']) {
      const rows = await visible(table, user);
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every(row => row.club_id === clubA)).toBe(true);
      expect(await visible(table, user, clubB)).toHaveLength(0);
    }
    expect((await visible('clubs', user)).map(row => row.id)).toEqual([clubA]);
  });

  it.each([owner, manager])('roster manager %s can create, edit and archive own players', async user => {
    await asUser(user, async () => {
      await rpc('club_save_player', clubA, id(7101), 0, profile('Alex van Loggerenberg'), id(7201));
      const changed = await rpc('club_save_player', clubA, id(7101), 1, { ...profile('Alex'), active: false }, id(7202));
      expect(changed).toEqual({ player_id: id(7101), revision: 2 });
    });
  });

  it('cannot read or mutate another club even as an owner', async () => {
    await expect(asUser(owner, () => db.query('insert into public.club_players (club_id, name) values ($1, $2)', [clubB, 'Intruder']))).rejects.toMatchObject({ code: '42501' });
    await asUser(owner, async () => {
      await expect(db.query("update public.club_players set name = 'Intruder' where club_id = $1 returning id", [clubB])).rejects.toMatchObject({ code: '42501' });
    });
  });

  it.each([referee, viewer, outsider, revoked, expired])('non-manager %s cannot edit the roster', async user => {
    await expect(asUser(user, () => db.query('insert into public.club_players (club_id, name) values ($1, $2)', [clubA, 'Intruder']))).rejects.toMatchObject({ code: '42501' });
    await expect(asUser(user, () => db.query("update public.club_players set name = 'Intruder' returning id"))).rejects.toMatchObject({ code: '42501' });
  });

  it.each([viewer, outsider, revoked, expired])('user %s cannot see raw data, including published results', async user => {
    for (const table of ['clubs', 'club_players', 'club_competitions', 'club_matches']) expect(await visible(table, user)).toEqual([]);
  });

  it('evaluates different roles independently for each club', async () => {
    expect((await visible('club_players', dual)).map(row => row.club_id)).toEqual([clubA, clubA]);
    expect(await visible('club_matches', dual, clubB)).toEqual([]);
    expect((await visible('club_memberships', dual)).map(row => row.principal_id)).toEqual([principal(dual), principal(dual)]);
  });

  it('revokes access immediately without changing the auth identity', async () => {
    expect(await visible('club_players', referee)).toHaveLength(2);
    await db.query("update public.club_memberships set status = 'revoked' where principal_id = $1", [principal(referee)]);
    try { expect(await visible('club_players', referee)).toEqual([]); }
    finally { await db.query("update public.club_memberships set status = 'active' where principal_id = $1", [principal(referee)]); }
  });

  it('an expired manager loses write rights with the same auth identity', async () => {
    await db.query("update public.club_memberships set expires_at = now() - interval '1 second' where principal_id = $1", [principal(manager)]);
    try {
      expect(await visible('club_players', manager)).toEqual([]);
      await expect(asUser(manager, () => db.query('insert into public.club_players (club_id, name) values ($1, $2)', [clubA, 'Expired writer']))).rejects.toMatchObject({ code: '42501' });
    } finally { await db.query('update public.club_memberships set expires_at = null where principal_id = $1', [principal(manager)]); }
  });

  it('only club managers can inspect other memberships, without leaking another club', async () => {
    const rows = await visible('club_memberships', owner);
    expect(rows.length).toBeGreaterThan(1);
    expect(rows.every(row => row.club_id === clubA)).toBe(true);
    expect((await visible('club_memberships', referee)).map(row => row.principal_id)).toEqual([principal(referee)]);
  });

  it.each([owner, manager, referee, outsider])('user %s cannot self-promote or administer memberships directly', async user => {
    await expect(asUser(user, () => db.query("update public.club_memberships set role = 'owner' where principal_id = $1", [principal(user)]))).rejects.toMatchObject({ code: '42501' });
    await expect(asUser(user, () => db.query("insert into public.club_memberships (club_id, principal_id, role) values ($1, $2, 'owner')", [clubB, principal(user)]))).rejects.toMatchObject({ code: '42501' });
  });

  it('keeps auth bindings private and immutable to clients', async () => {
    expect((await visible('club_principals', owner)).map(row => row.id)).toEqual([principal(owner)]);
    await expect(asUser(owner, () => db.query('update public.club_principals set auth_user_id = $1', [id(owner)]))).rejects.toMatchObject({ code: '42501' });
  });

  it('does not let a roster edit move a player or change its identity', async () => {
    for (const column of ['club_id', 'id']) {
      await expect(asUser(owner, () => db.query(`update public.club_players set ${column} = $1 where id = $2`, [clubB, players[0]]))).rejects.toMatchObject({ code: '42501' });
    }
    await expect(asUser(owner, () => db.query('delete from public.club_players'))).rejects.toMatchObject({ code: '42501' });
  });

  it.each([owner, manager, referee])('user %s cannot bypass future result/version operations', async user => {
    await expect(asUser(user, () => db.query("update public.club_matches set state = '{}', publication_status = 'published'"))).rejects.toMatchObject({ code: '42501' });
    await expect(asUser(user, () => addMatch())).rejects.toMatchObject({ code: '42501' });
    await expect(asUser(user, () => db.query('delete from public.club_matches'))).rejects.toMatchObject({ code: '42501' });
    await expect(asUser(user, () => db.query("update public.club_competitions set name = 'Changed'"))).rejects.toMatchObject({ code: '42501' });
    await expect(asUser(user, () => db.query("insert into public.clubs (name) values ('New owner')"))).rejects.toMatchObject({ code: '42501' });
  });

  it('rejects cross-club relational references even for privileged backend writes', async () => {
    await expect(addMatch({ p1: players[2] })).rejects.toMatchObject({ code: '23503' });
    await expect(addMatch({ p2: players[3] })).rejects.toMatchObject({ code: '23503' });
    await expect(addMatch({ competition: id(302) })).rejects.toMatchObject({ code: '23503' });
    await expect(addMatch({ ref: principal(ownerB) })).rejects.toMatchObject({ code: '23514' });
    await expect(addMatch({ p2: players[0] })).rejects.toMatchObject({ code: '23514' });
    const result = await addMatch({ competition: id(301) });
    await db.query('delete from public.club_matches where id = $1', [result.rows[0].id]);
  });

  it.each([viewer, revoked, expired])('rejects assigning inactive or non-staff referee %s', async user => {
    await expect(addMatch({ ref: principal(user) })).rejects.toMatchObject({ code: '23514' });
  });

  it('deleting an auth account retains historical attribution and removes authorization', async () => {
    await db.exec('begin');
    try {
      await db.query('delete from auth.users where id = $1', [id(referee)]);
      expect((await db.query('select auth_user_id from public.club_principals where id = $1', [principal(referee)])).rows).toEqual([{ auth_user_id: null }]);
      expect((await db.query('select id from public.club_matches where referee_principal_id = $1', [principal(referee)])).rows).toHaveLength(1);
      await db.query("select set_config('request.jwt.claim.sub', $1, true)", [id(referee)]);
      await db.exec('set local role authenticated');
      expect((await db.query('select * from public.club_matches')).rows).toEqual([]);
    } finally { await db.exec('rollback'); }
  });

  it('denies unauthenticated and authenticated-but-unapproved access', async () => {
    expect(await visible('club_players', null)).toEqual([]);
    await expect(asUser(null, () => db.query('select * from public.club_players'), 'anon')).rejects.toMatchObject({ code: '42501' });
  });

  it('enforces name and nickname bounds at the database boundary', async () => {
    for (const value of [profile('x'.repeat(41)), { ...profile('Alex'), nickname: 'x'.repeat(19) }, profile(' '.repeat(40)+'A'), profile('   ')]) {
      await expect(asUser(owner, () => rpc('club_save_player', clubA, id(7101), 0, value, id(7201)))).rejects.toMatchObject({ code: '23514' });
    }
  });
});

// Each workflow rolls back, but decisions within it commit at statement boundaries.
// Savepoints let us assert SQL denials without aborting the rest of the scenario.
async function deviceFlow(action: () => Promise<void>) {
  await db.exec('begin');
  try {
    for (const user of [31, 32, 33, 34, 35, 36]) {
      await db.query('insert into auth.users (id) values ($1)', [id(user)]);
      await db.query('insert into auth.sessions (id, user_id) values ($1, $2)', [sessionId(user), id(user)]);
    }
    await action();
  } finally { await db.exec('rollback'); }
}

async function act<T>(user: number, action: () => Promise<T>, session = sessionId(user)): Promise<T> {
  await db.exec('reset role');
  await db.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)",
    [id(user), JSON.stringify({ sub: id(user), session_id: session })]);
  await db.exec('savepoint actor_operation');
  try {
    await db.exec('set local role authenticated');
    const result = await action();
    await db.exec('reset role');
    await db.exec('release savepoint actor_operation');
    return result;
  } catch (error) {
    await db.exec('rollback to savepoint actor_operation');
    await db.exec('reset role');
    await db.exec('release savepoint actor_operation');
    throw error;
  }
}

async function rpc(name: string, ...args: unknown[]): Promise<Record<string, unknown>> {
  // These RPCs accept JSON arrays, not PostgreSQL arrays. node-postgres otherwise
  // encodes a JavaScript array as a SQL array, unlike PGlite and the HTTP gateway.
  const params=args.map(value=>Array.isArray(value)?JSON.stringify(value):value);
  return (await db.query(`select public.${name}(${args.map((_, i) => `$${i + 1}`).join(',')}) as result`, params)).rows[0].result as Record<string, unknown>;
}

async function request(user = 31, club = clubA, requestId = id(5001), session = sessionId(user)) {
  await act(user, () => rpc('club_register_device', `Phone ${user}`), session);
  return act(user, () => rpc('club_request_access', club, requestId, 'A1B2C3D4'), session);
}

async function report(user = referee, match = id(7501), revision = 0, payload = completedResult(), reason = 'Corrected score', operation = id(7601)) {
  return act(user, () => rpc('club_report_result', clubA, match, players[0], players[1], null, payload, revision, reason, operation));
}

describe('offline checkpoints and referee leases',()=>{
  const initial=(match=id(8501))=>clubLiveFixture(clubA,match,players[0],players[1]);
  const events=(event=id(8601))=>[{id:event,kind:'checkpoint'}];
  const apply=(user=referee,state=initial(),revision=0,epoch:number|null=null,batch=id(8701),items=events(),abandoned=false)=>
    act(user,()=>rpc('club_sync_apply',clubA,state.match.id,deviceId(user),revision,epoch,batch,items,state,abandoned));
  it('replays an initial batch after a lost response without duplicating events or score',()=>deviceFlow(async()=>{
    const state=applyPoint(initial(),initial().match.player1.id);
    expect(await apply(referee,state)).toMatchObject({revision:1,epoch:1});
    expect(await apply(referee,state)).toMatchObject({revision:1,epoch:1});
    expect((await db.query('select * from public.club_sync_events')).rows).toHaveLength(1);
    expect((await act(referee,()=>rpc('club_sync_read',clubA,id(8501)))).matches).toMatchObject([{revision:1,state:{p1CurrentScore:1}}]);
    await expect(apply(referee,state,0,null,id(8702),events(id(8602)))).rejects.toMatchObject({code:'40001'});
  }));
  it('keeps independent matches separate and refuses a second referee overwriting the first',()=>deviceFlow(async()=>{
    await apply();await apply(dual,initial(id(8502)),0,null,id(8702),events(id(8602)));
    await expect(apply(dual,initial(),1,1,id(8703),events(id(8603)))).rejects.toMatchObject({code:'40001'});
    expect((await act(referee,()=>rpc('club_sync_read',clubA))).matches).toHaveLength(2);
    await expect(act(ownerB,()=>rpc('club_sync_read',clubA))).rejects.toMatchObject({code:'42501'});
    await expect(act(viewer,()=>rpc('club_sync_read',clubA))).rejects.toMatchObject({code:'42501'});
  }));
  it('requires a synced pause and confirmation by the receiving device',()=>deviceFlow(async()=>{
    await apply();
    await expect(act(referee,()=>rpc('club_sync_offer',clubA,id(8501),deviceId(dual),1,1,id(8801),false,'Next referee'))).rejects.toMatchObject({code:'23514'});
    const paused={...initial(),isTimerRunning:false};await apply(referee,paused,1,1,id(8702),events(id(8602)));
    await act(referee,()=>rpc('club_sync_offer',clubA,id(8501),deviceId(dual),2,1,id(8801),false,'Next referee'));
    await expect(apply(referee,paused,2,1,id(8703),events(id(8603)))).rejects.toMatchObject({code:'40001'});
    await expect(act(referee,()=>rpc('club_sync_accept',clubA,id(8801),2,1,id(8802),false))).rejects.toMatchObject({code:'42501'});
    expect(await act(dual,()=>rpc('club_sync_accept',clubA,id(8801),2,1,id(8802),false))).toMatchObject({revision:3,epoch:2,assigned_device_id:deviceId(dual)});
    expect(await act(dual,()=>rpc('club_sync_accept',clubA,id(8801),2,1,id(8802),false))).toMatchObject({revision:3,epoch:2});
    await expect(apply()).rejects.toMatchObject({code:'40001'});
    await apply(dual,applyPoint(paused,paused.match.player1.id),3,2,id(8703),events(id(8603)));
    expect((await act(dual,()=>rpc('club_sync_read',clubA,id(8501)))).matches).toMatchObject([{revision:4,epoch:2,state:{p1CurrentScore:1}}]);
  }));
  it('allows cancellation/expiry without moving the lease',()=>deviceFlow(async()=>{
    const paused={...initial(),isTimerRunning:false};await apply(referee,paused);
    await act(referee,()=>rpc('club_sync_offer',clubA,id(8501),deviceId(dual),1,1,id(8801),false,'Next referee'));
    await act(dual,()=>rpc('club_sync_accept',clubA,id(8801),1,1,id(8802),true));
    await apply(referee,paused,1,1,id(8702),events(id(8602)));
    await act(referee,()=>rpc('club_sync_offer',clubA,id(8501),deviceId(dual),2,1,id(8803),false,'Next referee'));
    await db.query("update public.club_match_transfers set expires_at=now()-interval '1 second' where id=$1",[id(8803)]);
    await expect(act(dual,()=>rpc('club_sync_accept',clubA,id(8803),2,1,id(8804),false))).rejects.toMatchObject({code:'40001'});
    await apply(referee,paused,2,1,id(8703),events(id(8603)));
  }));
  it('fences a revoked source and permits only reasoned organizer recovery from its last checkpoint',()=>deviceFlow(async()=>{
    await apply();await act(owner,()=>rpc('club_revoke_access',clubA,deviceId(referee),null));
    await expect(apply(referee,initial(),1,1,id(8702),events(id(8602)))).rejects.toMatchObject({code:'42501'});
    await expect(act(dual,()=>rpc('club_sync_offer',clubA,id(8501),deviceId(owner),1,1,id(8801),true,'Recover'))).rejects.toMatchObject({code:'42501'});
    await act(owner,()=>rpc('club_sync_offer',clubA,id(8501),deviceId(dual),1,1,id(8801),true,'Device revoked'));
    await act(dual,()=>rpc('club_sync_accept',clubA,id(8801),2,2,id(8802),false));
    expect((await act(dual,()=>rpc('club_sync_read',clubA,id(8501)))).matches).toMatchObject([{epoch:3,revision:3,state:{isTimerRunning:false}}]);
  }));
  it('blocks the legacy result API from bypassing a live lease and finalizes a saved checkpoint once',()=>deviceFlow(async()=>{
    let state=initial();for(let i=0;i<11;i++)state=applyPoint(state,state.match.player1.id);
    await apply(referee,state);
    await expect(act(dual,()=>rpc('club_report_result',clubA,id(8501),players[0],players[1],null,completedResult(),0,'Bypass',id(8801)))).rejects.toMatchObject({code:'42501'});
    await expect(act(referee,()=>db.query('select club_private.report_result_base($1,$2,$3,$4,null,$5,0,$6,$7)',[clubA,id(8501),players[0],players[1],completedResult(),'Bypass',id(8801)]))).rejects.toMatchObject({code:'42501'});
    const finish=()=>act(referee,()=>rpc('club_sync_finish',clubA,id(8501),deviceId(referee),1,1,id(8801)));
    expect(await finish()).toMatchObject({status:'reported',revision:1});expect(await finish()).toMatchObject({status:'reported',revision:1});
    expect((await db.query('select * from public.club_result_revisions where match_id=$1',[id(8501)])).rows).toHaveLength(1);
    await expect(apply(referee,state,2,1,id(8702),events(id(8602)))).rejects.toMatchObject({code:'40001'});
  }));
  it('rejects duplicate event IDs atomically and retains the previous checkpoint',()=>deviceFlow(async()=>{
    await apply();const next=applyPoint(initial(),initial().match.player1.id);
    await expect(apply(referee,next,1,1,id(8702),events())).rejects.toMatchObject({code:'23505'});
    expect((await act(referee,()=>rpc('club_sync_read',clubA,id(8501)))).matches).toMatchObject([{revision:1,state:{p1CurrentScore:0}}]);
  }));
  it('does not expose raw checkpoints or let a viewer receive a handoff',()=>deviceFlow(async()=>{
    await apply(referee,{...initial(),isTimerRunning:false});
    await expect(act(referee,()=>rpc('club_sync_offer',clubA,id(8501),deviceId(viewer),1,1,id(8801),false,'Next'))).rejects.toMatchObject({code:'23514'});
    for(const table of ['club_live_matches','club_sync_events','club_match_transfers'])await expect(act(owner,()=>db.query(`select * from public.${table}`))).rejects.toMatchObject({code:'42501'});
  }));
  it('rejects foreign player identity and malformed live state',()=>deviceFlow(async()=>{
    const foreign=initial();foreign.match.player2.cloudPlayerId=players[2];
    await expect(apply(referee,foreign)).rejects.toMatchObject({code:'23514'});
    await expect(apply(referee,{...initial(),p1CurrentScore:11})).rejects.toMatchObject({code:'23514'});
    expect((await db.query('select * from public.club_live_matches')).rows).toHaveLength(0);
  }));
});

describe('shared club data and result lifecycle', () => {
  const manifest=()=>({players:[{localId:'dev1',...profile('Migrated A'),createdAt:'2026-11-01T00:00:00Z'},{localId:'dev2',...profile('Migrated B'),createdAt:'2026-11-01T00:00:00Z'}],
    competitions:[{localId:'league1',name:'Local league',format:'LEAGUE'}],
    matches:[{localId:'old-match',player1LocalId:'dev1',player2LocalId:'dev2',competitionLocalId:'league1',result:completedResult()}]});
  it('imports a complete batch atomically, remaps legacy IDs, and does not republish historical results',()=>deviceFlow(async()=>{
    await act(owner,()=>rpc('club_data_policy',clubA,false,true));
    const first=await act(owner,()=>rpc('club_import_local',clubA,id(7801),manifest(),id(7901)));
    expect(first).toEqual({players_added:2,competitions_added:1,matches_added:1});
    expect(await act(owner,()=>rpc('club_import_local',clubA,id(7801),manifest(),id(7901)))).toEqual(first);
    expect(await act(owner,()=>rpc('club_import_local',clubA,id(7801),manifest(),id(7902)))).toEqual({players_added:0,competitions_added:0,matches_added:0});
    const imported=(await db.query("select * from public.club_matches where state->>'player1Name'='Migrated A'")).rows[0];
    expect(imported.publication_status).toBe('reported');
    expect(imported.player1_id).not.toBe('dev1');
    expect(imported.competition_id).not.toBeNull();
    expect((await db.query('select * from public.club_result_revisions where match_id=$1',[imported.id])).rows).toHaveLength(1);
  }));
  it('rolls back every imported row when the last match is invalid',()=>deviceFlow(async()=>{
    const data=manifest();data.matches.push({...data.matches[0],localId:'bad-match',result:{...completedResult(),games:[{p1Score:3,p2Score:2}]}});
    await expect(act(owner,()=>rpc('club_import_local',clubA,id(7801),data,id(7901)))).rejects.toMatchObject({code:'23514'});
    expect((await db.query('select * from public.club_players where club_id=$1',[clubA])).rows).toHaveLength(2);
    expect((await db.query('select * from public.club_import_records')).rows).toHaveLength(0);
    expect((await db.query('select * from public.club_data_operations')).rows).toHaveLength(0);
  }));
  it('never overwrites club edits during repeat migration and rejects changed source records',()=>deviceFlow(async()=>{
    await act(owner,()=>rpc('club_import_local',clubA,id(7801),manifest(),id(7901)));
    const player=(await db.query("select * from public.club_players where name='Migrated A'")).rows[0];
    await act(manager,()=>rpc('club_save_player',clubA,player.id,1,profile('Edited on server'),id(7902)));
    await act(owner,()=>rpc('club_import_local',clubA,id(7801),manifest(),id(7903)));
    expect((await db.query('select name from public.club_players where id=$1',[player.id])).rows).toEqual([{name:'Edited on server'}]);
    const changed=manifest();changed.players[0].name='Different source name';
    await expect(act(owner,()=>rpc('club_import_local',clubA,id(7801),changed,id(7904)))).rejects.toMatchObject({code:'40001'});
  }));
  it('limits migration to organizers of the target club and denies raw revision/operation access',()=>deviceFlow(async()=>{
    for(const user of [referee,viewer,ownerB,revoked])await expect(act(user,()=>rpc('club_import_local',clubA,id(7801),manifest(),id(7901)))).rejects.toMatchObject({code:'42501'});
    for(const table of ['club_result_revisions','club_data_operations','club_import_records'])
      await expect(act(owner,()=>db.query(`delete from public.${table}`))).rejects.toMatchObject({code:'42501'});
    const broken=manifest();broken.matches[0].player2LocalId=players[2];
    await expect(act(owner,()=>rpc('club_import_local',clubA,id(7801),broken,id(7901)))).rejects.toMatchObject({code:'23514'});
  }));
  it('returns shared roster/history only to approved staff in that club', () => deviceFlow(async () => {
    expect((await act(referee, () => rpc('club_workspace', clubA))).players).toHaveLength(2);
    for (const user of [viewer, outsider, revoked, ownerB]) await expect(act(user, () => rpc('club_workspace', clubA))).rejects.toMatchObject({ code: '42501' });
    expect((await act(ownerB, () => rpc('club_workspace', clubB))).players).toHaveLength(2);
  }));
  it('uses roster revisions, idempotency and immutable tenant identity', () => deviceFlow(async () => {
    const first = await act(owner, () => rpc('club_save_player', clubA, id(7101), 0, profile(), id(7201)));
    expect(await act(owner, () => rpc('club_save_player', clubA, id(7101), 0, profile(), id(7201)))).toEqual(first);
    await expect(act(owner, () => rpc('club_save_player', clubA, id(7101), 0, profile('Stale'), id(7202)))).rejects.toMatchObject({ code: '40001' });
    await expect(act(owner, () => rpc('club_save_player', clubB, id(7101), 1, profile(), id(7202)))).rejects.toMatchObject({ code: '42501' });
    await expect(act(referee, () => rpc('club_save_player', clubA, id(7101), 1, profile(), id(7202)))).rejects.toMatchObject({ code: '42501' });
    await expect(act(owner, () => rpc('club_save_player', clubA, id(7101), 1, profile(), id(7201)))).rejects.toMatchObject({ code: '22023' });
  }));
  it('separates report from publication, retaining every revision and private reason', () => deviceFlow(async () => {
    expect(await report()).toMatchObject({ status: 'reported', revision: 1 });
    expect((await act(referee,()=>rpc('club_workspace',clubA))).matches).toEqual(expect.arrayContaining([expect.objectContaining({id:id(7501),can_correct:true})]));
    expect((await act(dual,()=>rpc('club_workspace',clubA))).matches).toEqual(expect.arrayContaining([expect.objectContaining({id:id(7501),can_correct:false})]));
    expect(await report()).toMatchObject({ status: 'reported', revision: 1 });
    expect((await act(viewer, () => rpc('club_published_results', clubA))).results).toEqual([]);
    await expect(act(referee, () => rpc('club_publish_result', clubA, id(7501), 1, 'publish', 'Confirmed', id(7602)))).rejects.toMatchObject({ code: '42501' });
    await act(manager, () => rpc('club_publish_result', clubA, id(7501), 1, 'publish', 'Confirmed by organizer', id(7602)));
    const published = await act(viewer, () => rpc('club_published_results', clubA));
    expect((await act(referee,()=>rpc('club_workspace',clubA))).matches).toEqual(expect.arrayContaining([expect.objectContaining({id:id(7501),can_correct:false})]));
    expect(published.results).toMatchObject([{ id: id(7501), revision: 2, player1Name: 'Player 0', p1GamesWon: 1 }]);
    expect(JSON.stringify(published)).not.toMatch(/Private|notes|changed_by|referee_principal_id|Confirmed by organizer/);
    await expect(report(referee,id(7501),2,completedResult(),'Corrected',id(7603))).rejects.toMatchObject({ code: '42501' });
    const changed = { ...completedResult(), games: [{ p1Score: 8, p2Score: 11 }] };
    await report(manager,id(7501),2,changed,'Score sheet correction',id(7603));
    await expect(report(manager,id(7501),2,changed,'Stale correction',id(7604))).rejects.toMatchObject({ code: '40001' });
    const history = await act(referee, () => rpc('club_result_history', clubA, id(7501)));
    expect(history.revisions).toMatchObject([{ revision: 3, reason: 'Score sheet correction' },{ revision: 2 },{ revision: 1 }]);
    await act(manager, () => rpc('club_publish_result',clubA,id(7501),3,'withdraw','Duplicate fixture',id(7604)));
    expect((await act(viewer, () => rpc('club_published_results',clubA))).results).toEqual([]);
    expect((await db.query('select * from public.club_matches where id=$1',[id(7501)])).rows).toHaveLength(1);
    expect((await act(referee, () => rpc('club_result_history',clubA,id(7501)))).revisions).toHaveLength(4);
  }));
  it('defaults to private results and requires an explicit owner policy change', () => deviceFlow(async () => {
    await report();
    await act(owner,()=>rpc('club_publish_result',clubA,id(7501),1,'publish','Confirmed',id(7602)));
    expect((await act(ownerB,()=>rpc('club_published_results',clubA))).results).toEqual([]);
    await expect(act(manager,()=>rpc('club_data_policy',clubA,true,true))).rejects.toMatchObject({ code:'42501' });
    await act(owner,()=>rpc('club_data_policy',clubA,true,true));
    expect((await act(ownerB,()=>rpc('club_published_results',clubA))).results).toHaveLength(1);
    expect(await report(referee,id(7502),0,completedResult(),'Reported',id(7603))).toMatchObject({status:'published'});
    await act(owner,()=>rpc('club_data_policy',clubA,false,false));
    expect((await act(ownerB,()=>rpc('club_published_results',clubA))).results).toEqual([]);
  }));
  it('allows anonymous reads only after public opt-in, with an allowlist projection',()=>deviceFlow(async()=>{
    await report();await act(owner,()=>rpc('club_publish_result',clubA,id(7501),1,'publish','Confirmed',id(7602)));
    await db.exec('savepoint public_check');
    await db.query("select set_config('request.jwt.claim.sub','',true),set_config('request.jwt.claims','{}',true)");
    await db.exec('set local role anon');
    expect((await rpc('club_published_results',clubA)).results).toEqual([]);
    await db.exec('reset role');await db.exec('release savepoint public_check');
    await act(owner,()=>rpc('club_data_policy',clubA,true,false));
    await db.query("select set_config('request.jwt.claim.sub','',true),set_config('request.jwt.claims','{}',true)");
    await db.exec('set local role anon');
    const result=await rpc('club_published_results',clubA);
    expect(result.results).toHaveLength(1);expect(JSON.stringify(result)).not.toMatch(/Private|notes|reason|principal|device/);
    await db.exec('reset role');
  }));
  it('rejects cross-club players, competitions, edits and revision reads', () => deviceFlow(async () => {
    await expect(act(referee,()=>rpc('club_report_result',clubA,id(7501),players[0],players[2],null,completedResult(),0,'New',id(7601)))).rejects.toMatchObject({code:'23514'});
    await expect(act(referee,()=>rpc('club_report_result',clubA,id(7501),players[0],players[1],id(302),completedResult(),0,'New',id(7601)))).rejects.toMatchObject({code:'23503'});
    await report();
    await expect(act(ownerB,()=>rpc('club_result_history',clubA,id(7501)))).rejects.toMatchObject({code:'42501'});
    await expect(act(ownerB,()=>rpc('club_publish_result',clubA,id(7501),1,'publish','Invalid',id(7602)))).rejects.toMatchObject({code:'42501'});
    await expect(act(viewer,()=>rpc('club_result_history',clubA,id(7501)))).rejects.toMatchObject({code:'42501'});
  }));
  it('requires a reason for corrections and preserves match identity', () => deviceFlow(async () => {
    await report();
    await expect(report(manager,id(7501),1,completedResult(),' ',id(7602))).rejects.toMatchObject({code:'23514'});
    await expect(act(manager,()=>rpc('club_report_result',clubA,id(7501),players[1],players[0],null,completedResult(),1,'Swap',id(7602)))).rejects.toMatchObject({code:'23514'});
    await expect(act(owner,()=>rpc('club_publish_result',clubA,id(7501),1,'withdraw','',id(7602)))).rejects.toMatchObject({code:'23514'});
  }));
  it('repairs a provisional foundation record with canonical names and completed status',()=>deviceFlow(async()=>{
    const legacy=(await db.query('select * from public.club_matches where club_id=$1',[clubA])).rows[0];
    await report(manager,String(legacy.id),0,completedResult(),'Verified old score sheet',id(7601));
    const repaired=(await db.query('select * from public.club_matches where id=$1',[legacy.id])).rows[0];
    expect(repaired.play_status).toBe('COMPLETED');expect(repaired.state).toMatchObject({player1Name:'Player 0',player2Name:'Player 1'});
  }));
  it('orders private and published history by played date rather than batch upload time',()=>deviceFlow(async()=>{
    await report(referee,id(7501),0,{...completedResult(),date:'2026-11-01T00:00:00Z'},'New',id(7601));
    await report(referee,id(7502),0,completedResult(),'New',id(7602));
    const history=(await act(referee,()=>rpc('club_workspace',clubA))).matches as {id:string}[];
    expect(history.filter(m=>[id(7501),id(7502)].includes(m.id)).map(m=>m.id)).toEqual([id(7502),id(7501)]);
    await act(manager,()=>rpc('club_publish_result',clubA,id(7501),1,'publish','Confirmed',id(7603)));
    await act(manager,()=>rpc('club_publish_result',clubA,id(7502),1,'publish','Confirmed',id(7604)));
    const published=(await act(viewer,()=>rpc('club_published_results',clubA))).results as {id:string}[];
    expect(published.map(m=>m.id)).toEqual([id(7502),id(7501)]);
  }));
  it.each([
    { games: [{p1Score:10,p2Score:5}] },{games:[{p1Score:12,p2Score:5}]},{games:[{p1Score:11,p2Score:10}]},
    {games:[{p1Score:11,p2Score:5},{p1Score:11,p2Score:0}]},{matchFormat:null},{twoPointGap:null},{targetPoints:0},
    {notes:{secret:true}},{matchFormat:'BEST_OF_3'},{p1HandicapStart:11},
  ])('rejects invalid/incomplete score payload %j', patch => deviceFlow(async () => {
    await expect(report(referee,id(7501),0,{...completedResult(),...patch} as ReturnType<typeof completedResult>)).rejects.toMatchObject({code:'23514'});
    expect((await db.query('select id from public.club_matches where id=$1',[id(7501)])).rows).toHaveLength(0);
  }));
  it('validates deuce, sudden death and handicap games on the server', () => deviceFlow(async () => {
    await report(referee,id(7501),0,{...completedResult(),games:[{p1Score:16,p2Score:14}]},'New',id(7601));
    await report(referee,id(7502),0,{...completedResult(),twoPointGap:false,games:[{p1Score:11,p2Score:10}]},'New',id(7602));
    await report(referee,id(7503),0,{...completedResult(),p1HandicapStart:4,games:[{p1Score:4,p2Score:11}]},'New',id(7603));
  }));
});

describe('device enrollment and administration RPCs', () => {
  it('registers anonymous technical identities without granting any club access', () => deviceFlow(async () => {
    const first = await act(31, () => rpc('club_register_device', 'Court 1'));
    expect(await act(31, () => rpc('club_register_device', 'Renamed phone'))).toMatchObject({ device_id: first.device_id });
    expect(await act(31, () => rpc('club_my_access'))).toMatchObject({ clubs: [], requests: [] });
    expect((await act(31, () => db.query('select * from public.club_players'))).rows).toEqual([]);
  }));

  it('requires an existing Auth session bound to the JWT user', () => deviceFlow(async () => {
    await expect(act(31, () => rpc('club_register_device', 'Forged'), sessionId(owner))).rejects.toMatchObject({ code: '42501' });
    await expect(act(31, () => rpc('club_register_device', 'Missing'), id(9999))).rejects.toMatchObject({ code: '42501' });
    await expect(act(31, () => rpc('club_register_device', 'Malformed'), 'not-a-uuid')).rejects.toMatchObject({ code: '42501' });
  }));

  it('keeps requests pending until a manager verifies and approves them', () => deviceFlow(async () => {
    expect(await request()).toMatchObject({ status: 'pending', request_id: id(5001) });
    expect((await act(31, () => db.query('select * from public.club_players'))).rows).toEqual([]);
    await expect(act(31, () => rpc('club_decide_access', id(5001), true, 'A1B2C3D4'))).rejects.toMatchObject({ code: '42501' });
    expect(await act(manager, () => rpc('club_decide_access', id(5001), true, 'A1B2C3D4'))).toEqual({ status: 'approved' });
    const access = await act(31, () => rpc('club_my_access'));
    expect(access.clubs).toMatchObject([{ club_id: clubA, role: 'referee' }]);
    expect((await act(31, () => db.query('select * from public.club_players'))).rows).toHaveLength(2);
    await expect(act(31, () => rpc('club_admin_access', clubA))).rejects.toMatchObject({ code: '42501' });
  }));

  it('rejects cross-club approvals and does not expose other clubs in administrative lists', () => deviceFlow(async () => {
    await request(31, clubB);
    await expect(act(owner, () => rpc('club_decide_access', id(5001), true, 'A1B2C3D4'))).rejects.toMatchObject({ code: '42501' });
    expect((await act(owner, () => rpc('club_admin_access', clubA))).requests).toEqual([]);
    expect((await act(ownerB, () => rpc('club_admin_access', clubB))).requests).toHaveLength(1);
  }));

  it('does not expose verification hashes, Auth IDs or tokens in either list', () => deviceFlow(async () => {
    await request();
    for (const value of [await act(31, () => rpc('club_my_access')), await act(owner, () => rpc('club_admin_access', clubA))]) {
      expect(JSON.stringify(value)).not.toMatch(/verification_hash|A1B2C3D4|auth_session_id|auth_user_id|access_token|refresh_token/);
    }
    const stored = await db.query('select verification_hash from public.club_access_requests where id = $1', [id(5001)]);
    expect(stored.rows[0].verification_hash).not.toEqual('A1B2C3D4');
    for (const table of ['club_device_sessions', 'club_device_access', 'club_access_requests', 'club_access_audit']) {
      await expect(act(owner, () => db.query(`select * from public.${table}`))).rejects.toMatchObject({ code: '42501' });
      await expect(act(owner, () => db.query(`delete from public.${table}`))).rejects.toMatchObject({ code: '42501' });
    }
  }));

  it('commits verification failures, rejects after five tries, and audits decisions', () => deviceFlow(async () => {
    await request();
    for (let i = 0; i < 5; i++) expect(await act(manager, () => rpc('club_decide_access', id(5001), true, 'BADCODE!'))).toEqual({ error: 'verification_mismatch' });
    expect(await act(manager, () => rpc('club_decide_access', id(5001), true, 'A1B2C3D4'))).toEqual({ error: 'request_decided' });
    expect((await act(31, () => rpc('club_my_access'))).requests).toMatchObject([{ status: 'rejected' }]);
    const audit = await db.query('select action from public.club_access_audit order by id');
    expect(audit.rows.map(row => row.action)).toEqual(['requested', ...Array(5).fill('verification_failed')]);
  }));

  it('rejects a request without granting data access', () => deviceFlow(async () => {
    await request();
    expect(await act(manager, () => rpc('club_decide_access', id(5001), false))).toEqual({ status: 'rejected' });
    expect((await act(31, () => rpc('club_my_access'))).clubs).toEqual([]);
    expect((await db.query("select action from public.club_access_audit where action = 'rejected'")).rows).toHaveLength(1);
  }));

  it('expires pending requests before approval', () => deviceFlow(async () => {
    await request();
    await db.query("update public.club_access_requests set expires_at = now() - interval '1 second' where id = $1", [id(5001)]);
    expect((await act(31, () => rpc('club_my_access'))).requests).toMatchObject([{ status: 'expired' }]);
    expect(await act(owner, () => rpc('club_decide_access', id(5001), true, 'A1B2C3D4'))).toEqual({ error: 'request_expired' });
  }));

  it('rate limits new requests while allowing exact retries without duplicate audit entries', () => deviceFlow(async () => {
    await request();
    expect(await act(31, () => rpc('club_request_access', clubA, id(5001), 'A1B2C3D4'))).toMatchObject({ status: 'pending' });
    expect(await act(31, () => rpc('club_request_access', clubA, id(5002), 'A1B2C3D4'))).toEqual({ error: 'request_rate_limit' });
    expect(await act(31, () => rpc('club_request_access', clubB, id(5003), 'A1B2C3D4'))).toEqual({ error: 'request_rate_limit' });
    await act(32, () => rpc('club_register_device', 'Other'));
    await expect(act(32, () => rpc('club_request_access', clubA, id(5001), 'A1B2C3D4'))).rejects.toMatchObject({ code: '42501' });
    expect((await db.query('select id from public.club_access_audit')).rows).toHaveLength(1);
  }));

  it('only owners can grant manager and no client can grant owner', () => deviceFlow(async () => {
    await request();
    await expect(act(manager, () => rpc('club_decide_access', id(5001), true, 'A1B2C3D4', 'manager', 30))).rejects.toMatchObject({ code: '42501' });
    await expect(act(owner, () => rpc('club_decide_access', id(5001), true, 'A1B2C3D4', 'owner', 30))).rejects.toMatchObject({ code: '22023' });
    expect(await act(owner, () => rpc('club_decide_access', id(5001), true, 'A1B2C3D4', 'manager', 30))).toEqual({ status: 'approved' });
    expect((await act(31, () => rpc('club_my_access'))).clubs).toMatchObject([{ role: 'manager' }]);
  }));

  it('requires approval for a second session of the same identity, with a separate role cap', () => deviceFlow(async () => {
    const second = id(8001);
    await db.query('insert into auth.sessions (id, user_id) values ($1, $2)', [second, id(referee)]);
    await request(referee, clubA, id(5001), second);
    expect((await act(referee, () => rpc('club_my_access'), second)).clubs).toEqual([]);
    await act(owner, () => rpc('club_decide_access', id(5001), true, 'A1B2C3D4', 'manager', 30));
    expect((await act(referee, () => rpc('club_my_access'), second)).clubs).toMatchObject([{ role: 'manager' }]);
    expect((await act(referee, () => rpc('club_my_access'))).clubs).toMatchObject([{ role: 'referee' }]);
    await expect(act(referee, () => rpc('club_admin_access', clubA))).rejects.toMatchObject({ code: '42501' });
  }));

  it('revokes only the selected device in the selected club while its JWT remains valid', () => deviceFlow(async () => {
    await act(owner, () => rpc('club_revoke_access', clubA, deviceId(dual), null));
    expect((await act(dual, () => rpc('club_my_access'))).clubs).toMatchObject([{ club_id: clubB, role: 'viewer' }]);
    expect((await act(dual, () => db.query('select * from public.club_players'))).rows).toEqual([]);
    expect((await act(referee, () => db.query('select * from public.club_players'))).rows).toHaveLength(2);
    expect((await db.query('select id from auth.sessions where id = $1', [sessionId(dual)])).rows).toHaveLength(1);
  }));

  it('membership revocation covers all sessions; reapproval does not resurrect siblings', () => deviceFlow(async () => {
    const second = id(8001);
    await db.query('insert into auth.sessions (id, user_id) values ($1, $2)', [second, id(referee)]);
    await request(referee, clubA, id(5001), second);
    await act(manager, () => rpc('club_decide_access', id(5001), true, 'A1B2C3D4'));
    await act(manager, () => rpc('club_revoke_access', clubA, null, principal(referee)));
    expect((await act(referee, () => rpc('club_my_access'))).clubs).toEqual([]);
    expect((await act(referee, () => rpc('club_my_access'), second)).clubs).toEqual([]);
    await db.query("update public.club_access_requests set created_at = now() - interval '2 minutes' where id = $1", [id(5001)]);
    await request(referee, clubA, id(5002), second);
    await act(manager, () => rpc('club_decide_access', id(5002), true, 'A1B2C3D4'));
    expect((await act(referee, () => rpc('club_my_access'), second)).clubs).toMatchObject([{ role: 'referee' }]);
    expect((await act(referee, () => rpc('club_my_access'))).clubs).toEqual([]);
  }));

  it('device expiry and Auth sign-out block access before token expiry', () => deviceFlow(async () => {
    await db.query("update public.club_device_access set expires_at = now() - interval '1 second' where device_id = $1", [deviceId(referee)]);
    expect((await act(referee, () => db.query('select * from public.club_players'))).rows).toEqual([]);
    await db.query('delete from auth.sessions where id = $1', [sessionId(manager)]);
    await expect(act(manager, () => rpc('club_my_access'))).rejects.toMatchObject({ code: '42501' });
    expect((await act(manager, () => db.query('select * from public.club_players'))).rows).toEqual([]);
  }));

  it('does not let a revoked registered session revive itself', () => deviceFlow(async () => {
    await db.query('update public.club_device_sessions set revoked_at = now() where id = $1', [deviceId(referee)]);
    await expect(act(referee, () => rpc('club_register_device', 'Revive'))).rejects.toMatchObject({ code: '42501' });
    expect((await act(referee, () => db.query('select * from public.club_players'))).rows).toEqual([]);
  }));

  it('protects administrative peers and owner bootstrap/recovery from clients', () => deviceFlow(async () => {
    await expect(act(manager, () => rpc('club_revoke_access', clubA, deviceId(owner), null))).rejects.toMatchObject({ code: '42501' });
    await expect(act(manager, () => rpc('club_revoke_access', clubA, null, principal(manager)))).rejects.toMatchObject({ code: '42501' });
    await expect(act(owner, () => rpc('club_revoke_access', clubA, deviceId(owner), null))).rejects.toMatchObject({ code: '42501' });
    await expect(act(owner, () => db.query('select club_private.bootstrap_owner($1,$2,$3)', [clubA, 'Hijack', deviceId(owner)]))).rejects.toMatchObject({ code: '42501' });
    await expect(act(owner, () => rpc('club_revoke_access', clubB, deviceId(ownerB), null))).rejects.toMatchObject({ code: '42501' });
  }));

  it('does not allow self approval or a manager approving an administrative identity', () => deviceFlow(async () => {
    await request(owner);
    await expect(act(owner, () => rpc('club_decide_access', id(5001), true, 'A1B2C3D4'))).rejects.toMatchObject({ code: '42501' });
    await request(manager, clubA, id(5002));
    await expect(act(ownerB, () => rpc('club_decide_access', id(5002), true, 'A1B2C3D4'))).rejects.toMatchObject({ code: '42501' });
    const second = id(8001);
    await db.query("update public.club_access_requests set created_at = now() - interval '2 minutes' where id = $1", [id(5001)]);
    await db.query('insert into auth.sessions (id, user_id) values ($1, $2)', [second, id(owner)]);
    expect(await request(owner, clubA, id(5003), second)).toMatchObject({ status: 'pending' });
    await expect(act(manager, () => rpc('club_decide_access', id(5003), true, 'A1B2C3D4'))).rejects.toMatchObject({ code: '42501' });
    await request(32, clubA, id(5004));
    await act(owner, () => rpc('club_decide_access', id(5004), true, 'A1B2C3D4', 'manager', 30));
    await expect(act(32, () => rpc('club_decide_access', id(5002), true, 'A1B2C3D4'))).rejects.toMatchObject({ code: '42501' });
  }));

  it('enforces Auth session not_after while its access token still exists', () => deviceFlow(async () => {
    await db.query("update auth.sessions set not_after = now() - interval '1 second' where id = $1", [sessionId(referee)]);
    expect((await act(referee, () => db.query('select * from public.club_players'))).rows).toEqual([]);
    await expect(act(referee, () => rpc('club_register_device', 'Expired'))).rejects.toMatchObject({ code: '42501' });
    expect((await act(owner, () => rpc('club_admin_access', clubA))).devices).toEqual(expect.arrayContaining([expect.objectContaining({ device_id: deviceId(referee), session_active: false })]));
  }));

  it('reports the earlier of device and membership expiry to the user', () => deviceFlow(async () => {
    await db.query("update public.club_memberships set expires_at = '2030-01-01T00:00:00Z' where principal_id = $1", [principal(referee)]);
    await db.query("update public.club_device_access set expires_at = '2031-01-01T00:00:00Z' where device_id = $1", [deviceId(referee)]);
    const grants = (await act(referee, () => rpc('club_my_access'))).clubs as { expires_at: string }[];
    expect(Date.parse(grants[0].expires_at)).toBe(Date.parse('2030-01-01T00:00:00Z'));
  }));

  it('enforces request and registration limits across sessions of one identity', () => deviceFlow(async () => {
    await request();
    const registered = await act(31, () => rpc('club_my_access'));
    await db.query("update public.club_access_requests set status = 'rejected', created_at = now() - interval '2 minutes' where id = $1", [id(5001)]);
    for (let i = 2; i <= 5; i++) {
      await db.query(`insert into public.club_access_requests(id, club_id, device_id, verification_hash, status, created_at)
        values ($1, $2, $3, sha256(convert_to('A1B2C3D4', 'UTF8')), 'rejected', now() - interval '2 minutes')`, [id(5000 + i), clubA, registered.device_id]);
    }
    expect(await act(31, () => rpc('club_request_access', clubB, id(5006), 'A1B2C3D4'))).toEqual({ error: 'request_rate_limit' });
    for (let i = 1; i <= 10; i++) {
      const session = id(8100 + i);
      await db.query('insert into auth.sessions (id, user_id) values ($1, $2)', [session, id(31)]);
      const result = await act(31, () => rpc('club_register_device', 'Another browser'), session);
      expect(Boolean(result.error)).toBe(i === 10);
    }
  }));

  it('validates names, role and expiry bounds before granting anything', () => deviceFlow(async () => {
    for (const name of ['', ' ', 'x'.repeat(81)]) await expect(act(31, () => rpc('club_register_device', name))).rejects.toMatchObject({ code: '22023' });
    await request();
    for (const days of [0, 366, null]) await expect(act(owner, () => rpc('club_decide_access', id(5001), true, 'A1B2C3D4', 'referee', days))).rejects.toMatchObject({ code: '22023' });
    expect((await act(31, () => rpc('club_my_access'))).clubs).toEqual([]);
  }));

  it('renewing an expired membership keeps old sibling device grants revoked', () => deviceFlow(async () => {
    const second = id(8001);
    await db.query('insert into auth.sessions (id, user_id) values ($1, $2)', [second, id(referee)]);
    await request(referee, clubA, id(5001), second);
    await db.query("update public.club_memberships set expires_at = now() - interval '1 second' where principal_id = $1", [principal(referee)]);
    await act(manager, () => rpc('club_decide_access', id(5001), true, 'A1B2C3D4'));
    expect((await act(referee, () => rpc('club_my_access'))).clubs).toEqual([]);
    expect((await act(referee, () => rpc('club_my_access'), second)).clubs).toMatchObject([{ role: 'referee' }]);
  }));

  it('operator bootstrap assigns only a verified live registered device and records the operator', () => deviceFlow(async () => {
    const device = await act(31, () => rpc('club_register_device', 'Verified organizer'));
    await db.query('select club_private.bootstrap_owner($1,$2,$3)', [id(9001), 'New club', device.device_id]);
    expect((await act(31, () => rpc('club_my_access'))).clubs).toMatchObject([{ club_id: id(9001), role: 'owner' }]);
    expect((await db.query("select operator_name, actor_principal_id from public.club_access_audit where action = 'owner_bootstrapped'")).rows).toMatchObject([{ operator_name: expect.any(String), actor_principal_id: null }]);
    await expect(act(31, () => rpc('club_request_access', clubA, id(5001), 'bad'))).rejects.toMatchObject({ code: '22023' });
  }));
});

it.runIf(Boolean(process.env.LETTY_TEST_DATABASE_URL))('serializes a manager decision behind concurrent device revocation on PostgreSQL', async () => {
  const first = new pg.Client({ connectionString: process.env.LETTY_TEST_DATABASE_URL });
  const second = new pg.Client({ connectionString: process.env.LETTY_TEST_DATABASE_URL });
  const baseline = (await db.query('select coalesce(max(id), 0) as id from public.club_access_audit')).rows[0].id;
  try {
    await first.connect(); await second.connect();
    await db.exec('begin');
    await act(outsider, () => rpc('club_request_access', clubA, id(5901), 'A1B2C3D4'));
    await db.exec('commit');
    for (const [client, user] of [[first, owner], [second, manager]] as const) {
      await client.query('begin');
      await client.query("select set_config('request.jwt.claim.sub', $1, true), set_config('request.jwt.claims', $2, true)",
        [id(user), JSON.stringify({ sub: id(user), session_id: sessionId(user) })]);
      await client.query('set local role authenticated');
      await client.query("set local statement_timeout = '8s'");
    }
    await first.query('select public.club_revoke_access($1, $2, null)', [clubA, deviceId(manager)]);
    const pid = (await second.query('select pg_backend_pid() as pid')).rows[0].pid;
    const attempt = second.query('select public.club_decide_access($1, true, $2)', [id(5901), 'A1B2C3D4'])
      .then(() => ({ code: 'unexpected_success' }), error => ({ code: error.code }));
    let blocked = false;
    for (let i = 0; i < 100; i++) {
      const status = await db.query("select wait_event_type from pg_stat_activity where pid = $1", [pid]);
      if (status.rows[0]?.wait_event_type === 'Lock') { blocked = true; break; }
      await new Promise(resolve => setTimeout(resolve, 20));
    }
    expect(blocked).toBe(true);
    await first.query('commit');
    expect(await attempt).toEqual({ code: '42501' });
  } finally {
    await Promise.allSettled([first.query('rollback'), second.query('rollback')]);
    await Promise.allSettled([first.end(), second.end()]);
    await db.exec('rollback');
    await db.query('update public.club_device_access set revoked_at = null where club_id = $1 and device_id = $2', [clubA, deviceId(manager)]);
    await db.query('delete from public.club_access_audit where id > $1', [baseline]);
    await db.query('delete from public.club_access_requests where id = $1', [id(5901)]);
  }
}, 15_000);

it.runIf(Boolean(process.env.LETTY_TEST_DATABASE_URL))('a concurrent stale checkpoint cannot cross a committed referee handoff',async()=>{
  const first=new pg.Client({connectionString:process.env.LETTY_TEST_DATABASE_URL}),second=new pg.Client({connectionString:process.env.LETTY_TEST_DATABASE_URL});
  const state={...clubLiveFixture(clubA,id(8591),players[0],players[1]),isTimerRunning:false};
  try {
    await first.connect();await second.connect();
    await db.exec('begin');
    await act(referee,()=>rpc('club_sync_apply',clubA,id(8591),deviceId(referee),0,null,id(8791),[{id:id(8691),kind:'checkpoint'}],state,false));
    await act(referee,()=>rpc('club_sync_offer',clubA,id(8591),deviceId(dual),1,1,id(8891),false,'Next referee'));
    await db.exec('commit');
    for(const [client,user] of [[first,dual],[second,referee]] as const){
      await client.query('begin');
      await client.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claims',$2,true)",[id(user),JSON.stringify({sub:id(user),session_id:sessionId(user)})]);
      await client.query('set local role authenticated');await client.query("set local statement_timeout='8s'");
    }
    await first.query('select public.club_sync_accept($1,$2,1,1,$3,false)',[clubA,id(8891),id(8892)]);
    const pid=(await second.query('select pg_backend_pid() as pid')).rows[0].pid;
    const attempt=second.query('select public.club_sync_apply($1,$2,$3,1,1,$4,$5,$6,false)',
      [clubA,id(8591),deviceId(referee),id(8792),JSON.stringify([{id:id(8692),kind:'score'}]),applyPoint(state,state.match.player1.id)])
      .then(()=>({code:'unexpected_success'}),error=>({code:error.code}));
    let blocked=false;
    for(let i=0;i<100;i++){
      if((await db.query('select wait_event_type from pg_stat_activity where pid=$1',[pid])).rows[0]?.wait_event_type==='Lock'){blocked=true;break;}
      await new Promise(resolve=>setTimeout(resolve,20));
    }
    expect(blocked).toBe(true);await first.query('commit');expect(await attempt).toEqual({code:'40001'});
    expect((await db.query('select assigned_device_id,epoch,revision,state from public.club_live_matches where id=$1',[id(8591)])).rows)
      .toMatchObject([{assigned_device_id:deviceId(dual),epoch:'2',revision:'2',state:{p1CurrentScore:0}}]);
  } finally {
    await Promise.allSettled([first.query('rollback'),second.query('rollback')]);await Promise.allSettled([first.end(),second.end()]);await db.exec('rollback');
    await db.query('delete from public.club_data_operations where operation_id in ($1,$2,$3,$4)',[id(8791),id(8792),id(8891),id(8892)]);
    await db.query('delete from public.club_match_transfers where match_id=$1',[id(8591)]);
    await db.query('delete from public.club_sync_events where match_id=$1',[id(8591)]);
    await db.query('delete from public.club_live_matches where id=$1',[id(8591)]);
  }
},15_000);

it.runIf(Boolean(process.env.LETTY_TEST_DATABASE_URL))('concurrent result submissions cannot overwrite a committed match revision',async()=>{
  const first=new pg.Client({connectionString:process.env.LETTY_TEST_DATABASE_URL}),second=new pg.Client({connectionString:process.env.LETTY_TEST_DATABASE_URL});
  try {
    await first.connect();await second.connect();
    for(const [client,user] of [[first,referee],[second,dual]] as const){
      await client.query('begin');
      await client.query("select set_config('request.jwt.claim.sub',$1,true),set_config('request.jwt.claims',$2,true)",[id(user),JSON.stringify({sub:id(user),session_id:sessionId(user)})]);
      await client.query('set local role authenticated');await client.query("set local statement_timeout='8s'");
    }
    const sql='select public.club_report_result($1,$2,$3,$4,null,$5,0,$6,$7)';
    const args=[clubA,id(7591),players[0],players[1],completedResult(),'Reported completed match'];
    await first.query(sql,[...args,id(7691)]);
    const pid=(await second.query('select pg_backend_pid() as pid')).rows[0].pid;
    const attempt=second.query(sql,[...args,id(7692)]).then(()=>({code:'unexpected_success'}),error=>({code:error.code}));
    let blocked=false;
    for(let i=0;i<100;i++){
      if((await db.query('select wait_event_type from pg_stat_activity where pid=$1',[pid])).rows[0]?.wait_event_type==='Lock'){blocked=true;break;}
      await new Promise(resolve=>setTimeout(resolve,20));
    }
    expect(blocked).toBe(true);await first.query('commit');expect(await attempt).toEqual({code:'40001'});
    expect((await db.query('select revision from public.club_matches where id=$1',[id(7591)])).rows).toHaveLength(1);
    expect((await db.query('select * from public.club_result_revisions where match_id=$1',[id(7591)])).rows).toHaveLength(1);
  } finally {
    await Promise.allSettled([first.query('rollback'),second.query('rollback')]);await Promise.allSettled([first.end(),second.end()]);
    await db.query('delete from public.club_data_operations where operation_id in ($1,$2)',[id(7691),id(7692)]);
    await db.query('delete from public.club_result_revisions where match_id=$1',[id(7591)]);
    await db.query('delete from public.club_matches where id=$1',[id(7591)]);
  }
},15_000);

// @vitest-environment node
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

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

async function asUser<T>(user: number | null, action: () => Promise<T>, role = 'authenticated'): Promise<T> {
  await db.exec('begin');
  try {
    await db.query("select set_config('request.jwt.claim.sub', $1, true)", [user === null ? '' : id(user)]);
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
    create function auth.uid() returns uuid language sql stable as $$
      select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid
    $$;
    grant usage on schema auth to authenticated;
    grant execute on function auth.uid() to authenticated;
    -- Exercise explicit revocation, even with permissive provider-style defaults.
    alter default privileges in schema public grant all on tables to anon, authenticated;
  `);
  await db.exec(await readFile(new URL('../../supabase/migrations/202611290001_club_foundation.sql', import.meta.url), 'utf8'));
  await db.query('insert into public.clubs (id, name) values ($1, $2), ($3, $4)', [clubA, 'Club A', clubB, 'Club B']);
  for (const user of [owner, manager, referee, viewer, outsider, dual, revoked, expired, ownerB]) {
    await db.query('insert into auth.users (id) values ($1)', [id(user)]);
    await db.query('insert into public.club_principals (id, auth_user_id) values ($1, $2)', [principal(user), id(user)]);
  }
  for (const [user, club, role] of [
    [owner, clubA, 'owner'], [manager, clubA, 'manager'], [referee, clubA, 'referee'],
    [viewer, clubA, 'viewer'], [dual, clubA, 'referee'], [dual, clubB, 'viewer'],
    [revoked, clubA, 'referee'], [expired, clubA, 'referee'], [ownerB, clubB, 'owner'],
  ] as const) {
    await db.query('insert into public.club_memberships (club_id, principal_id, role) values ($1, $2, $3)', [club, principal(user), role]);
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
      const inserted = await db.query(`insert into public.club_players (club_id, name, nickname)
        values ($1, 'Alex van Loggerenberg', 'Alex') returning id`, [clubA]);
      const changed = await db.query(`update public.club_players set active = false, name = 'Alex' where id = $1 returning active`, [inserted.rows[0].id]);
      expect(changed.rows).toEqual([{ active: false }]);
    });
  });

  it('cannot read or mutate another club even as an owner', async () => {
    await expect(asUser(owner, () => db.query('insert into public.club_players (club_id, name) values ($1, $2)', [clubB, 'Intruder']))).rejects.toMatchObject({ code: '42501' });
    await asUser(owner, async () => {
      expect((await db.query("update public.club_players set name = 'Intruder' where club_id = $1 returning id", [clubB])).rows).toEqual([]);
    });
  });

  it.each([referee, viewer, outsider, revoked, expired])('non-manager %s cannot edit the roster', async user => {
    await expect(asUser(user, () => db.query('insert into public.club_players (club_id, name) values ($1, $2)', [clubA, 'Intruder']))).rejects.toMatchObject({ code: '42501' });
    expect(await asUser(user, async () => (await db.query("update public.club_players set name = 'Intruder' returning id")).rows)).toEqual([]);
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
    await expect(asUser(owner, () => db.query('insert into public.club_players (club_id, name) values ($1, $2)', [clubA, 'x'.repeat(41)]))).rejects.toMatchObject({ code: '23514' });
    await expect(asUser(owner, () => db.query('insert into public.club_players (club_id, name, nickname) values ($1, $2, $3)', [clubA, 'Alex', 'x'.repeat(19)]))).rejects.toMatchObject({ code: '23514' });
    await expect(asUser(owner, () => db.query('insert into public.club_players (club_id, name) values ($1, $2)', [clubA, ' '.repeat(40) + 'A']))).rejects.toMatchObject({ code: '23514' });
    await expect(asUser(owner, () => db.query('insert into public.club_players (club_id, name) values ($1, $2)', [clubA, '   ']))).rejects.toMatchObject({ code: '23514' });
  });
});

-- Apply as the database owner. auth.users and auth.uid() are supplied by Supabase.
-- Device approval, publication and revision RPCs are deliberately separate stages.
begin;

create schema club_private;
revoke all on schema club_private from public;
grant usage on schema club_private to authenticated;

create table public.club_principals (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.clubs (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(name) <= 160 and length(btrim(name)) > 0),
  created_at timestamptz not null default now()
);

create table public.club_memberships (
  club_id uuid not null references public.clubs(id),
  principal_id uuid not null references public.club_principals(id),
  role text not null check (role in ('owner', 'manager', 'referee', 'viewer')),
  status text not null default 'active' check (status in ('active', 'revoked')),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  primary key (club_id, principal_id)
);
create index club_memberships_principal_idx on public.club_memberships(principal_id, club_id);

create table public.club_players (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id),
  name text not null check (length(name) <= 40 and length(btrim(name)) > 0),
  nickname text check (nickname is null or (length(nickname) <= 18 and length(btrim(nickname)) > 0)),
  handedness text not null default 'Right' check (handedness in ('Right', 'Left')),
  avatar_color text not null default '#22c55e' check (avatar_color ~ '^#[0-9a-fA-F]{6}$'),
  notes text not null default '' check (length(notes) <= 10000),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (club_id, id)
);
create index club_players_name_idx on public.club_players(club_id, lower(name));

create table public.club_competitions (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id),
  name text not null check (length(name) <= 160 and length(btrim(name)) > 0),
  format text not null check (format in ('INTERCLUB_4VS4', 'LEAGUE', 'GROUPS_PLAYOFF', 'SINGLE_ELIMINATION', 'DOUBLE_ELIMINATION')),
  status text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  unique (club_id, id)
);
create index club_competitions_status_idx on public.club_competitions(club_id, status);

create table public.club_matches (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id),
  player1_id uuid not null,
  player2_id uuid not null,
  competition_id uuid,
  referee_principal_id uuid not null,
  play_status text not null default 'NOT_STARTED' check (play_status in ('NOT_STARTED', 'IN_PROGRESS', 'COMPLETED', 'PAUSED')),
  publication_status text not null default 'draft' check (publication_status in ('draft', 'reported', 'published', 'withdrawn')),
  revision bigint not null default 0 check (revision >= 0),
  state jsonb not null default '{}'::jsonb check (jsonb_typeof(state) = 'object'),
  created_at timestamptz not null default now(),
  check (player1_id <> player2_id),
  foreign key (club_id, player1_id) references public.club_players(club_id, id),
  foreign key (club_id, player2_id) references public.club_players(club_id, id),
  foreign key (club_id, competition_id) references public.club_competitions(club_id, id),
  foreign key (club_id, referee_principal_id) references public.club_memberships(club_id, principal_id)
);
create index club_matches_history_idx on public.club_matches(club_id, created_at desc);
create index club_matches_referee_idx on public.club_matches(club_id, referee_principal_id);

create function club_private.current_principal_id() returns uuid
language sql stable security definer set search_path = ''
as $$
  select id from public.club_principals where auth_user_id = (select auth.uid())
$$;

create function club_private.has_club_role(target_club uuid, allowed_roles text[]) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.club_memberships m
    join public.club_principals p on p.id = m.principal_id
    where m.club_id = target_club and p.auth_user_id = (select auth.uid())
      and m.role = any(allowed_roles) and m.status = 'active'
      and (m.expires_at is null or m.expires_at > now())
  )
$$;

create function club_private.check_referee_assignment() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (
    select 1 from public.club_memberships m
    join public.club_principals p on p.id = m.principal_id
    where m.club_id = new.club_id and m.principal_id = new.referee_principal_id
      and p.auth_user_id is not null
      and m.role in ('owner', 'manager', 'referee') and m.status = 'active'
      and (m.expires_at is null or m.expires_at > now())
  ) then
    raise exception 'Assigned referee must have active staff access to this club' using errcode = '23514';
  end if;
  return new;
end
$$;
create trigger club_matches_referee_assignment
before insert or update of club_id, referee_principal_id on public.club_matches
for each row execute function club_private.check_referee_assignment();

revoke all on function club_private.current_principal_id() from public, anon, authenticated;
revoke all on function club_private.has_club_role(uuid, text[]) from public, anon, authenticated;
revoke all on function club_private.check_referee_assignment() from public, anon, authenticated;
grant execute on function club_private.current_principal_id() to authenticated;
grant execute on function club_private.has_club_role(uuid, text[]) to authenticated;

alter table public.club_principals enable row level security;
alter table public.clubs enable row level security;
alter table public.club_memberships enable row level security;
alter table public.club_players enable row level security;
alter table public.club_competitions enable row level security;
alter table public.club_matches enable row level security;

-- Override permissive default table grants (including Supabase default privileges).
revoke all on public.club_principals, public.clubs, public.club_memberships,
  public.club_players, public.club_competitions, public.club_matches from public, anon, authenticated;
grant usage on schema public to authenticated;
grant select on public.club_principals, public.clubs, public.club_memberships,
  public.club_players, public.club_competitions, public.club_matches to authenticated;
grant insert (id, club_id, name, nickname, handedness, avatar_color, notes, active)
  on public.club_players to authenticated;
-- Identity and club cannot be reassigned through a profile edit.
grant update (name, nickname, handedness, avatar_color, notes, active)
  on public.club_players to authenticated;

create policy principal_self on public.club_principals for select to authenticated
  using (auth_user_id = (select auth.uid()));
create policy clubs_staff on public.clubs for select to authenticated
  using (club_private.has_club_role(id, array['owner', 'manager', 'referee']));
create policy memberships_visible on public.club_memberships for select to authenticated
  using (principal_id = (select club_private.current_principal_id())
    or club_private.has_club_role(club_id, array['owner', 'manager']));
create policy players_staff on public.club_players for select to authenticated
  using (club_private.has_club_role(club_id, array['owner', 'manager', 'referee']));
create policy players_manage_insert on public.club_players for insert to authenticated
  with check (club_private.has_club_role(club_id, array['owner', 'manager']));
create policy players_manage_update on public.club_players for update to authenticated
  using (club_private.has_club_role(club_id, array['owner', 'manager']))
  with check (club_private.has_club_role(club_id, array['owner', 'manager']));
create policy competitions_staff on public.club_competitions for select to authenticated
  using (club_private.has_club_role(club_id, array['owner', 'manager', 'referee']));
create policy matches_staff on public.club_matches for select to authenticated
  using (club_private.has_club_role(club_id, array['owner', 'manager', 'referee']));

-- No client grants for membership administration or match/competition writes.
-- Checked server operations and a safe viewer projection follow in #22–24.
commit;

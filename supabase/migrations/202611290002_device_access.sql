begin;

create table public.club_device_sessions (
  id uuid primary key default gen_random_uuid(),
  auth_session_id uuid not null unique,
  principal_id uuid not null references public.club_principals(id),
  name text not null check (length(name) <= 80 and length(btrim(name)) > 0),
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  revoked_at timestamptz,
  unique (id, principal_id)
);
create index club_devices_principal_idx on public.club_device_sessions(principal_id, created_at);

create table public.club_device_access (
  club_id uuid not null,
  device_id uuid not null,
  principal_id uuid not null,
  role text not null check (role in ('owner', 'manager', 'referee', 'viewer')),
  approved_by uuid references public.club_principals(id),
  approved_at timestamptz not null default now(),
  expires_at timestamptz,
  revoked_at timestamptz,
  primary key (club_id, device_id),
  foreign key (club_id, principal_id) references public.club_memberships(club_id, principal_id),
  foreign key (device_id, principal_id) references public.club_device_sessions(id, principal_id)
);

create table public.club_access_requests (
  id uuid primary key,
  club_id uuid not null references public.clubs(id),
  device_id uuid not null references public.club_device_sessions(id),
  verification_hash bytea not null check (octet_length(verification_hash) = 32),
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'expired')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 minutes',
  failed_checks integer not null default 0 check (failed_checks between 0 and 5),
  decided_by uuid references public.club_principals(id),
  decided_at timestamptz
);
create unique index club_requests_one_pending_idx on public.club_access_requests(club_id, device_id) where status = 'pending';
create index club_requests_device_idx on public.club_access_requests(device_id, created_at);
create index club_requests_club_idx on public.club_access_requests(club_id, created_at);

create table public.club_access_audit (
  id bigint generated always as identity primary key,
  club_id uuid not null references public.clubs(id),
  actor_principal_id uuid references public.club_principals(id),
  actor_device_id uuid references public.club_device_sessions(id),
  operator_name text,
  target_principal_id uuid not null references public.club_principals(id),
  target_device_id uuid references public.club_device_sessions(id),
  action text not null check (action in ('requested', 'approved', 'rejected', 'verification_failed', 'device_revoked', 'membership_revoked', 'owner_bootstrapped')),
  created_at timestamptz not null default now(),
  check ((action = 'owner_bootstrapped' and operator_name is not null and actor_principal_id is null and actor_device_id is null)
    or (action <> 'owner_bootstrapped' and operator_name is null and actor_principal_id is not null and actor_device_id is not null))
);
create index club_access_audit_club_idx on public.club_access_audit(club_id, created_at desc);

alter table public.club_device_sessions enable row level security;
alter table public.club_device_access enable row level security;
alter table public.club_access_requests enable row level security;
alter table public.club_access_audit enable row level security;
revoke all on public.club_device_sessions, public.club_device_access, public.club_access_requests,
  public.club_access_audit from public, anon, authenticated;
revoke all on sequence public.club_access_audit_id_seq from public, anon, authenticated;

create function club_private.current_auth_session_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select s.id from auth.sessions s
  where s.user_id = (select auth.uid())
    and (s.not_after is null or s.not_after > now())
    and s.id = case when (auth.jwt()->>'session_id') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      then (auth.jwt()->>'session_id')::uuid else null end
$$;

create function club_private.current_device_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select d.id from public.club_device_sessions d
  join public.club_principals p on p.id = d.principal_id
  where d.auth_session_id = (select club_private.current_auth_session_id())
    and p.auth_user_id = (select auth.uid()) and d.revoked_at is null
$$;

-- A session has its own role cap. Raising one device never promotes its siblings.
create function club_private.role_level(value text) returns integer
language sql immutable set search_path = '' as $$
  select case value when 'owner' then 4 when 'manager' then 3 when 'referee' then 2 when 'viewer' then 1 else 0 end
$$;
create function club_private.effective_role(member_role text, device_role text) returns text
language sql immutable set search_path = '' as $$
  select case when club_private.role_level(member_role) < club_private.role_level(device_role) then member_role else device_role end
$$;

create or replace function club_private.has_club_role(target_club uuid, allowed_roles text[]) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.club_memberships m
    join public.club_device_access a on a.club_id = m.club_id and a.principal_id = m.principal_id
    where m.club_id = target_club and a.device_id = (select club_private.current_device_id())
      and club_private.effective_role(m.role, a.role) = any(allowed_roles)
      and m.status = 'active' and (m.expires_at is null or m.expires_at > now())
      and a.revoked_at is null and (a.expires_at is null or a.expires_at > now())
  )
$$;

create function club_private.require_admin(target_club uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('club-admin:' || target_club::text, 0));
  if not club_private.has_club_role(target_club, array['owner', 'manager']) then
    raise exception 'Club administration access required' using errcode = '42501';
  end if;
  -- Serialize authorization with revocation of these rows for this operation.
  perform 1 from public.club_memberships m
    join public.club_device_access a on a.club_id = m.club_id and a.principal_id = m.principal_id
    join public.club_device_sessions d on d.id = a.device_id
    where m.club_id = target_club and d.id = club_private.current_device_id()
    for share of m, a, d;
  if not club_private.has_club_role(target_club, array['owner', 'manager']) then
    raise exception 'Club administration access required' using errcode = '42501';
  end if;
end
$$;

-- Operator-only setup/recovery: never exposed through authenticated API grants.
create function club_private.bootstrap_owner(target_club uuid, club_name text, target_device uuid) returns void
language plpgsql set search_path = '' as $$
declare actor uuid;
begin
  perform pg_advisory_xact_lock(hashtextextended('club-admin:' || target_club::text, 0));
  select d.principal_id into actor from public.club_device_sessions d
    join public.club_principals p on p.id = d.principal_id
    join auth.sessions s on s.id = d.auth_session_id and s.user_id = p.auth_user_id
    where d.id = target_device and d.revoked_at is null and (s.not_after is null or s.not_after > now());
  if actor is null then raise exception 'Verify a registered live device first' using errcode = '22023'; end if;
  insert into public.clubs(id, name) values (target_club, club_name) on conflict (id) do nothing;
  insert into public.club_memberships(club_id, principal_id, role) values (target_club, actor, 'owner')
    on conflict (club_id, principal_id) do update set role = 'owner', status = 'active', expires_at = null;
  insert into public.club_device_access(club_id, device_id, principal_id, role)
    values (target_club, target_device, actor, 'owner')
    on conflict (club_id, device_id) do update set role = 'owner', expires_at = null, revoked_at = null, approved_at = now();
  insert into public.club_access_audit(club_id, operator_name, target_principal_id, target_device_id, action)
    values (target_club, session_user, actor, target_device, 'owner_bootstrapped');
end
$$;

create function public.club_register_device(device_name text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  session_id uuid := club_private.current_auth_session_id();
  actor uuid;
  device public.club_device_sessions;
begin
  if session_id is null then raise exception 'A live Auth session is required' using errcode = '42501'; end if;
  if length(device_name) > 80 or length(btrim(device_name)) = 0 or device_name is null then
    raise exception 'Device name must contain 1–80 characters' using errcode = '22023';
  end if;
  insert into public.club_principals(auth_user_id) values (auth.uid()) on conflict (auth_user_id) do nothing;
  actor := club_private.current_principal_id();
  -- Serialize registrations and rate limits for all sessions of this identity.
  perform 1 from public.club_principals where id = actor for update;
  select * into device from public.club_device_sessions where auth_session_id = session_id for update;
  if found then
    if device.revoked_at is not null or device.principal_id <> actor then
      raise exception 'Device session has been revoked' using errcode = '42501';
    end if;
    update public.club_device_sessions set name = btrim(device_name), last_seen_at = now() where id = device.id;
  else
    if (select count(*) from public.club_device_sessions where principal_id = actor and created_at > now() - interval '1 day') >= 10 then
      return jsonb_build_object('error', 'device_rate_limit');
    end if;
    insert into public.club_device_sessions(auth_session_id, principal_id, name)
      values (session_id, actor, btrim(device_name)) returning * into device;
  end if;
  return jsonb_build_object('device_id', device.id, 'name', btrim(device_name));
end
$$;

create function public.club_request_access(target_club uuid, request_id uuid, verification_code text) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  device uuid := club_private.current_device_id();
  actor uuid := club_private.current_principal_id();
  previous public.club_access_requests;
begin
  if device is null then raise exception 'Register a live device session first' using errcode = '42501'; end if;
  if verification_code is null or verification_code !~ '^[A-F0-9]{8}$' or request_id is null then
    raise exception 'Invalid request or verification code' using errcode = '22023';
  end if;
  perform 1 from public.club_principals where id = actor for update;
  select * into previous from public.club_access_requests where id = request_id;
  if found then
    if previous.device_id <> device or previous.club_id <> target_club
      or previous.verification_hash <> sha256(convert_to(verification_code, 'UTF8')) then
      raise exception 'Request identity conflict' using errcode = '42501';
    end if;
    return jsonb_build_object('request_id', previous.id, 'status', previous.status, 'expires_at', previous.expires_at);
  end if;
  -- The shared club lock also bounds bursts from many identities.
  perform 1 from public.clubs where id = target_club for update;
  if not found then return jsonb_build_object('error', 'club_unavailable'); end if;
  if exists (select 1 from public.club_access_requests r join public.club_device_sessions d on d.id = r.device_id
      where d.principal_id = actor and r.created_at > now() - interval '1 minute')
    or (select count(*) from public.club_access_requests r join public.club_device_sessions d on d.id = r.device_id
      where d.principal_id = actor and r.created_at > now() - interval '1 hour') >= 5
    or (select count(*) from public.club_access_requests where club_id = target_club and created_at > now() - interval '1 hour') >= 100 then
    return jsonb_build_object('error', 'request_rate_limit');
  end if;
  update public.club_access_requests set status = 'expired'
    where club_id = target_club and device_id = device and status = 'pending' and expires_at <= now();
  if exists (select 1 from public.club_access_requests where club_id = target_club and device_id = device and status = 'pending') then
    return jsonb_build_object('error', 'request_pending');
  end if;
  insert into public.club_access_requests(id, club_id, device_id, verification_hash)
    values (request_id, target_club, device, sha256(convert_to(verification_code, 'UTF8'))) returning * into previous;
  insert into public.club_access_audit(club_id, actor_principal_id, actor_device_id, target_principal_id, target_device_id, action)
    values (target_club, actor, device, actor, device, 'requested');
  return jsonb_build_object('request_id', previous.id, 'status', previous.status, 'expires_at', previous.expires_at);
end
$$;

create function public.club_my_access() returns jsonb
language plpgsql security definer set search_path = '' as $$
declare device uuid := club_private.current_device_id();
begin
  if device is null then raise exception 'A live registered device is required' using errcode = '42501'; end if;
  update public.club_device_sessions set last_seen_at = now() where id = device;
  return jsonb_build_object(
    'device_id', device,
    'requests', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'club_id', r.club_id, 'club_name', c.name,
      'status', case when r.status = 'pending' and r.expires_at <= now() then 'expired' else r.status end,
      'expires_at', r.expires_at) order by r.created_at desc)
      from public.club_access_requests r join public.clubs c on c.id = r.club_id where r.device_id = device), '[]'::jsonb),
    'clubs', coalesce((select jsonb_agg(jsonb_build_object('club_id', c.id, 'club_name', c.name,
      'role', club_private.effective_role(m.role, a.role), 'expires_at', least(a.expires_at, m.expires_at)))
      from public.club_device_access a join public.club_memberships m on m.club_id = a.club_id and m.principal_id = a.principal_id
      join public.clubs c on c.id = a.club_id where a.device_id = device
        and club_private.has_club_role(c.id, array['owner', 'manager', 'referee', 'viewer'])), '[]'::jsonb)
  );
end
$$;

create function public.club_admin_access(target_club uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform club_private.require_admin(target_club);
  return jsonb_build_object(
    'requests', coalesce((select jsonb_agg(jsonb_build_object('id', r.id, 'device_name', d.name,
      'status', case when r.status = 'pending' and r.expires_at <= now() then 'expired' else r.status end,
      'created_at', r.created_at, 'expires_at', r.expires_at) order by r.created_at desc)
      from public.club_access_requests r join public.club_device_sessions d on d.id = r.device_id where r.club_id = target_club), '[]'::jsonb),
    'devices', coalesce((select jsonb_agg(jsonb_build_object('device_id', d.id, 'principal_id', d.principal_id,
      'name', d.name, 'role', club_private.effective_role(m.role, a.role), 'membership_status', m.status, 'membership_role', m.role,
      'revoked_at', coalesce(d.revoked_at, a.revoked_at), 'expires_at', a.expires_at,
      'membership_expires_at', m.expires_at, 'last_seen_at', d.last_seen_at, 'approved_at', a.approved_at,
      'approved_by', a.approved_by, 'session_active', exists (select 1 from auth.sessions s
        join public.club_principals p on p.auth_user_id = s.user_id
        where s.id = d.auth_session_id and p.id = d.principal_id and (s.not_after is null or s.not_after > now()))) order by a.approved_at desc)
      from public.club_device_access a join public.club_device_sessions d on d.id = a.device_id
      join public.club_memberships m on m.club_id = a.club_id and m.principal_id = a.principal_id
      where a.club_id = target_club), '[]'::jsonb)
  );
end
$$;

create function public.club_decide_access(request_id uuid, approve boolean, verification_code text default null,
  granted_role text default 'referee', access_days integer default 30) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  request public.club_access_requests;
  actor uuid := club_private.current_principal_id();
  device uuid := club_private.current_device_id();
  target_actor uuid;
  membership public.club_memberships;
begin
  -- Read club first; do not lock an unrelated club's request before authorization.
  select * into request from public.club_access_requests where id = request_id;
  if not found then raise exception 'Club administration access required' using errcode = '42501'; end if;
  perform club_private.require_admin(request.club_id);
  select * into request from public.club_access_requests where id = request_id for update;
  if request.status <> 'pending' then return jsonb_build_object('error', 'request_decided'); end if;
  if request.expires_at <= now() then
    update public.club_access_requests set status = 'expired' where id = request_id;
    return jsonb_build_object('error', 'request_expired');
  end if;
  select principal_id into target_actor from public.club_device_sessions d where d.id = request.device_id;
  if target_actor is null then return jsonb_build_object('error', 'device_unavailable'); end if;
  if approve and target_actor = actor then raise exception 'Self approval is not permitted' using errcode = '42501'; end if;
  if approve is null then raise exception 'Decision required' using errcode = '22023'; end if;
  if approve then
    if not exists (select 1 from public.club_device_sessions d join public.club_principals p on p.id = d.principal_id
      join auth.sessions s on s.id = d.auth_session_id and s.user_id = p.auth_user_id
      where d.id = request.device_id and d.revoked_at is null and (s.not_after is null or s.not_after > now())) then
      return jsonb_build_object('error', 'device_unavailable');
    end if;
    if granted_role not in ('manager', 'referee', 'viewer') or granted_role is null
      or access_days is null or access_days not between 1 and 365 then
      raise exception 'Invalid role or access duration' using errcode = '22023';
    end if;
    if granted_role = 'manager' and not club_private.has_club_role(request.club_id, array['owner']) then
      raise exception 'Only an owner can appoint a manager' using errcode = '42501';
    end if;
    select * into membership from public.club_memberships
      where club_id = request.club_id and principal_id = target_actor for update;
    if membership.role = 'owner' then
      raise exception 'Owner sessions require the operator recovery procedure' using errcode = '42501';
    end if;
    if membership.role = 'manager' and not club_private.has_club_role(request.club_id, array['owner']) then
      raise exception 'Only an owner can approve a manager identity' using errcode = '42501';
    end if;
    if verification_code is null or request.verification_hash <> sha256(convert_to(verification_code, 'UTF8')) then
      update public.club_access_requests set failed_checks = failed_checks + 1,
        status = case when failed_checks = 4 then 'rejected' else status end,
        decided_by = case when failed_checks = 4 then actor else null end,
        decided_at = case when failed_checks = 4 then now() else null end where id = request_id;
      insert into public.club_access_audit(club_id, actor_principal_id, actor_device_id, target_principal_id, target_device_id, action)
        values (request.club_id, actor, device, target_actor, request.device_id, 'verification_failed');
      return jsonb_build_object('error', 'verification_mismatch');
    end if;
    if membership.status = 'revoked' or membership.expires_at <= now() then
      update public.club_device_access set revoked_at = coalesce(revoked_at, now())
        where club_id = request.club_id and principal_id = target_actor;
    end if;
    insert into public.club_memberships as m(club_id, principal_id, role)
      values (request.club_id, target_actor, granted_role)
      on conflict (club_id, principal_id) do update set
        role = case when club_private.role_level(m.role) > club_private.role_level(excluded.role) then m.role else excluded.role end,
        status = 'active', expires_at = null;
    insert into public.club_device_access(club_id, device_id, principal_id, role, approved_by, expires_at)
      values (request.club_id, request.device_id, target_actor, granted_role, actor, now() + access_days * interval '1 day')
      on conflict (club_id, device_id) do update set role = excluded.role, approved_by = actor,
        approved_at = now(), expires_at = excluded.expires_at, revoked_at = null;
  end if;
  update public.club_access_requests set status = case when approve then 'approved' else 'rejected' end,
    decided_by = actor, decided_at = now() where id = request_id;
  insert into public.club_access_audit(club_id, actor_principal_id, actor_device_id, target_principal_id, target_device_id, action)
    values (request.club_id, actor, device, target_actor, request.device_id, case when approve then 'approved' else 'rejected' end);
  return jsonb_build_object('status', case when approve then 'approved' else 'rejected' end);
end
$$;

create function public.club_revoke_access(target_club uuid, target_device uuid default null, target_principal uuid default null) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := club_private.current_principal_id();
  device uuid := club_private.current_device_id();
  target_actor uuid;
  target_role text;
begin
  perform club_private.require_admin(target_club);
  if (target_device is null) = (target_principal is null) then
    raise exception 'Choose one device or one membership' using errcode = '22023';
  end if;
  if target_device is not null then
    select a.principal_id, club_private.effective_role(m.role, a.role) into target_actor, target_role
      from public.club_device_access a join public.club_memberships m on m.club_id = a.club_id and m.principal_id = a.principal_id
      where a.club_id = target_club and a.device_id = target_device for update of a;
  else
    select m.principal_id, m.role into target_actor, target_role from public.club_memberships m
      where m.club_id = target_club and m.principal_id = target_principal for update;
  end if;
  if target_actor is null then return jsonb_build_object('error', 'access_unavailable'); end if;
  if target_role in ('owner', 'manager') and not club_private.has_club_role(target_club, array['owner']) then
    raise exception 'Only an owner can revoke administrative access' using errcode = '42501';
  end if;
  -- Owner recovery/transfer is an operator procedure, never a self-service shortcut.
  if target_role = 'owner' then raise exception 'Owner access requires the operator recovery procedure' using errcode = '42501'; end if;
  if target_device is not null then
    update public.club_device_access set revoked_at = coalesce(revoked_at, now()) where club_id = target_club and device_id = target_device;
  else
    update public.club_memberships set status = 'revoked' where club_id = target_club and principal_id = target_actor;
    -- Reapproving one device must not reactivate its previously revoked siblings.
    update public.club_device_access set revoked_at = coalesce(revoked_at, now()) where club_id = target_club and principal_id = target_actor;
  end if;
  update public.club_access_requests r set status = 'rejected', decided_by = actor, decided_at = now()
    where r.club_id = target_club and r.status = 'pending' and exists (
      select 1 from public.club_device_sessions d where d.id = r.device_id and d.principal_id = target_actor
        and (target_device is null or d.id = target_device));
  insert into public.club_access_audit(club_id, actor_principal_id, actor_device_id, target_principal_id, target_device_id, action)
    values (target_club, actor, device, target_actor, target_device, case when target_device is null then 'membership_revoked' else 'device_revoked' end);
  return jsonb_build_object('status', 'revoked');
end
$$;

-- No default PUBLIC execute, including helper functions in the private schema.
revoke all on function club_private.current_auth_session_id(), club_private.current_device_id(),
  club_private.role_level(text), club_private.effective_role(text, text), club_private.require_admin(uuid)
  from public, anon, authenticated;
revoke all on function club_private.bootstrap_owner(uuid, text, uuid) from public, anon, authenticated;
revoke all on function public.club_register_device(text), public.club_request_access(uuid, uuid, text),
  public.club_my_access(), public.club_admin_access(uuid), public.club_decide_access(uuid, boolean, text, text, integer),
  public.club_revoke_access(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.club_register_device(text), public.club_request_access(uuid, uuid, text),
  public.club_my_access(), public.club_admin_access(uuid), public.club_decide_access(uuid, boolean, text, text, integer),
  public.club_revoke_access(uuid, uuid, uuid) to authenticated;

commit;

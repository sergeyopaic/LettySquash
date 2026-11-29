begin;
alter table public.clubs add column public_results boolean not null default false;
alter table public.clubs add column auto_publish_reports boolean not null default false;
alter table public.club_players add column revision bigint not null default 1 check (revision > 0);
alter table public.club_matches add constraint club_matches_tenant_id unique (club_id, id);
create index club_matches_played_date_idx on public.club_matches(club_id,(state->>'date') desc nulls last,created_at desc,id);
-- Roster edits now require expected revisions and audited server operations too.
revoke insert, update on public.club_players from authenticated;
revoke insert (id, club_id, name, nickname, handedness, avatar_color, notes, active),
  update (name, nickname, handedness, avatar_color, notes, active) on public.club_players from authenticated;

create table public.club_result_revisions (
  club_id uuid not null,
  match_id uuid not null,
  revision bigint not null,
  publication_status text not null,
  state jsonb not null,
  reason text not null check (length(btrim(reason)) between 3 and 1000),
  changed_by uuid not null references public.club_principals(id),
  device_id uuid not null references public.club_device_sessions(id),
  created_at timestamptz not null default now(),
  primary key (club_id, match_id, revision),
  foreign key (club_id, match_id) references public.club_matches(club_id, id)
);
create table public.club_data_operations (
  club_id uuid not null references public.clubs(id),
  operation_id uuid not null,
  actor_id uuid not null references public.club_principals(id),
  digest bytea not null,
  result jsonb not null,
  primary key (club_id, operation_id)
);
create table public.club_import_records (
  club_id uuid not null references public.clubs(id),
  origin_id uuid not null,
  kind text not null check (kind in ('player', 'competition', 'match')),
  local_id text not null check (length(local_id) between 1 and 160),
  record_id uuid not null,
  digest bytea not null,
  primary key (club_id, origin_id, kind, local_id)
);
alter table public.club_result_revisions enable row level security;
alter table public.club_data_operations enable row level security;
alter table public.club_import_records enable row level security;
revoke all on public.club_result_revisions, public.club_data_operations, public.club_import_records from public, anon, authenticated;

create function club_private.require_staff(target_club uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended('club-admin:' || target_club::text, 0));
  if not club_private.has_club_role(target_club, array['owner','manager','referee']) then
    raise exception 'Club staff access required' using errcode = '42501';
  end if;
end $$;

create function club_private.result_value(payload jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare
  item jsonb; p1 integer; p2 integer; target integer; needed integer; max_games integer;
  w1 integer := 0; w2 integer := 0; h1 integer; h2 integer; gap boolean; played integer := 0; played_date timestamptz;
begin
  if payload is null or jsonb_typeof(payload) <> 'object' or octet_length(payload::text) > 32768
    or exists (select 1 from jsonb_object_keys(payload) k where k not in ('date','matchFormat','matchType','targetPoints','twoPointGap','p1HandicapStart','p2HandicapStart','games','durationSeconds','notes'))
    or not (payload ?& array['date','matchFormat','matchType','targetPoints','twoPointGap','p1HandicapStart','p2HandicapStart','games','durationSeconds','notes']) then
    raise exception 'Invalid result fields' using errcode = '23514';
  end if;
  if jsonb_typeof(payload->'date') <> 'string' or length(payload->>'date') > 40
    or jsonb_typeof(payload->'matchFormat') <> 'string' or jsonb_typeof(payload->'matchType') <> 'string'
    or payload->>'matchFormat' not in ('BEST_OF_3','BEST_OF_5','SINGLE_GAME')
    or payload->>'matchType' not in ('FRIENDLY','TOURNAMENT','LEAGUE','PRACTICE')
    or jsonb_typeof(payload->'twoPointGap') <> 'boolean' or jsonb_typeof(payload->'notes') <> 'string'
    or length(payload->>'notes') > 10000 or jsonb_typeof(payload->'games') <> 'array' then
    raise exception 'Invalid result rules' using errcode = '23514';
  end if;
  foreach item in array array[payload->'targetPoints',payload->'p1HandicapStart',payload->'p2HandicapStart',payload->'durationSeconds'] loop
    if jsonb_typeof(item) <> 'number' or item::text !~ '^[0-9]{1,7}$' then
      raise exception 'Invalid result number' using errcode = '23514';
    end if;
  end loop;
  target := (payload->>'targetPoints')::integer;
  h1 := (payload->>'p1HandicapStart')::integer; h2 := (payload->>'p2HandicapStart')::integer;
  gap := (payload->>'twoPointGap')::boolean;
  if target not between 1 and 99 or h1 >= target or h2 >= target or (payload->>'durationSeconds')::integer > 604800 then
    raise exception 'Invalid result limits' using errcode = '23514';
  end if;
  begin played_date := (payload->>'date')::timestamptz;
  exception when others then raise exception 'Invalid match date' using errcode = '23514'; end;
  if not isfinite(played_date) then raise exception 'Invalid match date' using errcode = '23514'; end if;
  max_games := case payload->>'matchFormat' when 'BEST_OF_5' then 5 when 'BEST_OF_3' then 3 else 1 end;
  needed := max_games / 2 + 1;
  if jsonb_array_length(payload->'games') not between needed and max_games then
    raise exception 'Result must contain a completed match' using errcode = '23514';
  end if;
  for item in select value from jsonb_array_elements(payload->'games') loop
    if jsonb_typeof(item) <> 'object' or not (item ?& array['p1Score','p2Score'])
      or exists (select 1 from jsonb_object_keys(item) k where k not in ('p1Score','p2Score'))
      or jsonb_typeof(item->'p1Score') <> 'number' or jsonb_typeof(item->'p2Score') <> 'number'
      or item->>'p1Score' !~ '^[0-9]{1,6}$' or item->>'p2Score' !~ '^[0-9]{1,6}$' then
      raise exception 'Invalid game score' using errcode = '23514';
    end if;
    if w1 = needed or w2 = needed then raise exception 'Games after match end' using errcode = '23514'; end if;
    p1 := (item->>'p1Score')::integer; p2 := (item->>'p2Score')::integer;
    if p1 < h1 or p2 < h2 or p1 = p2 or greatest(p1,p2) < target
      or (gap and (abs(p1-p2) < 2 or (greatest(p1,p2) > target and abs(p1-p2) <> 2)))
      or (not gap and greatest(p1,p2) <> target) then
      raise exception 'Game is incomplete or continued after its winning point' using errcode = '23514';
    end if;
    if p1 > p2 then w1 := w1 + 1; else w2 := w2 + 1; end if;
    played := played + 1;
  end loop;
  if greatest(w1,w2) <> needed then raise exception 'Match is incomplete' using errcode = '23514'; end if;
  return payload || jsonb_build_object('date', to_char(played_date at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
    'p1GamesWon',w1,'p2GamesWon',w2,'winnerSide',case when w1 > w2 then 1 else 2 end);
end $$;

create function club_private.operation_replay(target_club uuid, operation uuid, description jsonb) returns jsonb
language plpgsql set search_path = '' as $$
declare previous public.club_data_operations;
begin
  if operation is null then raise exception 'Operation ID required' using errcode = '22023'; end if;
  select * into previous from public.club_data_operations where club_id = target_club and operation_id = operation;
  if found then
    if previous.actor_id <> club_private.current_principal_id() then raise exception 'Operation belongs to another actor' using errcode = '42501'; end if;
    if previous.digest <> sha256(convert_to(description::text,'UTF8')) then raise exception 'Operation identity conflict' using errcode = '22023'; end if;
    return previous.result;
  end if;
  return null;
end $$;
create function club_private.save_operation(target_club uuid, operation uuid, description jsonb, result jsonb) returns void
language sql set search_path = '' as $$
  insert into public.club_data_operations values (target_club,operation,club_private.current_principal_id(),sha256(convert_to(description::text,'UTF8')),result)
$$;

create function public.club_save_player(target_club uuid, player_id uuid, expected_revision bigint, profile jsonb, operation_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare previous public.club_players; replay jsonb; result jsonb;
  description jsonb := jsonb_build_object('kind','player','id',player_id,'revision',expected_revision,'profile',profile);
begin
  perform club_private.require_admin(target_club);
  replay := club_private.operation_replay(target_club,operation_id,description);
  if replay is not null then return replay; end if;
  if player_id is null or expected_revision is null or jsonb_typeof(profile) <> 'object'
    or not(profile ?& array['name','nickname','handedness','avatar_color','notes','active'])
    or exists (select 1 from jsonb_object_keys(profile) k where k not in ('name','nickname','handedness','avatar_color','notes','active'))
    or jsonb_typeof(profile->'name') <> 'string' or jsonb_typeof(profile->'notes') <> 'string'
    or jsonb_typeof(profile->'active') <> 'boolean'
    or jsonb_typeof(profile->'nickname') not in ('string','null') then
    raise exception 'Invalid player profile' using errcode = '23514';
  end if;
  select * into previous from public.club_players where club_id = target_club and id = player_id for update;
  if (found and previous.revision <> expected_revision) or (not found and expected_revision <> 0) then
    raise exception 'Player revision conflict' using errcode = '40001';
  end if;
  if previous.id is null then
    insert into public.club_players(id,club_id,name,nickname,handedness,avatar_color,notes,active)
      values(player_id,target_club,profile->>'name',profile->>'nickname',profile->>'handedness',profile->>'avatar_color',profile->>'notes',(profile->>'active')::boolean)
      returning * into previous;
  else
    update public.club_players set name=profile->>'name',nickname=profile->>'nickname',handedness=profile->>'handedness',
      avatar_color=profile->>'avatar_color',notes=profile->>'notes',active=(profile->>'active')::boolean,revision=revision+1
      where club_id=target_club and id=player_id returning * into previous;
  end if;
  result := jsonb_build_object('player_id',player_id,'revision',previous.revision);
  perform club_private.save_operation(target_club,operation_id,description,result);
  return result;
end $$;

create function public.club_report_result(target_club uuid, match_id uuid, player1 uuid, player2 uuid, competition uuid,
  payload jsonb, expected_revision bigint, reason text, operation_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare previous public.club_matches; normalized jsonb; result jsonb; replay jsonb; p1 public.club_players; p2 public.club_players;
  description jsonb := jsonb_build_object('kind','report','id',match_id,'p1',player1,'p2',player2,'competition',competition,'payload',payload,'revision',expected_revision,'reason',reason);
begin
  perform club_private.require_staff(target_club);
  replay := club_private.operation_replay(target_club,operation_id,description);
  if replay is not null then return replay; end if;
  normalized := club_private.result_value(payload);
  select * into p1 from public.club_players where club_id=target_club and id=player1;
  select * into p2 from public.club_players where club_id=target_club and id=player2;
  if p1.id is null or p2.id is null or player1=player2 then raise exception 'Players must belong to this club' using errcode='23514'; end if;
  select * into previous from public.club_matches where club_id=target_club and id=match_id for update;
  if expected_revision is null or (found and previous.revision<>expected_revision) or (not found and expected_revision<>0) then
    raise exception 'Match revision conflict' using errcode='40001';
  end if;
  if previous.id is null then
    if not p1.active or not p2.active then raise exception 'Choose active players' using errcode='23514'; end if;
    normalized := normalized || jsonb_build_object('player1Name',p1.name,'player2Name',p2.name);
    insert into public.club_matches(id,club_id,player1_id,player2_id,competition_id,referee_principal_id,play_status,publication_status,revision,state)
      values(match_id,target_club,player1,player2,competition,club_private.current_principal_id(),'COMPLETED',
        case when (select auto_publish_reports from public.clubs where id=target_club) then 'published' else 'reported' end,1,normalized)
      returning * into previous;
    reason := 'Reported completed match';
  else
    if previous.player1_id<>player1 or previous.player2_id<>player2 or previous.competition_id is distinct from competition then
      raise exception 'Match identity cannot be changed' using errcode='23514';
    end if;
    if not club_private.has_club_role(target_club,array['owner','manager']) and
      (previous.referee_principal_id<>club_private.current_principal_id() or previous.publication_status in ('published','withdrawn')) then
      raise exception 'Organizer correction required' using errcode='42501';
    end if;
    if reason is null or length(btrim(reason)) not between 3 and 1000 then raise exception 'Correction reason required' using errcode='23514'; end if;
    normalized := normalized || jsonb_build_object('player1Name',coalesce(previous.state->>'player1Name',p1.name),'player2Name',coalesce(previous.state->>'player2Name',p2.name));
    update public.club_matches set state=normalized,play_status='COMPLETED',revision=revision+1 where club_id=target_club and id=match_id returning * into previous;
  end if;
  insert into public.club_result_revisions values(target_club,match_id,previous.revision,previous.publication_status,previous.state,
    reason,club_private.current_principal_id(),club_private.current_device_id(),now());
  result := jsonb_build_object('match_id',match_id,'revision',previous.revision,'status',previous.publication_status);
  perform club_private.save_operation(target_club,operation_id,description,result);
  return result;
end $$;

create function public.club_publish_result(target_club uuid, match_id uuid, expected_revision bigint, action text, reason text, operation_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare previous public.club_matches; replay jsonb; result jsonb;
  description jsonb:=jsonb_build_object('kind',action,'id',match_id,'revision',expected_revision,'reason',reason);
begin
  perform club_private.require_admin(target_club);
  replay:=club_private.operation_replay(target_club,operation_id,description);
  if replay is not null then return replay; end if;
  if action is null or action not in ('publish','withdraw') or reason is null or length(btrim(reason)) not between 3 and 1000 then
    raise exception 'Action and reason required' using errcode='23514';
  end if;
  select * into previous from public.club_matches where club_id=target_club and id=match_id for update;
  if not found or expected_revision is null or previous.revision<>expected_revision then raise exception 'Match revision conflict' using errcode='40001'; end if;
  -- Never publish provisional/legacy arbitrary state from the foundation stage.
  perform club_private.result_value(previous.state - array['p1GamesWon','p2GamesWon','winnerSide','player1Name','player2Name']);
  update public.club_matches set publication_status=case action when 'publish' then 'published' else 'withdrawn' end,revision=revision+1
    where club_id=target_club and id=match_id returning * into previous;
  insert into public.club_result_revisions values(target_club,match_id,previous.revision,previous.publication_status,previous.state,reason,
    club_private.current_principal_id(),club_private.current_device_id(),now());
  result:=jsonb_build_object('match_id',match_id,'revision',previous.revision,'status',previous.publication_status);
  perform club_private.save_operation(target_club,operation_id,description,result);
  return result;
end $$;

create function public.club_data_policy(target_club uuid, public_results boolean, auto_publish_reports boolean) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform club_private.require_admin(target_club);
  if not club_private.has_club_role(target_club,array['owner']) then raise exception 'Owner policy decision required' using errcode='42501'; end if;
  if public_results is null or auto_publish_reports is null then raise exception 'Policy values required' using errcode='22023'; end if;
  update public.clubs c set public_results=club_data_policy.public_results,auto_publish_reports=club_data_policy.auto_publish_reports where c.id=target_club;
  return jsonb_build_object('updated',true);
end $$;

create function public.club_workspace(target_club uuid, page_offset integer default 0) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform club_private.require_staff(target_club);
  if page_offset is null or page_offset<0 or page_offset>1000000 then raise exception 'Invalid page' using errcode='22023'; end if;
  return jsonb_build_object(
    'policy',(select jsonb_build_object('public_results',c.public_results,'auto_publish_reports',c.auto_publish_reports) from public.clubs c where id=target_club),
    'players',coalesce((select jsonb_agg(to_jsonb(p) order by p.name,p.id) from public.club_players p where p.club_id=target_club),'[]'::jsonb),
    'competitions',coalesce((select jsonb_agg(to_jsonb(c) order by c.name,c.id) from public.club_competitions c where c.club_id=target_club),'[]'::jsonb),
    'matches',coalesce((select jsonb_agg(to_jsonb(m)||jsonb_build_object('can_correct',
      club_private.has_club_role(target_club,array['owner','manager']) or (m.referee_principal_id=club_private.current_principal_id() and m.publication_status not in ('published','withdrawn')))
      order by m.state->>'date' desc nulls last,m.created_at desc,m.id) from
      (select * from public.club_matches where club_id=target_club order by state->>'date' desc nulls last,created_at desc,id limit 50 offset page_offset) m),'[]'::jsonb),
    'has_more',(select count(*)>page_offset+50 from public.club_matches where club_id=target_club));
end $$;

create function public.club_published_results(target_club uuid, page_offset integer default 0) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  if page_offset is null or page_offset<0 or page_offset>1000000 then raise exception 'Invalid page' using errcode='22023'; end if;
  if not exists(select 1 from public.clubs where id=target_club and public_results)
    and not club_private.has_club_role(target_club,array['owner','manager','referee','viewer']) then
    return jsonb_build_object('results','[]'::jsonb,'has_more',false);
  end if;
  -- Explicit allowlist. Never return roster notes, match notes, actor IDs or revision reasons.
  return jsonb_build_object('results',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'revision',m.revision,
    'date',m.state->>'date','player1Name',m.state->>'player1Name','player2Name',m.state->>'player2Name',
    'p1GamesWon',m.state->'p1GamesWon','p2GamesWon',m.state->'p2GamesWon','games',
      (select jsonb_agg(jsonb_build_object('p1Score',g->'p1Score','p2Score',g->'p2Score'))
        from jsonb_array_elements(case when jsonb_typeof(m.state->'games')='array' then m.state->'games' else '[]'::jsonb end) g),
    'winnerSide',m.state->'winnerSide','matchFormat',m.state->>'matchFormat','targetPoints',m.state->'targetPoints',
    'twoPointGap',m.state->'twoPointGap','p1HandicapStart',m.state->'p1HandicapStart','p2HandicapStart',m.state->'p2HandicapStart') order by m.state->>'date' desc nulls last,m.created_at desc,m.id)
    from (select * from public.club_matches where club_id=target_club and publication_status='published' and state ? 'winnerSide'
      order by state->>'date' desc nulls last,created_at desc,id limit 50 offset page_offset) m),'[]'::jsonb),
    'has_more',(select count(*)>page_offset+50 from public.club_matches where club_id=target_club and publication_status='published' and state ? 'winnerSide'));
end $$;

create function public.club_result_history(target_club uuid, match_id uuid, before_revision bigint default 9223372036854775807) returns jsonb
language plpgsql security definer set search_path = '' as $$
begin
  perform club_private.require_staff(target_club);
  return jsonb_build_object('revisions',coalesce((select jsonb_agg(to_jsonb(r) order by r.revision desc) from
    (select * from public.club_result_revisions where club_id=target_club and club_result_revisions.match_id=club_result_history.match_id
      and revision<before_revision order by revision desc limit 50) r),'[]'::jsonb));
end $$;

revoke all on function club_private.require_staff(uuid),club_private.result_value(jsonb),club_private.operation_replay(uuid,uuid,jsonb),
  club_private.save_operation(uuid,uuid,jsonb,jsonb) from public,anon,authenticated;
revoke all on function public.club_save_player(uuid,uuid,bigint,jsonb,uuid),public.club_report_result(uuid,uuid,uuid,uuid,uuid,jsonb,bigint,text,uuid),
  public.club_publish_result(uuid,uuid,bigint,text,text,uuid),public.club_data_policy(uuid,boolean,boolean),public.club_workspace(uuid,integer),
  public.club_published_results(uuid,integer),public.club_result_history(uuid,uuid,bigint) from public,anon,authenticated;
grant execute on function public.club_save_player(uuid,uuid,bigint,jsonb,uuid),public.club_report_result(uuid,uuid,uuid,uuid,uuid,jsonb,bigint,text,uuid),
  public.club_publish_result(uuid,uuid,bigint,text,text,uuid),public.club_data_policy(uuid,boolean,boolean),public.club_workspace(uuid,integer),
  public.club_published_results(uuid,integer),public.club_result_history(uuid,uuid,bigint) to authenticated;
grant execute on function public.club_published_results(uuid,integer) to anon;
commit;

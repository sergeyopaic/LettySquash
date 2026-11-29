begin;
create table public.club_live_matches (
  club_id uuid not null references public.clubs(id),
  id uuid not null,
  player1_id uuid not null,
  player2_id uuid not null,
  assigned_device_id uuid not null,
  revision bigint not null default 1 check(revision>0),
  epoch bigint not null default 1 check(epoch>0),
  phase text not null check(phase in ('active','completed','abandoned','reported')),
  state jsonb not null,
  final_operation uuid,
  updated_at timestamptz not null default now(),
  primary key(club_id,id),
  foreign key(club_id,player1_id) references public.club_players(club_id,id),
  foreign key(club_id,player2_id) references public.club_players(club_id,id),
  foreign key(club_id,assigned_device_id) references public.club_device_access(club_id,device_id),
  check(player1_id<>player2_id)
);
create table public.club_sync_events (
  club_id uuid not null,
  match_id uuid not null,
  event_id uuid not null,
  batch_id uuid not null,
  device_id uuid not null references public.club_device_sessions(id),
  epoch bigint not null,
  revision bigint not null,
  kind text not null check(kind in ('checkpoint','score','decision','undo','reset','timer','completed','abandoned')),
  created_at timestamptz not null default now(),
  primary key(club_id,event_id),
  foreign key(club_id,match_id) references public.club_live_matches(club_id,id)
);
create table public.club_match_transfers (
  club_id uuid not null,
  id uuid not null,
  match_id uuid not null,
  from_device_id uuid not null references public.club_device_sessions(id),
  target_device_id uuid not null references public.club_device_sessions(id),
  status text not null default 'pending' check(status in ('pending','accepted','cancelled','expired')),
  reason text not null,
  expires_at timestamptz not null default now()+interval '10 minutes',
  created_at timestamptz not null default now(),
  primary key(club_id,id),
  foreign key(club_id,match_id) references public.club_live_matches(club_id,id)
);
create unique index club_one_pending_transfer on public.club_match_transfers(club_id,match_id) where status='pending';
alter table public.club_live_matches enable row level security;
alter table public.club_sync_events enable row level security;
alter table public.club_match_transfers enable row level security;
revoke all on public.club_live_matches,public.club_sync_events,public.club_match_transfers from public,anon,authenticated;

create function club_private.device_is_staff(target_club uuid, target_device uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select exists(select 1 from public.club_device_access a
    join public.club_memberships m on m.club_id=a.club_id and m.principal_id=a.principal_id
    join public.club_device_sessions d on d.id=a.device_id
    join public.club_principals p on p.id=d.principal_id
    join auth.sessions s on s.id=d.auth_session_id and s.user_id=p.auth_user_id
    where a.club_id=target_club and a.device_id=target_device and d.revoked_at is null and a.revoked_at is null
      and (a.expires_at is null or a.expires_at>now()) and m.status='active' and (m.expires_at is null or m.expires_at>now())
      and (s.not_after is null or s.not_after>now())
      and club_private.effective_role(m.role,a.role) in ('owner','manager','referee'))
$$;
create function club_private.live_result(state jsonb) returns jsonb
language sql immutable set search_path='' as $$
  select jsonb_build_object('date',state->'match'->'date','matchFormat',state->'match'->'matchFormat','matchType',state->'match'->'matchType',
    'targetPoints',state->'match'->'targetPoints','twoPointGap',coalesce(state->'match'->'twoPointGap','true'::jsonb),
    'p1HandicapStart',coalesce(state->'match'->'p1HandicapStart','0'::jsonb),'p2HandicapStart',coalesce(state->'match'->'p2HandicapStart','0'::jsonb),
    'games',(select coalesce(jsonb_agg(jsonb_build_object('p1Score',g->'p1Score','p2Score',g->'p2Score')),'[]'::jsonb)
      from jsonb_array_elements(state->'match'->'games') g),
    'durationSeconds',state->'match'->'totalDurationSeconds','notes',coalesce(state->'match'->'notes','""'::jsonb))
$$;
create function club_private.validate_live(target_club uuid, match_id uuid, player1 uuid, player2 uuid, state jsonb) returns void
language plpgsql set search_path='' as $$
declare m jsonb:=state->'match'; v jsonb; g jsonb; result jsonb; w1 integer:=0;w2 integer:=0;needed integer;index integer:=0;
  p1 text:=m->'player1'->>'id';p2 text:=m->'player2'->>'id'; target integer;
begin
  if state is null or jsonb_typeof(state)<>'object' or octet_length(state::text)>1048576 or jsonb_typeof(m)<>'object'
    or m->>'id' is distinct from match_id::text or m->>'clubId' is distinct from target_club::text
    or m->'player1'->>'cloudPlayerId' is distinct from player1::text or m->'player2'->>'cloudPlayerId' is distinct from player2::text
    or m->'player1'->>'clubId' is distinct from target_club::text or m->'player2'->>'clubId' is distinct from target_club::text
    or p1 is null or p2 is null or p1=p2 or length(p1)>160 or length(p2)>160
    or p1 is distinct from 'club:'||target_club::text||':'||player1::text or p2 is distinct from 'club:'||target_club::text||':'||player2::text
    or m->>'status' not in ('IN_PROGRESS','COMPLETED') or jsonb_typeof(m->'status')<>'string'
    or m->>'matchFormat' not in ('BEST_OF_3','BEST_OF_5','SINGLE_GAME') or jsonb_typeof(m->'matchFormat')<>'string'
    or jsonb_typeof(m->'games')<>'array' or jsonb_typeof(state->'history')<>'array'
    or jsonb_typeof(state->'decisions')<>'array' or jsonb_typeof(state->'pointLog')<>'array'
    or jsonb_typeof(state->'currentServerId')<>'string' or jsonb_typeof(state->'currentServeSide')<>'string'
    or state->>'currentServerId' not in (p1,p2) or state->>'currentServeSide' not in ('L','R') then
    raise exception 'Invalid live checkpoint identity' using errcode='23514';
  end if;
  if not(state ?& array['currentGameIndex','p1CurrentScore','p2CurrentScore','timerSeconds','isPaused','history','decisions','pointLog','currentServerId','currentServeSide'])
    or not(m ?& array['p1GamesWon','p2GamesWon','targetPoints','totalDurationSeconds','games','matchFormat','matchType','date','status']) then
    raise exception 'Incomplete live checkpoint' using errcode='23514';
  end if;
  foreach v in array array[state->'currentGameIndex',state->'p1CurrentScore',state->'p2CurrentScore',state->'timerSeconds',m->'p1GamesWon',m->'p2GamesWon',m->'targetPoints',m->'totalDurationSeconds',coalesce(m->'p1HandicapStart','0'::jsonb),coalesce(m->'p2HandicapStart','0'::jsonb)] loop
    if jsonb_typeof(v)<>'number' or v::text !~ '^[0-9]{1,7}$' then raise exception 'Invalid live number' using errcode='23514';end if;
  end loop;
  foreach v in array array[state->'isPaused',coalesce(state->'isTimerRunning','false'::jsonb),coalesce(state->'isGameBreakActive','false'::jsonb),coalesce(state->'isGameBreakPaused','false'::jsonb),coalesce(state->'isHandout','false'::jsonb),coalesce(state->'isGameWonModalOpen','false'::jsonb)] loop
    if jsonb_typeof(v)<>'boolean' then raise exception 'Invalid live clock flags' using errcode='23514';end if;
  end loop;
  if jsonb_array_length(state->'history')>10000 or jsonb_array_length(state->'pointLog')>10000 or jsonb_array_length(state->'decisions')>10000 then
    raise exception 'Live log is too large' using errcode='23514';end if;
  target:=(m->>'targetPoints')::integer;
  if target not between 1 and 99 then raise exception 'Invalid target' using errcode='23514';end if;
  -- Validate rule/date/note/duration types even before the first finished game.
  result:=club_private.result_value(club_private.live_result(state)||jsonb_build_object('matchFormat','SINGLE_GAME','games',jsonb_build_array(jsonb_build_object(
    'p1Score',greatest(target,coalesce((m->>'p2HandicapStart')::integer,0)+(case when coalesce((m->>'twoPointGap')::boolean,true) then 2 else 1 end)),
    'p2Score',coalesce((m->>'p2HandicapStart')::integer,0)))));
  if (state->>'p1CurrentScore')::integer<coalesce((m->>'p1HandicapStart')::integer,0) or (state->>'p2CurrentScore')::integer<coalesce((m->>'p2HandicapStart')::integer,0) then
    raise exception 'Current score below handicap start' using errcode='23514';end if;
  needed:=case m->>'matchFormat' when 'BEST_OF_5' then 3 when 'BEST_OF_3' then 2 else 1 end;
  if jsonb_array_length(m->'games')>needed*2-1 then raise exception 'Too many games' using errcode='23514';end if;
  for g in select value from jsonb_array_elements(m->'games') loop
    if w1=needed or w2=needed then raise exception 'Games after victory' using errcode='23514';end if;
    result:=club_private.result_value(club_private.live_result(jsonb_set(state,'{match,games}',jsonb_build_array(g)))||jsonb_build_object('matchFormat','SINGLE_GAME'));
    index:=index+1;
    if g->>'gameNumber' is distinct from index::text then raise exception 'Invalid game sequence' using errcode='23514';end if;
    if (result->>'winnerSide')::integer=1 then w1:=w1+1;
      if g->>'winnerId' is distinct from p1 then raise exception 'Invalid game winner' using errcode='23514';end if;
    else w2:=w2+1;
      if g->>'winnerId' is distinct from p2 then raise exception 'Invalid game winner' using errcode='23514';end if;
    end if;
  end loop;
  if (m->>'p1GamesWon')::integer<>w1 or (m->>'p2GamesWon')::integer<>w2 then raise exception 'Invalid game tally' using errcode='23514';end if;
  if m->>'status'='COMPLETED' then
    result:=club_private.result_value(club_private.live_result(state));
    if m->>'winnerId' is distinct from (case when w1>w2 then p1 else p2 end) or (state->>'currentGameIndex')::integer<>index then
      raise exception 'Invalid completed checkpoint' using errcode='23514';end if;
  else
    if greatest(w1,w2)>=needed or (state->>'currentGameIndex')::integer<>index+1 or m->>'winnerId' is not null then
      raise exception 'Invalid active checkpoint' using errcode='23514';end if;
    if greatest((state->>'p1CurrentScore')::integer,(state->>'p2CurrentScore')::integer)>=target
      and abs((state->>'p1CurrentScore')::integer-(state->>'p2CurrentScore')::integer)>=(case when coalesce((m->>'twoPointGap')::boolean,true) then 2 else 1 end) then
      raise exception 'Unrecorded game victory' using errcode='23514';end if;
  end if;
  for v in select value from jsonb_array_elements(state->'pointLog') loop
    if v->>'scoringPlayerId' is null or v->>'scoringPlayerId' not in (p1,p2) or jsonb_typeof(v)<>'object' then raise exception 'Invalid point identity' using errcode='23514';end if;
  end loop;
  for v in select value from jsonb_array_elements(state->'decisions') loop
    if v->>'requestingPlayerId' is null or v->>'decision' is null or v->>'requestingPlayerId' not in (p1,p2) or v->>'decision' not in ('YES_LET','NO_LET','STROKE') then raise exception 'Invalid decision identity' using errcode='23514';end if;
  end loop;
end $$;

create function public.club_sync_apply(target_club uuid, match_id uuid, device_id uuid, expected_revision bigint, expected_epoch bigint,
  batch_id uuid, events jsonb, state jsonb, abandoned boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $$
declare live public.club_live_matches; replay jsonb;result jsonb;e jsonb;p1 uuid;p2 uuid;
  description jsonb:=jsonb_build_object('kind','live_batch','device',device_id,'match',match_id,'revision',expected_revision,'epoch',expected_epoch,'events',events,'state',state,'abandoned',abandoned);
begin
  perform club_private.require_staff(target_club);
  if device_id is distinct from club_private.current_device_id() then raise exception 'Wrong device identity' using errcode='42501';end if;
  select * into live from public.club_live_matches where club_id=target_club and id=match_id for update;
  if live.id is not null and (live.assigned_device_id<>device_id or (live.epoch is distinct from expected_epoch
    and not(expected_epoch is null and expected_revision=0 and live.epoch=1))) then
    raise exception 'Match ownership changed' using errcode='40001';end if;
  replay:=club_private.operation_replay(target_club,batch_id,description);if replay is not null then return replay;end if;
  if expected_revision is null or abandoned is null or (live.id is null and (expected_revision<>0 or expected_epoch is not null))
    or (live.id is not null and live.revision<>expected_revision) then raise exception 'Live revision conflict' using errcode='40001';end if;
  if live.phase in ('reported','abandoned') then raise exception 'Match is closed' using errcode='40001';end if;
  if exists(select 1 from public.club_match_transfers where club_id=target_club and club_match_transfers.match_id=club_sync_apply.match_id and status='pending' and expires_at>now()) then
    raise exception 'Handoff awaits confirmation' using errcode='40001';end if;
  if events is null or jsonb_typeof(events)<>'array' or jsonb_array_length(events) not between 1 and 1000 then raise exception 'Invalid event batch' using errcode='23514';end if;
  p1:=(state->'match'->'player1'->>'cloudPlayerId')::uuid;p2:=(state->'match'->'player2'->>'cloudPlayerId')::uuid;
  perform club_private.validate_live(target_club,match_id,p1,p2,state);
  if live.id is null then
    if exists(select 1 from public.club_matches where club_id=target_club and id=match_id) then raise exception 'Result already exists' using errcode='40001';end if;
    if not exists(select 1 from public.club_players where club_id=target_club and id=p1 and active)
      or not exists(select 1 from public.club_players where club_id=target_club and id=p2 and active) then raise exception 'Choose active club players' using errcode='23514';end if;
    insert into public.club_live_matches(club_id,id,player1_id,player2_id,assigned_device_id,phase,state)
      values(target_club,match_id,p1,p2,device_id,case when abandoned then 'abandoned' when state->'match'->>'status'='COMPLETED' then 'completed' else 'active' end,state) returning * into live;
  else
    if live.player1_id<>p1 or live.player2_id<>p2 then raise exception 'Live players cannot change' using errcode='23514';end if;
    update public.club_live_matches set state=club_sync_apply.state,revision=revision+1,
      phase=case when abandoned then 'abandoned' when club_sync_apply.state->'match'->>'status'='COMPLETED' then 'completed' else 'active' end,updated_at=now()
      where club_id=target_club and id=match_id returning * into live;
  end if;
  for e in select value from jsonb_array_elements(events) loop
    insert into public.club_sync_events(club_id,match_id,event_id,batch_id,device_id,epoch,revision,kind)
      values(target_club,match_id,(e->>'id')::uuid,batch_id,device_id,live.epoch,live.revision,e->>'kind');
  end loop;
  result:=jsonb_build_object('revision',live.revision,'epoch',live.epoch,'phase',live.phase,'assigned_device_id',device_id);
  perform club_private.save_operation(target_club,batch_id,description,result);return result;
end $$;

create function public.club_sync_read(target_club uuid, match_id uuid default null) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform club_private.require_staff(target_club);
  return jsonb_build_object('device_id',club_private.current_device_id(),
    'matches',coalesce((select jsonb_agg(to_jsonb(l) order by l.updated_at desc,l.id) from
      (select * from public.club_live_matches where club_id=target_club and (club_sync_read.match_id is null or id=club_sync_read.match_id) order by updated_at desc,id limit 100) l),'[]'::jsonb),
    'offers',coalesce((select jsonb_agg(to_jsonb(t)) from public.club_match_transfers t where t.club_id=target_club and t.status='pending' and t.expires_at>now()
      and (club_sync_read.match_id is null or t.match_id=club_sync_read.match_id)),'[]'::jsonb),
    'devices',coalesce((select jsonb_agg(jsonb_build_object('id',d.id,'name',d.name)) from public.club_device_sessions d
      where club_private.device_is_staff(target_club,d.id)),'[]'::jsonb));
end $$;

create function public.club_sync_offer(target_club uuid, match_id uuid, target_device uuid, expected_revision bigint, expected_epoch bigint,
  operation_id uuid, recover boolean default false, reason text default 'Referee handoff') returns jsonb
language plpgsql security definer set search_path='' as $$
declare live public.club_live_matches; replay jsonb;result jsonb;device uuid:=club_private.current_device_id();
  description jsonb:=jsonb_build_object('kind','offer','match',match_id,'target',target_device,'revision',expected_revision,'epoch',expected_epoch,'recover',recover,'reason',reason,'device',device);
begin
  perform club_private.require_staff(target_club);
  replay:=club_private.operation_replay(target_club,operation_id,description);if replay is not null then return replay;end if;
  select * into live from public.club_live_matches where club_id=target_club and id=match_id for update;
  if not found or live.revision is distinct from expected_revision or live.epoch is distinct from expected_epoch or live.phase not in ('active','completed') then
    raise exception 'Live revision conflict' using errcode='40001';end if;
  if target_device=live.assigned_device_id or not club_private.device_is_staff(target_club,target_device) then raise exception 'Choose another active referee device' using errcode='23514';end if;
  if recover then
    perform club_private.require_admin(target_club);
    if reason is null or length(btrim(reason)) not between 3 and 1000 then raise exception 'Recovery reason required' using errcode='23514';end if;
    update public.club_live_matches set state=state||jsonb_build_object('isTimerRunning',false,'isGameBreakPaused',true),revision=revision+1,epoch=epoch+1,updated_at=now()
      where club_id=target_club and id=match_id returning * into live;
  elsif live.assigned_device_id<>device then raise exception 'Only the assigned referee can offer this match' using errcode='42501';
  elsif coalesce((live.state->>'isTimerRunning')::boolean,false) or (coalesce((live.state->>'isGameBreakActive')::boolean,false) and not coalesce((live.state->>'isGameBreakPaused')::boolean,false)) then
    raise exception 'Pause and sync before handing off' using errcode='23514';
  end if;
  update public.club_match_transfers set status='expired' where club_id=target_club and club_match_transfers.match_id=club_sync_offer.match_id and status='pending' and expires_at<=now();
  insert into public.club_match_transfers(club_id,id,match_id,from_device_id,target_device_id,reason)
    values(target_club,operation_id,match_id,live.assigned_device_id,target_device,reason);
  result:=jsonb_build_object('offer_id',operation_id,'revision',live.revision,'epoch',live.epoch);
  perform club_private.save_operation(target_club,operation_id,description,result);return result;
end $$;

create function public.club_sync_accept(target_club uuid, offer_id uuid, expected_revision bigint, expected_epoch bigint, operation_id uuid, cancel boolean default false) returns jsonb
language plpgsql security definer set search_path='' as $$
declare offer public.club_match_transfers;live public.club_live_matches;replay jsonb;result jsonb;device uuid:=club_private.current_device_id();
  description jsonb:=jsonb_build_object('kind','accept_offer','offer',offer_id,'revision',expected_revision,'epoch',expected_epoch,'cancel',cancel,'device',device);
begin
  perform club_private.require_staff(target_club);
  replay:=club_private.operation_replay(target_club,operation_id,description);if replay is not null then return replay;end if;
  select * into offer from public.club_match_transfers where club_id=target_club and id=offer_id for update;
  if not found or offer.status<>'pending' or offer.expires_at<=now() then raise exception 'Offer is no longer available' using errcode='40001';end if;
  select * into live from public.club_live_matches where club_id=target_club and id=offer.match_id for update;
  if live.revision is distinct from expected_revision or live.epoch is distinct from expected_epoch or live.phase not in ('active','completed') then raise exception 'Live revision conflict' using errcode='40001';end if;
  if cancel then
    if device not in (offer.target_device_id,offer.from_device_id) and not club_private.has_club_role(target_club,array['owner','manager']) then raise exception 'Cannot cancel another referee handoff' using errcode='42501';end if;
    update public.club_match_transfers set status='cancelled' where club_id=target_club and id=offer_id;
  else
    if device<>offer.target_device_id then raise exception 'Target device must confirm handoff' using errcode='42501';end if;
    update public.club_live_matches set assigned_device_id=device,epoch=epoch+1,revision=revision+1,updated_at=now() where club_id=target_club and id=offer.match_id returning * into live;
    update public.club_match_transfers set status='accepted' where club_id=target_club and id=offer_id;
  end if;
  result:=jsonb_build_object('revision',live.revision,'epoch',live.epoch,'assigned_device_id',live.assigned_device_id);
  perform club_private.save_operation(target_club,operation_id,description,result);return result;
end $$;

-- Preserve #23's revision/role policy, but prevent a legacy report RPC bypassing a live lease.
alter function public.club_report_result(uuid,uuid,uuid,uuid,uuid,jsonb,bigint,text,uuid) set schema club_private;
alter function club_private.club_report_result(uuid,uuid,uuid,uuid,uuid,jsonb,bigint,text,uuid) rename to report_result_base;
revoke all on function club_private.report_result_base(uuid,uuid,uuid,uuid,uuid,jsonb,bigint,text,uuid) from public,anon,authenticated;
create function public.club_report_result(target_club uuid, match_id uuid, player1 uuid, player2 uuid, competition uuid,
  payload jsonb, expected_revision bigint, reason text, operation_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare live public.club_live_matches;result jsonb;
begin
  perform club_private.require_staff(target_club);
  select * into live from public.club_live_matches where club_id=target_club and id=match_id for update;
  if live.id is not null and live.phase<>'reported' then
    if player1 is distinct from live.player1_id or player2 is distinct from live.player2_id then raise exception 'Live participant identity cannot change' using errcode='23514';end if;
    if live.assigned_device_id<>club_private.current_device_id() then raise exception 'Assigned device must submit live result' using errcode='42501';end if;
    if live.phase<>'completed' or club_private.result_value(payload)<>club_private.result_value(club_private.live_result(live.state))
      or exists(select 1 from public.club_match_transfers where club_id=target_club and club_match_transfers.match_id=club_report_result.match_id and status='pending' and expires_at>now()) then
      raise exception 'Sync the completed checkpoint before reporting' using errcode='40001';end if;
  end if;
  result:=club_private.report_result_base(target_club,match_id,player1,player2,competition,payload,expected_revision,reason,operation_id);
  if live.id is not null and live.phase<>'reported' then update public.club_live_matches set phase='reported',final_operation=operation_id,revision=revision+1,updated_at=now() where club_id=target_club and id=match_id;end if;
  return result;
end $$;
create function public.club_sync_finish(target_club uuid, match_id uuid, device_id uuid, expected_revision bigint, expected_epoch bigint, operation_id uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare live public.club_live_matches;
begin
  perform club_private.require_staff(target_club);
  select * into live from public.club_live_matches where club_id=target_club and id=match_id for update;
  if not found or device_id is distinct from club_private.current_device_id() or live.assigned_device_id<>device_id then raise exception 'Assigned device required' using errcode='42501';end if;
  if live.epoch is distinct from expected_epoch or (live.revision is distinct from expected_revision and not(live.phase='reported' and live.final_operation=operation_id)) then raise exception 'Live revision conflict' using errcode='40001';end if;
  return public.club_report_result(target_club,match_id,live.player1_id,live.player2_id,null,club_private.live_result(live.state),0,'Synced completed match',operation_id);
end $$;
revoke all on function club_private.device_is_staff(uuid,uuid),club_private.live_result(jsonb),club_private.validate_live(uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated;
revoke all on function public.club_sync_apply(uuid,uuid,uuid,bigint,bigint,uuid,jsonb,jsonb,boolean),public.club_sync_read(uuid,uuid),public.club_sync_offer(uuid,uuid,uuid,bigint,bigint,uuid,boolean,text),
  public.club_sync_accept(uuid,uuid,bigint,bigint,uuid,boolean),public.club_sync_finish(uuid,uuid,uuid,bigint,bigint,uuid),public.club_report_result(uuid,uuid,uuid,uuid,uuid,jsonb,bigint,text,uuid) from public,anon,authenticated;
grant execute on function public.club_sync_apply(uuid,uuid,uuid,bigint,bigint,uuid,jsonb,jsonb,boolean),public.club_sync_read(uuid,uuid),public.club_sync_offer(uuid,uuid,uuid,bigint,bigint,uuid,boolean,text),
  public.club_sync_accept(uuid,uuid,bigint,bigint,uuid,boolean),public.club_sync_finish(uuid,uuid,uuid,bigint,bigint,uuid),public.club_report_result(uuid,uuid,uuid,uuid,uuid,jsonb,bigint,text,uuid) to authenticated;
commit;

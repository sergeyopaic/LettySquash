begin;
create function club_private.import_record(target_club uuid, origin uuid, kind text, local_id text, payload jsonb) returns uuid
language plpgsql set search_path = '' as $$
declare previous public.club_import_records;
begin
  select * into previous from public.club_import_records r where r.club_id=target_club and r.origin_id=origin
    and r.kind=import_record.kind and r.local_id=import_record.local_id;
  if found then
    if previous.digest<>sha256(convert_to(payload::text,'UTF8')) then raise exception 'Imported source changed; edit the club copy explicitly' using errcode='40001'; end if;
    return previous.record_id;
  end if;
  return null;
end $$;
create function club_private.mark_import(target_club uuid, origin uuid, kind text, local_id text, record_id uuid, payload jsonb) returns void
language sql set search_path = '' as $$
  insert into public.club_import_records values(target_club,origin,kind,local_id,record_id,sha256(convert_to(payload::text,'UTF8')))
$$;
create function public.club_import_local(target_club uuid, origin uuid, payload jsonb, operation_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare item jsonb; record uuid; p1 uuid; p2 uuid; comp uuid; state jsonb; replay jsonb; result jsonb;
  player_count integer:=0; competition_count integer:=0; match_count integer:=0;
  description jsonb:=jsonb_build_object('kind','import','origin',origin,'payload',payload);
begin
  perform club_private.require_admin(target_club);
  replay:=club_private.operation_replay(target_club,operation_id,description);
  if replay is not null then return replay; end if;
  if origin is null or payload is null or jsonb_typeof(payload)<>'object' or octet_length(payload::text)>2097152
    or not (payload ?& array['players','competitions','matches'])
    or jsonb_typeof(payload->'players')<>'array' or jsonb_typeof(payload->'competitions')<>'array' or jsonb_typeof(payload->'matches')<>'array'
    or jsonb_array_length(payload->'players')>1000 or jsonb_array_length(payload->'competitions')>1000 or jsonb_array_length(payload->'matches')>1000 then
    raise exception 'Invalid or oversized import' using errcode='23514';
  end if;
  for item in select value from jsonb_array_elements(payload->'players') loop
    if jsonb_typeof(item)<>'object' or not(item ?& array['localId','name','nickname','handedness','avatar_color','notes','createdAt'])
      or jsonb_typeof(item->'localId')<>'string' or jsonb_typeof(item->'name')<>'string'
      or jsonb_typeof(item->'notes')<>'string' or jsonb_typeof(item->'nickname') not in ('null','string') then
      raise exception 'Invalid imported player' using errcode='23514';
    end if;
    record:=club_private.import_record(target_club,origin,'player',item->>'localId',item);
    if record is not null then continue; end if;
    record:=gen_random_uuid();
    insert into public.club_players(id,club_id,name,nickname,handedness,avatar_color,notes,created_at)
      values(record,target_club,item->>'name',item->>'nickname',item->>'handedness',item->>'avatar_color',item->>'notes',(item->>'createdAt')::timestamptz);
    perform club_private.mark_import(target_club,origin,'player',item->>'localId',record,item);
    player_count:=player_count+1;
  end loop;
  for item in select value from jsonb_array_elements(payload->'competitions') loop
    if jsonb_typeof(item)<>'object' or not(item ?& array['localId','name','format']) or jsonb_typeof(item->'localId')<>'string' then
      raise exception 'Invalid imported competition' using errcode='23514';
    end if;
    record:=club_private.import_record(target_club,origin,'competition',item->>'localId',item);
    if record is not null then continue; end if;
    record:=gen_random_uuid();
    insert into public.club_competitions(id,club_id,name,format) values(record,target_club,item->>'name',item->>'format');
    perform club_private.mark_import(target_club,origin,'competition',item->>'localId',record,item);
    competition_count:=competition_count+1;
  end loop;
  for item in select value from jsonb_array_elements(payload->'matches') loop
    if jsonb_typeof(item)<>'object' or not(item ?& array['localId','player1LocalId','player2LocalId','competitionLocalId','result'])
      or jsonb_typeof(item->'localId')<>'string' then raise exception 'Invalid imported match' using errcode='23514'; end if;
    record:=club_private.import_record(target_club,origin,'match',item->>'localId',item);
    if record is not null then continue; end if;
    select record_id into p1 from public.club_import_records where club_id=target_club and origin_id=origin and kind='player' and local_id=item->>'player1LocalId';
    select record_id into p2 from public.club_import_records where club_id=target_club and origin_id=origin and kind='player' and local_id=item->>'player2LocalId';
    comp:=null;
    if item->>'competitionLocalId' is not null then
      select record_id into comp from public.club_import_records where club_id=target_club and origin_id=origin and kind='competition' and local_id=item->>'competitionLocalId';
      if comp is null then raise exception 'Missing imported competition' using errcode='23514'; end if;
    end if;
    if p1 is null or p2 is null or p1=p2 then raise exception 'Missing imported players' using errcode='23514'; end if;
    state:=club_private.result_value(item->'result') || jsonb_build_object(
      'player1Name',(select name from public.club_players where club_id=target_club and id=p1),
      'player2Name',(select name from public.club_players where club_id=target_club and id=p2));
    record:=gen_random_uuid();
    insert into public.club_matches(id,club_id,player1_id,player2_id,competition_id,referee_principal_id,play_status,publication_status,revision,state)
      values(record,target_club,p1,p2,comp,club_private.current_principal_id(),'COMPLETED','reported',1,state);
    insert into public.club_result_revisions values(target_club,record,1,'reported',state,'Imported local result',
      club_private.current_principal_id(),club_private.current_device_id(),now());
    perform club_private.mark_import(target_club,origin,'match',item->>'localId',record,item);
    match_count:=match_count+1;
  end loop;
  result:=jsonb_build_object('players_added',player_count,'competitions_added',competition_count,'matches_added',match_count);
  perform club_private.save_operation(target_club,operation_id,description,result);
  return result;
end $$;
revoke all on function club_private.import_record(uuid,uuid,text,text,jsonb),club_private.mark_import(uuid,uuid,text,text,uuid,jsonb) from public,anon,authenticated;
revoke all on function public.club_import_local(uuid,uuid,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.club_import_local(uuid,uuid,jsonb,uuid) to authenticated;
commit;

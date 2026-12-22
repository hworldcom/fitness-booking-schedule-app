-- MOV-440 and MOV-421. Public gym engagement belongs to the gym and its dataset.
alter table app.gym_community_applications add constraint gym_community_dataset_key unique (id, run_id);

create table app.gym_community_visitors (
  gym_id uuid not null,
  run_id uuid not null,
  member_id uuid not null,
  following boolean not null,
  membership text not null check (membership in ('none','pending','approved','declined')),
  revision integer not null check (revision between 1 and 2147483646),
  last_command uuid not null,
  last_intent text not null,
  updated_at timestamptz not null default statement_timestamp(),
  primary key (gym_id, member_id),
  foreign key (gym_id, run_id) references app.gym_community_applications(id, run_id),
  foreign key (run_id, member_id) references app.demo_run_participants(run_id, profile_id)
);
create index gym_membership_queue on app.gym_community_visitors(gym_id, membership, updated_at, member_id)
  where membership in ('pending','approved');
create index gym_community_for_member on app.gym_community_visitors(run_id, member_id)
  where following or membership = 'approved';

create table app.gym_private_messages (
  id uuid primary key,
  gym_id uuid not null,
  run_id uuid not null,
  member_id uuid not null,
  from_owner boolean not null,
  body text not null check (char_length(btrim(body)) between 1 and 4000 and octet_length(body) <= 16000),
  created_at timestamptz not null default clock_timestamp(),
  foreign key (gym_id, run_id) references app.gym_community_applications(id, run_id),
  foreign key (run_id, member_id) references app.demo_run_participants(run_id, profile_id)
);
create index gym_message_thread on app.gym_private_messages(gym_id, member_id, created_at desc, id desc);

alter table app.gym_community_visitors owner to app_owner;
alter table app.gym_private_messages owner to app_owner;
alter table app.gym_community_visitors enable row level security;
alter table app.gym_private_messages enable row level security;
alter table app.gym_community_visitors force row level security;
alter table app.gym_private_messages force row level security;
revoke all on app.gym_community_visitors, app.gym_private_messages from public, anon, authenticated, service_role, app_runtime;
create policy gym_community_visitor_internal on app.gym_community_visitors to app_owner using (true) with check (true);
create policy gym_private_message_internal on app.gym_private_messages to app_owner using (true) with check (true);

create function app.gym_engagement_gym(requested_gym uuid) returns app.gym_community_applications
language sql stable set search_path = '' as $$
  select g from app.gym_community_applications g
  where g.id = requested_gym and g.status = 'approved'
    and app.authorized_actor_context_valid(null, g.run_id, null)
    and app.staff_account_active(g.profile_id, g.run_id)
    and (g.published or g.profile_id = nullif(current_setting('app.current_profile_id', true),'')::uuid)
$$;

create function app.gym_community_state(requested_gym uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare gym app.gym_community_applications; actor uuid; row app.gym_community_visitors;
begin
  gym := app.gym_engagement_gym(requested_gym);
  if gym.id is null then return null; end if;
  actor := current_setting('app.current_profile_id')::uuid;
  select * into row from app.gym_community_visitors v where v.gym_id = gym.id and v.member_id = actor;
  return jsonb_build_object('owner', actor = gym.profile_id, 'following', coalesce(row.following,false),
    'membership', coalesce(row.membership,'none'), 'revision', coalesce(row.revision,0));
end;
$$;

create function app.change_gym_community(
  requested_gym uuid, requested_member uuid, intent text, expected_revision integer, command_id uuid
) returns text
language plpgsql security definer set search_path = '' as $$
declare gym app.gym_community_applications; actor uuid; member uuid; row app.gym_community_visitors;
  membership text; following boolean; owner_action boolean;
begin
  gym := app.gym_engagement_gym(requested_gym);
  if gym.id is null or command_id is null or expected_revision is null or expected_revision not between 0 and 2147483645 then return 'unavailable'; end if;
  actor := current_setting('app.current_profile_id')::uuid;
  owner_action := intent in ('approve','decline');
  if intent is null or intent not in ('follow','unfollow','request','withdraw','leave','approve','decline')
    or (actor = gym.profile_id) <> owner_action
    or (requested_member is not null) <> owner_action then return 'unavailable'; end if;
  member := coalesce(requested_member, actor);
  if member = gym.profile_id or not app.staff_account_active(member, gym.run_id) then return 'unavailable'; end if;

  perform pg_advisory_xact_lock(hashtextextended('gym-community:' || gym.id::text || ':' || member::text,0));
  perform 1 from app.gym_community_applications g where g.id = gym.id for share;
  gym := app.gym_engagement_gym(requested_gym);
  if gym.id is null then return 'unavailable'; end if;
  select * into row from app.gym_community_visitors v where v.gym_id = gym.id and v.member_id = member;
  if row.last_command = command_id then
    return case when row.last_intent = intent and row.revision = expected_revision + 1 then 'saved' else 'conflict' end;
  end if;
  if coalesce(row.revision,0) <> expected_revision then return 'conflict'; end if;

  membership := coalesce(row.membership, 'none');
  following := coalesce(row.following, false);
  case intent
    when 'follow' then following := true;
    when 'unfollow' then following := false;
    when 'request' then
      if membership not in ('none','declined') then return 'conflict'; end if;
      membership := 'pending';
    when 'withdraw' then
      if membership <> 'pending' then return 'conflict'; end if;
      membership := 'none';
    when 'leave' then
      if membership <> 'approved' then return 'conflict'; end if;
      membership := 'none';
    else
      if membership <> 'pending' then return 'conflict'; end if;
      membership := case when intent = 'approve' then 'approved' else 'declined' end;
  end case;

  insert into app.gym_community_visitors as v (gym_id,run_id,member_id,following,membership,revision,last_command,last_intent)
    values(gym.id,gym.run_id,member,following,membership,expected_revision+1,command_id,intent)
    on conflict(gym_id,member_id) do update set following=excluded.following,membership=excluded.membership,
      revision=excluded.revision,last_command=excluded.last_command,last_intent=excluded.last_intent,updated_at=clock_timestamp();
  return 'saved';
end;
$$;

create function app.gym_community_roster(requested_gym uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare gym app.gym_community_applications; entries jsonb;
  prior_lookup text := coalesce(current_setting('app.group_session_management',true),'');
begin
  gym := app.gym_engagement_gym(requested_gym);
  if gym.id is null or gym.profile_id <> current_setting('app.current_profile_id')::uuid then return null; end if;
  perform app.group_session_flags(true);
    select coalesce(jsonb_agg(to_jsonb(row)), '[]'::jsonb) into entries from (
      select v.member_id as id, p.display_name as name, v.revision, v.membership
      from app.gym_community_visitors v join app.profiles p on p.id = v.member_id
      where v.gym_id = gym.id and v.membership in ('pending','approved') and app.staff_account_active(v.member_id, gym.run_id)
      order by v.membership = 'pending' desc, v.updated_at, v.member_id limit 100
    ) row;
  perform set_config('app.group_session_management',prior_lookup,true);
  return entries;
end;
$$;

create function app.current_gym_communities() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if not app.authorized_actor_context_valid(null,null,null) then return null; end if;
  return (
    select coalesce(jsonb_agg(to_jsonb(row)), '[]'::jsonb) from (
      select g.id, g.name, g.location_label as location, v.following, v.membership
      from app.gym_community_visitors v join app.gym_community_applications g on g.id=v.gym_id
      where v.run_id=current_setting('app.current_run_id')::uuid and v.member_id=current_setting('app.current_profile_id')::uuid
        and (v.following or v.membership='approved') and g.status='approved' and g.published
        and app.staff_account_active(g.profile_id,g.run_id)
      order by g.name,g.id limit 100
    ) row
  );
end;
$$;

create function app.gym_message_inbox(requested_gym uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare gym app.gym_community_applications; entries jsonb;
  prior_lookup text := coalesce(current_setting('app.group_session_management',true),'');
begin
  gym := app.gym_engagement_gym(requested_gym);
  if gym.id is null or gym.profile_id <> current_setting('app.current_profile_id')::uuid then return null; end if;
  perform app.group_session_flags(true);
    select coalesce(jsonb_agg(jsonb_build_object('id',row.member_id,'name',p.display_name,'lastAt',row.last_at)
      order by row.last_at desc,row.member_id), '[]'::jsonb) into entries
    from (
      select m.member_id, max(m.created_at) as last_at from app.gym_private_messages m
      where m.gym_id=gym.id group by m.member_id order by max(m.created_at) desc,m.member_id limit 100
    ) row join app.profiles p on p.id=row.member_id;
  perform set_config('app.group_session_management',prior_lookup,true);
  return entries;
end;
$$;

create function app.gym_message_thread(requested_gym uuid, requested_member uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare gym app.gym_community_applications; actor uuid; member uuid; owner_view boolean; name text; messages jsonb;
  prior_lookup text := coalesce(current_setting('app.group_session_management',true),'');
begin
  gym := app.gym_engagement_gym(requested_gym);
  if gym.id is null then return null; end if;
  actor := current_setting('app.current_profile_id')::uuid;
  owner_view := actor = gym.profile_id;
  if owner_view <> (requested_member is not null) then return null; end if;
  member := coalesce(requested_member,actor);
  select coalesce(jsonb_agg(to_jsonb(row) order by row."createdAt",row.id),'[]'::jsonb) into messages from (
    select m.id, m.body, m.from_owner as "fromOwner", m.created_at as "createdAt"
    from app.gym_private_messages m where m.gym_id=gym.id and m.member_id=member
    order by m.created_at desc,m.id desc limit 100
  ) row;
  if owner_view then
    if messages = '[]'::jsonb then return null; end if;
    perform app.group_session_flags(true);
    select p.display_name into name from app.profiles p where p.id=member;
    perform set_config('app.group_session_management',prior_lookup,true);
  else name := gym.name;
  end if;
  return jsonb_build_object('owner',owner_view,'name',name,'messages',messages);
end;
$$;

create function app.send_gym_message(requested_gym uuid, requested_member uuid, message_id uuid, text_body text) returns text
language plpgsql security definer set search_path = '' as $$
declare gym app.gym_community_applications; actor uuid; member uuid; owner_view boolean; existing app.gym_private_messages;
  prior_management text := coalesce(current_setting('app.message_management',true),''); blocked boolean;
begin
  gym := app.gym_engagement_gym(requested_gym);
  if gym.id is null or message_id is null or text_body is null or char_length(btrim(text_body)) not between 1 and 4000
    or octet_length(text_body)>16000 then return 'unavailable'; end if;
  actor := current_setting('app.current_profile_id')::uuid;
  owner_view := actor = gym.profile_id;
  if owner_view <> (requested_member is not null) then return 'unavailable'; end if;
  member := coalesce(requested_member,actor);
  if member = gym.profile_id or not app.staff_account_active(member,gym.run_id) then return 'unavailable'; end if;

  perform 1 from app.gym_community_applications g where g.id=gym.id for share;
  gym := app.gym_engagement_gym(requested_gym);
  if gym.id is null then return 'unavailable'; end if;
  perform pg_advisory_xact_lock(hashtextextended('gym-message:' || gym.id::text || ':' || member::text,0));
  perform app.mail_lock_pair(gym.run_id,gym.profile_id,member);
  perform set_config('app.message_management','on',true);
  blocked := app.mail_blocked(gym.run_id,gym.profile_id,member);
  perform set_config('app.message_management',prior_management,true);
  if blocked then return 'unavailable'; end if;
  if owner_view and not exists(select 1 from app.gym_private_messages where gym_id=gym.id and member_id=member) then return 'unavailable'; end if;
  insert into app.gym_private_messages(id,gym_id,run_id,member_id,from_owner,body)
    values(message_id,gym.id,gym.run_id,member,owner_view,btrim(text_body)) on conflict(id) do nothing;
  select * into existing from app.gym_private_messages where id=message_id and gym_id=gym.id and member_id=member;
  return case when existing.from_owner=owner_view and existing.body=btrim(text_body) then 'saved' else 'conflict' end;
end;
$$;

alter function app.gym_engagement_gym(uuid) owner to app_owner;
alter function app.gym_community_state(uuid) owner to app_owner;
alter function app.change_gym_community(uuid,uuid,text,integer,uuid) owner to app_owner;
alter function app.gym_community_roster(uuid) owner to app_owner;
alter function app.current_gym_communities() owner to app_owner;
alter function app.gym_message_inbox(uuid) owner to app_owner;
alter function app.gym_message_thread(uuid,uuid) owner to app_owner;
alter function app.send_gym_message(uuid,uuid,uuid,text) owner to app_owner;
revoke all on function app.gym_engagement_gym(uuid), app.gym_community_state(uuid), app.change_gym_community(uuid,uuid,text,integer,uuid),
  app.gym_community_roster(uuid), app.current_gym_communities(), app.gym_message_inbox(uuid), app.gym_message_thread(uuid,uuid),
  app.send_gym_message(uuid,uuid,uuid,text) from public, anon, authenticated, service_role, app_runtime;
grant execute on function app.gym_community_state(uuid), app.change_gym_community(uuid,uuid,text,integer,uuid), app.gym_community_roster(uuid),
  app.current_gym_communities(), app.gym_message_inbox(uuid), app.gym_message_thread(uuid,uuid), app.send_gym_message(uuid,uuid,uuid,text) to app_runtime;

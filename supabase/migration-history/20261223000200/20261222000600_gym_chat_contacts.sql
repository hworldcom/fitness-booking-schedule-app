-- MOV-38. List gym threads in the current actor's shared Messages inbox.
create index gym_message_visitor_inbox
  on app.gym_private_messages(run_id, member_id, gym_id, created_at desc);

create function app.current_gym_chat_contacts() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  actor uuid;
  dataset uuid;
  contacts jsonb;
  prior_lookup text := coalesce(current_setting('app.group_session_management',true),'');
begin
  if not app.authorized_actor_context_valid(null,null,null) then return null; end if;
  actor := current_setting('app.current_profile_id')::uuid;
  dataset := current_setting('app.current_run_id')::uuid;

  perform app.group_session_flags(true);
  select coalesce(jsonb_agg(jsonb_build_object(
    'gymId', row.gym_id, 'memberId', row.contact_id,
    'name', row.contact_name, 'lastAt', row.last_at
  ) order by row.last_at desc, row.gym_id, row.contact_id), '[]'::jsonb)
  into contacts
  from (
    select g.id as gym_id,
      case when g.profile_id = actor then m.member_id end as contact_id,
      case when g.profile_id = actor then p.display_name else g.name end as contact_name,
      max(m.created_at) as last_at
    from app.gym_private_messages m
    join app.gym_community_applications g on g.id = m.gym_id and g.run_id = m.run_id
    left join app.profiles p on g.profile_id = actor and p.id = m.member_id
    where m.run_id = dataset and g.status = 'approved'
      and app.staff_account_active(g.profile_id, g.run_id)
      and ((g.profile_id = actor and p.display_name is not null)
        or (m.member_id = actor and g.profile_id <> actor and g.published))
    group by g.id, contact_id, contact_name
    order by last_at desc, g.id, contact_id
    limit 100
  ) row;
  perform set_config('app.group_session_management',prior_lookup,true);
  return contacts;
end;
$$;

alter function app.current_gym_chat_contacts() owner to app_owner;
revoke all on function app.current_gym_chat_contacts()
  from public, anon, authenticated, service_role, app_runtime;
grant execute on function app.current_gym_chat_contacts() to app_runtime;

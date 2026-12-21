-- MOV-426. Expose one total for the exact published coach profile.
create function app.public_coach_community_member_count(requested_slug text)
returns bigint language sql stable security definer
set search_path = ''
set app.group_session_management = 'on' as $$
  with hosts as materialized (
    select c.run_id, c.profile_id
    from app.coach_profiles c
    where c.public_slug = requested_slug
      and app.coach_website_is_public(c.run_id, c.profile_id)
    limit 2
  )
  select case when (select count(*) from hosts) = 1 then (
    select count(*)
    from hosts host
    join app.coach_community_memberships m
      on (m.run_id, m.coach_profile_id) = (host.run_id, host.profile_id)
    join app.demo_run_participants participant
      on (participant.run_id, participant.profile_id) = (m.run_id, m.member_profile_id)
    join app.profiles profile on profile.id = m.member_profile_id
    where m.active and participant.status = 'active'
      and profile.record_source = 'user' and profile.claimed_at is not null
  ) end;
$$;

alter function app.public_coach_community_member_count(text) owner to app_owner;
revoke all on function app.public_coach_community_member_count(text) from public, anon, authenticated, service_role;
grant execute on function app.public_coach_community_member_count(text) to app_runtime;

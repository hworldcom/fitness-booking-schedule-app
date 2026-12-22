-- MOV-474: expose a public coach only through the assigned, accepted gym roster link.
-- Match the existing gym appointment projection's restricted cross-RLS read.
create function app.gym_class_public_coach(requested_gym uuid, requested_member uuid) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('coach',jsonb_build_object(
    'slug',coach.public_slug,'displayName',coach.display_name,
    'portrait',case when coach.portrait_source is not null
      and coach.portrait_path is not null and coach.portrait_updated_at is not null
      then jsonb_build_object('source',coach.portrait_source,'path',coach.portrait_path,'updatedAt',coach.portrait_updated_at)
    end))
  from app.gym_community_applications gym
  join app.gym_team_members member on member.gym_id=gym.id and member.run_id=gym.run_id
  join app.coach_profiles coach on coach.run_id=member.run_id and coach.profile_id=member.linked_profile_id
  where gym.id=requested_gym and member.id=requested_member
    and gym.published and gym.status='approved' and app.staff_account_active(gym.profile_id,gym.run_id)
    and coach.marketplace_listed and app.staff_account_active(coach.profile_id,coach.run_id)
    and app.coach_website_is_public(coach.run_id,coach.profile_id)
$$;
alter function app.gym_class_public_coach(uuid,uuid) owner to postgres;
revoke all on function app.gym_class_public_coach(uuid,uuid)
  from public,anon,authenticated,service_role,app_runtime,app_notification_worker,app_media_worker;
grant execute on function app.gym_class_public_coach(uuid,uuid) to app_owner;

-- Replacing the helper preserves its owner and existing execution grants.
create or replace function app.gym_workspace_classes(requested_gym uuid, owner_view boolean) returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(jsonb_agg(app.gym_class_projection(row.id) ||
    case
      when owner_view then jsonb_build_object('instructorId',row.instructor_id,'published',row.published,'revision',row.revision)
      else coalesce(app.gym_class_public_coach(row.gym_id,row.instructor_id),'{}'::jsonb)
    end order by row.starts_at,row.id),'[]'::jsonb)
  from (
    select c.id,c.starts_at,c.gym_id,c.instructor_id,c.published,c.revision from app.gym_group_classes c
    where c.gym_id=requested_gym and (owner_view or c.published) and c.starts_at>statement_timestamp()
    order by c.starts_at,c.id limit 50
  ) row
$$;

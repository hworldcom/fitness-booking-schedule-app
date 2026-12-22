-- MOV-473. Explore reads future gym classes without exposing roster or reservation state.
create index gym_public_classes_discovery on app.gym_group_classes(starts_at, id) where published;

create function app.public_gym_classes(
  requested_dates date[], requested_categories text[], minimum_cents integer, maximum_cents integer,
  after_start timestamptz, after_id uuid
) returns setof jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('id',c.id,'name',c.name,'instructor',m.name,
    'startsAt',c.starts_at,'amountCents',c.amount_cents,'gym',app.gym_community_projection(g))
  from app.gym_group_classes c
  join app.gym_community_applications g on g.id=c.gym_id
  join app.gym_team_members m on m.gym_id=c.gym_id and m.id=c.instructor_id
  where c.published and c.starts_at>statement_timestamp()
    and g.status='approved' and g.published and app.staff_account_active(g.profile_id,g.run_id)
    and cardinality(requested_dates) between 0 and 14 and cardinality(requested_categories) between 0 and 8
    and (cardinality(requested_dates)=0 or (c.starts_at at time zone 'Europe/Berlin')::date=any(requested_dates))
    and (cardinality(requested_categories)=0 or g.disciplines && requested_categories)
    and c.amount_cents>=minimum_cents and (maximum_cents is null or c.amount_cents<=maximum_cents)
    and ((after_start is null and after_id is null) or (c.starts_at,c.id)>(after_start,after_id))
  order by c.starts_at,c.id limit 101;
$$;

alter function app.public_gym_classes(date[],text[],integer,integer,timestamptz,uuid) owner to app_owner;
revoke all on function app.public_gym_classes(date[],text[],integer,integer,timestamptz,uuid)
  from public, anon, authenticated, service_role, app_notification_worker, app_media_worker;
grant execute on function app.public_gym_classes(date[],text[],integer,integer,timestamptz,uuid) to app_runtime;

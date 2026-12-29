alter table app.gym_community_applications
  add column public_slug text check (
    char_length(public_slug) <= 64
    and public_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    and public_slug !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$'
  ),
  add constraint gym_community_public_slug_unique unique (public_slug);

create function app.assign_gym_public_slug() returns trigger
language plpgsql set search_path = '' as $$
declare
  base text;
  suffix integer := 1;
begin
  if tg_op = 'UPDATE' then
    if new.public_slug is distinct from old.public_slug then
      raise exception 'Gym profile URL is immutable' using errcode = '22023';
    end if;
    return new;
  end if;

  base := trim(both '-' from left(regexp_replace(lower(new.name collate "C"), '[^a-z0-9]+', '-', 'g'), 48));
  if base = '' or base ~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then
    base := 'gym';
  end if;

  -- The public namespace is global. Serialize allocation even when one name
  -- already ends with the suffix another name would receive.
  perform pg_advisory_xact_lock(hashtextextended('movx-gym-public-slug-allocation', 0));
  new.public_slug := base;
  while exists (select 1 from app.gym_community_applications where public_slug = new.public_slug) loop
    suffix := suffix + 1;
    new.public_slug := base || '-' || suffix::text;
  end loop;
  return new;
end
$$;
alter function app.assign_gym_public_slug() owner to app_owner;
revoke all on function app.assign_gym_public_slug() from public, anon, authenticated, app_runtime;

create trigger gym_public_slug_allocate
before insert or update of public_slug on app.gym_community_applications
for each row execute function app.assign_gym_public_slug();

create or replace function app.gym_community_projection(application app.gym_community_applications)
returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object('id',application.id,'name',application.name,'description',application.description,
    'disciplines',application.disciplines,'locationLabel',application.location_label,
    'latitude',application.latitude,'longitude',application.longitude,'publicSlug',application.public_slug);
$$;

create function app.public_gym_community_by_slug(requested_slug text) returns setof jsonb
language sql stable security definer set search_path = '' as $$
  select result.value
  from app.gym_community_applications gym
  cross join lateral app.public_gym_communities(gym.id, null, 1) result(value)
  where gym.public_slug = requested_slug
$$;
alter function app.public_gym_community_by_slug(text) owner to app_owner;
revoke all on function app.public_gym_community_by_slug(text) from public, anon, authenticated, app_runtime;
grant execute on function app.public_gym_community_by_slug(text) to app_runtime;

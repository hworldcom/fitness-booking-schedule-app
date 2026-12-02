-- MOV-327: public link access and marketplace discovery are separate choices.
-- Existing visible coaches stay listed; hidden coaches remain private because
-- every public profile/alias/booking gate still requires visibility='visible'.
alter table app.coach_profiles add column marketplace_listed boolean not null default true;

create function app.set_owned_coach_marketplace_listing(requested_listing boolean)
returns void language plpgsql security definer set search_path='' as $$
declare dataset uuid; coach uuid; flags jsonb;
begin
  if requested_listing is null or not app.authorized_actor_context_valid(null,null,null) then
    raise exception 'Coach listing actor is unavailable' using errcode='42501';
  end if;
  dataset:=current_setting('app.current_run_id',true)::uuid;
  coach:=current_setting('app.current_profile_id',true)::uuid;
  perform pg_advisory_xact_lock(hashtextextended(concat(dataset::text,':',coach::text),0));
  flags:=app.availability_enter();
  if not app.group_coach_enabled(dataset,coach,false) then
    raise exception 'Coach listing requires current approval' using errcode='42501';
  end if;
  perform 1 from app.coach_profiles where run_id=dataset and profile_id=coach for update;
  update app.coach_profiles set marketplace_listed=requested_listing
    where run_id=dataset and profile_id=coach and marketplace_listed is distinct from requested_listing;
  perform app.availability_leave(flags);
exception when others then
  if flags is not null then perform app.availability_leave(flags); end if;
  raise;
end $$;
alter function app.set_owned_coach_marketplace_listing(boolean) owner to app_owner;
revoke all on function app.set_owned_coach_marketplace_listing(boolean) from public,anon,authenticated,service_role;
grant execute on function app.set_owned_coach_marketplace_listing(boolean) to app_runtime;
comment on column app.coach_profiles.marketplace_listed is
  'Marketplace opt-in, separate from public profile visibility. Hidden profiles remain private regardless of this flag.';

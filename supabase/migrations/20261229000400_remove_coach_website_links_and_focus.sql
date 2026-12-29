-- MOV-520: preserve the header fields and media metadata while retiring unused content.
alter table app.coach_website_content
  drop constraint coach_website_content_valid,
  alter column content set default '{"brandLabel":"","introduction":""}'::jsonb;

create or replace function app.valid_coach_website_content(value jsonb)
returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(
    jsonb_typeof(value) = 'object'
    and (case when jsonb_typeof(value) = 'object'
         then value - array['brandLabel', 'introduction']
         end) = '{}'::jsonb
    and jsonb_typeof(value->'brandLabel') = 'string'
    and app.valid_coach_website_text(value->>'brandLabel', 80)
    and jsonb_typeof(value->'introduction') = 'string'
    and app.valid_coach_website_text(value->>'introduction', 220),
    false
  );
$$;

update app.coach_website_content
set content = content - array['focusLabels', 'languages', 'socialLinks', 'websiteUrl', 'links']
where content ?| array['focusLabels', 'languages', 'socialLinks', 'websiteUrl', 'links'];

alter table app.coach_website_content
  add constraint coach_website_content_valid check (app.valid_coach_website_content(content));

CREATE OR REPLACE FUNCTION app.public_coach_website(requested_slug text) RETURNS TABLE(profile_id uuid, public_slug text, revision integer, content jsonb, card_path text, hero_path text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select c.profile_id,c.public_slug,coalesce(w.revision,0),
    coalesce(w.content,'{"brandLabel":"","introduction":""}'::jsonb),w.card_path,w.hero_path
  from app.coach_profiles c left join app.coach_website_content w on w.run_id=c.run_id and w.profile_id=c.profile_id
  where c.public_slug=requested_slug and app.coach_website_is_public(c.run_id,c.profile_id)
$$;

CREATE OR REPLACE FUNCTION app.public_coach_website_cards(requested_profiles uuid[]) RETURNS TABLE(profile_id uuid, public_slug text, revision integer, content jsonb, card_path text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
begin
  if requested_profiles is null or cardinality(requested_profiles)>100 then raise exception 'coach website card batch invalid' using errcode='22023'; end if;
  return query select c.profile_id,c.public_slug,coalesce(w.revision,0),jsonb_build_object(
    'brandLabel',coalesce(w.content->>'brandLabel',''),
    'introduction',coalesce(w.content->>'introduction','')),w.card_path
    from app.coach_profiles c left join app.coach_website_content w on w.run_id=c.run_id and w.profile_id=c.profile_id
    where c.profile_id=any(requested_profiles) and app.coach_website_is_public(c.run_id,c.profile_id)
    order by c.profile_id limit 100;
end;
$$;

CREATE OR REPLACE FUNCTION app.mutate_owned_coach_website(expected_revision integer, requested_content jsonb, requested_card text, requested_hero text, banner_change boolean) RETURNS TABLE(previous_card_path text, previous_hero_path text, revision integer, content jsonb, card_path text, hero_path text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO ''
    AS $$
declare actor_profile uuid; actor_run uuid; selected_coach app.coach_profiles%rowtype;
  selected_website app.coach_website_content%rowtype; application_status text;
begin
  if not app.authorized_actor_context_valid(null,null,null) then raise exception 'coach website actor invalid' using errcode='42501'; end if;
  actor_profile:=current_setting('app.current_profile_id')::uuid; actor_run:=current_setting('app.current_run_id')::uuid;
  perform set_config('app.coach_profile_management','on',true);
  perform set_config('app.coach_application_management','on',true);
  select c.* into selected_coach from app.coach_profiles c where c.run_id=actor_run and c.profile_id=actor_profile for update;
  if not found then raise exception 'coach website forbidden' using errcode='42501'; end if;
  select a.status into application_status from app.coach_applications a where a.profile_id=actor_profile for share;
  if not selected_coach.is_demo and coalesce(application_status,'') not in ('pending','approved','rejected') then
    raise exception 'coach website forbidden' using errcode='42501'; end if;
  -- Old editor requests may still carry retired fields. Never persist them.
  if jsonb_typeof(requested_content) = 'object' then
    requested_content := requested_content - array[
      'approach', 'experience', 'faqs',
      'focusLabels', 'languages', 'socialLinks', 'websiteUrl', 'links'
    ];
  end if;
  if expected_revision is null or expected_revision<0 or expected_revision>=2147483647 or banner_change is null
    or (requested_content is null and not banner_change)
    or (requested_content is not null and not app.valid_coach_website_content(requested_content))
    or (not banner_change and (requested_card is not null or requested_hero is not null)) then
    raise exception 'coach website invalid' using errcode='22023'; end if;
  insert into app.coach_website_content(run_id,profile_id) values(actor_run,actor_profile) on conflict do nothing;
  select w.* into strict selected_website from app.coach_website_content w where w.run_id=actor_run and w.profile_id=actor_profile for update;
  if selected_website.revision<>expected_revision then raise exception 'coach website revision conflict' using errcode='P0001'; end if;
  if banner_change and requested_card is not null then
    if requested_hero is null or requested_card=requested_hero or split_part(requested_card,'/',1)<>actor_profile::text or split_part(requested_hero,'/',1)<>actor_profile::text
      or requested_card in (selected_website.card_path,selected_website.hero_path) or requested_hero in (selected_website.card_path,selected_website.hero_path)
      or not app.coach_website_banner_object_exists(requested_card,393216)
      or not app.coach_website_banner_object_exists(requested_hero,1048576)
    then raise exception 'coach website banner invalid' using errcode='22023'; end if;
  elsif banner_change and requested_hero is not null then raise exception 'coach website banner invalid' using errcode='22023'; end if;
  previous_card_path:=selected_website.card_path; previous_hero_path:=selected_website.hero_path;
  return query update app.coach_website_content w set
    content=coalesce(requested_content,w.content),
    card_path=case when banner_change then requested_card else w.card_path end,
    hero_path=case when banner_change then requested_hero else w.hero_path end,
    revision=w.revision+1,updated_at=clock_timestamp()
    where w.run_id=actor_run and w.profile_id=actor_profile
    returning previous_card_path,previous_hero_path,w.revision,w.content,w.card_path,w.hero_path;
  perform set_config('app.coach_profile_management','off',true);
  perform set_config('app.coach_application_management','off',true);
exception when others then
  perform set_config('app.coach_profile_management','off',true);
  perform set_config('app.coach_application_management','off',true);
  raise;
end;
$$;

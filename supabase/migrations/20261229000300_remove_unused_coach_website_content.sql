-- MOV-519: remove retired fields without changing the saved revision or banner.
alter table app.coach_website_content
  drop constraint coach_website_content_valid,
  alter column content set default '{"brandLabel":"","introduction":"","focusLabels":[],"links":[]}'::jsonb;

CREATE OR REPLACE FUNCTION app.valid_coach_website_content(value jsonb) RETURNS boolean
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO ''
    AS $_$
declare item jsonb; key text; platform text; host text;
begin
  if value is null or jsonb_typeof(value)<>'object' then return false; end if;
  if not value ?& array['brandLabel','introduction','focusLabels','links'] then return false; end if;
  for key in select jsonb_object_keys(value) loop
    if key not in ('brandLabel','introduction','focusLabels','links','socialLinks','languages','websiteUrl') then return false; end if;
  end loop;
  for key in select unnest(array['brandLabel','introduction']) loop
    if jsonb_typeof(value->key)<>'string' or not app.valid_coach_website_text(value->>key,
      case key when 'brandLabel' then 80 else 220 end) then return false; end if;
  end loop;
  if jsonb_typeof(value->'focusLabels')<>'array' or jsonb_typeof(value->'links')<>'array' then return false; end if;
  if jsonb_array_length(value->'focusLabels')>8 or jsonb_array_length(value->'links')>4 then return false; end if;
  for item in select * from jsonb_array_elements(value->'focusLabels') loop
    if jsonb_typeof(item)<>'string' or not app.valid_coach_website_text(item#>>'{}',60) or btrim(item#>>'{}')='' then return false; end if;
  end loop;
  if (select count(*) from jsonb_array_elements(value->'focusLabels')) <>
     (select count(distinct x) from jsonb_array_elements(value->'focusLabels') x) then return false; end if;
  for item in select * from jsonb_array_elements(value->'links') loop
    if jsonb_typeof(item)<>'object' then return false; end if;
    if (select count(*) from jsonb_object_keys(item))<>2 or not item ?& array['label','url']
      or jsonb_typeof(item->'label')<>'string' or jsonb_typeof(item->'url')<>'string'
      or not app.valid_coach_website_text(item->>'label',60) or btrim(item->>'label')=''
      or char_length(item->>'url')>2048 or (item->>'url') !~ '^https://[^/?#@[:space:]\\]+[.][^/?#@[:space:]\\]+([/?#][^[:space:]\\]*)?$'
      then return false; end if;
  end loop;

  if value ? 'languages' then
    if jsonb_typeof(value->'languages')<>'array' or jsonb_array_length(value->'languages')>8 then return false; end if;
    for item in select * from jsonb_array_elements(value->'languages') loop
      if jsonb_typeof(item)<>'string' or not app.valid_coach_website_text(item#>>'{}',60)
        or btrim(item#>>'{}')='' then return false; end if;
    end loop;
    if (select count(*) from jsonb_array_elements(value->'languages')) <>
      (select count(distinct lower(btrim(x))) from jsonb_array_elements_text(value->'languages') x) then return false; end if;
  end if;
  if value ? 'socialLinks' then
    if jsonb_typeof(value->'socialLinks')<>'object' then return false; end if;
    for platform in select jsonb_object_keys(value->'socialLinks') loop
      if platform not in ('instagram','facebook','linkedin') then return false; end if;
      if jsonb_typeof(value->'socialLinks'->platform)<>'string' then return false; end if;
      host:=platform||'[.]com';
      if value->'socialLinks'->>platform<>'' and (
        char_length(value->'socialLinks'->>platform)>2048 or
        (value->'socialLinks'->>platform) !~* ('^https://([a-z0-9]([a-z0-9-]*[a-z0-9])?[.])*'||host||'(:443)?([/?#][^[:space:]\\]*)?$')
      ) then return false; end if;
    end loop;
  end if;

  if value ? 'websiteUrl' then
    if jsonb_typeof(value->'websiteUrl')<>'string' then return false; end if;
    if value->>'websiteUrl'<>'' and (char_length(value->>'websiteUrl')>2048
      or (value->>'websiteUrl') !~ '^https://[^/?#@[:space:]\\]+[.][^/?#@[:space:]\\]+([/?#][^[:space:]\\]*)?$'
      or (value->>'websiteUrl') ~* '^https://[^/?#]*[.]localhost([/:?#]|$)') then return false; end if;
  end if;
  return true;
exception when others then return false;
end;
$_$;

update app.coach_website_content
set content = content - array['approach', 'experience', 'faqs']
where content ?| array['approach', 'experience', 'faqs'];

alter table app.coach_website_content
  add constraint coach_website_content_valid check (app.valid_coach_website_content(content));

CREATE OR REPLACE FUNCTION app.public_coach_website(requested_slug text) RETURNS TABLE(profile_id uuid, public_slug text, revision integer, content jsonb, card_path text, hero_path text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select c.profile_id,c.public_slug,coalesce(w.revision,0),
    coalesce(w.content,'{"brandLabel":"","introduction":"","focusLabels":[],"links":[]}'::jsonb),w.card_path,w.hero_path
  from app.coach_profiles c left join app.coach_website_content w on w.run_id=c.run_id and w.profile_id=c.profile_id
  where c.public_slug=requested_slug and app.coach_website_is_public(c.run_id,c.profile_id)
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
    requested_content := requested_content - array['approach', 'experience', 'faqs'];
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

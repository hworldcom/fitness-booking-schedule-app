alter table app.coach_group_sessions
  add column is_donation boolean not null default false,
  alter column maximum_participants drop not null,
  drop constraint coach_group_sessions_check4,
  add constraint coach_group_sessions_check4 check (
    minimum_participants between 1 and 100 and
    (maximum_participants is null or maximum_participants between minimum_participants and 100)
  );

-- Preserve function identity, ownership, grants, actor checks and lock order.
-- Refuse an unexpected function body instead of installing a partial change.
do $migration$
declare
  patch record;
  original text;
  expected_matches integer;
begin
  for patch in select * from (values
    ('app.group_session_command_before_types(text,jsonb)',
      'proposed.price_cents := (args->>''priceCents'')::integer;',
      $sql$proposed.price_cents := (args->>'priceCents')::integer;
    proposed.is_donation := coalesce(args->>'priceMode' = 'donation', false);
    if not (args ? 'maximumParticipants') or
      (args ? 'priceMode' and ((args->>'priceMode') is null
        or args->>'priceMode' not in ('free','paid','donation')
        or (args->>'priceMode' = 'free' and proposed.price_cents <> 0)
        or (args->>'priceMode' = 'paid' and proposed.price_cents <= 0))) then
      raise exception 'invalid group event terms' using errcode = 'P0001';
    end if;$sql$),
    ('app.group_session_command_before_types(text,jsonb)',
      'if expected_revision is null and (activity.title',
      $sql$if activity.is_donation and not (args ? 'priceMode') then
        raise exception 'group draft requires explicit price mode' using errcode = 'P0001';
      end if;
      if expected_revision is null and (activity.title$sql$),
    ('app.group_session_command_before_types(text,jsonb)',
      'activity.maximum_participants,activity.price_cents)',
      'activity.maximum_participants,activity.price_cents,activity.is_donation)'),
    ('app.group_session_command_before_types(text,jsonb)',
      'proposed.maximum_participants,proposed.price_cents)',
      'proposed.maximum_participants,proposed.price_cents,proposed.is_donation)'),
    ('app.group_session_command_before_types(text,jsonb)',
      'price_cents = proposed.price_cents,revision',
      'price_cents = proposed.price_cents,is_donation = proposed.is_donation,revision'),
    ('app.group_session_command_before_types(text,jsonb)',
      'minimum_participants,maximum_participants,price_cents)',
      'minimum_participants,maximum_participants,price_cents,is_donation)'),
    ('app.group_session_projection_before_types(uuid,uuid)',
      'and (select count(*) from app.coach_group_registrations where session_id = s.id and status in (''pending'',''active'')) < s.maximum_participants,',
      'and (s.maximum_participants is null or (select count(*) from app.coach_group_registrations where session_id = s.id and status in (''pending'',''active'')) < s.maximum_participants),'),
    ('app.group_session_projection_before_types(uuid,uuid)',
      ') from app.coach_group_sessions s join app.coach_profiles',
      ') || case when s.is_donation then jsonb_build_object(''priceMode'',''donation'') else ''{}''::jsonb end from app.coach_group_sessions s join app.coach_profiles'),
    ('app.guard_group_registration()',
      'if (select count(*) from app.coach_group_registrations where session_id=new.session_id and status in (''pending'',''active''))>=activity.maximum_participants',
      'if activity.maximum_participants is not null and (select count(*) from app.coach_group_registrations where session_id=new.session_id and status in (''pending'',''active''))>=activity.maximum_participants'),
    ('app.guard_group_session()',
      'new.maximum_participants,new.price_cents,new.currency',
      'new.maximum_participants,new.price_cents,new.is_donation,new.currency'),
    ('app.guard_group_session()',
      'old.maximum_participants,old.price_cents,old.currency',
      'old.maximum_participants,old.price_cents,old.is_donation,old.currency'),
    ('app.publish_group_session(uuid,integer)',
      $sql$'priceCents', root.price_cents
      );$sql$,
      $sql$'priceCents', root.price_cents
      ) || case when root.is_donation then jsonb_build_object('priceMode','donation') else '{}'::jsonb end;$sql$)
  ) as patches(signature, old_text, new_text)
  loop
    original := pg_catalog.pg_get_functiondef(patch.signature::regprocedure);
    -- The proposed-value tuple occurs in both the retry predicate and insert.
    expected_matches := case when patch.old_text = 'proposed.maximum_participants,proposed.price_cents)' then 2 else 1 end;
    if (length(original) - length(replace(original, patch.old_text, ''))) / length(patch.old_text)
      <> expected_matches then
      raise exception 'Unexpected group terms migration input in %', patch.signature;
    end if;
    execute replace(original, patch.old_text, patch.new_text);
  end loop;
end;
$migration$;

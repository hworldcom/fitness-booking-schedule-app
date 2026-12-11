-- MOV-326: owner scheduling authority is independent of public visibility.
-- Change only the two publication prerequisites. Keep public inventory gates,
-- actor/approval validation, locks, revisions and exact retry behavior intact.
do $owner_availability$
declare change record; definition text;
begin
  for change in select * from (values
    ('app.save_owned_effective_coach_availability(jsonb)',
     'app.group_coach_enabled(dataset,coach,true)',
     'app.group_coach_enabled(dataset,coach,false)'),
    ('app.assistant_coach_command(text,uuid,text,jsonb)',
     'coach.visibility<>''visible'' or coach.timezone<>''Europe/Berlin''',
     'coach.timezone<>''Europe/Berlin''')
  ) changes(signature, before_text, after_text)
  loop
    definition := pg_catalog.pg_get_functiondef(change.signature::regprocedure);
    if (length(definition)-length(replace(definition,change.before_text,''))) <> length(change.before_text) then
      raise exception 'Owner availability migration found an unexpected definition: %',change.signature;
    end if;
    execute replace(definition,change.before_text,change.after_text);
  end loop;
end;
$owner_availability$;

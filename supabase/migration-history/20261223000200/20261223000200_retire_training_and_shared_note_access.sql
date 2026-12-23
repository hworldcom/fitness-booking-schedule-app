-- MOV-480: retire backend access to the former My Training and shared notes.
-- Existing rows, receipts and the surrounding booking history remain intact.
revoke execute on function app.athlete_training_command(text,jsonb)
  from app_runtime;
revoke execute on function app.claim_training_reminders(),
  app.prepare_training_reminder(uuid,uuid),
  app.finish_training_reminder(uuid,uuid,text,text)
  from app_notification_worker;

-- The original shared-shaped read also carries the coach's plan. Keep that
-- compatible response and hide the retired list and its old replay payloads
-- from the forced-RLS command owner.
create policy current_notes_entries on app.session_note_entries
  as restrictive for all to app_owner
  using (kind = 'private') with check (kind = 'private');

create policy current_notes_operations on app.session_note_operations
  as restrictive for all to app_owner
  using (kind in ('plan', 'private')) with check (kind in ('plan', 'private'));

create or replace function app.session_notes_command(action text, args jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare flags jsonb; answer jsonb;
begin
  if not app.authorized_actor_context_valid(null,null,null) then
    raise exception 'notes forbidden' using errcode = '42501';
  end if;
  if action = 'save' and args->>'kind' = 'shared' then
    raise exception 'shared note writes are retired' using errcode = '42501';
  end if;
  flags := app.mail_trigger_enter();
  answer := app.session_notes_impl(action,args);
  perform app.mail_trigger_leave(flags);
  return answer;
exception when others then
  if flags is not null then perform app.mail_trigger_leave(flags); end if;
  raise;
end $$;

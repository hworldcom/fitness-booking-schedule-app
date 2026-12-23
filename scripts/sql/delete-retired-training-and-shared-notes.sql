-- MOV-479. Run inside an explicit operator transaction on a reviewed target
-- after backing up and verifying exactly the rows to be removed.
set local lock_timeout = '5s';
set local statement_timeout = '60s';
set local row_security = off;

lock table app.athlete_training_entries, app.athlete_training_commands,
  app.training_video_operations, app.session_note_entries,
  app.session_note_operations in share row exclusive mode;

do $$
begin
  if has_function_privilege('app_runtime', 'app.athlete_training_command(text,jsonb)', 'execute')
    or has_function_privilege('app_notification_worker', 'app.claim_training_reminders()', 'execute')
    or has_function_privilege('app_notification_worker', 'app.prepare_training_reminder(uuid,uuid)', 'execute')
    or has_function_privilege('app_notification_worker', 'app.finish_training_reminder(uuid,uuid,text,text)', 'execute')
    or position('shared note writes are retired' in pg_get_functiondef('app.session_notes_command(text,jsonb)'::regprocedure)) = 0
    or not exists (select 1 from pg_policies
      where schemaname = 'app' and tablename = 'session_note_entries'
        and policyname = 'current_notes_entries' and permissive = 'RESTRICTIVE')
    or not exists (select 1 from pg_policies
      where schemaname = 'app' and tablename = 'session_note_operations'
        and policyname = 'current_notes_operations' and permissive = 'RESTRICTIVE') then
    raise exception 'Retire training and shared-note access before deleting records';
  end if;

  if exists (select 1 from app.athlete_training_reminders where state in ('claimed', 'sending')) then
    raise exception 'Reconcile the retired reminder handoffs before deleting records';
  end if;
end;
$$;

with
  logs as (delete from app.athlete_training_entries returning 1),
  training_receipts as (delete from app.athlete_training_commands returning 1),
  training_video_receipts as (delete from app.training_video_operations returning 1),
  shared_notes as (delete from app.session_note_entries where kind = 'shared' returning 1),
  shared_receipts as (delete from app.session_note_operations where kind = 'shared' returning 1)
select jsonb_build_object(
  'trainingLogs', (select count(*) from logs),
  'trainingCommandCopies', (select count(*) from training_receipts),
  'trainingVideoCopies', (select count(*) from training_video_receipts),
  'sharedNotes', (select count(*) from shared_notes),
  'sharedReceipts', (select count(*) from shared_receipts)
) as deleted;

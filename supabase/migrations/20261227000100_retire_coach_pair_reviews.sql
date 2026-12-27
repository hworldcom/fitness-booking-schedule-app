do $migration$
begin
  perform set_config('lock_timeout', '5s', true);
  lock table app.coach_pair_reviews, app.coach_review_moderation_audit
    in access exclusive mode;

  if exists (select 1 from app.coach_pair_reviews)
     or exists (select 1 from app.coach_review_moderation_audit) then
    raise exception 'Coach review retirement requires empty review and moderation tables.';
  end if;

  drop function app.public_coach_review_page(text, timestamptz, uuid);
  drop function app.public_coach_review_summaries(text[]);
  drop function app.mutate_coach_pair_review(jsonb);
  drop function app.current_coach_pair_review(text);
  drop table app.coach_review_moderation_audit;
  drop table app.coach_pair_reviews;
  drop function app.valid_coach_review_text(text, integer, integer);
end;
$migration$;

-- MOV-288: expand the coach directory with owner-scoped class and community sources.
-- Legacy filters still return the original projection and ignore the new sources.
CREATE OR REPLACE FUNCTION app.current_coach_customers(
  requested_filter text, requested_limit integer, requested_search text,
  before_at timestamptz, before_key text
) RETURNS TABLE(projection jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  actor uuid;
  dataset uuid;
  reference_time timestamptz := statement_timestamp();
  customer_view boolean := requested_filter IN ('customers','attendees','followers','external-customers');
  community_visible boolean := false;
  previous_group text := coalesce(current_setting('app.group_session_management', true), '');
BEGIN
  IF NOT app.authorized_actor_context_valid(NULL, NULL, NULL) THEN
    RAISE EXCEPTION 'customer roster forbidden' USING errcode = '42501';
  END IF;
  IF requested_filter IS NULL
    OR requested_filter NOT IN ('all','connected','unconnected','external','customers','attendees','followers','external-customers')
    OR requested_limit IS NULL OR requested_limit NOT BETWEEN 1 AND 51
    OR requested_search IS NULL OR char_length(requested_search) > 120
    OR requested_search ~ '[[:cntrl:]]'
    OR (NOT customer_view AND requested_search <> '')
    OR (before_at IS NULL) <> (before_key IS NULL)
    OR (before_key IS NOT NULL AND before_key !~ '^[pe]:[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$') THEN
    RAISE EXCEPTION 'customer roster page invalid' USING errcode = '22023';
  END IF;

  actor := current_setting('app.current_profile_id')::uuid;
  dataset := current_setting('app.current_run_id')::uuid;
  PERFORM app.connection_access_flags(true);
  IF NOT EXISTS (
    SELECT 1 FROM app.coach_profiles c
    LEFT JOIN app.coach_applications a ON a.profile_id = c.profile_id
    WHERE c.run_id = dataset AND c.profile_id = actor
      AND (c.is_demo OR a.status IN ('approved','suspended'))
  ) THEN RAISE EXCEPTION 'customer roster forbidden' USING errcode = '42501'; END IF;

  IF customer_view THEN
    PERFORM set_config('app.group_session_management', 'on', true);
    community_visible := app.group_coach_enabled(dataset, actor, false);
    IF requested_filter = 'followers' AND NOT community_visible THEN
      RAISE EXCEPTION 'community followers unavailable' USING errcode = '42501';
    END IF;
  END IF;

  RETURN QUERY
  WITH contacts AS MATERIALIZED (
    SELECT e.* FROM app.coach_external_clients e
    WHERE e.run_id = dataset AND e.coach_profile_id = actor
  ), bookings AS MATERIALIZED (
    SELECT b.id, b.client_profile_id, b.external_client_id, b.scheduled_start_at, b.created_at
    FROM app.coach_private_bookings b
    WHERE b.run_id = dataset AND b.coach_profile_id = actor
      AND b.credit_projection_id IS NULL AND b.status IN ('confirmed','completed')
      AND b.client_profile_id IS DISTINCT FROM actor
  ), pairs AS MATERIALIZED (
    SELECT p.* FROM app.coach_athlete_connection_pairs p
    WHERE p.run_id = dataset AND p.coach_profile_id = actor
  ), attendance AS MATERIALIZED (
    SELECT r.athlete_profile_id AS id,
      max(s.starts_at) FILTER (WHERE s.starts_at <= reference_time) AS last_at,
      min(s.starts_at) FILTER (WHERE s.starts_at > reference_time) AS next_at,
      max(r.created_at) AS created_at
    FROM app.coach_group_sessions s
    JOIN app.coach_group_registrations r ON (r.run_id, r.session_id) = (s.run_id, s.id)
    WHERE customer_view AND s.run_id = dataset AND s.coach_profile_id = actor
      AND s.status = 'confirmed' AND r.status = 'active' AND r.decision = 'approved'
    GROUP BY r.athlete_profile_id
  ), followers AS MATERIALIZED (
    SELECT f.follower_profile_id AS id
    FROM app.coach_community_follows f
    JOIN app.demo_run_participants participant
      ON (participant.run_id, participant.profile_id) = (f.run_id, f.follower_profile_id)
    JOIN app.profiles p ON p.id = f.follower_profile_id
    WHERE community_visible AND f.run_id = dataset AND f.coach_profile_id = actor AND f.active
      AND participant.status = 'active' AND p.record_source = 'user' AND p.claimed_at IS NOT NULL
  ), members AS MATERIALIZED (
    SELECT m.member_profile_id AS id, m.updated_at
    FROM app.coach_community_memberships m
    JOIN app.demo_run_participants participant
      ON (participant.run_id, participant.profile_id) = (m.run_id, m.member_profile_id)
    JOIN app.profiles p ON p.id = m.member_profile_id
    WHERE community_visible AND m.run_id = dataset AND m.coach_profile_id = actor AND m.active
      AND participant.status = 'active' AND p.record_source = 'user' AND p.claimed_at IS NOT NULL
  ), people AS (
    SELECT b.client_profile_id AS id FROM bookings b WHERE b.client_profile_id IS NOT NULL
    UNION SELECT p.athlete_profile_id FROM pairs p
    UNION SELECT e.linked_profile_id FROM contacts e WHERE e.linked_profile_id IS NOT NULL
    UNION SELECT at.id FROM attendance at
    UNION SELECT f.id FROM followers f
    UNION SELECT m.id FROM members m
  ), registered AS (
    SELECT 'p:' || person.id::text AS key, person.id AS profile_id,
      e.id AS external_client_id, person.display_name AS name,
      greatest(dates.last_at, at.last_at) AS last_at, least(dates.next_at, at.next_at) AS next_at,
      coalesce(greatest(dates.last_at, at.last_at),
        greatest(person.created_at, dates.created_at, at.created_at, m.updated_at, a.created_at, e.created_at)) AS sort_at,
      b.id AS booking_id, app.connection_attempt_projection(a.id) AS connection,
      coalesce(a.status NOT IN ('pending','accepted'), true)
        AND b.id IS NOT NULL
        AND app.connection_pair_eligible(jsonb_populate_record(NULL::app.coach_athlete_connection_pairs,
          jsonb_build_object('run_id',dataset,'coach_profile_id',actor,'athlete_profile_id',person.id))) AS can_send,
      CASE WHEN a.status = 'accepted' THEN 'connected'
        WHEN a.status = 'pending' THEN 'pending' ELSE 'unconnected' END AS status,
      at.id IS NOT NULL AS attendee, f.id IS NOT NULL AS follower, m.id IS NOT NULL AS community_member,
      (b.id IS NOT NULL OR pair.id IS NOT NULL OR e.id IS NOT NULL) AS roster_relationship
    FROM people entry JOIN app.profiles person ON person.id = entry.id
    LEFT JOIN attendance at ON at.id = person.id
    LEFT JOIN followers f ON f.id = person.id
    LEFT JOIN members m ON m.id = person.id
    LEFT JOIN pairs pair ON pair.athlete_profile_id = person.id
    LEFT JOIN LATERAL (
      SELECT attempt.* FROM app.coach_athlete_connection_attempts attempt
      WHERE attempt.pair_id = pair.id ORDER BY attempt.attempt_number DESC LIMIT 1
    ) a ON true
    LEFT JOIN LATERAL (
      SELECT max(x.scheduled_start_at) FILTER (WHERE x.scheduled_start_at <= reference_time) AS last_at,
        min(x.scheduled_start_at) FILTER (WHERE x.scheduled_start_at > reference_time) AS next_at,
        max(x.created_at) AS created_at
      FROM bookings x WHERE x.client_profile_id = person.id
    ) dates ON true
    LEFT JOIN LATERAL (
      SELECT x.id FROM bookings x WHERE x.client_profile_id = person.id
      ORDER BY x.scheduled_start_at DESC, x.id DESC LIMIT 1
    ) b ON true
    LEFT JOIN LATERAL (
      SELECT x.id, x.created_at FROM contacts x WHERE x.linked_profile_id = person.id
      ORDER BY x.created_at DESC, x.id DESC LIMIT 1
    ) e ON true
  ), unlinked AS (
    SELECT 'e:' || e.id::text AS key, NULL::uuid AS profile_id,
      e.id AS external_client_id, e.name, dates.last_at, dates.next_at,
      coalesce(dates.last_at,e.created_at) AS sort_at,
      NULL::uuid AS booking_id, NULL::jsonb AS connection, false AS can_send, 'external'::text AS status,
      false AS attendee, false AS follower, false AS community_member, true AS roster_relationship
    FROM contacts e
    LEFT JOIN LATERAL (
      SELECT max(b.scheduled_start_at) FILTER (WHERE b.scheduled_start_at <= reference_time) AS last_at,
        min(b.scheduled_start_at) FILTER (WHERE b.scheduled_start_at > reference_time) AS next_at
      FROM bookings b WHERE b.external_client_id = e.id
    ) dates ON true
    WHERE e.linked_profile_id IS NULL
  ), rows AS (SELECT * FROM registered UNION ALL SELECT * FROM unlinked)
  SELECT jsonb_build_object('key',r.key,'profileId',r.profile_id,'externalClientId',r.external_client_id,
    'name',r.name,'lastSessionAt',r.last_at,'nextSessionAt',r.next_at,'sortAt',r.sort_at,
    'bookingId',r.booking_id,'connection',r.connection,'canSend',r.can_send,'status',r.status)
    || CASE WHEN customer_view THEN jsonb_build_object(
      'attendee',r.attendee,'follower',r.follower,'communityMember',r.community_member,
      'rosterRelationship',r.roster_relationship
    ) ELSE '{}'::jsonb END
  FROM rows r
  WHERE (requested_filter IN ('all','customers') OR r.status = requested_filter
      OR (requested_filter = 'unconnected' AND r.status = 'pending')
      OR (requested_filter = 'attendees' AND r.attendee)
      OR (requested_filter = 'followers' AND r.follower)
      OR (requested_filter = 'external-customers' AND r.external_client_id IS NOT NULL))
    AND (requested_search = '' OR strpos(lower(r.name), lower(requested_search)) > 0)
    AND (before_at IS NULL OR (r.sort_at,r.key) < (before_at,before_key))
  ORDER BY r.sort_at DESC, r.key DESC LIMIT requested_limit;

  PERFORM set_config('app.group_session_management', previous_group, true);
  PERFORM app.connection_access_flags(false);
EXCEPTION WHEN OTHERS THEN
  PERFORM set_config('app.group_session_management', previous_group, true);
  PERFORM app.connection_access_flags(false);
  RAISE;
END;
$$;
ALTER FUNCTION app.current_coach_customers(text,integer,text,timestamptz,text) OWNER TO app_owner;
REVOKE ALL ON FUNCTION app.current_coach_customers(text,integer,text,timestamptz,text)
  FROM PUBLIC, anon, authenticated, service_role, app_notification_worker, app_media_worker;
GRANT EXECUTE ON FUNCTION app.current_coach_customers(text,integer,text,timestamptz,text) TO app_runtime;

CREATE OR REPLACE FUNCTION app.current_coach_athletes(
  requested_filter text, requested_limit integer,
  before_at timestamptz DEFAULT NULL, before_key text DEFAULT NULL
) RETURNS TABLE(projection jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
  IF NOT app.authorized_actor_context_valid(NULL, NULL, NULL) THEN
    RAISE EXCEPTION 'athlete roster forbidden' USING errcode = '42501';
  END IF;
  IF requested_filter IS NULL OR requested_filter NOT IN ('all','connected','unconnected','external') THEN
    RAISE EXCEPTION 'athlete roster page invalid' USING errcode = '22023';
  END IF;
  RETURN QUERY
  SELECT c.projection
  FROM app.current_coach_customers(requested_filter, requested_limit, '', before_at, before_key) c;
END;
$$;

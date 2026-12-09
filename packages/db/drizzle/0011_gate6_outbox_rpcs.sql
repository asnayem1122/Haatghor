CREATE OR REPLACE FUNCTION "public"."claim_pending_outbox_events_by_types"(
  p_limit int,
  p_lease_seconds int,
  p_event_types text[]
)
RETURNS TABLE (
  id uuid,
  tenant_id uuid,
  event_type text,
  payload_json jsonb,
  attempts int,
  max_attempts int,
  lease_token uuid
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
#variable_conflict use_column
BEGIN
  IF p_event_types IS NULL OR COALESCE(array_length(p_event_types, 1), 0) = 0 THEN
    RETURN;
  END IF;

  UPDATE public.outbox_events AS oe
  SET
    status = 'dead_letter',
    lease_token = NULL,
    lease_expires_at = NULL,
    last_error = COALESCE(oe.last_error, 'Lease expired after reaching max_attempts'),
    updated_at = now()
  WHERE oe.event_type = ANY(p_event_types)
    AND oe.status = 'processing'
    AND oe.lease_expires_at <= now()
    AND oe.attempts >= oe.max_attempts;

  RETURN QUERY
  WITH candidates AS (
    SELECT oe.id
    FROM public.outbox_events AS oe
    WHERE oe.event_type = ANY(p_event_types)
      AND (
        (oe.status = 'pending' AND oe.next_attempt_at <= now())
        OR (oe.status = 'processing' AND oe.lease_expires_at <= now())
      )
      AND oe.attempts < oe.max_attempts
    ORDER BY oe.next_attempt_at ASC, oe.created_at ASC
    LIMIT GREATEST(0, COALESCE(p_limit, 10))
    FOR UPDATE OF oe SKIP LOCKED
  )
  UPDATE public.outbox_events AS oe
  SET
    status = 'processing',
    attempts = oe.attempts + 1,
    lease_token = uuidv7(),
    lease_expires_at = now() + make_interval(secs => GREATEST(1, COALESCE(p_lease_seconds, 60))),
    updated_at = now()
  FROM candidates AS c
  WHERE oe.id = c.id
  RETURNING
    oe.id,
    oe.tenant_id,
    oe.event_type,
    oe.payload_json,
    oe.attempts,
    oe.max_attempts,
    oe.lease_token;
END;
$$;
--> statement-breakpoint
ALTER FUNCTION "public"."claim_pending_outbox_events_by_types"(int, int, text[]) OWNER TO "haatghor_migrator";
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."claim_pending_outbox_events_by_types"(int, int, text[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."claim_pending_outbox_events_by_types"(int, int, text[]) TO "haatghor_app";
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "public"."prune_old_outbox_events"(
  p_completed_days int DEFAULT 7,
  p_dead_letter_days int DEFAULT 30,
  p_batch_limit int DEFAULT 1000
)
RETURNS TABLE (
  completed_deleted int,
  dead_letter_deleted int
)
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_completed_days int := GREATEST(7, COALESCE(p_completed_days, 7));
  v_dead_letter_days int := GREATEST(30, COALESCE(p_dead_letter_days, 30));
  v_batch_limit int := LEAST(GREATEST(1, COALESCE(p_batch_limit, 1000)), 5000);
  v_completed_deleted int := 0;
  v_dead_letter_deleted int := 0;
  v_remaining int := 0;
BEGIN
  DELETE FROM public.outbox_events AS oe
  WHERE oe.id IN (
    SELECT cand.id
    FROM public.outbox_events AS cand
    WHERE cand.status = 'completed'
      AND cand.processed_at IS NOT NULL
      AND cand.processed_at <= now() - make_interval(days => v_completed_days)
    ORDER BY cand.processed_at ASC
    LIMIT v_batch_limit
  );
  GET DIAGNOSTICS v_completed_deleted = ROW_COUNT;

  v_remaining := v_batch_limit - v_completed_deleted;
  IF v_remaining > 0 THEN
    DELETE FROM public.outbox_events AS oe
    WHERE oe.id IN (
      SELECT cand.id
      FROM public.outbox_events AS cand
      WHERE cand.status = 'dead_letter'
        AND cand.updated_at <= now() - make_interval(days => v_dead_letter_days)
      ORDER BY cand.updated_at ASC
      LIMIT v_remaining
    );
    GET DIAGNOSTICS v_dead_letter_deleted = ROW_COUNT;
  END IF;

  completed_deleted := v_completed_deleted;
  dead_letter_deleted := v_dead_letter_deleted;
  RETURN NEXT;
END;
$$;
--> statement-breakpoint
ALTER FUNCTION "public"."prune_old_outbox_events"(int, int, int) OWNER TO "haatghor_migrator";
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."prune_old_outbox_events"(int, int, int) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."prune_old_outbox_events"(int, int, int) TO "haatghor_app";

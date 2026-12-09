ALTER TABLE "tenant_gateway_configs" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "outbox_events" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE DELETE ON TABLE "outbox_events" FROM "haatghor_app";
--> statement-breakpoint
GRANT INSERT, UPDATE, DELETE ON TABLE "domains" TO "haatghor_app";
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "public"."claim_pending_outbox_events"(
  p_limit int,
  p_lease_seconds int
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
  UPDATE public.outbox_events AS oe
  SET
    status = 'dead_letter',
    lease_token = NULL,
    lease_expires_at = NULL,
    last_error = COALESCE(oe.last_error, 'Lease expired after reaching max_attempts'),
    updated_at = now()
  WHERE oe.status = 'processing'
    AND oe.lease_expires_at <= now()
    AND oe.attempts >= oe.max_attempts;

  RETURN QUERY
  WITH candidates AS (
    SELECT oe.id
    FROM public.outbox_events AS oe
    WHERE (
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
ALTER FUNCTION "public"."claim_pending_outbox_events"(int, int) OWNER TO "haatghor_migrator";
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."claim_pending_outbox_events"(int, int) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."claim_pending_outbox_events"(int, int) TO "haatghor_app";
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "public"."find_expired_byog_reservations"(p_limit int)
RETURNS TABLE (
  tenant_id uuid,
  order_id uuid
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT o.tenant_id, o.id AS order_id
  FROM public.orders AS o
  WHERE o.payment_method = 'byog_sslcommerz'
    AND o.payment_status = 'pending_payment'
    AND o.order_status = 'pending'
    AND o.restocked_at IS NULL
    AND o.reservation_expires_at IS NOT NULL
    AND o.reservation_expires_at <= now()
  ORDER BY o.reservation_expires_at ASC
  LIMIT GREATEST(0, COALESCE(p_limit, 50));
$$;
--> statement-breakpoint
ALTER FUNCTION "public"."find_expired_byog_reservations"(int) OWNER TO "haatghor_migrator";
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."find_expired_byog_reservations"(int) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."find_expired_byog_reservations"(int) TO "haatghor_app";

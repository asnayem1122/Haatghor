CREATE TABLE "tenant_gateway_configs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"store_id_ciphertext" text NOT NULL,
	"store_passwd_ciphertext" text NOT NULL,
	"store_id_last4" text NOT NULL,
	"store_passwd_last4" text NOT NULL,
	"is_sandbox" boolean DEFAULT true NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenant_gateway_configs_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "tenant_gateway_configs_tenant_provider_unique" UNIQUE("tenant_id","provider"),
	CONSTRAINT "tenant_gateway_configs_provider_check" CHECK ("tenant_gateway_configs"."provider" IN ('sslcommerz'))
);
--> statement-breakpoint
ALTER TABLE "tenant_gateway_configs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "outbox_events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"event_type" text NOT NULL,
	"dedupe_key" text,
	"payload_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"next_attempt_at" timestamp with time zone DEFAULT now() NOT NULL,
	"lease_token" uuid,
	"lease_expires_at" timestamp with time zone,
	"last_error" text,
	"processed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "outbox_events_event_type_check" CHECK ("outbox_events"."event_type" IN ('domain.host_cache.invalidate', 'payment.sslcommerz.reconcile')),
	CONSTRAINT "outbox_events_status_check" CHECK ("outbox_events"."status" IN ('pending', 'processing', 'completed', 'dead_letter')),
	CONSTRAINT "outbox_events_attempts_check" CHECK ("outbox_events"."attempts" >= 0 AND "outbox_events"."max_attempts" > 0)
);
--> statement-breakpoint
ALTER TABLE "outbox_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "domains" DROP CONSTRAINT "domains_hostname_unique";--> statement-breakpoint
ALTER TABLE "orders" DROP CONSTRAINT "orders_payment_method_check";--> statement-breakpoint
ALTER TABLE "orders" DROP CONSTRAINT "orders_payment_status_check";--> statement-breakpoint
ALTER TABLE "orders" DROP CONSTRAINT "orders_payment_fulfillment_gate_check";--> statement-breakpoint
ALTER TABLE "orders" DROP CONSTRAINT "orders_cod_mfs_null_check";--> statement-breakpoint
ALTER TABLE "orders" DROP CONSTRAINT "orders_manual_mfs_fields_check";--> statement-breakpoint
ALTER TABLE "order_events" DROP CONSTRAINT "order_events_actor_type_check";--> statement-breakpoint
ALTER TABLE "domains" ADD COLUMN "verification_token" text;--> statement-breakpoint
ALTER TABLE "domains" ADD COLUMN "last_checked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "domains" ADD COLUMN "last_error" text;--> statement-breakpoint
ALTER TABLE "domains" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "reservation_expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "gateway_provider" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "gateway_tran_id" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "gateway_val_id" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "gateway_session_key" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "gateway_url" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "late_payment_flagged_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "refunded_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "refunded_by" text;--> statement-breakpoint
ALTER TABLE "tenant_gateway_configs" ADD CONSTRAINT "tenant_gateway_configs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "outbox_events" ADD CONSTRAINT "outbox_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "outbox_events_tenant_active_dedupe_unique" ON "outbox_events" USING btree ("tenant_id","dedupe_key") WHERE "outbox_events"."dedupe_key" IS NOT NULL AND "outbox_events"."status" IN ('pending', 'processing');--> statement-breakpoint
CREATE INDEX "outbox_events_pending_poll_idx" ON "outbox_events" USING btree ("next_attempt_at","created_at") WHERE "outbox_events"."status" = 'pending';--> statement-breakpoint
CREATE INDEX "outbox_events_processing_lease_idx" ON "outbox_events" USING btree ("lease_expires_at") WHERE "outbox_events"."status" = 'processing';--> statement-breakpoint
CREATE INDEX "outbox_events_tenant_status_created_idx" ON "outbox_events" USING btree ("tenant_id","status","created_at");--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_refunded_by_user_id_fk" FOREIGN KEY ("refunded_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "domains_verified_hostname_unique" ON "domains" USING btree ("hostname") WHERE "domains"."verified_at" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "orders_tenant_gateway_tran_unique" ON "orders" USING btree ("tenant_id","gateway_tran_id") WHERE "orders"."gateway_tran_id" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "orders_tenant_gateway_val_unique" ON "orders" USING btree ("tenant_id","gateway_val_id") WHERE "orders"."gateway_val_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "orders_tenant_pending_byog_phone_idx" ON "orders" USING btree ("tenant_id","customer_phone") WHERE "orders"."payment_status" = 'pending_payment' AND "orders"."order_status" <> 'cancelled';--> statement-breakpoint
CREATE INDEX "orders_byog_reservation_expiry_idx" ON "orders" USING btree ("reservation_expires_at") WHERE "orders"."payment_method" = 'byog_sslcommerz' AND "orders"."payment_status" = 'pending_payment' AND "orders"."order_status" = 'pending' AND "orders"."restocked_at" IS NULL;--> statement-breakpoint
ALTER TABLE "domains" ADD CONSTRAINT "domains_tenant_hostname_unique" UNIQUE("tenant_id","hostname");--> statement-breakpoint
ALTER TABLE "domains" ADD CONSTRAINT "domains_hostname_format_check" CHECK (length("domains"."hostname") <= 253 AND "domains"."hostname" !~ '\s');--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_byog_sslcommerz_fields_check" CHECK ("orders"."payment_method" <> 'byog_sslcommerz' OR ("orders"."total_paisa" > 0 AND "orders"."mfs_provider" IS NULL AND "orders"."mfs_receiver_number" IS NULL AND "orders"."mfs_sender_phone" IS NULL AND "orders"."mfs_trx_id" IS NULL AND "orders"."mfs_verified_at" IS NULL AND "orders"."mfs_verified_by" IS NULL AND "orders"."gateway_provider" = 'sslcommerz' AND "orders"."gateway_tran_id" IS NOT NULL AND "orders"."reservation_expires_at" IS NOT NULL AND "orders"."payment_status" IN ('pending_payment', 'paid', 'refunded') AND ("orders"."payment_status" NOT IN ('paid', 'refunded') OR "orders"."gateway_val_id" IS NOT NULL) AND (("orders"."payment_status" = 'refunded' AND "orders"."refunded_at" IS NOT NULL) OR ("orders"."payment_status" <> 'refunded' AND "orders"."refunded_at" IS NULL AND "orders"."refunded_by" IS NULL))));--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_payment_method_check" CHECK ("orders"."payment_method" IN ('cod', 'manual_mfs', 'byog_sslcommerz'));--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_payment_status_check" CHECK ("orders"."payment_status" IN ('unpaid', 'pending_payment', 'pending_verification', 'paid', 'rejected', 'refunded'));--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_payment_fulfillment_gate_check" CHECK ("orders"."payment_method" = 'cod' OR "orders"."payment_status" = 'paid' OR ("orders"."payment_status" = 'refunded' AND "orders"."order_status" IN ('cancelled', 'returned')) OR "orders"."order_status" IN ('pending', 'cancelled'));--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_cod_mfs_null_check" CHECK ("orders"."payment_method" <> 'cod' OR ("orders"."mfs_provider" IS NULL AND "orders"."mfs_receiver_number" IS NULL AND "orders"."mfs_sender_phone" IS NULL AND "orders"."mfs_trx_id" IS NULL AND "orders"."mfs_verified_at" IS NULL AND "orders"."mfs_verified_by" IS NULL AND "orders"."reservation_expires_at" IS NULL AND "orders"."gateway_provider" IS NULL AND "orders"."gateway_tran_id" IS NULL AND "orders"."gateway_val_id" IS NULL AND "orders"."gateway_session_key" IS NULL AND "orders"."gateway_url" IS NULL AND "orders"."late_payment_flagged_at" IS NULL AND "orders"."refunded_at" IS NULL AND "orders"."refunded_by" IS NULL AND "orders"."payment_status" IN ('unpaid', 'paid')));--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_manual_mfs_fields_check" CHECK ("orders"."payment_method" <> 'manual_mfs' OR ("orders"."total_paisa" > 0 AND "orders"."mfs_provider" IN ('bkash', 'nagad', 'rocket') AND "orders"."mfs_receiver_number" ~ '^01[3-9][0-9]{8}$' AND "orders"."mfs_sender_phone" ~ '^01[3-9][0-9]{8}$' AND "orders"."mfs_trx_id" = upper(btrim("orders"."mfs_trx_id")) AND "orders"."mfs_trx_id" ~ '^[A-Z0-9]{6,32}$' AND "orders"."payment_status" IN ('pending_verification', 'paid', 'rejected') AND (("orders"."payment_status" = 'paid' AND "orders"."mfs_verified_at" IS NOT NULL) OR ("orders"."payment_status" <> 'paid' AND "orders"."mfs_verified_at" IS NULL AND "orders"."mfs_verified_by" IS NULL)) AND "orders"."reservation_expires_at" IS NULL AND "orders"."gateway_provider" IS NULL AND "orders"."gateway_tran_id" IS NULL AND "orders"."gateway_val_id" IS NULL AND "orders"."gateway_session_key" IS NULL AND "orders"."gateway_url" IS NULL AND "orders"."late_payment_flagged_at" IS NULL AND "orders"."refunded_at" IS NULL AND "orders"."refunded_by" IS NULL));--> statement-breakpoint
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_actor_type_check" CHECK ("order_events"."actor_type" IN ('customer', 'merchant', 'webhook', 'system'));--> statement-breakpoint
CREATE POLICY "tenant_gateway_configs_app_isolation" ON "tenant_gateway_configs" AS PERMISSIVE FOR ALL TO "haatghor_app" USING ("tenant_gateway_configs"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_gateway_configs"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_gateway_configs_migrator_all" ON "tenant_gateway_configs" AS PERMISSIVE FOR ALL TO "haatghor_migrator" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "outbox_events_app_isolation" ON "outbox_events" AS PERMISSIVE FOR ALL TO "haatghor_app" USING ("outbox_events"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("outbox_events"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "outbox_events_migrator_all" ON "outbox_events" AS PERMISSIVE FOR ALL TO "haatghor_migrator" USING (true) WITH CHECK (true);
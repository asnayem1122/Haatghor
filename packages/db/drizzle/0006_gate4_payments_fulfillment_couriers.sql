CREATE TABLE "tenant_payment_configs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"account_number" text NOT NULL,
	"account_type" text NOT NULL,
	"instructions_en" text DEFAULT '' NOT NULL,
	"instructions_bn" text DEFAULT '' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenant_payment_configs_tenant_provider_unique" UNIQUE("tenant_id","provider"),
	CONSTRAINT "tenant_payment_configs_provider_check" CHECK ("tenant_payment_configs"."provider" IN ('bkash', 'nagad', 'rocket')),
	CONSTRAINT "tenant_payment_configs_account_number_check" CHECK ("tenant_payment_configs"."account_number" ~ '^01[3-9][0-9]{8}$'),
	CONSTRAINT "tenant_payment_configs_account_type_check" CHECK ("tenant_payment_configs"."account_type" IN ('personal', 'merchant', 'agent'))
);
--> statement-breakpoint
ALTER TABLE "tenant_payment_configs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "tenant_courier_configs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"provider" text NOT NULL,
	"api_key_ciphertext" text NOT NULL,
	"secret_key_ciphertext" text NOT NULL,
	"api_key_last4" text NOT NULL,
	"secret_key_last4" text NOT NULL,
	"webhook_secret_hash" text NOT NULL,
	"webhook_secret_last4" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenant_courier_configs_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "tenant_courier_configs_tenant_provider_unique" UNIQUE("tenant_id","provider"),
	CONSTRAINT "tenant_courier_configs_provider_check" CHECK ("tenant_courier_configs"."provider" IN ('steadfast'))
);
--> statement-breakpoint
ALTER TABLE "tenant_courier_configs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "shipments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"courier_config_id" uuid,
	"provider" text NOT NULL,
	"status" text NOT NULL,
	"dispatch_lease_expires_at" timestamp with time zone,
	"dispatch_lease_token" uuid,
	"consignment_id" text,
	"tracking_code" text,
	"cod_amount_paisa" integer NOT NULL,
	"provider_metadata_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"last_webhook_at" timestamp with time zone,
	"last_synced_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "shipments_provider_check" CHECK ("shipments"."provider" IN ('steadfast')),
	CONSTRAINT "shipments_status_check" CHECK ("shipments"."status" IN ('dispatching', 'in_review', 'pending', 'in_transit', 'partial_delivered', 'hold', 'delivered', 'returned', 'cancelled', 'dispatch_failed')),
	CONSTRAINT "shipments_cod_amount_paisa_check" CHECK ("shipments"."cod_amount_paisa" >= 0),
	CONSTRAINT "shipments_dispatch_lease_check" CHECK (("shipments"."status" = 'dispatching' AND "shipments"."dispatch_lease_expires_at" IS NOT NULL AND "shipments"."dispatch_lease_token" IS NOT NULL) OR ("shipments"."status" <> 'dispatching' AND "shipments"."dispatch_lease_expires_at" IS NULL AND "shipments"."dispatch_lease_token" IS NULL))
);
--> statement-breakpoint
ALTER TABLE "shipments" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "order_events" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"actor_type" text NOT NULL,
	"actor_user_id" text,
	"event_type" text NOT NULL,
	"metadata_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_events_actor_type_check" CHECK ("order_events"."actor_type" IN ('customer', 'merchant', 'webhook'))
);
--> statement-breakpoint
ALTER TABLE "order_events" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "orders" DROP CONSTRAINT "orders_payment_method_check";--> statement-breakpoint
ALTER TABLE "orders" DROP CONSTRAINT "orders_payment_status_check";--> statement-breakpoint
ALTER TABLE "orders" DROP CONSTRAINT "orders_order_status_check";--> statement-breakpoint
ALTER TABLE "tenant_profiles" ADD COLUMN "support_phone" text;--> statement-breakpoint
ALTER TABLE "tenant_profiles" ADD COLUMN "store_address" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "mfs_provider" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "mfs_receiver_number" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "mfs_sender_phone" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "mfs_trx_id" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "mfs_verified_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "mfs_verified_by" text;--> statement-breakpoint
ALTER TABLE "orders" ADD COLUMN "restocked_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "tenant_payment_configs" ADD CONSTRAINT "tenant_payment_configs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_courier_configs" ADD CONSTRAINT "tenant_courier_configs_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "shipments" ADD CONSTRAINT "shipments_tenant_order_fk" FOREIGN KEY ("tenant_id","order_id") REFERENCES "public"."orders"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_actor_user_id_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_events" ADD CONSTRAINT "order_events_tenant_order_fk" FOREIGN KEY ("tenant_id","order_id") REFERENCES "public"."orders"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "shipments_tenant_order_active_unique" ON "shipments" USING btree ("tenant_id","order_id") WHERE "shipments"."status" NOT IN ('cancelled', 'dispatch_failed');--> statement-breakpoint
CREATE UNIQUE INDEX "shipments_tenant_provider_consignment_unique" ON "shipments" USING btree ("tenant_id","provider","consignment_id") WHERE "shipments"."consignment_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "order_events_tenant_order_created_idx" ON "order_events" USING btree ("tenant_id","order_id","created_at");--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_mfs_verified_by_user_id_fk" FOREIGN KEY ("mfs_verified_by") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "orders_tenant_mfs_trx_unique" ON "orders" USING btree ("tenant_id","mfs_provider","mfs_trx_id") WHERE "orders"."mfs_trx_id" IS NOT NULL AND "orders"."payment_status" <> 'rejected';--> statement-breakpoint
CREATE INDEX "orders_tenant_created_at_idx" ON "orders" USING btree ("tenant_id","created_at");--> statement-breakpoint
CREATE INDEX "orders_tenant_order_status_created_idx" ON "orders" USING btree ("tenant_id","order_status","created_at");--> statement-breakpoint
CREATE INDEX "orders_tenant_payment_status_created_idx" ON "orders" USING btree ("tenant_id","payment_status","created_at");--> statement-breakpoint
CREATE INDEX "orders_tenant_pending_mfs_phone_idx" ON "orders" USING btree ("tenant_id","customer_phone") WHERE "orders"."payment_status" = 'pending_verification' AND "orders"."order_status" <> 'cancelled';--> statement-breakpoint
ALTER TABLE "tenant_profiles" ADD CONSTRAINT "tenant_profiles_support_phone_check" CHECK ("tenant_profiles"."support_phone" IS NULL OR "tenant_profiles"."support_phone" ~ '^01[3-9][0-9]{8}$');--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_payment_fulfillment_gate_check" CHECK ("orders"."payment_method" = 'cod' OR "orders"."payment_status" = 'paid' OR "orders"."order_status" IN ('pending', 'cancelled'));--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_cod_mfs_null_check" CHECK ("orders"."payment_method" <> 'cod' OR ("orders"."mfs_provider" IS NULL AND "orders"."mfs_receiver_number" IS NULL AND "orders"."mfs_sender_phone" IS NULL AND "orders"."mfs_trx_id" IS NULL AND "orders"."mfs_verified_at" IS NULL AND "orders"."mfs_verified_by" IS NULL AND "orders"."payment_status" IN ('unpaid', 'paid')));--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_manual_mfs_fields_check" CHECK ("orders"."payment_method" <> 'manual_mfs' OR ("orders"."total_paisa" > 0 AND "orders"."mfs_provider" IN ('bkash', 'nagad', 'rocket') AND "orders"."mfs_receiver_number" ~ '^01[3-9][0-9]{8}$' AND "orders"."mfs_sender_phone" ~ '^01[3-9][0-9]{8}$' AND "orders"."mfs_trx_id" = upper(btrim("orders"."mfs_trx_id")) AND "orders"."mfs_trx_id" ~ '^[A-Z0-9]{6,32}$' AND "orders"."payment_status" IN ('pending_verification', 'paid', 'rejected') AND (("orders"."payment_status" = 'paid' AND "orders"."mfs_verified_at" IS NOT NULL) OR ("orders"."payment_status" <> 'paid' AND "orders"."mfs_verified_at" IS NULL AND "orders"."mfs_verified_by" IS NULL))));--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_payment_method_check" CHECK ("orders"."payment_method" IN ('cod', 'manual_mfs'));--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_payment_status_check" CHECK ("orders"."payment_status" IN ('unpaid', 'pending_verification', 'paid', 'rejected'));--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_order_status_check" CHECK ("orders"."order_status" IN ('pending', 'confirmed', 'packed', 'shipped', 'delivered', 'returned', 'cancelled'));--> statement-breakpoint
CREATE POLICY "tenant_payment_configs_app_isolation" ON "tenant_payment_configs" AS PERMISSIVE FOR ALL TO "haatghor_app" USING ("tenant_payment_configs"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_payment_configs"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_payment_configs_migrator_all" ON "tenant_payment_configs" AS PERMISSIVE FOR ALL TO "haatghor_migrator" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant_courier_configs_app_isolation" ON "tenant_courier_configs" AS PERMISSIVE FOR ALL TO "haatghor_app" USING ("tenant_courier_configs"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_courier_configs"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_courier_configs_migrator_all" ON "tenant_courier_configs" AS PERMISSIVE FOR ALL TO "haatghor_migrator" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "shipments_app_isolation" ON "shipments" AS PERMISSIVE FOR ALL TO "haatghor_app" USING ("shipments"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("shipments"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "shipments_migrator_all" ON "shipments" AS PERMISSIVE FOR ALL TO "haatghor_migrator" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "order_events_app_isolation" ON "order_events" AS PERMISSIVE FOR ALL TO "haatghor_app" USING ("order_events"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("order_events"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "order_events_migrator_all" ON "order_events" AS PERMISSIVE FOR ALL TO "haatghor_migrator" USING (true) WITH CHECK (true);
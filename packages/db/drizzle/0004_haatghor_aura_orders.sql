CREATE TABLE "orders" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"order_number" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"payload_hash" text NOT NULL,
	"receipt_token_hash" text NOT NULL,
	"customer_name" text NOT NULL,
	"customer_phone" text NOT NULL,
	"delivery_zone" text NOT NULL,
	"delivery_address" text NOT NULL,
	"customer_note" text DEFAULT '' NOT NULL,
	"payment_method" text DEFAULT 'cod' NOT NULL,
	"payment_status" text DEFAULT 'unpaid' NOT NULL,
	"order_status" text DEFAULT 'pending' NOT NULL,
	"coupon_id" uuid,
	"coupon_code" text,
	"subtotal_paisa" integer NOT NULL,
	"bundle_discount_paisa" integer DEFAULT 0 NOT NULL,
	"coupon_discount_paisa" integer DEFAULT 0 NOT NULL,
	"delivery_fee_paisa" integer NOT NULL,
	"total_paisa" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "orders_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "orders_tenant_id_order_number_unique" UNIQUE("tenant_id","order_number"),
	CONSTRAINT "orders_tenant_id_idempotency_key_unique" UNIQUE("tenant_id","idempotency_key"),
	CONSTRAINT "orders_order_number_format_check" CHECK ("orders"."order_number" ~ '^HG-[0-9]{6}-[0-9A-HJ-NP-TV-Z]{10}$'),
	CONSTRAINT "orders_customer_phone_check" CHECK ("orders"."customer_phone" ~ '^01[3-9][0-9]{8}$'),
	CONSTRAINT "orders_delivery_zone_check" CHECK ("orders"."delivery_zone" IN ('inside_dhaka', 'sub_dhaka', 'outside_dhaka')),
	CONSTRAINT "orders_payment_method_check" CHECK ("orders"."payment_method" IN ('cod')),
	CONSTRAINT "orders_payment_status_check" CHECK ("orders"."payment_status" IN ('unpaid')),
	CONSTRAINT "orders_order_status_check" CHECK ("orders"."order_status" IN ('pending')),
	CONSTRAINT "orders_subtotal_paisa_check" CHECK ("orders"."subtotal_paisa" >= 0),
	CONSTRAINT "orders_bundle_discount_paisa_check" CHECK ("orders"."bundle_discount_paisa" >= 0 AND "orders"."bundle_discount_paisa" <= "orders"."subtotal_paisa"),
	CONSTRAINT "orders_coupon_discount_paisa_check" CHECK ("orders"."coupon_discount_paisa" >= 0 AND "orders"."coupon_discount_paisa" <= "orders"."subtotal_paisa" - "orders"."bundle_discount_paisa"),
	CONSTRAINT "orders_delivery_fee_paisa_check" CHECK ("orders"."delivery_fee_paisa" >= 0),
	CONSTRAINT "orders_total_paisa_check" CHECK ("orders"."total_paisa" >= 0 AND "orders"."total_paisa" = ("orders"."subtotal_paisa" - "orders"."bundle_discount_paisa" - "orders"."coupon_discount_paisa") + "orders"."delivery_fee_paisa")
);
--> statement-breakpoint
ALTER TABLE "orders" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "order_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"order_id" uuid NOT NULL,
	"product_id" uuid,
	"variant_id" uuid,
	"product_title_en" text NOT NULL,
	"product_title_bn" text,
	"variant_title" text NOT NULL,
	"sku" text NOT NULL,
	"unit_price_paisa" integer NOT NULL,
	"qty" integer NOT NULL,
	"bundle_discount_paisa" integer DEFAULT 0 NOT NULL,
	"line_total_paisa" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "order_items_unit_price_paisa_check" CHECK ("order_items"."unit_price_paisa" >= 0),
	CONSTRAINT "order_items_qty_check" CHECK ("order_items"."qty" BETWEEN 1 AND 99),
	CONSTRAINT "order_items_bundle_discount_paisa_check" CHECK ("order_items"."bundle_discount_paisa" >= 0 AND "order_items"."bundle_discount_paisa" <= "order_items"."unit_price_paisa" * "order_items"."qty"),
	CONSTRAINT "order_items_line_total_paisa_check" CHECK ("order_items"."line_total_paisa" >= 0 AND "order_items"."line_total_paisa" = "order_items"."unit_price_paisa" * "order_items"."qty" - "order_items"."bundle_discount_paisa")
);
--> statement-breakpoint
ALTER TABLE "order_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "orders" ADD CONSTRAINT "orders_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "order_items" ADD CONSTRAINT "order_items_tenant_order_fk" FOREIGN KEY ("tenant_id","order_id") REFERENCES "public"."orders"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "order_items_tenant_order_idx" ON "order_items" USING btree ("tenant_id","order_id");--> statement-breakpoint
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_tenant_id_id_unique" UNIQUE("tenant_id","id");--> statement-breakpoint
CREATE POLICY "orders_app_isolation" ON "orders" AS PERMISSIVE FOR ALL TO "haatghor_app" USING ("orders"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("orders"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "orders_migrator_all" ON "orders" AS PERMISSIVE FOR ALL TO "haatghor_migrator" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "order_items_app_isolation" ON "order_items" AS PERMISSIVE FOR ALL TO "haatghor_app" USING ("order_items"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("order_items"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "order_items_migrator_all" ON "order_items" AS PERMISSIVE FOR ALL TO "haatghor_migrator" USING (true) WITH CHECK (true);
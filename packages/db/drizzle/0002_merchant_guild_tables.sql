CREATE TABLE "account" (
	"id" text PRIMARY KEY NOT NULL,
	"accountId" text NOT NULL,
	"providerId" text NOT NULL,
	"userId" text NOT NULL,
	"accessToken" text,
	"refreshToken" text,
	"idToken" text,
	"accessTokenExpiresAt" timestamp with time zone,
	"refreshTokenExpiresAt" timestamp with time zone,
	"scope" text,
	"password" text,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invitation" (
	"id" text PRIMARY KEY NOT NULL,
	"organizationId" text NOT NULL,
	"email" text NOT NULL,
	"role" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"expiresAt" timestamp with time zone NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"inviterId" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "member" (
	"id" text PRIMARY KEY NOT NULL,
	"organizationId" text NOT NULL,
	"userId" text NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "member_organization_user_unique" UNIQUE("organizationId","userId")
);
--> statement-breakpoint
CREATE TABLE "organization" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"logo" text,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"metadata" text,
	"tenant_id" uuid NOT NULL,
	CONSTRAINT "organization_slug_unique" UNIQUE("slug"),
	CONSTRAINT "organization_tenant_id_unique" UNIQUE("tenant_id")
);
--> statement-breakpoint
CREATE TABLE "session" (
	"id" text PRIMARY KEY NOT NULL,
	"expiresAt" timestamp with time zone NOT NULL,
	"token" text NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	"ipAddress" text,
	"userAgent" text,
	"userId" text NOT NULL,
	"activeOrganizationId" text,
	CONSTRAINT "session_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "user" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"emailVerified" boolean DEFAULT false NOT NULL,
	"image" text,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "verification" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expiresAt" timestamp with time zone NOT NULL,
	"createdAt" timestamp with time zone DEFAULT now() NOT NULL,
	"updatedAt" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "delivery_rules" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"zone" text NOT NULL,
	"fee_paisa" integer NOT NULL,
	"free_shipping_threshold_paisa" integer,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "delivery_rules_tenant_id_zone_unique" UNIQUE("tenant_id","zone"),
	CONSTRAINT "delivery_rules_zone_check" CHECK ("delivery_rules"."zone" IN ('inside_dhaka', 'sub_dhaka', 'outside_dhaka')),
	CONSTRAINT "delivery_rules_fee_paisa_check" CHECK ("delivery_rules"."fee_paisa" >= 0),
	CONSTRAINT "delivery_rules_free_shipping_threshold_check" CHECK ("delivery_rules"."free_shipping_threshold_paisa" IS NULL OR "delivery_rules"."free_shipping_threshold_paisa" >= 0)
);
--> statement-breakpoint
ALTER TABLE "delivery_rules" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "categories" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"name_en" text NOT NULL,
	"name_bn" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "categories_tenant_id_slug_unique" UNIQUE("tenant_id","slug"),
	CONSTRAINT "categories_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "categories_slug_format_check" CHECK ("categories"."slug" ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
	CONSTRAINT "categories_sort_order_check" CHECK ("categories"."sort_order" >= 0)
);
--> statement-breakpoint
ALTER TABLE "categories" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "products" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"category_id" uuid NOT NULL,
	"slug" text NOT NULL,
	"title_en" text NOT NULL,
	"title_bn" text,
	"search_keywords" text DEFAULT '' NOT NULL,
	"description_en" text DEFAULT '' NOT NULL,
	"description_bn" text DEFAULT '' NOT NULL,
	"status" text DEFAULT 'draft' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "products_tenant_id_slug_unique" UNIQUE("tenant_id","slug"),
	CONSTRAINT "products_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "products_slug_format_check" CHECK ("products"."slug" ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'),
	CONSTRAINT "products_status_check" CHECK ("products"."status" IN ('draft', 'active', 'archived'))
);
--> statement-breakpoint
ALTER TABLE "products" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "product_variants" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"sku" text NOT NULL,
	"title" text NOT NULL,
	"options_json" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"price_paisa" integer NOT NULL,
	"compare_at_paisa" integer,
	"stock_qty" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_variants_tenant_id_sku_unique" UNIQUE("tenant_id","sku"),
	CONSTRAINT "product_variants_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "product_variants_tenant_id_product_id_id_unique" UNIQUE("tenant_id","product_id","id"),
	CONSTRAINT "product_variants_price_paisa_check" CHECK ("product_variants"."price_paisa" >= 0),
	CONSTRAINT "product_variants_compare_at_paisa_check" CHECK ("product_variants"."compare_at_paisa" IS NULL OR "product_variants"."compare_at_paisa" >= "product_variants"."price_paisa"),
	CONSTRAINT "product_variants_stock_qty_check" CHECK ("product_variants"."stock_qty" >= 0)
);
--> statement-breakpoint
ALTER TABLE "product_variants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "product_media" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"variant_id" uuid,
	"storage_key" text NOT NULL,
	"alt_text" text DEFAULT '' NOT NULL,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_media_tenant_id_storage_key_unique" UNIQUE("tenant_id","storage_key"),
	CONSTRAINT "product_media_storage_key_check" CHECK ("product_media"."storage_key" ~ ('^tenants/' || "product_media"."tenant_id"::text || '/products/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp|avif)$')),
	CONSTRAINT "product_media_sort_order_check" CHECK ("product_media"."sort_order" >= 0)
);
--> statement-breakpoint
ALTER TABLE "product_media" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "volume_bundles" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"min_qty" integer NOT NULL,
	"discount_type" text NOT NULL,
	"discount_value" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "volume_bundles_tenant_product_min_qty_unique" UNIQUE("tenant_id","product_id","min_qty"),
	CONSTRAINT "volume_bundles_min_qty_check" CHECK ("volume_bundles"."min_qty" >= 2),
	CONSTRAINT "volume_bundles_discount_type_check" CHECK ("volume_bundles"."discount_type" IN ('fixed_paisa', 'percent_bps')),
	CONSTRAINT "volume_bundles_discount_value_check" CHECK ("volume_bundles"."discount_value" > 0 AND ("volume_bundles"."discount_type" <> 'percent_bps' OR "volume_bundles"."discount_value" <= 10000))
);
--> statement-breakpoint
ALTER TABLE "volume_bundles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "coupons" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"discount_type" text NOT NULL,
	"discount_value" integer NOT NULL,
	"max_discount_paisa" integer,
	"min_order_paisa" integer DEFAULT 0 NOT NULL,
	"starts_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"max_uses" integer,
	"used_count" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "coupons_tenant_id_code_unique" UNIQUE("tenant_id","code"),
	CONSTRAINT "coupons_code_format_check" CHECK ("coupons"."code" = upper(btrim("coupons"."code")) AND length("coupons"."code") BETWEEN 2 AND 32),
	CONSTRAINT "coupons_discount_type_check" CHECK ("coupons"."discount_type" IN ('fixed_paisa', 'percent_bps')),
	CONSTRAINT "coupons_discount_value_check" CHECK ("coupons"."discount_value" > 0 AND ("coupons"."discount_type" <> 'percent_bps' OR "coupons"."discount_value" <= 10000)),
	CONSTRAINT "coupons_max_discount_paisa_check" CHECK ("coupons"."max_discount_paisa" IS NULL OR "coupons"."max_discount_paisa" > 0),
	CONSTRAINT "coupons_min_order_paisa_check" CHECK ("coupons"."min_order_paisa" >= 0),
	CONSTRAINT "coupons_max_uses_check" CHECK ("coupons"."max_uses" IS NULL OR "coupons"."max_uses" > 0),
	CONSTRAINT "coupons_used_count_check" CHECK ("coupons"."used_count" >= 0),
	CONSTRAINT "coupons_used_lte_max_uses_check" CHECK ("coupons"."max_uses" IS NULL OR "coupons"."used_count" <= "coupons"."max_uses"),
	CONSTRAINT "coupons_date_window_check" CHECK ("coupons"."expires_at" IS NULL OR "coupons"."starts_at" IS NULL OR "coupons"."expires_at" > "coupons"."starts_at")
);
--> statement-breakpoint
ALTER TABLE "coupons" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "tenant_profiles" ADD COLUMN "theme_preset" text DEFAULT 'editorial-minimal' NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_profiles" ADD COLUMN "accent_hex" text DEFAULT '#0F172A' NOT NULL;--> statement-breakpoint
ALTER TABLE "tenant_profiles" ADD COLUMN "logo_key" text;--> statement-breakpoint
ALTER TABLE "tenant_profiles" ADD COLUMN "default_locale" text DEFAULT 'en' NOT NULL;--> statement-breakpoint
ALTER TABLE "account" ADD CONSTRAINT "account_userId_user_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_organizationId_organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitation" ADD CONSTRAINT "invitation_inviterId_user_id_fk" FOREIGN KEY ("inviterId") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member" ADD CONSTRAINT "member_organizationId_organization_id_fk" FOREIGN KEY ("organizationId") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member" ADD CONSTRAINT "member_userId_user_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "organization" ADD CONSTRAINT "organization_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "session" ADD CONSTRAINT "session_userId_user_id_fk" FOREIGN KEY ("userId") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "delivery_rules" ADD CONSTRAINT "delivery_rules_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_tenant_category_fk" FOREIGN KEY ("tenant_id","category_id") REFERENCES "public"."categories"("tenant_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_variants" ADD CONSTRAINT "product_variants_tenant_product_fk" FOREIGN KEY ("tenant_id","product_id") REFERENCES "public"."products"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_media" ADD CONSTRAINT "product_media_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_media" ADD CONSTRAINT "product_media_tenant_product_fk" FOREIGN KEY ("tenant_id","product_id") REFERENCES "public"."products"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "volume_bundles" ADD CONSTRAINT "volume_bundles_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "volume_bundles" ADD CONSTRAINT "volume_bundles_tenant_product_fk" FOREIGN KEY ("tenant_id","product_id") REFERENCES "public"."products"("tenant_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "coupons" ADD CONSTRAINT "coupons_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "account_user_id_idx" ON "account" USING btree ("userId");--> statement-breakpoint
CREATE INDEX "invitation_organization_id_idx" ON "invitation" USING btree ("organizationId");--> statement-breakpoint
CREATE INDEX "invitation_email_idx" ON "invitation" USING btree ("email");--> statement-breakpoint
CREATE INDEX "member_user_id_idx" ON "member" USING btree ("userId");--> statement-breakpoint
CREATE INDEX "session_user_id_idx" ON "session" USING btree ("userId");--> statement-breakpoint
CREATE INDEX "verification_identifier_idx" ON "verification" USING btree ("identifier");--> statement-breakpoint
ALTER TABLE "tenant_profiles" ADD CONSTRAINT "tenant_profiles_theme_preset_check" CHECK ("tenant_profiles"."theme_preset" IN ('editorial-minimal', 'warm-craft', 'bold-street', 'beauty-soft'));--> statement-breakpoint
ALTER TABLE "tenant_profiles" ADD CONSTRAINT "tenant_profiles_accent_hex_check" CHECK ("tenant_profiles"."accent_hex" ~ '^#[0-9A-Fa-f]{6}$');--> statement-breakpoint
ALTER TABLE "tenant_profiles" ADD CONSTRAINT "tenant_profiles_logo_key_check" CHECK ("tenant_profiles"."logo_key" IS NULL OR "tenant_profiles"."logo_key" ~ ('^tenants/' || "tenant_profiles"."tenant_id"::text || '/brand/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(jpg|jpeg|png|webp|avif)$'));--> statement-breakpoint
ALTER TABLE "tenant_profiles" ADD CONSTRAINT "tenant_profiles_default_locale_check" CHECK ("tenant_profiles"."default_locale" IN ('en', 'bn'));--> statement-breakpoint
CREATE POLICY "delivery_rules_app_isolation" ON "delivery_rules" AS PERMISSIVE FOR ALL TO "haatghor_app" USING ("delivery_rules"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("delivery_rules"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "delivery_rules_migrator_all" ON "delivery_rules" AS PERMISSIVE FOR ALL TO "haatghor_migrator" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "categories_app_isolation" ON "categories" AS PERMISSIVE FOR ALL TO "haatghor_app" USING ("categories"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("categories"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "categories_migrator_all" ON "categories" AS PERMISSIVE FOR ALL TO "haatghor_migrator" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "products_app_isolation" ON "products" AS PERMISSIVE FOR ALL TO "haatghor_app" USING ("products"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("products"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "products_migrator_all" ON "products" AS PERMISSIVE FOR ALL TO "haatghor_migrator" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "product_variants_app_isolation" ON "product_variants" AS PERMISSIVE FOR ALL TO "haatghor_app" USING ("product_variants"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("product_variants"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "product_variants_migrator_all" ON "product_variants" AS PERMISSIVE FOR ALL TO "haatghor_migrator" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "product_media_app_isolation" ON "product_media" AS PERMISSIVE FOR ALL TO "haatghor_app" USING ("product_media"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("product_media"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "product_media_migrator_all" ON "product_media" AS PERMISSIVE FOR ALL TO "haatghor_migrator" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "volume_bundles_app_isolation" ON "volume_bundles" AS PERMISSIVE FOR ALL TO "haatghor_app" USING ("volume_bundles"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("volume_bundles"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "volume_bundles_migrator_all" ON "volume_bundles" AS PERMISSIVE FOR ALL TO "haatghor_migrator" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "coupons_app_isolation" ON "coupons" AS PERMISSIVE FOR ALL TO "haatghor_app" USING ("coupons"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("coupons"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "coupons_migrator_all" ON "coupons" AS PERMISSIVE FOR ALL TO "haatghor_migrator" USING (true) WITH CHECK (true);
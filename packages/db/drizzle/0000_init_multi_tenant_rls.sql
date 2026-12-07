CREATE TABLE "domains" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"hostname" text NOT NULL,
	"verified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "domains_hostname_unique" UNIQUE("hostname"),
	CONSTRAINT "domains_tenant_id_id_unique" UNIQUE("tenant_id","id"),
	CONSTRAINT "domains_hostname_lower_check" CHECK ("domains"."hostname" = lower("domains"."hostname"))
);
--> statement-breakpoint
ALTER TABLE "domains" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "tenant_profiles" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"display_name" text NOT NULL,
	"tagline" text DEFAULT '' NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenant_profiles_tenant_id_unique" UNIQUE("tenant_id"),
	CONSTRAINT "tenant_profiles_tenant_id_id_unique" UNIQUE("tenant_id","id")
);
--> statement-breakpoint
ALTER TABLE "tenant_profiles" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "tenants" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"slug" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tenants_slug_unique" UNIQUE("slug"),
	CONSTRAINT "tenants_slug_check" CHECK ("tenants"."slug" ~ '^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$'),
	CONSTRAINT "tenants_status_check" CHECK ("tenants"."status" IN ('active', 'suspended'))
);
--> statement-breakpoint
ALTER TABLE "tenants" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "domains" ADD CONSTRAINT "domains_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tenant_profiles" ADD CONSTRAINT "tenant_profiles_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE POLICY "domains_app_isolation" ON "domains" AS PERMISSIVE FOR ALL TO "haatghor_app" USING ("domains"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("domains"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "domains_migrator_all" ON "domains" AS PERMISSIVE FOR ALL TO "haatghor_migrator" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenant_profiles_app_isolation" ON "tenant_profiles" AS PERMISSIVE FOR ALL TO "haatghor_app" USING ("tenant_profiles"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenant_profiles"."tenant_id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenant_profiles_migrator_all" ON "tenant_profiles" AS PERMISSIVE FOR ALL TO "haatghor_migrator" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "tenants_app_isolation" ON "tenants" AS PERMISSIVE FOR ALL TO "haatghor_app" USING ("tenants"."id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK ("tenants"."id" = NULLIF(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "tenants_migrator_all" ON "tenants" AS PERMISSIVE FOR ALL TO "haatghor_migrator" USING (true) WITH CHECK (true);
ALTER TABLE "tenants" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "domains" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tenant_profiles" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
REVOKE INSERT, UPDATE, DELETE ON TABLE "tenants" FROM "haatghor_app";
--> statement-breakpoint
REVOKE INSERT, UPDATE, DELETE ON TABLE "domains" FROM "haatghor_app";
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "public"."resolve_tenant_by_slug"(p_slug text)
RETURNS TABLE (
  tenant_id uuid,
  slug text,
  status text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT t.id AS tenant_id, t.slug, t.status
  FROM public.tenants AS t
  WHERE t.slug = lower(btrim(p_slug))
  LIMIT 1;
$$;
--> statement-breakpoint
ALTER FUNCTION "public"."resolve_tenant_by_slug"(text) OWNER TO "haatghor_migrator";
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."resolve_tenant_by_slug"(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."resolve_tenant_by_slug"(text) TO "haatghor_app";
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "public"."resolve_tenant_by_domain"(p_hostname text)
RETURNS TABLE (
  tenant_id uuid,
  slug text,
  status text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT t.id AS tenant_id, t.slug, t.status
  FROM public.domains AS d
  INNER JOIN public.tenants AS t ON t.id = d.tenant_id
  WHERE d.hostname = lower(btrim(p_hostname))
    AND d.verified_at IS NOT NULL
  LIMIT 1;
$$;
--> statement-breakpoint
ALTER FUNCTION "public"."resolve_tenant_by_domain"(text) OWNER TO "haatghor_migrator";
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."resolve_tenant_by_domain"(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."resolve_tenant_by_domain"(text) TO "haatghor_app";

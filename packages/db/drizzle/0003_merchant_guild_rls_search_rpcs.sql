ALTER TABLE "delivery_rules" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "categories" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "products" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "product_variants" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "product_media" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "volume_bundles" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "coupons" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "product_media"
  ADD CONSTRAINT "product_media_variant_fk"
  FOREIGN KEY ("tenant_id", "product_id", "variant_id")
  REFERENCES "public"."product_variants" ("tenant_id", "product_id", "id")
  ON DELETE SET NULL ("variant_id");
--> statement-breakpoint
ALTER TABLE "products"
  ADD COLUMN "search_text" text GENERATED ALWAYS AS (
    btrim(
      coalesce("title_en", '') || ' ' ||
      coalesce("title_bn", '') || ' ' ||
      coalesce("search_keywords", '')
    )
  ) STORED;
--> statement-breakpoint
ALTER TABLE "products"
  ADD COLUMN "search_vector" tsvector GENERATED ALWAYS AS (
    setweight(
      to_tsvector(
        'simple',
        coalesce("title_en", '') || ' ' ||
        coalesce("title_bn", '') || ' ' ||
        coalesce("search_keywords", '')
      ),
      'A'
    ) ||
    setweight(
      to_tsvector(
        'simple',
        coalesce("description_en", '') || ' ' ||
        coalesce("description_bn", '')
      ),
      'B'
    )
  ) STORED;
--> statement-breakpoint
CREATE INDEX "products_search_text_trgm_idx"
  ON "products" USING gin ("search_text" gin_trgm_ops);
--> statement-breakpoint
CREATE INDEX "products_search_vector_idx"
  ON "products" USING gin ("search_vector");
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "public"."provision_tenant_store"(p_slug text)
RETURNS uuid
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
DECLARE
  v_slug text;
  v_tenant_id uuid;
  v_reserved text[] := ARRAY[
    'www', 'app', 'api', 'admin', 'auth', 'cdn', 'media', 'assets',
    'status', 'docs', 'support', 'billing', 'webhooks', 'hg-internal', '_dev'
  ];
BEGIN
  v_slug := lower(btrim(coalesce(p_slug, '')));

  IF v_slug !~ '^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$' THEN
    RAISE EXCEPTION 'Invalid tenant slug format: %', v_slug
      USING ERRCODE = '23514';
  END IF;

  IF v_slug = ANY (v_reserved) THEN
    RAISE EXCEPTION 'Reserved tenant slug: %', v_slug
      USING ERRCODE = '23514';
  END IF;

  -- Reclaim expired (> 5 minutes) unlinked tenant rows left by crashed onboarding.
  DELETE FROM public.delivery_rules AS dr
  USING public.tenants AS t
  WHERE dr.tenant_id = t.id
    AND t.slug = v_slug
    AND t.created_at <= now() - interval '5 minutes'
    AND NOT EXISTS (
      SELECT 1 FROM public.organization AS o WHERE o.tenant_id = t.id
    );

  DELETE FROM public.tenant_profiles AS tp
  USING public.tenants AS t
  WHERE tp.tenant_id = t.id
    AND t.slug = v_slug
    AND t.created_at <= now() - interval '5 minutes'
    AND NOT EXISTS (
      SELECT 1 FROM public.organization AS o WHERE o.tenant_id = t.id
    );

  DELETE FROM public.tenants AS t
  WHERE t.slug = v_slug
    AND t.created_at <= now() - interval '5 minutes'
    AND NOT EXISTS (
      SELECT 1 FROM public.organization AS o WHERE o.tenant_id = t.id
    );

  INSERT INTO public.tenants (slug, status)
  VALUES (v_slug, 'active')
  RETURNING id INTO v_tenant_id;

  RETURN v_tenant_id;
END;
$$;
--> statement-breakpoint
ALTER FUNCTION "public"."provision_tenant_store"(text) OWNER TO "haatghor_migrator";
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."provision_tenant_store"(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."provision_tenant_store"(text) TO "haatghor_app";
--> statement-breakpoint
CREATE OR REPLACE FUNCTION "public"."deprovision_unlinked_tenant"(p_tenant_id uuid)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
BEGIN
  IF p_tenant_id IS NULL THEN
    RETURN;
  END IF;

  DELETE FROM public.delivery_rules AS dr
  USING public.tenants AS t
  WHERE dr.tenant_id = t.id
    AND t.id = p_tenant_id
    AND t.created_at > now() - interval '5 minutes'
    AND NOT EXISTS (
      SELECT 1 FROM public.organization AS o WHERE o.tenant_id = t.id
    );

  DELETE FROM public.tenant_profiles AS tp
  USING public.tenants AS t
  WHERE tp.tenant_id = t.id
    AND t.id = p_tenant_id
    AND t.created_at > now() - interval '5 minutes'
    AND NOT EXISTS (
      SELECT 1 FROM public.organization AS o WHERE o.tenant_id = t.id
    );

  DELETE FROM public.tenants AS t
  WHERE t.id = p_tenant_id
    AND t.created_at > now() - interval '5 minutes'
    AND NOT EXISTS (
      SELECT 1 FROM public.organization AS o WHERE o.tenant_id = t.id
    );
END;
$$;
--> statement-breakpoint
ALTER FUNCTION "public"."deprovision_unlinked_tenant"(uuid) OWNER TO "haatghor_migrator";
--> statement-breakpoint
REVOKE ALL ON FUNCTION "public"."deprovision_unlinked_tenant"(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION "public"."deprovision_unlinked_tenant"(uuid) TO "haatghor_app";

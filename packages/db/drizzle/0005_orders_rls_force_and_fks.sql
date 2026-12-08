ALTER TABLE "orders" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "order_items" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "orders"
  ADD CONSTRAINT "orders_tenant_coupon_fk"
  FOREIGN KEY ("tenant_id", "coupon_id")
  REFERENCES "public"."coupons" ("tenant_id", "id")
  ON DELETE SET NULL ("coupon_id");
--> statement-breakpoint
ALTER TABLE "order_items"
  ADD CONSTRAINT "order_items_tenant_product_fk"
  FOREIGN KEY ("tenant_id", "product_id")
  REFERENCES "public"."products" ("tenant_id", "id")
  ON DELETE SET NULL ("product_id");
--> statement-breakpoint
ALTER TABLE "order_items"
  ADD CONSTRAINT "order_items_tenant_variant_fk"
  FOREIGN KEY ("tenant_id", "product_id", "variant_id")
  REFERENCES "public"."product_variants" ("tenant_id", "product_id", "id")
  ON DELETE SET NULL ("variant_id");
--> statement-breakpoint
ALTER TABLE "order_items"
  ADD CONSTRAINT "order_items_tenant_variant_id_fk"
  FOREIGN KEY ("tenant_id", "variant_id")
  REFERENCES "public"."product_variants" ("tenant_id", "id")
  ON DELETE SET NULL ("variant_id");

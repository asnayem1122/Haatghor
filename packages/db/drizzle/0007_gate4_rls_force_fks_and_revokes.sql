ALTER TABLE "tenant_payment_configs" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "tenant_courier_configs" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "shipments" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "order_events" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "shipments"
  ADD CONSTRAINT "shipments_tenant_courier_config_fk"
  FOREIGN KEY ("tenant_id", "courier_config_id")
  REFERENCES "public"."tenant_courier_configs" ("tenant_id", "id")
  ON DELETE SET NULL ("courier_config_id");
--> statement-breakpoint
REVOKE UPDATE, DELETE ON TABLE "order_events" FROM "haatghor_app";

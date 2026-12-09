import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { createTenantRlsPolicies } from "./rls";
import { tenants } from "./tenants";

export const tenantGatewayConfigs = pgTable(
  "tenant_gateway_configs",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`uuidv7()`),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    provider: text("provider").notNull(),
    storeIdCiphertext: text("store_id_ciphertext").notNull(),
    storePasswdCiphertext: text("store_passwd_ciphertext").notNull(),
    storeIdLast4: text("store_id_last4").notNull(),
    storePasswdLast4: text("store_passwd_last4").notNull(),
    isSandbox: boolean("is_sandbox").notNull().default(true),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("tenant_gateway_configs_tenant_id_id_unique").on(t.tenantId, t.id),
    unique("tenant_gateway_configs_tenant_provider_unique").on(
      t.tenantId,
      t.provider,
    ),
    check(
      "tenant_gateway_configs_provider_check",
      sql`${t.provider} IN ('sslcommerz')`,
    ),
    ...createTenantRlsPolicies("tenant_gateway_configs", t.tenantId),
  ],
).enableRLS();

export type TenantGatewayConfig = typeof tenantGatewayConfigs.$inferSelect;
export type NewTenantGatewayConfig = typeof tenantGatewayConfigs.$inferInsert;

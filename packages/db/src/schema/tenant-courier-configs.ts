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

export const tenantCourierConfigs = pgTable(
  "tenant_courier_configs",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`uuidv7()`),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    provider: text("provider").notNull(),
    apiKeyCiphertext: text("api_key_ciphertext").notNull(),
    secretKeyCiphertext: text("secret_key_ciphertext").notNull(),
    apiKeyLast4: text("api_key_last4").notNull(),
    secretKeyLast4: text("secret_key_last4").notNull(),
    webhookSecretHash: text("webhook_secret_hash").notNull(),
    webhookSecretLast4: text("webhook_secret_last4").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("tenant_courier_configs_tenant_id_id_unique").on(t.tenantId, t.id),
    unique("tenant_courier_configs_tenant_provider_unique").on(
      t.tenantId,
      t.provider,
    ),
    check(
      "tenant_courier_configs_provider_check",
      sql`${t.provider} IN ('steadfast')`,
    ),
    ...createTenantRlsPolicies("tenant_courier_configs", t.tenantId),
  ],
).enableRLS();

export type TenantCourierConfig = typeof tenantCourierConfigs.$inferSelect;
export type NewTenantCourierConfig = typeof tenantCourierConfigs.$inferInsert;

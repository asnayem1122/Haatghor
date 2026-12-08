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

export const tenantPaymentConfigs = pgTable(
  "tenant_payment_configs",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`uuidv7()`),
    tenantId: uuid("tenant_id")
      .notNull()
      .references(() => tenants.id),
    provider: text("provider").notNull(),
    accountNumber: text("account_number").notNull(),
    accountType: text("account_type").notNull(),
    instructionsEn: text("instructions_en").notNull().default(""),
    instructionsBn: text("instructions_bn").notNull().default(""),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("tenant_payment_configs_tenant_provider_unique").on(
      t.tenantId,
      t.provider,
    ),
    check(
      "tenant_payment_configs_provider_check",
      sql`${t.provider} IN ('bkash', 'nagad', 'rocket')`,
    ),
    check(
      "tenant_payment_configs_account_number_check",
      sql`${t.accountNumber} ~ '^01[3-9][0-9]{8}$'`,
    ),
    check(
      "tenant_payment_configs_account_type_check",
      sql`${t.accountType} IN ('personal', 'merchant', 'agent')`,
    ),
    ...createTenantRlsPolicies("tenant_payment_configs", t.tenantId),
  ],
).enableRLS();

export type TenantPaymentConfig = typeof tenantPaymentConfigs.$inferSelect;
export type NewTenantPaymentConfig = typeof tenantPaymentConfigs.$inferInsert;

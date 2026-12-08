import { sql } from "drizzle-orm";
import {
  check,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";
import { createTenantRlsPolicies } from "./rls";
import { tenants } from "./tenants";

export const tenantProfiles = pgTable(
  "tenant_profiles",
  {
    id: uuid("id")
      .primaryKey()
      .default(sql`uuidv7()`),
    tenantId: uuid("tenant_id")
      .notNull()
      .unique()
      .references(() => tenants.id),
    displayName: text("display_name").notNull(),
    tagline: text("tagline").notNull().default(""),
    themePreset: text("theme_preset").notNull().default("editorial-minimal"),
    accentHex: text("accent_hex").notNull().default("#0F172A"),
    logoKey: text("logo_key"),
    defaultLocale: text("default_locale").notNull().default("en"),
    supportPhone: text("support_phone"),
    storeAddress: text("store_address").notNull().default(""),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    unique("tenant_profiles_tenant_id_id_unique").on(t.tenantId, t.id),
    check(
      "tenant_profiles_theme_preset_check",
      sql`${t.themePreset} IN ('editorial-minimal', 'warm-craft', 'bold-street', 'beauty-soft')`,
    ),
    check(
      "tenant_profiles_accent_hex_check",
      sql`${t.accentHex} ~ '^#[0-9A-Fa-f]{6}$'`,
    ),
    check(
      "tenant_profiles_logo_key_check",
      sql`${t.logoKey} IS NULL OR ${t.logoKey} ~ ('^tenants/' || ${t.tenantId}::text || '/brand/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\.(jpg|jpeg|png|webp|avif)$')`,
    ),
    check(
      "tenant_profiles_default_locale_check",
      sql`${t.defaultLocale} IN ('en', 'bn')`,
    ),
    check(
      "tenant_profiles_support_phone_check",
      sql`${t.supportPhone} IS NULL OR ${t.supportPhone} ~ '^01[3-9][0-9]{8}$'`,
    ),
    ...createTenantRlsPolicies("tenant_profiles", t.tenantId),
  ],
).enableRLS();

export type TenantProfile = typeof tenantProfiles.$inferSelect;
export type NewTenantProfile = typeof tenantProfiles.$inferInsert;

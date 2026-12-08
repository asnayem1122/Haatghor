import "server-only";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  DEFAULT_DELIVERY_FEES_PAISA,
  DELIVERY_ZONES,
  type DeliveryZone,
  type StoreLocale,
  type ThemePreset,
} from "@haatghor/shared";
import { getDefaultDbClient, type DbClient, type DbTx } from "../client";
import {
  deliveryRules,
  tenantProfiles,
  tenants,
  type DeliveryRule,
  type TenantProfile,
} from "../schema/index";

const tenantIdSchema = z.string().uuid();

export async function provisionTenantStore(
  slug: string,
  db: DbClient = getDefaultDbClient(),
): Promise<string> {
  const result = await db.execute<{ tenant_id: string }>(
    sql`SELECT public.provision_tenant_store(${slug}) AS tenant_id`,
  );
  const row = result.rows[0];
  if (!row) {
    throw new Error("provision_tenant_store returned no tenant_id.");
  }
  return tenantIdSchema.parse(row.tenant_id);
}

export async function deprovisionUnlinkedTenant(
  tenantId: string,
  db: DbClient = getDefaultDbClient(),
): Promise<void> {
  const validTenantId = tenantIdSchema.parse(tenantId);
  await db.execute(
    sql`SELECT public.deprovision_unlinked_tenant(${validTenantId}::uuid)`,
  );
}

export async function getTenantStatusById(
  tx: DbTx,
  tenantId: string,
): Promise<"active" | "suspended" | null> {
  const validTenantId = tenantIdSchema.parse(tenantId);
  const rows = await tx
    .select({ status: tenants.status })
    .from(tenants)
    .where(eq(tenants.id, validTenantId))
    .limit(1);

  return rows[0]?.status ?? null;
}

export async function getTenantProfileByTenantId(
  tx: DbTx,
  tenantId: string,
): Promise<TenantProfile | null> {
  const validTenantId = tenantIdSchema.parse(tenantId);
  const rows = await tx
    .select({
      id: tenantProfiles.id,
      tenantId: tenantProfiles.tenantId,
      displayName: tenantProfiles.displayName,
      tagline: tenantProfiles.tagline,
      themePreset: tenantProfiles.themePreset,
      accentHex: tenantProfiles.accentHex,
      logoKey: tenantProfiles.logoKey,
      defaultLocale: tenantProfiles.defaultLocale,
      supportPhone: tenantProfiles.supportPhone,
      storeAddress: tenantProfiles.storeAddress,
      updatedAt: tenantProfiles.updatedAt,
    })
    .from(tenantProfiles)
    .where(eq(tenantProfiles.tenantId, validTenantId))
    .limit(1);

  return rows[0] ?? null;
}

export interface CreateTenantProfileInput {
  displayName: string;
  tagline: string;
  themePreset: ThemePreset;
  accentHex: string;
  defaultLocale: StoreLocale;
  logoKey?: string | null;
  supportPhone?: string | null;
  storeAddress?: string;
}

export async function createInitialTenantProfile(
  tx: DbTx,
  tenantId: string,
  input: CreateTenantProfileInput,
): Promise<TenantProfile> {
  const validTenantId = tenantIdSchema.parse(tenantId);
  const [inserted] = await tx
    .insert(tenantProfiles)
    .values({
      tenantId: validTenantId,
      displayName: input.displayName,
      tagline: input.tagline,
      themePreset: input.themePreset,
      accentHex: input.accentHex,
      logoKey: input.logoKey ?? null,
      defaultLocale: input.defaultLocale,
      supportPhone: input.supportPhone ?? null,
      storeAddress: input.storeAddress ?? "",
    })
    .returning();

  if (!inserted) {
    throw new Error("Failed to insert tenant profile.");
  }
  return inserted;
}

export interface UpdateTenantProfileInput {
  displayName?: string | undefined;
  tagline?: string | undefined;
  themePreset?: ThemePreset | undefined;
  accentHex?: string | undefined;
  logoKey?: string | null | undefined;
  defaultLocale?: StoreLocale | undefined;
  supportPhone?: string | null | undefined;
  storeAddress?: string | undefined;
}

export async function updateTenantProfile(
  tx: DbTx,
  tenantId: string,
  input: UpdateTenantProfileInput,
): Promise<{ profile: TenantProfile; previousLogoKey: string | null } | null> {
  const validTenantId = tenantIdSchema.parse(tenantId);
  const existing = await getTenantProfileByTenantId(tx, validTenantId);
  if (!existing) {
    return null;
  }

  const [updated] = await tx
    .update(tenantProfiles)
    .set({
      ...(input.displayName !== undefined
        ? { displayName: input.displayName }
        : {}),
      ...(input.tagline !== undefined ? { tagline: input.tagline } : {}),
      ...(input.themePreset !== undefined
        ? { themePreset: input.themePreset }
        : {}),
      ...(input.accentHex !== undefined ? { accentHex: input.accentHex } : {}),
      ...(input.logoKey !== undefined ? { logoKey: input.logoKey } : {}),
      ...(input.defaultLocale !== undefined
        ? { defaultLocale: input.defaultLocale }
        : {}),
      ...(input.supportPhone !== undefined
        ? { supportPhone: input.supportPhone }
        : {}),
      ...(input.storeAddress !== undefined
        ? { storeAddress: input.storeAddress }
        : {}),
      updatedAt: new Date(),
    })
    .where(eq(tenantProfiles.tenantId, validTenantId))
    .returning();

  if (!updated) {
    return null;
  }

  const previousLogoKey =
    input.logoKey !== undefined &&
    existing.logoKey !== null &&
    existing.logoKey !== input.logoKey
      ? existing.logoKey
      : null;

  return { profile: updated, previousLogoKey };
}

export async function seedDefaultDeliveryRules(
  tx: DbTx,
  tenantId: string,
): Promise<DeliveryRule[]> {
  const validTenantId = tenantIdSchema.parse(tenantId);
  const values = DELIVERY_ZONES.map((zone) => ({
    tenantId: validTenantId,
    zone,
    feePaisa: DEFAULT_DELIVERY_FEES_PAISA[zone],
    freeShippingThresholdPaisa: null,
  }));

  await tx
    .insert(deliveryRules)
    .values(values)
    .onConflictDoNothing({
      target: [deliveryRules.tenantId, deliveryRules.zone],
    });

  return listDeliveryRules(tx, validTenantId);
}

export async function listDeliveryRules(
  tx: DbTx,
  tenantId: string,
): Promise<DeliveryRule[]> {
  const validTenantId = tenantIdSchema.parse(tenantId);
  return tx
    .select()
    .from(deliveryRules)
    .where(eq(deliveryRules.tenantId, validTenantId));
}

export async function upsertDeliveryRule(
  tx: DbTx,
  tenantId: string,
  input: {
    zone: DeliveryZone;
    feePaisa: number;
    freeShippingThresholdPaisa: number | null;
  },
): Promise<DeliveryRule> {
  const validTenantId = tenantIdSchema.parse(tenantId);
  const existing = await tx
    .select({ id: deliveryRules.id })
    .from(deliveryRules)
    .where(
      and(
        eq(deliveryRules.tenantId, validTenantId),
        eq(deliveryRules.zone, input.zone),
      ),
    )
    .limit(1);

  if (existing[0]) {
    const [updated] = await tx
      .update(deliveryRules)
      .set({
        feePaisa: input.feePaisa,
        freeShippingThresholdPaisa: input.freeShippingThresholdPaisa,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(deliveryRules.tenantId, validTenantId),
          eq(deliveryRules.id, existing[0].id),
        ),
      )
      .returning();
    if (!updated) {
      throw new Error("Failed to update delivery rule.");
    }
    return updated;
  }

  const [inserted] = await tx
    .insert(deliveryRules)
    .values({
      tenantId: validTenantId,
      zone: input.zone,
      feePaisa: input.feePaisa,
      freeShippingThresholdPaisa: input.freeShippingThresholdPaisa,
    })
    .returning();

  if (!inserted) {
    throw new Error("Failed to insert delivery rule.");
  }
  return inserted;
}

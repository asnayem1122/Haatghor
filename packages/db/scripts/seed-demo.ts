import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { hashPassword } from "better-auth/crypto";
import { and, eq } from "drizzle-orm";
import Redis from "ioredis";
import { createDbClient, createDbPool, type DbClient } from "../src/client";
import {
  account,
  categories,
  coupons,
  deliveryRules,
  member,
  organization,
  products,
  productVariants,
  tenantProfiles,
  tenants,
  user,
  volumeBundles,
} from "../src/schema/index";

function loadEnvFallback(filePath: string): void {
  if (!existsSync(filePath)) {
    return;
  }
  const contents = readFileSync(filePath, "utf8");
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const separatorIdx = line.indexOf("=");
    if (separatorIdx <= 0) {
      continue;
    }
    const key = line.slice(0, separatorIdx).trim();
    const value = line.slice(separatorIdx + 1).trim();
    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

loadEnvFallback(resolve(process.cwd(), "../../.env.local"));
loadEnvFallback(resolve(process.cwd(), "../../.env"));
loadEnvFallback(resolve(process.cwd(), ".env.local"));
loadEnvFallback(resolve(process.cwd(), ".env"));

interface DemoShopSeed {
  slug: string;
  displayName: string;
  tagline: string;
  themePreset: "warm-craft" | "beauty-soft";
  accentHex: string;
  defaultLocale: "en" | "bn";
  ownerEmail: string;
  ownerName: string;
  ownerUserId: string;
  organizationId: string;
  delivery: Array<{
    zone: "inside_dhaka" | "sub_dhaka" | "outside_dhaka";
    feePaisa: number;
    freeShippingThresholdPaisa: number | null;
  }>;
  categories: Array<{
    slug: string;
    nameEn: string;
    nameBn: string;
    sortOrder: number;
  }>;
  products: Array<{
    categorySlug: string;
    slug: string;
    titleEn: string;
    titleBn: string;
    searchKeywords: string;
    descriptionEn: string;
    descriptionBn: string;
    variants: Array<{
      sku: string;
      title: string;
      optionsJson: { color_hex?: string; size?: string };
      pricePaisa: number;
      compareAtPaisa: number | null;
      stockQty: number;
    }>;
    bundles: Array<{
      minQty: number;
      discountType: "fixed_paisa" | "percent_bps";
      discountValue: number;
    }>;
  }>;
  coupon: {
    code: string;
    discountType: "fixed_paisa" | "percent_bps";
    discountValue: number;
    maxDiscountPaisa: number | null;
    minOrderPaisa: number;
  };
}

const DEMO_SHOPS: readonly DemoShopSeed[] = [
  {
    slug: "kalam",
    displayName: "Kalam Craft",
    tagline: "Handloom Heritage & Eid Wear",
    themePreset: "warm-craft",
    accentHex: "#9A3412",
    defaultLocale: "en",
    ownerEmail: "owner@kalam.demo",
    ownerName: "Kalam Owner",
    ownerUserId: "demo-user-kalam-owner",
    organizationId: "demo-org-kalam",
    delivery: [
      {
        zone: "inside_dhaka",
        feePaisa: 7_000,
        freeShippingThresholdPaisa: 250_000,
      },
      {
        zone: "sub_dhaka",
        feePaisa: 10_000,
        freeShippingThresholdPaisa: 350_000,
      },
      {
        zone: "outside_dhaka",
        feePaisa: 13_000,
        freeShippingThresholdPaisa: null,
      },
    ],
    categories: [
      { slug: "panjabi", nameEn: "Panjabi", nameBn: "পাঞ্জাবি", sortOrder: 1 },
      { slug: "jamdani", nameEn: "Jamdani", nameBn: "জামদানি", sortOrder: 2 },
    ],
    products: [
      {
        categorySlug: "panjabi",
        slug: "handloom-cotton-panjabi",
        titleEn: "Handloom Cotton Panjabi",
        titleBn: "হ্যান্ডলুম কটন পাঞ্জাবি",
        searchKeywords: "panjabi punjabi eid cotton handloom",
        descriptionEn:
          "Breathable 100% combed cotton panjabi woven in Sirajganj.",
        descriptionBn: "সিরাজগঞ্জের খাঁটি সুতি হ্যান্ডলুম পাঞ্জাবি।",
        variants: [
          {
            sku: "KLM-PNJ-MID-M",
            title: "Midnight Blue / M",
            optionsJson: { color_hex: "#1E3A8A", size: "M" },
            pricePaisa: 185_000,
            compareAtPaisa: 210_000,
            stockQty: 25,
          },
          {
            sku: "KLM-PNJ-IVR-L",
            title: "Ivory Cream / L",
            optionsJson: { color_hex: "#F5F5F4", size: "L" },
            pricePaisa: 185_000,
            compareAtPaisa: 210_000,
            stockQty: 18,
          },
        ],
        bundles: [
          { minQty: 2, discountType: "fixed_paisa", discountValue: 20_000 },
        ],
      },
      {
        categorySlug: "jamdani",
        slug: "authentic-dhakai-jamdani",
        titleEn: "Authentic Dhakai Jamdani",
        titleBn: "আসল ঢাকাই জামদানি",
        searchKeywords: "jamdani saree sharee dhakai muslin",
        descriptionEn:
          "84-count handwoven Dhakai Jamdani saree with traditional motifs.",
        descriptionBn: "৮৪ কাউন্টের ঐতিহ্যবাহী ঢাকাই জামদানি শাড়ি।",
        variants: [
          {
            sku: "KLM-JMD-CRM-STD",
            title: "Crimson Red",
            optionsJson: { color_hex: "#991B1B" },
            pricePaisa: 850_000,
            compareAtPaisa: 950_000,
            stockQty: 8,
          },
          {
            sku: "KLM-JMD-EMR-STD",
            title: "Emerald Green",
            optionsJson: { color_hex: "#065F46" },
            pricePaisa: 850_000,
            compareAtPaisa: 950_000,
            stockQty: 6,
          },
        ],
        bundles: [],
      },
    ],
    coupon: {
      code: "EID200",
      discountType: "fixed_paisa",
      discountValue: 20_000,
      maxDiscountPaisa: null,
      minOrderPaisa: 150_000,
    },
  },
  {
    slug: "rodela",
    displayName: "Rodela Botanicals",
    tagline: "Gentle Everyday Skincare",
    themePreset: "beauty-soft",
    accentHex: "#BE185D",
    defaultLocale: "bn",
    ownerEmail: "owner@rodela.demo",
    ownerName: "Rodela Owner",
    ownerUserId: "demo-user-rodela-owner",
    organizationId: "demo-org-rodela",
    delivery: [
      {
        zone: "inside_dhaka",
        feePaisa: 6_000,
        freeShippingThresholdPaisa: 150_000,
      },
      {
        zone: "sub_dhaka",
        feePaisa: 9_000,
        freeShippingThresholdPaisa: null,
      },
      {
        zone: "outside_dhaka",
        feePaisa: 12_000,
        freeShippingThresholdPaisa: null,
      },
    ],
    categories: [
      {
        slug: "skincare",
        nameEn: "Skincare",
        nameBn: "স্কিনকেয়ার",
        sortOrder: 1,
      },
      { slug: "serums", nameEn: "Serums", nameBn: "সিরাম", sortOrder: 2 },
    ],
    products: [
      {
        categorySlug: "serums",
        slug: "niacinamide-glow-serum",
        titleEn: "Niacinamide Glow Serum",
        titleBn: "নিয়াসিনামাইড গ্লো সিরাম",
        searchKeywords: "serum niacinamide glow skincare",
        descriptionEn:
          "5% Niacinamide + Zinc PCA daily serum for balanced skin.",
        descriptionBn: "দৈনন্দিন ব্যবহারের ৫% নিয়াসিনামাইড গ্লো সিরাম।",
        variants: [
          {
            sku: "RDL-SRM-30ML",
            title: "30ml Dropper",
            optionsJson: { color_hex: "#FBCFE8", size: "30ml" },
            pricePaisa: 65_000,
            compareAtPaisa: 75_000,
            stockQty: 40,
          },
          {
            sku: "RDL-SRM-50ML",
            title: "50ml Value Bottle",
            optionsJson: { color_hex: "#F472B6", size: "50ml" },
            pricePaisa: 95_000,
            compareAtPaisa: 110_000,
            stockQty: 22,
          },
        ],
        bundles: [
          { minQty: 2, discountType: "percent_bps", discountValue: 1_000 },
        ],
      },
      {
        categorySlug: "skincare",
        slug: "rice-water-cleanser",
        titleEn: "Rice Water Gentle Cleanser",
        titleBn: "রাইস ওয়াটার ক্লিনজার",
        searchKeywords: "cleanser facewash rice water",
        descriptionEn: "pH-balanced rice ferment foaming cleanser.",
        descriptionBn: "কোমল রাইস ওয়াটার ফেস ক্লিনজার।",
        variants: [
          {
            sku: "RDL-CLN-100ML",
            title: "100ml Tube",
            optionsJson: { color_hex: "#FEF3C7", size: "100ml" },
            pricePaisa: 48_000,
            compareAtPaisa: null,
            stockQty: 35,
          },
        ],
        bundles: [],
      },
    ],
    coupon: {
      code: "GLOW10",
      discountType: "percent_bps",
      discountValue: 1_000,
      maxDiscountPaisa: 30_000,
      minOrderPaisa: 80_000,
    },
  },
];

async function seedShop(
  db: DbClient,
  shop: DemoShopSeed,
  passwordHash: string,
): Promise<string> {
  // 1. Upsert tenant
  const [tenant] = await db
    .insert(tenants)
    .values({ slug: shop.slug, status: "active" })
    .onConflictDoUpdate({
      target: tenants.slug,
      set: { status: "active", updatedAt: new Date() },
    })
    .returning({ id: tenants.id });

  if (!tenant) {
    throw new Error(`Failed to upsert tenant for ${shop.slug}`);
  }

  // 2. Upsert tenant profile
  await db
    .insert(tenantProfiles)
    .values({
      tenantId: tenant.id,
      displayName: shop.displayName,
      tagline: shop.tagline,
      themePreset: shop.themePreset,
      accentHex: shop.accentHex,
      defaultLocale: shop.defaultLocale,
    })
    .onConflictDoUpdate({
      target: tenantProfiles.tenantId,
      set: {
        displayName: shop.displayName,
        tagline: shop.tagline,
        themePreset: shop.themePreset,
        accentHex: shop.accentHex,
        defaultLocale: shop.defaultLocale,
        updatedAt: new Date(),
      },
    });

  // 3. Upsert Better Auth owner user, credential account, organization & member
  const existingUsers = await db
    .select({ id: user.id })
    .from(user)
    .where(eq(user.email, shop.ownerEmail))
    .limit(1);

  const userId = existingUsers[0]?.id ?? shop.ownerUserId;
  if (!existingUsers[0]) {
    await db
      .insert(user)
      .values({
        id: userId,
        name: shop.ownerName,
        email: shop.ownerEmail,
        emailVerified: true,
      })
      .onConflictDoNothing({ target: user.email });
  }

  const existingAccounts = await db
    .select({ id: account.id })
    .from(account)
    .where(
      and(eq(account.userId, userId), eq(account.providerId, "credential")),
    )
    .limit(1);

  if (!existingAccounts[0]) {
    await db.insert(account).values({
      id: `demo-acc-${shop.slug}-owner`,
      accountId: userId,
      providerId: "credential",
      userId,
      password: passwordHash,
    });
  }

  const existingOrgs = await db
    .select({ id: organization.id })
    .from(organization)
    .where(eq(organization.tenantId, tenant.id))
    .limit(1);

  const orgId = existingOrgs[0]?.id ?? shop.organizationId;
  if (!existingOrgs[0]) {
    await db
      .insert(organization)
      .values({
        id: orgId,
        name: shop.displayName,
        slug: shop.slug,
        tenantId: tenant.id,
      })
      .onConflictDoNothing({ target: organization.tenantId });
  }

  await db
    .insert(member)
    .values({
      id: `demo-member-${shop.slug}-owner`,
      organizationId: orgId,
      userId,
      role: "owner",
    })
    .onConflictDoNothing({
      target: [member.organizationId, member.userId],
    });

  // 4. Upsert delivery rules
  for (const rule of shop.delivery) {
    await db
      .insert(deliveryRules)
      .values({
        tenantId: tenant.id,
        zone: rule.zone,
        feePaisa: rule.feePaisa,
        freeShippingThresholdPaisa: rule.freeShippingThresholdPaisa,
      })
      .onConflictDoUpdate({
        target: [deliveryRules.tenantId, deliveryRules.zone],
        set: {
          feePaisa: rule.feePaisa,
          freeShippingThresholdPaisa: rule.freeShippingThresholdPaisa,
          updatedAt: new Date(),
        },
      });
  }

  // 5. Upsert categories
  const categoryIdBySlug = new Map<string, string>();
  for (const cat of shop.categories) {
    const [upsertedCat] = await db
      .insert(categories)
      .values({
        tenantId: tenant.id,
        slug: cat.slug,
        nameEn: cat.nameEn,
        nameBn: cat.nameBn,
        sortOrder: cat.sortOrder,
      })
      .onConflictDoUpdate({
        target: [categories.tenantId, categories.slug],
        set: {
          nameEn: cat.nameEn,
          nameBn: cat.nameBn,
          sortOrder: cat.sortOrder,
          updatedAt: new Date(),
        },
      })
      .returning({ id: categories.id });

    if (upsertedCat) {
      categoryIdBySlug.set(cat.slug, upsertedCat.id);
    }
  }

  // 6. Upsert products, variants, and volume bundles
  for (const prod of shop.products) {
    const categoryId = categoryIdBySlug.get(prod.categorySlug);
    if (!categoryId) {
      throw new Error(`Missing categoryId for ${prod.categorySlug}`);
    }

    const [upsertedProd] = await db
      .insert(products)
      .values({
        tenantId: tenant.id,
        categoryId,
        slug: prod.slug,
        titleEn: prod.titleEn,
        titleBn: prod.titleBn,
        searchKeywords: prod.searchKeywords,
        descriptionEn: prod.descriptionEn,
        descriptionBn: prod.descriptionBn,
        status: "active",
      })
      .onConflictDoUpdate({
        target: [products.tenantId, products.slug],
        set: {
          categoryId,
          titleEn: prod.titleEn,
          titleBn: prod.titleBn,
          searchKeywords: prod.searchKeywords,
          descriptionEn: prod.descriptionEn,
          descriptionBn: prod.descriptionBn,
          status: "active",
          updatedAt: new Date(),
        },
      })
      .returning({ id: products.id });

    if (!upsertedProd) {
      throw new Error(`Failed to upsert product ${prod.slug}`);
    }

    for (const variant of prod.variants) {
      await db
        .insert(productVariants)
        .values({
          tenantId: tenant.id,
          productId: upsertedProd.id,
          sku: variant.sku,
          title: variant.title,
          optionsJson: variant.optionsJson,
          pricePaisa: variant.pricePaisa,
          compareAtPaisa: variant.compareAtPaisa,
          stockQty: variant.stockQty,
        })
        .onConflictDoUpdate({
          target: [productVariants.tenantId, productVariants.sku],
          set: {
            productId: upsertedProd.id,
            title: variant.title,
            optionsJson: variant.optionsJson,
            pricePaisa: variant.pricePaisa,
            compareAtPaisa: variant.compareAtPaisa,
            stockQty: variant.stockQty,
            updatedAt: new Date(),
          },
        });
    }

    for (const bundle of prod.bundles) {
      await db
        .insert(volumeBundles)
        .values({
          tenantId: tenant.id,
          productId: upsertedProd.id,
          minQty: bundle.minQty,
          discountType: bundle.discountType,
          discountValue: bundle.discountValue,
        })
        .onConflictDoUpdate({
          target: [
            volumeBundles.tenantId,
            volumeBundles.productId,
            volumeBundles.minQty,
          ],
          set: {
            discountType: bundle.discountType,
            discountValue: bundle.discountValue,
            updatedAt: new Date(),
          },
        });
    }
  }

  // 7. Upsert coupon
  await db
    .insert(coupons)
    .values({
      tenantId: tenant.id,
      code: shop.coupon.code,
      discountType: shop.coupon.discountType,
      discountValue: shop.coupon.discountValue,
      maxDiscountPaisa: shop.coupon.maxDiscountPaisa,
      minOrderPaisa: shop.coupon.minOrderPaisa,
      isActive: true,
    })
    .onConflictDoUpdate({
      target: [coupons.tenantId, coupons.code],
      set: {
        discountType: shop.coupon.discountType,
        discountValue: shop.coupon.discountValue,
        maxDiscountPaisa: shop.coupon.maxDiscountPaisa,
        minOrderPaisa: shop.coupon.minOrderPaisa,
        isActive: true,
        updatedAt: new Date(),
      },
    });

  return tenant.id;
}

async function evictValkeyHostCache(slugs: readonly string[]): Promise<void> {
  const valkeyUrl = process.env.VALKEY_URL;
  if (!valkeyUrl) {
    return;
  }

  const rootDomain = (process.env.ROOT_DOMAIN ?? "localhost:3000")
    .trim()
    .toLowerCase();
  const colonIdx = rootDomain.indexOf(":");
  const rootHostname =
    colonIdx === -1 ? rootDomain : rootDomain.slice(0, colonIdx);

  const client = new Redis(valkeyUrl, {
    commandTimeout: 150,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 0,
    lazyConnect: true,
  });

  client.on("error", () => {
    // Non-fatal in seed script; handled below.
  });

  try {
    await client.connect();
    const keys = slugs.map((slug) => `routing:host:${slug}.${rootHostname}`);
    if (keys.length > 0) {
      await client.del(...keys);
    }
  } catch (error: unknown) {
    process.stderr.write(
      `Warning: Valkey host cache eviction skipped (${error instanceof Error ? error.message : String(error)})\n`,
    );
  } finally {
    await client.quit().catch(() => {
      client.disconnect();
    });
  }
}

async function main(): Promise<void> {
  const migratorUrl = process.env.DATABASE_MIGRATOR_URL;
  if (!migratorUrl) {
    throw new Error(
      "DATABASE_MIGRATOR_URL is required to run pnpm db:seed:demo.",
    );
  }

  const pool = createDbPool(migratorUrl, { max: 2 });
  const db = createDbClient(pool);

  try {
    const demoPasswordHash = await hashPassword("HaatghorDemo#2026");
    for (const shop of DEMO_SHOPS) {
      const tenantId = await seedShop(db, shop, demoPasswordHash);
      process.stdout.write(
        `Seeded demo shop "${shop.slug}" (tenantId=${tenantId}, owner=${shop.ownerEmail})\n`,
      );
    }
    await evictValkeyHostCache(DEMO_SHOPS.map((s) => s.slug));
  } finally {
    await pool.end();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(
    `Demo seed failed: ${error instanceof Error ? error.stack ?? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
});

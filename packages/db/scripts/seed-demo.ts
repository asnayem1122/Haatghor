import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { hashPassword } from "better-auth/crypto";
import Redis from "ioredis";
import { Pool } from "pg";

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
  pool: Pool,
  shop: DemoShopSeed,
  passwordHash: string,
): Promise<string> {
  // 1. Upsert tenant
  const tenantRes = await pool.query<{ id: string }>(
    `INSERT INTO public.tenants (slug, status)
     VALUES ($1, 'active')
     ON CONFLICT (slug) DO UPDATE
       SET status = 'active', updated_at = now()
     RETURNING id`,
    [shop.slug],
  );
  const tenantId = tenantRes.rows[0]?.id;
  if (!tenantId) {
    throw new Error(`Failed to upsert tenant for ${shop.slug}`);
  }

  // 2. Upsert tenant profile
  await pool.query(
    `INSERT INTO public.tenant_profiles (
       tenant_id, display_name, tagline, theme_preset, accent_hex, default_locale
     )
     VALUES ($1, $2, $3, $4, $5, $6)
     ON CONFLICT (tenant_id) DO UPDATE
       SET display_name = EXCLUDED.display_name,
           tagline = EXCLUDED.tagline,
           theme_preset = EXCLUDED.theme_preset,
           accent_hex = EXCLUDED.accent_hex,
           default_locale = EXCLUDED.default_locale,
           updated_at = now()`,
    [
      tenantId,
      shop.displayName,
      shop.tagline,
      shop.themePreset,
      shop.accentHex,
      shop.defaultLocale,
    ],
  );

  // 3. Upsert Better Auth owner user, credential account, organization & member
  const existingUsers = await pool.query<{ id: string }>(
    `SELECT id FROM public."user" WHERE email = $1 LIMIT 1`,
    [shop.ownerEmail],
  );
  const userId = existingUsers.rows[0]?.id ?? shop.ownerUserId;
  if (!existingUsers.rows[0]) {
    await pool.query(
      `INSERT INTO public."user" (id, name, email, "emailVerified")
       VALUES ($1, $2, $3, true)
       ON CONFLICT (email) DO NOTHING`,
      [userId, shop.ownerName, shop.ownerEmail],
    );
  }

  const existingAccounts = await pool.query<{ id: string }>(
    `SELECT id FROM public.account
     WHERE "userId" = $1 AND "providerId" = 'credential'
     LIMIT 1`,
    [userId],
  );
  if (!existingAccounts.rows[0]) {
    await pool.query(
      `INSERT INTO public.account (id, "accountId", "providerId", "userId", password)
       VALUES ($1, $2, 'credential', $3, $4)`,
      [`demo-acc-${shop.slug}-owner`, userId, userId, passwordHash],
    );
  }

  const existingOrgs = await pool.query<{ id: string }>(
    `SELECT id FROM public.organization WHERE tenant_id = $1 LIMIT 1`,
    [tenantId],
  );
  const orgId = existingOrgs.rows[0]?.id ?? shop.organizationId;
  if (!existingOrgs.rows[0]) {
    await pool.query(
      `INSERT INTO public.organization (id, name, slug, tenant_id)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (tenant_id) DO NOTHING`,
      [orgId, shop.displayName, shop.slug, tenantId],
    );
  }

  await pool.query(
    `INSERT INTO public.member (id, "organizationId", "userId", role)
     VALUES ($1, $2, $3, 'owner')
     ON CONFLICT ("organizationId", "userId") DO NOTHING`,
    [`demo-member-${shop.slug}-owner`, orgId, userId],
  );

  // 4. Upsert delivery rules
  for (const rule of shop.delivery) {
    await pool.query(
      `INSERT INTO public.delivery_rules (
         tenant_id, zone, fee_paisa, free_shipping_threshold_paisa
       )
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (tenant_id, zone) DO UPDATE
         SET fee_paisa = EXCLUDED.fee_paisa,
             free_shipping_threshold_paisa = EXCLUDED.free_shipping_threshold_paisa,
             updated_at = now()`,
      [tenantId, rule.zone, rule.feePaisa, rule.freeShippingThresholdPaisa],
    );
  }

  // 5. Upsert categories
  const categoryIdBySlug = new Map<string, string>();
  for (const cat of shop.categories) {
    const catRes = await pool.query<{ id: string }>(
      `INSERT INTO public.categories (tenant_id, slug, name_en, name_bn, sort_order)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (tenant_id, slug) DO UPDATE
         SET name_en = EXCLUDED.name_en,
             name_bn = EXCLUDED.name_bn,
             sort_order = EXCLUDED.sort_order,
             updated_at = now()
       RETURNING id`,
      [tenantId, cat.slug, cat.nameEn, cat.nameBn, cat.sortOrder],
    );
    const catId = catRes.rows[0]?.id;
    if (catId) {
      categoryIdBySlug.set(cat.slug, catId);
    }
  }

  // 6. Upsert products, variants, and volume bundles
  for (const prod of shop.products) {
    const categoryId = categoryIdBySlug.get(prod.categorySlug);
    if (!categoryId) {
      throw new Error(`Missing categoryId for ${prod.categorySlug}`);
    }

    const prodRes = await pool.query<{ id: string }>(
      `INSERT INTO public.products (
         tenant_id, category_id, slug, title_en, title_bn,
         search_keywords, description_en, description_bn, status
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'active')
       ON CONFLICT (tenant_id, slug) DO UPDATE
         SET category_id = EXCLUDED.category_id,
             title_en = EXCLUDED.title_en,
             title_bn = EXCLUDED.title_bn,
             search_keywords = EXCLUDED.search_keywords,
             description_en = EXCLUDED.description_en,
             description_bn = EXCLUDED.description_bn,
             status = 'active',
             updated_at = now()
       RETURNING id`,
      [
        tenantId,
        categoryId,
        prod.slug,
        prod.titleEn,
        prod.titleBn,
        prod.searchKeywords,
        prod.descriptionEn,
        prod.descriptionBn,
      ],
    );
    const productId = prodRes.rows[0]?.id;
    if (!productId) {
      throw new Error(`Failed to upsert product ${prod.slug}`);
    }

    for (const variant of prod.variants) {
      await pool.query(
        `INSERT INTO public.product_variants (
           tenant_id, product_id, sku, title, options_json,
           price_paisa, compare_at_paisa, stock_qty
         )
         VALUES ($1, $2, $3, $4, $5::jsonb, $6, $7, $8)
         ON CONFLICT (tenant_id, sku) DO UPDATE
           SET product_id = EXCLUDED.product_id,
               title = EXCLUDED.title,
               options_json = EXCLUDED.options_json,
               price_paisa = EXCLUDED.price_paisa,
               compare_at_paisa = EXCLUDED.compare_at_paisa,
               stock_qty = EXCLUDED.stock_qty,
               updated_at = now()`,
        [
          tenantId,
          productId,
          variant.sku,
          variant.title,
          JSON.stringify(variant.optionsJson),
          variant.pricePaisa,
          variant.compareAtPaisa,
          variant.stockQty,
        ],
      );
    }

    for (const bundle of prod.bundles) {
      await pool.query(
        `INSERT INTO public.volume_bundles (
           tenant_id, product_id, min_qty, discount_type, discount_value
         )
         VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (tenant_id, product_id, min_qty) DO UPDATE
           SET discount_type = EXCLUDED.discount_type,
               discount_value = EXCLUDED.discount_value,
               updated_at = now()`,
        [
          tenantId,
          productId,
          bundle.minQty,
          bundle.discountType,
          bundle.discountValue,
        ],
      );
    }
  }

  // 7. Upsert coupon
  await pool.query(
    `INSERT INTO public.coupons (
       tenant_id, code, discount_type, discount_value,
       max_discount_paisa, min_order_paisa, is_active
     )
     VALUES ($1, $2, $3, $4, $5, $6, true)
     ON CONFLICT (tenant_id, code) DO UPDATE
       SET discount_type = EXCLUDED.discount_type,
           discount_value = EXCLUDED.discount_value,
           max_discount_paisa = EXCLUDED.max_discount_paisa,
           min_order_paisa = EXCLUDED.min_order_paisa,
           is_active = true,
           updated_at = now()`,
    [
      tenantId,
      shop.coupon.code,
      shop.coupon.discountType,
      shop.coupon.discountValue,
      shop.coupon.maxDiscountPaisa,
      shop.coupon.minOrderPaisa,
    ],
  );

  return tenantId;
}

async function seedDemoPaymentConfigs(
  pool: Pool,
  tenantId: string,
  slug: string,
): Promise<void> {
  const accountSuffix = slug === "kalam" ? "01711000101" : "01711000202";
  const configs = [
    {
      provider: "bkash",
      accountNumber: accountSuffix,
      accountType: "personal",
      instructionsEn: "Send Money via bKash app and submit your TrxID.",
      instructionsBn: "বিকাশ অ্যাপ থেকে সেন্ড মানি করে TrxID জমা দিন।",
    },
    {
      provider: "nagad",
      accountNumber: accountSuffix,
      accountType: "personal",
      instructionsEn: "Send Money via Nagad and submit your TrxID.",
      instructionsBn: "নগদ থেকে সেন্ড মানি করে TrxID জমা দিন।",
    },
  ];

  for (const cfg of configs) {
    await pool.query(
      `INSERT INTO public.tenant_payment_configs
         (tenant_id, provider, account_number, account_type, instructions_en, instructions_bn, is_active)
       VALUES ($1, $2, $3, $4, $5, $6, true)
       ON CONFLICT (tenant_id, provider) DO UPDATE
         SET account_number = EXCLUDED.account_number,
             account_type = EXCLUDED.account_type,
             instructions_en = EXCLUDED.instructions_en,
             instructions_bn = EXCLUDED.instructions_bn,
             is_active = true,
             updated_at = now()`,
      [
        tenantId,
        cfg.provider,
        cfg.accountNumber,
        cfg.accountType,
        cfg.instructionsEn,
        cfg.instructionsBn,
      ],
    );
  }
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

  const pool = new Pool({ connectionString: migratorUrl, max: 2 });

  try {
    const demoPasswordHash = await hashPassword("HaatghorDemo#2026");
    for (const shop of DEMO_SHOPS) {
      const tenantId = await seedShop(pool, shop, demoPasswordHash);
      await seedDemoPaymentConfigs(pool, tenantId, shop.slug);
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
    `Demo seed failed: ${error instanceof Error ? (error.stack ?? error.message) : String(error)}\n`,
  );
  process.exitCode = 1;
});

import type { StoreLocale } from "@haatghor/shared";
import { connection } from "next/server";
import { getLiveProductVariantStock, withTenant } from "@haatghor/db";
import { LiveStockHydrator } from "@/lib/live-stock-store";

export function ProductStockBadgeSkeleton() {
  return (
    <div
      className="h-7 w-36 animate-pulse rounded-full"
      style={{ backgroundColor: "var(--hg-surface-muted)" }}
    />
  );
}

/**
 * Uncached `<Suspense>` island fetching live `product_variants.stock_qty`
 * (`DEC-ARCH-07`) and hydrating client buy-box state.
 */
export async function ProductStockIsland({
  tenantId,
  productId,
  defaultVariantId,
  locale,
}: {
  tenantId: string;
  productId: string;
  defaultVariantId: string | null;
  locale: StoreLocale;
}) {
  await connection();
  const stockMap = await withTenant(tenantId, (tx) =>
    getLiveProductVariantStock(tx, tenantId, productId),
  );

  return (
    <LiveStockHydrator
      productId={productId}
      stockMap={stockMap}
      defaultVariantId={defaultVariantId}
      locale={locale}
    />
  );
}

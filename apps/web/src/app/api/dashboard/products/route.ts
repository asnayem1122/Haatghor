import type { NextRequest } from "next/server";
import {
  createProduct,
  listProducts,
  searchProducts,
} from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import {
  createProductSchema,
  PRODUCT_STATUSES,
  type ProductStatus,
} from "@haatghor/shared";
import { invalidateTenantCache } from "@/lib/cache-invalidation";
import {
  handleDashboardError,
  noStoreJson,
  parseJsonBody,
} from "@/lib/dashboard-api";
import { requireMerchantSession } from "@/lib/merchant-session";

function parseStatusParam(raw: string | null): ProductStatus | undefined {
  if (!raw) {
    return undefined;
  }
  return PRODUCT_STATUSES.includes(raw as ProductStatus)
    ? (raw as ProductStatus)
    : undefined;
}

export async function GET(request: NextRequest) {
  try {
    const session = await requireMerchantSession(["owner", "manager", "packer"]);
    const q = request.nextUrl.searchParams.get("q");
    const status = parseStatusParam(
      request.nextUrl.searchParams.get("status"),
    );

    const items = await withTenant(session.tenantId, (tx) =>
      q !== null && q.trim().length > 0
        ? searchProducts(tx, session.tenantId, q, {
            ...(status !== undefined ? { status } : {}),
          })
        : listProducts(tx, session.tenantId, {
            ...(status !== undefined ? { status } : {}),
          }),
    );

    return noStoreJson({ products: items });
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}

export async function POST(request: NextRequest) {
  try {
    const session = await requireMerchantSession(["owner", "manager"], {
      isMutation: true,
    });
    const input = createProductSchema.parse(await parseJsonBody(request));
    const product = await withTenant(session.tenantId, (tx) =>
      createProduct(tx, session.tenantId, input),
    );
    invalidateTenantCache(session.tenantId, ["catalog"]);
    return noStoreJson({ product }, 201);
  } catch (error: unknown) {
    return handleDashboardError(error);
  }
}

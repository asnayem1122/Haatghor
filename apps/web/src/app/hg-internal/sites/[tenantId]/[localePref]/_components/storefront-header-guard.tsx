import { requireActiveStorefrontContext } from "@/lib/storefront-context";

/**
 * Zero-DOM sibling guard executed inside `<Suspense fallback={null}>` in `layout.tsx`
 * so `headers()` validation never wraps `{children}` in a dynamic `<Suspense>` hole.
 */
export async function StorefrontHeaderGuard({
  tenantId,
  localePref,
}: {
  tenantId: string;
  localePref: string;
}) {
  await requireActiveStorefrontContext(tenantId, localePref);
  return null;
}

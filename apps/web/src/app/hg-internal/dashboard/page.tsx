import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import {
  listCategories,
  listMerchantOrders,
  listProducts,
} from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import { formatBdtFromPaisa } from "@haatghor/shared";
import { DashboardShell } from "./_components/dashboard-shell";
import { loadDashboardSessionOrRedirect } from "./_lib/dashboard-loader";

export const metadata: Metadata = {
  title: "Merchant Overview",
  description: "Overview of your Haatghor store KPIs, orders, and catalog.",
};

async function DashboardOverviewContent() {
  const loaded = await loadDashboardSessionOrRedirect();
  if (loaded.kind === "select_org") {
    return (
      <main className="flex min-h-screen items-center justify-center bg-[#FAF7F2] px-4">
        <div className="w-full max-w-md rounded-2xl border border-[#E5E0D8] bg-white p-6 shadow-xs">
          <h1 className="text-lg font-semibold text-[#16211D]">
            Select Store Workspace
          </h1>
          <div className="mt-4 space-y-2">
            {loaded.organizations.map((org) => (
              <form
                key={org.organizationId}
                action="/api/auth/organization/set-active"
                method="POST"
              >
                <input
                  type="hidden"
                  name="organizationId"
                  value={org.organizationId}
                />
                <div className="flex items-center justify-between rounded-lg border border-[#E5E0D8] p-3">
                  <div>
                    <p className="text-sm font-medium">{org.orgName}</p>
                    <p className="text-xs text-[#16211D]/60">
                      {org.orgSlug} · {org.role}
                    </p>
                  </div>
                  <Link
                    href="/products"
                    className="text-xs font-medium text-[#0F5D45] underline"
                  >
                    Open
                  </Link>
                </div>
              </form>
            ))}
          </div>
        </div>
      </main>
    );
  }

  const { session, organizations } = loaded;
  const stats = await withTenant(session.tenantId, async (tx) => {
    const prods = await listProducts(tx, session.tenantId, { limit: 100 });
    const cats = await listCategories(tx, session.tenantId);
    const ordersRes = await listMerchantOrders(tx, session.tenantId, {
      limit: 100,
    });

    let gmvPaisa = 0;
    let pendingMfsCount = 0;
    let awaitingDispatchCount = 0;

    for (const entry of ordersRes.items) {
      if (entry.order.orderStatus !== "cancelled") {
        gmvPaisa += entry.order.totalPaisa;
      }
      if (entry.order.paymentStatus === "pending_verification") {
        pendingMfsCount += 1;
      }
      if (
        entry.order.orderStatus === "confirmed" ||
        entry.order.orderStatus === "packed"
      ) {
        awaitingDispatchCount += 1;
      }
    }

    return {
      productCount: prods.length,
      activeProductCount: prods.filter((p) => p.status === "active").length,
      categoryCount: cats.length,
      orderCount: ordersRes.items.length,
      hasMoreOrders: ordersRes.nextCursor !== null,
      gmvPaisa,
      pendingMfsCount,
      awaitingDispatchCount,
      recentOrders: ordersRes.items.slice(0, 5),
    };
  });

  return (
    <DashboardShell
      orgName={session.orgName}
      orgSlug={session.orgSlug}
      organizationId={session.organizationId}
      role={session.role}
      tenantStatus={session.tenantStatus}
      organizations={organizations}
    >
      <header className="mb-6 flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#16211D]">
            {session.orgName}
          </h1>
          <p className="mt-1 text-sm text-[#16211D]/70">
            Storefront slug: <code>{session.orgSlug}</code> · Signed in as{" "}
            {session.email}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <Link
            href="/products"
            className="inline-flex min-h-[40px] items-center rounded-lg bg-[#0F5D45] px-4 py-2 text-xs font-semibold text-white transition hover:bg-[#0B4A37]"
          >
            + Add Product
          </Link>
          <Link
            href="/orders"
            className="inline-flex min-h-[40px] items-center rounded-lg border border-[#D8D0C5] bg-white px-4 py-2 text-xs font-semibold text-[#16211D] transition hover:bg-[#FAF7F2]"
          >
            Process Orders
          </Link>
          <Link
            href="/settings#mfs"
            className="inline-flex min-h-[40px] items-center rounded-lg border border-[#D8D0C5] bg-white px-4 py-2 text-xs font-semibold text-[#16211D] transition hover:bg-[#FAF7F2]"
          >
            Configure Payments
          </Link>
        </div>
      </header>

      {/* Executive KPI Cards */}
      <section className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="rounded-xl border border-[#E5E0D8] bg-white p-4 shadow-2xs">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#16211D]/60">
            Revenue / GMV
          </p>
          <p className="mt-2 text-2xl font-bold tabular-nums text-[#0F5D45]">
            {formatBdtFromPaisa(stats.gmvPaisa, "en")}
          </p>
          <p className="mt-1 text-xs text-[#16211D]/60">
            Non-cancelled orders
          </p>
        </div>

        <div className="rounded-xl border border-[#E5E0D8] bg-white p-4 shadow-2xs">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#16211D]/60">
            Total Orders
          </p>
          <p className="mt-2 text-2xl font-bold tabular-nums text-[#16211D]">
            {String(stats.orderCount)}
            {stats.hasMoreOrders ? "+" : ""}
          </p>
          <Link
            href="/orders"
            className="mt-1 inline-flex min-h-[40px] items-center text-xs font-medium text-[#0F5D45] underline"
          >
            View queue
          </Link>
        </div>

        <div className="rounded-xl border border-[#E5E0D8] bg-white p-4 shadow-2xs">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#16211D]/60">
            Pending MFS
          </p>
          <p className="mt-2 text-2xl font-bold tabular-nums text-[#C2410C]">
            {String(stats.pendingMfsCount)}
          </p>
          <p className="mt-1 text-xs text-[#16211D]/60">
            Needs TrxID verification
          </p>
        </div>

        <div className="rounded-xl border border-[#E5E0D8] bg-white p-4 shadow-2xs">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#16211D]/60">
            Awaiting Dispatch
          </p>
          <p className="mt-2 text-2xl font-bold tabular-nums text-[#16211D]">
            {String(stats.awaitingDispatchCount)}
          </p>
          <p className="mt-1 text-xs text-[#16211D]/60">
            Confirmed / packed orders
          </p>
        </div>

        <div className="rounded-xl border border-[#E5E0D8] bg-white p-4 shadow-2xs">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#16211D]/60">
            Active Products
          </p>
          <p className="mt-2 text-2xl font-bold tabular-nums text-[#0F5D45]">
            {String(stats.activeProductCount)}
            <span className="text-sm font-normal text-[#16211D]/55">
              {" "}
              / {String(stats.productCount)}
            </span>
          </p>
          <p className="mt-1 text-xs text-[#16211D]/60">
            {String(stats.categoryCount)} categories
          </p>
        </div>
      </section>

      {/* Recent Orders */}
      <section className="mt-8 rounded-2xl border border-[#E5E0D8] bg-white p-5 shadow-2xs">
        <div className="mb-4 flex items-center justify-between">
          <div>
            <h2 className="text-base font-semibold text-[#16211D]">
              Recent Orders
            </h2>
            <p className="text-xs text-[#16211D]/60">
              Latest customer orders requiring verification, packing, or tracking
            </p>
          </div>
          <Link
            href="/orders"
            className="inline-flex min-h-[40px] items-center text-xs font-semibold text-[#0F5D45] underline"
          >
            All orders →
          </Link>
        </div>

        {stats.recentOrders.length === 0 ? (
          <p className="rounded-xl border border-dashed border-[#E5E0D8] bg-[#FAF7F2]/60 p-6 text-center text-sm text-[#16211D]/65">
            No orders placed yet. Share your storefront link to accept COD, MFS,
            and SSLCommerz orders.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead>
                <tr className="border-b border-[#E5E0D8] text-xs uppercase tracking-wider text-[#16211D]/60">
                  <th className="py-2.5 pr-4 font-semibold">Order</th>
                  <th className="py-2.5 pr-4 font-semibold">Customer</th>
                  <th className="py-2.5 pr-4 font-semibold">Status</th>
                  <th className="py-2.5 pr-4 font-semibold">Payment</th>
                  <th className="py-2.5 text-right font-semibold">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E0D8]">
                {stats.recentOrders.map(({ order }) => (
                  <tr key={order.id} className="hover:bg-[#FAF7F2]/70">
                    <td className="py-3 pr-4 font-mono text-xs font-semibold">
                      <Link
                        href={`/orders/${order.id}`}
                        className="inline-flex min-h-[40px] items-center text-[#0F5D45] underline-offset-4 hover:underline"
                      >
                        {order.orderNumber}
                      </Link>
                    </td>
                    <td className="py-3 pr-4">
                      <span className="font-medium">{order.customerName}</span>
                    </td>
                    <td className="py-3 pr-4">
                      <span className="rounded-full bg-[#FAF7F2] px-2.5 py-0.5 text-xs font-medium capitalize text-[#16211D]">
                        {order.orderStatus}
                      </span>
                    </td>
                    <td className="py-3 pr-4">
                      <span className="rounded-full border border-[#E5E0D8] px-2.5 py-0.5 text-xs font-medium capitalize text-[#16211D]/80">
                        {order.paymentStatus.replaceAll("_", " ")}
                      </span>
                    </td>
                    <td className="py-3 text-right font-semibold tabular-nums">
                      {formatBdtFromPaisa(order.totalPaisa, "en")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </DashboardShell>
  );
}

export default function DashboardPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-screen items-center justify-center bg-[#FAF7F2] text-sm text-[#16211D]/70">
          Loading merchant dashboard...
        </div>
      }
    >
      <DashboardOverviewContent />
    </Suspense>
  );
}

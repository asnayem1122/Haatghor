import type { Metadata } from "next";
import { Suspense } from "react";
import { listMerchantOrders } from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import type { OrderStatus, PaymentMethod, PaymentStatus } from "@haatghor/shared";
import { DashboardShell } from "../_components/dashboard-shell";
import { loadDashboardSessionOrRedirect } from "../_lib/dashboard-loader";
import {
  OrdersQueueClient,
  type SerializedOrderListItem,
} from "./_components/orders-queue-client";

export const metadata: Metadata = {
  title: "Orders & Fulfillment",
  description: "Verify Manual MFS payments, pack confirmed orders, and dispatch via Steadfast.",
};

async function OrdersPageContent() {
  const loaded = await loadDashboardSessionOrRedirect([
    "owner",
    "manager",
    "packer",
  ]);
  if (loaded.kind === "select_org") {
    return null;
  }
  const { session, organizations } = loaded;
  const result = await withTenant(session.tenantId, (tx) =>
    listMerchantOrders(tx, session.tenantId, { limit: 50 }),
  );

  const serializedItems: SerializedOrderListItem[] = result.items.map(
    (entry) => ({
      order: {
        id: entry.order.id,
        orderNumber: entry.order.orderNumber,
        customerName: entry.order.customerName,
        customerPhone: entry.order.customerPhone,
        paymentMethod: entry.order.paymentMethod as PaymentMethod,
        paymentStatus: entry.order.paymentStatus as PaymentStatus,
        orderStatus: entry.order.orderStatus as OrderStatus,
        mfsProvider: entry.order.mfsProvider,
        mfsTrxId: entry.order.mfsTrxId,
        reservationExpiresAt:
          entry.order.reservationExpiresAt?.toISOString() ?? null,
        latePaymentFlaggedAt:
          entry.order.latePaymentFlaggedAt?.toISOString() ?? null,
        refundedAt: entry.order.refundedAt?.toISOString() ?? null,
        totalPaisa: entry.order.totalPaisa,
        createdAt: entry.order.createdAt.toISOString(),
      },
      isOverdueMfs: entry.isOverdueMfs,
      activeShipment: entry.activeShipment,
    }),
  );

  return (
    <DashboardShell
      orgName={session.orgName}
      orgSlug={session.orgSlug}
      organizationId={session.organizationId}
      role={session.role}
      tenantStatus={session.tenantStatus}
      organizations={organizations}
    >
      <header className="mb-6">
        <h1 className="text-2xl font-semibold">Orders & Fulfillment</h1>
        <p className="text-sm text-[#16211D]/70">
          Verify Manual MFS payments, pack confirmed orders, and dispatch via
          Steadfast courier.
        </p>
      </header>
      <OrdersQueueClient
        initialItems={serializedItems}
        initialNextCursor={result.nextCursor}
      />
    </DashboardShell>
  );
}

export default function OrdersPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#FAF7F2] p-8 text-sm text-[#16211D]/70">
          Loading merchant orders...
        </div>
      }
    >
      <OrdersPageContent />
    </Suspense>
  );
}

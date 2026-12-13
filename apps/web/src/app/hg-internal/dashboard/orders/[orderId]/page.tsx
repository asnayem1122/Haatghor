import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { z } from "zod";
import {
  getMerchantOrderDetail,
  getTenantProfileByTenantId,
} from "@haatghor/db/service";
import { withTenant } from "@haatghor/db/tenant";
import type {
  DeliveryZone,
  OrderEventActor,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  ShipmentStatus,
} from "@haatghor/shared";
import { createS3StorageAdapterFromEnv } from "@haatghor/storage";
import { DashboardShell } from "../../_components/dashboard-shell";
import { loadDashboardSessionOrRedirect } from "../../_lib/dashboard-loader";
import {
  OrderDetailClient,
  type SerializedOrderDetail,
} from "../_components/order-detail-client";

export const metadata: Metadata = {
  title: "Order Details",
};

const uuidSchema = z.string().uuid();

async function OrderDetailPageContent({
  params,
}: {
  params: Promise<{ orderId: string }>;
}) {
  const loaded = await loadDashboardSessionOrRedirect([
    "owner",
    "manager",
    "packer",
  ]);
  if (loaded.kind === "select_org") {
    return null;
  }

  const { orderId } = await params;
  const parsedOrderId = uuidSchema.safeParse(orderId);
  if (!parsedOrderId.success) {
    notFound();
  }

  const { session, organizations } = loaded;
  const result = await withTenant(session.tenantId, async (tx) => {
    const detail = await getMerchantOrderDetail(
      tx,
      session.tenantId,
      parsedOrderId.data,
    );
    const profile = await getTenantProfileByTenantId(tx, session.tenantId);
    return { detail, profile };
  });

  if (!result.detail || !result.profile) {
    notFound();
  }

  const storage = createS3StorageAdapterFromEnv();
  const logoUrl = result.profile.logoKey
    ? storage.getPublicUrl(result.profile.logoKey)
    : null;

  const { detail, profile } = result;
  const serializedDetail: SerializedOrderDetail = {
    order: {
      id: detail.order.id,
      orderNumber: detail.order.orderNumber,
      customerName: detail.order.customerName,
      customerPhone: detail.order.customerPhone,
      deliveryZone: detail.order.deliveryZone as DeliveryZone,
      deliveryAddress: detail.order.deliveryAddress,
      customerNote: detail.order.customerNote,
      paymentMethod: detail.order.paymentMethod as PaymentMethod,
      paymentStatus: detail.order.paymentStatus as PaymentStatus,
      orderStatus: detail.order.orderStatus as OrderStatus,
      mfsProvider: detail.order.mfsProvider,
      mfsReceiverNumber: detail.order.mfsReceiverNumber,
      mfsSenderPhone: detail.order.mfsSenderPhone,
      mfsTrxId: detail.order.mfsTrxId,
      mfsVerifiedAt: detail.order.mfsVerifiedAt?.toISOString() ?? null,
      reservationExpiresAt:
        detail.order.reservationExpiresAt?.toISOString() ?? null,
      gatewayProvider: detail.order.gatewayProvider,
      gatewayTranId: detail.order.gatewayTranId,
      gatewayValId: detail.order.gatewayValId,
      latePaymentFlaggedAt:
        detail.order.latePaymentFlaggedAt?.toISOString() ?? null,
      refundedAt: detail.order.refundedAt?.toISOString() ?? null,
      restockedAt: detail.order.restockedAt?.toISOString() ?? null,
      couponCode: detail.order.couponCode,
      subtotalPaisa: detail.order.subtotalPaisa,
      bundleDiscountPaisa: detail.order.bundleDiscountPaisa,
      couponDiscountPaisa: detail.order.couponDiscountPaisa,
      deliveryFeePaisa: detail.order.deliveryFeePaisa,
      totalPaisa: detail.order.totalPaisa,
      createdAt: detail.order.createdAt.toISOString(),
    },
    items: detail.items.map((item) => ({
      id: item.id,
      productTitleEn: item.productTitleEn,
      variantTitle: item.variantTitle,
      sku: item.sku,
      qty: item.qty,
      unitPricePaisa: item.unitPricePaisa,
      bundleDiscountPaisa: item.bundleDiscountPaisa,
      lineTotalPaisa: item.lineTotalPaisa,
    })),
    shipments: detail.shipments.map((s) => ({
      id: s.id,
      provider: s.provider,
      status: s.status as ShipmentStatus,
      consignmentId: s.consignmentId,
      trackingCode: s.trackingCode,
      codAmountPaisa: s.codAmountPaisa,
      createdAt: s.createdAt.toISOString(),
      lastSyncedAt: s.lastSyncedAt?.toISOString() ?? null,
      lastWebhookAt: s.lastWebhookAt?.toISOString() ?? null,
    })),
    events: detail.events.map((ev) => ({
      id: ev.id,
      actorType: ev.actorType as OrderEventActor,
      actorUserId: ev.actorUserId,
      eventType: ev.eventType,
      metadataJson: ev.metadataJson,
      createdAt: ev.createdAt.toISOString(),
    })),
    isOverdueMfs: detail.isOverdueMfs,
  };

  return (
    <DashboardShell
      orgName={session.orgName}
      orgSlug={session.orgSlug}
      organizationId={session.organizationId}
      role={session.role}
      tenantStatus={session.tenantStatus}
      organizations={organizations}
    >
      <OrderDetailClient
        initialDetail={serializedDetail}
        storeProfile={{
          displayName: profile.displayName,
          logoUrl,
          supportPhone: profile.supportPhone,
          storeAddress: profile.storeAddress,
        }}
        role={session.role}
        tenantStatus={session.tenantStatus}
      />
    </DashboardShell>
  );
}

export default function OrderDetailPage({
  params,
}: {
  params: Promise<{ orderId: string }>;
}) {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#FAF7F2] p-8 text-sm text-[#16211D]/70">
          Loading order details...
        </div>
      }
    >
      <OrderDetailPageContent params={params} />
    </Suspense>
  );
}

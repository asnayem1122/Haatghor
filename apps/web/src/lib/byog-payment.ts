import "server-only";
import {
  abortByogCheckoutInit,
  applyByogCancellationOrFailure,
  applySslCommerzValidation,
  enqueueOutboxEvent,
  finalizeByogCheckoutInit,
  getOrderForByogReturnOrIpn,
  placeGuestByogOrder,
} from "@haatghor/db";
import { withTenant } from "@haatghor/db/tenant";
import { PaymentGatewayError, SslCommerzAdapter } from "@haatghor/payments";
import { AppError, type ByogCheckoutRequest } from "@haatghor/shared";

export interface InitiateByogCheckoutResult {
  created: boolean;
  orderNumber: string;
  redirectUrl: string;
  receiptToken: string;
}

export async function initiateByogCheckout(params: {
  tenantId: string;
  input: ByogCheckoutRequest;
  successUrl: string;
  failUrl: string;
  cancelUrl: string;
  ipnUrl: string;
}): Promise<InitiateByogCheckoutResult> {
  const placed = await placeGuestByogOrder(params.tenantId, params.input);

  if (!placed.created || !placed.credentials) {
    return {
      created: false,
      orderNumber: placed.order.orderNumber,
      redirectUrl:
        placed.order.gatewayUrl ??
        `/orders/${encodeURIComponent(placed.order.orderNumber)}`,
      receiptToken: placed.receiptToken,
    };
  }

  const productSummary =
    placed.items
      .map((item) => item.productTitleEn)
      .slice(0, 3)
      .join(", ") || `Order ${placed.order.orderNumber}`;

  const adapter = new SslCommerzAdapter();
  try {
    const session = await adapter.initSession(placed.credentials, {
      tranId: placed.order.orderNumber,
      amountPaisa: placed.order.totalPaisa,
      currency: "BDT",
      successUrl: params.successUrl,
      failUrl: params.failUrl,
      cancelUrl: params.cancelUrl,
      ipnUrl: params.ipnUrl,
      customerName: placed.order.customerName,
      customerPhone: placed.order.customerPhone,
      customerAddress: placed.order.deliveryAddress,
      productName: productSummary.slice(0, 200),
    });

    await finalizeByogCheckoutInit(params.tenantId, placed.order.id, {
      sessionKey: session.sessionKey,
      gatewayUrl: session.gatewayPageUrl,
    });

    return {
      created: true,
      orderNumber: placed.order.orderNumber,
      redirectUrl: session.gatewayPageUrl,
      receiptToken: placed.receiptToken,
    };
  } catch (error: unknown) {
    const reason =
      error instanceof Error ? error.message : "SSLCommerz initSession failed.";
    try {
      await abortByogCheckoutInit(params.tenantId, placed.order.id, reason);
    } catch (abortError: unknown) {
      console.error(
        JSON.stringify({
          level: "error",
          component: "byog_checkout_abort",
          tenantId: params.tenantId,
          orderId: placed.order.id,
          message:
            abortError instanceof Error
              ? abortError.message
              : String(abortError),
        }),
      );
    }

    if (error instanceof AppError) {
      throw error;
    }
    throw new AppError(
      "PAYMENT_UPSTREAM_ERROR",
      "Unable to initialize SSLCommerz payment session.",
      502,
    );
  }
}

export type ReturnOutcomeResult =
  | {
      kind: "redirect";
      orderNumber: string;
      paymentQuery: "success" | "failed" | "cancelled" | "reconciling" | "late";
    }
  | { kind: "not_found" };

export async function processSslCommerzReturn(params: {
  tenantId: string;
  outcome: "success" | "fail" | "cancel";
  payload: Record<string, string>;
}): Promise<ReturnOutcomeResult> {
  const tranId = params.payload.tran_id?.trim() ?? "";
  const valId = params.payload.val_id?.trim() ?? "";
  if (!tranId) {
    return { kind: "not_found" };
  }

  const context = await withTenant(params.tenantId, (tx) =>
    getOrderForByogReturnOrIpn(tx, params.tenantId, tranId),
  );

  if (!context.order || !context.gatewayConfig) {
    return { kind: "not_found" };
  }

  const adapter = new SslCommerzAdapter();
  const signatureValid = adapter.verifyIpnSignature({
    payload: params.payload,
    storePasswd: context.gatewayConfig.storePasswd,
  });

  if (params.outcome === "fail" || params.outcome === "cancel") {
    if (!signatureValid) {
      // Unsigned fail/cancel performs zero DB mutations; active hold expires via Reaper.
      return {
        kind: "redirect",
        orderNumber: context.order.orderNumber,
        paymentQuery: params.outcome === "fail" ? "failed" : "cancelled",
      };
    }

    await withTenant(params.tenantId, (tx) =>
      applyByogCancellationOrFailure(tx, params.tenantId, {
        gatewayTranId: tranId,
        outcome: params.outcome === "fail" ? "failed" : "cancelled",
      }),
    );

    return {
      kind: "redirect",
      orderNumber: context.order.orderNumber,
      paymentQuery: params.outcome === "fail" ? "failed" : "cancelled",
    };
  }

  // outcome === "success"
  if (!valId) {
    return {
      kind: "redirect",
      orderNumber: context.order.orderNumber,
      paymentQuery: "reconciling",
    };
  }

  try {
    const validated = await adapter.validateTransaction(
      {
        storeId: context.gatewayConfig.storeId,
        storePasswd: context.gatewayConfig.storePasswd,
        isSandbox: context.gatewayConfig.isSandbox,
      },
      valId,
    );

    if (
      !validated.valid ||
      (validated.tranId && validated.tranId !== tranId) ||
      validated.currency !== "BDT" ||
      validated.amountPaisa !== context.order.totalPaisa
    ) {
      return {
        kind: "redirect",
        orderNumber: context.order.orderNumber,
        paymentQuery: "failed",
      };
    }

    const applied = await withTenant(params.tenantId, (tx) =>
      applySslCommerzValidation(tx, params.tenantId, {
        orderId: context.order?.id,
        gatewayTranId: tranId,
        valId: validated.valId || valId,
        validatedAmountPaisa: validated.amountPaisa,
        currency: validated.currency,
        validationStatus: validated.status,
        actorType: "webhook",
        rawMetadata: {
          source: "storefront_return",
          bankTranId: validated.bankTranId,
          cardType: validated.cardType,
        },
      }),
    );

    return {
      kind: "redirect",
      orderNumber: context.order.orderNumber,
      paymentQuery:
        applied.outcome === "late_payment_flagged" ? "late" : "success",
    };
  } catch (error: unknown) {
    if (error instanceof PaymentGatewayError && error.retryable) {
      const orderId = context.order.id;
      await withTenant(params.tenantId, (tx) =>
        enqueueOutboxEvent(tx, params.tenantId, {
          eventType: "payment.sslcommerz.reconcile",
          dedupeKey: `sslcommerz:reconcile:${orderId}:${valId}`,
          payload: {
            orderId,
            gatewayTranId: tranId,
            valId,
          },
        }),
      );
      return {
        kind: "redirect",
        orderNumber: context.order.orderNumber,
        paymentQuery: "reconciling",
      };
    }
    throw error;
  }
}

export type IpnProcessResult =
  | { kind: "unauthorized" }
  | { kind: "not_found" }
  | { kind: "validation_mismatch"; reason: string }
  | { kind: "retryable_503" }
  | {
      kind: "settled";
      outcome: "paid" | "late_payment_flagged" | "already_settled";
      orderNumber: string;
    };

export async function processSslCommerzIpn(params: {
  tenantId: string;
  payload: Record<string, string>;
}): Promise<IpnProcessResult> {
  const tranId = params.payload.tran_id?.trim() ?? "";
  const valId = params.payload.val_id?.trim() ?? "";

  const context = await withTenant(params.tenantId, (tx) =>
    getOrderForByogReturnOrIpn(tx, params.tenantId, tranId),
  );

  if (!context.gatewayConfig) {
    return { kind: "unauthorized" };
  }

  const adapter = new SslCommerzAdapter();
  const signatureValid = adapter.verifyIpnSignature({
    payload: params.payload,
    storePasswd: context.gatewayConfig.storePasswd,
  });

  if (!signatureValid) {
    return { kind: "unauthorized" };
  }

  if (!context.order) {
    return { kind: "not_found" };
  }

  if (!valId) {
    return {
      kind: "validation_mismatch",
      reason: "Missing val_id in SSLCommerz IPN payload.",
    };
  }

  try {
    const validated = await adapter.validateTransaction(
      {
        storeId: context.gatewayConfig.storeId,
        storePasswd: context.gatewayConfig.storePasswd,
        isSandbox: context.gatewayConfig.isSandbox,
      },
      valId,
    );

    if (!validated.valid) {
      return {
        kind: "validation_mismatch",
        reason: `Gateway returned status ${validated.status}.`,
      };
    }

    if (
      (validated.tranId && validated.tranId !== tranId) ||
      validated.currency !== "BDT" ||
      validated.amountPaisa !== context.order.totalPaisa
    ) {
      return {
        kind: "validation_mismatch",
        reason: "Transaction amount, currency, or tran_id mismatch.",
      };
    }

    const settled = await withTenant(params.tenantId, (tx) =>
      applySslCommerzValidation(tx, params.tenantId, {
        orderId: context.order?.id,
        gatewayTranId: tranId,
        valId: validated.valId || valId,
        validatedAmountPaisa: validated.amountPaisa,
        currency: validated.currency,
        validationStatus: validated.status,
        actorType: "webhook",
        rawMetadata: {
          source: "ipn_webhook",
          bankTranId: validated.bankTranId,
          cardType: validated.cardType,
        },
      }),
    );

    return {
      kind: "settled",
      outcome: settled.outcome,
      orderNumber: settled.order.orderNumber,
    };
  } catch (error: unknown) {
    if (error instanceof PaymentGatewayError && error.retryable) {
      const orderId = context.order.id;
      await withTenant(params.tenantId, (tx) =>
        enqueueOutboxEvent(tx, params.tenantId, {
          eventType: "payment.sslcommerz.reconcile",
          dedupeKey: `sslcommerz:reconcile:${orderId}:${valId}`,
          payload: {
            orderId,
            gatewayTranId: tranId,
            valId,
          },
        }),
      );
      return { kind: "retryable_503" };
    }
    throw error;
  }
}

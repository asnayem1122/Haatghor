import "server-only";
import type { CourierProvider, ShipmentStatus } from "@haatghor/shared";

export interface CourierCredentials {
  apiKey: string;
  secretKey: string;
}

export interface CreateConsignmentInput {
  invoice: string;
  recipientName: string;
  recipientPhone: string;
  recipientAddress: string;
  codAmountBdt: number;
  note?: string;
}

export interface ConsignmentResult {
  consignmentId: string;
  trackingCode: string;
  status: ShipmentStatus;
  rawPayload: Record<string, unknown>;
}

export type TrackingLookupQuery =
  | { kind: "invoice"; invoice: string }
  | { kind: "consignment"; consignmentId: string };

export type TrackingStatusResult =
  | {
      found: true;
      consignmentId: string | null;
      trackingCode: string | null;
      status: ShipmentStatus;
      rawStatus: string;
      rawPayload: Record<string, unknown>;
    }
  | {
      found: false;
    };

export interface WebhookEventPayload {
  consignmentId: string | null;
  invoice: string | null;
  status: ShipmentStatus;
  rawStatus: string;
  trackingMessage: string | null;
  rawPayload: Record<string, unknown>;
}

export interface WebhookVerificationResult {
  valid: boolean;
  event?: WebhookEventPayload;
}

export interface CourierAdapter {
  readonly provider: CourierProvider;
  createConsignment(
    credentials: CourierCredentials,
    input: CreateConsignmentInput,
  ): Promise<ConsignmentResult>;
  getTrackingStatus(
    credentials: CourierCredentials,
    query: TrackingLookupQuery,
  ): Promise<TrackingStatusResult>;
  verifyWebhook(
    headers: Headers | Record<string, string | string[] | undefined>,
    rawBody: string,
    expectedSecretHash: string,
  ): WebhookVerificationResult;
}

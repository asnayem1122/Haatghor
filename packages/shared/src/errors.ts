export type StorefrontErrorCode =
  | "PRODUCT_UNAVAILABLE"
  | "INSUFFICIENT_STOCK"
  | "INVALID_OR_UNAVAILABLE"
  | "MIN_ORDER_NOT_MET"
  | "DELIVERY_ZONE_UNAVAILABLE"
  | "IDEMPOTENCY_CONFLICT"
  | "DUPLICATE_MFS_TRX_ID"
  | "PENDING_MFS_LIMIT"
  | "PAYMENT_METHOD_UNAVAILABLE"
  | "ZERO_TOTAL_MFS_FORBIDDEN"
  | "PENDING_BYOG_LIMIT"
  | "ZERO_TOTAL_BYOG_FORBIDDEN"
  | "PAYMENT_INIT_IN_PROGRESS";

export type OrderErrorCode =
  | "INVALID_ORDER_TRANSITION"
  | "ORDER_ALREADY_RESTOCKED"
  | "COURIER_CONFIG_MISSING"
  | "SHIPMENT_ALREADY_ACTIVE"
  | "COURIER_UPSTREAM_ERROR"
  | "PAYMENT_GATEWAY_CONFIG_MISSING"
  | "PAYMENT_UPSTREAM_ERROR"
  | "PAYMENT_SIGNATURE_INVALID";

export type DomainErrorCode =
  | "DOMAIN_ALREADY_VERIFIED"
  | "DOMAIN_LIMIT_EXCEEDED"
  | "INVALID_CUSTOM_DOMAIN"
  | "DNS_VERIFICATION_FAILED";

export type AppErrorCode =
  | "VALIDATION_ERROR"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "INTERNAL_ERROR"
  | StorefrontErrorCode
  | OrderErrorCode
  | DomainErrorCode;

export const DOMAIN_ERROR_HTTP_STATUS: Record<AppErrorCode, number> = {
  VALIDATION_ERROR: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  INTERNAL_ERROR: 500,
  PRODUCT_UNAVAILABLE: 409,
  INSUFFICIENT_STOCK: 409,
  INVALID_OR_UNAVAILABLE: 409,
  MIN_ORDER_NOT_MET: 422,
  DELIVERY_ZONE_UNAVAILABLE: 422,
  IDEMPOTENCY_CONFLICT: 409,
  DUPLICATE_MFS_TRX_ID: 409,
  PENDING_MFS_LIMIT: 429,
  PAYMENT_METHOD_UNAVAILABLE: 422,
  ZERO_TOTAL_MFS_FORBIDDEN: 422,
  PENDING_BYOG_LIMIT: 429,
  ZERO_TOTAL_BYOG_FORBIDDEN: 422,
  PAYMENT_INIT_IN_PROGRESS: 503,
  INVALID_ORDER_TRANSITION: 409,
  ORDER_ALREADY_RESTOCKED: 409,
  COURIER_CONFIG_MISSING: 422,
  SHIPMENT_ALREADY_ACTIVE: 409,
  COURIER_UPSTREAM_ERROR: 502,
  PAYMENT_GATEWAY_CONFIG_MISSING: 422,
  PAYMENT_UPSTREAM_ERROR: 502,
  PAYMENT_SIGNATURE_INVALID: 401,
  DOMAIN_ALREADY_VERIFIED: 409,
  DOMAIN_LIMIT_EXCEEDED: 429,
  INVALID_CUSTOM_DOMAIN: 422,
  DNS_VERIFICATION_FAILED: 422,
};

export class AppError extends Error {
  public readonly code: AppErrorCode;
  public readonly statusCode: number;

  public constructor(
    code: AppErrorCode,
    message: string,
    statusCode: number = DOMAIN_ERROR_HTTP_STATUS[code],
  ) {
    super(message);
    this.name = "AppError";
    this.code = code;
    this.statusCode = statusCode;
  }
}

export class StorefrontAppError extends AppError {
  public readonly minOrderPaisa?: number;

  public constructor(
    code: StorefrontErrorCode,
    message: string,
    statusCode: number = DOMAIN_ERROR_HTTP_STATUS[code],
    options?: { minOrderPaisa?: number },
  ) {
    super(code, message, statusCode);
    this.name = "StorefrontAppError";
    if (options?.minOrderPaisa !== undefined) {
      this.minOrderPaisa = options.minOrderPaisa;
    }
  }
}

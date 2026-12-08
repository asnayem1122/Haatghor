export type StorefrontErrorCode =
  | "PRODUCT_UNAVAILABLE"
  | "INSUFFICIENT_STOCK"
  | "INVALID_OR_UNAVAILABLE"
  | "MIN_ORDER_NOT_MET"
  | "DELIVERY_ZONE_UNAVAILABLE"
  | "IDEMPOTENCY_CONFLICT";

export type AppErrorCode =
  | "VALIDATION_ERROR"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "INTERNAL_ERROR"
  | StorefrontErrorCode;

export class AppError extends Error {
  public readonly code: AppErrorCode;
  public readonly statusCode: number;

  public constructor(code: AppErrorCode, message: string, statusCode: number) {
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
    statusCode: number,
    options?: { minOrderPaisa?: number },
  ) {
    super(code, message, statusCode);
    this.name = "StorefrontAppError";
    if (options?.minOrderPaisa !== undefined) {
      this.minOrderPaisa = options.minOrderPaisa;
    }
  }
}

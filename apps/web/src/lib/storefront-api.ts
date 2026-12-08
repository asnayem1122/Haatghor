import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { z, ZodError } from "zod";
import { AppError, StorefrontAppError } from "@haatghor/shared";

const tenantIdSchema = z.string().uuid();

export function noStoreJson(data: unknown, status = 200): NextResponse {
  return NextResponse.json(data, {
    status,
    headers: { "Cache-Control": "no-store" },
  });
}

export function requireStorefrontRequestContext(
  request: NextRequest,
):
  | { ok: true; tenantId: string }
  | { ok: false; response: NextResponse } {
  const surface = request.headers.get("x-haatghor-surface");
  const rawTenantId = request.headers.get("x-haatghor-tenant-id");
  const parsedTenantId = tenantIdSchema.safeParse(rawTenantId);

  if (surface !== "storefront" || !parsedTenantId.success) {
    return {
      ok: false,
      response: new NextResponse("Not Found", {
        status: 404,
        headers: { "Cache-Control": "no-store" },
      }),
    };
  }

  return { ok: true, tenantId: parsedTenantId.data };
}

class InvalidJsonError extends Error {
  public constructor() {
    super("Invalid JSON request body.");
    this.name = "InvalidJsonError";
  }
}

export async function parseStorefrontJsonBody(
  request: NextRequest,
): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    throw new InvalidJsonError();
  }
}

function extractPgErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  const record = error as { code?: unknown; cause?: unknown };
  if (typeof record.code === "string") {
    return record.code;
  }
  if (record.cause !== undefined) {
    return extractPgErrorCode(record.cause);
  }
  return undefined;
}

export function handleStorefrontError(error: unknown): NextResponse {
  if (error instanceof StorefrontAppError) {
    return noStoreJson(
      {
        error: error.message,
        code: error.code,
        ...(error.minOrderPaisa !== undefined
          ? { minOrderPaisa: error.minOrderPaisa }
          : {}),
      },
      error.statusCode,
    );
  }

  if (error instanceof AppError) {
    return noStoreJson(
      { error: error.message, code: error.code },
      error.statusCode,
    );
  }

  if (error instanceof InvalidJsonError) {
    return noStoreJson(
      { error: error.message, code: "VALIDATION_ERROR" },
      400,
    );
  }

  if (error instanceof ZodError) {
    return noStoreJson(
      {
        error: "Validation failed.",
        code: "VALIDATION_ERROR",
        issues: error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
      400,
    );
  }

  const pgCode = extractPgErrorCode(error);
  if (pgCode === "23505") {
    return noStoreJson(
      { error: "Resource already exists.", code: "CONFLICT" },
      409,
    );
  }
  if (pgCode === "23503" || pgCode === "23514" || pgCode === "22P02") {
    return noStoreJson(
      {
        error: "Invalid reference or constraint violation.",
        code: "VALIDATION_ERROR",
      },
      400,
    );
  }

  console.error(
    JSON.stringify({
      level: "error",
      component: "storefront_api",
      message: error instanceof Error ? error.message : String(error),
    }),
  );
  return noStoreJson(
    { error: "Internal server error.", code: "INTERNAL_ERROR" },
    500,
  );
}

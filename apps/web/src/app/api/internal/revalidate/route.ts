import { timingSafeEqual } from "node:crypto";
import { revalidateTag } from "next/cache";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

const revalidatePayloadSchema = z.object({
  tenantId: z.string().uuid(),
  scope: z.enum(["profile", "catalog", "delivery", "payment"]),
});

function isAuthorizedBearerToken(
  authorizationHeader: string | null,
  expectedSecret: string | undefined,
): boolean {
  if (!authorizationHeader || !expectedSecret) {
    return false;
  }

  const prefix = "Bearer ";
  if (!authorizationHeader.startsWith(prefix)) {
    return false;
  }

  const token = authorizationHeader.slice(prefix.length);
  if (!token) {
    return false;
  }

  const tokenBuf = Buffer.from(token, "utf8");
  const secretBuf = Buffer.from(expectedSecret, "utf8");
  if (tokenBuf.length !== secretBuf.length) {
    return false;
  }

  return timingSafeEqual(tokenBuf, secretBuf);
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  if (request.headers.get("x-haatghor-surface") !== "api") {
    return new NextResponse("Not Found", {
      status: 404,
      headers: { "Cache-Control": "no-store" },
    });
  }

  const secret = process.env.INTERNAL_REVALIDATE_SECRET;
  if (
    !isAuthorizedBearerToken(request.headers.get("authorization"), secret)
  ) {
    return NextResponse.json(
      { error: "Unauthorized" },
      { status: 401, headers: { "Cache-Control": "no-store" } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON payload" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const parsed = revalidatePayloadSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid revalidation payload" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const tag = `tenant:${parsed.data.tenantId}:${parsed.data.scope}`;
  revalidateTag(tag, { expire: 0 });

  return NextResponse.json(
    { revalidated: true, tag },
    { status: 200, headers: { "Cache-Control": "no-store" } },
  );
}

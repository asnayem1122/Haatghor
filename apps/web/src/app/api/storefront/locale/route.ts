import type { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { STORE_LOCALES } from "@haatghor/shared";
import {
  handleStorefrontError,
  noStoreJson,
  parseStorefrontJsonBody,
  requireStorefrontRequestContext,
} from "@/lib/storefront-api";

const setLocaleBodySchema = z.object({
  locale: z.enum(STORE_LOCALES),
});

export async function POST(request: NextRequest): Promise<NextResponse> {
  const ctx = requireStorefrontRequestContext(request);
  if (!ctx.ok) {
    return ctx.response;
  }

  try {
    const body = await parseStorefrontJsonBody(request);
    const parsed = setLocaleBodySchema.parse(body);

    const trustProxyHeaders = process.env.TRUST_PROXY_HEADERS === "true";
    const forwardedProto = request.headers.get("x-forwarded-proto") ?? "";
    const secure =
      (trustProxyHeaders && forwardedProto.includes("https")) ||
      request.url.startsWith("https://");

    const response = noStoreJson({ ok: true, locale: parsed.locale }, 200);
    response.cookies.set({
      name: "hg_locale",
      value: parsed.locale,
      httpOnly: false,
      sameSite: "lax",
      path: "/",
      maxAge: 31_536_000,
      secure,
    });
    return response;
  } catch (error: unknown) {
    return handleStorefrontError(error);
  }
}

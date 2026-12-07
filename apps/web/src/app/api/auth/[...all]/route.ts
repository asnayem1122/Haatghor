import { toNextJsHandler } from "better-auth/next-js";
import { NextResponse, type NextRequest } from "next/server";
import { getAuth } from "@/lib/auth";

export async function GET(request: NextRequest): Promise<Response> {
  const handler = toNextJsHandler(getAuth());
  return handler.GET(request);
}

export async function POST(request: NextRequest): Promise<Response> {
  const normalizedPath = request.nextUrl.pathname.replace(/\/+$/, "");
  if (normalizedPath === "/api/auth/organization/create") {
    return NextResponse.json(
      { error: "Direct organization creation is disabled. Use store provisioning." },
      { status: 403, headers: { "Cache-Control": "no-store" } },
    );
  }

  const handler = toNextJsHandler(getAuth());
  return handler.POST(request);
}

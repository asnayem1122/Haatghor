import { NextResponse } from "next/server";

export function GET() {
  return NextResponse.json({
    status: "ok",
    service: "haatghor-web",
    timestamp: new Date().toISOString(),
  });
}

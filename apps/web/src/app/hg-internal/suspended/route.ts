import { NextResponse } from "next/server";

const SUSPENDED_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>Store Unavailable | Haatghor</title>
  </head>
  <body style="font-family: system-ui, sans-serif; background: #FAF7F2; color: #16211D; display: flex; min-height: 100vh; align-items: center; justify-content: center; margin: 0;">
    <main style="max-width: 28rem; padding: 2rem; text-align: center;">
      <h1 style="margin: 0 0 0.75rem; font-size: 1.5rem; color: #0F5D45;">Storefront Suspended</h1>
      <p style="margin: 0; font-size: 0.95rem; line-height: 1.5;">This storefront is currently unavailable.</p>
    </main>
  </body>
</html>`;

export function GET(): NextResponse {
  return new NextResponse(SUSPENDED_HTML, {
    status: 403,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export function HEAD(): NextResponse {
  return new NextResponse(null, {
    status: 403,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

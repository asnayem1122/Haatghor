import http from "node:http";
import https from "node:https";
import { getLazyRevalidateConfig } from "./env";

const REVALIDATE_TIMEOUT_MS = 5_000;

export interface RevalidateTenantCatalogOptions {
  tenantId: string;
  scope?: "catalog" | "profile" | "delivery" | "payment";
  correlationId?: string | undefined;
  webInternalOrigin?: string | undefined;
  rootDomain?: string | undefined;
  secret?: string | undefined;
}

/**
 * Calls `POST ${WEB_INTERNAL_ORIGIN}/api/internal/revalidate` via `node:http` /
 * `node:https` `request()` instead of `globalThis.fetch()` so the synthetic
 * `Host: api.<ROOT_DOMAIN>` header is preserved on the wire for `proxy.ts`.
 */
export async function revalidateTenantCatalog(
  options: RevalidateTenantCatalogOptions,
): Promise<void> {
  const defaults =
    options.webInternalOrigin && options.rootDomain && options.secret
      ? {
          webInternalOrigin: options.webInternalOrigin.replace(/\/+$/, ""),
          rootDomain: options.rootDomain,
          secret: options.secret,
        }
      : getLazyRevalidateConfig();

  const targetUrl = new URL("/api/internal/revalidate", defaults.webInternalOrigin);
  const isHttps = targetUrl.protocol === "https:";
  const transport = isHttps ? https : http;
  const payload = JSON.stringify({
    tenantId: options.tenantId,
    scope: options.scope ?? "catalog",
  });

  await new Promise<void>((resolveReq, rejectReq) => {
    const req = transport.request(
      {
        hostname: targetUrl.hostname,
        port: targetUrl.port
          ? Number.parseInt(targetUrl.port, 10)
          : isHttps
            ? 443
            : 80,
        path: `${targetUrl.pathname}${targetUrl.search}`,
        method: "POST",
        signal: AbortSignal.timeout(REVALIDATE_TIMEOUT_MS),
        headers: {
          Host: `api.${defaults.rootDomain}`,
          Authorization: `Bearer ${defaults.secret}`,
          "Content-Type": "application/json",
          "Content-Length": String(Buffer.byteLength(payload)),
          ...(options.correlationId
            ? { "x-correlation-id": options.correlationId }
            : {}),
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (chunk: Buffer) => chunks.push(chunk));
        res.on("end", () => {
          const status = res.statusCode ?? 0;
          if (status === 200) {
            resolveReq();
            return;
          }
          const bodyPreview = Buffer.concat(chunks)
            .toString("utf8")
            .slice(0, 300);
          rejectReq(
            new Error(
              `Catalog revalidation failed with HTTP ${String(status)}: ${bodyPreview}`,
            ),
          );
        });
      },
    );

    req.on("error", rejectReq);
    req.write(payload);
    req.end();
  });
}

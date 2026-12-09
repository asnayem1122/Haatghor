import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { Redis } from "ioredis";
import { getDefaultDbPool } from "@haatghor/db";
import { logError } from "./logger";

export interface HealthServerDeps {
  queueRedis: Redis;
  isWorkerActive: () => boolean;
}

function sendJson(
  res: ServerResponse,
  statusCode: number,
  body: Record<string, unknown>,
): void {
  res.writeHead(statusCode, {
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  });
  res.end(JSON.stringify(body));
}

export function createWorkerHealthServer(deps: HealthServerDeps): Server {
  return createServer((req: IncomingMessage, res: ServerResponse) => {
    const pathname = (req.url ?? "/").split("?")[0] ?? "/";

    if (req.method === "GET" && pathname === "/healthz") {
      sendJson(res, 200, { ok: true, service: "haatghor-worker" });
      return;
    }

    if (req.method === "GET" && pathname === "/readyz") {
      void (async () => {
        if (!deps.isWorkerActive()) {
          sendJson(res, 503, {
            ok: false,
            reason: "worker_inactive",
          });
          return;
        }

        try {
          await getDefaultDbPool().query("SELECT 1");
        } catch (error: unknown) {
          logError("readyz_db_failed", {
            message: error instanceof Error ? error.message : String(error),
          });
          sendJson(res, 503, {
            ok: false,
            db: "error",
          });
          return;
        }

        try {
          const pong: string = await deps.queueRedis.ping();
          if (pong !== "PONG") {
            sendJson(res, 503, {
              ok: false,
              db: "ok",
              valkey: "unexpected_pong",
            });
            return;
          }
        } catch (error: unknown) {
          logError("readyz_valkey_failed", {
            message: error instanceof Error ? error.message : String(error),
          });
          sendJson(res, 503, {
            ok: false,
            db: "ok",
            valkey: "error",
          });
          return;
        }

        sendJson(res, 200, {
          ok: true,
          db: "ok",
          valkey: "ok",
          worker: "active",
        });
      })();
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  });
}

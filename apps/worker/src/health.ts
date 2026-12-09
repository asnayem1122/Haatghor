import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from "node:http";
import type { Queue } from "bullmq";
import type { Redis } from "ioredis";
import { getDefaultDbPool } from "@haatghor/db";
import type { ClaimedOutboxEvent } from "@haatghor/db/service";
import { logError } from "./logger";
import {
  createWorkerMetricsRegistry,
  type WorkerMetricsRegistry,
} from "./metrics";

export interface HealthServerDeps {
  queueRedis: Redis;
  cacheRedis?: Redis | undefined;
  outboxQueue?: Queue<ClaimedOutboxEvent> | undefined;
  mediaQueue?: Queue<ClaimedOutboxEvent> | undefined;
  isWorkerActive: () => boolean;
  metricsRegistry?: WorkerMetricsRegistry | undefined;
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
  const metricsRegistry = deps.metricsRegistry ?? createWorkerMetricsRegistry();

  return createServer((req: IncomingMessage, res: ServerResponse) => {
    const pathname = (req.url ?? "/").split("?")[0] ?? "/";

    if (req.method === "GET" && pathname === "/healthz") {
      sendJson(res, 200, { ok: true, service: "haatghor-worker" });
      return;
    }

    if (req.method === "GET" && pathname === "/metrics") {
      void (async () => {
        try {
          const text = await metricsRegistry.renderPrometheusMetrics({
            outboxQueue: deps.outboxQueue,
            mediaQueue: deps.mediaQueue,
          });
          res.writeHead(200, {
            "Content-Type": "text/plain; version=0.0.4; charset=utf-8",
            "Cache-Control": "no-store",
          });
          res.end(text);
        } catch (error: unknown) {
          logError("metrics_render_failed", {
            message: error instanceof Error ? error.message : String(error),
          });
          sendJson(res, 500, { error: "Failed to render metrics" });
        }
      })();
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
          const queuePong: string = await deps.queueRedis.ping();
          if (queuePong !== "PONG") {
            sendJson(res, 503, {
              ok: false,
              db: "ok",
              valkey: "unexpected_pong",
            });
            return;
          }
          if (deps.cacheRedis) {
            const cachePong: string = await deps.cacheRedis.ping();
            if (cachePong !== "PONG") {
              sendJson(res, 503, {
                ok: false,
                db: "ok",
                cacheValkey: "unexpected_pong",
              });
              return;
            }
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

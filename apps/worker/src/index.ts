import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Queue, Worker, type Job } from "bullmq";
import { Redis } from "ioredis";
import { getDefaultDbPool } from "@haatghor/db";
import type { ClaimedOutboxEvent } from "@haatghor/db/service";
import {
  executeClaimedOutboxEvent,
  OUTBOX_MAX_CONCURRENCY,
  OUTBOX_POLL_INTERVAL_MS,
  OUTBOX_QUEUE_NAME,
  pollOutboxAndDispatch,
} from "./handlers/outbox";
import {
  REAPER_INTERVAL_MS,
  REAPER_QUEUE_NAME,
  REAPER_SCHEDULER_ID,
  runReservationReaperTick,
} from "./handlers/reaper";
import { createWorkerHealthServer } from "./health";
import { logError, logInfo } from "./logger";

export const BULLMQ_PREFIX = "haatghor:bull";
export const HEALTH_QUEUE_NAME = "haatghor-health";

function loadEnvFallback(filePath: string): void {
  if (!existsSync(filePath)) {
    return;
  }
  const contents = readFileSync(filePath, "utf8");
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) {
      continue;
    }
    const separatorIdx = line.indexOf("=");
    if (separatorIdx <= 0) {
      continue;
    }
    const key = line.slice(0, separatorIdx).trim();
    const value = line.slice(separatorIdx + 1).trim();
    if (key && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

export function createQueueRedisConnection(valkeyUrl: string): Redis {
  if (!valkeyUrl) {
    throw new Error(
      "VALKEY_QUEUE_URL or VALKEY_URL is required to initialize worker queue connection.",
    );
  }
  return new Redis(valkeyUrl, {
    maxRetriesPerRequest: null,
  });
}

export function createCacheRedisConnection(valkeyUrl: string): Redis {
  if (!valkeyUrl) {
    throw new Error(
      "VALKEY_URL is required to initialize worker cache connection.",
    );
  }
  return new Redis(valkeyUrl, {
    maxRetriesPerRequest: 2,
    enableOfflineQueue: true,
  });
}

export async function startWorker(): Promise<void> {
  loadEnvFallback(resolve(process.cwd(), ".env.local"));
  loadEnvFallback(resolve(process.cwd(), "../../.env.local"));

  const valkeyCacheUrl = process.env.VALKEY_URL ?? "redis://localhost:6379";
  const valkeyQueueUrl =
    process.env.VALKEY_QUEUE_URL?.trim() || valkeyCacheUrl;
  const workerPort = Number.parseInt(process.env.WORKER_PORT ?? "3001", 10);

  const queueRedis = createQueueRedisConnection(valkeyQueueUrl);
  const cacheRedis = createCacheRedisConnection(valkeyCacheUrl);

  queueRedis.on("error", (err: Error) => {
    logError("queue_redis_error", { message: err.message });
  });
  cacheRedis.on("error", (err: Error) => {
    logError("cache_redis_error", { message: err.message });
  });

  const outboxQueue = new Queue<ClaimedOutboxEvent>(OUTBOX_QUEUE_NAME, {
    connection: queueRedis,
    prefix: BULLMQ_PREFIX,
    defaultJobOptions: {
      attempts: 1,
      removeOnComplete: true,
      removeOnFail: true,
    },
  });

  const reaperQueue = new Queue(REAPER_QUEUE_NAME, {
    connection: queueRedis,
    prefix: BULLMQ_PREFIX,
    defaultJobOptions: {
      attempts: 1,
      removeOnComplete: true,
      removeOnFail: true,
    },
  });

  let shuttingDown = false;
  let workerActive = false;

  const outboxWorker = new Worker<ClaimedOutboxEvent>(
    OUTBOX_QUEUE_NAME,
    async (job: Job<ClaimedOutboxEvent>) => {
      await executeClaimedOutboxEvent(job.data, { cacheRedis });
    },
    {
      connection: queueRedis,
      prefix: BULLMQ_PREFIX,
      concurrency: OUTBOX_MAX_CONCURRENCY,
    },
  );

  const reaperWorker = new Worker(
    REAPER_QUEUE_NAME,
    async () => {
      await runReservationReaperTick();
    },
    {
      connection: queueRedis,
      prefix: BULLMQ_PREFIX,
      concurrency: 1,
    },
  );

  outboxWorker.on("failed", (job, error) => {
    logError("outbox_worker_job_failed", {
      jobId: job?.id ?? null,
      message: error.message,
    });
  });

  reaperWorker.on("failed", (job, error) => {
    logError("reaper_worker_job_failed", {
      jobId: job?.id ?? null,
      message: error.message,
    });
  });

  await reaperQueue.upsertJobScheduler(
    REAPER_SCHEDULER_ID,
    { every: REAPER_INTERVAL_MS },
    {
      name: REAPER_SCHEDULER_ID,
      opts: {
        attempts: 1,
        removeOnComplete: true,
        removeOnFail: true,
      },
    },
  );

  workerActive = true;

  let pollInFlight = false;
  const runPollTick = async (): Promise<void> => {
    if (shuttingDown || pollInFlight) {
      return;
    }
    pollInFlight = true;
    try {
      await pollOutboxAndDispatch(outboxQueue);
    } catch (error: unknown) {
      logError("outbox_poll_error", {
        message: error instanceof Error ? error.message : String(error),
      });
    } finally {
      pollInFlight = false;
    }
  };

  const pollTimer = setInterval(() => {
    void runPollTick();
  }, OUTBOX_POLL_INTERVAL_MS);

  const healthServer = createWorkerHealthServer({
    queueRedis,
    isWorkerActive: () => workerActive && !shuttingDown,
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    healthServer.once("error", rejectListen);
    healthServer.listen(workerPort, "127.0.0.1", () => {
      healthServer.off("error", rejectListen);
      resolveListen();
    });
  });

  logInfo("worker_started", {
    port: workerPort,
    outboxQueue: OUTBOX_QUEUE_NAME,
    reaperQueue: REAPER_QUEUE_NAME,
    prefix: BULLMQ_PREFIX,
  });

  void runPollTick();

  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) {
      return;
    }
    shuttingDown = true;
    workerActive = false;
    logInfo("worker_shutting_down", { signal });

    clearInterval(pollTimer);

    await outboxWorker.close();
    await reaperWorker.close();
    await outboxQueue.close();
    await reaperQueue.close();

    await new Promise<void>((resolveClose) => {
      healthServer.close(() => {
        resolveClose();
      });
    });

    await queueRedis.quit();
    await cacheRedis.quit();
    await getDefaultDbPool().end();

    logInfo("worker_stopped", { signal });
    process.exit(0);
  };

  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });
  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });
}

void startWorker();

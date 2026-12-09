import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Queue, Worker, type Job } from "bullmq";
import { Redis } from "ioredis";
import { getDefaultDbPool } from "@haatghor/db";
import type { ClaimedOutboxEvent } from "@haatghor/db/service";
import { loadWorkerEnv } from "./env";
import {
  executeClaimedOutboxEvent,
  OUTBOX_MAX_CONCURRENCY,
  OUTBOX_MEDIA_MAX_CONCURRENCY,
  OUTBOX_MEDIA_QUEUE_NAME,
  OUTBOX_QUEUE_NAME,
  pollOutboxAndDispatch,
} from "./handlers/outbox";
import {
  REAPER_QUEUE_NAME,
  REAPER_SCHEDULER_ID,
  runReservationReaperTick,
} from "./handlers/reaper";
import {
  RETENTION_SCHEDULER_ID,
  runOutboxRetentionTick,
} from "./handlers/retention";
import { createWorkerHealthServer } from "./health";
import { logError, logInfo, logWarn } from "./logger";
import { createWorkerMetricsRegistry } from "./metrics";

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

async function warnIfQueueEvictionEnabled(queueRedis: Redis): Promise<void> {
  try {
    const configResult = await queueRedis.config("GET", "maxmemory-policy");
    if (Array.isArray(configResult) && configResult.length >= 2) {
      const policy = String(configResult[1] ?? "");
      if (policy && policy !== "noeviction") {
        logWarn("queue_valkey_eviction_policy_warning", {
          maxmemoryPolicy: policy,
          expected: "noeviction",
        });
      }
    }
  } catch (error: unknown) {
    logWarn("queue_valkey_eviction_policy_check_skipped", {
      message: error instanceof Error ? error.message : String(error),
    });
  }
}

export async function startWorker(): Promise<void> {
  loadEnvFallback(resolve(process.cwd(), ".env.local"));
  loadEnvFallback(resolve(process.cwd(), "../../.env.local"));

  const runtimeEnv = loadWorkerEnv();
  const metricsRegistry = createWorkerMetricsRegistry();

  const queueRedis = createQueueRedisConnection(runtimeEnv.valkeyQueueUrl);
  const cacheRedis = createCacheRedisConnection(runtimeEnv.valkeyCacheUrl);

  queueRedis.on("error", (err: Error) => {
    logError("queue_redis_error", { message: err.message });
  });
  cacheRedis.on("error", (err: Error) => {
    logError("cache_redis_error", { message: err.message });
  });

  await warnIfQueueEvictionEnabled(queueRedis);

  const outboxQueue = new Queue<ClaimedOutboxEvent>(OUTBOX_QUEUE_NAME, {
    connection: queueRedis,
    prefix: BULLMQ_PREFIX,
    defaultJobOptions: {
      attempts: 1,
      removeOnComplete: true,
      removeOnFail: true,
    },
  });

  const mediaQueue = new Queue<ClaimedOutboxEvent>(OUTBOX_MEDIA_QUEUE_NAME, {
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
      await executeClaimedOutboxEvent(job.data, {
        cacheRedis,
        env: runtimeEnv,
        metrics: metricsRegistry,
      });
    },
    {
      connection: queueRedis,
      prefix: BULLMQ_PREFIX,
      concurrency: OUTBOX_MAX_CONCURRENCY,
    },
  );

  const mediaWorker = new Worker<ClaimedOutboxEvent>(
    OUTBOX_MEDIA_QUEUE_NAME,
    async (job: Job<ClaimedOutboxEvent>) => {
      await executeClaimedOutboxEvent(job.data, {
        cacheRedis,
        env: runtimeEnv,
        metrics: metricsRegistry,
      });
    },
    {
      connection: queueRedis,
      prefix: BULLMQ_PREFIX,
      concurrency: OUTBOX_MEDIA_MAX_CONCURRENCY,
    },
  );

  const reaperWorker = new Worker(
    REAPER_QUEUE_NAME,
    async (job: Job) => {
      if (job.name === RETENTION_SCHEDULER_ID) {
        await runOutboxRetentionTick({
          completedDays: runtimeEnv.completedRetentionDays,
          deadLetterDays: runtimeEnv.deadLetterRetentionDays,
          metrics: metricsRegistry,
        });
        return;
      }
      await runReservationReaperTick(undefined, metricsRegistry);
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

  mediaWorker.on("failed", (job, error) => {
    logError("media_worker_job_failed", {
      jobId: job?.id ?? null,
      message: error.message,
    });
  });

  reaperWorker.on("failed", (job, error) => {
    logError("reaper_worker_job_failed", {
      jobId: job?.id ?? null,
      jobName: job?.name ?? null,
      message: error.message,
    });
  });

  await reaperQueue.upsertJobScheduler(
    REAPER_SCHEDULER_ID,
    { every: runtimeEnv.reaperIntervalMs },
    {
      name: REAPER_SCHEDULER_ID,
      opts: {
        attempts: 1,
        removeOnComplete: true,
        removeOnFail: true,
      },
    },
  );

  await reaperQueue.upsertJobScheduler(
    RETENTION_SCHEDULER_ID,
    { every: runtimeEnv.retentionIntervalMs },
    {
      name: RETENTION_SCHEDULER_ID,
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
      await pollOutboxAndDispatch(outboxQueue, mediaQueue, {
        outboxLeaseSeconds: runtimeEnv.outboxLeaseSeconds,
        mediaLeaseSeconds: runtimeEnv.outboxMediaLeaseSeconds,
      });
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
  }, runtimeEnv.outboxPollIntervalMs);

  const healthServer = createWorkerHealthServer({
    queueRedis,
    cacheRedis,
    outboxQueue,
    mediaQueue,
    isWorkerActive: () => workerActive && !shuttingDown,
    metricsRegistry,
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    healthServer.once("error", rejectListen);
    healthServer.listen(runtimeEnv.workerPort, runtimeEnv.workerHost, () => {
      healthServer.off("error", rejectListen);
      resolveListen();
    });
  });

  logInfo("worker_started", {
    host: runtimeEnv.workerHost,
    port: runtimeEnv.workerPort,
    outboxQueue: OUTBOX_QUEUE_NAME,
    mediaQueue: OUTBOX_MEDIA_QUEUE_NAME,
    reaperQueue: REAPER_QUEUE_NAME,
    prefix: BULLMQ_PREFIX,
    smsEnabled: runtimeEnv.smsEnabled,
    emailEnabled: runtimeEnv.emailEnabled,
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
    await mediaWorker.close();
    await reaperWorker.close();
    await outboxQueue.close();
    await mediaQueue.close();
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

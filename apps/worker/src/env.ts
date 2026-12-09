import { z } from "zod";
import { getBetterAuthBaseUrl } from "@haatghor/shared";
import { createS3StorageAdapterFromEnv, type S3StorageAdapter } from "@haatghor/storage";

const DEFAULT_OUTBOX_LEASE_SECONDS = 60;
const DEFAULT_MEDIA_LEASE_SECONDS = 120;
const DEFAULT_COMPLETED_RETENTION_DAYS = 7;
const DEFAULT_DEAD_LETTER_RETENTION_DAYS = 30;
const DEFAULT_POLL_INTERVAL_MS = 5000;
const DEFAULT_REAPER_INTERVAL_MS = 60_000;
const DEFAULT_RETENTION_INTERVAL_MS = 86_400_000;

const smsConfigSchema = z.object({
  SMS_API_BASE_URL: z.string().url("SMS_API_BASE_URL must be a valid URL when SMS_ENABLED=true."),
  SMS_API_KEY: z.string().trim().min(1, "SMS_API_KEY is required when SMS_ENABLED=true."),
  SMS_SENDER_ID: z.string().trim().min(1, "SMS_SENDER_ID is required when SMS_ENABLED=true."),
});

const emailConfigSchema = z.object({
  EMAIL_API_BASE_URL: z.string().url("EMAIL_API_BASE_URL must be a valid URL when EMAIL_ENABLED=true."),
  EMAIL_API_KEY: z.string().trim().min(1, "EMAIL_API_KEY is required when EMAIL_ENABLED=true."),
  EMAIL_FROM: z.string().trim().min(3, "EMAIL_FROM is required when EMAIL_ENABLED=true."),
});

export interface WorkerRuntimeEnv {
  valkeyCacheUrl: string;
  valkeyQueueUrl: string;
  workerHost: string;
  workerPort: number;
  rootDomain: string;
  betterAuthBaseUrl: string;
  webInternalOrigin: string;
  smsEnabled: boolean;
  emailEnabled: boolean;
  smsConfig: {
    apiBaseUrl: string;
    apiKey: string;
    senderId: string;
  } | null;
  emailConfig: {
    apiBaseUrl: string;
    apiKey: string;
    fromEmail: string;
  } | null;
  outboxLeaseSeconds: number;
  outboxMediaLeaseSeconds: number;
  outboxPollIntervalMs: number;
  reaperIntervalMs: number;
  retentionIntervalMs: number;
  completedRetentionDays: number;
  deadLetterRetentionDays: number;
}

function parsePositiveInt(raw: string | undefined, fallback: number): number {
  if (!raw) {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

/**
 * Loads and validates worker runtime configuration. Notification provider
 * credentials are only required when `SMS_ENABLED=true` or `EMAIL_ENABLED=true`,
 * and S3/revalidate secrets are read lazily on demand.
 */
export function loadWorkerEnv(
  env: Record<string, string | undefined> = process.env,
): WorkerRuntimeEnv {
  const valkeyCacheUrl = env.VALKEY_URL?.trim() || "redis://localhost:6379";
  const valkeyQueueUrl = env.VALKEY_QUEUE_URL?.trim() || valkeyCacheUrl;
  const workerHost = env.WORKER_HOST?.trim() || "127.0.0.1";
  const workerPort = parsePositiveInt(env.WORKER_PORT, 3001);
  const rootDomain = env.ROOT_DOMAIN?.trim() || "localhost:3000";
  const betterAuthBaseUrl = getBetterAuthBaseUrl(env);
  const webInternalOrigin = (
    env.WEB_INTERNAL_ORIGIN?.trim() || "http://127.0.0.1:3000"
  ).replace(/\/+$/, "");

  const smsEnabled = env.SMS_ENABLED === "true";
  const emailEnabled = env.EMAIL_ENABLED === "true";

  const smsConfig = smsEnabled
    ? (() => {
        const parsed = smsConfigSchema.parse({
          SMS_API_BASE_URL: env.SMS_API_BASE_URL?.trim(),
          SMS_API_KEY: env.SMS_API_KEY,
          SMS_SENDER_ID: env.SMS_SENDER_ID,
        });
        return {
          apiBaseUrl: parsed.SMS_API_BASE_URL.replace(/\/+$/, ""),
          apiKey: parsed.SMS_API_KEY,
          senderId: parsed.SMS_SENDER_ID,
        };
      })()
    : null;

  const emailConfig = emailEnabled
    ? (() => {
        const parsed = emailConfigSchema.parse({
          EMAIL_API_BASE_URL: env.EMAIL_API_BASE_URL?.trim(),
          EMAIL_API_KEY: env.EMAIL_API_KEY,
          EMAIL_FROM: env.EMAIL_FROM,
        });
        return {
          apiBaseUrl: parsed.EMAIL_API_BASE_URL.replace(/\/+$/, ""),
          apiKey: parsed.EMAIL_API_KEY,
          fromEmail: parsed.EMAIL_FROM,
        };
      })()
    : null;

  return {
    valkeyCacheUrl,
    valkeyQueueUrl,
    workerHost,
    workerPort,
    rootDomain,
    betterAuthBaseUrl,
    webInternalOrigin,
    smsEnabled,
    emailEnabled,
    smsConfig,
    emailConfig,
    outboxLeaseSeconds: parsePositiveInt(
      env.OUTBOX_LEASE_SECONDS,
      DEFAULT_OUTBOX_LEASE_SECONDS,
    ),
    outboxMediaLeaseSeconds: parsePositiveInt(
      env.OUTBOX_MEDIA_LEASE_SECONDS,
      DEFAULT_MEDIA_LEASE_SECONDS,
    ),
    outboxPollIntervalMs: Math.max(
      250,
      parsePositiveInt(
        env.WORKER_OUTBOX_POLL_INTERVAL_MS,
        DEFAULT_POLL_INTERVAL_MS,
      ),
    ),
    reaperIntervalMs: Math.max(
      1000,
      parsePositiveInt(env.WORKER_REAPER_INTERVAL_MS, DEFAULT_REAPER_INTERVAL_MS),
    ),
    retentionIntervalMs: Math.max(
      1000,
      parsePositiveInt(
        env.WORKER_RETENTION_INTERVAL_MS,
        DEFAULT_RETENTION_INTERVAL_MS,
      ),
    ),
    completedRetentionDays: Math.max(
      DEFAULT_COMPLETED_RETENTION_DAYS,
      parsePositiveInt(
        env.OUTBOX_COMPLETED_RETENTION_DAYS,
        DEFAULT_COMPLETED_RETENTION_DAYS,
      ),
    ),
    deadLetterRetentionDays: Math.max(
      DEFAULT_DEAD_LETTER_RETENTION_DAYS,
      parsePositiveInt(
        env.OUTBOX_DEAD_LETTER_RETENTION_DAYS,
        DEFAULT_DEAD_LETTER_RETENTION_DAYS,
      ),
    ),
  };
}

export function getLazyRevalidateConfig(
  env: Record<string, string | undefined> = process.env,
): { webInternalOrigin: string; rootDomain: string; secret: string } {
  const secret = env.INTERNAL_REVALIDATE_SECRET?.trim() ?? "";
  if (secret.length < 16) {
    throw new Error(
      "INTERNAL_REVALIDATE_SECRET is required to revalidate web catalog cache.",
    );
  }
  return {
    webInternalOrigin: (
      env.WEB_INTERNAL_ORIGIN?.trim() || "http://127.0.0.1:3000"
    ).replace(/\/+$/, ""),
    rootDomain: env.ROOT_DOMAIN?.trim() || "localhost:3000",
    secret,
  };
}

export function getLazyStorageAdapter(
  env: Record<string, string | undefined> = process.env,
): S3StorageAdapter {
  return createS3StorageAdapterFromEnv(env);
}

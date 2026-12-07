import { Queue } from "bullmq";
import { Redis } from "ioredis";

export const HEALTH_QUEUE_NAME = "haatghor-health";

export function createRedisConnection(valkeyUrl: string): Redis {
  if (!valkeyUrl) {
    throw new Error("VALKEY_URL is required to initialize worker Redis connection.");
  }
  return new Redis(valkeyUrl, {
    maxRetriesPerRequest: null,
  });
}

export function createHealthQueue(connection: Redis): Queue {
  return new Queue(HEALTH_QUEUE_NAME, { connection });
}

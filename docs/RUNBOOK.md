# Haatghor Production Operations Runbook

## 1. Pre-Deployment Checklist & Required Environment Variables

Verify every production secret and origin variable before starting `docker-compose.prod.yml`:

* **Database Roles (`DEC-ARCH-02`):**
  * `DATABASE_URL`: must connect as `haatghor_app` (`NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS`). Never pass `DATABASE_MIGRATOR_URL` or `DATABASE_ADMIN_URL` to `web` or `worker` runtime containers.
  * `DATABASE_MIGRATOR_URL`: used strictly by the one-shot `migrate` service (`haatghor_migrator`).
* **Origin, Auth & Internal Secrets:**
  * `ROOT_DOMAIN`: canonical production apex domain (e.g. `haatghor.com.bd`).
  * `BETTER_AUTH_URL`: must use `https://` in production (e.g. `https://app.haatghor.com.bd`) so Secure cookies are enforced.
  * `BETTER_AUTH_SECRET`, `RECEIPT_TOKEN_SECRET`, `INTERNAL_REVALIDATE_SECRET`, `INTERNAL_TLS_ASK_SECRET`: non-empty, `>= 32` characters.
  * `COURIER_ENCRYPTION_KEY`, `PAYMENT_ENCRYPTION_KEY`: 64-char hex (32-byte AES-256-GCM keys).
  * `TRUST_PROXY_HEADERS=true` on `web` behind Caddy.
* **Notification Feature Flags & Provider Credentials:**
  * `SMS_ENABLED`: `"false"` by default; when `"true"`, set:
    * `SMS_API_BASE_URL` (e.g. `https://smsplus.sslwireless.com`)
    * `SMS_API_KEY` (mapped to SSLWireless JSON `api_token`)
    * `SMS_SENDER_ID` (mapped to SSLWireless JSON `sid`)
  * `EMAIL_ENABLED`: `"false"` by default; when `"true"`, set:
    * `EMAIL_API_BASE_URL` (e.g. `https://api.resend.com`)
    * `EMAIL_API_KEY` (Resend `Authorization: Bearer` token)
    * `EMAIL_FROM` (verified Resend sender address)
* **Worker & Outbox Retention:**
  * `WORKER_HOST=0.0.0.0`, `WORKER_PORT=3001` (kept internal to Compose network; never expose `3001` publicly).
  * `WEB_INTERNAL_ORIGIN=http://web:3000`.
  * `OUTBOX_COMPLETED_RETENTION_DAYS=7`, `OUTBOX_DEAD_LETTER_RETENTION_DAYS=30`.

## 2. Rollout Order & Migrations (`haatghor_migrator`)

Always roll out in strict backward-compatible order:

1. Run migrations (`0010` + `0011` and any newer files) as `haatghor_migrator`:
   ```bash
   docker compose -f docker-compose.prod.yml run --rm migrate
   # or directly:
   pnpm --filter @haatghor/db db:migrate
   ```
2. Deploy `worker` so all new `outbox_events` event types (`media.product.optimize`, `notification.*`) are supported before producers enqueue them.
3. Deploy `web` and `caddy`.

## 3. Valkey Cache vs. Queue Recovery & Eviction Checks

Haatghor isolates Valkey into two dedicated instances:
* `valkey-cache` (`VALKEY_URL`): `--maxmemory 256mb --maxmemory-policy allkeys-lru` (host routing cache only; safe to flush if needed via `valkey-cli FLUSHDB`).
* `valkey-queue` (`VALKEY_QUEUE_URL`): `--appendonly yes --maxmemory-policy noeviction` (BullMQ job queues and schedulers).

Verify queue Valkey policy before and after deploy:
```bash
docker compose -f docker-compose.prod.yml exec valkey-queue valkey-cli CONFIG GET maxmemory-policy
# Must return: maxmemory-policy / noeviction
```

## 4. Worker Health & Prometheus `/metrics` Inspection

`worker` exposes `/healthz`, `/readyz`, and `/metrics` on its internal `3001` port only:

```bash
docker compose -f docker-compose.prod.yml exec worker \
  node -e "fetch('http://127.0.0.1:3001/readyz').then(r => r.text()).then(console.log)"

docker compose -f docker-compose.prod.yml exec worker \
  node -e "fetch('http://127.0.0.1:3001/metrics').then(r => r.text()).then(console.log)"
```

Key metrics:
* `haatghor_bullmq_jobs{queue="outbox|media",state="wait|active"}`
* `haatghor_outbox_processed_total{event_type,outcome}`
* `haatghor_media_transcode_duration_seconds` & `haatghor_media_transcode_total{outcome}`
* `haatghor_reaper_expired_total`
* `haatghor_outbox_pruned_total{status="completed|dead_letter"}`

## 5. `outbox_events` Dead-Letter Inspection & Safe Replay

Connect as `haatghor_migrator` (or read-only operator role) to inspect `dead_letter` events:

```sql
SELECT id, tenant_id, event_type, attempts, max_attempts, last_error, updated_at
FROM public.outbox_events
WHERE status = 'dead_letter'
ORDER BY updated_at DESC
LIMIT 50;
```

Requeue a single verified `dead_letter` event safely:

```sql
UPDATE public.outbox_events
SET
  status = 'pending',
  attempts = 0,
  next_attempt_at = now(),
  lease_token = NULL,
  lease_expires_at = NULL,
  last_error = NULL,
  updated_at = now()
WHERE id = '<OUTBOX_EVENT_UUID>'
  AND status = 'dead_letter';
```

## 6. Caddy On-Demand TLS Debugging

* Platform hosts (`<ROOT_DOMAIN>`, `www`, `app`, `api`) use static Caddy site blocks and do **not** call `/api/internal/tls/ask`.
* Custom domains (`:443` `tls { on_demand }`) probe `http://127.0.0.1:2020/ask?domain=<host>`, which injects `Host: api.<ROOT_DOMAIN>`, `X-Forwarded-Host: api.<ROOT_DOMAIN>`, and `Authorization: Bearer <INTERNAL_TLS_ASK_SECRET>`.
* Verify Caddy config syntax & internal `/ask` behavior:
  ```bash
  docker compose -f docker-compose.prod.yml exec caddy \
    caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
  ```

## 7. PostgreSQL (`pg_dump`) & S3 Object Backup / Restore

### PostgreSQL Backup & Restore
```bash
# Logical backup (custom format, compressed)
docker compose -f docker-compose.prod.yml exec -T postgres \
  pg_dump -U postgres -Fc -d haatghor > haatghor_$(date +%F).dump

# Restore into a fresh target DB
docker compose -f docker-compose.prod.yml exec -T postgres \
  pg_restore -U postgres -d haatghor --clean --if-exists < haatghor_YYYY-MM-DD.dump
```

### S3 / MinIO Media Backup & Restore
* Mirror the `S3_BUCKET` (`haatghor-media`) regularly using `mc mirror` or `aws s3 sync` to an off-site bucket with object versioning enabled:
  ```bash
  aws s3 sync s3://haatghor-media s3://haatghor-media-backup --endpoint-url "$S3_ENDPOINT"
  ```
* Restore missing keys prior to serving cached storefront pages:
  ```bash
  aws s3 sync s3://haatghor-media-backup s3://haatghor-media --endpoint-url "$S3_ENDPOINT"
  ```

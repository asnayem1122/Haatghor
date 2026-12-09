# syntax=docker/dockerfile:1

FROM node:26-bookworm-slim AS deps
WORKDIR /app
RUN npm install -g pnpm@12
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/web/package.json ./apps/web/package.json
COPY apps/worker/package.json ./apps/worker/package.json
COPY packages/courier/package.json ./packages/courier/package.json
COPY packages/db/package.json ./packages/db/package.json
COPY packages/notifications/package.json ./packages/notifications/package.json
COPY packages/payments/package.json ./packages/payments/package.json
COPY packages/shared/package.json ./packages/shared/package.json
COPY packages/storage/package.json ./packages/storage/package.json
COPY packages/ui/package.json ./packages/ui/package.json
RUN pnpm install --frozen-lockfile

FROM deps AS builder
WORKDIR /app
COPY . .

# Non-secret build-time placeholders for Next.js static analysis & standalone tracing.
ARG NEXT_OUTPUT_STANDALONE=true
ENV NEXT_OUTPUT_STANDALONE=${NEXT_OUTPUT_STANDALONE}
ENV NODE_ENV=production
ENV DATABASE_URL=postgresql://haatghor_app:build_placeholder@127.0.0.1:5432/haatghor
ENV VALKEY_URL=redis://127.0.0.1:6379
ENV BETTER_AUTH_SECRET=build-placeholder-better-auth-secret-32-chars
ENV BETTER_AUTH_URL=https://app.haatghor.example
ENV ROOT_DOMAIN=haatghor.example
ENV RECEIPT_TOKEN_SECRET=build-placeholder-receipt-token-secret-32
ENV INTERNAL_REVALIDATE_SECRET=build-placeholder-revalidate-secret-32
ENV INTERNAL_TLS_ASK_SECRET=build-placeholder-tls-ask-secret-32
ENV COURIER_ENCRYPTION_KEY=0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef
ENV PAYMENT_ENCRYPTION_KEY=fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210
ENV S3_ENDPOINT=https://s3.haatghor.example
ENV S3_REGION=us-east-1
ENV S3_BUCKET=haatghor-media
ENV S3_ACCESS_KEY=build_placeholder_access
ENV S3_SECRET_KEY=build_placeholder_secret
ENV S3_FORCE_PATH_STYLE=true
ENV S3_PUBLIC_BASE_URL=https://cdn.haatghor.example/haatghor-media

RUN pnpm --filter @haatghor/web build

FROM node:26-bookworm-slim AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

COPY --from=builder --chown=node:node /app/apps/web/.next/standalone ./
COPY --from=builder --chown=node:node /app/apps/web/.next/static ./apps/web/.next/static
COPY --from=builder --chown=node:node /app/apps/web/public ./apps/web/public

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "apps/web/server.js"]

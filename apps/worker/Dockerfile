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
RUN pnpm --filter @haatghor/worker build
RUN pnpm --legacy deploy --filter @haatghor/worker --prod /prod/worker
RUN mkdir -p /prod/worker/dist && cp /app/apps/worker/dist/index.js /prod/worker/dist/index.js

FROM node:26-bookworm-slim AS runner
WORKDIR /prod/worker

ENV NODE_ENV=production
ENV WORKER_HOST=0.0.0.0
ENV WORKER_PORT=3001

COPY --from=builder --chown=node:node /prod/worker /prod/worker

USER node

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3001/readyz').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "dist/index.js"]

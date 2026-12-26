# The digest makes every build start from exactly the same image. Update the version and the digest together.
ARG NODE_IMAGE=node:22.24.0-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400

FROM ${NODE_IMAGE} AS base
WORKDIR /app
ENV NEXT_TELEMETRY_DISABLED=1

# npm ci installs exactly what package-lock.json lists, and checks every download against it.
FROM base AS builder
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM base AS production-deps
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

FROM base AS runner
ENV NODE_ENV=production
RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 nextjs
COPY --from=production-deps /app/node_modules ./node_modules
COPY --from=builder /app/.next ./.next
# tsconfig.json is needed at run time: the worker and migrations run from src through tsx, which reads the "@/" paths.
COPY package.json tsconfig.json next.config.mjs ./
COPY migrations ./migrations
COPY scripts ./scripts
COPY src ./src
# Owned by the app user, so a new media volume is writable.
RUN mkdir -p /app/.data/media && chown -R nextjs:nodejs /app/.data
USER nextjs
EXPOSE 3000
# Node directly rather than through npm, so it receives the stop signal and can finish what it is sending.
CMD ["node", "node_modules/next/dist/bin/next", "start", "-H", "0.0.0.0", "-p", "3000"]

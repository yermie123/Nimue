FROM node:24-alpine AS base
RUN corepack enable
WORKDIR /app

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json packages/shared/package.json
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json
RUN pnpm install --frozen-lockfile

COPY packages/shared packages/shared
COPY apps/server apps/server
RUN pnpm --filter @nimue/shared build && pnpm --filter @nimue/server build

FROM node:24-alpine AS runner
RUN corepack enable
WORKDIR /app
ENV NODE_ENV=production

COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/shared/package.json packages/shared/package.json
COPY apps/server/package.json apps/server/package.json
COPY apps/web/package.json apps/web/package.json
RUN pnpm install --prod --frozen-lockfile --filter @nimue/server...

COPY --from=base /app/packages/shared/dist packages/shared/dist
COPY --from=base /app/apps/server/dist apps/server/dist
COPY --from=base /app/apps/server/drizzle apps/server/drizzle

WORKDIR /app/apps/server
EXPOSE 3000
CMD ["node", "dist/index.js"]

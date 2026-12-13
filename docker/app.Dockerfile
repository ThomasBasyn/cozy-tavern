# ---- build ----
FROM node:22-alpine AS build
WORKDIR /app
# CI=true: pnpm must not ask for confirmation (there is no TTY in docker build)
ENV CI=true
RUN corepack enable
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY apps/server/package.json apps/server/
RUN pnpm install --frozen-lockfile
COPY apps/server apps/server
RUN pnpm --filter @cozytavern/server build \
 && pnpm install --frozen-lockfile --prod

# ---- runtime ----
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/apps/server/node_modules ./apps/server/node_modules
COPY --from=build /app/apps/server/package.json ./apps/server/
COPY --from=build /app/apps/server/dist ./apps/server/dist
COPY --from=build /app/apps/server/drizzle ./apps/server/drizzle
COPY --from=build /app/apps/server/public ./apps/server/public
WORKDIR /app/apps/server
USER node
EXPOSE 3320
CMD ["node", "dist/index.js"]

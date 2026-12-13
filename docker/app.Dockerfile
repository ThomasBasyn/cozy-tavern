# ---- build ----
FROM node:22-alpine AS build
WORKDIR /app
# CI=true: pnpm must not ask for confirmation (there is no TTY in docker build)
ENV CI=true
RUN corepack enable
# Install dependencies first (cached as long as package.json/lockfile don't change)
COPY package.json pnpm-workspace.yaml pnpm-lock.yaml tsconfig.base.json ./
COPY apps/server/package.json apps/server/
COPY packages/rules/package.json packages/rules/
COPY packages/srd/package.json packages/srd/
RUN pnpm install --frozen-lockfile
# Source + build (packages first, pnpm -r follows the dependency order)
COPY packages packages
COPY apps/server apps/server
RUN pnpm -r build \
 && pnpm install --frozen-lockfile --prod

# ---- runtime ----
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app /app
WORKDIR /app/apps/server
USER node
EXPOSE 3320
CMD ["node", "dist/index.js"]

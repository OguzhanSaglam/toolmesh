FROM node:22-bookworm-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY apps/demo-provider/package.json apps/demo-provider/
COPY packages/core/package.json packages/core/
COPY packages/adapters/package.json packages/adapters/
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /src/dist ./dist
COPY --from=build /src/apps/web/dist ./apps/web/dist
COPY --from=build /src/infra/migrations ./infra/migrations
USER node
CMD ["node", "dist/api.mjs"]

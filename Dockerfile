FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-bookworm-slim AS worker
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
ENV NODE_ENV=production
CMD ["npx", "tsx", "src/server/worker.ts"]

FROM node:22-bookworm-slim AS web
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/migrations ./migrations
ENV NODE_ENV=production
ENV PORT=3000
EXPOSE 3000
# Apply migrations with DATABASE_MIGRATE_URL before starting.
# DATABASE_URL must be the petlens_app role on Postgres outside this container.
# In-progress upload bytes live in that database, not in this image's disk.
CMD ["node", "server.js"]

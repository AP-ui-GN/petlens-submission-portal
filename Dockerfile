FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-bookworm-slim AS worker
RUN apt-get update \
    && apt-get install -y --no-install-recommends ffmpeg ca-certificates python3 python3-pip python3-numpy python3-pil \
    && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package.json package-lock.json requirements-ai.txt ./
RUN npm ci && pip3 install --break-system-packages -r requirements-ai.txt
COPY . .
ENV NODE_ENV=production
ENV PETLENS_ENV=production
# This image can apply migrations before the web process starts:
# docker run --rm --env-file /path/to/secrets.env petlens-worker npx tsx src/server/db/migrate.ts
CMD ["npx", "tsx", "src/server/worker.ts"]

FROM node:22-bookworm-slim AS web
RUN apt-get update \
  && apt-get install -y --no-install-recommends ffmpeg ca-certificates \
  && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
COPY --from=build /app/migrations ./migrations
# The web image does not include the TypeScript migrator. Apply migrations with the worker image.
ENV NODE_ENV=production
ENV PETLENS_ENV=production
ENV PORT=3000
EXPOSE 3000
# Apply migrations with DATABASE_MIGRATE_URL before starting.
# DATABASE_URL must be the petlens_app role on Postgres outside this container.
# In-progress upload bytes live in that database, not in this image's disk.
CMD ["node", "server.js"]

# inv-ingest 이미지(부정 예매 조사 원천 적재, docs/streaming.md §6.4). 빌드 맥락은 저장소 뿌리다:
# docker build -f services/inv-ingest/Dockerfile -t peaket/inv-ingest:local .
# - 기본 이미지·설치·실행 이미지 규칙은 packages/platform/template/Dockerfile과 같다
# - 표 이전 파일(data/clickhouse/inv)을 함께 담는다. 표 이전은 같은 이미지의 `node dist/main.js migrate`다
# - 파기 작업(dist/purge-job.js)은 이 이미지가 아니라 ops-svc 이미지의 /opt/inv-ingest로 돈다(deploy/jobs/inv-partition-purge.yaml)
FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d AS build
WORKDIR /repo
RUN npm install --global pnpm@12.16.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/config/package.json packages/config/
COPY packages/contracts/package.json packages/contracts/
COPY packages/platform/package.json packages/platform/
COPY services/inv-ingest/package.json services/inv-ingest/
RUN pnpm install --frozen-lockfile --filter @peaket/inv-ingest... --filter @peaket/config
COPY packages/config packages/config
COPY packages/contracts packages/contracts
COPY packages/platform packages/platform
COPY services/inv-ingest services/inv-ingest
COPY tools/ci/verify-native-binding.mjs tools/ci/
RUN pnpm --filter @peaket/platform build \
 && pnpm --filter @peaket/contracts build \
 && pnpm --filter @peaket/inv-ingest build \
 && pnpm --filter @peaket/inv-ingest deploy --prod --legacy /out \
 && node tools/ci/verify-native-binding.mjs /out --expect \
 && cd /out \
 && rm -rf src test test-int test-sim edge tsconfig*.json vitest*.mjs drizzle.config.ts turbo.json Dockerfile

FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d
ENV NODE_ENV=production
ENV PEAKET_INV_MIGRATIONS_DIR=/app/migrations
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build --chown=node:node /out /app
COPY --chown=node:node data/clickhouse/inv /app/migrations
USER node
EXPOSE 9464
CMD ["node", "dist/main.js"]

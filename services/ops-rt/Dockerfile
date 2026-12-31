# ops-rt 이미지(관제 실시간 표의 원시 사건 적재, docs/streaming.md §1). 빌드 맥락은 저장소 뿌리다:
# docker build -f services/ops-rt/Dockerfile -t peaket/ops-rt:local .
# - 기본 이미지·설치·실행 이미지 규칙은 packages/platform/template/Dockerfile과 같다
# - 읽는 쪽 스키마(docs/api/avro)와 표 이전 파일(data/clickhouse/rt)을 함께 담는다. 표 이전은 같은 이미지의 `node dist/main.js migrate`다
FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d AS build
WORKDIR /repo
RUN npm install --global pnpm@12.16.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/config/package.json packages/config/
COPY packages/contracts/package.json packages/contracts/
COPY packages/platform/package.json packages/platform/
COPY services/ops-rt/package.json services/ops-rt/
RUN pnpm install --frozen-lockfile --filter @peaket/ops-rt... --filter @peaket/config
COPY packages/config packages/config
COPY packages/platform packages/platform
COPY services/ops-rt services/ops-rt
COPY tools/ci/verify-native-binding.mjs tools/ci/
RUN pnpm --filter @peaket/platform build \
 && pnpm --filter @peaket/ops-rt build \
 && pnpm --filter @peaket/ops-rt deploy --prod --legacy /out \
 && node tools/ci/verify-native-binding.mjs /out --expect \
 && cd /out \
 && rm -rf src test test-int test-sim edge tsconfig*.json vitest*.mjs drizzle.config.ts turbo.json Dockerfile

FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d
ENV NODE_ENV=production
ENV PEAKET_AVRO_DIR=/app/avro
ENV PEAKET_RT_MIGRATIONS_DIR=/app/migrations
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build --chown=node:node /out /app
COPY --chown=node:node docs/api/avro /app/avro
COPY --chown=node:node data/clickhouse/rt /app/migrations
USER node
EXPOSE 9464
CMD ["node", "dist/main.js"]

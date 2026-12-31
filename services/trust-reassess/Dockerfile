# trust-reassess 이미지(봇 대기 중 재평가, docs/streaming.md §5). 빌드 맥락은 저장소 뿌리다:
# docker build -f services/trust-reassess/Dockerfile -t peaket/trust-reassess:local .
# - 기본 이미지·설치·실행 이미지 규칙은 packages/platform/template/Dockerfile과 같다
# - 표 이전 파일(data/clickhouse/trust)을 함께 담는다. 표 이전은 같은 이미지의 `node dist/main.js migrate`다
FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d AS build
WORKDIR /repo
RUN npm install --global pnpm@12.16.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/config/package.json packages/config/
COPY packages/contracts/package.json packages/contracts/
COPY packages/platform/package.json packages/platform/
COPY services/trust-reassess/package.json services/trust-reassess/
RUN pnpm install --frozen-lockfile --filter @peaket/trust-reassess... --filter @peaket/config
COPY packages/config packages/config
COPY packages/contracts packages/contracts
COPY packages/platform packages/platform
COPY services/trust-reassess services/trust-reassess
COPY tools/ci/verify-native-binding.mjs tools/ci/
RUN pnpm --filter @peaket/platform build \
 && pnpm --filter @peaket/contracts build \
 && pnpm --filter @peaket/trust-reassess build \
 && pnpm --filter @peaket/trust-reassess deploy --prod --legacy /out \
 && node tools/ci/verify-native-binding.mjs /out --expect \
 && cd /out \
 && rm -rf src test test-int test-sim edge tsconfig*.json vitest*.mjs drizzle.config.ts turbo.json Dockerfile

FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d
ENV NODE_ENV=production
ENV PEAKET_TRUST_MIGRATIONS_DIR=/app/migrations
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build --chown=node:node /out /app
COPY --chown=node:node data/clickhouse/trust /app/migrations
USER node
EXPOSE 9464
CMD ["node", "dist/main.js"]

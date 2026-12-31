# rt-pulse 이미지(심장 박동 발행기, docs/streaming.md §3 2). 빌드 맥락은 저장소 뿌리다:
# docker build -f services/rt-pulse/Dockerfile -t peaket/rt-pulse:local .
# - 기본 이미지·설치·실행 이미지 규칙은 packages/platform/template/Dockerfile과 같다
# - 보내는 스키마 하나(PipelinePulse.avsc)를 함께 담는다. HTTP 서버가 없어 여는 포트가 없다
FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d AS build
WORKDIR /repo
RUN npm install --global pnpm@12.16.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/config/package.json packages/config/
COPY packages/contracts/package.json packages/contracts/
COPY packages/platform/package.json packages/platform/
COPY services/rt-pulse/package.json services/rt-pulse/
RUN pnpm install --frozen-lockfile --filter @peaket/rt-pulse... --filter @peaket/config
COPY packages/config packages/config
COPY packages/platform packages/platform
COPY services/rt-pulse services/rt-pulse
COPY tools/ci/verify-native-binding.mjs tools/ci/
RUN pnpm --filter @peaket/platform build \
 && pnpm --filter @peaket/rt-pulse build \
 && pnpm --filter @peaket/rt-pulse deploy --prod --legacy /out \
 && node tools/ci/verify-native-binding.mjs /out --expect \
 && cd /out \
 && rm -rf src test test-int test-sim edge tsconfig*.json vitest*.mjs drizzle.config.ts turbo.json Dockerfile

FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d
ENV NODE_ENV=production
ENV PEAKET_AVRO_DIR=/app/avro
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build --chown=node:node /out /app
COPY --chown=node:node docs/api/avro/peaket/telemetry/PipelinePulse.avsc /app/avro/peaket/telemetry/PipelinePulse.avsc
USER node
CMD ["node", "dist/main.js"]

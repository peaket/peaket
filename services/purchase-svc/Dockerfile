# purchase-svc 이미지(좌석·주문 서버). 빌드 맥락은 저장소 뿌리다:
# docker build -f services/purchase-svc/Dockerfile -t peaket/purchase-svc:local .
# - 기본 이미지·설치·실행 이미지 규칙은 packages/platform/template/Dockerfile과 같다
# - Outbox 릴레이는 같은 이미지의 다른 명령(dist/relay.js), DB 마이그레이션 작업은 scripts/migrate.mjs로 띄운다. migrations·db·scripts를 남긴다
FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d AS build
WORKDIR /repo
RUN npm install --global pnpm@12.16.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/config/package.json packages/config/
COPY packages/contracts/package.json packages/contracts/
COPY packages/onsale-window/package.json packages/onsale-window/
COPY packages/platform/package.json packages/platform/
COPY packages/validation/package.json packages/validation/
COPY services/purchase-svc/package.json services/purchase-svc/
RUN pnpm install --frozen-lockfile --filter @peaket/purchase-svc... --filter @peaket/config
COPY packages/config packages/config
COPY packages/contracts packages/contracts
COPY packages/onsale-window packages/onsale-window
COPY packages/platform packages/platform
COPY packages/validation packages/validation
COPY services/purchase-svc services/purchase-svc
COPY tools/ci/verify-native-binding.mjs tools/ci/
RUN pnpm --filter @peaket/platform build \
 && pnpm --filter @peaket/contracts build \
 && pnpm --filter @peaket/validation build \
 && pnpm --filter @peaket/onsale-window build \
 && pnpm --filter @peaket/purchase-svc build \
 && pnpm --filter @peaket/purchase-svc deploy --prod --legacy /out \
 && node tools/ci/verify-native-binding.mjs /out --expect \
 && cd /out \
 && rm -rf src test test-int test-sim edge tsconfig*.json vitest*.mjs drizzle.config.ts turbo.json Dockerfile

FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d
ENV NODE_ENV=production
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build --chown=node:node /out /app
USER node
EXPOSE 8080 9464 50051 50061
CMD ["node", "--import", "@peaket/platform/telemetry/register", "dist/main.js"]

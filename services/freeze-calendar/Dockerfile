# freeze-calendar 이미지(변경 동결 달력과 자동 중단, docs/devops.md §8.2). 빌드 맥락은 저장소 뿌리다:
# docker build -f services/freeze-calendar/Dockerfile -t peaket/freeze-calendar:local .
# - 기본 이미지·설치·실행 이미지 규칙은 packages/platform/template/Dockerfile과 같다
# - 두 CronJob이 같은 이미지의 calendar·guard 명령을 부른다(deploy/jobs/freeze-calendar.yaml·freeze-guard.yaml)
FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d AS build
WORKDIR /repo
RUN npm install --global pnpm@12.16.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/config/package.json packages/config/
COPY packages/contracts/package.json packages/contracts/
COPY packages/platform/package.json packages/platform/
COPY services/freeze-calendar/package.json services/freeze-calendar/
RUN pnpm install --frozen-lockfile --filter @peaket/freeze-calendar... --filter @peaket/config
COPY packages/config packages/config
COPY packages/platform packages/platform
COPY services/freeze-calendar services/freeze-calendar
COPY tools/ci/verify-native-binding.mjs tools/ci/
RUN pnpm --filter @peaket/platform build \
 && pnpm --filter @peaket/freeze-calendar build \
 && pnpm --filter @peaket/freeze-calendar deploy --prod --legacy /out \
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
CMD ["node", "dist/main.js"]

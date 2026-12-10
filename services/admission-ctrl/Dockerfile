# admission-ctrl 독립 이미지(F-02-8, OPS-300, 계획 §4.4 'kind 무대'). 빌드 맥락은 저장소 뿌리다.
# docker build -f services/admission-ctrl/Dockerfile -t peaket/admission-ctrl:local .
# - 기본 이미지·빌드·실행 이미지 규칙은 packages/platform/template/Dockerfile과 trust-svc/Dockerfile을 따른다.
# - 의존성은 잠금 파일대로만 설치한다(--frozen-lockfile). 셔플 패키지(@peaket/shuffle)를 함께 빌드한다.
# - 운영 이미지 게시·다이제스트 고정은 INF-020(T4) 몫이다. 이 태그(local)는 kind 무대에만 쓴다.
# - 실행 이미지에는 빌드 도구·소스·시험·.git이 없다(ASVS v5.0.0-13.4.1). 비밀은 빌드 산출물에 넣지 않는다(운영은 Secret).
# 시작 명령: node --import @peaket/platform/telemetry/register dist/main.js
FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d AS build
WORKDIR /repo
RUN npm install --global pnpm@12.16.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/config/package.json packages/config/
COPY packages/contracts/package.json packages/contracts/
COPY packages/platform/package.json packages/platform/
COPY packages/shuffle/package.json packages/shuffle/
COPY services/admission-ctrl/package.json services/admission-ctrl/
RUN pnpm install --frozen-lockfile --filter @peaket/admission-ctrl... --filter @peaket/config
COPY packages/config packages/config
COPY packages/contracts packages/contracts
COPY packages/platform packages/platform
COPY packages/shuffle packages/shuffle
COPY services/admission-ctrl services/admission-ctrl
COPY tools/ci/verify-native-binding.mjs tools/ci/
RUN pnpm --filter @peaket/platform build \
 && pnpm --filter @peaket/contracts build \
 && pnpm --filter @peaket/shuffle build \
 && pnpm --filter @peaket/admission-ctrl build \
 && pnpm --filter @peaket/admission-ctrl deploy --prod --legacy /out \
 && node tools/ci/verify-native-binding.mjs /out --expect \
 && cd /out \
 && rm -rf src test test-int test-sim tsconfig.json tsconfig.build.json vitest.config.mjs vitest.integration.config.mjs vitest.sim.config.mjs Dockerfile

FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d
ENV NODE_ENV=production
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build --chown=node:node /out /app
USER node
EXPOSE 8080 9464 50061
CMD ["node", "--import", "@peaket/platform/telemetry/register", "dist/main.js"]

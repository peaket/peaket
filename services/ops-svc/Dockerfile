# ops-svc 이미지(platform 템플릿 기반, GAT-110 첫 몫). 빌드 맥락은 저장소 뿌리다:
# docker build -f services/ops-svc/Dockerfile -t peaket/ops-svc:local .
# - 기본 이미지는 template/Dockerfile과 같은 다이제스트로 고정한다(amd64·arm64 목록의 다이제스트)
# - 의존성은 잠금 파일대로만 설치한다(--frozen-lockfile, 설치 스크립트 허용 목록은 pnpm-workspace.yaml)
# - 실행 이미지에는 빌드 도구·원본·.git이 없다(ASVS v5.0.0-13.4.1). 비밀은 빌드 인자로 넘기지 않는다
# - 후보 계산 스케줄러가 자식 프로세스로 부르는 조사 계산기 CLI(services/inv-forensics)를 /opt/inv-forensics에 함께 굽는다(F-04-19, ADR-0403 결정 1).
#   스케줄러를 켜는 CLI 경로 환경 값(/opt/inv-forensics/dist/main.js)은 굽지 않는다. ClickHouse 자격과 함께 배포 값이 넣는다(T4, deploy/jobs/README.md)
# - 조사 저장소 파기 작업(services/inv-ingest의 dist/purge-job.js)도 /opt/inv-ingest에 함께 굽는다
FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d AS build
WORKDIR /repo
RUN npm install --global pnpm@12.16.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/config/package.json packages/config/
COPY packages/contracts/package.json packages/contracts/
COPY packages/onsale-window/package.json packages/onsale-window/
COPY packages/platform/package.json packages/platform/
COPY services/ops-svc/package.json services/ops-svc/
COPY services/inv-forensics/package.json services/inv-forensics/
COPY services/inv-ingest/package.json services/inv-ingest/
RUN pnpm install --frozen-lockfile --filter @peaket/ops-svc... --filter @peaket/inv-forensics... --filter @peaket/inv-ingest... --filter @peaket/config
COPY packages/config packages/config
COPY packages/contracts packages/contracts
COPY packages/onsale-window packages/onsale-window
COPY packages/platform packages/platform
COPY services/ops-svc services/ops-svc
COPY services/inv-forensics services/inv-forensics
COPY services/inv-ingest services/inv-ingest
COPY tools/ci/verify-native-binding.mjs tools/ci/
RUN pnpm --filter @peaket/platform build \
 && pnpm --filter @peaket/contracts build \
 && pnpm --filter @peaket/onsale-window build \
 && pnpm --filter @peaket/ops-svc build \
 && pnpm --filter @peaket/ops-svc deploy --prod --legacy /out \
 && node tools/ci/verify-native-binding.mjs /out --expect \
 && cd /out \
 && rm -rf src test test-int tsconfig.json tsconfig.build.json vitest.config.mjs vitest.integration.config.mjs Dockerfile
# 조사 계산기 CLI: 단독 이미지(services/inv-forensics/Dockerfile)와 같은 빌드·배포 폴더 규칙
RUN pnpm --filter @peaket/inv-forensics build \
 && pnpm --filter @peaket/inv-forensics deploy --prod --legacy /out-inv-forensics \
 && node tools/ci/verify-native-binding.mjs /out-inv-forensics --expect \
 && cd /out-inv-forensics \
 && rm -rf src test test-int tsconfig.json tsconfig.build.json vitest.config.mjs vitest.integration.config.mjs Dockerfile
# 조사 저장소 파기 작업(deploy/jobs/inv-partition-purge.yaml). 적재 작업자의 코드지만 이 이미지에서는 dist/purge-job.js만 부른다
RUN pnpm --filter @peaket/inv-ingest build \
 && pnpm --filter @peaket/inv-ingest deploy --prod --legacy /out-inv-ingest \
 && node tools/ci/verify-native-binding.mjs /out-inv-ingest --expect \
 && cd /out-inv-ingest \
 && rm -rf src test test-int tsconfig.json tsconfig.build.json vitest.config.mjs vitest.integration.config.mjs

FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d
ENV NODE_ENV=production
# Kafka 클라이언트(librdkafka)는 TLS 인증서 검증에 시스템 CA 묶음을 쓴다. 기본 이미지에는 없어 넣는다(템플릿과 같은 이유)
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build --chown=node:node /out /app
COPY --from=build --chown=node:node /out-inv-forensics /opt/inv-forensics
COPY --from=build --chown=node:node /out-inv-ingest /opt/inv-ingest
USER node
EXPOSE 8080 9464
CMD ["node", "--import", "@peaket/platform/telemetry/register", "dist/main.js"]

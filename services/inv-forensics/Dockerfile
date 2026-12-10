# inv-forensics 이미지(조사 계산기 CLI, F-04-19 잔여, ADR-0403 결정 1). 빌드 맥락은 저장소 뿌리다:
# docker build -f services/inv-forensics/Dockerfile -t peaket/inv-forensics:local .
# docker run --rm -e PEAKET_CLICKHOUSE_URL=… peaket/inv-forensics:local node dist/main.js freeze --event <회차> --window-end <시각> --now <시각>
# - 기본 이미지·설치·실행 이미지 규칙은 packages/platform/template/Dockerfile과 같다(다이제스트 고정, 잠금 파일대로만 설치, 원본·시험·빌드 도구 없음, 비루트)
# - 듣는 포트가 없는 CLI다. 명령(snapshot·cluster·freeze)과 인자는 `node dist/main.js` 뒤에 준다. ClickHouse 주소·자격은 실행 때 환경 값으로만 넘긴다
# - ENTRYPOINT를 두지 않고 CMD만 둔다. CI 이미지 스모크(tools/ci/image-build.mjs smokeRunArgs)가 `node /smoke.mjs <아키텍처>`를 명령으로 넘기기 때문이다
# - ops-svc의 후보 계산 스케줄러는 이 이미지를 부르지 않는다. 같은 CLI를 ops-svc 이미지의 /opt/inv-forensics에 따로 굽는다(services/ops-svc/Dockerfile)
FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d AS build
WORKDIR /repo
RUN npm install --global pnpm@12.16.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/config/package.json packages/config/
COPY packages/platform/package.json packages/platform/
COPY services/inv-forensics/package.json services/inv-forensics/
RUN pnpm install --frozen-lockfile --filter @peaket/inv-forensics... --filter @peaket/config
COPY packages/config packages/config
COPY packages/platform packages/platform
COPY services/inv-forensics services/inv-forensics
COPY tools/ci/verify-native-binding.mjs tools/ci/
RUN pnpm --filter @peaket/platform build \
 && pnpm --filter @peaket/inv-forensics build \
 && pnpm --filter @peaket/inv-forensics deploy --prod --legacy /out \
 && node tools/ci/verify-native-binding.mjs /out --expect \
 && cd /out \
 && rm -rf src test test-int tsconfig.json tsconfig.build.json vitest.config.mjs vitest.integration.config.mjs Dockerfile

FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d
ENV NODE_ENV=production
# ClickHouse를 HTTPS로 부를 때 쓰는 시스템 CA 묶음(기본 이미지에는 없다, 템플릿과 같은 이유)
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY --from=build --chown=node:node /out /app
USER node
CMD ["node", "dist/main.js"]

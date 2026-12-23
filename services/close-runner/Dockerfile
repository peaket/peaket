# close-runner 이미지(분석 마감 실행기, OPS-240·LCH-330, ADR-0526 결정 15). 빌드 맥락은 저장소 뿌리다:
# docker build -f services/close-runner/Dockerfile -t peaket/close-runner:local .
# - Node 빌드 단계는 packages/platform/template/Dockerfile과 같은 규칙이다(다이제스트 고정, 잠금 파일대로 설치, 원본·빌드 도구·비밀 없음)
# - 실행기가 dbt를 자식 프로세스로 부르므로 실행 이미지는 Python 3.12다(data/pyproject.toml의 requires-python). node 실행 파일 하나를 옮겨 담는다(둘 다 bookworm)
# - dbt는 해시가 든 data/uv.lock대로만 설치한다. uv는 설치 단계에만 있고 실행 이미지에 없다
# - 모델을 함께 담아 실행기와 SQL의 판이 늘 같다. dbt가 쓰는 폴더는 /tmp로 돌려, 뿌리 파일 시스템을 읽기 전용으로 띄운다
FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d AS build
WORKDIR /repo
RUN npm install --global pnpm@12.16.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/config/package.json packages/config/
COPY packages/platform/package.json packages/platform/
COPY services/close-runner/package.json services/close-runner/
RUN pnpm install --frozen-lockfile --filter @peaket/close-runner... --filter @peaket/config
COPY packages/config packages/config
COPY packages/platform packages/platform
COPY services/close-runner services/close-runner
COPY tools/ci/verify-native-binding.mjs tools/ci/
RUN pnpm --filter @peaket/platform build \
 && pnpm --filter @peaket/close-runner build \
 && pnpm --filter @peaket/close-runner deploy --prod --legacy /out \
 && node tools/ci/verify-native-binding.mjs /out --expect \
 && cd /out \
 && rm -rf src test test-int tsconfig.json tsconfig.build.json vitest.config.mjs vitest.integration.config.mjs Dockerfile

# uv 0.11.32
FROM ghcr.io/astral-sh/uv@sha256:df4cae8f3a96d175e2e5f992e597550000edbe78fdc2594d5cd8de1a217f504c AS uv

# python 3.12.16-slim-bookworm
FROM python:3.12-slim-bookworm@sha256:632b142d1919e68b62ff253ce73cec78dc0ea7ae7809f096f50e36311ac3d0b2 AS dbt
WORKDIR /build
COPY --from=uv /uv /usr/local/bin/uv
COPY data/pyproject.toml data/uv.lock ./
ENV UV_PROJECT_ENVIRONMENT=/opt/dbt UV_PYTHON=/usr/local/bin/python3.12 UV_PYTHON_DOWNLOADS=never UV_LINK_MODE=copy UV_COMPILE_BYTECODE=1 UV_NO_CACHE=1
RUN uv sync --locked --no-dev

FROM python:3.12-slim-bookworm@sha256:632b142d1919e68b62ff253ce73cec78dc0ea7ae7809f096f50e36311ac3d0b2
ENV NODE_ENV=production \
    PYTHONUTF8=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    PEAKET_DBT_BIN=/opt/dbt/bin/dbt \
    PEAKET_DBT_PROJECT_DIR=/opt/analytics \
    DBT_TARGET_PATH=/tmp/dbt/target \
    DBT_LOG_PATH=/tmp/dbt/logs
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates \
 && rm -rf /var/lib/apt/lists/* \
 && groupadd --gid 1000 node \
 && useradd --uid 1000 --gid node --create-home --shell /usr/sbin/nologin node
COPY --from=build /usr/local/bin/node /usr/local/bin/node
COPY --from=dbt /opt/dbt /opt/dbt
COPY data/dbt_project.yml data/profiles.yml /opt/analytics/
COPY data/macros /opt/analytics/macros
COPY data/models /opt/analytics/models
COPY data/seeds /opt/analytics/seeds
COPY data/tests /opt/analytics/tests
COPY --from=build --chown=node:node /out /app
WORKDIR /app
USER node
CMD ["node", "dist/main.js", "run-once"]

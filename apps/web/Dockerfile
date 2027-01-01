# 소비자 웹 이미지(BAT-087 G1, docs/frontend.md §5.18). 빌드 맥락은 저장소 뿌리다:
# 로컬·데모: docker build -f apps/web/Dockerfile -t peaket/web:demo .
# 운영: 아래 공개 값과 VAPID 공개키를 --build-arg로 넘긴다(비밀 값 금지).
#   docker build -f apps/web/Dockerfile \
#     --build-arg PEAKET_ENV=prod \
#     --build-arg NEXT_PUBLIC_API_ORIGIN=https://api.peaket.site \
#     --build-arg NEXT_PUBLIC_QUEUE_ORIGIN=https://queue.peaket.site \
#     --build-arg NEXT_PUBLIC_QUEUE_FILES_ORIGIN=https://queue-files.peaket.site \
#     --build-arg NEXT_PUBLIC_PARTNER_ORIGIN=https://partner.peaket.site \
#     --build-arg NEXT_PUBLIC_OPS_API_ORIGIN=https://ops-api.peaket.site \
#     --build-arg NEXT_PUBLIC_CONSOLE_ORIGIN=https://console.peaket.site \
#     --build-arg NEXT_PUBLIC_SCANNER_ORIGIN=https://scanner.peaket.site \
#     --build-arg PEAKET_SITE_ORIGIN=https://www.peaket.site \
#     --build-arg NEXT_PUBLIC_PEAKET_PG_SIMULATOR=0 \
#     --build-arg NEXT_PUBLIC_PEAKET_VAPID_PUBLIC_KEY=<공개키> \
#     -t peaket/web:prod .
# - Next.js standalone 산출물만 실행 이미지에 담는다(output: 'standalone', ASVS 13.4.1)
# - server/start.mjs가 찾는 자리(.next/standalone/apps/web/server.js, .next/static, public, server/)를 그대로 둔다
# - 결제창은 데모 시뮬레이터 빌드(NEXT_PUBLIC_PEAKET_PG_SIMULATOR=1)만 넣는다
# - 출처는 이 PC 포트(18441~18445)를 붙인 정본 이름이다(docs/review/plans/BAT-087.md B8)
FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d AS build
WORKDIR /repo
RUN npm install --global pnpm@12.16.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/api-client/package.json packages/api-client/
COPY packages/config/package.json packages/config/
COPY packages/contracts/package.json packages/contracts/
COPY packages/ds/package.json packages/ds/
COPY packages/platform/package.json packages/platform/
COPY packages/search-normalize/package.json packages/search-normalize/
COPY packages/seatmap/package.json packages/seatmap/
COPY packages/telemetry/package.json packages/telemetry/
COPY packages/validation/package.json packages/validation/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile --filter @peaket/web...
COPY packages packages
COPY apps/web apps/web
# 빌드 시 넣는 공개 값. 기본값은 로컬·데모용이고, 운영 빌드는 --build-arg로 덮는다.
# 비밀 값(API 키·개인키)은 build-arg로 넣지 않는다. 이미지 계층에 남는다.
ARG NEXT_PUBLIC_API_ORIGIN=https://api.peaket.example:18441
ARG NEXT_PUBLIC_QUEUE_ORIGIN=https://queue.peaket.example:18442
ARG NEXT_PUBLIC_QUEUE_FILES_ORIGIN=https://queue-files.peaket.example:18442
ARG NEXT_PUBLIC_PARTNER_ORIGIN=https://partner.peaket.example:18443
ARG NEXT_PUBLIC_OPS_API_ORIGIN=https://ops-api.peaket.example:18444
ARG NEXT_PUBLIC_CONSOLE_ORIGIN=https://console.peaket.example:18444
ARG NEXT_PUBLIC_SCANNER_ORIGIN=https://scanner.peaket.example:18445
# 정규 주소. 미리 그린 화면에는 빌드 때 값이 굳는다
ARG PEAKET_SITE_ORIGIN=https://www.peaket.example
ARG NEXT_PUBLIC_PEAKET_PG_SIMULATOR=1
# VAPID subject(PEAKET_VAPID_SUBJECT)는 core-svc가 읽는 서버 환경 값이라 웹 빌드에 넣지 않는다.
ARG NEXT_PUBLIC_PEAKET_VAPID_PUBLIC_KEY
ARG NEXT_PUBLIC_KAKAO_JS_KEY
# 공개 상태 페이지 주소(ADR-0032). 빈 값이면 '복구 소식 보기' 링크를 그리지 않는다
ARG NEXT_PUBLIC_STATUS_PAGE_URL
# 빈 값이면 운영 빌드에서 Turnstile 사이트 키 없이(로컬 데모만 테스트 sitekey) 굽는다
ARG NEXT_PUBLIC_PEAKET_TURNSTILE_SITEKEY
ARG PEAKET_ENV=local
ENV NEXT_PUBLIC_API_ORIGIN=$NEXT_PUBLIC_API_ORIGIN \
    NEXT_PUBLIC_QUEUE_ORIGIN=$NEXT_PUBLIC_QUEUE_ORIGIN \
    NEXT_PUBLIC_QUEUE_FILES_ORIGIN=$NEXT_PUBLIC_QUEUE_FILES_ORIGIN \
    NEXT_PUBLIC_PARTNER_ORIGIN=$NEXT_PUBLIC_PARTNER_ORIGIN \
    NEXT_PUBLIC_OPS_API_ORIGIN=$NEXT_PUBLIC_OPS_API_ORIGIN \
    NEXT_PUBLIC_CONSOLE_ORIGIN=$NEXT_PUBLIC_CONSOLE_ORIGIN \
    NEXT_PUBLIC_SCANNER_ORIGIN=$NEXT_PUBLIC_SCANNER_ORIGIN \
    PEAKET_SITE_ORIGIN=$PEAKET_SITE_ORIGIN \
    NEXT_PUBLIC_PEAKET_PG_SIMULATOR=$NEXT_PUBLIC_PEAKET_PG_SIMULATOR \
    NEXT_PUBLIC_PEAKET_VAPID_PUBLIC_KEY=$NEXT_PUBLIC_PEAKET_VAPID_PUBLIC_KEY \
    NEXT_PUBLIC_KAKAO_JS_KEY=$NEXT_PUBLIC_KAKAO_JS_KEY \
    NEXT_PUBLIC_STATUS_PAGE_URL=$NEXT_PUBLIC_STATUS_PAGE_URL \
    NEXT_PUBLIC_PEAKET_TURNSTILE_SITEKEY=$NEXT_PUBLIC_PEAKET_TURNSTILE_SITEKEY \
    PEAKET_ENV=$PEAKET_ENV
# 운영 빌드에 자리 표시 도메인이 들어가면 멈춘다(U-20, ADR-0563). 이 값은 화면 묶음에 굳어 실행할 때 바꿀 수 없다
RUN case "$PEAKET_ENV" in staging|prod) if env | grep -E '^(NEXT_PUBLIC_|VITE_|PEAKET_)[A-Z0-9_]*=.*(\.example([:/]|$)|//localhost)'; then echo '위 값에 자리 표시 도메인이 남았다. --build-arg로 실제 출처를 넣는다' >&2; exit 1; fi;; esac
RUN case "$PEAKET_ENV" in staging|prod) if [ "$NEXT_PUBLIC_PEAKET_PG_SIMULATOR" != 0 ]; then echo '운영 이미지에 결제 시뮬레이터를 넣지 않는다(NEXT_PUBLIC_PEAKET_PG_SIMULATOR=0)' >&2; exit 1; fi;; esac
# 점 세 개(`...`)는 작업 공간 의존 패키지(@peaket/search-normalize 등)까지 먼저 빌드한다.
# 점이 없으면 Next의 모듈 해석이 `@peaket/search-normalize/refine`을 찾지 못해 빌드가 실패한다
RUN pnpm --filter @peaket/web... build \
    && mkdir -p /out-next \
    && for p in next redis @redis jose; do if [ -e "apps/web/node_modules/$p" ]; then cp -aL "apps/web/node_modules/$p" /out-next/; fi; done

FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d
# 서버 액션 암호화 키는 이미지에 굽지 않는다. 실행 때 Secret demo-web으로 받는다(docs/infra.md '로컬 데모의 비밀').
# 빌드는 키 없이 하고, 실행 때 받은 키가 빌드가 만든 키를 이긴다
ARG PEAKET_ENV=local
ENV NODE_ENV=production \
    PEAKET_ENV=$PEAKET_ENV \
    PEAKET_NEXT_DIST=.next
WORKDIR /app/apps/web
COPY --from=build --chown=node:node /repo/apps/web/.next ./.next
COPY --from=build --chown=node:node /repo/apps/web/public ./public
COPY --from=build --chown=node:node /repo/apps/web/server ./server
# 로컬 데모의 모의 OIDC 제공자가 같은 이미지의 node 명령으로 뜬다(deploy/envs/local/demo만 사용)
COPY --from=build --chown=node:node /repo/apps/web/scripts/mock-oidc.mjs ./scripts/mock-oidc.mjs
COPY --from=build --chown=node:node /repo/apps/web/package.json ./package.json
# start.mjs가 createRequire(appDir)로 next·redis를 찾는다. standalone이 추적한 node_modules를 앱 폴더에 둔다
RUN mkdir -p node_modules && cp -a .next/standalone/node_modules/. node_modules/
COPY --from=build --chown=node:node /out-next/. ./node_modules/
USER node
EXPOSE 3000
CMD ["node", "server/start.mjs", "--port", "3000", "--host", "0.0.0.0"]

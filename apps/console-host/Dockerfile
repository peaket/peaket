# 관제 콘솔 호스트 이미지(BAT-087 G1). 빌드 맥락은 저장소 뿌리다:
# docker build -f apps/console-host/Dockerfile -t peaket/console-host:demo .
# - webpack 산출물(dist/)을 고정 nginx(루트 아님)로 서빙한다. API 주소는 빌드 때 굳는다
# - 원격 위젯 둘(widgets/queue·purchase)은 같은 빌드가 dist/remotes/<이름>/에 Module Federation 원격으로 낸다(별 이미지 없음, ADR-0360)
FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d AS build
WORKDIR /repo
RUN npm install --global pnpm@12.16.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/api-client/package.json packages/api-client/
COPY packages/config/package.json packages/config/
COPY packages/console-contract/package.json packages/console-contract/
COPY packages/ds/package.json packages/ds/
COPY packages/seatmap/package.json packages/seatmap/
COPY apps/widgets/purchase/package.json apps/widgets/purchase/
COPY apps/widgets/queue/package.json apps/widgets/queue/
COPY apps/console-host/package.json apps/console-host/
RUN pnpm install --frozen-lockfile --filter @peaket/console-host...
COPY packages packages
COPY apps/widgets apps/widgets
COPY apps/console-host apps/console-host
# 포트를 옮긴 kind 무대(예: 19441)는 빌드 인자로 출처를 바꾼다(값은 webpack이 빌드 때 굽는다)
ARG PEAKET_OPS_API_ORIGIN=https://ops-api.peaket.example:18444
ARG PEAKET_SCANNER_ORIGIN=https://scanner.peaket.example:18445
# 로그인 사람 확인(Cloudflare Turnstile)의 공개 사이트 키. 빈 값이면 사람 확인이 필요한 로그인은 이메일 확인으로만 이어진다(ADR-0590)
ARG PEAKET_CONSOLE_TURNSTILE_SITEKEY
ARG PEAKET_ENV=local
ENV PEAKET_ENV=$PEAKET_ENV \
    PEAKET_CONSOLE_TURNSTILE_SITEKEY=$PEAKET_CONSOLE_TURNSTILE_SITEKEY \
    PEAKET_OPS_API_ORIGIN=$PEAKET_OPS_API_ORIGIN \
    PEAKET_SCANNER_ORIGIN=$PEAKET_SCANNER_ORIGIN
# 운영 빌드에 자리 표시 도메인이 들어가면 멈춘다(U-20, ADR-0563). 이 값은 화면 묶음에 굳어 실행할 때 바꿀 수 없다
RUN case "$PEAKET_ENV" in staging|prod) if env | grep -E '^(NEXT_PUBLIC_|VITE_|PEAKET_)[A-Z0-9_]*=.*(\.example([:/]|$)|//localhost)'; then echo '위 값에 자리 표시 도메인이 남았다. --build-arg로 실제 출처를 넣는다' >&2; exit 1; fi;; esac
RUN pnpm --filter @peaket/console-host build

FROM nginxinc/nginx-unprivileged:1.29.3-alpine@sha256:5aea7cc516b419e3526f47dd1531be31a56a046cfe44754d94f9383e13e2ee99
ARG PEAKET_ENV=local
# CSP의 ops-api 출처도 빌드 인자로 바꾼다(정적 nginx 설정이라 webpack 밖이다)
ARG PEAKET_OPS_API_ORIGIN=https://ops-api.peaket.example:18444
ARG PEAKET_CONSOLE_IMAGE_ORIGIN=https://www.peaket.example:18441
COPY deploy/local/demo/nginx/console-host.conf /etc/nginx/conf.d/default.conf
RUN sed -i "s|https://ops-api.peaket.example:18444|${PEAKET_OPS_API_ORIGIN}|g; s|https://www.peaket.example:18441|${PEAKET_CONSOLE_IMAGE_ORIGIN}|g" /etc/nginx/conf.d/default.conf
RUN case "$PEAKET_ENV" in staging|prod) if grep -v server_name /etc/nginx/conf.d/default.conf | grep -n '\.example'; then echo 'nginx 설정에 자리 표시 도메인이 남았다' >&2; exit 1; fi;; esac
COPY --from=build /repo/apps/console-host/dist /usr/share/nginx/html
USER 101
EXPOSE 8080

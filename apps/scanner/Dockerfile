# 현장 스캐너 PWA 이미지(BAT-087 G1). 빌드 맥락은 저장소 뿌리다:
# docker build -f apps/scanner/Dockerfile -t peaket/scanner:demo .
# - Vite 산출물(dist/)을 고정 nginx(루트 아님)로 서빙한다. SPA fallback은 nginx 설정에 있다
FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d AS build
WORKDIR /repo
RUN npm install --global pnpm@12.16.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/config/package.json packages/config/
COPY packages/ds/package.json packages/ds/
COPY apps/scanner/package.json apps/scanner/
RUN pnpm install --frozen-lockfile --filter @peaket/scanner...
COPY packages packages
COPY apps/scanner apps/scanner
# 포트를 옮긴 kind 무대(예: 19441)는 이 출처를 빌드 인자로 바꾼다
ARG VITE_SCANNER_API_ORIGIN=https://scanner-api.peaket.example:18445
ARG PEAKET_ENV=local
# 종이 표에 적는 고객센터 번호와 운영 시간. 비우면 실제로 걸리지 않는 예시 값이다(src/shared/lib/support-contact.ts)
ARG VITE_SUPPORT_PHONE=
ARG VITE_SUPPORT_HOURS=
ENV PEAKET_ENV=$PEAKET_ENV \
    VITE_SCANNER_API_ORIGIN=$VITE_SCANNER_API_ORIGIN \
    VITE_SUPPORT_PHONE=$VITE_SUPPORT_PHONE \
    VITE_SUPPORT_HOURS=$VITE_SUPPORT_HOURS \
    VITE_SCANNER_LIVE=1
# 운영 빌드에 자리 표시 도메인이 들어가면 멈춘다(U-20, ADR-0563). 이 값은 화면 묶음에 굳어 실행할 때 바꿀 수 없다
RUN case "$PEAKET_ENV" in staging|prod) if env | grep -E '^(NEXT_PUBLIC_|VITE_|PEAKET_)[A-Z0-9_]*=.*(\.example([:/]|$)|//localhost)'; then echo '위 값에 자리 표시 도메인이 남았다. --build-arg로 실제 출처를 넣는다' >&2; exit 1; fi;; esac
RUN pnpm --filter @peaket/scanner build

FROM nginxinc/nginx-unprivileged:1.29.3-alpine@sha256:5aea7cc516b419e3526f47dd1531be31a56a046cfe44754d94f9383e13e2ee99
ARG PEAKET_ENV=local
# CSP의 출처도 빌드 인자로 바꾼다(정적 nginx 설정). 지금 스캐너 CSP에는 scanner-api만 있고, 팬 API 출처(PEAKET_SCANNER_WEB_API_ORIGIN)는
# 데모 빌드 계획(tools/local/demo-images.mjs)이 넘기는 인자라 받아 두기만 한다(그 출처가 설정에 다시 들어오면 함께 바뀐다)
ARG VITE_SCANNER_API_ORIGIN=https://scanner-api.peaket.example:18445
ARG PEAKET_SCANNER_WEB_API_ORIGIN=https://api.peaket.example:18441
COPY deploy/local/demo/nginx/scanner.conf /etc/nginx/conf.d/default.conf
RUN sed -i "s|https://scanner-api.peaket.example:18445|${VITE_SCANNER_API_ORIGIN}|g; s|https://api.peaket.example:18441|${PEAKET_SCANNER_WEB_API_ORIGIN}|g" /etc/nginx/conf.d/default.conf
RUN case "$PEAKET_ENV" in staging|prod) if grep -v server_name /etc/nginx/conf.d/default.conf | grep -n '\.example'; then echo 'nginx 설정에 자리 표시 도메인이 남았다' >&2; exit 1; fi;; esac
COPY --from=build /repo/apps/scanner/dist /usr/share/nginx/html
USER 101
EXPOSE 8080

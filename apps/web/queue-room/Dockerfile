# 대기실 경량 페이지 이미지(BAT-087 G1, ADR-0220). 빌드 맥락은 저장소 뿌리다:
# docker build -f apps/web/queue-room/Dockerfile -t peaket/queue-room:demo .
# - base '/_q/' 산출물을 nginx로 서빙하고, 대기실 경로 세 가지를 셸로 바꾼다(^/queue/{id}/verify는 잡지 않는다)
FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d AS build
WORKDIR /repo
RUN npm install --global pnpm@12.16.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/config/package.json packages/config/
COPY packages/ds/package.json packages/ds/
COPY apps/web/queue-room/package.json apps/web/queue-room/
RUN pnpm install --frozen-lockfile --filter @peaket/queue-room...
COPY packages packages
COPY apps/web/queue-room apps/web/queue-room
# 대기실의 로그아웃 정리 루틴이 apps/web/src의 공용 keys.ts를 가져온다. 호스트 빌드에는 있지만
# 이미지 문맥에는 없어 Docker 빌드가 UNRESOLVED_IMPORT로 실패했다(F-08-8 데모 S1, 2026-11-25).
COPY apps/web/src apps/web/src
# 빌드 때 정하는 API·대기열 출처(기본은 운영 값). 로컬 데모는 포트가 붙은 값을 넘긴다
ARG VITE_PEAKET_API_ORIGIN=https://api.peaket.example
ARG VITE_PEAKET_QUEUE_ORIGIN=https://queue.peaket.example
ARG VITE_PEAKET_QUEUE_FILES_ORIGIN=https://queue-files.peaket.example
# 로컬 데모는 Cloudflare Turnstile 테스트 sitekey를 넣는다(운영 빌드는 빈 값). 없으면 로비 사람 인증이 실패한다
ARG VITE_PEAKET_TURNSTILE_SITEKEY
# 웹 푸시 공개키(소비자 웹 NEXT_PUBLIC_PEAKET_VAPID_PUBLIC_KEY와 같은 공개 값). 없으면 차례 알림은 탭 안 알림만 쓴다(ADR-0533)
ARG VITE_PEAKET_VAPID_PUBLIC_KEY
ENV VITE_PEAKET_API_ORIGIN=$VITE_PEAKET_API_ORIGIN
ENV VITE_PEAKET_QUEUE_ORIGIN=$VITE_PEAKET_QUEUE_ORIGIN
ENV VITE_PEAKET_QUEUE_FILES_ORIGIN=$VITE_PEAKET_QUEUE_FILES_ORIGIN
ENV VITE_PEAKET_TURNSTILE_SITEKEY=$VITE_PEAKET_TURNSTILE_SITEKEY
ENV VITE_PEAKET_VAPID_PUBLIC_KEY=$VITE_PEAKET_VAPID_PUBLIC_KEY
ARG PEAKET_ENV=local
# 운영 빌드에 자리 표시 도메인이 들어가면 멈춘다(U-20, ADR-0563). 이 값은 화면 묶음에 굳어 실행할 때 바꿀 수 없다
RUN case "$PEAKET_ENV" in staging|prod) if env | grep -E '^(NEXT_PUBLIC_|VITE_|PEAKET_)[A-Z0-9_]*=.*(\.example([:/]|$)|//localhost)'; then echo '위 값에 자리 표시 도메인이 남았다. --build-arg로 실제 출처를 넣는다' >&2; exit 1; fi;; esac
RUN pnpm --filter @peaket/queue-room build

FROM nginxinc/nginx-unprivileged:1.29.3-alpine@sha256:5aea7cc516b419e3526f47dd1531be31a56a046cfe44754d94f9383e13e2ee99
ARG PEAKET_ENV=local
COPY deploy/local/demo/nginx/queue-room.conf /etc/nginx/conf.d/default.conf
# Vite base가 /_q/라 셸·자산 주소도 /_q/ 아래다. nginx 설정의 rewrite(/_q/shell.ko.html)와 같은 자리에 둔다
# 데모 설정은 포트가 붙은 자리 표시 출처다. 운영 빌드만 실제 출처로 바꾼다(CSP가 막으면 대기 순번을 읽지 못한다)
ARG VITE_PEAKET_API_ORIGIN=https://api.peaket.example
ARG VITE_PEAKET_QUEUE_ORIGIN=https://queue.peaket.example
ARG VITE_PEAKET_QUEUE_FILES_ORIGIN=https://queue-files.peaket.example
RUN case "$PEAKET_ENV" in staging|prod) sed -i "s|https://api.peaket.example:18441|${VITE_PEAKET_API_ORIGIN}|g; s|https://queue.peaket.example:18442|${VITE_PEAKET_QUEUE_ORIGIN}|g; s|https://queue-files.peaket.example:18442|${VITE_PEAKET_QUEUE_FILES_ORIGIN}|g" /etc/nginx/conf.d/default.conf;; esac
RUN case "$PEAKET_ENV" in staging|prod) if grep -v server_name /etc/nginx/conf.d/default.conf | grep -n '\.example'; then echo 'nginx 설정에 자리 표시 도메인이 남았다' >&2; exit 1; fi;; esac
COPY --from=build /repo/apps/web/queue-room/dist /usr/share/nginx/html/_q
USER 101
EXPOSE 8080

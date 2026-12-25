# 파트너 콘솔 이미지(BAT-087 G1, docs/frontend.md §5.18). 빌드 맥락은 저장소 뿌리다:
# docker build -f apps/partner/Dockerfile -t peaket/partner:demo .
# - Next.js standalone 산출물만 담고, 정적 자산과 public을 standalone의 같은 자리에 복사한다
FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d AS build
WORKDIR /repo
RUN npm install --global pnpm@12.16.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY packages/api-client/package.json packages/api-client/
COPY packages/config/package.json packages/config/
COPY packages/contracts/package.json packages/contracts/
COPY packages/ds/package.json packages/ds/
COPY packages/platform/package.json packages/platform/
COPY packages/seatmap/package.json packages/seatmap/
COPY packages/validation/package.json packages/validation/
COPY apps/partner/package.json apps/partner/
RUN pnpm install --frozen-lockfile --filter @peaket/partner...
COPY packages packages
COPY apps/partner apps/partner
# 서버 액션 암호화 키는 이미지에 굽지 않는다. 빌드는 키 없이 하고, 실행 때 Secret demo-partner로 받은 키가
# 빌드가 만든 키를 이긴다(docs/infra.md '로컬 데모의 비밀')
# 포트를 옮긴 kind 무대(예: 19441)는 이 출처를 빌드 인자로 바꾼다
ARG NEXT_PUBLIC_PARTNER_API_ORIGIN=https://partner-api.peaket.example:18443
# 사람 확인(Cloudflare Turnstile)의 공개 사이트 키. 빈 값이면 사람 확인이 필요한 로그인만 막힌다(ADR-0519). 비밀 키는 identity-svc에만 둔다
ARG NEXT_PUBLIC_PEAKET_TURNSTILE_SITEKEY
ARG PEAKET_ENV=local
ENV NEXT_PUBLIC_PARTNER_API_ORIGIN=$NEXT_PUBLIC_PARTNER_API_ORIGIN \
    NEXT_PUBLIC_PEAKET_TURNSTILE_SITEKEY=$NEXT_PUBLIC_PEAKET_TURNSTILE_SITEKEY \
    PEAKET_ENV=$PEAKET_ENV
# 운영 빌드에 자리 표시 도메인이 들어가면 멈춘다(U-20, ADR-0563). 이 값은 화면 묶음에 굳어 실행할 때 바꿀 수 없다
RUN case "$PEAKET_ENV" in staging|prod) if env | grep -E '^(NEXT_PUBLIC_|VITE_|PEAKET_)[A-Z0-9_]*=.*(\.example([:/]|$)|//localhost)'; then echo '위 값에 자리 표시 도메인이 남았다. --build-arg로 실제 출처를 넣는다' >&2; exit 1; fi;; esac
# 점 세 개(`...`)는 작업 공간 의존 패키지(@peaket/platform·@peaket/validation 등)까지 먼저 빌드한다.
# 점이 없으면 Next가 telemetry·sale-policy·seatmap-checks 하위 경로를 찾지 못해 빌드가 실패한다
RUN pnpm --filter @peaket/partner... build \
 && mkdir -p apps/partner/.next/standalone/apps/partner/.next \
 && cp -a apps/partner/.next/static apps/partner/.next/standalone/apps/partner/.next/static \
 && cp -a apps/partner/public apps/partner/.next/standalone/apps/partner/public

FROM node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d
ARG PEAKET_ENV=local
ENV NODE_ENV=production \
    PEAKET_ENV=$PEAKET_ENV \
    PORT=3001 \
    HOSTNAME=0.0.0.0
WORKDIR /app
COPY --from=build --chown=node:node /repo/apps/partner/.next/standalone ./
USER node
EXPOSE 3001
CMD ["node", "apps/partner/server.js"]

# ADR-0502: 로컬 데모의 사람 인증은 Turnstile 공개 테스트 키와 www 기기실 경로로 연다

- **상태**: 채택(2026-12-18, 로컬 데모 수동 검수).
- **관련**: [docs/frontend.md](../frontend.md) §5.14.1·§5.14.2, [docs/features/bot-defense.md](../features/bot-defense.md) §6, [tools/local/README.md](../../tools/local/README.md), [deploy/envs/local/demo/README.md](../../deploy/envs/local/demo/README.md), ADR-0208, ADR-0211, `tools/local/demo-images.mjs`, `tools/local/demo-objects.mjs`, `apps/web/queue-room/Dockerfile`, `deploy/local/demo/nginx/queue-room.conf`.
- **관련 ID**: SCR-002, SCR-007, SCR-008, SCR-009.

## 맥락

- 로컬 데모의 web·queue-room 이미지는 운영처럼 `NODE_ENV=production`으로 빌드되지만 Turnstile sitekey가 없었다. 공연 상세의 [대기열 입어가기]가 여는 사전 검증과 대기실 로비 참가 위젯이 "사람 인증 위젯을 불러오지 못했습니다"로 멈춰, 본인확인을 마친 뒤 다음 예매 단계로 넘어갈 수 없었다.
- 로컬 데모 trust-svc는 Turnstile 비밀키 없이 동작하고, queue-svc는 trust-svc 응답을 보류(PENDING, degraded)로 받으면 축소 운영으로 사전 검증·입장을 허용한다. 필요한 것은 브라우저 쪽 위젯이 토큰을 내는 일이다.
- 또 로컬 데모 게이트웨이는 대기실을 `queue.peaket.example:18442`에만 두었는데 소비자 웹의 대기실 주소는 같은 출처 `/queue/{eventId}`이다. 웹이 저장한 사전 검증 토큰(`peaket.queue.{eventId}`)은 출처가 다르면 대기실이 읽지 못한다.

## 결정

1. **로컬 데모 빌드에만 Cloudflare Turnstile 공개 테스트 sitekey(`1x00000000000000000000AA`, 항상 통과)를 굽는다.** `tools/local/demo-images.mjs`의 `localBuildArgs()`가 web에는 `NEXT_PUBLIC_PEAKET_TURNSTILE_SITEKEY`를, queue-room에는 `VITE_PEAKET_TURNSTILE_SITEKEY`를 `--build-arg`로 넘긴다. 두 Dockerfile은 해당 `ARG`·`ENV`를 선언한다. 운영 빌드는 값이 비어 있어 기존처럼 위젯을 불러오지 않는 분기를 쓴다.
2. **로컬 trust-svc에는 Turnstile 비밀키를 두지 않는다.** Cloudflare 테스트 secret은 검증 응답의 `hostname`이 `example.com`이고 `action`이 없어 trust-svc의 호스트·행위 검사와 맞지 않는다. 비밀키가 없으면 검증은 보류(PENDING)가 되고, 공개 테스트 위젯이 만든 토큰으로 사전 검증·로비 참가 요청은 통과한다.
3. **queue-room nginx CSP가 `https://challenges.cloudflare.com`을 `script-src`·`frame-src`에 허용한다.** 로컬 데모 queue-room은 nginx 정적 설정의 CSP를 쓰므로, 이 출처가 없으면 Turnstile 스크립트와 iframe이 막힌다. 웹 공연 상세·추가 검증 화면은 이미 `humanCheck` CSP 변형이 같은 출처를 허용한다.
4. **gw-fan `www`에 queue-room 경로 라우트(`demo-www-queue-room`)를 더한다.** `/_q/`, `/queue/{id}`, `/(en|ja|zh)/queue/{id}`, `/shop/{id}/queue`만 queue-room으로 보내고 `/events/{id}`·`/queue/{id}/verify`는 웹 앱에 남긴다. 운영 www 배포의 CDN 경로 나눔과 같은 꼴이며, 로컬에서도 대기실이 같은 출처의 사전 검증 토큰을 읽는다. 기존 `queue.peaket.example`의 대기실 라우트는 자동 시나리오용으로 유지한다.

## 버린 선택

- **trust-svc에 테스트 secret을 넣는다**: Cloudflare 테스트 secret의 응답 모양(`example.com`, `action` 없음)이 trust-svc 검증 조건과 맞지 않아 통과하지 못한다. 검증 조건을 테스트용으로 느슨하게 바꾸는 것은 운영 보안 규칙을 약화하므로 하지 않는다.
- **로컬 데모에서 사람 인증을 건너뛴다**: 위젯 호출을 지우는 제품 코드 분기는 운영 번들에도 남는다. 빌드 인자로 테스트 sitekey만 넣는 쪽이 운영 기본값을 바꾸지 않는다.
- **queue-room을 다른 출처(`queue.peaket.example:18442`)로 보낸다**: localStorage가 출처마다 갈려 사전 검증 토큰을 읽지 못하고, 토큰을 주소에 붙이는 것은 노출 위험이 있다.

## 결과

- 로컬 데모에서 공연 상세의 [대기열 입어가기]를 누르면 Turnstile 테스트 위젯이 통과하고, 같은 출처 `/queue/{eventId}`의 대기실로 이동해 대기열 입장까지 이어진다.
- 운영 빌드는 Turnstile 사이트 키를 새 빌드 인자로 받을 수 있게 되지만, 값이 없으면 이전과 같이 위젯 로드 실패로 동작한다.
- 로컬 데모는 외부 `challenges.cloudflare.com` 스크립트를 필요로 한다(테스트 위젯 자체가 Cloudflare에서 내려온다).

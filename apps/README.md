# apps/

화면 앱이 들어갈 자리다. 팬 웹(`web`), 파트너 콘솔(`partner`), 현장 스캐너(`scanner`), 관제 콘솔 호스트(`console-host`)와 관제 원격 위젯(`widgets/queue`, `widgets/purchase`)을 둔다.

- 무엇을 어느 팀이 맡는지: [docs/architecture.md](../docs/architecture.md) §10, 앱 구조: [docs/frontend.md](../docs/frontend.md) §2
- 지금 있는 것(2026-10-31, ADR-0170): 앱 여섯과 위젯 둘의 골격, 디자인 캔버스를 옮긴 69개 화면(목업 데이터). 데이터 연결은 각 화면의 wbs 단계에서 한다.

## 띄워 보기

뿌리에서 `pnpm install` 뒤 앱 하나씩 띄운다. 앱마다 `/preview`에 화면·상태 목록이 있다(개발 서버에서만). 상태는 주소의 `?state=`(디자인 캔버스 보드의 상태 이름), 다크는 `?theme=dark`, 콘솔 역할은 `?role=`로 고른다.

| 앱 | 명령 | 주소 |
| --- | --- | --- |
| 소비자 웹 | `pnpm --filter @peaket/web dev` | http://localhost:3000/preview |
| 파트너 콘솔 | `pnpm --filter @peaket/partner dev` | http://localhost:3001/preview |
| 관제 콘솔 | `pnpm --filter @peaket/console-host dev` | http://localhost:3002/preview |
| 스캐너 | `pnpm --filter @peaket/scanner dev` | http://localhost:3003/preview |
| 대기실 경량 페이지 | `pnpm --filter @peaket/queue-room dev` | http://localhost:3004/preview |

파트너 개발 서버는 판매 정책 규칙을 `packages/validation`의 빌드 결과(`dist`)로 읽는다. 처음 띄우기 전과 그 패키지를 고친 뒤에 `pnpm exec turbo run build --filter=@peaket/validation`을 돌린다. 없으면 판매 정책 화면이 열리지 않는다.

## 한 명령으로 시연하기(소비자 웹, ADR-0461)

서버나 Docker 없이 소비자 웹을 눌러 보며 확인하는 환경이다. 운영·CI에서는 쓰지 않는다.

```bash
pnpm --filter @peaket/web demo      # http://localhost:3000
```

- **자료**: 공연 34개·공연장 8곳·굿즈 22개와 후기·알림이 들어 있다. 날짜는 모두 '오늘'에서 세므로 언제 띄워도 오픈 예정·판매 중·매진이 함께 보인다. 자료는 `apps/web/scripts/mock-api/demo-catalog.mjs`, 그림은 `tools/local/demo-assets/build.mjs`가 공개 도메인(CC0) 사진과 자료로 그린다. 저장은 메모리에만 하므로 다시 띄우면 처음으로 돌아간다.
- **로그인**: 버튼을 누르면 모의 로그인 제공자를 거쳐 실제와 같은 길로 로그인된다. 새 계정은 가입 완료 화면부터 시작한다.
- **휴대폰 본인확인**: 모의 본인확인기관 창이 뜬다. [본인확인 완료]·[취소]·[실패]·[기관 장애]를 골라 네 가지 결과를 볼 수 있다.
- **결제**: 돈이 오가지 않는 모의 결제창이다. 티켓을 이미 가진 계정이라 '티켓 보유자 전용' 굿즈도 살 수 있다(레드존 백스테이지 목걸이).
- **실제 소셜 로그인**: `apps/web/social.env.example`을 `apps/web/.env.social.local`로 복사해 카카오·네이버·구글 가운데 시험할 곳의 클라이언트 ID와 비밀 값을 적고 다시 띄운다(이 파일은 커밋되지 않는다). 적은 곳만 실제 주소로 간다. 제공자 개발자 콘솔에는 돌아올 주소 `http://localhost:3000/login/callback/{kakao|naver|google}`를 등록한다.
- **언어**: 바닥글에서 바꾼다. 접속 위치에 따른 첫 언어는 `PEAKET_DEV_VIEWER_COUNTRY=JP`처럼 나라를 주고 띄운 뒤 시크릿 창으로 연다.
- **안 되는 것**: 티켓 양도 보내고 받기, 굿즈 주문 취소·반품, 환불 계좌 입력은 가짜 API에 없어 오류가 난다.

## 계약 모양 가짜 API로 화면 띄워 보기(ADR-0199, BUILD_ORDER HOT-300)

서버가 아직 없는 화면(홈 등)은 고정 자료를 내는 가짜 API로 띄운다. 운영·CI에서는 쓰지 않는다.

1. 가짜 API: `PEAKET_WEB_ORIGIN=http://localhost:3000 pnpm --filter @peaket/web mock-api`(127.0.0.1:4010).
2. 소비자 웹: `PEAKET_ENV=local PEAKET_API_ORIGIN=http://127.0.0.1:4010 NEXT_PUBLIC_API_ORIGIN=http://127.0.0.1:4010 PEAKET_DEV_STATIC_ORIGIN=http://127.0.0.1:4010 NEXT_PUBLIC_PEAKET_PG_SIMULATOR=1 PEAKET_PG_SIM_URL=http://127.0.0.1:4010 PEAKET_PG_SIM_SECRET_KEY=demo PEAKET_CSP_ORIGINS='{"api":"http://127.0.0.1:4010","img":"http://127.0.0.1:4010"}' pnpm --filter @peaket/web dev`.
3. 화면 상태 바꾸기: `http://127.0.0.1:4010/__mock/state?home=empty|normal&fan=member|unverified|pending|closing|guest&detail=normal|suspended&verify=popup|redirect|down`. `fan`은 팬 계정 요약(`GET /v1/identity/me`, ADR-0202)과 팬 경로를 바꾼다: member 본인확인 완료, unverified 본인확인 전, pending 가입 완료 화면 전, guest 비로그인(401). 셸 머리와 공연 상세 예매 버튼이 이것을 따른다. 홈 피드는 서버 캐시(60초) 뒤에 바뀐다. 공연 상세(`/v1/events/{eventId}`)는 고정 자료 카드의 모든 회차를 답하고, `detail=suspended`면 410 `event-suspended`다(ADR-0200). 찜 목록은 `productionIds`로 고를 수 있고 찜 저장·해제가 띄운 동안 남는다. 후기 요약(`…/review-summary`)도 낸다(HOT-311). 공연 상세 화면은 `http://localhost:3000/events/0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01`처럼 고정 자료의 회차 ID로 연다. 개발 서버는 앞 서버가 없어 404·410 화면도 200으로 나간다(ADR-0201 결정 4).
   - 입장용 휴대폰 등록(월렛 SCR-013, ADR-0336): 월렛은 팬 API 주소가 있으면 늘 `POST /v1/tickets/{ticketId}/device-keys`를 부르고, 가짜 API가 받은 공개키의 keyId를 계산해 201로 답한다(같은 키는 바꾸지 않고 201, 다른 키는 403 `reissue-required`). `deviceKey=normal|mismatch|down|reauth|reissue|booth|not-found|invalid`로 응답을 바꾸고(다른 keyId 201·503·403·403·403·404·422), `deviceKeyReset=1`로 등록한 키를 잊는다(`apps/web/scripts/mock-api/tickets/handlers.ts`).
4. 휴대폰 본인확인 기관 창(SCR-006): 정본의 모의 기관을 `PEAKET_ENV=local PEAKET_TEST_VERIFICATION_RETURN_URL=http://localhost:3000/verify/return node services/identity-svc/scripts/mock-idv.mjs 4020`으로 띄운다. 가짜 API의 본인확인 경로(`/v1/identity/verifications*`)가 그 창 주소(`PEAKET_TEST_VERIFICATION_URL`, 기본 `http://127.0.0.1:4020/verify`)를 주고, 돌아온 결과 값을 identity-svc 시험 어댑터와 같은 규칙(서명·건 ID·10분)으로 읽어 계정 요약을 바꾼다. `verify=popup|redirect`는 기관 창 방식, `down`은 시작부터 기관 장애(503)다. 모의 기관에서 이름표를 `duplicate`로 하면 '다른 계정의 본인'(409)이다(가짜 API만의 흉내). 나머지는 identity-svc와 같다: 생년월일이 만 14세 미만이면 403 `under-14`이고 계정은 정리 중(`fan=closing`, 세션은 살아 있고 다시 시작하면 403)이 된다. `fan=member`의 기록 이름표는 `tester-1`이라 다시 본인확인(REVERIFY)은 그 이름표일 때만 VERIFIED다. 확정한 건은 1일 동안 같은 결과를 준다. 개발 서버 CSP는 보고 모드라 `PEAKET_CSP_ORIGINS`에 `"identity":"http://127.0.0.1:4020"`을 더하면 기관 양식 보고가 쌓이지 않는다.
5. 대기실(SCR-007·008·018, ADR-0207·0208): 대기실 개발 서버(`pnpm --filter @peaket/queue-room dev`, localhost:3004)는 가짜 API를 대기열·대기열 파일·팬 API 출처로 쓴다(빌드 때는 `VITE_PEAKET_QUEUE_ORIGIN`·`VITE_PEAKET_QUEUE_FILES_ORIGIN`·`VITE_PEAKET_API_ORIGIN`). 사전 검증 토큰은 공연 상세가 쓴다(HOT-342 ①, 아래 '공연 상세 → 대기실'). 대기실만 따로 볼 때는 대기실 출처에서 `localStorage.setItem('peaket.queue.<회차 ID>', JSON.stringify({preverifyToken: 'pv-local', preverifyIssuedAt: Date.now(), savedAt: Date.now()}))`로 두고 `/queue/<회차 ID>`를 연다(시각 칸은 정수). 대기열 상태는 `queue=on-sale|paused|all-held|sold-out|ended`, 진입은 `queueEntry=normal|batching|busy|down|other-device|already-admitted|not-open|preverify-invalid|sold-out|ended|verify`, 입장 확정은 `queueAdmit=normal|soon|verifying|restricted|unauthorized|duplicate|expired|expired-final|removed|sold-out|ended|down`, 처음 앞 인원 `queueAhead`, 1초에 지나는 번호 `queueRate`, 빠진 번호 `queueRemoved`, 운영 공지 `queueBanner`, 남은 좌석 `queueSeats`(구매 어려움), 처음부터 다시 `queueReset=1`이다.
   - 로비(SCR-007, ADR-0208): `queueOpenIn=<초>`가 그 순간부터 센 오픈 시각으로 공연 공개 요약의 `openAt`을 바꾼다(로비 개방은 10분 전, 빈 값이면 고정 자료 일정). 저장소에 값 없이 `/queue/<회차 ID>`를 열면 로비 참가로 간다. 참가는 `queueLobby=normal|verify|other-device|identity|human-fail|busy|down|unauthorized`, 셔플 결과 파일은 `queueShuffle=normal|late|never|missing`(missing은 내 참가 토큰이 목록에 없다)이다. 사람 확인 도구는 띄우지 않는다(ADR-0590).
   - 공연 공개 요약은 브라우저가 300초 캐시한다. `queueOpenIn`을 바꾼 뒤에는 대기실 출처에서 `fetch('http://127.0.0.1:4010/v1/events/<회차 ID>', {cache: 'reload', credentials: 'omit'})`로 캐시를 바꾸거나 5분 기다린다.
   - 로그아웃은 대기실 개발 서버가 `/logout`을 흉내 낸다(같은 출처 POST만 303으로 웹 홈).
   - 공연 상세 → 대기실(ADR-0211): 소비자 웹 개발 서버가 대기실 경로(`/queue/{id}`·`/shop/{id}/queue`)와 `/_q/*`를 대기실 개발 서버로 넘겨 같은 출처로 흉내 낸다(넘길 곳 `PEAKET_DEV_QUEUE_ROOM_ORIGIN`, 기본 `http://localhost:3004`). 그래서 두 서버를 함께 띄우고 `http://localhost:3000/events/<회차 ID>`에서 [대기열 들어가기]를 누르면 사전 검증 뒤 3000의 `/queue/<회차 ID>`로 간다. 소비자 웹은 위 2번 환경값에 `NEXT_PUBLIC_QUEUE_ORIGIN=http://127.0.0.1:4010 NEXT_PUBLIC_QUEUE_FILES_ORIGIN=http://127.0.0.1:4010`을 더하고, `PEAKET_CSP_ORIGINS`에 `"queue":"http://127.0.0.1:4010","queueFiles":"http://127.0.0.1:4010"`을 더한다. 사전 검증은 `queuePreverify=normal|identity|not-found|down|unauthorized`(down은 회차마다 한 번 503). 사람 확인 도구는 추가 검증 화면에서 동의한 뒤에만 뜨고, 개발 서버는 흉내를 쓴다(주소에 `?hc=fail`이면 실패).
6. 고정 자료(`apps/web/scripts/mock-api/fixtures/cards.json`)가 계약 Zod를 지나는지는 `pnpm --filter @peaket/web test`가 본다. 계약을 바꾸면 고정 자료도 고친다.
7. 가짜 API에 경로를 더하거나 고칠 때는 `apps/web/scripts/mock-api/<기능>/`에 MSW 처리기로 쓴다. 본보기는 `tickets/`이고 규칙은 ADR-0634다. 기능을 잇는 곳은 `server.ts`다. 화면 검사(Playwright)가 요청을 가로채 답할 때는 `tools/web-checks/mocks/`의 연결부와 공용 대역을 쓴다.

| 환경값 | 뜻 |
| --- | --- |
| `PEAKET_API_ORIGIN` | 앱 서버가 공개 API(홈 피드 등)를 빌드·ISR 때 부르는 주소. 없으면 부르지 않고 빈 피드로 그린다 |
| `NEXT_PUBLIC_API_ORIGIN` | 브라우저가 개인 값(로그인·본인확인 상태, 찜·알림)을 부르는 팬 API 주소. 개발 서버에서 없으면 비로그인처럼 둔다 |
| `PEAKET_DEV_STATIC_ORIGIN` | 개발 서버에서만: 같은 출처 정적 파일(좌석맵 파일)을 넘길 곳 |
| `NEXT_PUBLIC_PARTNER_API_ORIGIN` | 파트너 콘솔이 공연 등록·공연장과 아티스트 찾기를 부르는 파트너 API 주소(개발 서버에서 없으면 비워 둔다, 가짜 API 주소를 넣으면 위저드를 끝까지 볼 수 있다, ADR-0245) |
| `PEAKET_CONSOLE_TURNSTILE_SITEKEY` | 관제 콘솔 로그인의 사람 확인 공개 사이트 키(webpack 빌드 값). 개발 서버는 비워 두면 흉내 창을 쓴다 |
| `NEXT_PUBLIC_PEAKET_TURNSTILE_SITEKEY` | 사람 확인(Cloudflare Turnstile)의 공개 사이트 키. 소비자 웹과 파트너 콘솔이 같은 이름을 쓴다. 개발 서버는 이 값과 상관없이 흉내 창을 쓰므로 비워 둔다. 파트너 로그인과 팬 웹 추가 검증의 흉내 토큰은 로컬 흉내 검증 서버(`tools/local/mock-siteverify.mjs`)와 짝이다(ADR-0519) |
| `NEXT_PUBLIC_PEAKET_HUMAN_CHECK` | `turnstile`이면 개발 서버에서도 흉내 대신 실제 사람 확인 창을 싣는다(사이트 키가 있어야 한다). 운영 빌드는 이 값을 보지 않는다 |
| `NEXT_PUBLIC_QUEUE_ORIGIN`·`NEXT_PUBLIC_QUEUE_FILES_ORIGIN` | 브라우저 api-client가 함께 담는 대기열 API·파일 출처(개발 서버에서 없으면 비워 둔다) |
| `PEAKET_CSP_ORIGINS` | CSP 자리 출처 바꾸기(JSON). 이미지 파생본 출처는 `img`(운영 기본 `https://img.peaket.example` [가정]) |
| `NEXT_PUBLIC_PEAKET_VAPID_PUBLIC_KEY` | 웹 푸시 구독에 쓰는 VAPID 공개키(base64url 비압축 P-256 점, 공개 빌드 값, ADR-0363 결정 7). core-svc의 `PEAKET_VAPID_PUBLIC_KEY`와 같은 값이다. local·ci는 core-svc 고정 시험 키 `BPRK55IiAXYr6CC6I2ZUWyTZHxynq9qTIcpa74BEWw1K3HrMx_LNzk5VudZTbzxH3KArrpOSG5RZ6nhphlvXgpI`(core-svc `notify/adapters/config.ts` `localVapidKey`)를 넣는다. 없거나 틀린 꼴이면 웹 푸시를 켜지 않고 "이메일로 알려 드립니다"를 보인다 |
| `VITE_PEAKET_VAPID_PUBLIC_KEY` | 대기실의 차례 임박 웹 푸시 구독에 쓰는 공개키. 위 `NEXT_PUBLIC_PEAKET_VAPID_PUBLIC_KEY`와 같은 값이다. 없으면 차례 알림은 탭 안 알림만 쓴다(ADR-0533) |
| `NEXT_PUBLIC_STATUS_PAGE_URL` | 피켓 밖에 두는 공개 상태 페이지의 주소(ADR-0032). 없으면 '판매 일시 중단' 안내(SCR-059)가 '복구 소식 보기' 링크를 그리지 않는다 |
| `PEAKET_WALLET_SW_MODE` | 웹 앱 서버 실행 값(빌드 값이 아니다). `kill`이면 `/my/tickets/sw.js`가 빌드 때 함께 묶은 월렛 킬 스위치 워커를 낸다(RB-23, ADR-0363 결정 6). 없으면 보통 워커 |

## 소셜 로그인을 로컬에서 돌려 보기(BUILD_ORDER PRF-020)

실제 제공자 앱 등록 없이 모의 OIDC 제공자로 한다(docs/features/identity.md §2 '웹 앱 서버 경로', §12.1 '대역').

1. identity DB(PostgreSQL 18)를 띄우고 `PEAKET_DATABASE_URL=… pnpm --filter @peaket/identity-svc migrate`.
2. 팬 토큰 키(ES256 JWK, `kid` 포함)를 하나 만들어 identity-svc에 개인 JWK를 `PEAKET_FAN_TOKEN_KEY`로 준다. 웹은 identity-svc의 공개키 묶음 주소를 읽는다(아래 표). 두 쪽의 `PEAKET_TOKEN_ISSUER`는 같은 값이다.
3. identity-svc: `PEAKET_ENV=local PEAKET_DATABASE_URL=… PEAKET_FAN_TOKEN_KEY=… PEAKET_TOKEN_ISSUER=… pnpm --filter @peaket/identity-svc start`(업무 gRPC 포트 `PEAKET_GRPC_PORT`, 기본 50051).
4. 모의 제공자: `node apps/web/scripts/mock-oidc.mjs 18900` → 제공자마다 발급자 주소와 시험 클라이언트 ID·시크릿을 출력한다.
5. 소비자 웹(`next build` 뒤 `next start`, 또는 `dev`)에 넣는 값:

| 환경 변수 | 값 |
| --- | --- |
| `PEAKET_ENV` | `local`(모의 제공자 주소와 http를 이때만 받는다) |
| `PEAKET_WEB_ORIGIN` | 브라우저가 여는 출처(예: `http://localhost:3000`) |
| `PEAKET_WEB_AUTH_SECRET` | 32바이트 난수 base64(진행 쿠키·멱등 키·재인증 결과 쿠키 키를 여기서 나눈다) |
| `PEAKET_WEB_AUTH_SECRET_PREVIOUS` | 비밀을 바꾼 직후에만: 옛 비밀(쿠키 수명 10분 동안 옛 쿠키를 여는 데만 쓴다) |
| `PEAKET_OIDC_KAKAO_CLIENT_ID`·`_CLIENT_SECRET`·`_ISSUER` | 모의 제공자가 출력한 값. 네이버·구글은 `NAVER`·`GOOGLE`. 설정한 제공자만 로그인할 수 있다 |
| `PEAKET_IDENTITY_GRPC` | identity-svc 업무 gRPC 주소(예: `127.0.0.1:50051`) |
| `PEAKET_FAN_TOKEN_JWKS_URL`·`PEAKET_TOKEN_ISSUER` | identity-svc 공개키 묶음 주소(`http://<identity 앱 포트>/internal/jwks/fan.json`)와 발급자. 주소 대신 2번의 공개 JWKS를 `PEAKET_FAN_TOKEN_JWKS`로 줄 수도 있다 |
| `PEAKET_COOKIE_DOMAIN` | 비운다(운영은 `peaket.example`) |

로그인 화면은 `/login`(SCR-004)이다. 기본 상태(`?state=` 없음)에서 버튼이 로그인 시작 폼이다.

## 휴대폰 본인확인을 로컬에서 돌려 보기(BUILD_ORDER BOT-010)

실제 본인확인기관 없이 모의 기관으로 기관 창 흐름 전체(팝업·페이지 이동·POST 본문 복귀·쿼리 복귀)를 돌린다(docs/features/identity.md §5 '모의 기관과 기관 창 흐름', I-T45). 위 '소셜 로그인을 로컬에서 돌려 보기'의 스택에 셋을 더한다.

1. 모의 기관: `PEAKET_ENV=local PEAKET_TEST_VERIFICATION_RETURN_URL=<웹 출처>/verify/return node services/identity-svc/scripts/mock-idv.mjs 18920`. 비밀은 identity-svc와 같은 `PEAKET_TEST_VERIFICATION_SECRET`(base64)이고, 없으면 둘 다 개발용 값을 쓴다. demo(로컬 kind 데모 오버레이)도 같은 모의 기관을 `PEAKET_ENV=demo`로 띄운다. demo는 비밀이 없으면 둘 다 시작하지 않는다(2026-11-05, BOT-010이 넘긴 것).
2. identity-svc에 더하는 값: `PEAKET_VERIFICATION_PROVIDER=test`, `PEAKET_TEST_VERIFICATION_URL=http://127.0.0.1:18920/verify`, `PEAKET_CI_HMAC_KEY`(판 1, 판이 여럿이면 `PEAKET_CI_HMAC_KEYS`에 JSON `{"판": base64}`)·`PEAKET_PID_HMAC_KEY`(base64 32바이트. KMS로 하려면 `PEAKET_CI_HMAC_KMS_KEYS`·`PEAKET_PID_HMAC_KMS_KEY`와 moto 주소 `PEAKET_KMS_ENDPOINT`), 페이지 이동 방식 기관을 흉내 내려면 `PEAKET_TEST_VERIFICATION_MODE=REDIRECT`.
3. 게이트웨이 대역(로컬에는 gw-fan이 없다): `PEAKET_ENV=local PEAKET_IDENTITY_HTTP=http://127.0.0.1:<identity 앱 포트> PEAKET_WEB_ORIGIN=<웹 출처> PEAKET_FAN_TOKEN_JWKS_URL=http://127.0.0.1:<identity 앱 포트>/internal/jwks/fan.json PEAKET_TOKEN_ISSUER=<발급자> node apps/web/scripts/local-fan-gateway.mjs 18930`. 월렛 등록(`POST /v1/tickets/{ticketId}/device-keys`)을 ticket-svc로, 웹 푸시 구독(`/v1/push-subscriptions`)을 core-svc로 넘기려면 `PEAKET_TICKET_HTTP=http://127.0.0.1:<ticket-svc 앱 포트>`·`PEAKET_CORE_HTTP=http://127.0.0.1:<core-svc 앱 포트>`를 더한다(ADR-0363).
4. 소비자 웹은 빌드할 때 `NEXT_PUBLIC_API_ORIGIN=http://localhost:18930`을 준다. 쿠키가 `localhost` 이름에 붙으므로 `127.0.0.1`이 아니라 `localhost`로 적는다. 이 값이 없으면 개발 서버의 본인확인 버튼은 퍼블리싱용 시험 창을 연다.

로그인한 뒤 공연 상세(`/events/evt-lumen-1025`)에서 [휴대폰 본인확인]을 누르면 모의 기관 창이 열린다. 이름표가 같으면 같은 사람이라, 다른 계정에서 같은 이름표로 하면 '다른 계정의 본인'이 나온다.

## 관제 콘솔을 실제 ops-svc에 붙여 띄우기(OPS-340, ADR-0360)

관제 콘솔은 Module Federation 호스트와 원격 둘(대기열 `widgets/queue`, 구매 `widgets/purchase`)이다. `pnpm --filter @peaket/console-host build`가 `dist/`(호스트), `dist/remotes/<이름>/<sha>/remoteEntry.js`(원격마다 한 파일)와 원격 목록 `dist/remotes.json`(이름·sha·정식 주소·sha384 무결성 값·계약 판, `scripts/remotes-manifest.mjs`)을 함께 만든다. 호스트는 그 목록을 읽어 무결성 값이 맞는 원격만 실행한다(F-03-2 OPS-350, ADR-0361). 원격 하나만 다시 빌드하려면 `pnpm --filter @peaket/console-host exec webpack --mode production --config-name remote-<이름>` 뒤 `node apps/console-host/scripts/remotes-manifest.mjs`(목록 다시 쓰기, `--remote <이름> --check`는 한 파일·80KB·사본 검사와 목록 조각)다. 경로의 sha는 `PEAKET_REMOTE_SHA`·`GITHUB_SHA`·커밋(원격 폴더에 커밋 안 한 변경이 없을 때)·원천 내용 해시 차례로 고른다. 개발 서버는 `/remotes.json`을 메모리 원격으로 그 순간 계산한다. `PEAKET_CONSOLE_BUILD=single`이면 원격 없이 한 앱(기준선, FE-T29)으로 빌드한다. 대시보드(`/dashboard?event=<회차 UUID>`)의 '입장 비율·빈자리'·'결제사'와 명령 화면(`/commands`)은 `?state=`가 없으면 실제 값 화면이다.

1. ops-svc를 띄운다(PostgreSQL·identity-svc 필요, `services/ops-svc/src/main.ts`). 위젯 값을 보려면 `PEAKET_PROMETHEUS_URL`(클러스터 안 Prometheus 주소)을 준다. 없으면 두 위젯은 '받지 못함'이다.
2. 콘솔을 같은 출처로 붙인다(local·ci 전용 넘김, `apps/console-host/scripts/ops-proxy.mjs`). 바깥 요청의 신원 머리는 지우고, `PEAKET_OPS_DEV_IDENTITY=<관리 계정 UUID>:<세션 UUID>`를 주면 그 신원 머리를 싣는다(gw-ops의 JWT → 머리 바꾸기 대역, ops-svc가 identity에 역할을 묻는다).
   - 로그인·재인증까지 실제로 하려면(명령 화면의 위험 명령, F-03-4) identity-svc도 띄우고 `PEAKET_IDENTITY_PROXY_TARGET=http://127.0.0.1:<identity-svc PORT>`를 더한다. 그러면 gw-ops 라우트(`deploy/gateways/routes/gw-ops.yaml`)처럼 `/v1/ops/auth/*`는 identity-svc로, `GET /v1/ops/auth/sessions/me`만 ops-svc로 간다. 토큰 경로는 쿠키 `__Host-peaket_ops_at`(또는 `Authorization: Bearer`)의 관리 액세스 토큰을 identity-svc 공개키 묶음(`/internal/jwks/admin.json`)으로 확인해 신원 머리로 바꾸고, 토큰이 없거나 틀리면 gw-ops처럼 401이다(`PEAKET_OPS_DEV_IDENTITY`가 있으면 토큰 없는 요청에만 그 신원을 쓴다). 발급자는 `PEAKET_IDENTITY_ISSUER`(identity-svc의 `PEAKET_TOKEN_ISSUER`와 같은 값, 기본 `https://identity.peaket.example`)다. 관리 계정 둘(commander·operator)·패스키를 넣는 법은 `docs/review/plans/F-03-4.md` '무대 길잡이'에 있다.
   - 개발 서버: `PEAKET_ENV=local PEAKET_OPS_API_ORIGIN=http://localhost:3002 PEAKET_OPS_PROXY_TARGET=http://127.0.0.1:<ops-svc PORT> PEAKET_OPS_DEV_IDENTITY=… pnpm --filter @peaket/console-host dev`(헤더는 묶음 C·Trusted Types 보고 모드)
   - 미리보기 서버(운영 빌드, 묶음 C 막는 모드): `PEAKET_OPS_API_ORIGIN=http://localhost:4173 pnpm --filter @peaket/console-host build` 뒤 같은 환경값으로 `pnpm --filter @peaket/console-host preview`(http://localhost:4173)
   - 데모 빌드(면접 시연 묶음만): 빌드 명령 앞에 `PEAKET_CONSOLE_DEMO=1`을 더한다. 정확히 `1`일 때만 데모 빌드(정의 `__CONSOLE_DEMO__`, `src/shared/lib/demo-build.ts`)이고, 법정 조치 화면이 본인 이상 건의 '자기 점검(시연)' 자리를 연다(종결은 데모 모드 ops-svc만 받는다). 운영 빌드에는 넣지 않는다(F-03-7-close)
   - 두 사람 승인 시연(ADR-0095·0726): 데모 빌드의 명령 상세에는 승인을 기다리는 동안 '데모 · 두 사람 승인' 막대가 있다. `node tools/local/demo-approver.mjs --server-root <로컬 서버를 켠 폴더>`를 켜고, 콘솔을 `PEAKET_CONSOLE_DEMO=1 PEAKET_DEMO_APPROVER_TARGET=http://127.0.0.1:4020`과 함께 띄운다. 도우미는 두 번째 총괄 책임자로 로그인해 보통의 승인 API를 부른다. 도우미 없이 다른 브라우저 창에서 직접 승인해도 된다
3. 흐름은 탭마다 늘 여는 흐름(`/v1/ops/live`) 하나와 위젯 흐름(`/v1/ops/events/{eventId}/live`) 하나다. 개발 도구 네트워크 탭에서 두 요청이 열려 있고 콘솔에 CSP·Trusted Types 보고가 없는지 본다. 브라우저 탭을 30초 넘게 숨기면 위젯 흐름만 닫히고, 다시 보이면 위젯 조회(최근 15분)를 한 번 받은 뒤 위젯 흐름을 다시 연다(OPS-360).

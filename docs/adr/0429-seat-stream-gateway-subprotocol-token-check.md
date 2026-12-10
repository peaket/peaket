# ADR-0429: 좌석 델타 WebSocket의 게이트웨이 확인은 공통 Lua가 하위 프로토콜의 입장 토큰을 보고, 회차 대조는 realtime-gw에 둔다

- **상태**: 채택(2026-12-04, 추천 적용, F-09-9 계획 [docs/review/plans/F-09-9.md](../review/plans/F-09-9.md), BUILD_ORDER HOT-415). Envoy Gateway v1.10.0 위에서 되는지는 로컬 kind 시험 S-T44가 잰다. 안 되면 아래 '되돌릴 조건'대로 realtime-gw 확인만으로 두고 정본 문구를 고친다(HOT-415 단계 줄).
- **관련**: [ADR-0079](0079-frontend-radio-detailed-design.md) 결정 10(하위 프로토콜로 토큰을 보낸다), [ADR-0240](0240-seat-connection-in-worker-handshake-rejection-probe.md)('확인하지 못한 것'), [ADR-0288](0288-admission-token-jwks-gateway-lua-check-periodic-read.md)(게이트웨이 입장 토큰 확인은 공통 Lua), [ADR-0296](0296-realtime-gw-first-build-own-token-check-section-count-from-layout-file.md) 결정 2(realtime-gw가 스스로 확인하고 게이트웨이는 첫 방어선), [ADR-0297](0297-realtime-gw-review-fixes-subscription-owner-connection-caps-ping.md) 결정 3·8, [docs/infra.md](../infra.md) §4.1 '입장 토큰 확인'·'경로별 시간 상한'·'게이트웨이 차단 상한', [docs/features/seat-hold.md](../features/seat-hold.md) §7, [docs/frontend.md](../frontend.md) §4.4.1, [docs/security/authz-matrix.md](../security/authz-matrix.md) '구매 경로'
- **관련 ID**: HOT-415, S-T44, ASVS v5.0.0-4.4.2, v5.0.0-4.4.3

## 맥락

- 정본은 '게이트웨이가 핸드셰이크에서 `Sec-WebSocket-Protocol`의 입장 토큰(서명·만료)과 `Origin`을 확인한다'고 적었지만, gw-fan에는 좌석 델타 경로 `/v1/events/{eventId}/seats/stream`의 라우트가 없다(지금은 남은 경로 404). realtime-gw는 같은 것을 스스로 확인한다(ADR-0296 결정 2).
- 구매 경로의 입장 토큰은 이미 공통 Lua가 본다(ADR-0288). v1.10의 `SecurityPolicy.jwt`는 제공자가 여럿이면 하나만 맞아도 통과라 팬 토큰과 입장 토큰을 함께 요구할 수 없기 때문이다. 하위 프로토콜 머리 값은 `peaket.seats.v1, peaket.auth.<토큰>`처럼 쉼표로 이은 목록이라 JWT 제공자의 머리 꺼내기(앞말 하나)로는 다루기 어렵다.
- 화면 계약은 '주소의 회차와 토큰 `event`가 다르면 맺은 뒤 4403 `bad event`'다(docs/frontend.md §4.4.1, seat-hold §7). 게이트웨이가 핸드셰이크에서 회차를 거절하면 브라우저에는 1006만 보여 그 계약이 사라진다.
- 좌석 델타 연결은 오래 열려 있다. 게이트웨이의 기본 요청 시간 상한(15초)과 차단 상한의 식(짧은 요청 기준)이 맞지 않는다(관제 SSE와 같은 사정, docs/infra.md §4.1 '길게 쥐는 라우트').
- openapi는 이 경로를 담지 않는다(WebSocket 계약은 docs/frontend.md §4.4.1). 라우트 생성기(`tools/ci/gateway-routes.mjs`)는 계약 작업이 없는 원천 규칙을 받지 않는다.

## 결정

1. **라우트는 손으로 둔다**: `deploy/gateways/gw-fan.yaml`에 HTTPRoute `gw-fan-seats-stream`을 둔다(이 파일 머리의 'openapi 밖 경로'). `api` 리스너, 경로 정규식 `/v1/events/[^/]+/seats/stream`, 메서드 `GET` 하나, 백엔드 `purchase` 네임스페이스 `realtime-gw` 8080, 요청 시간 상한 끔(`timeouts.request: 0s`), 다른 라우트와 같은 들어올 때 머리 고치기(`x-peaket-app: web`, `x-forwarded-for`, `x-peaket-browser-traceparent` 지우기)다. 이름표 `peaket.io/auth: token-buy`를 단다.
2. **팬 토큰과 `ticket:buy`는 `SecurityPolicy`가 본다**: 구매 경로와 같은 팬 JWT 제공자(쿠키 `__Secure-peaket_at`·Bearer)와 인가(기본 거절, `ticket:buy`만 허용)다. 교차 출처(CORS)와 출처 확인(csrf) 필터는 걸지 않는다(WebSocket 핸드셰이크는 `GET`이고 교차 출처 규칙을 받지 않는다).
3. **입장 토큰과 `Origin`은 공통 Lua가 본다**: 라우트를 겨눈 `EnvoyExtensionPolicy`가 공통 Lua 설정에 `admission: true`·`admissionIssuer`와 새 설정 `admissionFrom: subprotocol`·`wsOrigin`을 싣는다(라우트 정책이 게이트웨이 정책을 통째로 덮으므로 `originVerify`·`checkTyp`·`tokenCookie`·`tokenScheme`도 같이 싣는다). `wsOrigin`이 있으면 `Origin` 값이 정확히 하나이고 그 값과 글자 그대로 같아야 하며 아니면 403이다. `admissionFrom: subprotocol`이면 `X-Admission-Token` 대신 `Sec-WebSocket-Protocol` 값(머리가 여럿이면 모두)을 쉼표로 나누고 앞뒤 빈칸·탭을 뗀 목록에서 `peaket.auth.`로 시작하는 값이 정확히 하나여야 하고, 그 뒤의 글을 토큰으로 기존 차례 ①~⑧(docs/infra.md §4.1 '입장 토큰 확인')로 본다. 걸리면 구매 경로와 같은 401 `admission-token-invalid`다. 차례는 `Origin`(403) → 팬 토큰 `typ`(401) → 입장 토큰(401)이다.
4. **회차 대조(⑨)는 게이트웨이가 하지 않는다**: `admissionFrom: subprotocol`이면 ⑨를 건너뛴다. 회차가 다른 토큰은 realtime-gw가 맺은 뒤 4403 `bad event`로 닫는다(화면 계약 그대로).
5. **길게 쥐는 라우트**: 그 라우트를 겨눈 `BackendTrafficPolicy` `gw-fan-long-hold`(`mergeType: StrategicMerge`)가 차단 상한 셋을 65,536 [가정]으로 올린다(관제 SSE의 `gw-ops-long-hold`와 같은 까닭과 값). 연결 수 덜어 내기는 realtime-gw의 파드 상한(503, ADR-0297 결정 3)이 맡는다.
6. **토큰은 남기지 않는다**: 게이트웨이 접근 로그는 정한 칸만 쓰는 JSON이라 `Sec-WebSocket-Protocol`이 실리지 않는다. 접근 로그 형식과 추적 설정에 그 머리를 더하지 않는다. 토큰은 바꾸지 않고 realtime-gw로 넘긴다(realtime-gw가 다시 확인한다).
7. **계정 전체 연결 상한**: ADR-0297 결정 3이 게이트웨이 몫으로 적은 '계정 전체의 연결 상한'은 이 결정에 넣지 않는다. Envoy는 계정별 동시 연결 수를 세는 내장 장치가 없고 값도 정본에 없다(F-09-9 계획 '감독에게').

## 검토한 다른 안

| 안 | 고르지 않은 까닭 |
| --- | --- |
| `SecurityPolicy.jwt` 제공자 하나 더(머리 `Sec-WebSocket-Protocol`, 앞말 `peaket.auth.`) | v1.10은 제공자 여럿 가운데 하나만 맞아도 통과라 팬 토큰과 함께 요구할 수 없다(ADR-0288과 같은 사정). 머리 값이 쉼표 목록이라 앞말 꺼내기가 맞는지도 판마다 다르다 [가정] |
| 외부 인가 서버(`extAuth`) | 새 서비스와 핸드셰이크마다 왕복 하나가 는다. 이미 kind에서 확인한 공통 Lua 서명 확인(ADR-0288)으로 된다 |
| 게이트웨이도 회차를 대조(⑨) | 거절이 1006으로만 보여 4403 `bad event` 화면 계약(대기실로 돌아감)이 사라진다 |
| 게이트웨이 확인 없이 realtime-gw만 | 정본의 첫 방어선과 `ticket:buy` 확인(authz-matrix)이 빠진다. kind에서 안 될 때의 되돌림으로만 남긴다 |

## 결과

- 좋은 점: 토큰 없는·서명 틀린·만료된 핸드셰이크와 허용 밖 출처, `ticket:buy` 없는 계정이 realtime-gw 앞에서 막힌다. 공통 Lua의 서명 확인 코드를 그대로 쓴다.
- 비용: 공통 Lua에 설정 둘이 는다. 라우트가 생성 파일 밖에 하나 더 있다.
- 되돌릴 조건: kind에서 업그레이드 요청이 101로 넘어가지 않거나 Lua가 그 요청의 머리를 읽지 못하면, 이 라우트에서 Lua 입장 토큰 확인을 빼고 realtime-gw 확인만 두며 seat-hold §7·frontend §4.4.1·authz-matrix 문구를 그에 맞게 고친다.
- 남는 한계: 오래 열린 연결의 유휴 시간 상한(Envoy 기본 스트림 유휴 5분 [가정])은 15초 하트비트로 넘지 않는다고 보고 따로 걸지 않는다. 오래 연 연결의 실측은 S-T12·K4 몫이다.

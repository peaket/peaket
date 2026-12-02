# 브라우저 확인: F-07-4 T2 SCR-048 판매 중지·재개

- 날짜: 2026-12-02 (KST)
- 무대: 데모 kind `lane4-demo`. 관제 콘솔 `https://console.peaket.example:19444`, 파트너 콘솔 `https://partner.peaket.example:19443`, ops-api `ops-api.peaket.example:19444`
- 가지: `merge/freeze-all`(`5d950fbf7`). 확인 중 코드·계약은 고치지 않았다.
- 계정:
  - 요청: `second-commander`(`second@peaket.test`, commander, 표시 이름 `두 번째 commander`)
  - 승인: `sujin`(`sujin@peaket.test`, commander, 표시 이름 `수진`) — 요청자와 다른 commander
  - 파트너 결과 확인: `stella-admin`(`stella-admin@peaket.test`, partner_admin)
  - 권한 확인: `seoyeon`(viewer), `minho`(operator)
- 브라우저: `tools/web-checks`의 Playwright(Chromium) headless, 1440·1280 폭, `ignoreHTTPSErrors: true`, `--host-resolver-rules=MAP *.peaket.example 127.0.0.1`. ops-api·console 요청에는 `x-peaket-origin-verify`와 `cloudfront-viewer-address: 127.0.0.1:443`를 Playwright 라우트에서 붙였다(운영은 CloudFront가 붙이는 머리).
- 결과: **통과(정상 흐름)·발견 1건**. SCR-048에서 판매 중지·재개를 실제 ops-svc·core-svc·purchase-svc·queue-svc로 요청·승인해 `SUSPENDED` → `APPROVED`와 파트너 배지 `판매 중지` → `승인`을 확인했다. 다만 **회차가 2개 이상인 공연**은 재인증 토큰이 1회용이라 첫 요청의 둘째 회차가 403으로 실패하고, `남은 요청 이어서 보내기`로 다시 인증해야 한다(아래 발견 1).

## 어디서 누르는가

SCR-048은 **관제 콘솔**의 판매 승인 화면(`/sale-reviews/{productionId}`)이다. 파트너 콘솔에는 판매 중지·재개 단추가 없고, 파트너는 결과 배지만 본다. 그래서 판매 중지·재개 **요청**은 관제 콘솔에서 commander `second-commander`가, **승인**은 `/commands`에서 다른 commander `sujin`이 했다. 파트너 관리자 `stella-admin`은 같은 공연의 파트너 화면에서 `판매 중지`·`승인` 배지가 바뀌는지 보았다.

## 정상 흐름(가을 야외 페스티벌, 회차 1개)

공연 `01a235e7-5c01-7803-b882-41ecf61912a4`, 회차 `01a235e7-5c02-7ca4-9b85-d22b0d4b098a`(오픈 12/2 17:38 KST, 시작 12/5 17:37 KST). 회차가 하나라 재인증 토큰 1개로 요청 1건이 나간다.

| 단계 | 결과 | 근거 |
| --- | --- | --- |
| 중지 전 확인 패널 | 통과 | `승인`, `판매 중지 요청` 단추, `사유 코드와 사유를 적으면 요청자가 아닌 commander가 승인 업무에서 승인합니다.` |
| [판매 중지 요청] → 대화상자 | 통과 | 제목 `판매 중지를 요청합니다`, `중지할 회차 2026-12-02 17:38`, 사유 코드 4개(기본 `판매자 신원`), 사유 필수, 안내 `승인 전까지 공개와 판매는 계속됩니다.` |
| 재인증 | 통과 | `판매 중지 요청 전에 다시 인증합니다` — 비밀번호·인증 앱 6자리·등록한 패스키. `X-Reauth-Token`(act `OPS_COMMAND`)이 요청 머리로만 나갔다 |
| 요청 API | 통과 | `POST /v1/ops/commands` → **HTTP 201**, `state: PENDING_APPROVAL`, `type: SALE_STOP`, 명령 `54990f54-9f30-4a13-99f9-3bdae19cd11c`, 본문에 `params.eventId`·`reasonCode: SELLER_IDENTITY`·`suspensionRef`가 있고 회차별 `Idempotency-Key`가 붙었다 |
| 요청 직후 화면 | 통과 | `판매 중지 요청을 보냈습니다…`, `판매 중지 요청 1건을 보냈습니다. 승인 전까지 공개와 판매 상태는 그대로입니다.`, `판매 중지 승인을 기다립니다…`, 단추가 `판매 중지 요청이 이미 승인을 기다립니다.`로 잠김. 서버 `GET /v1/ops/sale-reviews/{id}`는 아직 `APPROVED` |
| 요청자 `/commands` | 통과 | 카드에 `승인 대기 · 남은 시간 9:55`, `요청자 본인은 승인할 수 없습니다`. 승인 단추가 없다 |
| 승인자 `/commands` | 통과 | 같은 명령을 골라 [승인] → 재인증 → `POST …/approvals` **HTTP 200**. 카드 최종 글은 `성공`(HTTP 집행 명령의 최종 상태 `SUCCEEDED`) |
| 집행 결과 | 통과 | `ops_command.state = SUCCEEDED`, `result = {"target":"purchase-svc+queue-svc+core-svc","eventIds":["01a235e7-5c02-7ca4-9b85-d22b0d4b098a"],"revision":1,"suspended":true}`. `GET /v1/ops/sale-reviews/{id}` → `SUSPENDED`, core `production.sale_review = SUSPENDED` |
| 파트너 화면(중지 뒤) | 통과 | 파트너 공연 상세 배지 `판매 중지`. 화면 위쪽 단계 줄은 `판매 승인 · 12/2(수) 승인` 그대로이고, 배지·상태가 중지로 바뀐다. 파트너 API `GET /v1/partner/productions/{id}` → `saleReview: SUSPENDED` |
| [판매 재개 요청] → 대화상자 | 통과 | 제목 `판매 재개를 요청합니다`, `다시 열 회차 2026-12-02 17:38`, 사유 필수. 경고 `오픈 시각이 지난 회차 1개는 서버가 열지 않을 수 있습니다`가 보였다(아래 발견 2) |
| 재개 요청 API | 통과 | `POST /v1/ops/commands` → **HTTP 201**, `PENDING_APPROVAL`, `type: SALE_RESUME`, 명령 `31b73e1b-625d-4798-bd05-77b27c14bce5` |
| 재개 요청 직후 화면 | 통과 | `판매 재개 요청 1건을 보냈습니다…`, `판매 재개 승인을 기다립니다…`, 단추가 `판매 재개 요청이 이미 승인을 기다립니다.`로 잠김. 빨간 `판매 중지` 배너는 승인 전까지 그대로 |
| 재개 승인 | 통과 | `sujin`이 `/commands`에서 [승인] → **HTTP 200**, `state: SUCCEEDED`. 카드 `성공` |
| 재개 결과 | 통과 | `GET /v1/ops/sale-reviews/{id}` → `APPROVED`, core `production.sale_review = APPROVED`. 파트너 화면 배지 `승인`, 파트너 API `saleReview: APPROVED` |
| 원상 복구 | 통과 | 공연은 원래 `APPROVED`·판매 중 상태로 돌아왔다. 감사 기록(`SALE_STOP`·`SALE_RESUME` SUCCEEDED)은 남겼다 |

### 관제 화면의 표시 상태

- 요청 직후 목록·배지는 `승인`이고, `중지 요청`이라는 별도 상태 배지는 없다. `판매 중지 승인을 기다립니다` 배너와 단추 잠금은 **화면 지역 상태**다. 서버 `suspensionApprovalPending`은 여전히 `false`였다.
- 승인 뒤에는 `SUSPENDED` 배지와 빨간 `판매 중지` 배너(`공개와 검색에서 빠졌고 새 판매가 막혔습니다. 이미 판매한 티켓은 유효하고, 정산 지급은 보류됩니다.`)가 보인다.
- 명령 카드의 최종 글은 `적용 확인`이 아니라 `성공`이다. `SALE_STOP`·`SALE_RESUME`은 HTTP 집행이라 `SUCCEEDED`로 끝나고, `적용 확인`은 `ACKED`(제어 gRPC 전파) 카드의 글이다. 이번 확인에서는 두 명령 모두 `SUCCEEDED`였다.
- 요청자 표시는 `e2a06478-211f-4174-9dd7-8c4c2ce0ec7e · commander`로, 표시 이름(`두 번째 commander`)이 아니라 계정 ID로 보였다. 데모 명령 상세의 `requestedBy.displayName`이 비어 있기 때문으로 보이며, 이번 기능의 판정 항목은 아니다.
- 파트너 상세의 회차별 `saleStatus`는 중지 전·중지 뒤·재개 뒤 모두 `null`이라 표의 `판매 상태` 열은 `—`다. 그래서 판매 중지·재개는 상단 `판매 중지`·`승인` 배지와 `saleReview` 값으로 판단했다. 회차별 판매 상태 원천이 비어 있는 것은 이 데모 무대의 데이터 틈이다.

## 발견 1(중간): 다회차 공연은 재인증 토큰 1회 사용으로 첫 요청이 부분 실패한다

LUMEN 콘서트 2026 서울(회차 2개)로 같은 흐름을 누르면:

1. `POST /v1/ops/commands` 1건째 → **201 PENDING_APPROVAL**(명령 `8de15018-…`).
2. 같은 재인증 토큰으로 2건째 → **403 `reauth-required`**. 콘솔 오류 `다시 인증이 필요합니다. 비밀번호와 인증 앱 코드로 다시 인증해 주세요.`
3. 화면은 대화상자를 닫지 않고 `이미 1/2건을 보냈습니다. 남은 회차는 같은 참조로 이어서 보냅니다.`와 `남은 요청 이어서 보내기` 단추를 보인다.
4. 그 단추로 **새 재인증**을 하면 2건째 → **201 PENDING_APPROVAL**(명령 `3eed791d-…`). `판매 중지 요청 2건을 보냈습니다`가 보인다.

원인은 코드에서 확인했다. `services/ops-svc/src/modules/payouts/adapters/jwks-approval-verifier.ts`가 재인증 `jti`를 `claim`으로 한 번만 쓰고, `apps/console-host/src/pages/sale-review/ui/ConnectedPage.tsx`의 `sendSuspension`은 회차 수만큼 같은 `X-Reauth-Token`을 다시 쓴다. 그래서 회차가 2개 이상이면 **첫 시도는 항상 둘째 회차에서 403**이고, 사용자가 `남은 요청 이어서 보내기`를 눌러야 나머지가 나간다.

- 위험: 사용자가 오류를 지나쳐 승인 화면으로 가면 **첫 회차만 중지 요청**이 남을 수 있다. 승인자는 두 건을 따로 승인해야 하고, 한 건만 승인하면 공연 상태와 회차 판매 상태가 어긋난다.
- 좋은 점: 화면이 이어서 보내는 길을 제공하고, 두 건 모두 같은 `suspensionRef`를 쓴다.
- 이번 확인에서는 두 대기 명령을 `sujin`이 반려해 LUMEN을 원래 `APPROVED`로 되돌렸다. 명령 `8de15018-…`·`3eed791d-…`는 `REJECTED`다.

## 발견 2(낮음): 재개 경고가 다시 열리는 회차에도 뜬다

판매 재개 대화상자의 `오픈 시각이 지난 회차 N개는 서버가 열지 않을 수 있습니다`는 `openAt <= now < startsAt`인 회차를 모두 센다(`suspensionPastOpenTargets`). 가을 야외 페스티벌은 **중지 때 이미 판매 중이던 회차**라 core의 `suspensionOpenEventIds`에 들어 있었고, 실제로 재개 뒤 `APPROVED`로 다시 열렸다. 경고는 “열지 않을 수 있다”는 약한 표현이지만, 이 경우에는 사실과 다르다. 중지 때 판매 중이던 회차와 중지 동안 오픈 시각이 지난 회차를 구분할 수 있게 서버 값(`suspensionOpenEventIds` 등)을 화면에 내려 주는 몫이 남는다.

## 권한·실패

| 경우 | 결과 | 근거 |
| --- | --- | --- |
| viewer `seoyeon` 화면 | 통과(읽기 전용) | `viewer(조회)는 이 화면을 읽기만 합니다`, `읽기 전용` 배지, `읽기 전용입니다. 승인·반려와 판매 중지·재개 요청은 operator·commander만 할 수 있습니다.` 단추 비활성. 스크린샷 `scr048-e2-viewer-readonly.png` |
| viewer 직접 승인 | 403 | 유효한 대기 명령에 `POST /v1/ops/commands/{id}/approvals` → **403 Forbidden**(게이트웨이/역할 단계). 재인증 토큰 없음 |
| 요청자 본인 승인 | 차단 | 화면 `요청자 본인은 승인할 수 없습니다`(승인 단추 없음). 같은 명령에 토큰 없이 직접 POST하면 **403 `reauth-required`** — 서버가 재인증을 먼저 보므로 요청자 판정 문구까지는 못 봤다 |
| operator `minho` 직접 승인 | 403 | 같은 명령에 토큰 없이 직접 POST → **403 `reauth-required`**. 데모 `minho`에는 패스키가 없어 재인증을 마칠 수 없다. `SALE_STOP`·`SALE_RESUME`의 승인 역할은 commander 전용이다(`ops-svc` 명령 역할 표) |
| 같은 30초 칸의 TOTP 재사용 | 422 | 로그인에 쓴 코드를 곧바로 재인증에 다시 쓰면 `422 reauth-code-invalid`(서버가 같은 시간 칸을 두 번 받지 않는다). 다음 30초 칸 코드로 다시 하면 통과했다. 화면 문구는 `비밀번호나 인증 앱 코드가 맞지 않습니다`로, 기다려야 한다는 안내는 없다 |
| 빈 승인 목록 | 통과 | 판매 승인 목록 기본 `SUBMITTED` 0건 → `승인 대기 공연이 없습니다`. 상세는 URL로 열어 `APPROVED`를 읽었다 |
| 409·503 | 보지 못함 | 중복 승인·취소 확정·서버 장애는 이번에 만들지 않았다. 모델 시험(`sale-review-suspension.test.mjs`)이 문구를 덮는다 |

## 스크린샷

- `scr048-e2-partner-before-stop.png` — 중지 전 파트너 화면(`승인` 배지)
- `scr048-e2-stop-dialog.png` — 판매 중지 사유 코드·사유 대화상자
- `scr048-e2-stop-requested.png` — 요청 1건 성공·승인 대기 배너·단추 잠금
- `scr048-e2-stop-requester-blocked.png` — 요청자 `/commands`의 `요청자 본인은 승인할 수 없습니다`
- `scr048-e2-stop-approved.png` — 승인 뒤 명령 카드 `성공`
- `scr048-e2-partner-suspended.png` — 파트너 화면 `판매 중지` 배지
- `scr048-e2-resume-dialog.png` — 판매 재개 대화상자(오픈 시각 경고 포함)
- `scr048-e2-resume-requested.png` — 재개 요청 1건 성공·승인 대기
- `scr048-e2-resume-approved.png` — 재개 승인 뒤 카드 `성공`
- `scr048-e2-partner-resumed.png` — 파트너 화면 `승인` 배지
- `scr048-e2-viewer-readonly.png` — viewer 읽기 전용
- `scr048-lumen-multi-reauth-partial.png` — 다회차 첫 요청의 `이미 1/2건` 대화상자
- `scr048-lumen-multi-reauth-continued.png` — `남은 요청 이어서 보내기` 뒤 2건 성공
- `scr048-lumen-multi-reauth-rejected.png` — 정리하며 반려한 명령 카드

개인정보·계좌번호는 넣지 않았다. 화면의 판매자·정산 정보는 데모 시드의 예시 값이다.

## 정리와 남은 T4

- 가을 야외 페스티벌은 `APPROVED`로, LUMEN은 `APPROVED`로 돌아왔다. 대기 명령은 모두 `REJECTED`이고, 성공한 `SALE_STOP`·`SALE_RESUME` 감사 기록만 남겼다.
- 데모 확인 중 재인증 실패가 쌓여 로그인에 사람 확인(428)이 걸린 계정이 있었다. 데모 DB의 `failed_attempts`·`totp_last_step`과 Redis의 출발지 경고를 되돌려 이후 로그인이 되게 했다. 코드·계약은 바꾸지 않았다.
- 남은 T4: 실제 결제사 연동, payment-svc `event_pg_config` 집행, `suspensionApprovalPending` 서버 값, SCR-046 직접 연결, 재개 뒤 purchase/queue의 `suspended` 표시 풀기, 실제 CloudFront·실기기.
- 이번에 고치지 않은 것: 발견 1의 재인증 토큰 재사용, 발견 2의 경고 범위. 둘 다 다음 동결 몫의 코드 수정 대상이다.

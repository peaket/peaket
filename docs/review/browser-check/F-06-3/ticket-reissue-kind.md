# 브라우저 확인: F-06-3 SCR-045 결제 뒤 미발권 [다시 발권] 끝에서 끝(kind)

- 날짜: 2026-12-04(KST 09:33~10:09)
- 무대: 데모 kind `lane4-demo`, 팬 API `https://api.peaket.example:19441`, 관제 콘솔 `https://console.peaket.example:19444`
- 가지 끝 커밋: `claude/wave-cs-14c342` `1c6bf57d9`. 이 커밋으로 `peaket/{ops-svc,bundle,console-host}:demo`를 Dockerfile로 다시 빌드해 노드에 싣고 롤아웃했고(로컬 이미지 ID `60bf7f39e167`·`7c8f036ffbc3`·`cc25fd2bc1d8`), core-svc는 `9a802cb93`(`9139674d277a`)으로 올렸다. 마이그레이션·게이트웨이 라우트·bundle 비밀을 맞춘 내용은 `docs/review/browser-check/PRF-175/charged-closed-refund.md` '무대 준비'. 제품 코드·계약·추적 파일은 고치지 않았다.
- 계정(역할): `jimin`(팬), `daeun`(cs_agent), `jun`(cs_lead), `minho`(operator)
- 브라우저: `tools/web-checks`의 Playwright 1.64.1 Chromium headless 1440×1000, `ignoreHTTPSErrors`, `--host-resolver-rules=MAP *.peaket.example 127.0.0.1`, 관제 요청의 CloudFront 흉내 머리는 네트워크 단계에서만 붙였다.
- 정본·범위: `docs/review/plans/F-06-3.md` 'T3 CS 다시 발권'(커밋 `403c26167`), d5 §7.6 SCR-045 '결제 뒤 미발권' 행('원인을 고쳐 발권할 수 있으면 다시 실행하고 발권되면 닫는다'), `docs/features/transfer-refund.md` §7.1(확인 4시간), openapi `createOpsCaseTicketReissue`('건은 닫지 않고, 발권이 끝나면 CS 담당자가 해결로 닫는다'), payment §3 T18·발권 기한 30분 [가정].
- **결과: 통과(화면·API·DB)**. 실제 구매가 ticket-svc 장애로 발권되지 못하고 30분 기한에 미발권 건이 열렸다. ticket-svc를 되살린 뒤 cs_agent가 [다시 발권]을 누르자 202 → 발권 큐가 당겨져 1초 안에 티켓 2장이 발권되고 주문이 `CONFIRMED`가 됐다. 건은 계약대로 저절로 닫히지 않고 cs_agent가 [해결로 닫기]로 닫았다.

## 한 일(차례)

1. ticket-svc를 replicas 0으로 멈췄다(09:33).
2. 데모 재생기 S4 흐름(`tools/local/demo/runner.mjs`의 `runScenarios`, 가을 야외 페스티벌·자동 배정 R 2석·시뮬레이터 결제)으로 지민이 실제로 샀다. 재생기는 좌석 Redis 판 번호를 1로 다시 쓰는데 purchase `seat_rebuild.gen`이 2라 주문이 `ACCEPTED`에서 멈췄고, S1의 `syncSeatGen`과 같은 보정(`seat_rebuild.gen = 1`)을 한 번 한 뒤 `RESERVED → APPROVED`(09:35:57)로 갔다.
3. 발권 실행기가 ticket-svc를 부르다 `UNAVAILABLE`로 다시 시도를 이었다(1·2·4…60초, 35번). 기한(승인 + 30분 = 10:05:52)에 실행기가 SEV1 로그(`ticket-issue-overdue`, `csCase TICKET_NOT_ISSUED`)를 내고 후보를 표시해 ops 건을 열었다. 기한을 당기지 않고 그대로 기다렸다.
4. **큐 고정 자료(데모 DB 한 번)**: ticket-svc를 되살리기 전에 큐 행의 `next_attempt_at`을 비웠다. d5의 두 번째 조건('다시 보내도 같은 오류로 자동 재시도를 멈춤')의 멈춘 행과 같은 모양이고, 되살린 뒤 자동 재시도(최대 60초 간격)가 먼저 발권해 버리지 않게 한 것이다. 되살린 뒤 1분 동안 `attempts` 35·주문 `APPROVED` 그대로임을 봤다.
5. cs_agent가 SCR-045 상세에서 [다시 발권] → 발권 → [해결로 닫기].

## 단계와 결과

| # | 단계 | 실제 응답·화면 | 결과 |
| --- | --- | --- | --- |
| 1 | 실제 구매 | 주문 `01a23e78-9eb5-7236-8c65-a4c84a8642fd`(예매번호 `2026120400001`, 198,000원, R 2석 `74dccdec-…`·`d238151a-…`), 이력 T1~T4 → T7 `system:order-saga` → T9 `system:payment-result` `APPROVED` | 준비 |
| 2 | 발권 실패 | `ticket_issue_job` `attempts` 35, `last_error UNAVAILABLE`, `issue_due_at` 10:05:52 | 통과 |
| 3 | 미발권 건 | 10:05:52 `overdue_at`·`not_issued_case_at`·`not_issued_case_reason DEADLINE_EXCEEDED`·`not_issued_case_opened_at`, ops `cs_case` `621a740a-3801-40cc-8f93-1c2af3891c48`(`TICKET_NOT_ISSUED`, 대상 = 주문 ID, 세부 `DEADLINE_EXCEEDED`, 결과 기한 = 기한 + 4시간 14:05) | 통과 |
| 4 | 상세(cs_agent) | 목록 첫 줄 `결제 뒤 미발권 · 1영업일 안 결과 12. 4. 14:05 · 열림`. 패널 `결제 뒤 미발권`, 안내 `… 원인을 고쳐 발권할 수 있으면 [다시 발권]으로 발권 큐에 넣고 …`, `시스템 잘못 환불 요청은 CS 책임자(cs_lead)가 합니다.`, [다시 발권]만 있다 | 통과(스크린샷) |
| 5 | 상세(cs_lead) | 같은 패널에 [다시 발권]·[시스템 잘못 환불] 둘 다 | 통과(스크린샷) |
| 6 | [다시 발권] | `POST /v1/ops/cases/621a740a-…/ticket-reissue` **202** `{"status":"REQUEUED","orderId":"01a23e78-…"}`. 화면 `다시 발권을 요청했습니다. 주문 01a23e78-… · 발권이 끝나면 이 건을 해결로 닫아 주세요.` | 통과(스크린샷) |
| 7 | 큐 → ticket-svc 발권 | 누른 뒤 1초 안에(01:07:51.9Z) 큐 행이 지워지고 ticket DB에 티켓 2장 `01a23e97-e5f5-7ce7-a2b7-b06af4004450`·`01a23e97-e5f5-7c47-b7a7-0853afd4d737`(`ISSUED`), `order_item.ticket_id` 둘이 채워짐 | 통과 |
| 8 | 주문 발권 상태 | 이력 7 `APPROVED → CONFIRMED` T18 `system:ticket-issue`. 지민 월렛 `GET /v1/tickets`에 이 회차 `ISSUED` 2장. SCR-066 [티켓] 탭에도 두 장 | 통과 |
| 9 | 건 | 발권 뒤에도 건은 `열림`(계약: 건은 닫지 않는다). cs_agent가 결과 메모를 적고 [해결로 닫기] → `PATCH` 200 → `RESOLVED`, 결과 메모 `F-06-3 확인: 다시 발권으로 티켓 2장 발권(주문 CONFIRMED) 확인 뒤 닫음` | 통과(스크린샷) |
| 10 | 다시 누름·역할 | 발권 뒤 같은 건에 API로 다시 → **404** `order-not-found`('발권 큐 행이 없는 주문입니다'), operator → **403**. 닫힌 주문 과금 건에는 **409** `case-action-not-applicable`(PRF-175 기록) | 통과(API) |

## 확인한 값

| 무엇 | 값 |
| --- | --- |
| 주문 | `01a23e78-9eb5-7236-8c65-a4c84a8642fd`, `2026120400001`, 198,000원, APPROVED → CONFIRMED |
| 미발권 건 | `621a740a-3801-40cc-8f93-1c2af3891c48`, `TICKET_NOT_ISSUED`, `DEADLINE_EXCEEDED`, RESOLVED |
| 티켓 | `01a23e97-e5f5-7ce7-a2b7-b06af4004450`, `01a23e97-e5f5-7c47-b7a7-0853afd4d737`(ISSUED) |

## 남은 것·참고

- d5의 '발권되면 닫는다'는 지금 사람이 닫는 길이다(openapi 설명대로). 발권 뒤에도 상세에는 [다시 발권]이 남고 주문이 발권됐다는 표시가 없어, 담당자는 다른 화면(팬 조회 [티켓] 탭 등)으로 확인하고 닫아야 한다. 정본이 자동 닫기를 요구하는지는 정본 담당이 정할 일이라 결함으로 세지 않았다.
- 발권 뒤 [다시 발권]을 화면에서 다시 누르면 404 `order-not-found`가 어떤 글로 보이는지는 보지 않았다(건을 닫아 패널이 사라졌다). PRF-175 계획 §10이 짚은 '오류 이름별 화면 글' 위험과 같은 자리다.
- 무대 틈: 데모 bundle의 purchase-svc에 `PEAKET_INTERNAL_TOKEN`이 없어(`tools/local/demo-objects.mjs` `demo-bundle-env`) 그대로면 미발권 건 열기(purchase → ops)와 다시 발권(ops → purchase)이 모두 막힌다. 데모 게이트웨이 라우트도 `…/ticket-reissue`가 없는 옛 판이었다. 둘 다 클러스터에서만 맞췄다(PRF-175 기록 '무대 틈').
- 데모 재생기 S4는 좌석 판 번호 보정(`syncSeatGen`)을 하지 않아 다시 돌리면 `ACCEPTED`에서 멈출 수 있다(이번에 한 번 손으로 맞춤).
- ticket-svc는 replicas 1로 되돌렸다. 실제 결제사·실기기 E2E는 T4다.

## 스크린샷

- `scr045-ticket-reissue-before.png` — cs_agent 상세의 '결제 뒤 미발권' 패널([다시 발권])
- `scr045-ticket-reissue-cs-lead.png` — cs_lead 상세([다시 발권]·[시스템 잘못 환불])
- `scr045-ticket-reissue-requested.png` — [다시 발권] 뒤 알림
- `scr045-ticket-reissue-resolved.png` — 발권 확인 뒤 [해결로 닫기]로 `해결`

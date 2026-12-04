# 브라우저 확인: PRF-175 닫힌 주문 과금(`CHARGED_ON_CLOSED_ORDER`) 건의 SCR-045 '시스템 잘못 환불' 패널

- 날짜: 2026-12-04(KST 09:38~10:00)
- 무대: 데모 kind `lane4-demo`, 관제 콘솔 `https://console.peaket.example:19444`
- 가지 끝 커밋: `claude/wave-cs-14c342` `1c6bf57d9`(ops-svc·bundle·console-host 이미지), `9a802cb93`(core-svc 이미지). 두 커밋 사이는 문서 커밋뿐이다. 이 확인에서 제품 코드·계약·추적 파일은 고치지 않았다.
- 계정(역할): `jun`(cs_lead), `daeun`(cs_agent)
- 브라우저: `tools/web-checks`의 Playwright 1.64.1 Chromium headless 1440×1000, `ignoreHTTPSErrors`, `--host-resolver-rules=MAP *.peaket.example 127.0.0.1`. 관제 요청에는 CloudFront 흉내 머리(원본 확인 값·시청자 주소)를 브라우저 CORS 판단 뒤 네트워크 단계에서만 붙였다(데모 계약 파일 값).
- 정본·범위: 계획 `docs/review/plans/PRF-175.md` §7(1~10), ADR-0400 결정 1~4, `docs/features/transfer-refund.md` §3.2·§7.1, `docs/design/d5-screen-blueprint.md` §7.6 '닫힌 주문에 과금' 행, openapi `createOpsCaseSystemRefund`·`createOpsCaseTicketReissue`.
- **결과: 실패(1건)**. 생산(purchase 발권 실행기 틱 → ops 건)·패널·요청·승인 업무·건 해결(§7 1~8, 10)은 정본대로다. 다만 §7 9 '해결된 같은 건에 다시 요청'이 409가 아니라 **201로 두 번째 승인 업무를 만든다**(아래 '결함').

## 무대 준비(이번에 한 것)

| 무엇 | 한 일 | 까닭 |
| --- | --- | --- |
| 이미지 | 이 작업 폴더로 `peaket/{ops-svc,bundle,console-host,core-svc}:demo`를 Dockerfile로 다시 빌드해 노드에 싣고 롤아웃했다 | 떠 있던 이미지가 2026-12-02~03 아침 판이라 0046(닫힌 주문 과금 후보 표)·이 패널이 없었다 |
| 마이그레이션 | 데모 잡으로 purchase 0046·0047, ops 0050~0059(0054 없음), core 0069~0073을 올렸다 | 새 이미지가 읽는 표 |
| 게이트웨이 | gw-ops HTTPRoute 다섯(`gw-ops-api`·`-2`·`-3`·`-4`·`gw-ops-trace`)을 이 작업 폴더의 `deploy/gateways` 정의로 다시 적용했다 | 46시간 전 라우트에 `…/ticket-reissue`·`…/evidence`가 없어 게이트웨이 404였다 |
| bundle 비밀 | `demo-bundle-env`의 `purchase-svc.env`에 `PEAKET_INTERNAL_TOKEN`(ops와 같은 데모 값)을 더하고 bundle을 다시 띄웠다 | 없으면 purchase → ops 내부 HTTP(`/internal/v1/cs-cases`)가 403이라 후보가 건이 되지 않는다(아래 '무대 틈') |

## 합성 자료(데모 DB에만)

- purchase: 주문 `8f2ef847-9945-4504-b730-92ce9585838e`(FAILED, 10,000원, 계정 지민, 회차 '가을 야외 페스티벌' `01a235e7-5c02-7ca4-9b85-d22b0d4b098a`, `order_item` 1행 좌석 `f916d8ef-…`, 티켓 없음, `order_event` 1행), `charged_closed_order_case`(APPROVED). 계획 §7 1의 '결제 결과 반영이 보류하며 남긴 후보'를 직접 넣은 것이고, 건은 실제 실행기 틱이 열었다.

## 단계와 결과

| # | 단계 | 실제 응답·화면 | 결과 |
| --- | --- | --- | --- |
| 1 | 후보 → 건 | 발권 실행기 틱이 `POST /internal/v1/cs-cases`로 열고 `case_opened_at`을 적었다(00:40:13Z). 비밀을 더하기 전에는 매 틱 `403`·로그 'CHARGED_ON_CLOSED_ORDER 건을 열지 못했다(다음 틱에 다시 연다)'로 다시 시도했다 | 통과(무대 틈 메운 뒤) |
| 2 | ops 건 | `cs_case` `0b48a36d-134c-43a7-9332-c9959166d665`, kind `CHARGED_ON_CLOSED_ORDER`, 대상 = 주문 ID, category `APPROVED`, `result_due_at` = 과금 사건 시각 + 4시간(04:40:13Z, transfer-refund §7.1) | 통과 |
| 3 | 목록 거르기 '닫힌 주문에 과금' | 종류 선택지 19개에 있고, 고르면 그 건 한 줄 `닫힌 주문에 과금 · 8f2ef847-… · 1영업일 안 결과 12. 4. 13:40 · 열림` | 통과(스크린샷) |
| 4 | 상세(cs_lead) | 제목 `닫힌 주문에 과금`, 안내 `실패·만료·보상으로 끝난 주문에 결제가 늦게 들어왔습니다. … 이 건에는 다시 발권이 없습니다. 시스템 잘못 환불은 CS 책임자 1명이 승인합니다.`, [시스템 잘못 환불] 있음, [다시 발권] 없음(d5 §7.6 '다시 발권 버튼은 없다') | 통과(스크린샷) |
| 5 | [시스템 잘못 환불] | 사유 칸 `환불 사유(필수, 2,000자까지)`가 열리고, 비어 있으면 [환불 요청]이 비활성 | 통과 |
| 6 | [환불 요청] | `POST /v1/ops/cases/0b48a36d-…/system-refund` **201**. 화면 `시스템 잘못 환불 승인 업무를 만들었습니다. 승인 ID 01a23e81-a7d8-7a55-99f4-d287b853bce7 · CS 책임자 1명이 승인합니다.` | 통과(스크린샷) |
| 7 | 건 | 상세 `해결`(12. 4. 09:43), 결과 메모 `system-refund:PRF-175 확인용: …`, 열린 목록에서 빠짐 | 통과 |
| 8 | 승인 업무 | `SYSTEM_FAULT_REFUND`, 대상 주문, 10,000원, 사유 코드 `CHARGED_ON_CLOSED_ORDER`, `PENDING_APPROVAL`, 요청 역할 `cs_agent`(정본 §3.2 요청 칸), `requiredApprovals` 2(요청자 + cs_lead 1인), 요청자 본인은 `canApprove: false`. SCR-046 상세 `시스템 잘못 환불 · 승인 대기 · 1인 승인 · 금액 10,000원` | 통과(스크린샷) |
| 9 | 같은 건에 API로 다시 | 해결된 건에 `POST …/system-refund` → **201**, 두 번째 승인 업무 `01a23e82-115a-7568-81b1-f61008a04fb0`(같은 주문·10,000원·PENDING_APPROVAL). 기대는 409·승인 하나(transfer-refund §7.1 417행 '해결된 건은 다시 고치지 못함') | **실패** |
| 10 | cs_agent | 같은 패널에 안내와 `시스템 잘못 환불 요청은 CS 책임자(cs_lead)가 합니다.`만 있고 [시스템 잘못 환불]·[다시 발권]이 없다. API `system-refund` **403**, `ticket-reissue` **409** `case-action-not-applicable`('다시 발권은 미발권(TICKET_NOT_ISSUED) 건만 합니다') | 통과(스크린샷) |

## 결함

- **해결된 건에 다시 시스템 잘못 환불을 받는다(§7 9, 계획 S-09와 같은 결함).** 재현: 위 2의 건을 cs_lead로 [환불 요청]해 해결 → 같은 cs_lead 세션으로 `POST /v1/ops/cases/0b48a36d-…/system-refund`(사유 아무 글) → 201과 새 승인 ID. 기대: 409(`docs/features/transfer-refund.md` §7.1 '해결된 건은 다시 고치지 못함', 계획 `PRF-175.md` §7 9). 실제: 같은 주문에 `PENDING_APPROVAL` 승인 업무 둘. 코드 자리는 `services/ops-svc/src/modules/cases/inbound/ops-cases.controller.ts`의 `systemRefund`가 건 상태·기존 승인을 보지 않는다. 감독의 `PRF-175-FIX` 계획(커밋 `0c2913efd`)이 다루는 '이중 승인'과 같은 것으로 보인다.

## 무대 틈(제품 결함 아님, 고치지 않음)

- **bundle의 purchase-svc에 `PEAKET_INTERNAL_TOKEN`이 없다.** `tools/local/demo-objects.mjs`의 `demo-bundle-env`(492행 근처)는 서비스 env 파일마다 `PEAKET_INTERNAL_GRPC_TOKEN`만 더한다. 그래서 데모에서는 purchase → ops 내부 HTTP(미발권·닫힌 주문 과금 건 열기)와 ops → purchase 내부 HTTP(다시 발권)가 모두 막힌다. 이번에는 클러스터 Secret에만 더했다(추적 파일은 그대로). 다음 `cluster.mjs demo`가 Secret을 다시 만들면 사라진다.
- **데모 게이트웨이 라우트가 낡는다.** 계약에 경로를 더해도 데모의 HTTPRoute는 `cluster.mjs demo`를 다시 돌려야 바뀐다. 이번에는 gw-ops 라우트 다섯만 다시 적용했다.

## 확인한 값

| 무엇 | 값 |
| --- | --- |
| 주문(합성) | `8f2ef847-9945-4504-b730-92ce9585838e`, FAILED, 10,000원 |
| 건 | `0b48a36d-134c-43a7-9332-c9959166d665`, `CHARGED_ON_CLOSED_ORDER`, category `APPROVED`, RESOLVED |
| 승인 업무 | `01a23e81-a7d8-7a55-99f4-d287b853bce7`(화면 요청), `01a23e82-115a-7568-81b1-f61008a04fb0`(9의 중복), 둘 다 `SYSTEM_FAULT_REFUND`·`PENDING_APPROVAL`·10,000원·`CHARGED_ON_CLOSED_ORDER` |

## 남은 것

- 승인·실행(결제사 환급)은 하지 않았다(계획 §7 끝, T4). 데모에는 cs_lead가 `jun` 하나라 요청자가 아닌 cs_lead 승인도 이 무대에서는 못 한다.
- 중복 승인 `01a23e82-…`은 데모 DB에 그대로 있다. 정리 때 두 승인과 합성 주문·후보 행을 함께 지운다.
- 참고(정본 밖): SCR-046 상세의 기한이 `2026-12-11T00:43:34.232Z`처럼 ISO 원문으로 보인다. 건 상세 '세부'에 `APPROVED` 코드가 그대로 보인다.

## 스크린샷

- `scr045-charged-closed-list.png` — 종류 '닫힌 주문에 과금'으로 거른 목록
- `scr045-charged-closed-panel.png` — cs_lead 상세의 패널([시스템 잘못 환불]만, [다시 발권] 없음)
- `scr045-charged-closed-refunded.png` — 요청 뒤 승인 ID 알림과 `해결`
- `scr045-charged-closed-cs-agent.png` — cs_agent 상세(안내만, 단추 없음)
- `scr046-charged-closed-approval.png` — 승인 업무 상세

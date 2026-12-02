# 브라우저 확인: F-06-3 T2 SCR-045 결제 뒤 미발권 → 시스템 잘못 환불

- 날짜: 2026-12-03(KST 새벽)
- 무대: 데모 kind `lane4-demo`, 관제 콘솔 `https://console.peaket.example:19444`
- 가지: `merge/freeze-all`. 화면 코드(SCR-045 패널)를 이번에 더했고, 서버 계약·마이그레이션은 고치지 않았다.
- 계정: `jun`(cs_lead, 표시 이름 준)
- 브라우저: `tools/web-checks`의 Playwright(Chromium) headless 1440×1000, `ignoreHTTPSErrors: true`, `--host-resolver-rules=MAP *.peaket.example 127.0.0.1`.
- 결과: **통과(화면·API)**. `TICKET_NOT_ISSUED` 상세에 `결제 뒤 미발권` 패널과 [시스템 잘못 환불]이 보이고, 사유를 넣어 요청하면 `SYSTEM_FAULT_REFUND` 승인 업무가 만들어지며 건이 `RESOLVED`가 된다.

## 단계와 결과

| # | 단계 | 실제 응답·화면 | 결과 |
| --- | --- | --- | --- |
| 1 | 합성 주문·건 | 데모 DB에만 주문 `baeb7c04-1ea5-4ed7-97c5-8bea67dfff39`(10,000원, `order_item` 1행, 티켓 없음)과 `TICKET_NOT_ISSUED` 건 `8f50dd3b-e60b-4806-bc1c-989bbdac7837`을 넣었다. 코드·계약 아님 | 준비 |
| 2 | 상세 화면 | `/cs/inbox/8f50dd3b-…`에 `결제 뒤 미발권`, `결제자는 환불을 받을 수 있습니다… 시스템 잘못 환불은 CS 책임자 1명이 승인합니다.`, [시스템 잘못 환불]이 보인다. 일반 [해결로 닫기]도 함께 있다 | 통과 |
| 3 | [시스템 잘못 환불] | 사유 칸 `환불 사유(필수, 2,000자까지)`와 [취소]·[환불 요청]이 열린다. 사유가 비면 [환불 요청]이 비활성이다 | 통과 |
| 4 | [환불 요청] | `POST /v1/ops/cases/8f50dd3b-…/system-refund` → **201**. 화면 `시스템 잘못 환불 승인 업무를 만들었습니다. 승인 ID 01a23765-63a3-7e6c-8af0-001393469cea · CS 책임자 1명이 승인합니다.` | 통과(스크린샷) |
| 5 | 건 상태 | 상세가 `해결`, 결과 메모 `system-refund:F-06-3 T2 확인용: 결제 뒤 미발권 시스템 잘못 환불`, 목록에서 이 건이 사라진다 | 통과 |
| 6 | 승인 업무 | ops `approval_request`에 `01a23765-…` `SYSTEM_FAULT_REFUND`, 대상 주문, `PENDING_APPROVAL`, 10,000원, `reason_code=TICKET_NOT_ISSUED`, 요청자 `jun` | 통과 |
| 7 | 비권한 | 이 패널은 `p.role === 'cs_lead'`일 때만 그린다. cs_agent·operator·commander는 일반 [해결로 닫기]만 본다(소스 시험 `wiring.test.mjs` 12/12) | 통과(소스 시험) |

## 확인한 값

| 무엇 | 값 |
| --- | --- |
| 건 | `8f50dd3b-e60b-4806-bc1c-989bbdac7837`, `TICKET_NOT_ISSUED`, `RESOLVED` |
| 주문 | `baeb7c04-1ea5-4ed7-97c5-8bea67dfff39`, 10,000원 |
| 승인 업무 | `01a23765-63a3-7e6c-8af0-001393469cea`, `SYSTEM_FAULT_REFUND`, `PENDING_APPROVAL`, 10,000원 |
| 화면 글 | `시스템 잘못 환불 승인 업무를 만들었습니다. … CS 책임자 1명이 승인합니다.` |

## 남은 것

- 승인 뒤 실제 결제사 환급·ticket-svc 취소는 T4다. 이번에는 승인 업무를 만드는 데까지 봤다.
- d5 §7.6의 '원인을 고쳐 발권할 수 있으면 다시 실행하고 발권되면 닫는다' 중 **CS 다시 발권** 계약은 아직 없다. 지금은 발권 실행기의 자동 재시도 또는 운영자가 같은 주문을 다시 실행하는 길만 있고, 이 화면은 후속 버튼을 받을 자리다.
- 실제 cs_lead가 아닌 역할의 403은 소스 조건(`role === 'cs_lead'`)과 기존 ops 역할 시험으로 덮었다. 브라우저에서 다른 역할로 같은 건을 열어 403을 보는 것은 T4로 남긴다.

## 스크린샷

- `docs/review/browser-check/F-06-3/scr045-system-refund.png` — 시스템 잘못 환불 승인 업무를 만든 뒤 `해결` 상태와 승인 ID가 보이는 SCR-045 상세

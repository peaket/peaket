# ADR-0423: 건에서 만든 시스템 잘못 환불은 건마다 승인 하나이고, 닫힌 주문의 남은 환급액은 티켓 없는 환급과 보상 취소를 뺀다(2026-12-04)

- **상태**: 채택(2026-12-04, 추천 적용, wave-cs 갈래 감독 결정. 묶음 `PRF-175-FIX` 계획 담당이 썼다). 값과 화면 글은 정본에 없어 정한 [가정]이다.
- **관련**: [ADR-0400](0400-charged-closed-order-case-and-takedown-report.md) 결정 3·4, [ADR-0355](0355-prf-173-split-compensation-fence.md) 결정 3·4, ADR-0106 결정 3, [docs/features/payment.md](../features/payment.md) §2 '닫힌 주문에 과금'·'`TICKET_NOT_ISSUED` 건 생산'·보상 ③(compCancel), [docs/features/transfer-refund.md](../features/transfer-refund.md) §3.2·§7.1·§7.2, [docs/data.md](../data.md) `order_cancellation`, docs/api/openapi.yaml `createOpsCaseSystemRefund`·`createOpsCaseCancellationDecision`, docs/design/d5-screen-blueprint.md §7.6, 계획 [docs/review/plans/PRF-175-FIX.md](../review/plans/PRF-175-FIX.md), 원천 [docs/review/plans/PRF-175.md](../review/plans/PRF-175.md) '넘길 결함'
- **관련 ID**: PRF-175, P-T39 ②·④, P-T19 ②

## 맥락

- PRF-175 시험과 새 세션 시험 리뷰가 '시스템 잘못이 확인된 환불'(승인 업무 `SYSTEM_FAULT_REFUND`)을 건에서 만드는 길의 구현 결함을 찾았다. 해결된 건에 다시 요청하거나 두 사람이 함께 누르면 승인 업무가 둘이 된다. 승인 업무를 만든 뒤 건 해결 쓰기가 실패해도 그렇다. 정본은 '해결된 건은 다시 고치지 못한다(409)'(transfer-refund §7.1 첫 구현)만 적고, 이 경로에는 멱등키(같은 요청을 한 번으로 묶는 열쇠)가 없다.
- 티켓이 없는 주문(닫힌 주문, 결제 뒤 미발권)을 환급하면 purchase-svc는 취소 행의 `ticket_id`에 새 임의 UUID를 쓰고, 남은 환급액은 티켓 ID가 같은 행만 빼서 줄지 않는다. 같은 주문에 다른 승인 ID로 다시 실행할 수 있다.
- 보상(회차 취소 등으로 결제를 전액 취소하는 짧은 흐름)으로 끝난 주문(COMPENSATED)에 결제가 늦게 오면 승인 근거의 남은 환급액은 주문 합계 그대로다. ADR-0400 결정 4의 '이미 환급한 몫'이 보상 취소를 포함하는지 정본이 말하지 않는다.
- 판정: 돈이 두 번 나가지는 않는다. payment-svc는 주문마다 결제 원장(결제 한 건의 금액과 취소한 금액 기록)이 하나이고(`payment (order_id)` 유일 색인, 같은 값이 두 번 들어가지 못하게 막는 DB 색인), 취소를 원장 금액 − 취소한 금액 안에서만 받는다(넘으면 `NO_BALANCE`·`OVER_REMAINING`). COMPENSATED는 보상 취소가 `CANCELLED`를 받은 뒤에만 쓰인다(payment §2 보상 ③). 그러나 두 번째 실행은 payment-svc 거절을 purchase 어댑터가 '결과 모름'으로 읽어 취소 행을 `REFUND_PENDING`으로 하나 더 남기고, ops는 그 답을 성공으로 보아 승인을 DONE으로 끝낸다. purchase 장부에 환급이 두 번 적히고 승인 결과가 거짓이 된다(A 돈).
- 승인 직전 '대상 바뀜' 판정은 주문 상태 `EXPIRED`를 바뀐 것으로 본다. EXPIRED는 결제를 접수하지 않고 끝난 주문이라 돈을 받은 주문이 나중에 EXPIRED가 되는 일은 없고, 닫힌 EXPIRED 주문의 환불만 승인 순간 만료된다.
- 건 경로는 cs_lead만 부르는데(openapi) 시스템 잘못 환불의 요청 역할은 `cs_agent`(§3.2)라, 코드는 요청 역할을 `cs_agent`로 바꿔 넘긴다. 승인 업무에 실제와 다른 역할이 남는다.

## 결정

### 1. 건에서 만드는 환불 승인 업무는 건마다 하나다

- 대상은 `POST /v1/ops/cases/{caseId}/system-refund`(`TICKET_NOT_ISSUED`·`CHARGED_ON_CLOSED_ORDER`)와 `…/cancellation-decision`의 `REFUND`(`FLAGGED`)다.
- 승인 ID를 건에서 고정한다: UUID 버전 8(SHA-256(`ApprovalRequest:case-system-refund:` 또는 `ApprovalRequest:case-cancellation-refund:` + 건 ID)의 앞 16바이트). 같은 ID는 한 번만 저장된다(ops `approval_request` 기본 키. 메모리 저장소도 같은 ID를 거절한다).
- 확인 차례(system-refund): 본문 400 → 없는 건 404 → 종류 409 `case-not-refundable` → 이미 해결한 건 409 `case-already-resolved` → 승인 연결 503 → 이 건의 승인 업무가 이미 있으면 purchase를 부르지 않고 건을 마저 해결한 뒤 409 `case-already-resolved` → 근거 404 → 남은 환급액 0원 409 `case-nothing-to-refund`(건 그대로) → 승인 저장 → 건 해결 → 201. 저장이 같은 ID와 부딪히면 409 `case-already-resolved`다. 마저 해결할 때 결과 메모는 이미 있는 승인 업무의 사유로 적는다.
- 그래서 해결된 건의 다시 요청, 두 요청의 겨룸, 승인 저장 뒤 건 해결 실패의 다시 누름 모두 승인은 하나다. `cancellation-decision`도 이미 해결한 건이면 ticket-svc·purchase를 부르기 전에 409 `case-already-resolved`다.

### 2. 닫힌 주문의 남은 환급액

- 티켓이 없는 주문 항목의 승인 환급 행은 `ticket_id`에 항목 열쇠(UUID 버전 8(SHA-256(`order-item-refund:` + 주문 ID + `:` + 줄 번호)))를 쓴다. 남은 환급액과 실행 쪽 보호(끝나지 않은 취소 이어 받기, 같은 항목 중복 환급 막기)는 티켓 ID 대신 이 열쇠로 항목을 맞춘다. 같은 항목의 두 번째 진행 중·환급 행은 기존 유일 색인(`order_cancellation_active_key`)이 막는다. 마이그레이션은 없다.
- 보상으로 끝난 주문(COMPENSATED)의 남은 환급액은 0원이다. 보상 취소는 그 주문의 결제를 전액 취소한 것이라 '이미 환급한 몫'이다. 늦게 온 과금 건은 `case-nothing-to-refund`로 남고, CS는 결제사 기록을 확인해 결과 메모로 닫는다.

### 3. EXPIRED는 대상 바뀜이 아니다

- 주문 근거로 판정하는 승인 업무의 '대상 바뀜'은 주문 상태 `REFUNDED`·`CANCELED`·`CANCELLED`만이다. FAILED·EXPIRED·COMPENSATED는 요청 때와 같은 닫힌 상태라 바뀐 것이 아니다.

### 4. 건 경로의 요청 역할은 실제 역할로 남는다

- 건 경로에서 만든 시스템 잘못 환불은 요청자가 `cs_lead`일 수 있고 승인 업무에 그 역할 그대로 남는다. 승인은 지금처럼 요청자가 아닌 `cs_lead` 1인이다. 일반 경로(`POST /v1/ops/approval-requests`)의 요청 역할은 §3.2 그대로 `cs_agent`다.

### 5. 화면 글 [가정]

SCR-045 시스템 잘못 환불·취소 결정 패널의 오류 글이다(지금은 409가 모두 '이미 해결한 건입니다'다).

| 답 | 글 |
| --- | --- |
| 409 `case-already-resolved` | 이미 해결한 건입니다. 이 건의 환불 승인 업무는 승인 업무 화면에서 확인해 주세요 |
| 409 `case-nothing-to-refund` | 환급할 남은 금액이 없습니다. 이미 환급했거나 보상으로 결제를 취소한 주문입니다. 결제사 기록을 확인한 뒤 결과 메모를 적어 건을 닫아 주세요 |
| 409 `case-not-refundable` | 이 건 종류에는 시스템 잘못 환불이 없습니다 |
| 404 `approval-target-not-found` | 대상 주문을 찾지 못해 환불을 요청할 수 없습니다. 건의 대상 주문을 확인해 주세요 |
| 403 | 시스템 잘못 환불 요청은 CS 책임자(cs_lead)가 합니다 |

### 6. 건 열기 실패 지표의 뜻

- `purchase_cs_case_open_failures_total{kind}`(`TICKET_NOT_ISSUED`·`CHARGED_ON_CLOSED_ORDER`)는 그 틱에 연 시각을 적지 못해 다음 틱에 다시 보낼 행의 수다(ops 거절·연결 실패·연 시각 쓰기 실패). 지금 코드의 동작이고, payment §2의 'ops-svc에 2xx를 주지 못한 수'를 이 뜻으로 고친다.

## 결과

- 정본 반영(구현 커밋 묶음에서): openapi `createOpsCaseSystemRefund` 409 설명에 `case-already-resolved`와 COMPENSATED 0원, `createOpsCaseCancellationDecision` 409에 `case-already-resolved`(contracts·api-client gen을 함께), transfer-refund §7.1 '닫힌 주문에 과금' 행과 §7.2 첫 구현(건마다 승인 하나, 건 경로의 요청 역할), payment §2 153행(COMPENSATED 0원, 티켓 없는 항목 열쇠)·175행(결정 6), data.md `order_cancellation.ticket_id`(항목 열쇠), d5 §7.6 상태 표에 결정 5의 행.
- 남는 한계: 승인 업무가 반려·기한 만료되면 건은 요청 때 이미 해결이라 다시 요청할 길이 없다(알림만 간다). 다른 건(다른 발권 세대의 미발권, FLAGGED)이 같은 주문에 승인 업무를 하나 더 만들 수 있고, 둘이 동시에 실행되면 돈은 payment-svc 원장이 막지만 실행 결과는 어긋날 수 있다. payment-svc 거절을 '결과 모름'으로 읽는 purchase 어댑터는 그대로다.

## 대안

- **승인 저장과 건 해결을 ops DB 한 트랜잭션에**: 반쯤 끝난 상태가 없지만 두 모듈의 저장소를 한 트랜잭션으로 묶는 새 포트가 필요하다. 고정 승인 ID로 같은 결과(승인 하나)를 얻고 다시 누름이 마저 끝낸다. 채택하지 않는다.
- **승인 업무에 원천 건 칸과 부분 유일 색인(ops 마이그레이션)**: 효과가 같고 마이그레이션이 는다. 채택하지 않는다.
- **티켓 없는 행의 `ticket_id`를 비움**: 칸이 NOT NULL이고 진행 중 유일 색인이 그 칸에 걸려 purchase 마이그레이션이 필요하다. 채택하지 않는다.
- **COMPENSATED 늦은 과금을 그대로 환불 대상으로**: 원장이 이미 전액 취소돼 실행이 거짓 성공으로 끝난다. 채택하지 않는다.

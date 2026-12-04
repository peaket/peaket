# ADR-0423: 건에서 만든 시스템 잘못 환불은 건마다 승인 하나이고, 닫힌 주문의 남은 환급액은 티켓 없는 환급과 보상 취소를 뺀다(2026-12-04)

- **상태**: 채택(2026-12-04, 추천 적용, wave-cs 갈래 감독 결정. 묶음 `PRF-175-FIX` 계획 담당이 썼다). 값과 화면 글은 정본에 없어 정한 [가정]이다. 결정 7·8은 같은 날 시험 담당의 '시험 이의' 1·2 뒤, 결정 9는 감독 결정(보상 실패 CS 건을 이 묶음에) 뒤, 결정 1·7·8의 시험 리뷰(TR-01·TR-04·TR-06·TR-10) 값은 그 리뷰 뒤 계획 담당이 더했다(채택과 결정 9의 purchase 마이그레이션은 감독 확인).
- **관련**: [ADR-0400](0400-charged-closed-order-case-and-takedown-report.md) 결정 3·4, [ADR-0355](0355-prf-173-split-compensation-fence.md) 결정 3·4, ADR-0106 결정 3, [docs/features/payment.md](../features/payment.md) §2 '닫힌 주문에 과금'·'`TICKET_NOT_ISSUED` 건 생산'·보상 ③(compCancel), [docs/features/transfer-refund.md](../features/transfer-refund.md) §3.2·§7.1·§7.2, [docs/data.md](../data.md) `order_cancellation`, docs/api/openapi.yaml `createOpsCaseSystemRefund`·`createOpsCaseCancellationDecision`, docs/design/d5-screen-blueprint.md §7.6, `specs/payment.qnt`(`csConfirm`·`compStart`·`compFence`·`compCancel`), 계획 [docs/review/plans/PRF-175-FIX.md](../review/plans/PRF-175-FIX.md), 원천 [docs/review/plans/PRF-175.md](../review/plans/PRF-175.md) '넘길 결함'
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
- 두 가드는 따로 있어야 한다(시험 리뷰 TR-04). '이미 있으면 마저 해결'은 저장 뒤 해결이 실패한 다시 누름을 끝내고, '저장 충돌 → 409'는 미리 보기 뒤에 겨룬 저장을 막는다. 충돌은 오류 모양으로 가린다: PostgreSQL `23505`이면서 제약이 `approval_request_pkey`인 오류만 409 `approval-conflict`(건 경로는 `case-already-resolved`)로 바꾸고 건은 해결하지 않는다(이긴 요청이 해결한다). 메모리 저장소도 같은 ID면 같은 모양(`code` `23505`, `constraint` `approval_request_pkey`)으로 던진다. 다른 제약의 23505와 그 밖 오류는 그대로 던진다.
- 그래서 해결된 건의 다시 요청, 두 요청의 겨룸, 승인 저장 뒤 건 해결 실패의 다시 누름 모두 승인은 하나다. `cancellation-decision`도 이미 해결한 건이면 ticket-svc·purchase를 부르기 전에 409 `case-already-resolved`다.
- `cancellation-decision`의 다시 누름(시험 리뷰 TR-10): REFUND는 system-refund와 같다(고정 승인 ID의 승인이 이미 있으면 purchase를 부르지 않고 건을 마저 해결한 뒤 409 `case-already-resolved`, 결과 메모 `cancellation-decision:REFUND:{있는 승인의 사유}`). VOID는 승인이 없으므로, 근거의 취소 상태가 이미 VOIDED이고 건이 열려 있으면(앞 VOID가 무효까지 끝내고 건 해결만 실패) ticket-svc를 부르지 않고 이번 사유로 건을 마저 해결한 뒤 409 `case-already-resolved`다. 지금 코드의 `case-cancellation-not-voidable`은 REFUNDED일 때만 남는다.
- 동시 VOID 둘(시험 이의 8): 잠금이나 고정 키를 더하지 않는다. 한 번만 일어나야 하는 효과는 purchase 취소 행 무효의 조건부 갱신(`voidCancellation`, 바꾼 행이 있을 때만 참)이 가르고, ticket-svc `VoidTickets`는 계약상 (주문, 발권 세대)로 멱등이라 두 번 불려도 결과가 같다. 진 요청은 취소 행 무효가 거짓이면 근거의 취소 상태를 다시 읽어, VOIDED면 건을 마저 해결(이미 해결이면 그대로)하고 409 `case-already-resolved`, 그 밖이면 지금처럼 409 `case-cancellation-void-failed`다. 그래서 어떤 겹침에서도 답은 200 하나와 409 `case-already-resolved` 하나이고, 취소 행 무효는 한 번, 건 해결 감사는 한 줄이다. ticket-svc 무효 호출은 한 번 또는 두 번이고 무효가 된 티켓 수의 합은 한 번 몫이다.

### 2. 닫힌 주문의 남은 환급액

- 티켓이 없는 주문 항목의 승인 환급 행은 `ticket_id`에 항목 열쇠(UUID 버전 8(SHA-256(`order-item-refund:` + 주문 ID + `:` + 줄 번호)))를 쓴다. 남은 환급액과 실행 쪽 보호(끝나지 않은 취소 이어 받기, 같은 항목 중복 환급 막기)는 티켓 ID 대신 이 열쇠로 항목을 맞춘다. 같은 항목의 두 번째 진행 중·환급 행은 기존 유일 색인(`order_cancellation_active_key`)이 막는다. 마이그레이션은 없다. 결정 7로 발권 전(APPROVED) 주문은 환급 행을 만들지 않으므로, 이 열쇠를 쓰는 것은 닫힌 FAILED·EXPIRED 주문이다.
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

- 이 표는 시스템 잘못 환불 패널의 글이다. FLAGGED 취소 결정 패널(`cancellation-decision`)의 오류 글은 정하지 않고 지금 글 그대로 둔다(시험 이의 9, 후속).
- 오류 요약 글은 지금 `errorOf` 글('없는 건입니다' 등)처럼 끝 마침표를 붙이지 않는다. 패널의 안내 문장(cs_agent에게 보이는 '…합니다.')은 지금 그대로 둔다. d5 §7.6에는 위 칸을 그대로 옮긴다.

### 6. 건 열기 실패 지표의 뜻

- `purchase_cs_case_open_failures_total{kind}`(`TICKET_NOT_ISSUED`·`CHARGED_ON_CLOSED_ORDER`)는 그 틱에 연 시각을 적지 못해 다음 틱에 다시 보낼 행의 수다(ops 거절·연결 실패·연 시각 쓰기 실패). 지금 코드의 동작이고, payment §2의 'ops-svc에 2xx를 주지 못한 수'를 이 뜻으로 고친다.

### 7. 발권 전(APPROVED) 주문의 시스템 잘못 환불은 보상 세 걸음으로 한다

- 근거: payment §2 '승인 뒤 발권'과 T20은 `TICKET_NOT_ISSUED` 건을 CS가 확인한 결제 취소를 회차 취소와 같은 보상(T20 → COMPENSATED)으로 두고, `specs/payment.qnt`는 `csConfirm` 뒤 `compStart` → `compFence` → `compCancel`이다. 보상은 이미 보낸 발권 호출이 결제 취소 뒤 티켓을 남기는 틈을 막으려고 만든 길이다(OPEN[17], ADR-0355). 지금 purchase `ApprovalRefunds`는 APPROVED 주문의 결제를 바로 취소하고 발권 큐 행(`ticket_issue_job`)을 그대로 두어, 재시도 중인 주문은 다시 발권되고 멈춘 주문은 CS 다시 발권이 받아들인다.
- 실행: `SYSTEM_FAULT_REFUND` 실행이 APPROVED 주문을 만나면 결제사 취소·티켓 취소·환급 행을 직접 하지 않고, 그 주문의 보상을 사유 `EXCEPTION`으로 시작한다(booking 모듈의 기존 보상 저장소 `start`: 발권 큐 행을 잠그고 지운 뒤 APPROVED일 때만 `order_compensation` STARTED). 나머지는 기존 보상 실행기가 한다: ticket-svc `BlockTicketIssuance`(사유 `EXCEPTION`) → 그 답을 받은 뒤 payment-svc `CancelPayment`(취소 ID `compensation:{주문 ID}`의 UUID 버전 8, 사유 `EXCEPTION`) → 주문 T20·행 COMPENSATED.
- 금액(시험 리뷰 TR-01): 보상은 결제를 전액 취소하므로 승인 금액은 주문 항목 합계와 같아야 한다. 다르면(합계보다 1원 적거나 많음, 0원, 여러 줄 주문의 한 줄 몫) 보상을 시작하기 전에 지금 규칙 그대로 422 `approval-refund-amount-mismatch`이고 보상 행·큐 행·호출은 그대로다. 같은 검사를 이미 있는 보상 행(STARTED·FENCED·COMPENSATED, 사유 `EXCEPTION`)에 답할 때도 한다. 이 갈래를 남은 환급액 검사 앞에 두는 것은 COMPENSATED의 남은 환급액이 0원(결정 2)이라 같은 보상의 다시 실행이 409가 되지 않게 하려는 것이고, 금액 검사를 건너뛰는 뜻이 아니다.
- 답: 보상 행이 STARTED·FENCED면 `REFUND_PENDING`, COMPENSATED면 `REFUNDED`이고 `cancellationId`는 보상 취소 ID다. 보상 행이 FAILED면 2xx가 아닌 409 `approval-refund-conflict`라 ops는 승인을 FAILED와 실행 실패 건으로 남긴다.
- 겹침: 주문마다 보상 행이 하나라(기본 키 `order_id`) 같은 승인 ID의 다시 실행과 같은 주문의 다른 승인 모두 그 보상 하나의 상태로 답하고, 결제 취소는 한 번이다. 이미 있는 보상 행의 사유가 `EXCEPTION`이 아니면(회차 취소 보상) 409다(결정 2와 같다). 시작이 `NOT_APPROVED`(그사이 발권돼 CONFIRMED)면 409이고, 승인자가 다시 승인하면 같은 승인 ID로 발권된 주문의 길(티켓 취소·환급)을 탄다.
- 이미 날아간 발권 호출과의 겨룸: 보상 시작은 발권 성공 반영과 같은 '큐 행 → 주문 행' 잠금 차례로 큐 행을 지우므로, 늦게 온 발권 답은 큐 행이 없어 CONFIRMED를 쓰지 않는다. ticket-svc가 이미 만든 티켓은 발권 막기가 VOIDED·키 폐기하고, 막은 뒤의 발권은 `FAILED_PRECONDITION`이다. 결제 취소는 막기의 답 뒤에만 한다. ticket-svc는 바꾸지 않는다(HOT-161의 `BlockTicketIssuance`, 사유는 200자 안의 아무 글).
- APPROVED 주문의 재량 면제·미성년자 계약 취소 실행은 결제를 건드리지 않고 409다 [가정](발권이 끝난 뒤 한다). 보상 연결이 조립되지 않았을 때도 APPROVED 주문은 409다.

### 8. 재량 면제로 환급한 몫도 '이미 환급한 몫'이다

- ADR-0400 결정 4의 '이미 환급한 몫'에는 재량 면제(transfer-refund §3.2·§7.2, 티켓을 취소하지 않고 면제분만 부분 취소로 더 환급)도 든다. 재량 면제 행의 `ticket_id`는 지금처럼 기록용 UUID다(진짜 티켓 ID를 쓰면 그 표의 뒤 취소가 막힌다).
- 항목의 남은 환급액(시험 리뷰 TR-06에서 값을 채움) = 단가 − 그 항목의 VOIDED 아닌 환급 행 금액(티켓 취소 행, 티켓 없는 항목은 항목 열쇠 행) − 그 항목에 붙인 면제 몫이고 0원 아래로 내려가지 않는다. 이미 취소된 항목(VOIDED 아닌 티켓 취소 행이 있음)의 남은 값은 그 취소가 남긴 공제다.
- 면제 몫 붙이기: 그 주문의 VOIDED 아닌 면제 행 합을 (가) 이미 취소된 항목의 남은 공제에 줄 번호 차례로, (나) 남으면 취소되지 않은 항목에 줄 번호 차례로 붙인다. 남은 값이 0원인 항목은 건너뛰고, 한 항목의 남은 값을 넘는 몫은 다음 항목으로 넘어간다. 재량 면제는 질병·사망 같은 사유의 공제 면제(POL-038 ②)라 공제부터 갚는다.
- 재량 면제 실행은 이미 환급으로 끝난 티켓 취소 행이 있어도 막지 않는다(공제 면제가 바로 그 경우다). 면제는 티켓을 취소하지 않으므로 주문 상태 옮기기(T22~T25)의 '취소한 항목'·'환급한 항목' 셈에 재량 면제 행을 넣지 않는다(시험 이의 10). 면제 뒤 주문 상태는 그대로이고(CONFIRMED는 CONFIRMED, PARTIALLY_REFUNDED는 그대로) 주문 사건도 내지 않는다. 면제분은 PEAKET이 부담한다(docs/planning/03 POL-038 ② 정산 줄)는 지금 정본 그대로이고 이 결정은 정산을 바꾸지 않는다. 끝나지 않은 취소(REQUESTED·REFUND_PENDING)가 있으면 지금처럼 409, 금액 상한은 남은 환급액 합이다.
- 시스템 잘못 환불·미성년자 계약 취소는 이미 취소된 티켓을 다시 취소하지 않는다. 이미 취소된 항목에 남은 공제가 있으면 지금처럼 409 `approval-refund-conflict`다(그 공제는 재량 면제로만 돌려준다). 남은 공제가 0원이면 남은 값이 있는 취소되지 않은 항목만 대상이고, 승인 금액은 그 합과 같아야 한다. 면제로 남은 값이 0원이 된 취소되지 않은 티켓은 취소하지 않는다(지금 실행 규칙).
- 그래서 면제 뒤의 두 번째 면제·시스템 잘못 환불이 결제액을 넘는 금액으로 승인되지 않는다.

### 9. 보상이 실패하면 CS 처리함 '환급 실패' 건을 연다

- 근거: payment §2 '보상 세 걸음의 첫 구현'의 상태 줄 'FAILED는 사람이 확인할 때까지 남는다(CS 처리함 건은 PRF-175)'. 보상 전체가 대상이라 사유 `EVENT_CANCELLED`(회차 취소)와 `EXCEPTION`(결정 7의 CS 확인) 모두다. 결정 7로 미발권 환급이 보상을 타면서, 보상이 실패해도 승인은 이미 DONE이라 이 건이 사람이 아는 유일한 길이다.
- 종류: 새 종류를 만들지 않고 ops가 이미 받는 `REFUND_FAILED`(transfer-refund §7.1 '환급 실패'·'일괄 환불 실패', d5 §7.6 3396·3419행)에 category `COMPENSATION` [가정]을 쓴다. 대상(`sourceId`·`targetRef`)은 주문 ID다. 받는 종류·`CsCase.kind`·asyncapi `CaseRequestedKind`를 바꾸지 않으므로 계약 생성물(gen)도 바뀌지 않는다.
- 보내는 길: 기존 purchase 건 요청 길(결정 6·ADR-0400 결정 3과 같은 꼴)이다. 보상 실행기 틱 끝이 FAILED이면서 건을 아직 열지 않은 보상 행을 100건 [가정]까지 골라 ops 내부 HTTP `POST /internal/v1/cs-cases`(내부 토큰, 5초 [가정])로 연다. 본문은 `{ eventKey, kind: 'REFUND_FAILED', sourceId: 주문 ID, category: 'COMPENSATION', createdAt: 보상이 FAILED가 된 시각 }`이고 금액·사유 글·결제 참조·계좌는 싣지 않는다. eventKey는 UUID 버전 8(SHA-256(`CsCase:REFUND_FAILED:COMPENSATION:` + 주문 ID))로 고정한다(주문마다 보상이 하나다). 2xx·`accepted: true`를 받은 행만 연 시각을 적고, 그 밖에는 지표 `purchase_cs_case_open_failures_total{kind="COMPENSATION_FAILED"}`를 올린 뒤 다음 틱에 같은 eventKey로 다시 보낸다(ops가 한 건으로 모으고 해결 뒤에도 새 건을 열지 않는다).
- 저장: `order_compensation`에 칸 `failure_case_opened_at`(건을 ops가 2xx로 받은 시각)과 부분 색인(`status = 'FAILED' AND failure_case_opened_at IS NULL`)을 더한다. purchase 마이그레이션 하나(번호는 감독 확인, 지금 마지막은 0047). 이미 FAILED인 옛 행도 칸이 비어 첫 틱에 열린다.
- 기한·담당: `REFUND_FAILED`의 기존 규칙(결과 3영업일, 시작은 건 요청 시각, ops `case-deadlines.ts`)과 같고, CS 담당자(cs_agent·cs_lead)의 목록에 나온다. 기한 경보는 transfer-refund §7.1 첫 구현의 `CS_CASE_DUE_SOON`·`CS_CASE_OVERDUE` 그대로다.
- 해결 길: 담당자는 건의 대상 주문으로 결제사 관리 화면과 조회 API에서 그 결제를 본다(RB-19 '조회 API로 상태 동기화'). 이미 취소됐으면 그 사실, 가상계좌라 환불 계좌가 필요하면 결제자에게 계좌를 받아 결제사에서 환불한 것, 결제사가 거절했으면 결제사에서 직접 취소한 것을 결과 메모(1~2,000자)에 적고 처리함 갱신으로 해결한다. 원인 코드는 건에 싣지 않고 `order_compensation.last_error`와 SEV2 로그에 있다. 보상 행을 같은 취소 ID로 다시 돌리는 재처리 버튼은 정본에 없어 두지 않는다.

## 결과

- 정본 반영(구현 커밋 묶음에서): openapi `createOpsCaseSystemRefund` 409 설명에 `case-already-resolved`와 COMPENSATED 0원, `createOpsCaseCancellationDecision` 409에 `case-already-resolved`(contracts·api-client gen을 함께), transfer-refund §7.1 '닫힌 주문에 과금' 행과 §7.2 첫 구현(건마다 승인 하나, 건 경로의 요청 역할), payment §2 153행(COMPENSATED 0원, 티켓 없는 항목 열쇠)·175행(결정 6), data.md `order_cancellation.ticket_id`(항목 열쇠)·`order_compensation.reason`(`EXCEPTION`), d5 §7.6 상태 표에 결정 5의 행. 결정 7·8: payment §2 '승인 뒤 발권'과 '보상 세 걸음의 첫 구현'의 '들어오는 길'에 CS 확인(사유 `EXCEPTION`) 한 줄, transfer-refund §7.2 '실행' 줄에 발권 전 주문은 보상으로 한다는 것과 재량 면제 몫을 뺀다는 것. 결정 9: payment §2 보상 상태 줄의 '(CS 처리함 건은 PRF-175)'를 결정 9의 길로, 175행 지표 종류에 `COMPENSATION_FAILED`, transfer-refund §7.1 '환급 실패' 행과 d5 §7.6 3396행에 category `COMPENSATION`(보상 실패)과 해결 길, data.md `order_compensation.failure_case_opened_at`.
- 남는 한계: 보상이 FAILED로 끝나면(가상계좌의 환불 계좌 없음 등) 승인은 이미 DONE(`REFUND_PENDING`)이고, 결정 9의 건이 사람에게 알리지만 보상을 다시 돌리는 길은 없어 결제사에서 손으로 처리한다. 회차 취소 보상 실패 건의 기한은 '회차 취소 확정 뒤 3영업일'(d5 3419행)이 아니라 건 요청 시각부터다(기존 일괄 환불 실패 건 생산자와 같다). 승인 업무가 반려·기한 만료되면 건은 요청 때 이미 해결이라 다시 요청할 길이 없다(알림만 간다). 다른 건(다른 발권 세대의 미발권, FLAGGED)이 같은 주문에 승인 업무를 하나 더 만들 수 있고, 둘이 동시에 실행되면 돈은 payment-svc 원장이 막지만 실행 결과는 어긋날 수 있다. payment-svc 거절을 '결과 모름'으로 읽는 purchase 어댑터는 그대로다.

## 대안

- **승인 저장과 건 해결을 ops DB 한 트랜잭션에**: 반쯤 끝난 상태가 없지만 두 모듈의 저장소를 한 트랜잭션으로 묶는 새 포트가 필요하다. 고정 승인 ID로 같은 결과(승인 하나)를 얻고 다시 누름이 마저 끝낸다. 채택하지 않는다.
- **승인 업무에 원천 건 칸과 부분 유일 색인(ops 마이그레이션)**: 효과가 같고 마이그레이션이 는다. 채택하지 않는다.
- **티켓 없는 행의 `ticket_id`를 비움**: 칸이 NOT NULL이고 진행 중 유일 색인이 그 칸에 걸려 purchase 마이그레이션이 필요하다. 채택하지 않는다.
- **COMPENSATED 늦은 과금을 그대로 환불 대상으로**: 원장이 이미 전액 취소돼 실행이 거짓 성공으로 끝난다. 채택하지 않는다.
- **(결정 7) 환급 실행 안에서 큐 행 지움·발권 막기·결제 취소를 직접**: 보상 실행기와 같은 일을 두 곳에 두게 되고, 막기 일시 실패의 다시 보내기·임대를 또 만들어야 한다. 채택하지 않는다.
- **(결정 9) 새 건 종류 `COMPENSATION_FAILED`**: 받는 종류·openapi·asyncapi·avro·생성물이 모두 늘고 F-06-4의 asyncapi 변경과 겹친다. 처리 행동이 '환급 실패'와 같아 채택하지 않는다.
- **(결정 9) 마이그레이션 없이 FAILED 행의 `next_attempt_at`을 '건 열기 다음 시각'으로 다시 쓰기**: 칸 하나가 두 뜻이 되고 보상 저장소의 `failed` 동작과 BAT-011 시험이 바뀐다. 다른 건 생산자(`not_issued_case_opened_at`·`case_opened_at`)와 같은 꼴의 칸이 낫다. 감독이 마이그레이션을 막으면 이 안을 쓴다.
- **(결정 7) 보상 행에 승인 ID 칸(purchase 마이그레이션)**: 같은 승인의 다시 실행과 다른 승인을 가를 수 있으나, 주문마다 보상이 하나이고 결제 취소 ID가 주문에 묶여 돈의 결과가 같다. 채택하지 않는다.

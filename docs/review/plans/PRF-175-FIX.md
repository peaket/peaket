# 묶음 계획: PRF-175-FIX — 시스템 잘못 환불 이중 승인·티켓 없는 주문의 남은 환급액·EXPIRED 승인 막힘 고침

- 등급 A(돈), 코드 묶음. 시험 먼저(ADR-0372) → 시험 리뷰 → 고정 → 구현 → 구현 리뷰(ADR-0381). 원천은 [PRF-175](PRF-175.md) '넘길 결함' 1~11과 '시험 리뷰' TR-01·TR-02·TR-04다(재현 본문은 그 파일). 정본이 비어 정한 것은 [ADR-0423](../../adr/0423-case-system-refund-one-approval-and-closed-order-refundable.md)(초안, 이 커밋)에 있다. 값은 이 파일에 옮기지 않는다.
- 마이그레이션: ops는 없다. purchase는 D14(보상 실패 CS 건)의 `order_compensation.failure_case_opened_at` 하나(번호 0048 예정, **감독 확인 필요**). 새 경보 없음, 지표는 기존 `purchase_cs_case_open_failures_total`에 종류 값 `COMPENSATION_FAILED` 하나.

## 1. 결함별 판정과 고칠 방향

op = `services/ops-svc/src/modules`, pu = `services/purchase-svc/src/modules`.

| # | 결함(원천) | 판정 | 정본 근거(위치) | 기대 동작 |
| --- | --- | --- | --- | --- |
| D1 | 해결된 건에 다시 요청하면 201·승인 둘(넘길 1, 9 (b)(c)) | 결함, 두 종류(`CHARGED_ON_CLOSED_ORDER`·`TICKET_NOT_ISSUED`) | transfer-refund §7.1 첫 구현 '해결된 건은 다시 고치지 못한다', openapi `createOpsCaseTicketReissue` 409 | 409 `case-already-resolved`, purchase 호출·승인 0(ADR-0423 결정 1) |
| D2 | 동시 두 요청 둘 다 201(넘길 2) | 결함 | 같음, ADR-0400 결정 4 | 201 하나·409 `case-already-resolved` 하나·승인 하나. 승인 ID를 건에서 고정(결정 1) |
| D3 | 승인 저장 뒤 건 해결 쓰기가 실패하면 다시 누름에 승인 둘(넘길 9 (a), TR-02) | 결함 | transfer-refund §7.2 '승인 ID가 멱등키' | 첫 호출 5xx·승인 1·건 OPEN, 다시 누르면 건을 마저 해결하고 409·승인 그대로 1 |
| D4 | 티켓 없는 주문은 환급 뒤에도 남은 환급액 그대로(넘길 7) | 결함(코드로 확인). 돈은 payment-svc 원장이 막지만 purchase에 환급 둘·승인 거짓 DONE | ADR-0400 결정 4 '주문 항목 합계 − 이미 환급한 몫', data.md `order_cancellation` 진행 중 유일 | 항목 열쇠로 맞춰 0원, 다른 승인 ID 실행은 409 `approval-refund-conflict`·결제 호출 0(결정 2) |
| D5 | EXPIRED 닫힌 주문 승인이 `TARGET_CHANGED`(넘길 8, TR-01) | 결함 | payment §2 '닫힌 주문에 과금'(닫힌 셋), transfer-refund §7.2 T10~T12 | `changed`가 FAILED·EXPIRED·COMPENSATED에 `OK`, REFUNDED는 그대로 바뀜(결정 3) |
| D6 | COMPENSATED 늦은 과금의 남은 환급액(넘길 3) | **이중 출금은 아니다**(까닭은 ADR-0423 맥락 '판정'). 그러나 D4와 같은 거짓 DONE·환급 기록 둘이 생겨 막는다 | ADR-0400 결정 4, payment §2 보상 ③, ADR-0355 결정 3·4 | 남은 환급액 0원 → 건 경로 409 `case-nothing-to-refund`·건 그대로, 실행은 409·결제 호출 0(결정 2) |
| D7 | cs_lead가 요청해도 `requestedBy.role`이 `cs_agent`(넘길 6) | 단순 버그(감사·보기에 실제와 다른 역할) | transfer-refund §3.2, openapi `createOpsCaseSystemRefund` x-peaket-roles | 건 경로는 실제 역할 `cs_lead`로 남고, 일반 경로의 cs_lead 요청은 그대로 403(결정 4) |
| D8 | (계획이 찾음) `cancellation-decision`도 해결 상태를 안 보고 REFUND마다 승인을 만듦 | D1·D2와 같은 꼴(같은 파일) | transfer-refund §7.1, openapi `createOpsCaseCancellationDecision` | 해결된 건 409(ticket-svc·purchase 호출 0), REFUND 동시 둘이면 승인 하나 |
| D9 | 환불 409·404·403 화면 글(넘길 4) | 결함(모든 409가 '이미 해결한 건') | d5 §7.6 SCR-045 상태 표(3428행 머리, '먼저 고친 건' 3436행)와 건 종류 표 3394·3395행에 글 없음 | [가정] 글은 ADR-0423 결정 5. 구현이 상태 표 '먼저 고친 건' 뒤에 '시스템 잘못 환불 거절' 행을 더한다 |
| D10 | 후보 표 메모리 짝과 운영 짝의 계약(넘길 10, TR-04) | 시험 빈칸(제품 코드 그대로) | ADR-0400 결정 3, 안티패턴 TA-C09 | 같은 계약 시험표를 두 짝에 돌리고 메모리 짝이 운영 짝의 검증을 따른다 |
| D11 | 연 시각 쓰기 실패 때 열기 실패 지표(넘길 11) | 정본 글과 코드가 갈림(두 종류 같은 동작) | payment §2 175행, ADR-0400 결정 3 | 코드 그대로, 정본 글을 고친다(결정 6). 지표 단언을 되살린다 |
| - | 사유 길이 단위(넘길 5) | 결함 아님(PRF-175 S-08이 양쪽 경계를 지킴) | openapi 코드 포인트 | 할 일 없음 |
| D12 | 미발권(APPROVED) 주문을 환급해도 발권 큐 행이 남아 다시 발권되고 CS 다시 발권이 받아들임(감독 결정 ③, 시험 이의 2, FX-12) | 결함(돈·좌석, 코드 판독) | payment §2 '승인 뒤 발권'·T20, `specs/payment.qnt` `csConfirm` → `compStart`·`compFence`·`compCancel`, ADR-0355, ADR-0106 결정 3 | 시스템 잘못 환불 실행이 사유 `EXCEPTION` 보상을 시작하고 기존 보상 실행기가 발권 막기 → 결제 취소 → T20(ADR-0423 결정 7). ticket-svc 몫 없음 |
| D13 | 재량 면제 행이 남은 환급액을 깎지 않음(시험 이의 1) | 결함: 면제 뒤 두 번째 면제·시스템 잘못 환불이 결제액을 넘게 승인된다(돈은 원장이 막고 장부가 어긋남) | ADR-0400 결정 4, transfer-refund §3.2·§7.2 '재량 면제는 면제분만 부분 취소' | 면제 행 합을 줄 번호 차례로 항목에서 깎는다(ADR-0423 결정 8) |
| D14 | 보상이 FAILED로 끝나도 CS 처리함 건이 없음(감독 결정 ③-2, 계획 §7이 남긴 위험) | 빠짐(정본이 PRF-175 몫으로 적음). D12로 미발권 환급도 보상을 타서 더 무겁다 | payment §2 '보상 세 걸음의 첫 구현' 상태 줄 '(CS 처리함 건은 PRF-175)', transfer-refund §7.1 '환급 실패'·'일괄 환불 실패', d5 §7.6 3396·3419행, RB-19 | 보상 실행기 틱 끝이 FAILED 보상(두 사유 모두)마다 `REFUND_FAILED`·category `COMPENSATION`·대상 주문 건을 고정 eventKey로 연다. 결과 3영업일, CS 담당자, 결제사에서 확인·처리 뒤 메모로 해결(ADR-0423 결정 9) |

## 2. 손댈 파일(구현 담당)

- **ops**: `op/cases/inbound/ops-cases.controller.ts`(`systemRefund`·`cancellationDecision` 차례와 고정 승인 ID, 실제 역할), 새 `op/cases/domain/case-action-approval.ts`(고정 승인 ID 함수, `compliance/domain/takedown-report.ts`의 UUIDv8 꼴), `op/approvals/application/approval-lifecycle.ts`(`request` 선택 인자, 같은 ID 저장 충돌 → 409 `approval-conflict`), `op/approvals/domain/approval-lifecycle.ts`(건 경로 요청 역할), `op/approvals/adapters/memory-lifecycle-store.ts`(같은 ID `insert`를 던짐, Drizzle 기본 키와 같게), `op/approvals/adapters/service-ports.ts`(`changed`에서 EXPIRED 뺌). 컨트롤러 두 경로의 건 해결 시각은 `Date.now()` 대신 주입 시계(`CsCases`의 시계를 쓰는 길)로 한다(시험 이의 7).
- **purchase**: `pu/refund/domain/cancellation.ts`(항목 열쇠 함수, `CancellationOrderView.lineNo`), `pu/refund/adapters/db/drizzle-cancellation.ts`(`byOrder`가 줄 번호를 읽고 열쇠로 맞춤, COMPENSATED 0원, 재량 면제 행 깎기, 주문 상태 옮기기 셈에서 재량 면제 행 빼기), `pu/refund/application/approval-refund.ts`(`#createAll`·`allTickets`·`remainingByTicket`이 열쇠를 씀, APPROVED·COMPENSATED 주문 갈래), `pu/refund/domain/ports.ts`(보상 포트), `pu/refund/refund.module.ts`·`src/start.ts`·`src/relay-app.ts`(그 포트에 booking `DrizzleCompensation`을 꽂음, 승인 환급을 조립하는 곳만). booking 보상 코드와 ticket-svc는 바꾸지 않는다.
- **purchase D14(보상 실패 CS 건)**: 새 마이그레이션(0048 예정, 감독 확인 필요: `order_compensation.failure_case_opened_at`·부분 색인)과 `migrations/meta` 스냅샷(drizzle 생성기로), `pu/booking/adapters/db/schema.ts`, `pu/booking/domain/compensation.ts`(`CompensationJobs`에 `pendingFailureCases(limit)`·`markFailureCaseOpened(orderId, nowMs)`, 건 요청 포트 `CompensationFailureNotice`, eventKey 함수), `pu/booking/adapters/db/drizzle-compensation.ts`, 새 `pu/booking/adapters/http-compensation-failure-notice.ts`(`http-charged-closed-order-notice.ts`와 같은 꼴), `pu/booking/application/compensation.ts`(`CompensationRunner` 틱 끝 열기), `pu/refund/adapters/prom-cs-case-signals.ts`(종류 값 `COMPENSATION_FAILED`), `src/start.ts`·`src/relay-app.ts`(ops 주소가 있으면 알림 어댑터를 꽂음). 시험 대역이 `CompensationJobs`를 구현하므로 두 새 메서드는 선택 칸으로 둔다(없으면 열지 않음). ops 코드는 바꾸지 않는다(받는 종류·기한 규칙 그대로).
- **화면**: `apps/console-host/src/pages/cs-inbox/model/live.ts`(`errorOf`에 맥락 인자), 그 패널 배선(`cs-inbox/ui/`)이 맥락을 넘김.
- **계약·정본**: ADR-0423 '결과'의 목록(openapi 두 경로 409 설명 → `pnpm --filter @peaket/contracts gen`·`@peaket/api-client gen` 생성물 함께, transfer-refund §7.1·§7.2, payment §2 153·175행, data.md `order_cancellation.ticket_id`, d5 §7.6).
- ASVS 추적 표 `docs/security/asvs/transfer-refund.md` v5.0.0-2.3.3·2.3.4(업무 트랜잭션·잠금)·16.2.1(감사 메타데이터)에 걸리고 새 행은 없다. 구현 리뷰가 그 행을 본다.

## 3. 공개 인터페이스

- ops `ApprovalLifecycle.request(input, actor, options?: { approvalId?: string; origin?: 'CASE_ACTION' })`. `approvalId`는 소문자 UUID만. 저장 충돌은 오류 모양(PostgreSQL `23505`·제약 `approval_request_pkey`)으로만 가려 `ProblemError` 409 `approval-conflict`로 바꾸고, 다른 제약의 23505·그 밖 오류는 그대로 던진다. `MemoryApprovalLifecycleStore.insert`는 같은 ID면 같은 모양(`code`·`constraint`)의 오류를 던진다(ADR-0423 결정 1, 시험 리뷰 TR-04). `origin: 'CASE_ACTION'`이면 `SYSTEM_FAULT_REFUND`의 요청 역할에 `cs_lead`를 더하고 `requesterRole`은 넘긴 역할 그대로.
- ops HTTP: `POST /v1/ops/cases/{caseId}/system-refund`의 차례는 ADR-0423 결정 1. 마저 해결할 때 결과 메모 `system-refund:{있는 승인의 사유}`. `cancellation-decision`은 종류 검사 뒤 해결된 건 409 `case-already-resolved`, REFUND는 고정 승인 ID. 다시 누름(시험 리뷰 TR-10): REFUND는 승인이 이미 있으면 마저 해결(메모 `cancellation-decision:REFUND:{있는 승인의 사유}`) 뒤 409, VOID는 근거의 취소가 이미 VOIDED이고 건이 열려 있으면 ticket-svc를 부르지 않고 이번 사유로 마저 해결 뒤 409 `case-already-resolved`. 동시 VOID(시험 이의 8): 취소 행 무효(`voidCancellation`)가 거짓이면 취소 상태를 다시 읽어 VOIDED면 마저 해결 뒤 409 `case-already-resolved`, 아니면 409 `case-cancellation-void-failed`. 잠금은 더하지 않는다.
- ops `HttpApprovalLifecyclePorts.changed`: 주문 근거 `orderStatus`가 `REFUNDED`·`CANCELED`·`CANCELLED`일 때만 `TARGET_CHANGED`.
- purchase `DrizzleCancellationOrders.byOrder`: 티켓 없는 항목의 `refundableAmount`는 단가 − 그 항목 열쇠의 VOIDED 아닌 행 합, 주문 COMPENSATED면 모든 항목 0. 그다음 VOIDED 아닌 재량 면제 행 합을 (가) 이미 취소된 항목의 남은 공제에 줄 번호 차례로, (나) 남으면 취소되지 않은 항목에 줄 번호 차례로 깎는다. 0원 항목은 건너뛰고 넘친 몫은 다음 항목으로(ADR-0423 결정 8, 시험 리뷰 TR-06). `ApprovalRefunds`는 재량 면제에 한해 '이미 환급된 티켓 기록' 409를 하지 않는다(끝나지 않은 취소 409는 그대로).
- purchase 주문 상태 옮기기(시험 이의 10): `DrizzleCancellationWrites.create`·`updateStatus`가 `orderTransitionAfterCancel`에 넘기는 '취소한 항목'·'환급한 항목' 수에서 `approval_kind` `DISCRETIONARY_WAIVER` 행을 뺀다. 면제만 한 주문의 상태와 주문 사건은 그대로다(ADR-0423 결정 8).
- purchase `ApprovalRefundDeps.compensations?: { start(i: { orderId; reason; nowMs }): Promise<StartCompensationWriteResult>; get(orderId): Promise<{ status; reason } | undefined> }`(booking `CompensationJobs`의 `start`·`get` 모양이라 `DrizzleCompensation`이 그대로 맞는다. 선택 칸이라 기존 시험의 조립은 그대로 컴파일된다). `execute`는 `#approvalRows` 다음, 남은 환급액 검사 전에 주문 상태를 본다(COMPENSATED 다시 실행이 0원 409가 되지 않게. 금액 검사는 이 갈래에서도 먼저 한다: 승인 금액 ≠ 주문 항목 합계면 보상을 시작하기 전에 422 `approval-refund-amount-mismatch`, 시험 리뷰 TR-01): APPROVED는 결정 7(사유 `EXCEPTION`, 답 `REFUND_PENDING`·`REFUNDED`·409), COMPENSATED는 보상 행 사유가 `EXCEPTION`이면 `REFUNDED`·아니면 409. 포트가 없거나 종류가 시스템 잘못 환불이 아니면 APPROVED는 409, 결제·티켓 호출 0.
- purchase D14: `CompensationRunnerDeps.failureNotice?: CompensationFailureNotice`(`open({ orderId, failedAtMs, nowMs }): Promise<void>`, 2xx·`accepted: true`가 아니면 던짐)와 `failures?`(지표). 틱 끝에 `pendingFailureCases(100)` → 행마다 `open` → `markFailureCaseOpened`. 한 행 실패는 그 행만 다음 틱, 후보 읽기 실패는 던지지 않음. 본문·eventKey는 ADR-0423 결정 9.
- 화면 `errorOf(e, context?: 'system-refund')`. 맥락이 없으면 지금 글 그대로. `cancellation-decision` 맥락은 두지 않는다(시험 이의 9, ADR-0423 결정 5).

## 4. 시험 목록(시험 담당)

이름은 `P-T39 ②`·`P-T39 ③`(보상 걸음)·`P-T39 ④`(FLAGGED는 `P-T19 ②`, 재량 면제는 `R-T26 ②`) 뒤에 `PRF-175-FIX FX-NN 세부 N`(원 숫자는 정본 것 하나만, 시험 리뷰 TR-15). 단언 값은 정본·ADR-0423에서(코드 상수를 가져오지 않음). PRF-175 '넘길 결함' 1·2·7의 재현 본문은 그대로 가져오고 이름 앞머리만 바꾼다. 'peaket-test-antipatterns'와 architecture §8.6 '자주 놓친 결함'을 먼저 읽는다. 장애 주입은 저장소 어댑터 경계에서만 한다(`MemoryCsCaseStore.prototype.update`·`memory-lifecycle-store.ts`의 `MemoryApprovalLifecycleStore.prototype.insert`를 한 번 던지게, 업무 로직은 진짜).

| ID | 넣을 곳 | 내용과 기대 | 기준 트리 |
| --- | --- | --- | --- |
| FX-01 | op `test/cs-charged-closed-case.test.ts` | ① 넘길 결함 1 본문 ② 같은 표를 `TICKET_NOT_ISSUED` 건으로. 둘 다 두 번째 409 type `case-already-resolved`, 승인 1, purchase 근거 호출이 첫 요청 뒤 늘지 않음 | 실패 |
| FX-02 | 같은 파일, 새 op `test-int/case-system-refund.int.test.ts` | ① 넘길 결함 2 본문 ② `TICKET_NOT_ISSUED` ③ 실제 PostgreSQL(AppModule DB 조립, 근거·실행 포트만 대역)에서 동시 둘 → `[201, 409]`, `approval_request` 그 대상 1행, 건 해결 감사 1줄 | 실패, ③ Docker |
| FX-03 | op 같은 파일 | ① 해결 쓰기 한 번 실패 → 첫 응답 5xx·승인 1·건 OPEN·실행 0 → 다시 → 409·승인 1(같은 ID)·건 RESOLVED·결과 메모는 첫 사유 ② 승인 저장 한 번 실패 → 5xx·승인 0·건 OPEN → 다시 → 201·승인 1 | ① 실패, ② 통과(이미 있는 동작, 승인 쓰기를 건 해결 뒤로 옮기면 빨개짐) |
| FX-04 | pu `test-int/approval-refund.int.test.ts` | ①② 넘길 결함 7 본문 ③ 두 줄(10,000·5,000원) 티켓 없는 주문: 환급 전 15,000, 뒤 0, 행 둘의 `ticket_id`가 서로 다르고 같은 승인 ID 다시는 행 그대로 ④ 같은 항목에 다른 승인으로 행을 넣으면 `CONFLICT`(유일 색인) ⑤ 회귀: 티켓 있는 CONFIRMED 주문에서 한 티켓을 환급한 뒤 남은 환급액은 나머지 티켓 값이고 새 행은 그 티켓 ID(재량 면제 몫은 FX-13·ADR-0423 결정 8, 시험 리뷰 TR-15로 고침) | ①~④ 실패, ⑤ 통과 |
| FX-05 | 새 pu `test/fixtures/closed-order-approval-basis.json`, pu int 같은 파일, 새 op `test/approval-basis-http-ports.test.ts` | ① purchase: FAILED·EXPIRED·COMPENSATED 닫힌 주문(티켓 없음)의 `ApprovalBasisOrders.basis` JSON = fixture(주문·결제자·시각 자리표시) ② ops: 로컬 HTTP 서버가 fixture를 답하고 실제 `HttpApprovalLifecyclePorts`로 `basis` 남은 환급액 = fixture, `changed`는 셋 모두 `OK`, REFUNDED는 `TARGET_CHANGED` ③ 그 포트를 꽂은 AppModule(실행만 대역)에서 EXPIRED 주문 건 → 요청 → `tick()` 뒤에도 PENDING → 다른 cs_lead 승인 → DONE·실행 1번(10,000) | ① COMPENSATED만 실패 ② EXPIRED 실패 ③ 실패 |
| FX-06 | pu int, op FX-05 파일 | ① 보상 완료(`order_compensation` COMPENSATED) 주문: 근거 0, 실행 409 `approval-refund-conflict`·결제 호출 0 ② ops: COMPENSATED fixture로 건 경로 409 `case-nothing-to-refund`·건 OPEN·승인 0 | ① 실패 ② 통과(ops는 0원을 이미 막음) |
| FX-07 | op cs-charged-closed | cs_lead 건 요청의 `requestedBy`가 그 계정·`cs_lead`. 일반 경로 cs_lead `SYSTEM_FAULT_REFUND` 403 `approval-role-required`. 요청자 승인 403, 다른 cs_lead → DONE | 첫 단언 실패 |
| FX-08 | op `test/approval-assembly-review-fix.test.ts` | ① 해결된 FLAGGED 건에 VOID·REFUND → 409 `case-already-resolved`, `voidOrder`·`voidCancellation`·근거 호출 0 ② REFUND 동시 둘 → 200 하나·409 하나·승인 1 | 실패 |
| FX-09 | ch `cs-inbox/model/live.test.mjs` | 맥락 `system-refund`의 다섯 답 → ADR-0423 결정 5 글. 맥락 없는 409는 지금 글 그대로(회귀) | 실패 |
| FX-10 | 새 pu `test/charged-closed-case-contract.ts`(시험 보조), unit prf175, int charged-closed-case | 같은 계약 표(주문당 한 행, 열지 않은 것만, 연 시각 한 번, 같은 시각 주문 ID 차례, `limit` 1·0 경계, UUID 아님·정수 아닌 시각 RangeError)를 메모리 짝과 Drizzle 짝에. 메모리 짝을 맞추고 '운영 짝만' 주석을 지움(FK 23503은 Drizzle만) | 시험만(제품 코드 그대로): 메모리 짝을 맞춘 시험 커밋에서 통과 |
| FX-11 | pu prf175 | ops 2xx 뒤 연 시각 쓰기 실패 → 열기 실패 지표 `CHARGED_ON_CLOSED_ORDER` +1·다음 틱 다시 보냄(ADR-0423 결정 6) | 통과(이미 있는 동작) |
| FX-12 | pu `test-int/prf175fix-approval-refund.int.test.ts`(시험 담당이 고칠 몫) | 세부 1·2는 그대로 둔다. `harness()`의 `ApprovalRefunds`에 `compensations`(운영 `DrizzleCompensation`)를 꽂는다. 더할 것(ADR-0423 결정 7): 세부 3 APPROVED 주문 실행 → 답 `REFUND_PENDING`, `order_compensation` STARTED·사유 `EXCEPTION`, 큐 행 0, 실행이 부른 결제·티켓 취소 0, 환급 행 0. 세부 4 이어서 실제 `CompensationRunner` 틱(발권 막기·보상 결제 취소는 포트 기록 대역) → 막기 한 번(사유 `EXCEPTION`)이 결제 취소보다 먼저, 결제 취소 ID = UUIDv8(`compensation:` + 주문 ID)·사유 `EXCEPTION`·금액 10,000, 주문 COMPENSATED. 같은 승인 ID 다시·다른 승인 ID 모두 `REFUNDED`이고 새 호출 0. 세부 5 겨룸: 발권 실행기가 잡은(임대) 큐 행에 실행 → 그 뒤 발권 성공 반영은 `LEASE_LOST`이고 주문은 CONFIRMED가 아님. 세부 6 회차 취소 보상(사유 `EVENT_CANCELLED`) STARTED인 주문 → 409·새 행 0. 세부 7 APPROVED 주문의 재량 면제·미성년자 계약 취소 → 409·호출 0, `compensations` 없이 조립한 실행의 APPROVED → 409. 세부 8 보상 행 FAILED(사유 `EXCEPTION`) → 409 | 세부 1·2 실패(통합 대기), 3~8 실패 |
| FX-13 | pu 같은 파일(시험 담당이 더할 몫) | ADR-0423 결정 8: 티켓 둘(각 100,000)인 CONFIRMED 주문에 재량 면제 10,000 실행 뒤 근거 190,000. 그 뒤 두 번째 면제 190,001은 422 `approval-refund-amount-mismatch`·결제 호출 그대로. 따로 차린 같은 주문에서 면제 뒤 시스템 잘못 환불은 금액 190,000이고 결제 취소 190,000·환급 행 합 190,000. VOIDED 면제 행은 깎지 않음 | 실패 |
| FX-14 | 새 pu `test/prf175fix-compensation-failure-case.test.ts`, 새 pu `test/fixtures/compensation-failed-case-body.json`, op `test/prf175fix-case-system-refund.test.ts`(또는 새 op 파일), pu int `prf175fix-approval-refund.int.test.ts`, pu `test/purchase-schema.test.ts`(시험 담당이 더할 몫) | ADR-0423 결정 9. 세부 1 FAILED 보상 둘(사유 `EVENT_CANCELLED`·`EXCEPTION`) → 보상 실행기 틱 한 번에 건 요청 둘, 본문 = fixture(eventKey는 시험 밖에서 센 UUIDv8, kind `REFUND_FAILED`, category `COMPENSATION`, sourceId 주문 ID, createdAt = FAILED 시각, 금액·사유 글 없음), 2xx면 연 시각 기록·다음 틱 0. 세부 2 경계: STARTED·FENCED·COMPENSATED 행은 0, 후보 101 → 100·1. 세부 3 장애 주입·멱등: ops 503·401·JSON 아님·`accepted` 없음이면 연 시각 비고 지표 `COMPENSATION_FAILED` 0 → 1, 다음 틱에 같은 eventKey로 다시. 연 시각 쓰기 실패도 다음 틱에 같은 eventKey. 후보 읽기 실패는 던지지 않고 보상 걸음은 그대로 돈다. 세부 4 ops: fixture 본문을 실제 `POST /internal/v1/cs-cases`로 → 202·건 `REFUND_FAILED`·대상 주문·category `COMPENSATION`·`resultDueAt` = createdAt + 3영업일(공휴일 파일 하나 넘김), cs_agent 목록에 있음, 같은 본문 두 번·해결 뒤 재전송 모두 건 하나. 세부 5 통합: 실제 PostgreSQL에서 새 칸·부분 색인, 칸이 비어 있던 옛 FAILED 행도 후보, 연 시각은 한 번만 적힘. 세부 6 통합: FX-12 흐름에서 보상 결제 취소가 `REJECTED` → 보상 FAILED → 다음 틱에 건 요청 한 번. 세부 7 새 마이그레이션 SQL·스냅샷 검사(0032 검사와 같은 꼴) | 실패(세부 4는 ops가 이미 받는 종류라 통과 예상, 이미 있는 동작) |

- A 경계·되돌림·장애·동시: 경계 FX-04 ③(합계 → 0)·FX-05 ②(바뀜 상태 경계)·FX-13(190,000·190,001), 되돌림·장애 FX-03·FX-12 세부 8·FX-14 세부 3, 동시 FX-02·FX-08 ②·FX-12 세부 5(이미 날아간 발권과의 겨룸), 경계 FX-14 세부 2(상태·100건), 멱등 FX-14 세부 3·4.
- 시험 담당이 더할 한 줄(시험 이의 7): FX-03 세부 1 끝에 해결된 건의 `resolvedAt`이 가짜 시계 시각임을 단언한다.
- 시험 자리는 '시험 이의' 6대로 바뀐 새 파일이 이 표의 '넣을 곳'을 갈음한다.
- **시험 리뷰 뒤 더할 세부(계획 담당이 값을 정함, 2026-12-04, 시험 담당이 쓴다)**. 시험 리뷰 표의 다른 지적(TR-02·03·05·07·08·09·11~15)은 리뷰가 적은 대로 시험 담당이 반영한다.
  - TR-01(FX-12, purchase 통합): 한 줄 10,000 APPROVED 주문에 9,999·10,001·0 → 422 `approval-refund-amount-mismatch`, `order_compensation` 0행, 큐 행 그대로, 결제·티켓·막기 호출 0. 두 줄(10,000·5,000)에 10,000 → 422, 15,000 → `REFUND_PENDING`. COMPENSATED(사유 `EXCEPTION`) 주문에 9,999 → 422, 10,000 → `REFUNDED`.
  - TR-04(FX-02·FX-08, ops 단위): 건 OPEN·승인 없음에서 `MemoryApprovalLifecycleStore.prototype.insert`가 `{ code: '23505', constraint: 'approval_request_pkey' }` 오류를 한 번 던지게 → system-refund·FLAGGED REFUND 모두 409 `case-already-resolved`(5xx 아님)·건 OPEN 그대로. 같은 꼴로 `constraint`가 다른 23505 → 5xx. 메모리 저장소에 같은 ID를 두 번 넣으면 같은 모양의 오류.
  - TR-06(FX-13, purchase 통합): 세부 4 취소 없는 두 줄(100,000·100,000)에 면제 150,000 → 근거 50,000(1번 0·2번 50,000), 이어 시스템 잘못 환불 50,000 → 티켓 취소는 2번 줄 하나·결제 취소 50,000·환급 행은 2번 티켓 50,000. 세부 5 2번 줄을 공제 10,000으로 고객 취소(취소 행 REFUNDED 90,000)한 주문: 근거 110,000, 시스템 잘못 환불 110,000 → 409 `approval-refund-conflict`·호출 0, 면제 10,000 → `REFUNDED`(막히지 않음)·근거 100,000(2번 0, 1번 100,000 — 1번 줄이 아니라 공제부터 깎음), 이어 시스템 잘못 환불 100,000 → 1번 티켓만 취소·결제 취소 100,000·2번 티켓 호출 0. 세부 6 같은 부분 취소 주문에 면제 15,000 → 근거 95,000(2번 0, 1번 95,000). 세부 7 끝나지 않은 고객 취소(REFUND_PENDING)가 있으면 면제 409.
  - TR-10(FX-03, ops 단위): 세부 3 FLAGGED REFUND에서 건 해결 쓰기 한 번 실패(`MemoryCsCaseStore.prototype.update`) → 5xx·승인 1·건 OPEN → 다시 누름 → 409 `case-already-resolved`·승인 1(같은 ID)·근거 호출 늘지 않음·건 RESOLVED·메모 `cancellation-decision:REFUND:{첫 사유}`. 세부 4 VOID에서 같은 실패 → 다시 누름 → 409 `case-already-resolved`·ticket-svc 무효 호출 1번 그대로·건 RESOLVED.
  - 시험 이의 8(FX-08, ops 단위): FLAGGED VOID 두 요청을 동시에 → 답은 정렬해 `[200, 409]`이고 409의 type은 `case-already-resolved`, purchase `voidCancellation` 대역이 참을 돌려준 횟수 1, 건 RESOLVED·해결 감사 1줄, ticket-svc 무효 호출 1~2번(대역의 무효 티켓 수 합은 한 번 몫). 대역 `voidCancellation`이 거짓을 돌려주고 취소 상태가 VOIDED가 아닌 경우는 409 `case-cancellation-void-failed`·건 OPEN.
  - 시험 이의 10(FX-13, purchase 통합): 세부 5의 면제 뒤 주문은 PARTIALLY_REFUNDED 그대로, 취소 이력 없는 CONFIRMED 주문의 면제(세부 1) 뒤 주문은 CONFIRMED 그대로이고 그 면제로 생긴 `order_event` 0행.
- 돌리기: 바뀐 파일만 `pnpm --filter @peaket/<svc> test test/<파일>`, 화면 `pnpm --filter @peaket/console-host exec node --test src/pages/cs-inbox/model/live.test.mjs`. 통합(FX-02 ③·04·05 ①·06 ①·10)은 감독 허락 뒤 Docker 잠금과 `pnpm exec turbo run build --filter=@peaket/<svc>^...`. ops 시험이 purchase fixture·console 모델을 읽으므로 셋을 함께 타입 검사한다.

## 5. 차례

1. 계획(이 커밋). 2. 시험 담당: FX-01~11, '실패 확인'. 2-1. 시험 이의 뒤 계획 고침(FX-12 세부 3~8·FX-13·FX-03 한 줄을 시험 담당이 더함). 2-2. D14 계획 고침(FX-14를 시험 담당이 더함, purchase 마이그레이션 번호는 감독 확인 뒤). 3. 시험 리뷰(새 세션), 반영(`Fix-By: test`). 4. 감독이 시험 고정. 5. 구현: purchase 항목 열쇠·COMPENSATED·재량 면제 깎기(FX-04·05 ①·06·13) → 발권 전 주문의 보상 갈래와 조립(FX-12) → purchase 마이그레이션과 보상 실패 건 열기(FX-14) → ops `changed`(FX-05) → 승인 `request` 선택 인자·메모리 저장소(FX-02·07) → 컨트롤러 두 경로(FX-01·03·08) → 화면 글(FX-09) → openapi와 gen → 정본 반영(ADR-0423 '결과') → '시험 결과'. 6. 구현 리뷰(새 세션, ADR-0381). 7. 게이트·기록(감독).

## 6. 완료의 정의

- FX-01~14가 커밋돼 통과하고, PRF-175·F-06-3 기존 시험(`cs-charged-closed-case`·`approval-assembly-review-fix`·`approval-lifecycle-http`·purchase `approval-refund*`·`prf175`)과 보상 시험(BAT-011의 purchase `compensation*` 단위·통합, `ticket-not-issued.int`)이 통과한다. 통합은 Docker로 실제 돌린 결과가 '시험 결과'에 있다.
- `pnpm --filter @peaket/ops-svc typecheck`·`@peaket/purchase-svc`·`@peaket/console-host` 이 묶음 파일 오류 0, `pnpm lint` 이 묶음 파일 0, `pnpm --filter @peaket/contracts gen:check`·`pnpm --filter @peaket/api-client test` 통과, `python -X utf8 tools/doc-check/check_all.py` 오류 0.
- ADR-0423 채택과 '결과'의 정본 반영. 구현 리뷰에 열린 높음·보안·통과 기준 지적 없음.
- D14: 감독이 purchase 마이그레이션 번호를 확인했고, 새 마이그레이션이 통합 시험(FX-14 세부 5)과 스냅샷 검사(세부 7)를 통과한다. 보상 FAILED 행마다 ops에 `REFUND_FAILED`·`COMPENSATION` 건이 하나다.

## 7. 남는 위험

- 승인이 반려·기한 만료되면 건은 이미 해결이라 다시 요청할 길이 없다(ADR-0423 '결과'). 승인 DONE 때 닫으려면 openapi를 바꿔야 한다.
- 같은 주문의 다른 건(다른 세대의 미발권, FLAGGED)이 승인을 하나 더 만들 수 있다. 앞 실행이 끝났으면 D4로 409이고, 동시 실행이면 돈은 원장이 막지만 purchase 어댑터가 payment-svc 거절(`NO_BALANCE`)을 '결과 모름'으로 읽어 `REFUND_PENDING`이 남는다(어댑터는 환불 흐름 전체에 걸려 이 묶음 밖).
- 옛 코드의 임의 UUID 행(데모 DB)은 항목 열쇠와 맞지 않는다. 운영 전이라 옮기지 않는다.
- 미발권 주문 환급은 보상으로 넘기므로 승인은 `REFUND_PENDING`에서 DONE이 된다. 보상이 FAILED로 끝나면(가상계좌 환불 계좌 없음, 막기 영구 실패 등) D14의 '환급 실패' 건이 사람에게 알리지만, 보상을 같은 취소 ID로 다시 돌리는 길은 없어 결제사에서 손으로 처리하고 메모로 닫는다.
- 회차 취소 보상 실패 건의 기한은 d5 3419행의 '회차 취소 확정 뒤 3영업일'이 아니라 건 요청 시각부터 3영업일이다(기존 일괄 환불 실패 건 생산자도 `dueBaseAt`을 보내지 않는다).
- 발권 막기의 `already_entered` > 0(막기 전에 입장)은 지금 보상처럼 SEV1이다. 미발권 주문은 티켓이 없어 생기지 않을 것으로 본다.

## 8. F-06-4와 겹치는 파일(차례는 감독이)

- `op/approvals/adapters/memory-lifecycle-store.ts`(F-06-4 `execution_due_at`) — 여기는 `insert`.
- `op/approvals/application/approval-lifecycle.ts`(F-06-4 실패 건 기한, `#runExecution` 근처) — 여기는 `request`.
- purchase refund 모듈 `drizzle-cancellation.ts`·`domain/ports.ts`·`index.ts`, `refund.module.ts`, `src/start.ts`·`src/relay-app.ts`(F-06-4 30일 취소 수 읽기·남용 표시 조립·릴레이 리더 훑기가 들어가면). D14의 `prom-cs-case-signals.ts` 종류 목록도 F-06-4 남용 표시가 값을 더하면 같은 줄이다. F-06-4는 purchase 마이그레이션이 없어 번호는 겹치지 않는다.
- 생성물 `packages/contracts/src/gen/`·`packages/api-client/src/gen/`(F-06-4 asyncapi, 여기 openapi). 뒤에 합치는 쪽이 gen을 다시 돌린다.
- `docs/features/transfer-refund.md` §7.1·§7.2(F-06-4 ADR-0422 '결과', 다른 줄).

## 9. 시험 이의 판단(계획 담당, 2026-12-04 감독 지시)

1. FX-04 세부 5를 바꾼 것은 맞다. 재량 면제 몫도 '이미 환급한 몫'으로 정하고(ADR-0423 결정 8, D13) FX-13을 더한다.
2. 발권 전 주문의 시스템 잘못 환불은 보상 세 걸음(사유 `EXCEPTION`)으로 한다(ADR-0423 결정 7, D12). 새 포트는 선택 칸이라 기존 조립은 그대로이고, FX-12 하네스에 그 포트를 꽂고 세부 3~8을 더하는 것은 시험 담당 몫이다. ticket-svc 몫은 없다.
3. 화면 글은 ADR-0423 결정 5 칸 그대로(오류 요약은 끝 마침표 없음), 패널 안내 문장은 지금 그대로다. 시험은 지금 단언 그대로 둔다.
4. FX-05 세부 2의 REFUNDED 답은 받아들인다(닫힌 주문은 REFUNDED로 갈 수 없어 짝 표로 만들 수 없다).
5. FX-11의 미발권 쪽은 이 묶음에서 더하지 않는다. 미발권 쪽 동작은 바뀌지 않고 결정 6은 정본 글만 고친다. 형 탈출 없는 시험이 어려워 갈래 정리 목록 몫이다(낮음).
6. 시험 자리 바뀜은 받아들인다(§4 표의 '넣을 곳'을 갈음).
7. 구현 몫이다: 컨트롤러 두 경로의 건 해결 시각을 주입 시계로(§2 ops). 시험 담당은 FX-03 세부 1에 `resolvedAt` 한 줄을 더한다.
8. 시험 리뷰 TR-01: 미발권 보상 갈래도 금액 규칙은 같다(승인 금액 = 주문 항목 합계, 아니면 보상 전 422). 갈래를 남은 환급액 검사 앞에 둔 까닭은 COMPENSATED 다시 실행의 0원 409를 피하려는 것뿐이다(ADR-0423 결정 7 '금액').
9. 시험 리뷰 TR-04: 두 가드 모두 둔다. 충돌은 오류 모양(23505·`approval_request_pkey`)으로만 409이고, 메모리 저장소도 같은 모양을 던진다(ADR-0423 결정 1).
10. 시험 리뷰 TR-06: 면제 몫은 이미 취소된 항목의 공제부터, 그다음 취소되지 않은 항목을 줄 번호 차례로 깎는다. 면제는 이미 환급된 티켓 기록이 있어도 실행된다. 시스템 잘못 환불은 남은 공제가 있으면 409(ADR-0423 결정 8).
11. 시험 리뷰 TR-10: FLAGGED REFUND의 다시 누름은 D3과 같다(마저 해결 후 409). VOID는 취소가 이미 VOIDED이고 건이 열려 있으면 마저 해결 후 409(ADR-0423 결정 1).
12. 시험 이의 8: 동시 VOID는 잠금 없이 purchase 취소 행 무효의 조건부 갱신 한 번으로 가르고, 진 요청은 409 `case-already-resolved`다(ticket-svc `VoidTickets`는 계약상 멱등, ADR-0423 결정 1). 시험은 §4 '시험 이의 8' 줄.
13. 시험 이의 9: `cancellation-decision` 맥락을 계획 §3에서 뺀다. FLAGGED 결정 패널의 글은 지금 그대로이고 정하지 않는다(갈래 정리 목록 후속, 낮음).
14. 시험 이의 10: 받아들여 §2·§3에 옮겼다. 면제 행은 주문 상태 옮기기 셈에서 빠진다(ADR-0423 결정 8).

## 사람 결정

- **감독 결정(2026-12-04, `claude-wave-cs-supervisor`)**: ① ADR-0423을 채택(추천 적용)한다. 결정 2(COMPENSATED 남은 환급액 0원)·결정 5(화면 글 [가정])·결정 6(지표 뜻)은 소유자 확인 권장으로 보고한다. ② D8(FLAGGED `cancellation-decision`)을 이 묶음에 넣는다. ③ §7의 '미발권 주문을 환급한 뒤에도 발권 재시도가 이어지는가'를 시험 FX-12로 더한다(환급된 주문의 발권 큐 행이 다시 발권하지 않음을 단언, 정본 위치는 시험 담당이 payment.md·ADR-0400에서 찾는다). 실패하면 이 묶음에서 고친다. ④ purchase 어댑터가 payment-svc 거절을 '결과 모름'으로 읽는 문제는 이 묶음 밖으로 두고 갈래 끝 보고의 후속으로 올린다. ⑤ 구현은 F-06-4 구현이 끝난 뒤에 한다(§8 겹치는 파일). 시험은 함께 써도 된다.
- **감독 결정 ③-2(2026-12-04, 계획 담당이 옮겨 적음)**: 보상 FAILED의 CS 처리함 건(payment §2 보상 상태 줄 '(CS 처리함 건은 PRF-175)')을 이 묶음에 넣는다. 감독은 D12로 불렀으나 D12·D13이 이미 있어 **D14**, 시험은 FX-14다. 길은 ADR-0423 결정 9(기존 `REFUND_FAILED`·category `COMPENSATION`, 새 종류·asyncapi 변경 없음). 남은 사람 결정: purchase 마이그레이션 하나(`order_compensation.failure_case_opened_at`, 번호 0048 예정)를 허락할지. 막으면 ADR-0423 '대안'의 `next_attempt_at` 다시 쓰기 안으로 간다.

1. ADR-0423 채택(특히 결정 2 COMPENSATED 0원, 결정 5 화면 글 [가정], 결정 6 지표 뜻).
2. D8(FLAGGED)을 이 묶음에 넣을지(기본: 넣음, 같은 파일·같은 고침. 빼면 정리 목록으로).

## 실패 확인

시험 담당(`claude-wave-cs-test-prf175fix`)이 기준 트리(이 묶음 구현 없음. 돌린 때의 HEAD 07f57d06d는 계획 커밋 9a802cb93 뒤에 F-06-4 시험·문서 커밋만 더해져 `services/*/src`·`apps/*/src`·`packages`가 같다)에서 돌렸다. 새 동작의 시험은 실제 결함으로 실패하고, '통과'인 줄은 이미 있는 동작이라 까닭을 적는다. 이름은 감독 지시대로 정본 번호 하나(`P-T39 ②`·`P-T39 ④`·`P-T19 ②`) 뒤에 `PRF-175-FIX FX-NN 세부 N`이다(원 숫자는 정본 것 하나만). 시험 파일은 같은 폴더의 F-06-4 시험 담당과 겹치지 않게 새 파일에 두었다(자리 바뀜은 '시험 이의' 6).

| ID | 파일(새 시험 수) | 기준 트리 | 실패 까닭(기준 트리) 또는 통과 까닭 |
| --- | --- | --- | --- |
| FX-01 | op `test/prf175fix-case-system-refund.test.ts` 세부 1~4(4) | 실패 4 | 세부 1(넘길 결함 1 본문): 두 번째 요청이 201(새 승인 `reasonText` '두 번째 요청'). 세부 2·3(닫힌 주문 과금·미발권): `[201, undefined]`가 `[409, case-already-resolved]`가 아님. 세부 4: 승인 ID가 UUIDv7(건 고정 v8 아님) |
| FX-02 | 같은 파일 세부 1~3(3), op `test-int/case-system-refund.int.test.ts` 세부 4(1) | 단위 실패 3, 통합 대기 | 세부 1(넘길 결함 2 본문)·2·3: `[201, 201]`이 `[201, 409]`가 아님. 세부 4는 아래 '통합 실패 확인 대기' |
| FX-03 | 같은 파일 세부 1·2(2) | 세부 1 실패, 세부 2 통과 | 세부 1: 건 해결 쓰기 한 번 실패(5xx 확인됨, 승인 1·건 OPEN·실행 0까지 통과) 뒤 다시 누름이 201(새 승인 '다시 누른 사유'). 세부 1 끝 줄(§9 이의 7, 2차 커밋)은 해결된 건의 `resolvedAt`이 가짜 시계 시각(`2026-12-04T01:00:00.000Z`)인지 본다. 기준 트리에서는 앞 단언에서 먼저 멈추지만, 같은 메모리 조립의 FX-08 실패 답에 `resolvedAt`이 벽시계(`…T00:48:32.734Z`)로 실려 이 줄도 실패함을 봤다. 세부 2 통과 까닭: 승인 저장이 실패하면 건 해결 전이라 다시 누름이 처음과 같다(이미 있는 동작. 승인 쓰기를 건 해결 뒤로 옮기면 빨개진다) |
| FX-07 | 같은 파일(1) | 실패 | 건 경로 승인의 `requestedBy.role`이 `cs_agent`(기대 `cs_lead`) |
| FX-08 | op `test/prf175fix-cancellation-decision.test.ts` 세부 1~3(3) | 실패 3 | 세부 1: 해결된 FLAGGED 건의 VOID가 200(ticket-svc 무효·근거 호출이 늘어남). 세부 2(계획에 없던 VOID 뒤 REFUND, 돈 길): VOID로 해결된 건의 REFUND가 200이고 환불 승인이 생김. 세부 3: 동시 REFUND 둘이 `[200, 200]` |
| FX-05 | op `test/approval-basis-http-ports.test.ts` 세부 2·3(2), 새 pu `test/fixtures/closed-order-approval-basis.json`, pu `test-int/prf175fix-approval-refund.int.test.ts` 세부 1(1) | 단위 실패 2, 통합 대기 | 세부 2: 짝 표 EXPIRED의 `changed`가 `TARGET_CHANGED`(FAILED·COMPENSATED는 OK, REFUNDED는 TARGET_CHANGED로 통과). 세부 3: 요청 201 뒤 `tick()`이 승인을 `EXPIRED`·`closeReason` `TARGET_CHANGED`로 닫음(넘길 결함 8). 세부 1(purchase 짝 표 = 실제 답)은 통합 대기(예상: COMPENSATED만 실패, 남은 환급액 10,000) |
| FX-06 | op 같은 파일 세부 2(1), pu int 같은 파일 세부 1(1) | 단위 통과, 통합 대기 | 세부 2 통과 까닭: ops는 남은 환급액 0을 이미 409 `case-nothing-to-refund`로 막는다(짝 표 COMPENSATED 0원이 들어오면). 세부 1(purchase 실행 409·결제 호출 0)은 통합 대기(예상 실패: 근거 10,000·실행 REFUNDED) |
| FX-09 | 새 ch `src/pages/cs-inbox/model/live-system-refund.test.mjs` 세부 1~3(3) | 실패 2, 통과 1 | 세부 1·2: `errorOf(e, 'system-refund')`가 맥락을 읽지 않아 409가 모두 '이미 해결한 건입니다'. 세부 3 통과 까닭: 맥락 없는 글은 지금 그대로여야 하는 회귀 |
| FX-10 | 새 pu `test/charged-closed-case-contract.ts`(계약 표 5), pu `test/prf175-charged-closed-case.test.ts`(메모리 짝 5), pu `test-int/charged-closed-case.int.test.ts`(Drizzle 짝 5) | 메모리 통과(짝을 맞춘 뒤), Drizzle 통합 대기 | 계약 표를 옛 메모리 짝(입력 검사 없음)에 먼저 돌려 세부 4(`pending(0)`이 `[]`)·세부 5(UUID 아닌 표시가 `true`)의 실패를 보고, 짝에 운영 짝과 같은 검사(UUID·정수 시각·limit ≥ 1·사건 종류, UUID 아닌 연 표시 false)와 글자 단위 주문 ID 차례를 넣어 통과시켰다. '운영 짝만' 주석은 지우고 외래 키(23503)만 운영 짝 몫으로 남겼다 |
| FX-11 | pu `test/prf175-charged-closed-case.test.ts`(1) | 통과 | 이미 있는 동작(ADR-0423 결정 6이 지금 코드를 정본으로 올림): 연 시각 쓰기 실패에 실제 지표 `{kind="CHARGED_ON_CLOSED_ORDER"}` 0 → 1, 다음 틱에 다시 보내 열고 지표 그대로 |
| FX-04 | pu int 같은 파일 세부 1~5(5) | 통합 대기 | 예상: 세부 1(넘길 결함 7 본문)·2·3·4 실패(환급 행 `ticket_id`가 임의 UUID라 남은 환급액이 줄지 않고 같은 항목에 두 번째 행이 들어감), 세부 5 통과(티켓 있는 항목은 지금 그대로) |
| FX-12 | pu int 같은 파일 세부 1~8(8), 하네스에 운영 `DrizzleCompensation`을 `compensations`로 꽂음(2차 커밋) | 통합 대기 | 예상 실패(코드 읽기, 모두 지금 `ApprovalRefunds`가 APPROVED 주문을 보상으로 넘기지 않고 결제를 바로 취소하기 때문): 세부 1 발권 실행기가 환급한 주문을 다시 부름, 세부 2 CS 다시 발권이 `ok`로 당김(대조 주문은 두 세부 모두 발권을 불러 빈손 통과를 막음), 세부 3 답이 `REFUNDED`·취소 ID가 승인 ID이고 보상 행 없음·큐 행 1·결제 호출 1, 세부 4 보상 행이 없어 보상 실행기 틱이 0행(막기·보상 결제 취소 0, 주문 APPROVED), 세부 5 늦은 발권 성공 반영이 `CONFIRMED`(큐 행이 남음), 세부 6 회차 취소 보상 중인 주문을 결제 취소로 `REFUNDED`, 세부 7 재량 면제·미성년자 계약 취소·보상 연결 없는 실행이 409가 아니라 결제를 부름, 세부 8 FAILED 보상 주문을 결제 취소로 `REFUNDED`. 세부 6은 회차 취소 보상과의 겹침이라 정본 번호를 `P-T39 ③`으로 단다 |
| FX-13 | pu int 같은 파일 세부 1~3(3, 2차 커밋) | 통합 대기 | 예상 실패(코드 읽기, 지금 `byOrder`가 재량 면제 행을 깎지 않음): 세부 1 면제 10,000 뒤 근거가 200,000(기대 190,000)이고 190,001 면제가 통과함, 세부 2 면제 뒤 190,000 시스템 잘못 환불이 422(남은 환급액 200,000과 다름), 세부 3 VOIDED 10,000·REFUNDED 5,000 면제 행 뒤 근거 200,000(기대 195,000). 세부 3은 VOIDED만 두면 지금도 통과해 빈손이라 VOIDED 아닌 행을 함께 둬 가른다 |
| FX-14 | 새 pu `test/prf175fix-compensation-failure-case.test.ts` 세부 1·2·3(8: 세부 3은 ops 거절 넷·연 시각 쓰기 실패·후보 읽기 실패), 새 pu `test/fixtures/compensation-failed-case-body.json`, 새 op `test/prf175fix-compensation-failure-case.test.ts` 세부 4(1), pu int `prf175fix-approval-refund.int.test.ts` 세부 5·6(2), pu `test/purchase-schema.test.ts` 세부 7(2) (3차 커밋) | 단위 실패 10·통과 1(세부 4), 통합 대기 | 세부 1~3(purchase 단위): 기준 트리에 `HttpCompensationFailureNotice`가 없어 `not a constructor`로 멈춘다. 그 이름만의 실패가 아님을 보려고 같은 시험을 손으로 만든 알림 대역으로 한 번 돌려 봤다(커밋 안 함): 보상 실행기가 알림을 한 번도 부르지 않아 요청 0(기대 2·100), 지표 `{kind="COMPENSATION_FAILED"}` 줄이 없어 NaN, 연 시각 쓰기 실패 주입이 쓰이지 않음, 후보 읽기 회복 뒤에도 요청 0. 세부 7(스키마): 기록에 idx 48이 없어 tag가 undefined, schema.ts에 `failure_case_opened_at`이 없음. 세부 4 통과 까닭: ops는 이미 `REFUND_FAILED`를 category 글 그대로 받고 결과 3영업일·고정 eventKey 모으기가 있다(결정 9 'ops 코드는 바꾸지 않는다'의 확인. 기한은 시험 달력으로 손으로 센 11-30·12-08). 세부 5·6(통합)은 대기, 예상 실패: 칸·색인·저장소 두 면이 없고(세부 5), `ApprovalRefunds`가 보상을 시작하지 않아 FAILED 행이 생기지 않음(세부 6) |

- 돌린 명령(결과 수): `pnpm --filter @peaket/ops-svc test test/prf175fix-case-system-refund.test.ts test/prf175fix-cancellation-decision.test.ts test/approval-basis-http-ports.test.ts` 16개 가운데 실패 14·통과 2(FX-03 세부 2, FX-06 세부 2). `pnpm --filter @peaket/console-host exec node --test src/pages/cs-inbox/model/live-system-refund.test.mjs` 3개 가운데 실패 2·통과 1. `pnpm --filter @peaket/purchase-svc test test/prf175-charged-closed-case.test.ts` 53 통과(새 6, 옛 메모리 짝으로는 FX-10 세부 4·5 실패 2를 먼저 봄). 타입 검사 `pnpm --filter @peaket/ops-svc exec tsc --noEmit`·`@peaket/purchase-svc`는 이 묶음 파일 오류 0(남은 오류는 F-06-4 시험 파일 `appeal-account-purge`·`restriction-*`·`abuse-flag`뿐), console의 `.mjs`는 타입 검사 범위 밖이다.
- 장애 주입: FX-03은 `vi.spyOn(MemoryCsCaseStore.prototype, 'update')`·`vi.spyOn(MemoryApprovalLifecycleStore.prototype, 'insert')`를 `mockRejectedValueOnce`(pg 57P01 모양)로 한 번만 던지게 하고 `afterEach(vi.restoreAllMocks)`로 되돌린다. 업무 로직(받는 층·`CsCases`·`ApprovalLifecycle`)은 진짜다.
- 로컬 포트: FX-05·06의 ops 단위 시험은 `HttpApprovalLifecyclePorts`가 주소만 받아 127.0.0.1 로컬 HTTP 서버를 연다(`// real-time:` 예외 표기, `fan-lookup-cases.test.ts`와 같은 꼴).
- 2차 커밋(§9 시험 이의 판단 반영, 리뷰 전): FX-12 하네스는 `ApprovalRefunds`에 `...(o.compensations === false ? {} : { compensations })`로 보상 저장소를 넘긴다. 펼친 칸이라 구현 전에도 타입 검사가 통과하고(지금 `ApprovalRefundDeps`에 칸이 없어 무시됨) 시험은 동작으로 실패한다. 구현이 칸을 더하면 같은 줄이 모양을 검사한다. 보상의 결제 취소 포트(`PaymentCompensator.cancel`)에는 금액 칸이 없어(전액 취소) 계획의 '금액 10,000'은 실행 답의 `refundAmount` 10,000으로 단언한다. 보상 취소 ID는 `compensationCancellationId`를 가져오지 않고 시험이 UUIDv8(`compensation:` + 주문 ID)로 셈한다. FX-13 이름은 재량 면제의 정본 번호 `R-T26 ②`다. 이번 커밋의 단위 변경은 FX-03 한 줄뿐이고 `pnpm --filter @peaket/ops-svc test test/prf175fix-case-system-refund.test.ts` 10개 가운데 실패 9·통과 1(앞과 같음), ops·purchase 타입 검사는 이 묶음 파일 오류 0이다.
- 3차 커밋(D14, 계획 §4 FX-14·ADR-0423 결정 9, 마이그레이션 0048은 전체 감독 승인): 시험이 정한 공개 면은 booking `HttpCompensationFailureNotice(client, internalToken).open({ orderId, failedAtMs, nowMs })`(본문은 짝 표, POST `/internal/v1/cs-cases`, 내부 토큰, 5초), `CompensationJobs.pendingFailureCases(limit)` → `{ orderId, failedAtMs }[]`(FAILED 시각 = 실패를 쓴 `updated_at`)·`markFailureCaseOpened(orderId, nowMs)` → boolean, `CompensationRunnerDeps.failureNotice`·`failures`(`PromCsCaseSignals`의 `inc('COMPENSATION_FAILED')`, 처음부터 0으로 보임)다. 실행기 deps의 새 칸은 따로 만든 값으로 펼쳐 넘긴다(FX-12 `compensations`와 같은 까닭). 짝 표 eventKey는 시험 코드 밖(node crypto)에서 센 값이다. 계획의 세부 2 앞쪽 'STARTED·FENCED·COMPENSATED 행은 0'은 저장소 거르기라 메모리 짝이 아니라 운영 짝 통합 세부 5가 본다(단위 세부 2는 100·1 경계만). 세부 6은 '다음 틱에 건 요청 한 번'을 틱 두 번 뒤 정확히 한 번으로 단언한다(실패한 틱 끝에 바로 열어도 된다). 세부 7은 마이그레이션 이름·색인 이름·색인 칸을 보지 않는다(정본에 없음). 구현 전 타입 검사: purchase에 이 두 파일 오류 8(새 내보냄 하나와 `DrizzleCompensation`의 새 메서드 둘의 7곳)이 생긴다. 새 공개 면이라 구현이 없애며, 그 밖의 이 묶음 파일 오류는 0이다. 돌린 명령: `pnpm --filter @peaket/purchase-svc test test/prf175fix-compensation-failure-case.test.ts` 8 실패, `pnpm --filter @peaket/purchase-svc test test/purchase-schema.test.ts` 99개 가운데 새 2 실패·97 통과, `pnpm --filter @peaket/ops-svc test test/prf175fix-compensation-failure-case.test.ts` 1 통과.
- **시험 리뷰 반영**(review-fix, 4차 커밋, `Fix-By: test`, 2026-12-04): 지적마다 새·바뀐 시험과 기준 트리 결과다. 통합은 실행하지 않았다(아래 대기 줄에 더함).
  - TR-01(높음): pu int FX-12 세부 9(한 줄 10,000에 9,999·10,001·0 → 422·보상 행 0·큐 행 1·호출 0)·세부 10(두 줄 10,000·5,000에 10,000 → 422, 15,000 → `REFUND_PENDING`)·세부 11(사유 `EXCEPTION` COMPENSATED에 9,999 → 422, 10,000 → `REFUNDED` 보상 취소 ID). 통합 대기, 예상: 세부 9와 세부 11의 9,999는 지금 422 규칙 그대로라 통과(보상 갈래가 금액 검사를 건너뛰면 빨개지는 회귀), 세부 10의 15,000·세부 11의 10,000은 지금 결제를 바로 취소해 실패.
  - TR-02: pu int FX-12 세부 12(STARTED·FENCED 중 같은 ID·다른 ID → `REFUND_PENDING`·같은 취소 ID·보상 한 행 상태 그대로·호출 0·큐 행 0). 통합 대기, 예상 실패(첫 실행이 `REFUNDED`).
  - TR-03: pu int FX-12 세부 13(보상 저장소 `start`를 감싸 부르기 직전에 실제 발권 큐 `claim`·`complete`로 CONFIRMED → 409 `approval-refund-conflict`·보상·환급 행·호출 0, 같은 승인 ID 다시 → 티켓 길 `REFUNDED`·티켓 취소·결제 취소·환급 행). 하네스는 `harness({ compensations: <포트> })`로 감싼 포트를 받는다. 주입이 닿았는지(`raced`) 단언한다. 통합 대기, 예상 실패(지금은 감싼 포트를 부르지 않고 결제를 바로 취소).
  - TR-04: op FX-02 세부 5(건 OPEN·승인 없음에서 `insert`가 `{ code: '23505', constraint: 'approval_request_pkey' }`를 한 번 → 409 `case-already-resolved`·건 OPEN·승인 0, 다시 누르면 201)·세부 6(다른 제약 23505 → 5xx·건 OPEN)·세부 7(메모리 저장소에 같은 ID 두 번 → 같은 모양으로 던지고 처음 행이 남음. 기록은 실제 `ApprovalLifecycle.request`가 만든 행을 다시 넣어 레코드 칸이 늘어도 시험이 따라감), FX-08 세부 4·5(FLAGGED REFUND의 같은 두 경우). 실패: 세부 5·FX-08 세부 4는 지금 500, 세부 7은 덮어써 던지지 않음. 통과(이미 있는 동작): 세부 6·FX-08 세부 5(다른 제약은 지금도 500).
  - TR-05: op FX-01 세부 5 표 다섯 줄(해결됨 + 남은 환급액 0 → `case-already-resolved`, 해결됨 + 근거 없음 → `case-already-resolved`, 처리함 갱신으로 해결된 승인 없는 건 → `case-already-resolved`·근거 읽기 0, 해결된 FLAGGED에 system-refund → `case-not-refundable`, 해결된 미발권에 cancellation-decision → `case-not-flagged`). 실패 3(지금 `case-nothing-to-refund`·404 `approval-target-not-found`·201), 통과 2(종류 검사가 이미 먼저인 두 줄, 차례를 뒤집으면 빨개짐).
  - TR-06: pu int FX-13 세부 4~7(계획 §4 값 그대로). 통합 대기, 예상: 세부 4·6 실패(면제를 깎지 않아 200,000·면제가 이미 환급된 티켓 기록에 막힘), 세부 5 앞 두 단계(110,000·시스템 잘못 환불 409)는 지금도 통과하고 면제 10,000부터 실패, 세부 7 통과(끝나지 않은 취소는 지금도 409). 세부 5는 면제 뒤 주문이 PARTIALLY_REFUNDED 그대로인지도 본다('시험 이의' 10).
  - TR-07: op FX-05 세부 4 표(`changed`: REFUNDED·CANCELED·CANCELLED → TARGET_CHANGED, FAILED·EXPIRED·COMPENSATED·APPROVED·CONFIRMED → OK, 근거 없음 404 → OK). 실패 1(EXPIRED), 통과 8(목록을 줄이면 빨개지는 회귀).
  - TR-08: 새 pu `test/compensation-failure-contract.ts`(FX-14 세부 8 계약 표 둘: 상태 거르기·FAILED 시각 차례·연 시각 한 번·비FAILED·없는 주문 false, 같은 시각 주문 ID 차례·limit 1·0 RangeError)를 메모리 짝(단위, 통과 2 — 시험 쪽 짝)과 `DrizzleCompensation`(통합 대기, 예상 실패: 두 메서드 없음)에 돌린다.
  - TR-09: pu FX-14 세부 3에 후보 둘 + ops [503, 202 accepted](같은 틱 요청 둘, 첫 행만 비고 다음 틱 첫 행만 다시)와 거절 표의 `accepted: false`·연결 실패(요청 함수가 던짐) 두 줄. 실패(새 어댑터 없음).
  - TR-10: op FX-03 세부 3(FLAGGED REFUND 해결 쓰기 실패 → 5xx·승인 1·건 OPEN → 다시 → 409·같은 ID·근거 읽기 0·메모 첫 사유)·세부 4(VOID 해결 쓰기 실패 → 다시 → 409·ticket-svc 무효 1번 그대로·이번 사유로 해결). FLAGGED 근거 대역은 취소 행 무효 뒤 `cancellationState` VOIDED를 답한다(purchase 근거와 같은 꼴). 실패 2(지금 REFUND 다시 누름은 200이고 승인이 하나 더 생김, VOID 다시 누름은 409 `case-cancellation-not-voidable`).
  - TR-11: op FX-08 세부 6(VOID로 해결된 건에 VOID → 409 `case-already-resolved`·호출 늘지 않음, 차례 쪽). 실패(지금 `case-cancellation-not-voidable`). 동시 VOID 둘은 기대 값이 정본에 없어 '시험 이의' 8.
  - TR-12: ch FX-09 세부 4(맥락의 kind는 409 resolved·404 not-found·403 forbidden 그대로이고 글은 맥락 글)·세부 5(결정 5 표 밖의 409 둘·422·503·400은 맥락이 있어도 맥락 없는 답과 같음). 실패 1(세부 4, 맥락 글이 없어 글이 같음)·통과 1(세부 5, 회귀). `'cancellation-decision'` 맥락 글은 '시험 이의' 9.
  - TR-13: FX-12 세부 2 `toBe('not-found')`. TR-14: 스키마 세부 7 ALTER 문이 `(if not exists )?`를 받음. TR-15: FX-14 세부 6 이름 `P-T39 ③`, 계획 §4 FX-04 ⑤·이름 꼴 줄 고침.
  - 돌린 명령: `pnpm --filter @peaket/ops-svc test test/prf175fix-case-system-refund.test.ts test/prf175fix-cancellation-decision.test.ts test/approval-basis-http-ports.test.ts test/prf175fix-compensation-failure-case.test.ts` 39개 가운데 실패 24·통과 15, `pnpm --filter @peaket/purchase-svc test test/prf175fix-compensation-failure-case.test.ts test/purchase-schema.test.ts test/prf175-charged-closed-case.test.ts` 165개 가운데 실패 13(FX-14 단위 11·스키마 2)·통과 152, `pnpm --filter @peaket/console-host exec node --test src/pages/cs-inbox/model/live-system-refund.test.mjs` 5개 가운데 실패 3·통과 2. 타입 검사: ops 이 묶음 파일 오류 0, purchase는 새 공개 면(`HttpCompensationFailureNotice` 내보냄, `DrizzleCompensation`의 두 메서드) 때문에 오류 9(구현이 없앰), 그 밖 0.
- **시험 이의 8·9·10 반영**(review-fix 5차 커밋, `Fix-By: test`, 2026-12-04, §9-12~14·f42c3c8fb): 통합은 실행하지 않았다.
  - 시험 이의 8(TR-11): op FX-08 세부 7(FLAGGED VOID 두 요청 동시 → 정렬한 답 `[200, 409]`·409 type `case-already-resolved`, 취소 행 무효가 참을 돌려준 횟수 1, 건 RESOLVED·이긴 요청의 메모·해결 감사(`CS_CASE_UPDATED` → RESOLVED) 1줄, ticket-svc 무효 호출 1~2번·무효가 된 티켓 합 1, 환불 승인 0)·세부 8(취소 행 무효가 거짓이고 근거가 VOIDED 아님 → 409 `case-cancellation-void-failed`·건 OPEN·해결 감사 0). 대역을 진짜 계약에 맞췄다: purchase 취소 행 무효는 조건부 갱신(처음 한 번만 참, 근거의 VOIDED는 참을 돌려준 행에서 옴), ticket-svc 무효는 (주문, 발권 세대)로 멱등(다시 부르면 `voided` 0·`alreadyEntered` 같은 값, ticket.proto `VoidTicketsResponse`). 감사는 `AppModule.register({ auditChain: MemoryAuditChain })`로 읽는다. 기준 트리: 세부 7 실패(진 요청이 409 `case-cancellation-not-voidable`), 세부 8 통과(지금 동작 그대로, 진 요청의 다시 읽기가 VOIDED 아닌 취소를 해결로 바꾸면 빨개지는 회귀). 기존 FX-08 세부 1~6·FX-03 세부 3·4는 바뀐 대역으로도 결과가 같다.
  - 시험 이의 9(TR-12): ch FX-09 머리 주석을 '맥락은 `system-refund` 하나, `cancellation-decision` 맥락 없음'으로 바꾸고, 세부 5 끝에 FLAGGED 취소 결정의 409 다섯(`case-already-resolved`·`case-not-flagged`·`case-cancellation-not-voidable`·`case-entry-record-missing`·`case-cancellation-void-failed`)이 맥락 없이 지금 글('이미 해결한 건입니다', kind resolved) 그대로이고, 결정 5 표 밖의 넷은 `system-refund` 맥락에서도 같음을 더했다. 기준 트리: 세부 5 통과(회귀).
  - 시험 이의 10(TR-06): pu int FX-13 세부 1에 면제 뒤 주문 CONFIRMED 그대로·`order_event` 행이 면제 전과 같음(새 행 0), 세부 5에 면제 뒤 `order_event` 행이 면제 전(CONFIRMED·PARTIALLY_REFUNDED)과 같음을 더했다(PARTIALLY_REFUNDED 단언은 4차 커밋부터). 통합 대기, 예상: 세부 1은 지금도 190,000 줄에서 먼저 실패, 세부 5는 면제 10,000 줄부터 실패(지금 면제 행을 셈에 넣어 T23).
  - Outbox 파티션(감독 덧붙임, PRF-175 '넘길 결함' 12): pu `test-int/approval-refund.int.test.ts`(F-06-3 R-T26, 고정 시계 2026-12-02)와 `test-int/prf175fix-approval-refund.int.test.ts`(고정 시계 2026-12-04)의 `beforeAll`이 마이그레이션 뒤 `ensureOutboxPartitions(admin, fakeClock({ now: NOW }))`로 고정 시계 날짜의 Outbox 일 파티션을 만든다(`cancellation.int`와 같은 방법). 마이그레이션은 실제 오늘부터 7일 앞까지만 만들어, 주입한 시계로 만든 UUIDv7 ID가 그 밖에 떨어지면 23514로 실패했다. 제품 코드·다른 시험은 그대로다.
  - 돌린 명령: ops 네 파일(위와 같음) 41개 가운데 실패 25·통과 16(세부 7 실패·세부 8 통과가 늘었다), console 5개 가운데 실패 3·통과 2(그대로), purchase 단위 세 파일 165개 가운데 실패 13·통과 152(바꾸지 않음, 다시 돌려 같음). 타입 검사: ops 이 묶음 파일 오류 0(패키지 전체 오류 25는 F-06-4·F-06-5 시험의 구현 전 오류), purchase 이 묶음 오류는 4차와 같은 9(새 공개 면), `approval-refund.int` 오류 0.
- **시험 리뷰 다시 보기 TR-16 반영**(review-fix 6차 커밋, `Fix-By: test`, 2026-12-04, 49d5a6b9a): pu int FX-12 세부 12의 STARTED 단계와 FENCED 단계 끝에 각각 새 승인 ID로 9,999·10,001 → 422 `approval-refund-amount-mismatch`를 더하고, 그 뒤 보상 행이 한 줄·상태 그대로(STARTED·FENCED)·호출 0·큐 행 0인지 본다(ADR-0423 결정 7 '이미 있는 보상 행에 답할 때도 같은 금액 검사'). 통합 대기, 예상: 세부 12는 지금도 첫 실행이 `REFUNDED`라 앞 줄에서 실패(보상 갈래가 없음). 타입 검사 오류는 늘지 않았다(4차와 같은 9).
- **구현 시험 이의 11·12 반영**(review-fix 7차 커밋, `Fix-By: test`, 2026-12-04, '시험 이의' 11·12): pu `test/purchase-schema.test.ts`. 기준 트리(갈래 폴더, PRF-175-FIX 구현 없음) `pnpm --filter @peaket/purchase-svc test test/purchase-schema.test.ts` → 99개 가운데 실패 2·통과 97. 실패 둘은 FX-14 세부 7 두 시험이고 까닭은 여전히 구현 없음(0048 기록이 없어 `entry48?.tag`가 undefined, schema.ts에 `failure_case_opened_at` 없음). 0032 절은 통과(지금도 회귀, 구현 뒤에도 0048 칸·색인을 빼고 봄). 타입 검사 오류 0.
- **통합 실패 확인 대기**(FX-02 세부 4, FX-04, FX-05 세부 1, FX-06 세부 1, FX-10 Drizzle 짝, FX-12 세부 1~13, FX-13 세부 1~7, FX-14 세부 5·6·8 운영 짝): 단위 시험 커밋(bf4e2dac1) 뒤 10:04에 Docker 잠금(`bash D:/ticketpass-locks/lock.sh take docker wave-cs-prf175fix-test`)을 한 번 불렀으나 줄 5번째(자리 주인 `wave-cs-kindcheck`)라 바로 `drop`으로 줄에서 빠졌다. 감독이 부르면 돌릴 명령은 `pnpm exec turbo run build --filter=@peaket/purchase-svc^... --filter=@peaket/ops-svc^...` 뒤 `pnpm --filter @peaket/purchase-svc test:integration test-int/prf175fix-approval-refund.int.test.ts test-int/charged-closed-case.int.test.ts test-int/approval-refund.int.test.ts`(마지막은 F-06-3 R-T26 다섯의 Outbox 파티션 고침 확인), `pnpm --filter @peaket/ops-svc test:integration test-int/case-system-refund.int.test.ts`다(FX-12·13도 첫 purchase 파일에 있어 명령은 같다). 세 파일의 타입 검사 오류는 0이다. 보상 실행기 시험(FX-12 세부 4)은 실제 `CompensationRunner`·`FenceCompensation`·`CancelCompensation`을 돌리므로 BAT-011 보상 시험(`test-int/compensation.int.test.ts`)과 같은 DB 표를 쓴다(각 파일이 자기 컨테이너라 겹치지 않음).

## 시험 결과

구현 담당이 채운다.

## 리뷰

### 시험 리뷰

시험 리뷰 담당(`claude-wave-cs-review-prf175fix`, Review-Of: test)이 시험 커밋 `bf4e2dac1`·`5c2f84032`·`52d7db731`·`669b66a82`만 계획·ADR-0423·정본과 견주어 읽었다(제품 코드는 값 확인용으로만 읽음, 시험은 돌리지 않음). 통합 시험(purchase `prf175fix-approval-refund`·`charged-closed-case`, ops `case-system-refund`)은 Docker 차례가 없어 실패 확인을 못 했으므로 코드 읽기로 봤고, 아래 '실패 확인' 대조는 감독이 Docker를 열어 주면 한 번 더 한다.

**지적 표**(심각도: 높음 = 돈·좌석 값이 틀려도 초록, 중간 = 틀린 구현이 통과하는 빈칸, 낮음 = 모양·이름)

| 번호 | 파일·시험 | 문제 | 정본 근거 | 고칠 것 | 심각도 |
| --- | --- | --- | --- | --- | --- |
| TR-01 | pu `test-int/prf175fix-approval-refund.int.test.ts` FX-12 세부 3~8 | 발권 전(APPROVED) 주문의 시스템 잘못 환불은 보상이 결제를 **전액** 취소한다. 그런데 모든 세부가 승인 금액 = 주문 합계(10,000)만 쓴다. 계획 §3이 APPROVED 갈래를 '남은 환급액 검사 전에' 두므로, 승인 금액이 합계와 다른 경우(9,999·10,001·0, 두 줄 주문의 한 줄 몫)를 구현이 검사하지 않고 보상을 시작해도 시험이 모두 초록이다(승인한 금액과 실제 취소 금액이 어긋남, A 돈). 지금 코드의 422 규칙(`approval-refund-amount-mismatch`, approval-refund.ts 135행)이 이 길에서 빠질 위험이다 | payment §2 보상 ③(전액 취소)·`specs/payment.qnt` compCancel, ADR-0423 결정 7, transfer-refund §7.2 '실행'(공제 0원 전액), 기존 422 규칙 | 세부 추가(경계 양쪽): 한 줄 10,000 주문에 9,999·10,001·0 → 422 `approval-refund-amount-mismatch`·보상 행 0·큐 행 그대로·호출 0. 두 줄(10,000·5,000) 주문에 10,000(일부) → 422, 15,000 → `REFUND_PENDING`. 계획 담당이 APPROVED 갈래의 금액 규칙이 다르다고 정하면 '시험 이의'로 | 높음 |
| TR-02 | 같은 파일 FX-12 세부 3·4 | ADR-0423 결정 7 '겹침'(같은 승인 ID의 다시 실행·같은 주문의 다른 승인이 보상 하나의 상태로 답함)을 **보상이 끝난 뒤**(COMPENSATED)만 본다. STARTED·FENCED 중 다시 실행은 없다. 구현이 매번 `start`를 다시 시도하다 `NOT_APPROVED`·충돌로 던지거나 보상 행을 지워 다시 만들어도 통과한다 | ADR-0423 결정 7 겹침·답, 보상 주문당 한 행(기본 키 `order_id`) | 세부 추가: 세부 3 직후와 `fenced` 뒤 각각 같은 ID·다른 ID로 실행 → 둘 다 `REFUND_PENDING`·같은 보상 취소 ID·`order_compensation` 한 행(STARTED/FENCED 그대로)·결제·티켓 호출 0·큐 행 0 | 중간 |
| TR-03 | 같은 파일 FX-12 세부 5 | 겨룸의 한쪽(이미 잡은 큐 행에 보상이 먼저 → 발권 성공 반영 `LEASE_LOST`)만 있다. 반대쪽(주문 행을 읽은 뒤 `start` 직전에 발권이 CONFIRMED로 끝남 → 시작 `NOT_APPROVED` → 409, 승인자가 같은 승인 ID로 다시 누르면 발권된 주문의 길(티켓 취소·환급 행))은 ADR 결정 7이 정했는데 시험이 없다. 그 갈래가 409 대신 보상을 만들거나 환급 행 없이 DONE을 답해도 통과한다(이중 발권·이중 취소 틈, A 돈·좌석) | ADR-0423 결정 7 '시작이 `NOT_APPROVED`면 409', payment §2 '승인 뒤 발권' | 어댑터 경계에서 주입: `compensations.start`를 감싸 호출 직전에 주문을 CONFIRMED(티켓 ID 적힘)로 바꾸는 대역 → 409 `approval-refund-conflict`·보상 행 0·환급 행 0, 같은 승인 ID로 다시 실행 → 티켓 길 `REFUNDED`·환급 행 | 중간 |
| TR-04 | op `prf175fix-case-system-refund.test.ts` FX-02, `prf175fix-cancellation-decision.test.ts` FX-08 세부 3, ops 통합 FX-02 세부 4 | 같은 규칙이 두 곳에서 겹쳐 지켜진다: ① '이 건의 승인이 이미 있으면 마저 해결·409'(미리 보기) ② 승인 저장의 같은 ID 충돌 → 409. 동시 시험은 어느 가드가 막았는지 가르지 못한다(미리 보기만 있어도, 충돌 변환만 있어도 `[201, 409]`가 나올 수 있고, 단일 스레드 메모리 조립에서는 두 요청이 겹치지 않을 수도 있다). 충돌 변환(메모리 `insert`가 던지는 모양과 PostgreSQL 23505 `approval_request_pkey` 모양 둘)을 빼는 결함이 통과한다 | architecture §8.6 자주 놓친 결함 '겹친 가드는 하나씩 빼 보고 각각을 잡는 시험', ADR-0423 결정 1 '저장이 같은 ID와 부딪히면 409' | 결정적 시험: 건 OPEN·승인 없음 상태에서 `MemoryApprovalLifecycleStore.prototype.insert`가 같은 ID 충돌을 한 번 던지게(Drizzle 모양의 23505도 한 번) → 409 `case-already-resolved`·5xx 아님. 두 경로(system-refund·FLAGGED REFUND) 모두 | 중간 |
| TR-05 | op FX-01·FX-08 | ADR-0423 결정 1이 정한 **확인 차례**를 가르는 시험이 없다. 지금 시험은 각 자리를 따로 본다. 예: 해결된 건 + 남은 환급액 0(승인이 실행돼 DONE이 된 뒤 가장 흔한 두 번째 클릭)이면 `case-already-resolved`여야 하는데 `case-nothing-to-refund`를 먼저 판정해도, 해결된 건 + 근거 404, 해결된 FLAGGED에 system-refund(`case-not-refundable`이 먼저)·해결된 비FLAGGED에 cancellation-decision(`case-not-flagged`가 먼저), 해결 확인과 승인 연결 503의 앞뒤가 바뀌어도 통과한다. 화면 글이 갈리므로(결정 5) 사용자에게 보이는 값이다 | ADR-0423 결정 1 확인 차례, openapi createOpsCaseSystemRefund | 표 시험: (해결됨 + `bases` 0), (해결됨 + 근거 없음), (해결된 FLAGGED 건에 system-refund), (해결된 TICKET_NOT_ISSUED 건에 cancellation-decision), 각각 기대 type | 중간 |
| TR-06 | pu int FX-13 세부 1~3 | 재량 면제 깎기(ADR-0423 결정 8 '줄 번호 차례로 0원까지')의 경계가 한 가지뿐이다. (a) 면제 금액이 1번 줄 남은 값보다 큰 경우(예 150,000 → 1번 0·2번 50,000)가 없다. (b) 정본이 말하는 재량 면제는 **이미 취소(공제)된 티켓에 면제분을 더 환급**하는 것인데(transfer-refund §3.2·§7.2 '티켓을 취소하지 않고 면제분만 부분 취소로 더 환급', 기본 환불은 자동) 시험은 취소 이력 없는 CONFIRMED 주문에만 면제를 둔다. 기본 환불(티켓 취소 행 REFUNDED·공제 있음) + 면제 + 시스템 잘못 환불이 겹칠 때 이미 0인 줄을 건너뛰어 **다른 줄을 깎는지**가 값으로 정해지지 않아, 결제액보다 적게 환급해도 통과한다 | ADR-0423 결정 8, ADR-0400 결정 4, transfer-refund §3.2·§7.2 | (a) 면제 > 1번 줄 남은 값 세부 추가. (b)는 정본에 값이 없으므로 계획 담당이 ADR-0423 결정 8을 채워(이미 환급된 줄에서 깎지 않는다 등) '시험 이의 판단'에 적은 뒤 그 값으로 시험을 더한다 | 중간 |
| TR-07 | op `approval-basis-http-ports.test.ts` FX-05 세부 2 | `changed`의 목록이 반쪽이다. ADR-0423 결정 3은 `REFUNDED`·`CANCELED`·`CANCELLED`만 TARGET_CHANGED라 했는데 시험은 `REFUNDED`만 거부 쪽에 둔다. 구현이 `REFUNDED`만 남기면 취소된 주문의 환불 승인이 실행으로 넘어가도 통과한다. 허용 쪽도 닫힌 셋만 보고 APPROVED·CONFIRMED·`orderStatus` 없는 답(본문 404)은 안 본다 | ADR-0423 결정 3, architecture §8.6 '허용·거부 목록은 목록 밖의 값마다' | 표 시험으로: TARGET_CHANGED = REFUNDED·CANCELED·CANCELLED, OK = FAILED·EXPIRED·COMPENSATED·APPROVED·CONFIRMED·주문 근거 없음(404) | 중간 |
| TR-08 | pu `prf175fix-compensation-failure-case.test.ts`의 `MemoryCompensationJobs`(FX-14 세부 1~3) | 메모리 짝이 `pendingFailureCases`·`markFailureCaseOpened`의 운영 약속(limit < 1 RangeError, FAILED 시각·주문 ID 차례, 비FAILED 행 제외, 연 시각 한 번)을 **직접 구현**하지만 같은 계약 표를 두 짝에 돌리지 않는다. 운영 짝은 통합 세부 5가 일부(후보 집합·한 번·limit 1)만 본다. 안티패턴 TA-C09 '진짜와 짝이 없는 가짜'이고 FX-10은 같은 일을 계약 표로 풀었다 | 안티패턴 지침 원칙 3(행동 짝), 같은 묶음 FX-10 | FX-10 꼴 계약 보조 파일(`compensation-failure-contract.ts`)을 두고 메모리 짝(단위)과 `DrizzleCompensation`(통합)에 같은 표: 차례(시각·같은 시각이면 주문 ID), `limit` 1·0(RangeError), 상태별 제외, 연 시각 한 번 | 중간 |
| TR-09 | 같은 파일 FX-14 세부 3 | 계획 §3의 '한 행 실패는 그 행만 다음 틱'을 가르는 시험이 없다(거절 시험은 후보 한 행뿐). 첫 행에서 던져 틱 끝 열기를 멈추는 구현(뒤 행이 굶음)이 통과한다. ops 답 가짜가 `accepted: false`·연결 자체 실패(요청 함수가 던짐)도 빠졌다 | 계획 §3, ADR-0423 결정 9(2xx·`accepted: true`가 아니면 던짐) | 두 행 + ops 답 [503, 202 accepted]: 같은 틱에 요청 둘, 첫 행만 연 시각 비고·둘째는 열림, 다음 틱엔 첫 행만 다시. 거절 표에 `accepted: false`와 요청 함수 예외 행 추가 | 중간 |
| TR-10 | op FX-03 | D3(승인 저장 뒤 건 해결 실패 → 다시 누름)의 짝이 `cancellation-decision` REFUND에는 없다. 그 경로도 고정 승인 ID라 다시 누르면 충돌로 409가 되지만, ADR-0423 결정 1의 '마저 해결' 문장은 system-refund만 말한다. FLAGGED 건이 영구 OPEN인데 환불 승인은 만들어진 채 남을 수 있다(되돌림). 값이 정본에 없다 | ADR-0423 결정 1(마지막 줄), transfer-refund §7.1 '해결된 건' | 계획 담당이 FLAGGED REFUND 다시 누름의 기대(마저 해결 후 409 등)를 정하고(시험 이의 판단), `MemoryCsCaseStore.prototype.update` 한 번 실패 → 다시 누름 시험을 FX-03 세부 3으로 더한다 | 중간 |
| TR-11 | op FX-08 | 동시 VOID 둘·VOID 뒤 VOID는 안 본다. VOID는 승인이 없어 고정 ID 가드가 없고 해결된 건 검사만 지키므로, 겨루면 ticket-svc 무효·purchase 취소 행 무효를 두 번 부를 수 있다 | ADR-0423 결정 1(cancellation-decision 해결된 건 409) | 동시 VOID 둘 → 200 하나·409 하나(또는 기대를 계획 담당이 정함), `voidOrder` 호출 수 단언 | 낮음 |
| TR-12 | ch `live-system-refund.test.mjs` FX-09 | 글(`text`)만 단언하고 `kind`는 안 본다(패널이 `kind`로 분기하면 틀린 kind가 통과). 계획 §3의 `'cancellation-decision'` 맥락은 시험도 글도 없다(ADR 결정 5 표는 시스템 잘못 환불 글만). 표에 없는 답(409 다른 type·422·5xx)의 맥락 안 동작도 안 본다 | ADR-0423 결정 5, 계획 §3 | `kind` 단언 추가, `cancellation-decision` 맥락을 계획·ADR에서 빼거나 글을 정해 시험, 표 밖 답은 지금 글 그대로인지 회귀 한 줄 | 낮음 |
| TR-13 | pu int FX-12 세부 2 | `expect(['not-found','not-approved']).toContain(...)`가 느슨하다. 보상 시작 뒤 주문은 APPROVED이고 큐 행만 없어 답은 `not-found`다(ops 컨트롤러 404 `order-not-found`의 '발권 큐 행이 없는 주문') | 컨트롤러 ticket-reissue 오류 표, ADR-0423 결정 7 | `toBe('not-found')`로 | 낮음 |
| TR-14 | pu `purchase-schema.test.ts` 세부 7 첫 시험 | 0048 SQL의 ALTER 문을 `alter table order_compensation add column failure_case_opened_at timestamp with time zone`로 **글자 그대로** 맞춘다. 이 저장소의 손으로 쓴 마이그레이션은 `ADD COLUMN IF NOT EXISTS`를 쓰므로(0042) 올바른 구현이 이 시험에서 틀린다(색인 쪽 정규식은 `IF NOT EXISTS`를 받는다) | `purchase-schema.test.ts` 0032·0042 절의 꼴 | ALTER 문도 `(if not exists )?`를 받게 | 낮음 |
| TR-15 | 계획 §4 FX-04 줄, 시험 이름 | 계획 §4 FX-04 ⑤('재량 면제 행은 남은 환급액을 깎지 않음')가 시험(세부 5는 티켓 값 회귀)·ADR 결정 8·§9-1과 달라 낡았다. FX-14 이름의 `P-T39` 원 숫자가 세부 5·7은 ③, 세부 6은 ②로 섞였다(정본 원 숫자는 모두 있고 장부에서 이미 자동 시험인 항목이라 빈칸을 덮지는 않는다) | 계획 §4·§9 | 계획 담당이 §4 FX-04 ⑤ 줄을 고치고, 시험 담당은 FX-14 세부의 원 숫자를 한 가지(보상 걸음이면 ③)로 | 낮음 |

**시험 이의 판단**(계획 §9 판단과 시험 이의 1~7을 견줘 봤다)

1. 이의 1(FX-04 ⑤ → 재량 면제 몫을 '이미 환급한 몫'으로): 받아들인다. ADR-0400 결정 4가 면제를 빼라고 하지 않아 '깎지 않는다'를 회귀로 굳히는 것이 틀렸다. 다만 값의 경계는 TR-06(이미 취소된 티켓과의 겹침)에서 아직 정해지지 않았다.
2. 이의 2(FX-12 정본 공백 → 보상 세 걸음): 받아들인다. `specs/payment.qnt` `csConfirm` → `compStart` → `compFence` → `compCancel`과 payment §2 T20이 그 길을 정한다. 이 길의 새 빈칸이 TR-01(금액)·TR-02(진행 중 다시 실행)·TR-03(NOT_APPROVED 겨룸)이다.
3. 이의 3(화면 글 끝 마침표 없음): 받아들인다(ADR-0423 결정 5 칸 그대로). TR-12는 글 밖의 빈칸이다.
4. 이의 4(FX-05 세부 2의 REFUNDED): 받아들인다. 닫힌 주문은 T23·T24로 갈 수 없어 짝 표를 만들 수 없다. TR-07이 목록 반쪽을 메운다.
5. 이의 5(FX-11의 TICKET_NOT_ISSUED 쪽 빈칸): 받아들인다(낮음, 갈래 정리 목록 몫). 코드 읽기상 두 종류가 같은 동작이다.
6. 이의 6(시험 자리 바뀜): 받아들인다. 새 파일 일곱이 계획 §4 '넣을 곳'을 갈음하고 이름의 `PRF-175-FIX FX-NN`으로 찾는다.
7. 이의 7(`Date.now()`): 구현 몫이 맞고, FX-03 세부 1 끝의 `resolvedAt` 한 줄(가짜 시계 시각)이 그 값을 지킨다(코드 읽기: 지금 컨트롤러 두 경로가 `Date.now()`를 넘기므로 실제 결함으로 실패한다).

시험 담당이 정한 이름은 계획과 어긋나지 않는다: `HttpCompensationFailureNotice(client, internalToken)`(계획 §2의 `http-compensation-failure-notice.ts`, 생성자 꼴이 `HttpChargedClosedOrderNotice`와 같다), `pendingFailureCases(limit)`→`{ orderId, failedAtMs }[]`·`markFailureCaseOpened(orderId, nowMs)`→`boolean`(계획 §2·§3 이름과 같고 반환 모양만 시험이 정했다), `CompensationRunnerDeps.failureNotice`·`failures`(계획 §3과 같다. 둘 다 선택 칸이라 시험의 펼친 칸이 구현 전에도 컴파일된다), 지표 종류 `COMPENSATION_FAILED`는 현재 `PromCsCaseSignals`의 종류 목록에 없어 구현이 더해야 한다. 정할 것이 남은 곳은 두 가지다: ① `failedAtMs`가 무엇의 시각인지(시험은 FAILED를 쓴 `updated_at`으로 통합 세부 5가 고정함), ② `booking/index.ts` 내보냄에 `HttpCompensationFailureNotice` 추가(구현 몫).

**확인했으나 문제 없음**

- 값의 출처: 승인 ID(`ApprovalRequest:case-system-refund:`·`case-cancellation-refund:`), 항목 열쇠(`order-item-refund:` 주문:줄), 보상 취소 ID(`compensation:` 주문), 짝 표 eventKey는 시험 안에서 ADR의 씨앗으로 따로 셈한다(코드 상수를 가져오지 않음). 리뷰 담당이 FX-14 fixture의 eventKey 둘을 `node`로 다시 셈해 같음을 확인했고, ops FX-14 세부 4의 결과 기한(11-30·12-08)도 시험 달력으로 다시 손으로 셌다.
- 안티패턴 지침 표 grep(`as unknown as`·`as any`·`@ts-*`·타입 없는 `vi.fn()`·고정 대기·`toBeDefined`/`toBeTruthy`·`.skip`·`.only`·`Date.now()`) 새 시험 파일 열한 개에서 0건. 가짜는 모두 `satisfies`·`implements`이고, 단위 시험의 로컬 HTTP 서버(`approval-basis-http-ports`)에는 `// real-time:` 예외 표기가 있다. 장애 주입(`MemoryCsCaseStore.prototype.update`·`MemoryApprovalLifecycleStore.prototype.insert`)은 저장소 어댑터 경계이고 `afterEach(vi.restoreAllMocks)`로 되돌리며 주입이 실제로 닿았는지(5xx·`failMarkOpened` 0) 단언한다.
- 경계·멱등 중 충분한 것: FX-04 세부 3(15,000 → 0, 같은 승인 ID 다시 = 처음 답·새 호출 0)·세부 4(CONFLICT와 유일 색인 23505 둘)·FX-13 190,000 / 190,001·VOIDED 행 비교(VOIDED만 두면 지금도 통과하는 빈손을 VOIDED 아닌 행과 같이 둬 가름)·FX-14 세부 2 101건 → 100·1·0(양쪽)·세부 1에서 `createdAt`(FAILED 시각)과 `nowMs`를 다르게 잡아 둘을 가름.
- FX-12 세부 4: 발권 막기(사유 `EXCEPTION`) → 결제 취소(보상 취소 ID·사유 `EXCEPTION`)를 한 배열로 순서까지, 끝 상태(COMPENSATED)와 같은 승인 ID·다른 승인 ID의 `REFUNDED`·새 호출 0을 본다. 세부 5는 코드 읽기로 `DrizzleTicketIssue.complete`가 큐 행이 없으면 `LEASE_LOST`를 돌려주는 것(주석 22~24행)과 맞고, 주문이 APPROVED로 남고 `ticket_id`가 비는 것까지 단언한다. 발권 막기가 이미 만든 티켓을 폐기하는 것은 ticket-svc(HOT-161) 몫이라 이 묶음 시험 밖이 맞다. FX-12 세부 1·2는 환급 안 한 대조 주문이 발권을 부르게 해 빈손 통과를 막는다.
- 메모리 짝·가짜 시계: ops 시험은 실제 AppModule(메모리)에 주문 근거·실행 포트만 `satisfies` 대역이고 시계는 `fakeClock`이다. FX-10은 같은 계약 표를 메모리 짝과 Drizzle 짝에 돌린다(외래 키만 운영 짝 몫으로 남김, 주석과 일치). 동일 규칙의 메모리 `insert`와 Drizzle 기본 키 충돌 모양 차이는 TR-04가 메운다.
- 이름 꼴: 새 시험 이름의 ID 뒤 원 숫자는 모두 정본에 있다(P-T39 ②③④, P-T19 ②, R-T26 ②). 이름 안에 다른 원 숫자가 없고(grep), 변수로 만든 FX-10 이름은 장부가 못 읽어 무해하다. 세부는 `세부 N`으로 써 장부가 정본 세부로 읽지 않는다. 그 원 숫자 항목들은 장부에서 이미 자동 시험이라 새 이름이 빈 항목을 덮어 쓰지 않는다(P-T39 ③은 compensation 시험들이 이미 가짐, R-T26 ②도 같음).
- '실패 확인'의 통과 줄(FX-03 세부 2·FX-06 세부 2·FX-09 세부 3·FX-11·FX-14 세부 4)의 까닭이 맞다. 특히 ops 쪽 FX-14 세부 4는 ops 코드가 이미 `REFUND_FAILED`·`COMPENSATION`을 받고 3영업일 기한을 셈하므로 통과가 정당하다(ADR-0423 결정 9 'ops 코드는 바꾸지 않는다'). purchase 409가 ops에서 승인 FAILED·실행 실패 건이 되는 길은 기존 시험(`approval-lifecycle-review-fix`·`cs-approval-failure-cases`)이 본다.
- 통합 시험이 CI에서 돈다: ci-node 통합 잡에 purchase-svc·ops-svc `test:integration`이 있다(TA-V15).

**판정**: 수정 요청. 높음 1(TR-01)·중간 9(TR-02~10 가운데 TR-06·TR-10은 계획 담당이 값을 정한 뒤)·낮음 5(TR-11~15). 시험 담당이 TR-01~05·07~09를 반영하고(`Fix-By: test`), 계획 담당이 TR-06·TR-10의 값을 '시험 이의 판단'에 정하면 시험 담당이 그 시험도 더한다. 그 뒤 리뷰 담당이 고친 곳만 다시 본다. 통합 실패 확인(FX-02 세부 4·FX-04·FX-05 세부 1·FX-06 세부 1·FX-10 Drizzle·FX-12·FX-13·FX-14 세부 5·6)은 Docker 차례 뒤에 돌려 '실패 확인' 표의 예상과 대조해야 시험 고정이 완료된다.

#### 다시 보기(2026-12-04)

시험 리뷰 담당(같은 세션)이 계획 담당의 값 결정(`ef59faf46`·`f42c3c8fb`, ADR-0423 결정 1·5·7·8)과 시험 담당의 반영(`c9d4a0625`·`7090d9fec`)만 다시 봤다(한 바퀴). 시험은 돌리지 않았다(통합은 Docker 대기).

| 지적 | 상태 | 확인한 것 |
| --- | --- | --- |
| TR-01 | 닫힘 | FX-12 세부 9~11: 9,999·10,001·0 → 422·보상 행 0·큐 행 그대로·호출 0, 두 줄 주문의 한 줄 몫 422·합계 15,000은 `REFUND_PENDING`, COMPENSATED(사유 EXCEPTION)에도 9,999 422·10,000 `REFUNDED`. 결정 7의 금액 문장(전액 취소라 항목 합계와 같아야 하고 보상 시작 전에 검사)과 일치하고 payment §2 보상 ③(전액 취소)과 맞다. 남은 빈칸은 TR-16 |
| TR-02 | 닫힘 | 세부 12: STARTED와 FENCED 각각에서 같은 ID·다른 ID가 모두 `REFUND_PENDING`·같은 보상 취소 ID·보상 행 하나·호출 0·큐 행 0 |
| TR-03 | 닫힘 | 세부 13: 어댑터 경계(`start` 감싸기)에서 실제 발권 큐 `claim`·`complete`로 CONFIRMED를 만든 뒤 시작 → 409·보상·환급 행 0, 같은 승인 ID로 다시 → 티켓 취소 → 결제 취소 → 환급 행 `REFUNDED`. 주입이 닿았는지(`raced`)도 단언한다 |
| TR-04 | 닫힘 | 계획 결정(두 가드를 따로 두고 `23505`+`approval_request_pkey`만 409)이 맞다: 다른 제약의 23505를 409로 삼키면 다른 오류가 숨는다. 시험: system-refund(FX-02 세부 5·6)와 FLAGGED REFUND(FX-08 세부 4·5)에서 충돌 모양 한 번 주입 → 409 `case-already-resolved`·건 OPEN·승인 0, 다른 제약은 5xx. 세부 7은 메모리 저장소가 같은 ID에 Drizzle과 같은 모양으로 던지는 것(짝)을 본다 |
| TR-05 | 닫힘 | 확인 차례 표 다섯 행(해결됨+남은 환급액 0, 해결됨+근거 없음, 처리함 갱신으로 해결됨, 해결된 FLAGGED에 system-refund → `case-not-refundable`, 해결된 미발권에 cancellation-decision → `case-not-flagged`)과 승인·근거 호출이 늘지 않음. ADR 결정 1 차례와 같다 |
| TR-06 | 닫힘 | 결정 8의 값(공제부터 → 취소 안 된 항목 줄 번호 차례, 0원 건너뜀, 넘친 몫은 다음 항목)은 POL-038 ②(재량 면제 = 공제 면제, 공제 뒤 기본 환불은 자동, 면제분만 추가 환불)와 맞다. 세부 4(150,000 → 1번 0·2번 50,000)·5(취소+공제 10,000: 남은 환급액 110,000, 시스템 잘못 환불 110,000은 409, 면제 10,000 뒤 100,000)·6(면제 15,000: 공제 10,000 먼저, 5,000은 1번 줄 → 95,000)·7(끝나지 않은 취소가 있으면 409)이 값을 그대로 단언한다. 이의 10(면제는 주문 상태·주문 사건을 바꾸지 않음)도 세부 1·5가 `order_event` 행으로 본다 |
| TR-07 | 닫힘 | `changed` 표: REFUNDED·CANCELED·CANCELLED → TARGET_CHANGED, FAILED·EXPIRED·COMPENSATED·APPROVED·CONFIRMED → OK, 주문 근거 404 → OK |
| TR-08 | 닫힘 | 새 `compensation-failure-contract.ts`를 메모리 짝(단위)과 `DrizzleCompensation`(통합)에 같은 표로 돌린다: 상태별 제외·FAILED 시각 차례·같은 시각이면 주문 ID 차례·limit 1·0 RangeError·연 시각 한 번·없는 주문 false |
| TR-09 | 닫힘 | 후보 둘에 ops [503, 202]면 같은 틱에 요청 둘·첫 행만 미연·다음 틱 첫 행만 같은 eventKey. 거절 표에 `accepted: false`와 요청 함수 예외 추가 |
| TR-10 | 닫힘 | FX-03 세부 3(FLAGGED REFUND 마저 해결 뒤 409)·세부 4(VOID: 근거 상태 VOIDED이고 건 OPEN이면 ticket-svc를 다시 부르지 않고 이번 사유로 해결 뒤 409). 결정 1과 일치하고 `case-cancellation-not-voidable`은 REFUNDED일 때만 남는다는 문장과도 모순이 없다 |
| TR-11 | 닫힘(결정 방식 확인) | 이의 8의 방식(잠금·고정 키 없이 purchase 취소 행 무효의 조건부 갱신이 가르고, 진 요청은 근거를 다시 읽어 VOIDED면 마저 해결 뒤 409)이 정본과 맞다: `ticket.proto` `VoidTickets`가 (주문, 세대)로 멱등이고 다시 부르면 `voided` 0·`already_entered` 같은 값이라고 적혀 있어 ticket-svc를 두 번 불러도 무효 티켓 합은 한 번 몫이다. 시험: 세부 7(동시 → `[200, 409 case-already-resolved]`, 취소 행 무효 참 1번, 해결 감사 1줄, 무효 호출 1~2번·무효 티켓 합 1, 승인 0), 세부 8(취소 행 무효 거짓 → `case-cancellation-void-failed`·건 OPEN), 세부 6(VOID 뒤 VOID). 대역을 계약(조건부 갱신·멱등)대로 바꿨고 '호출 1~2번' 범위 단언은 '합 1'이 받쳐 주므로 느슨하지 않다 |
| TR-12 | 닫힘 | kind 단언(resolved·not-found·forbidden), 표 밖 답 다섯이 맥락 있어도 지금과 같음, FLAGGED 결정 409 다섯이 맥락 없이 지금 글 그대로. 이의 9(맥락은 `system-refund` 하나, 결정 5 '이 표는 시스템 잘못 환불 패널의 글')와 일치 |
| TR-13·14·15 | 닫힘 | `not-found` 고정, 스키마 ALTER가 `IF NOT EXISTS`를 받음, 계획 §4 FX-04 ⑤ 줄이 시험과 같아졌고 FX-14 세부 6 이름이 ③ |

**Outbox 파티션 준비 고침**(`7090d9fec`, 두 통합 파일 `beforeAll`에 `ensureOutboxPartitions(admin, fakeClock({ now: NOW }))`): 준비 코드뿐이고 단언·시험 이름·기대값은 안 바뀌었다. 고정 시계 날짜의 UUIDv7 Outbox ID가 파티션 밖이면 23514로 실패하던 날짜 의존을 없애, 시험이 '실행 날짜'가 아닌 시험 뜻으로 실패하게 한다(`cancellation.int`와 같은 방법). 시험 뜻을 바꾸지 않았다.

**새로 남긴 지적**

| 번호 | 파일·시험 | 문제 | 정본 근거 | 고칠 것 | 심각도 |
| --- | --- | --- | --- | --- | --- |
| TR-16 | pu int FX-12 세부 9~12 | 결정 7이 '이미 있는 보상 행(STARTED·FENCED·COMPENSATED)에 답할 때도 같은 금액 검사'라 했는데, 어긋난 금액은 보상 전(세부 9·10)과 COMPENSATED(세부 11)만 본다. STARTED·FENCED 행에 9,999를 보내 `REFUND_PENDING`을 답하는 구현이 통과한다 | ADR-0423 결정 7 금액 | 세부 12에 STARTED·FENCED 각각 9,999·10,001 → 422·보상 행 그대로 한 줄씩 | 낮음 |
| TR-17 | pu int FX-13 / 구현 리뷰로 넘김 | 결정 8은 시스템 잘못 환불이 '이미 취소된 항목에 남은 공제가 있으면 409'라 하는데, ops 건 경로는 `basis.refundableAmount`(공제 포함 110,000)로 승인을 만든다. 그러면 승인은 생기고 실행은 409가 되는 길이 있다(세부 5가 409까지만 본다). 시험 결함이 아니라 값 결정의 결과이므로 구현 리뷰가 근거 값(요청 때 공제 제외 여부)을 본다 | ADR-0423 결정 8, transfer-refund §7.2 | 구현 리뷰에서 확인(시험 추가 없음) | 낮음 |
| 정리 | FX-13 세부 1·4 | 재량 면제를 취소 이력 없는 주문에 두어 정본(공제 면제) 모습과는 다르지만, 결정 8의 상한(남은 환급액 합) 경계를 재는 시험으로는 타당하다. 세부 5~7이 정본 모습을 본다 | POL-038 ② | 조치 없음 | 낮음 |

**판정**: 지적 TR-01~15는 모두 닫혔다. 새 지적 TR-16·17은 낮음이고 시험 고정을 막지 않는다(TR-16은 시험 담당이 다음 시험 손질 때 함께). 계획 담당의 값 결정은 정본(payment §2 보상 ③·`ticket.proto` `VoidTickets`·POL-038 ②)과 맞다. 시험은 고정해도 된다. 고정 조건: 통합 실패 확인(FX-02 세부 4·FX-04·FX-05 세부 1·FX-06 세부 1·FX-10 운영 짝·FX-12 세부 1~13·FX-13 세부 1~7·FX-14 세부 5·6·8)은 Docker 차례에 돌려 '실패 확인' 표의 예상과 대조해야 하고, 그때까지 이 줄은 열려 있다.

**TR-16 반영 확인**(`d9ec20b8b`, 이 커밋만 봄): 닫힘. FX-12 세부 12가 STARTED와 FENCED 각 단계에서 새 승인 ID로 9,999·10,001을 보내 422 `approval-refund-amount-mismatch`를 단언하고(`expectAmountMismatch`), 바로 뒤 보상 행 상태(STARTED·FENCED, 사유 EXCEPTION)가 그대로임을 확인한다. 결정 7의 금액 문장과 맞고 앞 단언(`REFUND_PENDING`·같은 보상 취소 ID)은 안 바뀌었다. 통합 실패 확인은 여전히 Docker 대기다. (이 확인 줄은 공유 색인 탓에 e7dd7bcd2(F-06-5 커밋)에 섞여 들어갔고, 이 커밋이 리뷰 역할로 다시 남긴다)

**구현 시험 이의 11·12 확인**(`1b05d413f`, 이 커밋만 봄): 시험 뜻은 약해지지 않았다. 0032 절은 칸 이름 `failure_case_opened_at` 하나와 그 칸을 `where`에 쓰는 색인만 빼고 나머지 칸·기본값·널 허용·검사 제약·`order_compensation_next_attempt_idx` 정확 일치를 그대로 본다(가림이 이름·조건 하나로 좁고 0044 절과 같은 꼴). 0048 절은 `)where[ (]`로 형식만 느슨해졌고 `status = 'FAILED'`·`failure_case_opened_at is null`·ALTER 문·새 칸 하나와 색인 하나만 늘었는지는 그대로 단언한다.

### 구현 리뷰

구현 리뷰 담당이 채운다.

## 시험 이의

시험 담당(`claude-wave-cs-test-prf175fix`)이 적는다. 시험은 정본 값대로 썼고, 계획과 다르게 쓴 곳과 정본이 비어 결정이 필요한 곳이다.

1. **FX-04 ⑤를 바꿈(결정 필요, 낮음)**: 계획은 '티켓 있는 CONFIRMED 주문의 재량 면제 행은 남은 환급액을 깎지 않음'을 회귀로 두었으나, ADR-0400 결정 4의 '이미 환급한 몫'은 재량 면제(부분 환급, transfer-refund §3.2)를 빼라고 말하지 않는다. 그 단언은 정본이 정하지 않은 지금 동작을 굳히고, 면제 뒤 시스템 잘못 환불이 결제액을 넘는 금액으로 승인될 수 있다(돈은 payment-svc 원장이 `OVER_REMAINING`으로 막지만 purchase 어댑터가 '결과 모름'으로 읽는다, §7 둘째 줄과 같은 꼴). 그래서 세부 5는 정본과 맞는 회귀(티켓 있는 주문의 부분 환불 뒤 남은 환급액 = 남은 티켓 값, 새 행은 그 티켓 ID)로 바꿨다. 재량 면제 행을 남은 환급액에서 뺄지는 계획 담당·감독이 정한다.
2. **FX-12 정본 공백(결정 필요, A 돈·발권)**: payment §2 '승인 뒤 발권'·T20과 규칙 명세(`specs/payment.qnt` `csConfirm` → `compStart`)는 미발권 주문의 CS 확인 환불을 보상 길(큐 행 지움 → ticket-svc 주문 단위 발권 막기 → 결제사 취소 → COMPENSATED)로 그리지만, 지금 '시스템 잘못 환불' 실행(`ApprovalRefunds`)은 APPROVED 주문에 큐 행·발권 막기·T20을 하지 않고, ADR-0423·이 계획도 이 길을 정하지 않는다. 시험은 정본이 분명히 말하는 관측(환급 뒤 그 주문을 다시 발권하지 않음, CS 다시 발권 당기기를 받지 않음)만 단언하고 주문 상태(COMPENSATED 여부)·발권 막기 호출은 단언하지 않았다. 실행 길이 정해지면 ①환급 실행이 새 포트(발권 막기)를 받게 되면 FX-12 하네스(`ApprovalRefunds`의 지금 의존 다섯)가 바뀌어야 하고(시험 리뷰 반영 몫), ②이미 날아간 발권 호출이 환급 뒤 티켓을 만드는 틈(`complete`가 APPROVED 아닌 주문은 큐 행만 지움)은 ticket-svc 막기 없이는 남는다. 계획 담당의 ADR 초안이 필요하다.
3. **FX-09 글의 끝 마침표(낮음)**: ADR-0423 결정 5 표의 글은 마침표가 없고, 지금 패널의 `leadOnlyNote`('시스템 잘못 환불 요청은 CS 책임자(cs_lead)가 합니다.')는 마침표가 있다. 시험은 결정 5의 칸 그대로(마침표 없음)를 단언한다. d5 §7.6에 행을 옮길 때 한쪽으로 맞춘다.
4. **FX-05 세부 2의 REFUNDED(낮음)**: 짝 표는 닫힌 셋만 purchase 실제 답과 견준다. REFUNDED 대상 바뀜은 짝 표 EXPIRED 본문의 `orderStatus`만 `REFUNDED`로 바꾼 답으로 본다(닫힌 주문은 T23·T24가 없어 실제 purchase 답으로 만들 수 없다). 지금 동작의 회귀다.
5. **FX-11의 TICKET_NOT_ISSUED 짝(빈칸, 낮음)**: ADR-0423 결정 6은 두 종류의 지표 뜻이지만 계획은 `CHARGED_ON_CLOSED_ORDER`만 시험으로 두었다. 미발권 쪽(`TicketIssueRunner.reopenNotIssuedCases`)은 실행기가 발권 큐 포트 전체를 요구해 형 탈출 없이 같은 시험을 쓰기 어려워 더하지 않았다(지금 코드는 연 시각 쓰기 실패도 센다).
6. **시험 자리(계획과 다름)**: 감독 지시('같은 시험 파일을 고쳐야 하면 새 파일')대로 FX-01·02·03·07은 계획의 `cs-charged-closed-case.test.ts` 대신 새 op `test/prf175fix-case-system-refund.test.ts`, FX-08은 `approval-assembly-review-fix.test.ts`(소스 글 찾기 시험) 대신 새 op `test/prf175fix-cancellation-decision.test.ts`, FX-04·05 ①·06 ①·12는 `approval-refund.int.test.ts` 대신 새 pu `test-int/prf175fix-approval-refund.int.test.ts`, FX-09는 새 ch `live-system-refund.test.mjs`다. FX-10·11은 메모리 짝이 그 파일에 있어 `prf175-charged-closed-case.test.ts`·`charged-closed-case.int.test.ts`를 고쳤다. 구현 담당이 '시험 결과'를 적을 때 이 파일들을 돌린다.
7. **(관찰, 제품 코드, 낮음)** `OpsCasesController.systemRefund`·`cancellationDecision`은 건 해결 시각에 주입한 시계 대신 `Date.now()`를 넘긴다(가짜 시계 시험에서 `resolvedAt`이 벽시계). 이 묶음 시험은 그 칸을 단언하지 않는다. 컨트롤러 두 경로를 고칠 때 함께 볼 만하다.
8. **(시험 리뷰 TR-11, 낮음, 결정 필요) 동시 VOID 둘의 기대**: VOID는 승인이 없어 고정 ID 가드가 없고, 해결 확인 뒤 근거 읽기·ticket-svc 무효·취소 행 무효가 이어져 두 요청이 겹치면 둘 다 ticket-svc를 부를 수 있다(무효는 주문·세대 단위라 멱등일 것으로 보지만 정본에 없음). ADR-0423은 차례만 정해 '200 하나·409 하나·무효 호출 한 번'을 단언할 근거가 없어 겨룸 시험은 두지 않고, 차례 쪽(VOID 뒤 VOID 409)만 FX-08 세부 6으로 더했다. 잠금(건 판 대조 또는 고정 키)을 둘지 계획 담당이 정하면 시험을 더한다. → 판단(§9-12, ADR-0423 결정 1): 잠금 없이 취소 행 무효의 조건부 갱신이 가르고 진 요청은 409 `case-already-resolved`. FX-08 세부 7·8로 더했다(5차 커밋).
9. **(시험 리뷰 TR-12, 낮음, 결정 필요) `'cancellation-decision'` 맥락의 글**: 계획 §3은 `errorOf(e, 'cancellation-decision')`을 두지만 ADR-0423 결정 5 표는 시스템 잘못 환불 글만 있고, 그 글('이 건의 환불 승인 업무는…', '시스템 잘못 환불 요청은…')은 VOID에 맞지 않는다. 글을 정하거나 계획 §3에서 그 맥락을 빼야 시험을 쓸 수 있다. 지금 시험은 `system-refund` 맥락만 본다. → 판단(§9-13, ADR-0423 결정 5): 맥락을 뺐다. FX-09 머리 주석과 세부 5(FLAGGED 결정 409는 지금 글 그대로)를 맞췄다(5차 커밋).
10. **(구현 유의, 정본과 일치) FX-13 세부 5의 면제 뒤 주문 상태**: 지금 주문 전이 셈(`orderTransitionAfterCancel`)은 재량 면제 행도 취소한 항목으로 세어, 한 줄을 고객 취소한 두 줄 주문에 면제를 하면 주문이 REFUNDED(T23)가 되고 뒤의 시스템 잘못 환불이 '이미 환급·취소된 주문' 409로 막힌다. 계획 §4 TR-06 값(면제 뒤 시스템 잘못 환불 100,000이 1번 티켓을 취소)을 지키려면 면제 행을 항목 취소 수에서 빼야 한다. 면제는 티켓을 취소하지 않으므로(transfer-refund §3.2) 정본과 맞고, 시험은 면제 뒤 주문이 PARTIALLY_REFUNDED 그대로인지 단언한다. → 판단(§9-14, ADR-0423 결정 8): 받아들임. FX-13 세부 1(CONFIRMED 그대로·`order_event` 새 행 0)·세부 5(`order_event` 새 행 0)를 더했다(5차 커밋).
11. **(구현 시험 이의 11, 구현 담당이 냄, 고침) FX-14 세부 7 첫째 시험의 `' where '`**: 시험의 `canon()`은 괄호 둘레 빈칸을 지워 색인 칸 목록 뒤가 `…)where `(조건을 괄호로 싸면 `)where(`)가 되므로 `toContain(' where ')`는 어떤 SQL로도 통과하지 못했다(같은 파일 0032 절도 `)where`를 기대한다). `toMatch(/\)where[ (]/)`로 고쳤다(6차 뒤 7차 커밋).
12. **(구현 시험 이의 12, 구현 담당이 냄, 고침) 0032 절과 0048 새 칸·색인**: 기존 `P-T39 ③_BAT-011 0032 …` 시험은 schema.ts의 order_compensation 칸 전부를 0032 SQL에서 찾고 색인 목록 전체를 견줘, FX-14 세부 7이 요구하는 0048 칸 `failure_case_opened_at`·부분 색인과 함께 통과할 수 없었다. 0044 때(`NOT_ISSUED_COLUMNS`·`NOT_ISSUED_INDEX`)와 같이 0032 절이 0048의 칸(`COMPENSATION_FAILURE_CASE_COLUMNS`)과 조건에 `failure_case_opened_at`이 든 색인을 빼고 보게 고쳤다. 색인 이름은 정본이 정하지 않아 조건으로 가린다(7차 커밋).

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-wave-cs-plan-prf175fix | claude-opus-5-5 | 2026-12-04T09:09+09:00 | 2026-12-04T09:30+09:00 |
| test | claude-wave-cs-test-prf175fix | claude-opus-5-5 | 2026-12-04T09:33+09:00 | 2026-12-04T10:05+09:00 |
| plan | claude-wave-cs-plan-prf175fix | claude-opus-5-5 | 2026-12-04T10:06+09:00 | 2026-12-04T10:14+09:00 |
| plan | claude-wave-cs-plan-prf175fix | claude-opus-5-5 | 2026-12-04T10:16+09:00 | 2026-12-04T10:21+09:00 |
| plan | claude-wave-cs-plan-prf175fix | claude-opus-5-5 | 2026-12-04T10:50+09:00 | 2026-12-04T10:55+09:00 |
| plan | claude-wave-cs-plan-prf175fix | claude-opus-5-5 | 2026-12-04T11:13+09:00 | 2026-12-04T11:14+09:00 |
| test | claude-wave-cs-test-prf175fix | claude-opus-5-5 | 2026-12-04T10:16+09:00 | 2026-12-04T10:23+09:00 |
| test | claude-wave-cs-test-prf175fix | claude-opus-5-5 | 2026-12-04T10:25+09:00 | 2026-12-04T10:33+09:00 |
| review | claude-wave-cs-review-prf175fix | claude-sonnet-5-5 | 2026-12-04T10:36+09:00 | 2026-12-04T13:14+09:00 |
| test | claude-wave-cs-test-prf175fix | claude-opus-5-5 | 2026-12-04T10:59+09:00 | 2026-12-04T11:10+09:00 |
| test | claude-wave-cs-test-prf175fix | claude-opus-5-5 | 2026-12-04T11:15+09:00 | 2026-12-04T11:36+09:00 |
| test | claude-wave-cs-test-prf175fix | claude-opus-5-5 | 2026-12-04T11:38+09:00 | 2026-12-04T11:44+09:00 |
| test | claude-wave-cs-test-prf175fix | claude-opus-5-5 | 2026-12-04T11:46+09:00 | 2026-12-04T11:53+09:00 |

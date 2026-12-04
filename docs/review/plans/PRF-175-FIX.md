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
- **purchase**: `pu/refund/domain/cancellation.ts`(항목 열쇠 함수, `CancellationOrderView.lineNo`), `pu/refund/adapters/db/drizzle-cancellation.ts`(`byOrder`가 줄 번호를 읽고 열쇠로 맞춤, COMPENSATED 0원, 재량 면제 행 깎기), `pu/refund/application/approval-refund.ts`(`#createAll`·`allTickets`·`remainingByTicket`이 열쇠를 씀, APPROVED·COMPENSATED 주문 갈래), `pu/refund/domain/ports.ts`(보상 포트), `pu/refund/refund.module.ts`·`src/start.ts`·`src/relay-app.ts`(그 포트에 booking `DrizzleCompensation`을 꽂음, 승인 환급을 조립하는 곳만). booking 보상 코드와 ticket-svc는 바꾸지 않는다.
- **purchase D14(보상 실패 CS 건)**: 새 마이그레이션(0048 예정, 감독 확인 필요: `order_compensation.failure_case_opened_at`·부분 색인)과 `migrations/meta` 스냅샷(drizzle 생성기로), `pu/booking/adapters/db/schema.ts`, `pu/booking/domain/compensation.ts`(`CompensationJobs`에 `pendingFailureCases(limit)`·`markFailureCaseOpened(orderId, nowMs)`, 건 요청 포트 `CompensationFailureNotice`, eventKey 함수), `pu/booking/adapters/db/drizzle-compensation.ts`, 새 `pu/booking/adapters/http-compensation-failure-notice.ts`(`http-charged-closed-order-notice.ts`와 같은 꼴), `pu/booking/application/compensation.ts`(`CompensationRunner` 틱 끝 열기), `pu/refund/adapters/prom-cs-case-signals.ts`(종류 값 `COMPENSATION_FAILED`), `src/start.ts`·`src/relay-app.ts`(ops 주소가 있으면 알림 어댑터를 꽂음). 시험 대역이 `CompensationJobs`를 구현하므로 두 새 메서드는 선택 칸으로 둔다(없으면 열지 않음). ops 코드는 바꾸지 않는다(받는 종류·기한 규칙 그대로).
- **화면**: `apps/console-host/src/pages/cs-inbox/model/live.ts`(`errorOf`에 맥락 인자), 그 패널 배선(`cs-inbox/ui/`)이 맥락을 넘김.
- **계약·정본**: ADR-0423 '결과'의 목록(openapi 두 경로 409 설명 → `pnpm --filter @peaket/contracts gen`·`@peaket/api-client gen` 생성물 함께, transfer-refund §7.1·§7.2, payment §2 153·175행, data.md `order_cancellation.ticket_id`, d5 §7.6).
- ASVS 추적 표 `docs/security/asvs/transfer-refund.md` v5.0.0-2.3.3·2.3.4(업무 트랜잭션·잠금)·16.2.1(감사 메타데이터)에 걸리고 새 행은 없다. 구현 리뷰가 그 행을 본다.

## 3. 공개 인터페이스

- ops `ApprovalLifecycle.request(input, actor, options?: { approvalId?: string; origin?: 'CASE_ACTION' })`. `approvalId`는 소문자 UUID만, 같은 ID가 이미 있으면 `ProblemError` 409 `approval-conflict`. `origin: 'CASE_ACTION'`이면 `SYSTEM_FAULT_REFUND`의 요청 역할에 `cs_lead`를 더하고 `requesterRole`은 넘긴 역할 그대로.
- ops HTTP: `POST /v1/ops/cases/{caseId}/system-refund`의 차례는 ADR-0423 결정 1. 마저 해결할 때 결과 메모 `system-refund:{있는 승인의 사유}`. `cancellation-decision`은 종류 검사 뒤 해결된 건 409 `case-already-resolved`, REFUND는 고정 승인 ID.
- ops `HttpApprovalLifecyclePorts.changed`: 주문 근거 `orderStatus`가 `REFUNDED`·`CANCELED`·`CANCELLED`일 때만 `TARGET_CHANGED`.
- purchase `DrizzleCancellationOrders.byOrder`: 티켓 없는 항목의 `refundableAmount`는 단가 − 그 항목 열쇠의 VOIDED 아닌 행 합, 주문 COMPENSATED면 모든 항목 0. 그다음 VOIDED 아닌 재량 면제 행 합을 줄 번호 차례로 항목에서 0원까지 깎는다(티켓 있는 항목 포함, ADR-0423 결정 8).
- purchase `ApprovalRefundDeps.compensations?: { start(i: { orderId; reason; nowMs }): Promise<StartCompensationWriteResult>; get(orderId): Promise<{ status; reason } | undefined> }`(booking `CompensationJobs`의 `start`·`get` 모양이라 `DrizzleCompensation`이 그대로 맞는다. 선택 칸이라 기존 시험의 조립은 그대로 컴파일된다). `execute`는 `#approvalRows` 다음, 남은 환급액 검사 전에 주문 상태를 본다: APPROVED는 결정 7(사유 `EXCEPTION`, 답 `REFUND_PENDING`·`REFUNDED`·409), COMPENSATED는 보상 행 사유가 `EXCEPTION`이면 `REFUNDED`·아니면 409. 포트가 없거나 종류가 시스템 잘못 환불이 아니면 APPROVED는 409, 결제·티켓 호출 0.
- purchase D14: `CompensationRunnerDeps.failureNotice?: CompensationFailureNotice`(`open({ orderId, failedAtMs, nowMs }): Promise<void>`, 2xx·`accepted: true`가 아니면 던짐)와 `failures?`(지표). 틱 끝에 `pendingFailureCases(100)` → 행마다 `open` → `markFailureCaseOpened`. 한 행 실패는 그 행만 다음 틱, 후보 읽기 실패는 던지지 않음. 본문·eventKey는 ADR-0423 결정 9.
- 화면 `errorOf(e, context?: 'system-refund' | 'cancellation-decision')`. 맥락이 없으면 지금 글 그대로.

## 4. 시험 목록(시험 담당)

이름은 `P-T39 ②`·`P-T39 ④`(FLAGGED는 `P-T19 ②`) 뒤에 `PRF-175-FIX FX-NN ①`. 단언 값은 정본·ADR-0423에서(코드 상수를 가져오지 않음). PRF-175 '넘길 결함' 1·2·7의 재현 본문은 그대로 가져오고 이름 앞머리만 바꾼다. 'peaket-test-antipatterns'와 architecture §8.6 '자주 놓친 결함'을 먼저 읽는다. 장애 주입은 저장소 어댑터 경계에서만 한다(`MemoryCsCaseStore.prototype.update`·`memory-lifecycle-store.ts`의 `MemoryApprovalLifecycleStore.prototype.insert`를 한 번 던지게, 업무 로직은 진짜).

| ID | 넣을 곳 | 내용과 기대 | 기준 트리 |
| --- | --- | --- | --- |
| FX-01 | op `test/cs-charged-closed-case.test.ts` | ① 넘길 결함 1 본문 ② 같은 표를 `TICKET_NOT_ISSUED` 건으로. 둘 다 두 번째 409 type `case-already-resolved`, 승인 1, purchase 근거 호출이 첫 요청 뒤 늘지 않음 | 실패 |
| FX-02 | 같은 파일, 새 op `test-int/case-system-refund.int.test.ts` | ① 넘길 결함 2 본문 ② `TICKET_NOT_ISSUED` ③ 실제 PostgreSQL(AppModule DB 조립, 근거·실행 포트만 대역)에서 동시 둘 → `[201, 409]`, `approval_request` 그 대상 1행, 건 해결 감사 1줄 | 실패, ③ Docker |
| FX-03 | op 같은 파일 | ① 해결 쓰기 한 번 실패 → 첫 응답 5xx·승인 1·건 OPEN·실행 0 → 다시 → 409·승인 1(같은 ID)·건 RESOLVED·결과 메모는 첫 사유 ② 승인 저장 한 번 실패 → 5xx·승인 0·건 OPEN → 다시 → 201·승인 1 | ① 실패, ② 통과(이미 있는 동작, 승인 쓰기를 건 해결 뒤로 옮기면 빨개짐) |
| FX-04 | pu `test-int/approval-refund.int.test.ts` | ①② 넘길 결함 7 본문 ③ 두 줄(10,000·5,000원) 티켓 없는 주문: 환급 전 15,000, 뒤 0, 행 둘의 `ticket_id`가 서로 다르고 같은 승인 ID 다시는 행 그대로 ④ 같은 항목에 다른 승인으로 행을 넣으면 `CONFLICT`(유일 색인) ⑤ 회귀: 티켓 있는 CONFIRMED 주문의 재량 면제 행은 남은 환급액을 깎지 않음 | ①~④ 실패, ⑤ 통과 |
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
- **통합 실패 확인 대기**(FX-02 세부 4, FX-04, FX-05 세부 1, FX-06 세부 1, FX-10 Drizzle 짝, FX-12 세부 1~8, FX-13 세부 1~3, FX-14 세부 5·6): 단위 시험 커밋(bf4e2dac1) 뒤 10:04에 Docker 잠금(`bash D:/ticketpass-locks/lock.sh take docker wave-cs-prf175fix-test`)을 한 번 불렀으나 줄 5번째(자리 주인 `wave-cs-kindcheck`)라 바로 `drop`으로 줄에서 빠졌다. 감독이 부르면 돌릴 명령은 `pnpm exec turbo run build --filter=@peaket/purchase-svc^... --filter=@peaket/ops-svc^...` 뒤 `pnpm --filter @peaket/purchase-svc test:integration test-int/prf175fix-approval-refund.int.test.ts test-int/charged-closed-case.int.test.ts`, `pnpm --filter @peaket/ops-svc test:integration test-int/case-system-refund.int.test.ts`다(FX-12·13도 첫 purchase 파일에 있어 명령은 같다). 세 파일의 타입 검사 오류는 0이다. 보상 실행기 시험(FX-12 세부 4)은 실제 `CompensationRunner`·`FenceCompensation`·`CancelCompensation`을 돌리므로 BAT-011 보상 시험(`test-int/compensation.int.test.ts`)과 같은 DB 표를 쓴다(각 파일이 자기 컨테이너라 겹치지 않음).

## 시험 결과

구현 담당이 채운다.

## 리뷰

### 시험 리뷰

시험 리뷰 담당이 채운다.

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

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-wave-cs-plan-prf175fix | claude-opus-5-5 | 2026-12-04T09:09+09:00 | 2026-12-04T09:30+09:00 |
| test | claude-wave-cs-test-prf175fix | claude-opus-5-5 | 2026-12-04T09:33+09:00 | 2026-12-04T10:05+09:00 |
| plan | claude-wave-cs-plan-prf175fix | claude-opus-5-5 | 2026-12-04T10:06+09:00 | 2026-12-04T10:14+09:00 |
| plan | claude-wave-cs-plan-prf175fix | claude-opus-5-5 | 2026-12-04T10:16+09:00 | 2026-12-04T10:21+09:00 |
| test | claude-wave-cs-test-prf175fix | claude-opus-5-5 | 2026-12-04T10:16+09:00 | 2026-12-04T10:23+09:00 |
| test | claude-wave-cs-test-prf175fix | claude-opus-5-5 | 2026-12-04T10:25+09:00 | 2026-12-04T10:33+09:00 |

# 작업 계획: FIX-ticket-cancel-refund-2026-12-17 — 회차 취소 항목의 계좌 다시 받기 뒤 결과 모름·항목 상태가 멈추는 결함

- **묶음**: `FIX-ticket-cancel-refund-2026-12-17`(FR-047, FR-055, POL-014, POL-032, P-T79, R-T40, R-T42). **A등급**(돈). 계획 → 시험 → 시험 리뷰 → 구현 → 구현 리뷰(ADR-0381). 소유자 승인 "이어서 고치기"(2026-12-17, `docs/lanes/lane2-cleanup.md` `FIX-va-refund-settle-2026-12-17` 뒤 남은 작업 2번).
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/ticket-cancel-refund-1217`, 가지 `fix/ticket-cancel-refund-2026-12-17`, 기준 `7011c0c08`.
- **출처**: [FIX-va-refund-settle-2026-12-17](FIX-va-refund-settle-2026-12-17.md) §9 가, `docs/lanes/lane2-cleanup.md` 'FIX-va-refund-settle-2026-12-17 뒤에 남은 환불 작업' 2번, `services/purchase-svc/test-int/va-refund-settle.int.test.ts` `P-T79 ① 세부 5` 주석.
- **정본**: docs/features/transfer-refund.md §3.1 '입장 기록 대조와 환급 집기'·'지연 환급 계좌를 다시 받는 두 작업', §5 '계좌 대기 항목의 계좌 다시 받기'·'일괄 환불 항목의 주인과 겹침 막기', §11 R-T40·R-T42·P-T79; docs/features/payment.md §6 '계좌 대기', §11 P-T76·P-T79; ADR-0316, ADR-0474.
- **말 풀이**: '회차 취소 행'은 purchase-svc `order_cancellation` 한 줄, '일괄 환불 항목'은 `event_refund_item` 한 줄이다. '계좌 대기'는 `refund_account_required_at`이 있는 `REFUND_PENDING` 상태이고, '계좌 다시 받기'는 `POST /v1/cancellations/{cancellationId}/account`(`RequestRefundAccount`)다. '환급 실행기'는 마감 뒤·재시도 환급을 집는 `RefundAfterEntry`(`cancellation-refund-retry`), '일괄 환불 실행기'는 회차 취소 항목을 처리하는 `EventRefundService`(`event-refund-runner`)다. '결과 모름'은 `PENDING`·`UNKNOWN`, '계좌 거절'은 `REFUND_ACCOUNT_REQUIRED`, '업무 거절'은 `REJECTED`다.

## 계획

### 1. 목표와 비목표

- **목표**: 회차 취소 일괄 환불 항목이 `ACCOUNT_PENDING`이 된 뒤 팬이 계좌를 다시 넣었을 때, 정본대로 결론이 나고 조용히 멈추지 않는다.
  - 계좌 다시 받기가 바로 `CANCELLED`면 그 취소 행과 항목이 같은 트랜잭션에서 `REFUNDED`가 된다.
  - 결과 모름(`PENDING`·`UNKNOWN`)이면 계좌 대기 표시가 지워지고 `next_refund_at`이 된 뒤 환급 실행기가 그 회차 취소 행을 집어, 계좌는 저장하지 않으므로 같은 시도 번호의 멱등키로 결제사를 조회·재시도하고 반영되면 취소 행·항목을 `REFUNDED`로 끝낸다.
  - 계좌 거절이면 항목이 `ACCOUNT_PENDING`, 행이 계좌 대기로 남아 팬이 다른 계좌로 다시 넣을 수 있다.
  - 업무 거절이나 재시도 5회 소진이면 항목을 `FAILED`·`failure_case_at`으로, 행을 `refund_failed_at`으로 남겨 CS '일괄 환불 실패' 한 건이 열리게 한다(조용히 멈추지 않는다).
- **비목표**
  - payment-svc의 가상계좌 취소·조회 규칙과 계약(`CancelPayment`), DB 스키마·마이그레이션·화면·OpenAPI는 바꾸지 않는다.
  - 일괄 환불 실행기의 `PENDING`·`UNKNOWN` 항목 소유·재시도·잡기 규칙, `ACCOUNT_PENDING`을 끝난 항목으로 세는 규칙은 바꾸지 않는다.
  - 계좌 다시 받기가 아닌 일반 예매 취소·승인 환불의 환급 재시도 규칙과 계좌 대기 표시 기준은 바꾸지 않는다.
  - `docs/review/plans/FIX-va-refund-settle-2026-12-17.md` §9의 다른 위험(나·다·라 등)은 고치지 않는다.
  - ADR은 만들지 않는다. 정본 line 285의 `CANCELLED`→항목 `REFUNDED` 요구를 코드가 따르게 하고, 소유 규칙 예외만 정본에 맞춰 적는다.

### 2. 재현

- `docs/review/plans/FIX-va-refund-settle-2026-12-17.md` §9 가: "회차 취소 행은 계좌를 다시 받은 뒤 결과를 모르면 아무도 다시 부르지 않는다(높음, 재현함 + 코드). 환급 실행기는 회차 취소 요청 ID가 달린 행을 집지 않고(재현: 여섯 틱 뒤에도 `REFUND_PENDING`), 일괄 작업은 그 항목을 `ACCOUNT_PENDING`으로 이미 끝냈다. 계좌 대기 표시도 지워져 팬이 다시 넣을 수 없고 CS 건도 새로 열리지 않는다."
- 기존 시험 `services/purchase-svc/test-int/va-refund-settle.int.test.ts` `P-T79 ① 세부 5`(589~626행): 실제 PostgreSQL·실제 `EventTicketCanceller`·`RequestRefundAccount`·`RefundAfterEntry`·payment-svc gRPC·시뮬레이터로 회차 취소 행 둘을 만든다. 첫째 `refill`은 답과 조회를 모두 잃어 `REFUND_PENDING`(`refund_attempt=1`, 계좌 대기 표시 지워짐, `next_refund_at` 1분 뒤)이 되고, 둘째 `refill`은 바로 `REFUNDED`가 된다. 시험은 첫째 행이 "다시 부르는 주인이 없어 멈춘다(계획 §9 가, 이 묶음 밖)"는 주석과 함께 돈·원장(200,000원)만 보고, `RefundAfterEntry` 틱을 돌리지 않는다.
- 같은 시험의 둘째처럼 계좌 다시 받기가 바로 `CANCELLED`여도 취소 행만 `REFUNDED`가 되고, 원시 `event_refund_item.status`는 `ACCOUNT_PENDING`에 남는다(코드로 확인, 아래 §3).
- 실제 PostgreSQL 시험에서 원시 `event_refund_item` 행을 직접 조회하기 전까지는 `toItem`이 취소 행 상태로 읽는 값을 `REFUNDED`로 덮어 이 불일치를 가린다(아래 §3).
- 업무 거절·재시도 소진도 취소 행에 `refund_failed_at`만 생기고 항목은 `ACCOUNT_PENDING`에 남아 CS 건이 열리지 않는다(코드로 확인).

### 3. 원인

1. **환급 실행기의 집기 조건이 회차 취소 행을 모두 뺀다.** `services/purchase-svc/src/modules/refund/adapters/db/drizzle-cancellation.ts` `dueRefunds`(747~751행)의 `REFUND_PENDING` 갈래는 `isNull(orderCancellation.eventCancellationRequestId)`를 요구한다. `RequestRefundAccount`가 `PENDING`·`UNKNOWN` 결과에 `clearWaiting`(668~698행)으로 `refund_account_required_at`을 지우고 `next_refund_at = 지금 + 1분`을 쓰면 행은 `REFUND_PENDING`·계좌 대기 아님·재시도 시각 됨이 되지만 `RefundAfterEntry`가 집지 않는다. 한편 일괄 환불 실행기의 `dueItems`(`drizzle-event-refund-store.ts` 353~365행)와 처리 큐(`event-refund-service.ts` 719~727행)는 `PENDING`·`UNKNOWN` 항목만 처리하고 `ACCOUNT_PENDING`은 끝난 항목으로 보므로 그 항목도 다시 보내지 않는다. 그 사이 `RequestRefundAccount.#assertPending`은 계좌 대기 표시가 없어 409를 주고, `pendingRefundAccounts`도 `refund_account_required_at`이 있어야 열므로 CS '환불 대기' 건도 없다.
2. **계좌 다시 받기가 `CANCELLED`여도 항목 상태를 쓰지 않는다.** `DrizzleCancellationWrites.updateStatus`(449~497행)는 `order_cancellation`과 주문 전이만 쓰고 `event_refund_item`을 바꾸지 않는다. `RequestRefundAccount`(136~141행)와 `RefundAfterEntry`(135~143행) 모두 이 메서드로 취소 행만 `REFUNDED`로 만든다. 정본 line 285는 "`CANCELLED`면 그 항목을 `REFUNDED`로"라고 요구한다. `toItem`(`drizzle-event-refund-store.ts` 83~99행)이 `cancellation_status = 'REFUNDED'`일 때 읽기 상태를 `REFUNDED`로 덮으므로 API·진행률 읽기는 맞아 보이지만, 저장된 `event_refund_item.status`는 `ACCOUNT_PENDING`에 남고 `event_cancellation_request.progress` JSONB도 갱신되지 않는다.
3. **실패 경로가 항목을 끝내지 않는다.** `markRefundFailed`(516~533행)는 계좌 대기 표시를 지우고 `refund_failed_at`을 쓰지만 항목을 바꾸지 않는다. `pendingRefundFailures`(`drizzle-cs-case-outbox.ts` 97~111행)는 `event_cancellation_request_id is null`인 행만 주므로 회차 취소 행의 실패는 '환급 실패' 건이 열리지 않고, `pendingItemFailures`는 `failure_case_at`이 있어야 하므로 '일괄 환불 실패' 건도 열리지 않는다. `RequestRefundAccount`의 `REJECTED`(`markFailed`)와 `RefundAfterEntry`의 `REJECTED`·5회 소진이 같은 구멍에 든다. 또한 `RefundAfterEntry.#openRefundFailureNow`는 `event_cancellation_request_id` 유무를 모른 채 일반 실패 알림을 부를 수 있어, `csOutbox`가 없는 옛 조립에서 회차 취소 행에 일반 '환급 실패' 건을 여는 것도 주인 규칙('일괄 환불 실패' 하나만)과 어긋난다.

### 4. 판정

- **집기(`dueRefunds`)**: 실제 PostgreSQL에서 회차 취소 행(`event_cancellation_request_id` 있음)은 그 `cancellation_id`의 `event_refund_item.status = 'ACCOUNT_PENDING'`이고 `refund_account_required_at`·`refund_failed_at`이 비었으며 `next_refund_at`이 지났을 때만 `REFUND_PENDING` 후보로 나온다. 같은 행이라도 항목이 `PENDING`·`UNKNOWN`·`REFUNDED`·`FAILED`·`NOT_APPLIED`이거나 없으면 나오지 않는다. 계좌 대기 표시가 있거나 `refund_failed_at`이 있거나 `next_refund_at`이 아직이면 나오지 않는다. 비회차 행(`event_cancellation_request_id` 없음)과 `REQUESTED` 갈래는 지금과 같다.
- **계좌 다시 받기 결과 모름 → 재시도**: `RequestRefundAccount`가 `PENDING`·`UNKNOWN`을 받아 계좌 대기 표시를 지우고 `next_refund_at`을 쓰면, 1분 뒤 `RefundAfterEntry` 틱이 회차 취소 행을 집어 같은 `refundAttempt`의 멱등키(`cancel-{id}-a{n}`)로 계좌 없이 payment-svc를 부른다. payment-svc는 새 취소를 보내지 않고 같은 시도 행을 조회·정산한다. 아직 반영이 아니면 `PENDING`·`UNKNOWN`으로 답해 다음 재시도를 15분 [가정] 뒤로 잡고(기존 `refundAttempt > 0` 지연), 결제사가 반영했으면 `CANCELLED`로 답해 취소 행과 항목이 함께 `REFUNDED`가 된다. 결제사 취소 목록에는 시도마다 한 번만 있고 늘지 않으며, 끝에서 결제사 취소 합 = 결제 원장 누적 취소액 = `REFUNDED` 취소 행 합이다.
- **계좌 다시 받기 바로 `CANCELLED`**: `RequestRefundAccount`의 호출 한 번으로 취소 행과 그 항목이 같은 트랜잭션에서 `REFUNDED`이고 원시 `event_refund_item.status`도 `REFUNDED`다. 결제사 취소는 한 번뿐이다.
- **계좌 거절**: `RequestRefundAccount`가 `REFUND_ACCOUNT_REQUIRED`를 받으면 행은 `REFUND_PENDING`·계좌 대기 표시 있음·`next_refund_at` 빔·`refund_failed_at` 빔을 유지하고 항목은 `ACCOUNT_PENDING` 그대로다. `dueRefunds`는 그 행을 집지 않는다. 팬이 좋은 계좌로 새 키(다음 시도 번호)를 넣으면 끝나고 항목도 `REFUNDED`가 된다. `RefundAfterEntry` 재시도가 `REFUND_ACCOUNT_REQUIRED`를 받아도 `markRefundAccountRequired`로 계좌 대기를 되살리고 항목은 `ACCOUNT_PENDING`을 유지한다.
- **업무 거절·5회 소진**: 취소 행은 `REFUND_PENDING`·`refund_failed_at` 있음·계좌 대기 표시 빔·`next_refund_at` 빔이고, 같은 트랜잭션에서 항목이 `FAILED`·`attempts = 시도 횟수`·`last_error`·`next_attempt_at` 빔·`failure_case_at` 있음이 된다. 회차 취소 행에는 일반 '환급 실패'(`pendingRefundFailures`)가 열리지 않고, 일괄 환불 실행기의 틱 끝 다시 열기(`EventRefundService.runDue()` → `pendingItemFailures` → `notice.open`)가 '일괄 환불 실패' 건 하나만 열고 2xx 뒤 `failure_case_opened_at`을 쓴다. `RefundAfterEntry`는 회차 취소 행에 일반 `failureNotice`를 부르지 않는다.
- **회귀·범위**: 기존 `R-T40 ①~⑤`(`event-cancel-r-t24.int.test.ts`), `R-T42 ④·⑤`(`cancel-refund-account-http.test.ts`, `refund-account-reentry.int.test.ts`), `cancellation.int.test.ts`의 `P-T76 ②`(비회차 계좌 대기 행 재시도), `refund-after-entry.test.ts`가 그대로 통과한다. 제품 코드 변경은 purchase-svc의 환급 DB 어댑터·환급 실행기·도메인 타입·주석과 정본 문장뿐이다.
- **틀린 구현이 걸리는 곳**: ① 회차 취소 행을 항목 상태와 상관없이 모두 집거나 `PENDING`·`UNKNOWN` 항목 행까지 집으면 `dueRefunds` 선택 시험과 기존 일괄 환불 시험이 깨진다. ② 항목을 읽을 때 `toItem`이 덮어 주는 것에 기대어 원시 쓰기를 빠뜨리면 원시 `event_refund_item` 조회 단언이 실패한다. ③ `updateStatus`·`markRefundFailed`가 조건(`status = 'ACCOUNT_PENDING'`) 없이 항목을 덮으면 일괄 환불 실행기가 맡은 `PENDING`·`UNKNOWN` 항목이나 이미 끝난 항목을 망가뜨린다. ④ 실패 시 `failure_case_at`을 쓰지 않거나 `RefundAfterEntry`가 회차 취소 행에 일반 실패 알림을 부르면 CS 건 시험이 실패한다. ⑤ 재시도 때 계좌를 새로 요구하거나 새 시도 번호를 올리면 결제사 호출 수·`cancel-...-a{n}` 멱등키·시도 번호 단언이 실패한다.

### 5. 설계

#### 5.1 `dueRefunds` 예외 — 항목이 `ACCOUNT_PENDING`인 회차 취소 행만

`services/purchase-svc/src/modules/refund/adapters/db/drizzle-cancellation.ts`의 `dueRefunds`에서 기존 `REFUND_PENDING` 갈래의 `isNull(orderCancellation.eventCancellationRequestId)`를 다음 모양으로 바꾼다(바깥의 `isNull(refundFailedAt)`·`isNull(refundAccountRequiredAt)`·`nextRefundAt` 기한 조건은 그대로 둔다).

```sql
and(
  status = 'REFUND_PENDING',
  or(
    event_cancellation_request_id is null,
    and(
      event_cancellation_request_id is not null,
      exists (
        select 1 from event_refund_item i
        where i.cancellation_id = order_cancellation.id
          and i.status = 'ACCOUNT_PENDING'
      )
    )
  ),
  (next_refund_at is null or next_refund_at <= now)
)
```

- `event_refund_item_cancellation_key`(cancellation_id 유일)로 최대 한 행만 본다. drizzle에서는 `eventRefundItem` 표를 `./schema.js`에서 가져와 `exists(...)` 또는 같은 뜻의 `sql`을 쓴다.
- 바깥 조건 때문에 계좌 대기 표시가 있는 행(계좌 다시 받기 전·계좌 거절 뒤)은 집히지 않는다. 계좌 다시 받기가 `clearWaiting`으로 표시를 지우고 `next_refund_at`을 쓴 뒤에만 집힌다. `CANCELLED`면 행이 `REFUNDED`라 빠지고, 실패면 `refund_failed_at`이 생겨 빠진다.
- 항목이 `PENDING`·`UNKNOWN`인 행은 일괄 환불 실행기 소유이므로 제외한다. `REFUNDED`·`FAILED`·`NOT_APPLIED`·항목 없음도 제외한다.
- `DueRefund`(`domain/cancellation.ts`)에 선택 칸 `eventOwned?: true`를 더하고, 회차 취소 행이면 `dueRefunds`가 그 값을 싣는다. 비회차 행·메모리 테스트 대역은 그대로 둔다(선택 칸이라 기존 호출과 타입이 깨지지 않는다).
- `RefundAfterEntry`는 이 행을 `REFUND_PENDING`으로 보고 지금처럼 `payments.cancel({ refundAttempt: c.refundAttempt ?? 0, ... })`를 계좌 없이 부른다. payment-svc의 `CancelConfirmedPayment`는 가상계좌 결제에서 계좌가 없으면 결제사 취소를 새로 보내지 않고 같은 시도 멱등키의 행을 조회·정산한다(이미 구현됨). 결과 `PENDING`·`UNKNOWN`이면 기존 `scheduleRefundRetry`가 `refundAttempt > 0`일 때 15분 [가정] 뒤로 잡는다. `CANCELLED`면 `updateStatus`가 행과 항목을 함께 끝낸다(§5.2). `REFUND_ACCOUNT_REQUIRED`면 기존 `markRefundAccountRequired`가 계좌 대기 표시를 되살리고 항목은 `ACCOUNT_PENDING`으로 둔다.
- `RefundAfterEntry`의 실패 갈래에서 `c.eventOwned === true`이면 `#openRefundFailureNow`(일반 `failureNotice`)를 부르지 않는다. 회차 취소 항목의 CS 건은 일괄 환불 실행기 틱 끝 다시 열기 하나만 맡는다(§5.3).

#### 5.2 같은 트랜잭션의 항목 끝내기 — `updateStatus`와 `markRefundFailed`

`DrizzleCancellationWrites` 한 클래스가 `CancellationWrites`와 `RefundAccountWrites`를 모두 구현하므로(`drizzle-cancellation.ts` 247행) 유스케이스마다 따로 쓰지 않고 두 메서드 안에서 같은 트랜잭션에 `event_refund_item`을 갱신한다. 포트 인터페이스에 새 메서드는 만들지 않고 주석 계약만 맞춘다.

- `updateStatus`: 기존처럼 `purchase_order` 행 잠금 → `order_cancellation` 조건부 갱신(`status = 'REFUNDED'`는 `REFUND_PENDING`일 때만) → `syncApprovalStatus` 순서다. `order_cancellation` 갱신이 1행이고 `q.status === 'REFUNDED'`이면, 주문 전이·조기 반환 전에 같은 트랜잭션에서 다음을 실행한다.

```sql
update event_refund_item
   set status = 'REFUNDED', next_attempt_at = null, updated_at = now()
 where cancellation_id = $cancellationId::uuid
   and status = 'ACCOUNT_PENDING'
```

  - `CANCELLED`를 받은 `RequestRefundAccount`와 `RefundAfterEntry` 둘 다 이 메서드를 지나므로 바로 성공·재시도 성공 모두 항목이 `REFUNDED`가 된다. `event_refund_item_cancellation_key`로 1행 이하다.
  - `status = 'ACCOUNT_PENDING'` 조건이라 일괄 환불 실행기가 처리 중인 `PENDING`·`UNKNOWN` 항목이나 이미 끝난 항목은 건드리지 않는다. 승인 환불·팬 취소 행에는 항목이 없어 0행이다. `applied_at`은 `ACCOUNT_PENDING`이 되려면 이미 채워져 있고, `failure_case_at`은 null 그대로이므로 `last_error`·`attempts`·`applied_at`은 바꾸지 않는다.
  - 잠금 차례: `purchase_order` → `order_cancellation` → `event_refund_item`(마지막). 일괄 환불 쪽 항목 쓰기(`updateItem`·`claims.finish`)는 `status in ('PENDING','UNKNOWN')`인 항목만 잠그므로 같은 `ACCOUNT_PENDING` 항목과 겹칠 수 없고, `markRefundFailed`도 같은 차례로 쓴다. `updateStatus`가 0행이면 항목도 쓰지 않는다(트랜잭션 안에서 갱신 성공 뒤에만 실행).
  - `toItem`의 취소 행 상태 파생 읽기는 지우지 않는다(옛 행·읽기 호환). 원시 항목 상태를 시험은 SQL로 직접 단언한다.
- `markRefundFailed`: 현재 자동커밋 한 문장인 `order_cancellation` 갱신을 `this.database.transaction`으로 감싸고, 갱신이 1행이면 같은 트랜잭션에서 다음을 실행한 뒤 `true`를 돌려준다(0행이면 `false`).

```sql
update event_refund_item
   set status = 'FAILED',
       attempts = $attempts,
       last_error = $lastError,
       next_attempt_at = null,
       failure_case_at = coalesce(failure_case_at, $nowMs::timestamptz),
       updated_at = now()
 where cancellation_id = $cancellationId::uuid
   and status = 'ACCOUNT_PENDING'
```

  - `RequestRefundAccount.markFailed`(계좌 다시 받기 `REJECTED`)와 `RefundAfterEntry.markRefundFailed`(재시도 `REJECTED`·5회 소진)가 모두 이 메서드를 지난다. `answer`(저장 답)도 지금처럼 같은 `order_cancellation` 갱신 문장에 쓴다.
  - `status = 'ACCOUNT_PENDING'` 조건이라 일괄 환불 실행기 소유 항목은 건드리지 않는다. 비회차 행(팬·부정 예매 취소)은 일치하는 항목이 없어 0행이고 기존과 같다.
  - `failure_case_at`만 표시하고 `failure_case_opened_at`은 비워 둔다. `EventRefundService.runDue()` 틱 끝의 `#reopenCases()`가 `pendingItemFailures`로 읽어 `notice.open`(일괄 환불 실패, ops-svc 내부 HTTP)을 부르고 2xx 뒤에만 `markItemFailureOpened`를 쓴다. `pendingRefundFailures`는 회차 취소 행을 빼므로 일반 '환급 실패' 건은 열리지 않는다. 실패 표시·항목 상태를 바꾸지 않고, 건 열기 실패는 다음 틱이 다시 한다.
  - `RefundAfterEntry`의 `#openRefundFailureNow`는 `c.eventOwned`이면 부르지 않는다(§5.1). `csOutbox`가 꽂힌 운영·릴레이 조립은 `failureNotice` 호출 자체를 하지 않는다.

#### 5.3 정본 문장

- `docs/features/transfer-refund.md` 137행(§3.1): 회차 취소 행을 집지 않는다는 문장 뒤에, 항목이 `ACCOUNT_PENDING`이고 계좌 다시 받기로 계좌 대기 표시가 지워져 `next_refund_at`이 된 행은 환급 실행기가 계좌 없이 같은 시도 번호로 조회·재시도한다는 예외를 적는다.
- 285행(§5 '계좌 대기 항목의 계좌 다시 받기'): `CANCELLED`면 같은 트랜잭션에서 취소 행과 항목을 `REFUNDED`로, 결과 모름이면 1분 뒤 재시도(환급 실행기가 같은 시도 번호로 계좌 없이 조회·재시도), 계좌 거절이면 `ACCOUNT_PENDING` 유지, 재시도 업무 거절·5회 소진이면 항목 `FAILED`·`failure_case_at`·행 `refund_failed_at`·'일괄 환불 실패' 건 하나로 맞춘다.
- 311행(§5 '주인'): `REFUND_PENDING` 갈래가 `event_cancellation_request_id IS NULL`만 집는다는 문장에 `ACCOUNT_PENDING` 항목의 계좌 다시 받기 뒤 예외와, 실패 끝내기·CS 건 하나 규칙을 적는다.
- 144~145행의 기존 '회차 취소 요청 ID가 달린 행의 실패는 일괄 환불 실패 건 하나만', '계좌 대기 건은 환급 실행기가 연다'는 문장은 그대로 둔다. `docs/features/payment.md`·§11 시험 줄은 바꾸지 않는다.

#### 5.4 손대지 않는 것

- payment-svc·core-svc·ops-svc 제품 코드, 계약·proto·openapi·마이그레이션·`docs/data.md`, `docs/lanes`(기록 단계 몫), `FIX-va-refund-settle-2026-12-17.md`는 건드리지 않는다.
- `EventRefundService`의 `dueItems`·`ACCOUNT_PENDING` 완료 셈·진행률 계산은 그대로 둔다. 계좌 다시 받기 재시도는 `RefundAfterEntry`만 집는다.

### 6. 손댈 파일

| 파일 | 고침 | 역할 |
| --- | --- | --- |
| `services/purchase-svc/src/modules/refund/adapters/db/drizzle-cancellation.ts` | `dueRefunds`: 회차 취소 행도 항목 `ACCOUNT_PENDING`·계좌 대기 빔·`next_refund_at` 기한이면 집고 `DueRefund.eventOwned`를 싣는다. `updateStatus`: `REFUNDED` 성공 시 같은 트랜잭션에 항목 `ACCOUNT_PENDING`→`REFUNDED`. `markRefundFailed`: 트랜잭션으로 바꿔 같은 트랜잭션에 항목 `ACCOUNT_PENDING`→`FAILED`·`failure_case_at` | impl |
| `services/purchase-svc/src/modules/refund/domain/cancellation.ts` | `DueRefund`에 선택 칸 `eventOwned?: true`(회차 취소 요청 ID가 달린 행) | impl |
| `services/purchase-svc/src/modules/refund/application/refund-after-entry.ts` | 머리 주석의 '회차 취소 행은 집지 않는다'를 예외와 함께 고친다. 실패 갈래에서 `c.eventOwned === true`면 `#openRefundFailureNow`를 부르지 않는다. 재시도 간격·`refundAttempt` 전달은 그대로 | impl |
| `services/purchase-svc/src/modules/refund/domain/ports.ts` | `dueRefunds`·`updateStatus`·`markRefundFailed`·`markFailed` 주석 계약에 `ACCOUNT_PENDING` 항목 같은 트랜잭션 갱신과 집기 예외를 적는다(새 메서드 없음) | impl |
| `docs/features/transfer-refund.md` | 137·285·311행만 §5.3대로 맞춘다 | plan |
| `services/purchase-svc/test-int/va-refund-settle.int.test.ts` | 기존 `P-T79 ① 세부 5`를 회차 취소 항목을 심어 끝까지 끝나는 시나리오로 고치고, `P-T79 ① 세부 8`~`12`를 더한다(§7). 시뮬레이터·payment-svc·purchase-svc 실제 코드, 원시 `event_refund_item` SQL 단언 | test |

스키마·마이그레이션·계약 생성물·화면·ADR 변경은 없다.

### 7. 시험 목록

시험 담당이 기준 트리에서 먼저 돌려 실패를 확인한다. 통합 시험은 실제 PostgreSQL 18, 실제 purchase-svc 환급 코드, 실제 payment-svc gRPC·저장소, 실제 `pg-simulator`(토스 모양·포트원 모양)로 돈다. 성공·완료 경로와 결제사 반영 전 실패 경로는 끝에서 결제사에 새 취소가 더 나가지 않는지(호출 목록·`payment_cancel` 행)와 결제사 취소 합 = 결제 원장 = `REFUNDED` 취소 행 합(`agree`)을 본다. 세부 12처럼 조회 실패 소진으로 항목이 `FAILED`가 되는 경로는 결제사 취소 [100,000]·원장 0·`REFUNDED` 행 합 0(결제사 취소 합과는 다름)을 단언하며 `agree`를 부르지 않는다.

| 이름 | 파일 | 단언 | 정본 | 기준 트리(구현 전) |
| --- | --- | --- | --- | --- |
| `P-T79 ① 세부 5`(기존 고침, 두 모양) | `services/purchase-svc/test-int/va-refund-settle.int.test.ts` | 회차 취소 행 둘 + `event_cancellation_request`·`event_refund_item` 둘을 `ACCOUNT_PENDING`으로 심는다. `loseAnswer`·`failQuery` 뒤 첫째 `refill`은 `REFUND_PENDING`(`refund_attempt=1`, `refund_attempts=0`, 계좌 대기 표시 빔, `next_refund_at` 1분 뒤, 원시 항목 `ACCOUNT_PENDING`); 둘째 `refill`은 `REFUNDED`이고 **둘째 원시 항목이 바로 `REFUNDED`**다. 둘째의 앞 시도 정산 조회가 첫째 `cancel-{id}-a1`을 `CANCELED`로 닫고 원장 200,000원을 적어 두 `payment_cancel` 모두 `CANCELED`다. 1분 뒤 `tick()`은 첫째를 집어 `refunded=1`·`pending=0`·`failed=0`으로 끝내고 첫째 행·**첫째 원시 항목 `REFUNDED`**, 결제사 취소 [100,000, 100,000], 원장 200,000원, 새 결제사 취소 0·새 조회 0(`pgPosts`·`pgGets` 그대로), `payment_cancel` 두 `a1` 그대로 `CANCELED`, `agree`. 두 행·두 항목 `REFUNDED`. `15분 뒤 tick()`과 '조회 실패로 `PENDING`·`UNKNOWN` 예약' 문장은 지운다. 그 재시도 사다리는 `P-T79 ① 세부 12`가 맡는다 | transfer-refund §3.1·§5 '계좌 대기 항목의 계좌 다시 받기'·'주인', §11 P-T79 ① | 실패(둘째 원시 항목이 `ACCOUNT_PENDING`; 고친 구현은 1분 `tick()`이 첫째 행·원시 항목을 `REFUNDED`로 끝낸다) |
| `P-T79 ① 세부 8`(두 모양) | 같음 | 회차 취소 행 하나를 `ACCOUNT_PENDING` 항목과 심고 `refill`이 바로 `CANCELLED`: 응답 `REFUNDED`, 취소 행 `REFUNDED`, **원시 `event_refund_item.status = 'REFUNDED'`**, 결제사 취소 1회·취소 합 = 원장 = `REFUNDED` 행 합, 추가 취소 0 | transfer-refund 285행 | 실패(원시 항목이 `ACCOUNT_PENDING`) |
| `P-T79 ① 세부 9`(토스 모양) | 같음 | 회차 취소 행 항목 `ACCOUNT_PENDING`에 `BAD_ACCOUNT`로 `refill`: `RefundAccountRequiredAgain`, 행은 `REFUND_PENDING`·계좌 대기 표시 있음·`next_refund_at` 빔·`refund_failed_at` 빔·`refund_attempt=1`, 원시 항목 `ACCOUNT_PENDING`. 시계를 15분 넘겨 `tick()`해도 결제사 취소 0·조회 0으로 집지 않는다. 이어 좋은 계좌·새 키로 `refill`하면 `REFUNDED`이고 원시 항목 `REFUNDED`, 결제사 취소 [100,000] 한 번, `agree` | transfer-refund 285행, payment §6 '계좌 대기' | 실패(마지막 원시 항목이 `ACCOUNT_PENDING`) |
| `P-T79 ① 세부 10` | `va-refund-settle.int.test.ts`(실제 PostgreSQL) | `dueRefunds` 선택 표: ⑴ 회차 행+항목 `ACCOUNT_PENDING`+계좌 대기 빔+`next_refund_at` 지남 → 포함 ⑵ 계좌 대기 표시 있음 → 제외 ⑶ `next_refund_at` 미래 → 제외 ⑷ `refund_failed_at` 있음 → 제외 ⑸ 항목 `PENDING`·`UNKNOWN`·`REFUNDED`·`FAILED`·`NOT_APPLIED`·없음 → 각각 제외 ⑹ 비회차 `REFUND_PENDING`·기한 지난 `REQUESTED`·`next_refund_at` 빈 비회차 행은 지금처럼 포함 ⑺ `held` 행은 지금처럼 `held`로 따로 실림 | transfer-refund §3.1 137행·§5 '주인', P-T79 | 실패(⑴이 빠짐) |
| `P-T79 ① 세부 11` | `va-refund-settle.int.test.ts`(실제 PostgreSQL·purchase-svc; payment 답만 `REJECTED`로 고정하거나 같은 이름의 payment_cancel `REJECTED` 행을 심는다) | 회차 취소 행 항목 `ACCOUNT_PENDING`에서 `refill`이 `REJECTED`를 받으면 422 `RefundAccountRejected`: 행 `REFUND_PENDING`·`refund_failed_at` 있음·`refund_last_error='REJECTED'`·계좌 대기 빔·`next_refund_at` 빔·`refund_attempts` 상승, 원시 항목 `FAILED`·`attempts`·`last_error='REJECTED'`·`next_attempt_at` 빔·`failure_case_at` 있음·`failure_case_opened_at` 빔. 실제 `DrizzleCsCaseOutbox`와 `EventRefundService.runDue()`의 notice 대역으로 틱을 돌리면 '일괄 환불 실패' 안내가 정확히 한 번(요청·표·취소 ID·`lastError`) 오고 `failure_case_opened_at`이 쓰이며, `pendingRefundFailures`(일반 '환급 실패')에는 0건이고 다시 돌려도 두 번 열지 않는다. `RefundAfterEntry` 틱은 이 행을 집지 않는다 | transfer-refund §5 '주인', §3.1 ⑥ | 실패(원시 항목 `ACCOUNT_PENDING`·`failure_case_at` null, 안내 0) |
| `P-T79 ① 세부 12` | 같음(시뮬레이터 조회 실패 반복 또는 `UNKNOWN` 응답 payment 포트 대역, 두 모양) | 회차 취소 행 항목 `ACCOUNT_PENDING`을 계좌 다시 받기 결과 모름으로 연 뒤 `RefundAfterEntry` 틱을 재시도 간격(1분, 그 뒤 15분씩)에 맞춰 5회 돌려 조회가 계속 실패하면, 5회째에 행 `refund_failed_at`·`refund_last_error`·계좌 대기 빔·`next_refund_at` 빔, 원시 항목 `FAILED`·`attempts=5`·`failure_case_at` 있음·`failure_case_opened_at` 빔이 된다. `RefundAfterEntry`에 일반 `failureNotice` 대역을 꽂아도 0회 호출이고, `EventRefundService.runDue()` 뒤 '일괄 환불 실패' 안내 한 번·`failure_case_opened_at` 있다. 결제사 취소는 최초 시도 한 번뿐이고 추가 취소 0, 원장 0·`REFUNDED` 행 합 0(결제사 취소 합과는 다름) | transfer-refund §5 '주인', §5 '계좌 대기 항목의 계좌 다시 받기' | 실패(행이 집히지 않아 항목 `ACCOUNT_PENDING`·`failure_case_at` null, 안내 0) |
| `P-T79 ① 세부 13` | `va-refund-settle.int.test.ts`(실제 PostgreSQL) | 실제 `DrizzleCancellationWrites`에 회차 취소 행(`REFUND_PENDING`)과 `event_refund_item`을 심어, 항목이 `PENDING`·`UNKNOWN`·`REFUNDED`·`FAILED`·`NOT_APPLIED`인 행에 `markRefundFailed`(시도 5·`lastError='should-not-write'`)와 `updateStatus('REFUNDED')`를 불러도 원시 항목의 `status`·`attempts`·`last_error`·`next_attempt_at`·`failure_case_at`이 그대로다. 항목이 `ACCOUNT_PENDING`인 행에서는 `markRefundFailed`가 같은 트랜잭션에서 `FAILED`·`attempts=5`·`last_error='REJECTED'`·`next_attempt_at` 빔·`failure_case_at` 있음으로, `updateStatus('REFUNDED')`가 `REFUNDED`·`next_attempt_at` 빔(시도 수·`last_error` 그대로)으로 원시 항목을 바꾼다 | transfer-refund §5 '주인', §3.1 ⑥, 계획 §5.2 | 실패(양성 `ACCOUNT_PENDING` 항목이 `FAILED`·`REFUNDED`로 바뀌지 않아 원시 항목이 `ACCOUNT_PENDING` 그대로; 비 `ACCOUNT_PENDING` 조건 단언은 기준 트리에서도 통과) |
| 회귀: `R-T40 ①~⑤`, `R-T42 ④·⑤`, `P-T76 ②`, `P-T79 ① 세부 1~4·6`·`⑤ 세부 1~3` | `test-int/event-cancel-r-t24.int.test.ts`, `test-int/va-refund-settle.int.test.ts`, `test-int/cancellation.int.test.ts`, `test-int/refund-account-reentry.int.test.ts`, `test/refund-account-not-sent.test.ts`, `test/refund-account-rv28.test.ts`, `test/cancel-refund-account-http.test.ts`, `test/refund-after-entry.test.ts` | 기존 단언 그대로. 계좌 대기 항목은 `ACCOUNT_PENDING`·계좌 대기 행 유지, 일괄 환불은 `ACCOUNT_PENDING`을 끝난 항목으로 세어 COMPLETED·`accountPending`, 비회차 계좌 대기 재시도·재인증·계좌 모양·결제사 답 다섯 그대로 | transfer-refund §11 R-T40·R-T42, payment §6·§11 P-T76·P-T79 | 통과(회귀) |

### 8. 명령

```bash
corepack pnpm exec turbo run build --filter=@peaket/purchase-svc^... --filter=@peaket/payment-svc^... --filter=@peaket/pg-simulator
corepack pnpm --filter @peaket/purchase-svc test test/refund-after-entry.test.ts test/cancel-refund-account-http.test.ts test/refund-account-not-sent.test.ts test/refund-account-rv28.test.ts
# Docker 잠금을 잡고(통합 시험은 Docker 엔진이 필요하다. 없으면 건너뛰지 않고 실패한다)
corepack pnpm --filter @peaket/purchase-svc test:integration test-int/va-refund-settle.int.test.ts test-int/event-cancel-r-t24.int.test.ts test-int/cancellation.int.test.ts test-int/refund-account-reentry.int.test.ts
corepack pnpm exec turbo run typecheck --filter=@peaket/purchase-svc --filter=@peaket/payment-svc
corepack pnpm lint
```

시험 담당은 기준 트리에서 새 시험·고친 `P-T79 ① 세부 5`를 먼저 돌려 §7의 '기준 트리'란대로 실패하는지 확인하고, 실패 출력(실패 시험 이름·기대값·실제값)을 `## 실패 확인`에 적는다. 구현 담당은 고친 뒤 위 통합 시험 전체와 타입 검사·린트를 돌리고, 합치기 전에는 purchase-svc 통합 시험 전체와 이 서비스 원본을 띄우는 ops-svc 통합 시험을 돌린다(CLAUDE.md). 문서만 고친 계획 단계에서는 `python tools/doc-check/check_all.py`를 돌려 본다.

## 실패 확인

기준 트리(`7011c0c08` + 계획 커밋 `a6d5193b2`, 제품 코드 고치기 전)에서 시험 담당이 실제 PostgreSQL 18·실제 payment-svc gRPC·`pg-simulator`로 돌렸다. Docker 잠금(`ticket-cancel-refund-1217-test`)을 잡고 돌린 뒤 놓았다.

- 먼저 의존 패키지를 빌드했다: `corepack pnpm exec turbo run build --filter=@peaket/purchase-svc^... --filter=@peaket/payment-svc^... --filter=@peaket/pg-simulator` → 8작업 성공.
- `corepack pnpm --filter @peaket/purchase-svc test:integration test-int/va-refund-settle.int.test.ts` → **89개 중 10개 실패·79개 통과**. 실패 10개는 모두 이 묶음이 더하거나 고친 시험이고 계획 §7 '기준 트리'대로 실패했다.
  - `P-T79 ① 세부 5`(토스 모양·포트원 모양): 둘째 원시 `event_refund_item.status`가 `ACCOUNT_PENDING`(기댓값 `REFUNDED`).
  - `P-T79 ① 세부 8`(토스 모양·포트원 모양): `refill` 뒤 원시 `event_refund_item.status`가 `ACCOUNT_PENDING`(기댓값 `REFUNDED`).
  - `P-T79 ① 세부 9`(토스 모양): 좋은 계좌·새 키로 끝난 뒤 원시 `event_refund_item.status`가 `ACCOUNT_PENDING`(기댓값 `REFUNDED`).
  - `P-T79 ① 세부 10`(실제 PostgreSQL): `dueRefunds`가 ⑴ 회차 행 + 항목 `ACCOUNT_PENDING`(재시도 시각 지남·계좌 대기 빔)을 집지 않았다(기댓값 4건 중 3건).
  - `P-T79 ① 세부 11`: 업무 거절(`REJECTED`) 뒤 원시 항목이 `ACCOUNT_PENDING`·`attempts=0`·`last_error=null`(기댓값 `FAILED`·`attempts=1`·`REJECTED`).
  - `P-T79 ① 세부 12`(토스 모양·포트원 모양): 첫 재시도 틱에서 실행기가 회차 취소 행을 집지 않아 `pending=0`(기댓값 `pending=1`).
  - `P-T79 ① 세부 13`(실제 PostgreSQL): 비 `ACCOUNT_PENDING` 항목(`PENDING`·`UNKNOWN`·`REFUNDED`·`FAILED`·`NOT_APPLIED`)의 조건 단언은 기준 트리에서도 통과하지만, 양성 `ACCOUNT_PENDING` 항목에 `markRefundFailed`를 부른 뒤 원시 항목이 `ACCOUNT_PENDING`·`attempts=1`·`last_error='refund-account-required'` 그대로다(기댓값 `FAILED`·`attempts=5`·`last_error='REJECTED'`).
- 회귀는 기준 트리에서 모두 통과했다.
  - 같은 파일의 나머지 79개(`P-T79 ① 세부 1~4·6`, `②`, `③`, `④`, `⑨`, `⑤`, `⑦`).
  - 단위: `test/refund-after-entry.test.ts`, `test/cancel-refund-account-http.test.ts`, `test/refund-account-not-sent.test.ts`, `test/refund-account-rv28.test.ts` → 4파일 46개 통과.
  - 통합: `test-int/event-cancel-r-t24.int.test.ts`, `test-int/cancellation.int.test.ts`, `test-int/refund-account-reentry.int.test.ts` → 3파일 88개 통과.
  - `corepack pnpm exec turbo run typecheck --filter=@peaket/purchase-svc --filter=@peaket/payment-svc` → 14작업 성공.
- 실제 payment-svc 동작을 확인해 `P-T79 ① 세부 5`의 발걸음을 맞췄다: 둘째 `refill`의 앞 시도 정산 조회가 첫째 `cancel-{id}-a1`을 이미 `CANCELED`로 만들므로, 1분 뒤 실행기 틱은 새 결제사 취소·조회 없이 같은 시도 행의 `CANCELLED` 답으로 첫째를 끝낸다. 조회 실패가 이어지는 1분 뒤 15분 간격 재시도 다섯 번은 `P-T79 ① 세부 12`가 실제 시뮬레이터 조회 실패로 확인한다.

## 시험 결과

구현 담당이 이 작업 폴더에서 고친 뒤 돌렸다(2026-12-17). Docker 잠금(`ticket-cancel-refund-1217-impl`)을 잡고 통합 시험을 돌린 뒤 놓았다.

- 먼저 의존 패키지를 빌드했다: `corepack pnpm exec turbo run build --filter=@peaket/purchase-svc^... --filter=@peaket/payment-svc^... --filter=@peaket/pg-simulator` → 8작업 성공.
- 단위: `corepack pnpm --filter @peaket/purchase-svc test test/refund-after-entry.test.ts test/cancel-refund-account-http.test.ts test/refund-account-not-sent.test.ts test/refund-account-rv28.test.ts` → 첫 실행에서 `test/cancel-refund-account-http.test.ts`의 `beforeAll` 훅이 10초를 넘겨(콜드 훅 시간 초과) 3파일 13개 통과·1파일 33개 건너뜀. 같은 파일을 단독으로 다시 돌려 `test/cancel-refund-account-http.test.ts` 33개 통과 → 네 파일 46개 모두 통과.
- 통합: `corepack pnpm --filter @peaket/purchase-svc test:integration test-int/va-refund-settle.int.test.ts test-int/event-cancel-r-t24.int.test.ts test-int/cancellation.int.test.ts test-int/refund-account-reentry.int.test.ts` → **4파일 177개 통과**(`va-refund-settle.int.test.ts` 89개 포함, 실패·건너뜀 없음). `P-T79 ① 세부 5·8~13`과 회귀가 모두 통과했다.
- 타입 검사: `corepack pnpm exec turbo run typecheck --filter=@peaket/purchase-svc --filter=@peaket/payment-svc` → 14작업 성공.
- 린트: `corepack pnpm lint` → 통과(ESLint 오류 없음).
- 문서 점검: `python tools/doc-check/check_all.py` → 오류 0(기존 경고 그대로).

## 리뷰

### 시험 리뷰

담당 `ticket-cancel-refund-1217-review`, 2026-12-17, 대상 `a6d5193b2..136496524`(기준 `7011c0c08`).

**판정: 고침 필요 4(RV-01~RV-04). 아직 시험을 고정하지 않는다.** 시험의 뼈대는 좋다. 실제 PostgreSQL·실제 payment-svc gRPC·시뮬레이터·운영 저장소를 쓰고, 원시 `event_refund_item` 행과 `order_cancellation`·`payment_cancel`·결제사 취소 목록·원장·`agree`를 직접 단언하며, 틀린 구현 대부분(항목 상태를 무시한 집기·`PENDING`/`UNKNOWN` 집기·원시 항목 쓰기 누락·`failure_case_at` 누락·일반 `failureNotice` 호출·중복 CS 안내·새 취소/새 시도 번호)을 잡는다. 다만 아래 넷은 고쳐야 한다.

#### 고침 필요

| ID | 정도 | 어디가 틀렸나 | 고칠 것 |
| --- | --- | --- | --- |
| RV-01 | 중간 | 계획 §7 `P-T79 ① 세부 5` 칸(147행)의 발걸음이 실제 시험(745~780행)과 실패 확인(185행)에 어긋난다. 실제로는 둘째 `refill`의 앞 시도 정산 조회가 첫째 `cancel-{id}-a1`을 `CANCELED`로 닫고 원장 200,000원을 적으며, 1분 뒤 `tick()`은 payment-svc가 저장된 `CANCELED` 행으로 바로 `CANCELLED`를 답해 추가 결제사 취소·조회 없이 첫째를 끝낸다. 계획 표는 아직 "조회 실패로 `PENDING`·`UNKNOWN` 예약, 15분 뒤 `tick()`은 반영을 받아"라고 적어 시험과 다른 흐름을 약속한다 | `Fix-By: plan`. 147행을 이렇게 고친다: 첫째 `refill` 뒤 `REFUND_PENDING`·`refund_attempt=1`·`next_refund_at` 1분 뒤·원시 항목 `ACCOUNT_PENDING`; 둘째 `refill`은 `REFUNDED`·둘째 원시 항목 `REFUNDED`, 앞 시도 정산 조회로 두 `payment_cancel` 모두 `CANCELED`·원장 200,000원; 1분 뒤 `tick()`은 첫째를 집어 `refunded=1`·`pending=0`·`failed=0`, 첫째 행·원시 항목 `REFUNDED`, 결제사 취소 [100,000, 100,000], 원장 200,000원, `agree`. `15분 뒤 tick()`과 '조회 실패로 재시도 예약' 문장은 지우고 그 사다리는 `P-T79 ① 세부 12`가 맡는다고 적는다 |
| RV-02 | 중간 | `markRefundFailed`가 항목을 `status = 'ACCOUNT_PENDING'`일 때만 바꾸는지(계획 §4 ③, §5.2) 보는 시험이 없다. 새 시험은 모두 항목이 `ACCOUNT_PENDING`인 행에만 `markRefundFailed`를 부르고, 기존 회귀도 그 경로를 지나지 않는다. 그래서 `markRefundFailed`의 항목 갱신에서 조건을 빼고 `cancellation_id`만으로 덮는 틀린 구현이 모든 새 시험과 회귀를 통과한다(`updateStatus` 쪽 조건 누락은 기존 `R-T40 ①·③`이 카드 항목 `PENDING`을 먼저 `REFUNDED`로 덮어 끝내기 쓰기가 0행이 되는 모양으로 간접적으로 잡는다) | `Fix-By: test·plan`. 실제 `DrizzleCancellationWrites`에 회차 취소 행과 항목을 심어 두고, 항목이 `PENDING`·`UNKNOWN`(일괄 환불 실행기 소유)이거나 이미 `REFUNDED`·`FAILED`인 행에 `markRefundFailed`(와 `updateStatus('REFUNDED')`)를 불러 원시 항목의 상태·`attempts`·`last_error`·`next_attempt_at`·`failure_case_at`이 그대로인지 단언하는 시험을 새 `P-T79 ① 세부 13`(또는 세부 10 확장)으로 더하고 계획 §7 표에 올린다 |
| RV-03 | 낮음 | `P-T79 ① 세부 5` 시험은 1분 뒤 `tick()` 앞뒤로 새 취소 요청(`pgPosts`)만 세고(`새요청: 0`), 새 결제사 조회(`pgGets`)가 없는지는 세지 않는다. 계획 §4·§7은 이 틱이 "새 취소를 보내지 않고 같은 시도 행을 조회·정산"하며 이 흐름에서는 추가 조회도 없다고 적는다 | `Fix-By: test`. `tick()` 전에 `const gets = pgGets.length`를 함께 적고 최종 객체에 `조회: pgGets.length - gets`를 넣어 `0`을 단언한다(세부 9가 이미 쓰는 꼴) |
| RV-04 | 낮음 | 계획 §7 첫 문단(143행)의 "모든 성공·실패 시나리오에서 끝에서 결제사 취소 합 = 결제 원장 = `REFUNDED` 취소 행 합(`agree`)을 본다"와 세부 12 칸(152행)의 "원장·합 일치"가 세부 12의 실제 단언과 다르다. 세부 12는 조회가 다섯 번 실패해 결제사에는 최초 취소 100,000원이 반영됐지만 원장 0원·`REFUNDED` 행 합 0원인 실패 상태(원장과 환급 행 합만 0으로 같고 결제사와는 다름)를 단언하며 `agree`를 부르지 않는다 | `Fix-By: plan`. §7 첫 문단을 "성공·완료 경로와 결제사 반영 전 실패 경로는 끝에서 `agree`를 보고, 세부 12처럼 조회 실패 소진으로 항목이 `FAILED`가 되는 경로는 결제사 [100,000]·원장 0·`REFUNDED` 행 합 0을 단언하며 `agree`를 부르지 않는다"로 고치고, 152행의 "원장·합 일치"를 "원장 0·`REFUNDED` 행 합 0(결제사 취소 합과는 다름)"으로 바꾼다 |

#### 확인했으나 문제 없음

- **바뀐 파일·꼬리말**: 시험 커밋은 `services/purchase-svc/test-int/va-refund-settle.int.test.ts`와 이 계획 파일만 바꿨고, 테스트 이름 모두 `P-T79 ① 세부 5·8~12` ID와 세부 번호를 단다. 꼬리말(`Role: test`·`Agent-Session`·`Agent-Model`·`Batch`)과 계획 커밋의 `Batch-Grade: A`도 맞다. 기존 시험을 약하게 고친 곳은 없고(세부 5는 새 흐름으로 넓혔고 나머지 79개는 그대로), `beforeEach` 정리 표가 늘어난 것은 새 시험이 넣은 회차 취소 요청·항목·보류·배상 표가 다음 시험으로 새지 않게 한 개선이다.
- **기준 트리 실패**: 기록된 9실패(세부 5 토스·포트원, 세부 8 토스·포트원, 세부 9, 세부 10, 세부 11, 세부 12 토스·포트원)/79통과와 실패 까닭(둘째·성공 뒤 원시 항목 `ACCOUNT_PENDING`, `dueRefunds`가 회차 행을 집지 않아 4건 중 3건, `REJECTED` 뒤 원시 항목 `ACCOUNT_PENDING`·`attempts=0`, 첫 재시도 틱 `pending=0`)은 코드와 맞는다. 이 작업 폴더에서 단위 시험 네 파일(46개)을 다시 돌려 통과를 확인했다. Docker가 없어 통합 시험은 다시 돌리지 못해 기록과 코드를 대조했다.
- **세부 5**: 첫 `refill` 뒤 취소 행·원시 항목, 둘째 `refill` 뒤 원시 항목·`payment_cancel`·원장, 1분 뒤 틱 뒤 두 행·두 원시 항목·결제사 취소 목록·추가 요청 0·원장·`agree` 단언은 실제 payment-svc 동작과 맞다(RV-01은 계획 표, RV-03은 조회 수 단언만 문제).
- **세부 8·9**: 세부 8은 바로 `CANCELLED`일 때 취소 행과 원시 항목이 함께 `REFUNDED`인지, `pgPosts`가 `cancel-{id}-a1` 하나뿐인지, 끝난 뒤 틱이 아무것도 하지 않는지 본다. 세부 9는 계좌 거절 뒤 행의 계좌 대기 유지·`next_refund_at` 빔·원시 항목 `ACCOUNT_PENDING`, 16분 뒤 틱에서 취소·조회 0, 좋은 계좌·새 키로 `cancel-{id}-a2`가 나가고 원시 항목까지 `REFUNDED`·`agree`임을 본다.
- **세부 10**: 실제 PostgreSQL에서 ⑴~⑺(포함 1건, 계좌 대기·미래 시각·실패 표시 제외, 항목 `PENDING`·`UNKNOWN`·`REFUNDED`·`FAILED`·`NOT_APPLIED`·없음 제외, 비회차 3건 포함, `held` 1건 분리)을 집합·건수·`eventOwned`로 단언해 빠진 구현과 과한 구현을 모두 잡는다. 표 이름·행은 무작위 ID라 유일 제약과 겹치지 않고 `beforeEach`가 지운다. `eventOwned: true` 단언은 계획 §5.1이 정한 공개 인터페이스라 과결합이 아니다.
- **세부 11·12**: 세부 11은 시뮬레이터 `decline` `FORBIDDEN`으로 실제 payment-svc가 `REJECTED`를 내게 하고 행(`refund_attempts=1`·`refund_last_error='REJECTED'`·계좌 대기 빔)·원시 항목(`FAILED`·`attempts=1`·`next_attempt_at` 빔·`failure_case_at` 있음)·`payment_cancel` `FAILED`를 확인한다. 세부 12는 `loseAnswer`+`failQuery` 뒤 가짜 시계로 1분·15분×4를 밀며 `refund_attempts` 1→5·`UNKNOWN`·15분 재예약·5회째 `FAILED`·`attempts=5`·`failure_case_at`을 확인하고 `pgPosts` `[a1]`·`pgGets` 6·결제사 [100,000]·원장 0을 단언한다. 두 시험 모두 `EventRefundService`·`DrizzleEventRefundStore`·`DrizzleCsCaseOutbox` 실제 코드로 `runDue()` 틱 끝 다시 열기를 돌려 '일괄 환불 실패' 안내가 정확히 한 번(요청·표·취소 ID·`attempts`·`lastError`) 오고 `failure_case_opened_at`이 쓰이며 다시 돌려도 두 번 열지 않고 `pendingRefundFailures`가 0건인지 본다. 세부 12의 일반 `failureNotice` 대역 0회 호출도 계획 §5.1의 `eventOwned` 억제를 잡는다. 실제 시계 대기·고정 대기·내부 업무 로직 모킹·소스 정규식 없이 결정적으로 돈다.
- **남는 관찰**: `seedAccountPendingEvent`가 심는 `event_refund_item.last_error`는 `null`인데 운영이 `ACCOUNT_PENDING`으로 끝낼 때는 `'refund-account-required'`가 남는다(지금 단언은 이 칸이 바뀌지 않는지만 보아 결과에 영향 없음). 회차 행에 항목 `ACCOUNT_PENDING`·`next_refund_at` 빈 경우는 계획 §7 선택 표에 없어 시험하지 않았으나 정상 계좌 다시 받기 경로(`clearWaiting`)는 늘 1분 뒤 시각을 쓰므로 이 묶음의 판정 기준과 닿지 않는다.

#### 다시 보기(2026-12-17, 2c22097df)

담당 `ticket-cancel-refund-1217-review`, 대상 `b69d0865c..2c22097df`(리뷰 지적 반영 커밋). 바뀐 파일은 이 계획 파일과 `services/purchase-svc/test-int/va-refund-settle.int.test.ts`뿐이고, 제품 코드는 그대로다. 꼬리말은 `Role: review-fix`·`Fix-By: test`·`Finding: RV-01`~`RV-04` 넷과 같은 `Agent-Session: ticket-cancel-refund-1217-test`·모델·`Batch`다. 기존 시험의 단언을 약하게 바꾼 곳은 없고(세부 5는 `pgGets` 단언을 더했고, `seedDueItem`은 쓰지 않는 칸도 `null`로 명시해 기존과 같게 심는다), 세부 13을 더해 기준 트리 기록도 89개 중 10개 실패·79개 통과로 맞다.

| ID | 지적 | 닫힘 확인 | 상태 |
| --- | --- | --- | --- |
| RV-01 | 계획 §7 세부 5 흐름이 실제 시험과 다름 | 147행이 실제 시험(`745~796행`)과 같다: 첫째 `refill` 뒤 `REFUND_PENDING`·`refund_attempt=1`·`refund_attempts=0`·`next_refund_at` 1분 뒤·원시 항목 `ACCOUNT_PENDING`; 둘째 `refill` 뒤 `REFUNDED`·둘째 원시 항목 `REFUNDED`, 둘째의 앞 시도 정산 조회가 첫째 `cancel-{id}-a1`을 `CANCELED`로 닫고 원장 200,000원; 1분 뒤 `tick()`은 `refunded=1`·`pending=0`·`failed=0`, 첫째 행·원시 항목 `REFUNDED`, 결제사 취소 [100,000, 100,000], 새 요청·새 조회 0, 두 `payment_cancel` `CANCELED`, 원장 200,000원, `agree`. 15분 뒤 틱과 조회 실패 예약 문장은 지워졌고 재시도 사다리는 세부 12가 맡는다 | 닫힘 |
| RV-02 | `markRefundFailed`·`updateStatus`가 `ACCOUNT_PENDING` 항목만 바꾸는지 보는 시험 없음 | `P-T79 ① 세부 13`이 실제 `DrizzleCancellationWrites`와 PostgreSQL로 음성 5상태(`PENDING`·`UNKNOWN`·`REFUNDED`·`FAILED`·`NOT_APPLIED`)에 `markRefundFailed`(시도 5·`should-not-write`)와 `updateStatus('REFUNDED')`를 불러 원시 항목 전체(`status`·`attempts`·`last_error`·`next_attempt_at`·`failure_case_at`)가 그대로인지 `toEqual`로 본다. 조건을 빼는 틀린 구현은 여기서 깨진다. 양성 `ACCOUNT_PENDING` 행에서는 `markRefundFailed`가 `FAILED`·`attempts=5`·`last_error='REJECTED'`·`next_attempt_at` 빔·`failure_case_at` 있음·`failure_case_opened_at` 빔과 행 실패 표시를, `updateStatus('REFUNDED')`가 `REFUNDED`·`next_attempt_at` 빔(시도 수·`last_error` 그대로)을 만드는지 본다. 시도 수·마지막 오류·`next_attempt_at` 초기화·`failure_case_at` 누락을 각각 잡는다. 무작위 ID와 기존 `beforeEach` 정리로 다른 시험과 겹치지 않는다(기준 트리에서는 양성 부분이 실패하고 음성 가드 부분은 통과한다고 기록했으며, 양성과 짝을 이뤄 의미가 있다) | 닫힘 |
| RV-03 | 세부 5 1분 틱에서 새 조회가 없는지 안 봄 | 세부 5가 `tick()` 전에 `[posts, gets]`를 적고 틱 뒤 `새요청: 0`과 함께 `조회: pgGets.length - gets`가 `0`인지 단언한다. payment-svc가 저장된 `CANCELED` 시도 행에서 바로 `CANCELLED`를 주는 실제 동작과 맞다 | 닫힘 |
| RV-04 | 계획 §7 `agree`·원장 문장이 세부 12와 다름 | 143행이 성공·완료 경로(와 결제사 반영 전 실패 경로)의 `agree`와 세부 12의 예외(결제사 취소 [100,000]·원장 0·`REFUNDED` 행 합 0, `agree` 미호출)를 갈랐고, 152행도 "원장 0·`REFUNDED` 행 합 0(결제사 취소 합과는 다름)"으로 시험 단언(`1108~1115행`)과 같다. §7의 다른 칸(세부 5·8~13)도 실제 시험과 어긋나지 않는다 | 닫힘 |

**판정: 통과. RV-01~RV-04가 닫혔다. 시험을 고정한다(고정 커밋 2c22097df).**

확인한 것: 이 작업 폴더에서 `corepack pnpm --filter @peaket/purchase-svc typecheck`(테스트 포함 `test-int`, 종료 코드 0)와 `python tools/doc-check/check_all.py`(오류 0, 기존 경고 20)를 돌렸다. Docker가 없어 통합 시험은 다시 돌리지 못했고, 기록된 89개 중 10개 실패·79개 통과(세부 5·8·9·10·11·12·13 열 개)를 코드와 대조했다. 계획 §7 세부 5 칸 끝에 "…문장은 지운다"는 정리 안내가 한 줄 남아 있으나 실제 흐름과 어긋나지 않아 고정을 막지 않는다.

### 구현 리뷰

리뷰 담당 `ticket-cancel-refund-1217-implreview`, 2026-12-17, 대상 `af5df558c`(시험 고정 `40ea9066c`).

**판정: 통과. 고침 필요 없음.**

고침 필요 지적(IR-NN) 없음. 확인했으나 문제 없음:

- **판정 기준과 구현 대조(§4·§5·§6)**: `drizzle-cancellation.ts`의 `dueRefunds`는 회차 취소 행(`event_cancellation_request_id` 있음)에 `event_refund_item.status = 'ACCOUNT_PENDING'`인 항목이 있을 때만(바깥의 `refund_failed_at` 빔·`refund_account_required_at` 빔·`next_refund_at` 기한 조건은 그대로) 집고 `eventOwned: true`를 싣는다. `updateStatus`는 행을 `REFUNDED`로 바꾼 같은 트랜잭션에서 항목이 `ACCOUNT_PENDING`일 때만 `REFUNDED`·`next_attempt_at = null`로 끝내고, `markRefundFailed`는 행 갱신을 트랜잭션으로 감싸 같은 트랜잭션에서 항목이 `ACCOUNT_PENDING`일 때만 `FAILED`·`attempts`·`last_error`·`next_attempt_at = null`·`failure_case_at = coalesce(...)`로 끝낸다. `RefundAfterEntry`는 `eventOwned === true`인 실패 갈래에서 일반 `failureNotice`를 부르지 않고 시도 번호(`refundAttempt`)·15분 간격은 그대로다. `DueRefund.eventOwned`와 포트·실행기 주석 계약이 코드와 맞고, `transfer-refund.md` 137·285·311행은 계획 커밋 `a6d5193b2`에서 §5.3대로 고쳐졌다. 구현 커밋은 계획 문서와 소스 4개만 바꾸고 시험 파일·계약·스키마·마이그레이션은 건드리지 않았으며 꼬리말(`Role: impl`·`Agent-Session`·`Agent-Model`·`Batch`)도 맞다.
- **A급 돈 불변식**: `dueRefunds` 선택 조건이 계좌 대기·실패 표시가 있는 행과 항목이 `PENDING`·`UNKNOWN`·`REFUNDED`·`FAILED`·`NOT_APPLIED`이거나 없는 행(일괄 환불 실행기 소유·이미 끝난 행)을 모두 뺀다. 재시도는 계좌 없이 같은 시도 번호의 `cancel-{id}-a{n}` 멱등키로 가고, payment-svc `CancelConfirmedPayment`는 그 시도 행이 있으면 결제사 취소를 새로 보내지 않고 조회·정산만 한다(같은 시도 번호·새 취소 0). `updateStatus`는 행을 `REFUND_PENDING`에서만, `markRefundFailed`도 `REFUND_PENDING`에서만 바꾸며 항목도 `ACCOUNT_PENDING`일 때만 바꿔 끝난 행·다른 상태 항목을 덮지 않는다. 실패는 행 `refund_failed_at`과 항목 `FAILED`·`failure_case_at`이 한 트랜잭션이고, 회차 취소 행은 일반 '환급 실패' 목록(`pendingRefundFailures`)에서 빠지며 일괄 환불 실행기 틱 끝 다시 열기(`pendingItemFailures`·`markItemFailureOpened`)가 '일괄 환불 실패' 건을 2xx 뒤 한 번 연다.
- **동시 실행·되돌림·장애**: `updateStatus`는 주문 행 → 취소 행 → 항목 차례로, `markRefundFailed`는 주문 행을 잠그지 않지만 취소 행 → 항목 차례로 잠그며 서로·`create`·전환·일괄 환불 쓰기와 교착을 만들지 않는다(일괄 환불 항목 쓰기는 `PENDING`·`UNKNOWN` 항목만 잠가 `ACCOUNT_PENDING` 항목과 겹치지 않는다). 0행이면 항목 쓰기 없이 `false`이고, 그사이 `VOIDED`·`REFUNDED`가 된 행은 조건이 막는다. `dueRefunds`의 상관 `exists`는 유일 색인 `event_refund_item_cancellation_key`(cancellation_id)를 타고 새 색인·마이그레이션이 필요 없다. `csOutbox`가 없는 옛 조립에서 회차 취소 행 실패에 일반 알림을 부르지 않는 것은 계획 §4·§5.2의 결정이며 운영·릴레이 조립은 ops-svc 주소가 있을 때 `csOutbox`를 꽂는다(`relay-app.ts` 261·333·377행).
- **멱등성**: `updateStatus`·`markRefundFailed`를 다시 불러도 행 조건(`REFUND_PENDING`)과 항목 조건(`ACCOUNT_PENDING`)·`coalesce(failure_case_at, ...)`라 이미 끝난 항목을 되돌리거나 `failure_case_at`을 덮지 않는다. `RequestRefundAccount`의 같은 키 재생은 저장 답으로 상태 확인 앞에서 끝나고 `beginAttempt`의 키 잠금도 그대로다. `RefundAfterEntry`의 재시도는 같은 `refundAttempt`·멱등키를 쓰고, CS 다시 열기는 `failure_case_opened_at` 조건부 쓰기라 두 번 열지 않는다(세부 11·12가 `runEventRefundDue`를 두 번 돌려 안내 1회를 확인).
- **시험이 덮지 않는 곳(보안·로그·PII·성능)**: 새 SQL은 모두 바인딩 파라미터(`uuid`·`timestamptz` 캐스트)이고 입력 문자열을 이어 붙이지 않는다. 환불 계좌는 이 경로에서 받지도 저장·로그하지 않는다(POL-014). 항목이 없거나 다른 상태여도 항목 갱신은 0행으로 조용히 지나가고 예외 경로가 없다. 새 로그·지표·계약·스키마·마이그레이션 변경은 없고 `event_refund_item_cancellation_key`로 최대 1행만 본다. 완료된 요청의 저장 `progress` JSONB는 이 갱신으로 다시 쓰이지 않지만 `EventRefundService.get`이 항목에서 매번 계산해 API·gRPC 진행률은 정확하며 계획 §5.2가 요구한 범위 밖이다.
- **자주 놓친 결함**: 상한 5회(1회 실패부터 세어 5회째 `FAILED`), 첫 재시도 1분 뒤·이후 15분, `next_refund_at <= now` 경계와 기존 비회차 행 동작, 항목 6가지 음성 상태(다섯 상태 + 없음)와 세 상태(계좌 대기·결과 모름 재시도·실패)를 두 결제사 모양(토스·포트원)과 실제 PostgreSQL·payment-svc gRPC·시뮬레이터로 단언한다. 틀린 구현(항목 상태 무시한 집기, 원시 항목 쓰기 누락, `ACCOUNT_PENDING` 조건 누락, `failure_case_at` 누락, 일반 실패 알림 호출)은 각각 세부 10·8·13·11·12에서 실패한다. 이 작업 폴더에서 단위 시험 4파일 46개 통과와 `corepack pnpm --filter @peaket/purchase-svc typecheck`(종료 코드 0)를 다시 확인했다. 이 환경에는 Docker CLI가 없어 통합 시험 4파일 177개(`va-refund-settle` 89개 포함)는 다시 돌리지 못했고, 기록된 결과를 코드·시험 단언과 대조해 확인했다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ticket-cancel-refund-1217-plan | deepseek-v4.1-flash | 2026-12-17T21:25+09:00 | 2026-12-17T21:34+09:00 |
| test | ticket-cancel-refund-1217-test | deepseek-v4.1-flash | 2026-12-17T21:36+09:00 | 2026-12-17T22:05+09:00 |
| review | ticket-cancel-refund-1217-review | deepseek-v4.1-flash | 2026-12-17T22:12+09:00 | 2026-12-17T22:30+09:00 |
| test | ticket-cancel-refund-1217-test | deepseek-v4.1-flash | 2026-12-17T22:31+09:00 | 2026-12-17T22:48+09:00 |
| review | ticket-cancel-refund-1217-review | deepseek-v4.1-flash | 2026-12-17T22:50+09:00 | 2026-12-17T22:55+09:00 |
| impl | ticket-cancel-refund-1217-impl | deepseek-v4.1-flash | 2026-12-17T22:56+09:00 | 2026-12-17T23:08+09:00 |
| review | ticket-cancel-refund-1217-implreview | deepseek-v4.1-flash | 2026-12-17T23:11+09:00 | 2026-12-17T23:21+09:00 |

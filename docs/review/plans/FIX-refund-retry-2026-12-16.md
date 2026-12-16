# 작업 계획: FIX-refund-retry-2026-12-16 — 승인 환불이 두 번 나가거나 멈추지 않게 한다

- **묶음**: `FIX-refund-retry-2026-12-16`(FR-058, POL-038, F-06-3, R-T26, R-T54). **A등급**(돈). 계획 → 시험 → 시험 리뷰 → 구현 → 구현 리뷰(ADR-0381). 소유자 승인 "재현하고 고치기"(2026-12-16).
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/refund-1216`, 가지 `fix/refund-retry-2026-12-16`, 기준 `9a34625cc`.
- **출처**: 가지 `fix/comment-audit-suspects-2026-12-16`의 계획 §6. 그때는 purchase-svc 쪽만 대역으로 봤다.
- **정본**: docs/features/transfer-refund.md §7.2 '실행의 돈 차례'·§11 R-T54, docs/data.md §4 8, [ADR-0473](../../adr/0473-record-approval-refund-rows-before-calling-payment.md)(이 계획에서 쓴다).
- **말 풀이**: '승인 환불'은 사람이 승인한 예외 환불이다. '재량 면제'는 취소 수수료로 뗀 돈을 더 돌려주는 것이고, '취소 행'은 purchase-svc의 `order_cancellation` 한 줄, '결제 취소 건'은 payment-svc의 `payment_cancel` 한 줄이다. '환급 실행기'는 1분마다 끝나지 않은 취소 행을 다시 보내는 작업(`RefundAfterEntry`)이다.

## 계획

### 1. 목표와 비목표

- **목표**: 승인 환불이 어디서 멈추거나 겹쳐도 승인한 금액이 한 번만 나가고, 결과를 모르는 취소는 환급 실행기가 같은 ID·금액으로 끝낸다.
- **비목표**
  - payment-svc·ticket-svc·ops-svc·core-svc의 코드와 계약, DB 스키마는 바꾸지 않는다.
  - 티켓만 취소되고 멈춘 승인을 사람 없이 이어 가게 하지 않는다(§9).
  - 불변식 검사 항목은 이 묶음에서 더하지 않는다(§7).

### 2. 재현

실제 PostgreSQL 18(purchase·payment 두 DB), purchase-svc의 실제 `ApprovalRefunds`·저장소·gRPC 어댑터·환급 실행기, payment-svc의 실제 gRPC 처리기·`CancelConfirmedPayment`·저장소, 실제 `pg-simulator` HTTP를 이었다. 대역은 ticket-svc 답(`REFUND_NOW`), 시계, 실패를 넣은 자리뿐이다. 임시 시험은 지웠다. 명령은 purchase-svc 폴더에서 `node node_modules/vitest/vitest.mjs run -c vitest.integration.config.mjs test-int/tmp-refund-repro.int.test.ts --silent=false --disable-console-intercept`다. 주문마다 결제액은 100,000원이고, 티켓이 둘이면 200,000원이다.

| 경우 | 승인한 금액 | 결제사에서 실제로 나간 취소 | purchase-svc에 남은 기록 |
| --- | --- | --- | --- |
| A 주문 둘 면제 150,000원, 첫 행 쓰기 실패 뒤 같은 승인 다시 | 첫 100,000 + 둘째 50,000 | 첫 100,000, **둘째 50,000 두 번** | 둘째 50,000 한 줄 `REFUNDED`. 답도 `REFUNDED` 150,000 |
| A2 같은 경우에 둘째 몫이 전액 | 100,000 + 100,000 | 100,000씩 한 번 | 둘째 행이 새 ID라 끝나지 않는다 |
| A3 실패 없이 같은 승인을 동시에 두 번 | 150,000 | 실행 직후는 한 번씩. **환급 실행기 한 틱 뒤 둘째 50,000 두 번** | 둘째 50,000 두 줄 모두 `REFUNDED` |
| A4 둘째 행 쓰기만 실패 | 150,000 | 한 번씩 | 같은 승인은 영영 409. 둘째 주문은 기록이 없어 **다른 승인 50,000이 또 나간다** |
| A5 주문 하나 면제 50,000, 쓰기 실패 | 50,000 | 같은 승인은 한 번. **다른 승인이면 두 번** | 한 줄 |
| B1 티켓 둘 전액, 결제사가 처리하지 않고 끊김 | 200,000 | **0** | 두 줄이 5번 실패하고 `refund_failed_at` |
| B2 티켓 둘 전액, 결제사가 처리하고 끊김 | 200,000 | 200,000 | 같음. 돈은 나갔는데 실패로 남고 결제 원장 누적 취소액도 0 |
| B3 payment-svc는 끝냈는데 답만 잃음 | 200,000 | 200,000 | 첫 줄 `REFUNDED`, 둘째 줄 실패 |
| B4 payment-svc에 닿지 못함 | 200,000 | 실행기가 100,000씩 두 번 | 두 줄 `REFUNDED`(정상) |
| C 티켓 둘 전액, 둘째 행 쓰기 실패 | 200,000 | 200,000 | 한 줄만 남고 같은 승인은 409 |
| R 보류 취소 70,000 이어 받기, 결제 취소 뒤 쓰기 실패, 이어서 회차 취소가 100,000으로 전환 | 100,000 | **70,000** | 100,000 `REFUNDED`. 30,000원을 덜 주고 다 준 것으로 적는다 |

핵심 출력(A 뒤, A3 실행기 뒤, B1 7틱 뒤):

```
[둘째] 결제사 취소 [50000,50000] 잔액 0 / 100000 | payment_cancel 50000 CANCELED, 50000 CANCELED | order_cancellation 50000 REFUNDED
[둘째 실행기 뒤] 결제사 취소 [50000,50000] 잔액 0 / 100000 | order_cancellation 50000 REFUNDED, 50000 REFUNDED
[실행기 7틱 뒤] 결제사 취소 [] 잔액 200000 / 200000 | payment_cancel 200000 REQUESTED | order_cancellation 100000 ×2 REFUND_PENDING 5회 failed
```

**누가 막는가**

- payment-svc는 취소 ID로 같은 요청인지 가르고, 결제 금액 − 나간 금액 − 진행 중 금액까지 받는다. 그래서 결제액을 넘겨 나가지는 않는다(A2). 남은 잔액 안의 새 ID는 정상 부분 취소와 구별할 수 없어 막지 못한다(A·A4·A5).
- 같은 결제의 다른 취소가 10분 안에 진행 중이면 보내지 않는다. A3에서 이것이 겹친 순간은 막지만, 나중에 실행기가 보낼 때는 지나 있다.
- 결제사도 잔액까지 받는다. 막는 층이 없다.
- 실제로 겹치는 길이 있다. ops-svc는 실행 호출을 5초에서 끊고 FAILED로 적어 승인자가 다시 실행하게 하고, 5분 작업(`ApprovalLifecycle.tick`)은 얼마나 됐는지 보지 않고 실행 중(`EXECUTING`)인 승인을 다시 부른다. 결제 취소 하나의 상한도 5초라 주문이 둘이면 쉽게 겹친다.

### 3. 판정

| 번호 | 판정 | 심각도 | 범위 |
| --- | --- | --- | --- |
| 1 이중 환불 | **실제 결함**. 쓰기 실패, 프로세스 중단, 실패 없는 동시 실행 모두 재현. 여러 주문이 아니어도 다른 승인으로 다시 하면 난다 | 높음 | 고친다 |
| 2 환불 막힘 | **실제 결함**. 티켓 둘 이상이고 결과를 모르면 늘 멈춘다. 돈이 나갔는데 실패로 적히는 경우가 있어 CS가 손으로 또 돌려줄 수 있다 | 높음 | 고친다 |
| 3 보류 취소 이어 받기의 덜 준 환불(R) | **실제 결함**, 같은 뿌리 | 중간 | 고친다 |
| 4 끝나지 않은 면제가 있어도 다른 승인이 실행됨 | ADR-0423 결정 8('끝나지 않은 취소가 있으면 409')과 다르다. 면제 행의 티켓 ID가 기록용이라 검사에서 빠진다 | 중간 | 고친다 |

### 4. 다른 환불·취소 경로

| 경로 | 취소 ID | 금액 | 먼저 적는가 | 판정 |
| --- | --- | --- | --- | --- |
| 팬 취소 `cancel-ticket.ts` | 요청 ID | 저장한 값 | 예 | 문제 없음(재현: 상태 쓰기 실패 뒤 다시 누름과 실행기, 한 번만 나감) |
| 회원 탈퇴 | 티켓·주문에서 정함 | 저장한 값·주문 금액 | 팬 취소와 같음. 입금 전 취소는 정한 ID와 주문 금액 | 문제 없음(읽음) |
| 회차 취소 일괄 환불·연기 환급 | 요청 ID·티켓에서 정함 | 저장한 값 | 예 | 문제 없음(읽음). 보류 취소 전환은 위 3번이 끼어들 때만 틀어진다 |
| 부정 예매 취소 | 승인·티켓에서 정함 | 저장한 값 | 예. 결제 취소는 실행기만 부른다 | 문제 없음(읽음) |
| 보상(발권 전 전액 취소) | 주문에서 정함 | payment-svc가 처음 정해 저장 | 예(`order_compensation`) | 문제 없음(읽음) |
| 지연 환급 계좌 다시 받기 | 같은 ID + 시도 번호 | 저장한 값 | 예 | purchase-svc 쪽은 문제 없음. **payment-svc에 다른 뿌리의 결함이 있다**(처음에 '문제 없음'이라 적은 것은 틀렸다). 가상계좌 주문의 같은 금액 표 둘에서 한 장 값만 나가고 둘 다 환급으로 적힐 수 있다. 전부터 있던 것이라 이 묶음에 넣지 않고 payment-svc의 별도 묶음 후보로 둔다. 재현 기록은 '구현 리뷰' 표의 IR-02다 |
| 굿즈 취소·미수령·계좌 다시 받기(core-svc) | 환급 행 ID | 저장한 값 | 예 | 문제 없음(읽음) |
| **승인 환불 `approval-refund.ts`** | 첫 주문만 승인 ID, 나머지는 실행마다 새로 뽑음 | 실행마다 다시 계산. 티켓이 여럿이면 합계로 보내고 나눠 적음 | **아니오** | 이 묶음 |

### 5. 설계

대안 비교와 고른 까닭은 ADR-0473에 있다. 요지는 '다른 경로가 이미 쓰는 꼴로 맞춘다'다. 취소 행을 먼저 적고 행 하나마다 결제 취소 하나를 부른다. 환급 실행기는 고치지 않아도 그대로 이어 간다. 이 꼴은 재현 자리에서 확인했다. 100,000원 행 둘을 넣고 결제사 끊김(처리 전·처리 뒤)을 한 번 넣자, 1분 뒤 틱에서 두 줄 모두 `REFUNDED`, 결제사 취소 100,000원 두 건, 누적 200,000원이었다.

#### 5.1 포트(`refund/domain/ports.ts`)

```ts
export interface ApprovalRefundWrites {
  beginApproval(q: {
    readonly approvalId: string; readonly kind: string; readonly reason: CancellationReason;
    readonly status: 'REFUND_PENDING' | 'REQUESTED'; readonly nowMs: number; readonly actor: string;
    readonly refundDueAtMs?: number;   // REQUESTED만
    readonly nextRefundAtMs?: number;  // REFUND_PENDING만
    readonly rows: readonly { readonly cancellationId: string; readonly orderId: string; readonly ticketId: string; readonly refundAmount: number }[];
    /** 금액을 계산할 때 본 값. VOIDED가 아닌 취소 행의 수와 refund_amount 합 */
    readonly seen: readonly { readonly orderId: string; readonly orderStatus: string; readonly activeRows: number; readonly activeRefundSum: number }[];
  }): Promise<{ readonly status: 'CREATED' } | { readonly status: 'REPLAYED'; readonly rows: readonly CancellationRecord[] } | { readonly status: 'CHANGED' }>;
  resumeForApproval(q: {
    readonly approvalId: string; readonly kind: string; readonly nowMs: number; readonly nextRefundAtMs: number;
    readonly cancellations: readonly { readonly cancellationId: string; readonly orderId: string; readonly refundAmount: number }[];
  }): Promise<{ readonly status: 'RESUMED' } | { readonly status: 'REPLAYED'; readonly rows: readonly CancellationRecord[] } | { readonly status: 'CHANGED' }>;
}
```

- 구현은 `DrizzleCancellationWrites`다. 둘 다 트랜잭션 하나다.
- `beginApproval` 차례: ① `seen`의 주문 행을 주문 ID 차례로 `FOR NO KEY UPDATE` ② `approval_refund`를 합계로 `ON CONFLICT (approval_id) DO NOTHING`. 0행이면 그 승인의 행을 읽어 `REPLAYED` ③ 주문 상태와 취소 행 수·합이 `seen`과 다르면 전부 되돌리고 `CHANGED` ④ 행마다 지금 `create`의 넣기와 주문 상태 옮기기(T22~T25, Outbox)를 그대로 쓴다. `create`에서 넣기 부분을 트랜잭션을 받는 비공개 함수로 떼어 함께 쓴다.
- `resumeForApproval` 차례: 주문 행 잠금 → `approval_refund` 넣기 → 취소 행을 `REQUESTED`이고 금액이 같고 `approval_id`가 비었거나 같을 때만 `REFUND_PENDING`·`approval_id`·`refund_due_at = now`·`next_refund_at`으로 바꾼다. 하나라도 0행이면 전부 되돌리고 `CHANGED`다. `approval_refund`가 이미 있으면 취소 행을 보지 않고 `REPLAYED`다. `entry_recorded_at`·`refund_due_at`은 조건에 넣지 않는다. 이상 표시 환불의 행은 앞의 것이 있고 뒤의 것이 비어 있어, 환급 실행기 `claimDue`의 조건을 옮기면 늘 409가 된다(RV-02).
- `RefundModuleDeps`와 `ApprovalRefundDeps`에 선택 칸 `approvalWrites`를 둔다(`approvalCompensations`와 같은 꼴). 없으면 ticket-svc·payment-svc를 부르기 전에 409다. `start.ts`는 지금 `writes`와 같은 객체를 넘긴다.
- 쓰는 곳이 없어지는 `markApproval`은 지운다. `create`는 다른 경로가 쓰므로 남긴다.

#### 5.2 실행 차례(`approval-refund.ts`)

1. 같은 승인의 행이 있으면 지금처럼 대조하고 저장된 상태로 답한다. 결제사를 부르지 않는다.
2. 주문마다 **취소 행(`cancellationsOf`)을 먼저 읽어 `seen`을 만들고, 그다음 `byOrder`로** 금액을 계산한다. 반대로 읽으면 그 사이에 생긴 행을 `seen`이 이미 본 것으로 여겨 낡은 금액을 쓴다.
   - **모든 주문을 다 읽은 바로 뒤, 404·409·422를 판정하거나 ticket-svc를 부르기 전에 `approvalRefundOf`를 한 번 더 부른다**(RV-01). 행이 있으면 1과 같은 대조 뒤 저장된 상태로 답한다. 면제·전액 환불·이어 받기 세 갈래가 갈라지기 전이라 한 곳이면 된다. 이 뒤에 커밋된 것은 6·9의 `REPLAYED`가 받는다. 빈틈이 없는 까닭은 ADR-0473 결정 3에 있다.
   - 진 쪽의 답: 같은 승인이면 이긴 쪽이 행만 적었으면 `REFUND_PENDING`, 다 끝냈으면 `REFUNDED`, 마감 뒤 환급이면 `REQUESTED`다. 본문(주문·합계·종류)이 다를 때만 409다.
   - 답의 취소 ID는 이긴 쪽과 같아야 한다. 요청의 주문 차례에서 행이 있는 첫 주문의 첫 행 ID(4의 규칙)이고, 이어 받은 행처럼 4의 ID가 아니면 그 주문에서 글자 차례로 가장 앞인 ID다. 두 쪽이 같은 함수로 고른다.
3. 끝나지 않은 취소 검사에 끝나지 않은 재량 면제 행(`kind === 'DISCRETIONARY_WAIVER'`)도 넣는다. 면제 행은 이어 받지 않고 409다.
4. 주문마다의 취소 ID는 첫 주문이 승인 ID, 나머지는 `approvalCancellationId(승인 ID, 주문 ID)`다. 같은 주문의 둘째 행부터는 `approvalCancellationId(승인 ID, 주문 ID, 항목 열쇠)`다. 값은 UUID 버전 8(SHA-256(`approval-refund:` + 승인 ID + `:` + 주문 ID [+ `:` + 항목 열쇠])의 앞 16바이트)이고 `domain/cancellation.ts`에 둔다.
5. 시스템 잘못·미성년자 환불은 지금처럼 ticket-svc를 먼저 부른다. 입장 시작 뒤·`REFUND_AFTER_CLOSE`는 지금처럼 모든 행을 `REQUESTED`로 두되 `beginApproval`로 한 번에 적는다.
6. `beginApproval`을 부른다. `CHANGED`는 409 `approval-refund-conflict`, `REPLAYED`는 1과 같은 대조 뒤 저장된 상태로 답한다. `nextRefundAtMs`는 지금 + `refundRetryDelayMs(1)`(1분)이다.
7. `CREATED`면 행 차례로 결제 취소를 부른다. `CANCELLED`면 그 행만 `REFUNDED`로 바꾼다. 그 밖의 답이면 같은 주문의 나머지 행은 부르지 않고 다음 주문으로 간다. 상태 쓰기가 실패하거나 0행이면 던지지 않고 그 행을 끝나지 않은 것으로 센다(이미 적혀 있어 실행기가 끝낸다).
8. 답은 모두 `REFUNDED`면 `REFUNDED`, 아니면 `REFUND_PENDING`이다. 답의 취소 ID·금액은 지금과 같다.
9. 보류 취소 이어 받기는 `resumeForApproval` → 결제 취소 → `REFUNDED` 차례다. `REPLAYED`(같은 승인이 먼저 이어 받음)는 1과 같은 대조 뒤 저장된 상태로 답하고 결제사를 부르지 않는다. `CHANGED`(환급 실행기·회차 취소·CS 무효·다른 승인이 먼저 바꿈)는 409다.

#### 5.3 멈추는 자리마다의 동작

| 멈춘 자리 | 지금 | 고친 뒤 |
| --- | --- | --- |
| 티켓 취소 전 | 흔적 없음, 다시 실행 | 같다 |
| 티켓 취소 뒤, 행을 적기 전 | 첫 주문은 다시 됨. 둘째 주문은 새 ID라 '이미 취소'로 409 | 모든 주문이 같은 ID라 다시 된다 |
| 행을 적는 도중 | 결제 취소가 이미 나갔고 일부 행만 남음(A·A4·C) | 전부 되돌아가고 결제 취소 0. 다시 실행하면 처음부터 |
| 행을 적은 뒤, 결제 취소 전 | 없는 자리 | 1분 뒤 실행기가 보낸다. 같은 승인 다시 실행은 `REFUND_PENDING` |
| 결제 취소 요청 중 결과 모름 | 티켓 하나면 이어짐, 둘 이상이면 멈춤(B1·B2) | 같은 ID·금액으로 이어진다. 3시간이 지나면 payment-svc가 조회로 먼저 가른다 |
| 결제 취소 뒤, `REFUNDED`를 적기 전 | 흔적 없음 → 이중 환불(A·A5) | 실행기가 같은 ID로 물어 '끝남'을 받고 `REFUNDED` |
| 같은 승인 동시 실행 | 헛행이 남아 나중에 나감(A3) | 한쪽만 적고 다른 쪽은 언제 겹쳤든 저장된 상태로 답한다(이어 받기도 같다) |
| 다른 승인·팬 취소와 동시 | 남은 금액보다 많이 적을 수 있음 | 늦은 쪽이 409. 돈을 부르지 않음 |
| 결제사 거절·계좌 대기 | 다음 틱에 실행기가 가름 | 같다(1분 뒤) |
| 5회를 다 씀 | 실패 표시와 CS '환급 실패' 건 | 같다 |

#### 5.4 이미 멈춘 행

스테이징·운영에 나간 배포가 없어(ADR-0471 결정 7) 자동으로 고치는 코드를 두지 않는다. 행만 보고 합계로 다시 보내는 것도 안전하지 않다. payment-svc는 끝난 취소 ID에 금액을 보지 않고 '끝남'으로 답하므로, 100,000원만 나간 것을 200,000원이 나간 것으로 적을 수 있다. 개발·데모 데이터가 있으면 새 이미지를 올리기 전에 RB-19 '승인 환불이 옛 방식으로 멈췄거나 겹쳤을 때'의 조회로 찾는다.

#### 5.5 마이그레이션·되돌리기

마이그레이션은 없다. 새 코드가 적은 행은 옛 이미지의 실행기도 그대로 처리하므로 앱만 되돌릴 수 있다(되돌리기 하한 없음, ADR-0467). 다만 되돌린 동안의 새 승인은 다시 옛 결함을 가진다. 교체 중 옛 파드와 새 파드가 같은 승인을 함께 실행하는 몇 분은 막지 못한다. 여러 주문 면제만이 아니라 티켓이 여럿인 주문 하나도 그렇다. 옛 파드는 합계를, 새 파드는 한 장 값을 같은 취소 ID로 보낸다(IR-07, 코드로만 봄. 원장이 막아 결제액을 넘겨 나가지는 않지만 행이 실패로 끝날 수 있다). 롤아웃 동안 승인 환불을 실행하지 않는다.

### 6. 손댈 파일

| 파일 | 고침 | 역할 |
| --- | --- | --- |
| `docs/adr/0473-…`, transfer-refund §7.2·§11, data.md §4 8, RB-19, 이 파일 | 정본 | plan(이 커밋) |
| `services/purchase-svc/test-int/approval-refund-payment.int.test.ts`(새) | R-T54 ①~⑦ | test |
| `services/purchase-svc/test/approval-refund-order.test.ts`(새) | 실행 차례와 ID(단위) | test |
| §8.2의 기존 시험 | 옛 차례를 굳힌 단언과 대역 | test |
| `services/purchase-svc/src/modules/refund/domain/ports.ts` | §5.1 포트, `markApproval` 지움 | impl |
| `…/refund/domain/cancellation.ts` | `approvalCancellationId` | impl |
| `…/refund/adapters/db/drizzle-cancellation.ts` | `beginApproval`·`resumeForApproval`, 넣기 부분 떼기, `markApproval` 지움 | impl |
| `…/refund/application/approval-refund.ts` | §5.2. 머리말 주석도 새 차례로 | impl |
| `…/refund/refund.module.ts`, `…/refund/index.ts`, `services/purchase-svc/src/start.ts` | `approvalWrites` 잇기 | impl |

### 7. 불변식 검사기

**이 경우를 세는 항목이 없다.** P1·P2는 결제의 이중 승인만 보고 환불은 보지 않으며, M4는 정산서끼리만 본다. 이 묶음에서는 R-T54의 모든 시험이 같은 식을 단언한다: 주문마다 `payment.cancelled_amount` = `REFUNDED` 취소 행 `refund_amount` 합 = 시뮬레이터 취소 합.

검사기에 더하는 일은 따로 B등급 묶음으로 넘긴다. v0 검사 뷰의 칸, v1 합본의 기대 SKIPPED 목록, '불변식 17개'를 적은 정본과 시험이 함께 바뀌고, 지금 부하 시험은 승인 환불을 돌리지 않아 바로 얻는 것이 없다. 제안 항목은 P7 '이중 환불'이다.

- 대상: `order_kind = 'TICKET'`이고, 주문 상태가 CONFIRMED·PARTIALLY_REFUNDED·REFUNDED이거나 VOIDED가 아닌 취소 행이 있는 결제. COMPENSATED는 뺀다.
- 위반 ㉮ `payment.cancelled_amount` > VOIDED가 아닌 취소 행 `refund_amount` 합. 행을 먼저 적으므로 기다리는 시간이 필요 없다. `payment_cancel` 합으로 세지 않는다. 계좌 다시 받기에서 돈이 나가지 않은 `CANCELED` 행(`satisfyWithPriorCancel`)이 있어 거짓 위반이 된다.
- 위반 ㉯ 같은 (승인 ID, 주문)에 VOIDED가 아닌 재량 면제 행이 둘 이상.

### 8. 시험 목록

#### 8.1 새 시험

통합 시험 바탕은 §2와 같다. `test-int/cancellation.int.test.ts`가 payment-svc 원본을 gRPC로 띄우는 방법을 쓰고, 결제사 대역 대신 `buildSimulatorApp`(`pg-simulator` 원본)과 `SimulatorPaymentGateway`를 잇는다. 시뮬레이터 결제는 `/sim/authenticate` → `/v1/payments/confirm`으로 만들고 `payment.pg_payment_ref`에 `paymentKey`를 넣는다(`pg = 'SIMULATOR'`). 끊김은 `/sim/faults`의 `{ op: 'cancel', kind: 'drop', applied, times: 1, orderId }`다. 쓰기 실패는 저장소를 감싼 대역이 첫 호출에서 던지게 한다. 구현 전 트리에서는 새 메서드가 없으므로, 감싸는 대역은 `create`와 `beginApproval` 가운데 있는 것을 실패시켜 컴파일 오류가 아니라 **돈 단언으로** 실패하게 쓴다.

| 이름 앞머리 | 단언 | 잡아야 할 틀린 구현 | 기준 트리 |
| --- | --- | --- | --- |
| `R-T54 ① 세부 1 행 쓰기가 실패하면 결제 취소가 0건이고 다시 실행하면 주문마다 한 번이다 [ASVS v5.0.0-2.3.3]` | 실패 뒤 시뮬레이터 취소 0·`payment_cancel` 0·`order_cancellation` 0·`approval_refund` 0. 다시 실행 뒤 첫 100,000 한 번, 둘째 50,000 한 번 | 결제 취소를 먼저 부름 | 실패 |
| `R-T54 ① 세부 2 둘째 주문의 행을 넣다 실패해도 첫 주문의 행이 남지 않는다` | 둘째 주문 몫의 취소 ID(§5.2 4)를 가진 행을 상관없는 셋째 주문에 미리 넣어 기본 키로 실패시킨다. 첫 주문 행 0·주문 사건 0·Outbox 0 | 행마다 따로 커밋 | 실패 |
| `R-T54 ② 세부 1 결제 취소 뒤 상태 쓰기가 실패해도 같은 승인은 결제사를 부르지 않고 실행기가 끝낸다 [ASVS v5.0.0-2.3.4]` | 첫 답 `REFUND_PENDING`, 다시 실행 때 시뮬레이터 요청 수 그대로, 1분 뒤 틱 후 모두 `REFUNDED`, 취소 합 150,000 | 다시 실행이 새 ID로 부름 | 실패 |
| `R-T54 ② 세부 2 행을 적은 직후 멈추면 1분 전에는 집지 않고 1분에 실행기가 보낸다` | 결제 포트가 답하지 않고 던지는 대역으로 행만 남김. +59,999ms 틱 0건, +60,000ms 틱 뒤 `REFUNDED` | 다음 시각을 비움, `REQUESTED`로 적음 | 실패 |
| `R-T54 ③ 같은 승인을 동시에 두 번 실행해도 행과 돈이 하나다` | 20회 되풀이. 주문마다 행 1, 틱 뒤 취소 합 150,000, 두 답의 취소 ID·금액이 같음 | `approval_refund`에 `DO UPDATE`, 잠금 없음 | 실패 |
| `R-T54 ④ 세부 1 처리 전 끊김`, `세부 2 처리 뒤 끊김` | 첫 답 `REFUND_PENDING`. +1분 틱 뒤 두 행 `REFUNDED`(실행기가 앞 행을 먼저 집는 차례. 정본은 뒤 행을 먼저 집으면 그 1분 뒤 틱까지 허용한다)·`refund_failed_at` 빔, 취소 [100,000, 100,000], 원장 누적 200,000·`CANCELED`, 주문 `REFUNDED` | 합계로 한 번 보냄 | 실패 |
| `R-T54 ④ 세부 3 앞 행을 모르면 같은 주문의 뒤 행을 부르지 않고 다른 주문은 부른다` | 요청 안의 결제 취소 호출 목록 | 모두 부름, 전부 멈춤 | 실패 |
| `R-T54 ⑤ 이어 받다 멈춘 보류 취소는 회차 취소가 다른 금액으로 바꾸지 못한다` | `convert`가 `NOT_REQUESTED`, 행 70,000, 틱 뒤 `REFUNDED`·취소 70,000. 앞서 무효로 끝낸 행이면 409·결제 취소 0 | 결제 취소 뒤 상태를 바꿈 | 실패 |
| `R-T54 ⑥ 끝나지 않은 면제가 있으면 다른 승인은 409이고, 끝난 뒤에는 줄어든 잔액 안에서만 된다` | 행만 남긴 뒤 다른 승인 50,000은 409·결제 취소 0. 틱 뒤 60,000은 422, 50,000은 200 | 면제 행을 검사에서 뺌 | 실패 |
| `R-T54 ⑦ 같은 주문의 다른 승인 둘이 겨루면 하나만 실행된다` | 80,000원 면제 둘 동시, 20회. 행 1·취소 80,000·하나는 409 | `seen`을 보지 않음, `byOrder`를 먼저 읽음 | 실패 |
| `R-T54 단위 ① 결제 취소는 행을 모두 적은 뒤에 부르고 값은 행의 ID·금액이다`(새 단위 파일) | 호출 기록 차례 `cancellationsOf` → `byOrder` → `beginApproval` → `payments.cancel`…, 각 호출의 ID·금액 = 행 | 차례·값 | 실패 |
| `R-T54 단위 ② 취소 ID는 승인·주문·항목에서 정해지고 첫 주문 첫 행은 승인 ID다` | 고정 입력의 기대값을 시험이 `createHash`로 따로 계산, 버전 8, 주문·항목이 다르면 다름 | 무작위 | 실패 |
| `R-T54 단위 ③ 쓰기 연결이 없으면 티켓·결제 호출 없이 409다` | 호출 0 | 연결 없이 결제 취소 | 실패 |
| `R-T54 ③ 세부 2 읽는 도중 같은 승인이 먼저 적어도 진 쪽은 저장된 상태로 답한다`(RV-01, 통합) | 종류 셋(면제·시스템 잘못 환불·이어 받기) × 끼어드는 자리 둘(첫 `approvalRefundOf`가 빈 답을 준 직후, `cancellationsOf` 직후) × 이긴 쪽 둘(행만 적고 멈춤, 끝까지 감) = 12경우. 진 쪽 답은 `REFUND_PENDING` 또는 `REFUNDED`이고 취소 ID·금액이 이긴 쪽 행과 같음. 실행기 틱 뒤 결제사 취소는 행마다 한 번 | 승인의 행을 맨 앞에서만 봄, 판정 뒤에 다시 봄 | 시험 담당이 확인 |
| `R-T54 ③ 세부 3 같은 승인의 이어 받기 둘이 읽기를 마친 뒤 겨루면 둘 다 저장된 상태로 답한다`(RV-01, 통합) | 두 답의 취소 ID·70,000원이 같고 409 없음, `approval_refund` 1행, 결제사 취소 70,000 한 번 | 이어 받기의 진 쪽을 `CHANGED`로 답함 | 시험 담당이 확인 |
| `R-T54 ⑤ 세부 4 이상 표시된 보류 취소도 이어 받는다`(RV-02, 통합) | `entry_recorded_at`이 있고 `refund_due_at`이 빈 70,000원 행. 상태 쓰기 실패 뒤 `REFUND_PENDING`, 1분 뒤 실행기가 `REFUNDED`, 결제사 취소 70,000 한 번 | `claimDue` 조건을 옮겨 적음 | 시험 담당이 확인 |
| `R-T54 단위 ③ 세부 2 운영 조립이 approvalWrites에 writes와 같은 저장소를 넘긴다`(RV-03, 단위) | `src/start.ts`의 환불 조립을 글로 본다. 선례는 `test/consumers.test.ts` `P-T39 ② PRF-175 S-04` | `start.ts`에서 빠뜨림 | 실패 |

동시 실행 시험은 고정 대기를 쓰지 않는다. 결제 포트나 `byOrder`를 감싼 문으로 두 실행이 모두 읽기를 마친 것을 기다린 뒤 풀어 준다.

#### 8.2 고칠 기존 시험

결함이나 옛 차례를 굳힌 단언이다. 정본이 바뀐 자리만 고치고 나머지 단언은 그대로 둔다.

| 파일 | 고침 |
| --- | --- |
| `test-int/approval-refund.int.test.ts` | R-T26 ①의 `cause: 'T24'` → 승인 실행이 T22, 환급 완료(`system:cancellation-refund`)가 T23. 조립에 `approvalWrites`. '입장 시작 뒤' 시험에 마감 뒤 환급(`REQUESTED`) 행의 `deduction_bp`·`deduction_amount`가 0이라는 단언을 더함(시험 리뷰 참고 1, 공제 0원의 정본은 §7.2 '실행') |
| `test-int/prf175fix-approval-refund.int.test.ts` | FX-04 세부 3 결제 취소 `15,000` 하나 → `10,000`·`5,000` 둘. FX-13 세부 2 `190,000` 하나 → `90,000`·`100,000` 둘. 조립에 `approvalWrites` |
| `test-int/cancellation.int.test.ts` | IR-11 두 시험의 조립. `REFUNDED` 전이 실패 뒤 `dueRefunds`는 1분 뒤 시각으로 부른다 |
| `test/approval-refund-review-fix.test.ts`, `test/approval-refund-http.test.ts` | 대역에 `approvalWrites`. IR-10 CONFLICT는 `CHANGED`로 |

### 9. 차례·명령·남은 위험

```bash
corepack pnpm install --frozen-lockfile --prefer-offline
corepack pnpm exec turbo run build --filter=@peaket/purchase-svc^... --filter=@peaket/payment-svc^... --filter=@peaket/pg-simulator
corepack pnpm --filter @peaket/purchase-svc test test/approval-refund-order.test.ts test/approval-refund-http.test.ts test/approval-refund-review-fix.test.ts
# Docker 잠금을 잡고
corepack pnpm --filter @peaket/purchase-svc test:integration test-int/approval-refund-payment.int.test.ts test-int/approval-refund.int.test.ts test-int/prf175fix-approval-refund.int.test.ts test-int/cancellation.int.test.ts
corepack pnpm exec turbo run typecheck --filter=@peaket/purchase-svc --filter=@peaket/ops-svc --filter=@peaket/payment-svc
corepack pnpm lint
```

합치기 전에는 purchase-svc 통합 시험 전체와, purchase-svc 원본을 띄우는 ops-svc 통합 시험을 돌린다(CLAUDE.md).

- **티켓만 취소되고 멈춘 승인**: 행을 적기 전에 멈추면 환급이 없는 채로 '승인 업무 실행 실패' 건이 열린다. 사람이 다시 실행하면 이어진다. 지금과 같은 위험이고 돈이 더 나가지는 않는다. 그사이 다른 면제가 끼면 첫 실행은 409, 같은 승인의 다시 실행은 금액이 달라 422다. 새 시스템 잘못 환불을 올려도 취소 ID가 달라 ticket-svc가 '이미 취소'로 답하므로 409다. 나머지 돈은 **재량 면제로만** 돌려줄 수 있다(IR-04, 재현함).
- **ops-svc의 5초 상한과 나이를 보지 않는 재실행**: 그대로 둔다. 고친 뒤에는 겹쳐도 해가 없다. 다만 주문이 많은 승인은 처음에 실패로 보였다가 다시 실행하면 끝난다. 정리 목록감이다.
- **금액 다름·잔액 없음을 '결과 모름'으로 읽는 어댑터**: payment-svc의 `INVALID_ARGUMENT`·`FAILED_PRECONDITION`이 바로 실패로 가지 않고 5번 다시 한다. 이 고침 뒤 승인 환불에서는 생기지 않는다. 모든 취소 경로에 걸쳐 있어 손대지 않고 적기만 한다.
- **부분 취소 여러 건**: 전액 환불을 표마다 나눠 보내는 것은 소유자 결정 2026-12-16 "표별로 나눠 보내기"로 받아들였다(주문마다 최대 4건). 앞 건이 계속 모름이면 뒤 건이 10분을 기다린다. 앞뒤 건이 함께 3시간을 넘기면 잔액으로 가르지 못해 CS로 간다. 팬이 표를 둘 취소할 때와 같은 지금 규칙이다.
- **미성년자 계약 취소가 입장 시작 순간에 겹침**(시험 리뷰 참고 6): 같은 승인이 겹치고 이긴 쪽은 입장 시작 직전, 진 쪽은 직후의 시각을 보면 진 쪽은 저장된 상태가 아니라 409 `minor-contract-entry-started`다. 그 순간에 겹칠 때뿐이고 돈은 한 번만 나간다. 고치지 않는다.
- **결제 취소 중의 CS 무효**(IR-05, 재현함): 요청이 결제 취소를 부르는 사이 CS가 그 행을 무효로 끝내면 돈은 나가고 행은 `VOIDED`다. 환급 실행기라면 SEV1 `cancellation-refunded-after-void`를 남기는데 이 길은 기록 없이 `REFUND_PENDING`으로 답한다. 이상 표시 건은 환급과 무효 가운데 하나만 고르므로 함께 오기 어렵다. 예전 차례에도 있던 틈이다.
- **주문 ID와 취소 ID의 대문자**: 주문 ID는 구현이 소문자로 맞춘다. 정본·시험에 없이 더한 것이고 부작용은 찾지 못했다. 취소 ID는 맞추지 않아, 대문자로 오면 행을 찾고도 409다(IR-06, 재현함). ops-svc는 DB에서 읽은 소문자를 보내므로 지금 경로에서는 나지 않는다. 돈은 나가지 않는다.
- **교체 중의 옛 파드**(IR-07): §5.5. 롤아웃 동안 승인 환불을 실행하지 않는 것으로 막는다.
- **가상계좌 표 둘의 덜 준 환불**(IR-02): §4. 이 묶음이 배포돼도 남는다.

### 10. 시험 리뷰 반영

RV-01은 리뷰가 확인한 방식대로 §5.2 2·9에 넣고 진 쪽의 답과 취소 ID 고르는 법을 정했다. RV-01~RV-03의 시험은 §8.1에, 참고 1은 §8.2에, 참고 2는 정본 R-T54 ④에 넣었다. 참고 3·4는 이 묶음 전부터 있던 틈이라 범위에 넣지 않는다. 시험이 더해진 뒤 리뷰 담당의 다시 보기가 남았다.

### 11. 구현 리뷰 반영(IR-01·IR-03)

#### 11.1 이상 표시된 남의 행 이어 받기(IR-01)

**결정**: 이상 표시된 행(`entry_recorded_at` 있음)은 다른 승인의 것이어도, 취소 하나를 지정한 승인이 이어 받는다. 행의 `approval_id`는 **남긴다**. 까닭은 ADR-0473 결정 7에 있다. 아래에서 A는 행을 만든 승인, B는 CS 건의 승인이다.

| 따진 것 | B로 바꾸면 | A로 남기면(고름) |
| --- | --- | --- |
| B 다시 실행 | 행을 찾아 저장된 상태로 답함 | `approval_refund.cancellation_id`로 찾아 같은 답 |
| A 다시 실행 | 행을 잃어 409. 돈이 나간 승인이 실패로 보임 | 지금처럼 저장된 상태로 답함 |
| A의 `approval_refund` 상태 | 맞출 행이 없어 `REQUESTED`에 멈춤 | B의 환급이 끝나면 함께 `REFUNDED` |
| 감사 | 누가 만든 취소인지 행에서 사라짐 | 행은 A, B의 기록은 `approval_refund`에 남음 |
| 값 | 조건 한 줄 | 승인의 행 찾기 두 곳과 상태 맞추기 한 문장 |

바꿀 곳은 `drizzle-cancellation.ts`뿐이고 마이그레이션은 없다.

1. `resumeForApproval`의 조건: `approval_id`가 비었거나 같거나, **`cancellations`가 하나이고 `entry_recorded_at`이 있을 때**. 여럿이면 남의 행을 받지 않는다(`approval_refund`가 행 하나만 가리킬 수 있다). 쓰는 값은 `approval_id = coalesce(approval_id, B)`다.
2. 같은 트랜잭션에서 A의 `approval_refund` 상태도 맞춘다. `updateStatus`의 맞추기 문장을 비공개 함수로 떼어 함께 쓴다.
3. `approvalRefundOf`와 `#claimApproval`의 `REPLAYED`: 행은 `approval_id = 승인` 또는 `id = (그 승인의 approval_refund.cancellation_id)`다. 돌려주는 `kind`는 행이 아니라 **그 승인의 `approval_refund.kind`**다(없는 옛 자료만 행의 값). 행의 종류는 A의 것이라, 그대로 쓰면 A가 미성년자 취소일 때 B의 다시 실행이 '종류 다름' 409가 된다.
4. 상태 맞추기: 대상은 `approval_id`가 그 행의 승인이거나, `order_id`가 그 행의 주문이고 `cancellation_id`가 그 행인 `approval_refund`다. `order_id` 조건은 이미 있는 색인(`approval_refund_order_idx`)을 타게 하려는 것이다. 이 문장은 팬 취소·일괄 환불에서도 돈다. 상태를 셀 행도 3과 같은 뜻으로 고른다.

돈이 나가는 길은 늘지 않는다. 결제 취소의 ID와 금액은 행의 값이고, 행은 하나다.

| 멈추거나 겹치는 자리 | 나가는 돈 | 답과 기록 |
| --- | --- | --- |
| B가 적기 전에 멈춤 | 0 | 행은 `REQUESTED`·이상 표시 그대로. B를 다시 실행하면 처음부터 |
| B가 적은 뒤, 결제 취소 전·중·뒤에 멈춤 | 한 번 | 1분 뒤 실행기가 행의 ID로 끝낸다. `REFUND_PENDING`은 입장 기록을 다시 보지 않는다 |
| B 둘이 겹침 | 한 번 | 진 쪽은 `REPLAYED`로 저장된 상태 |
| B와 A의 다시 실행이 겹침 | 한 번 | A는 행이 있어 저장된 상태로만 답하고 결제사를 부르지 않는다 |
| B와 또 다른 승인 C가 겹침 | 한 번 | 주문 행 잠금 뒤 행이 `REQUESTED`가 아니라 진 쪽은 409, 그 `approval_refund`도 되돌린다 |
| B와 환급 실행기 | 한 번 | 이상 표시된 `REQUESTED`는 실행기가 집지 않고, B가 바꾼 뒤에는 같은 ID다 |
| B와 회차 취소 전환 | 한 번 | 먼저 바꾼 쪽만. B가 지면 409, 전환이 지면 `NOT_REQUESTED` |
| B보다 먼저 CS 무효 | 0 | `VOIDED`라 409 |
| B가 결제 취소 중 CS 무효 | 한 번 | §9 IR-05와 같은 틈 |
| A의 티켓 둘 가운데 하나만 이상 표시 | 행마다 한 번 | B는 지정한 행만. 다른 행은 마감 뒤 실행기가 끝내고, A는 둘 다 끝나야 `REFUNDED` |

#### 11.2 티켓 없는 닫힌 주문(IR-03)

**정본과 맞는가**: 맞다. 마감을 기다리는 까닭은 취소한 뒤 들어왔는지를 가리는 것이다(transfer-refund §3.1·§5, ADR-0051 결정 13). 티켓이 없으면 들어올 수 없다. 닫힌 주문의 항목은 원래 항목 열쇠로 환급한다(ADR-0423 결정 2). 정본에 이 경우가 없어 §7.2 ①에 적었다.

`approval-refund.ts`만 고친다. 재량 면제가 아닌 실행에서 남은 금액이 있는 항목을 티켓 ID의 유무로 가른다.

- 모두 없음: 입장 시작을 보지 않고 `REFUND_PENDING`으로 적어 바로 보낸다. ticket-svc는 지금처럼 부르지 않는다. 미성년자 계약 취소의 입장 시작 409는 그대로다.
- 모두 있음: 지금 그대로다.
- 섞임: ticket-svc·행 쓰기 전에 409다. ops-svc는 여러 주문을 재량 면제에만 받고 한 주문은 한꺼번에 발권되므로 지금 경로에서는 나지 않는다. 기다리게 두면 티켓 없는 행이 조용히 멈추므로 거절한다.

이미 `REQUESTED`로 멈춘 행을 고치는 코드는 두지 않는다(§5.4와 같은 까닭, 나간 배포 없음).

#### 11.3 시험

| 시험 | 단언 | 잡아야 할 틀린 구현 |
| --- | --- | --- |
| **고침** `R-T54 ⑤ 세부 3` | 이름의 '다른 승인이 입장 시작 뒤 만든 보류 취소'를 '다른 승인이 만들고 **이상 표시가 없는** 보류 취소'로 좁힌다. 값(409, 결제사 취소 0, 행 `REQUESTED`·처음 승인 ID)은 그대로 두고 진 승인의 `approval_refund` 0행을 더한다 | 남의 행을 모두 이어 받음 |
| `R-T54 ⑧ 세부 1` 이상 표시된 남의 행(통합) | 씨앗은 A의 실제 실행과 `markEntryRecorded`로 만든다. B가 취소 ID로 실행 → `REFUNDED`·취소 ID는 A의 행. 결제사 [100,000], 행의 승인 ID는 A, `approval_refund` 두 줄 모두 `REFUNDED` 100,000 | `approval_id` 조건 그대로, 승인 ID를 B로 바꿈, 상태 맞추기가 한쪽만 |
| `R-T54 ⑧ 세부 2` 다시 실행(통합) | 상태 쓰기를 실패시켜 `REFUND_PENDING`일 때와 1분 뒤 실행기가 끝낸 때에, 새 `ApprovalRefunds`로 A와 B를 다시 실행. 둘 다 그때의 저장된 상태와 같은 취소 ID·금액, 결제사 요청 수 그대로. 행의 종류를 `MINOR_CONTRACT_CANCEL`로 바꾼 씨앗에서도 B는 409가 아님 | B의 행을 `approval_id`로만 찾음, 종류를 행에서 읽음 |
| `R-T54 ⑧ 세부 3` 겨룸(통합) | 읽기를 마친 뒤 풀어 주는 문으로 ㉮ B 둘: 둘 다 저장된 상태 ㉯ B와 C: 하나는 409이고 그 `approval_refund` 0행 ㉰ 전환이 먼저: B 409, B의 `approval_refund` 0행·결제 취소 0. ㉮㉯는 결제사 [100,000] | 겹침을 `CHANGED`로 답함, 진 쪽의 승인 기록이 남음 |
| `R-T54 ⑧ 세부 4` 티켓 둘 가운데 하나만 이상 표시(통합) | B 뒤 결제사 [100,000], 다른 행 `REQUESTED`, A `REQUESTED`·B `REFUNDED`. 마감 뒤 틱 후 결제사 둘, A `REFUNDED`. 주문 ID로 두 행을 함께 이어 받으려는 승인은 409 | 남의 행을 여럿 받음, A의 상태를 한 행만 보고 정함 |
| `R-T54 ⑨ 세부 1` 닫힌 주문(통합) | `FAILED`·`EXPIRED` 각각 입장 시작 뒤 → 바로 `REFUNDED`, 결제사 [10,000], 티켓 호출 0. 결제사가 끊으면 `REFUND_PENDING`이고 1분 뒤 틱에 `REFUNDED` | 마감을 기다림 |
| `R-T54 ⑨ 세부 2` 갈래(단위) | 티켓 있는 항목만이면 `REQUESTED`, 섞이면 409이고 티켓·쓰기·결제 호출 0, 닫힌 주문의 미성년자 취소는 입장 시작 뒤 409 | 시작 시각을 아예 보지 않음, 섞인 승인을 기다리게 함 |

차례: 시험 고침 → 시험 리뷰 담당의 다시 보기 → 구현 고침 → 구현 리뷰 담당이 고친 곳만 다시 보기. 마지막에 purchase-svc 통합 시험 전체를 다시 돌린다.

## 실패 확인

시험 담당 `refund-1216-test`, 2026-12-16, `origin/develop`(ca0a90bff)에 다시 얹은 작업 폴더. 돈의 정답은 결제사 시뮬레이터가 실제로 처리한 취소 목록(`GET /v1/payments/{paymentKey}`의 `cancels`)이고, 시험마다 끝에 주문마다 원장 누적 취소액 = `REFUNDED` 행 합 = 결제사 취소 합을 본다.

### 기준 트리(구현 전)

단위 세 파일은 51개 중 22개, 통합 네 파일은 135개 중 46개 실패한다(시험 리뷰 반영 뒤. 처음에는 50개 중 21개, 121개 중 32개). 타입 검사는 통과한다(새 포트 이름을 시험이 가져오지 않는다). 실패는 모두 컴파일 오류가 아니라 돈·상태 단언이다.

| 시험 | 기준 트리에서 나온 값 |
| --- | --- |
| ① 세부 1 쓰기 실패 뒤 다시, ② 세부 1 상태 쓰기 실패 뒤 다시, ② 세부 2 마지막 답을 받고 적기 전에 멈춤 | 둘째 주문의 결제사 취소 [50,000, 50,000] |
| ① 세부 2 둘째 행 실패 | 실패해야 할 실행이 끝나 결제사 취소 100,000 둘 |
| ① 세부 3, ⑥ 다른 승인 ID | 결제사 취소 [50,000, 50,000] |
| ② 세부 2 첫 호출 앞·뒤, 두 호출 사이에 멈춤 | 같은 승인 다시 실행이 결제사를 다시 부르고 `REFUNDED`(적힌 행이 없어서다) |
| ③ 같은 승인 동시 | 1회째 실행기 뒤 둘째 주문 [50,000, 50,000] |
| ④ 세부 1 / 세부 2 | 결제사 취소 [] / [200,000] 한 번. 행은 끝나지 않음 |
| ④ 세부 3·4·5 | 합계 180,000원·200,000원 하나로 부름 |
| ⑤ 세부 1 / 세부 2·3 | 회차 취소가 `CONVERTED` / 409인데 70,000원(세부 3은 100,000원)이 나감 |
| ⑦ 세부 1·2·4 / 세부 3 | 행이 둘이거나 답이 둘 다 성공 / 409인데 100,000원·200,000원이 나감 |
| 정상 세부 1·2·4 | 주문 사건이 T24 하나, 합계 180,000원 하나(정본이 바뀐 자리) |
| 정상 세부 3(면제의 금액·사건·응답) | 통과. 바뀌면 안 되는 것을 지키는 회귀다 |

### 맞는 임시 구현과 틀린 구현

§5대로 만든 임시 구현에서 단위 50개, 새 통합 29개, 기존 통합 세 파일이 모두 통과했다(`cancellation.int`의 M47 하나는 첫 실행에서 Redis 100ms 마감을 넘겼다가 다시 돌려 53개 모두 통과. 이 묶음과 닿지 않는 자리다). 임시 구현은 되돌렸다. 거기에 하나씩 넣은 틀린 구현은 모두 잡힌다.

| 틀린 구현 | 통합에서 실패한 시험 | 단위 |
| --- | --- | --- |
| 결제 취소를 먼저 부름 | ① 1·2·3, ② 2, ④ 1·2·3·5, ⑥, ⑦ 1·3 | 10개 |
| 행마다 따로 커밋 | ① 2, ③, ④, ⑦ 등 14개 | - |
| 둘째 주문 ID를 무작위로 | ① 2, ④ 3 | ② 1·2 |
| 첫 재시도 시각을 비움 | ② 2 네 자리 | ① 2 |
| `approval_refund`를 `DO UPDATE` | ③ | - |
| 주문 잠금 없음 | ⑦ 1 | - |
| 주문 잠금을 ID 차례로 하지 않음 | ⑦ 4(교착) | - |
| 합계로 한 번 보냄 | ④ 1~5, 정상 2·4 | ① 1·3 |
| 모른 뒤 같은 주문의 뒤 행도 부름 / 전부 멈춤 | ④ 3·5 / ④ 3 | ① 3 |
| 이어 받기에서 결제 취소 먼저 | ⑤ 1(멈춤)·2·3 | ① 6 |
| 끝나지 않은 면제를 검사에서 뺌 | ⑥ | ① 7 |
| `seen`을 보지 않음 | ⑦ 1·3 | - |
| `byOrder`를 먼저 읽음 | ⑦ 2 | ① 1 |
| 상태 쓰기 실패를 던짐 / 0행을 끝난 것으로 셈 | ② 1 / ② 1, IR-11 | - / IR-11 |
| 이어 받기에서 다른 승인 ID / 상태·금액을 보지 않음 | ⑤ 3 / ⑤ 2 | - |

### 시험 리뷰 반영(RV-01~RV-03, 참고 1)

같은 담당, 바탕 `5415d7738`. 새 §5.2대로 만든 임시 구현(읽은 뒤 판정 전에 승인의 행을 한 번 더 읽음)에서 단위 51개·통합 네 파일 135개가 모두 통과했다. 앞서 있던 시험은 하나도 고치지 않고 그대로 통과했다. 임시 구현과 틀린 구현은 되돌렸다.

| 더한 시험 | 기준 트리에서 나온 값 |
| --- | --- |
| ③ 세부 2(12경우) | 이긴 쪽이 멈춘 여섯은 진 쪽이 결제사를 1~2번 부르고 `REFUNDED`(적힌 행이 없어서다). 이긴 쪽이 끝낸 여섯은 면제 422 하나와 요청 한 번 더 하나, 시스템 잘못 환불·이어 받기 409 넷 |
| ③ 세부 3(20회) | 1회째 결제사 요청이 2건. 구현 전에는 이어 받기 쓰기가 없어 두 실행이 모두 결제사를 부른다 |
| ⑤ 세부 4 | 오류로 끝나고 70,000원이 나갔는데 행은 실행기 뒤에도 `REQUESTED` |
| 단위 ③ 세부 2 | `start.ts` 환불 조립에 `approvalWrites`가 없음 |
| `approval-refund.int` '입장 시작 뒤'의 공제 0·전액 | 통과. 지금도 맞는 값을 지키는 회귀다 |

| 틀린 구현 | 실패한 시험 |
| --- | --- |
| `resumeForApproval`에 `claimDue`의 `entry_recorded_at` 조건을 옮김(RV-02, 늘 409) | ⑤ 세부 4 하나 |
| `start.ts`에서 `approvalWrites`를 빠뜨림(RV-03) | 단위 ③ 세부 2 하나 |
| 이어 받기의 진 쪽을 `CHANGED`로 답함 | ③ 세부 3 하나 |
| 승인의 행을 맨 앞에서만 봄(RV-01의 옛 설계) | ③ 세부 2의 열하나. 남은 하나(이어 받기, 취소 행을 읽은 직후 이긴 쪽이 멈춤)는 쓰는 트랜잭션의 `REPLAYED`가 받아 옛 설계에서도 맞다. 리뷰가 본 것과 같다 |
| 판정이 끝난 뒤에 다시 봄 | ③ 세부 2의 같은 열하나 |

### 계획보다 더한 시험

- ② 세부 2의 멈춤 자리를 넷으로 나눴다: 커밋 뒤 첫 호출 전, 첫 답을 받고 적기 전, 두 호출 사이, 마지막 답을 받고 적기 전. 던지지 않고 영영 돌아오지 않게 해 프로세스가 죽은 것과 같게 한다.
- ① 세부 3(다른 승인 ID), ④ 세부 4(이미 일부를 환급해 잔액이 남은 주문), ④ 세부 5(결제사 거절), ⑤ 세부 3(남의 승인 ID가 달린 보류 취소), ⑦ 세부 2(두 조회 사이), ⑦ 세부 3(회차 취소·팬 취소가 먼저 씀), ⑦ 세부 4(주문 차례가 반대인 두 승인), 정상 세부 1~4.

### 고친 기존 단언

| 파일 | 바꾼 것과 까닭 |
| --- | --- |
| `test-int/approval-refund.int.test.ts` | R-T26 ① 승인 실행의 사건 `T24` 한 줄만 보던 것을 사건 전체 `T22`(승인 실행) → `T23`(환급 완료)으로. 행을 먼저 적어서다 |
| `test-int/prf175fix-approval-refund.int.test.ts` | FX-04 세부 3 결제 취소 15,000 하나 → 10,000·5,000 둘이고 ID가 행 ID와 같음, 다시 실행 뒤 호출 수 1 → 2(늘지 않음). FX-13 세부 2 190,000 → 90,000·100,000과 그 이름 |
| `test-int/cancellation.int.test.ts` | IR-11 실행기가 바로 집는다는 단언을 59,999ms에는 집지 않고 60,000ms에 집는 것으로. 조립에 `approvalWrites` |
| `test/approval-refund-review-fix.test.ts` | IR-10 `CONFLICT` → `CHANGED`이고 409 종류와 결제 취소 0건을 더 봄. IR-11 두 시험은 `REFUND_PENDING` 옮기기가 `resumeForApproval`로 간 것. **계획 §8.2에 없던 것**: IR-21 다시 실행의 결제 취소 1건 → 10,000 둘(티켓 둘이 행마다 하나) |
| `test/approval-refund-http.test.ts` | 대역에 `approvalWrites`. 포트가 공제를 받지 않으므로 대역의 `deductionAmount: 0` 네 곳을 지우고, 실제 DB의 공제 0원을 새 통합 시험 정상 세부 3·4가 본다 |

## 시험 결과

구현 담당 `refund-1216-impl`, 2026-12-16, `origin/develop`(56f5df580)에 다시 얹은 작업 폴더. 다시 얹어 시험 고정 커밋은 `2b2e90762`에서 `f04b4e8ef`로 바뀌었고 시험 파일은 고치지 않았다.

| 확인 | 결과 |
| --- | --- |
| 고정 시험 | 단위 세 파일 51개, 통합 네 파일 135개 모두 통과 |
| purchase-svc 타입 검사·단위 전체 | 통과, 201파일 4,839개 |
| purchase-svc 통합 전체 | 2,277개 중 2,273 통과·2 건너뜀·2 실패. 실패 둘은 혼자 다시 돌려 세 번 모두 통과(아래) |
| ops-svc 타입 검사·통합 전체 | 타입 검사 통과. 통합 97파일 중 94 통과, 나머지 세 파일은 혼자 다시 돌려 11개 모두 통과(아래) |
| invariant-checker | 25개 통과 |
| `pnpm lint`, `migration-check`(check·n1·roles) | 통과. 마이그레이션 파일은 없다 |

통합 전체에서 실패한 시험은 이 묶음과 닿지 않는다.

| 시험 | 나온 값 | 원인 |
| --- | --- | --- |
| `schema-registry-down` ST-T16 ② | 회차 키의 Outbox 행이 1이 아니라 2 | 시험이 토픽을 가리지 않고 센다. 1초마다 도는 판매 상태 판정이 같은 키로 `trade.seats` 사건을 쓰므로 주문까지 몇 초 걸리면 함께 세어진다. 조회를 늦춘 임시 시험에서 `trade.orders`는 줄곧 1이고 `trade.seats`만 5초마다 하나쯤 늘었다(임시 시험은 지웠다) |
| `identity-grpc` PT35 다시 묻기 | 데드라인이 허용 20ms를 10ms 넘음 | 시험이 시작 시각을 클라이언트를 만들기 전에 재서, 몰릴 때 만드는 시간이 허용치를 넘는다 |
| ops-svc `bot-sample-e2e` ⑬·⑪·⑫, F112M ⑦ | ⑬·F112M ⑦은 시간 초과, ⑪은 회차 D의 줄이 없음 | 회차 D의 자료는 ⑬이 보낸다. ⑬이 작업자 시작을 30초 안에 못 보고 끝나 ⑪에 D가 없고, ⑫는 ⑪의 결과를 쓴다 |
| ops-svc `notification-deliveries-core`·`payout-notice-flow` | 불러오기 실패 | `@peaket/search-normalize`를 빌드하지 않은 작업 폴더였다. 빌드한 뒤 통과(타입 검사도 같다) |

설계와 다르게 한 것은 하나다. 주문 ID를 소문자로 맞춘 뒤 쓴다. DB는 소문자로 답하므로, 대문자로 온 주문 ID를 그대로 두면 `seen`과 잠근 주문이 맞지 않아 티켓만 취소된 채 늘 409가 된다. 시험은 없다.

## 리뷰

### 시험 리뷰

리뷰 담당 `refund-1216-review`, 2026-12-16, 대상 `684e5c1f7..b62624bd1`.

**판정: 고침 필요 3(RV-01~RV-03).** 아직 시험을 고정하지 않는다. 이번에 만든 끼어듦에서 돈이 두 번 나가거나 덜 나가는 길은 찾지 못했다. 남은 셋은 돈이 나갔는데 승인이 실패로 남는 길 하나와, 환불이 통째로 막혀도 시험이 모르는 자리 둘이다.

확인은 작업 폴더를 고치지 않고 `b62624bd1`을 임시 폴더에 복사해 했다. 기준 실패(단위 50개 중 21개)를 다시 보았고, §5대로 따로 쓴 임시 구현에서 단위 50개와 통합 네 파일 121개가 모두 통과했다. 거기에 틀린 구현과 끼어듦을 넣었다.

#### 고침 필요

| ID | 정도 | 무엇이 문제인가 | 고칠 것 |
| --- | --- | --- | --- |
| RV-01 | 높음 | **같은 승인이 겹쳤을 때 진 쪽이 저장된 상태가 아니라 409·422로 답하는 틈이 설계에 남아 있다.** §5.2는 승인의 행을 맨 앞에서 한 번만 본다. 진 쪽이 '행 없음'을 본 뒤 주문·취소 행을 다 읽기 전에 이긴 쪽이 커밋하면, 진 쪽은 이긴 쪽의 행을 남의 취소로 본다. 계획대로 만든 구현에서 열두 경우 중 열하나가 틀렸다: 면제 409·422, 시스템 잘못 환불 409, 보류 취소 이어 받기 409. 돈은 한 번만 나간다. 그러나 ops-svc는 409·422를 실패로 적고 '승인 업무 실행 실패' 건을 연다(`approval-lifecycle.ts` `#runExecution`). 나간 돈이 실패로 보여 CS가 손으로 또 돌려줄 수 있다(§3의 2번과 같은 위험). 정본 §7.2 ① '같은 승인의 행이 이미 있으면 그 행으로 답한다', ADR-0473 결정 3과도 다르다. ③ 시험은 두 실행이 모두 읽기를 마친 뒤 풀어 주어 이 틈을 지나지 않고, 면제만 본다. 이어 받기의 `REPLAYED`는 어느 시험도 보지 않는다(진 쪽을 `CHANGED`로 답하게 해도 121개 모두 통과) | `Fix-By: plan, test`. 계획 §5.2: 취소 행과 금액을 다 읽은 뒤 **승인의 행을 한 번 더 읽고**, 있으면 1번과 같은 대조 뒤 저장된 상태로 답한다(그 뒤의 커밋은 `beginApproval`·`resumeForApproval`의 `REPLAYED`가 받는다). 이렇게 고친 임시 구현에서 열두 경우가 모두 맞고 새 통합 29개도 그대로 통과했다. 시험: `R-T54 ③ 세부 2` 면제·시스템 잘못 환불·보류 취소마다 첫 `approvalRefundOf`가 빈 답을 준 직후와 `cancellationsOf` 직후에 같은 승인이 ㉮ 행만 적고 멈춤 ㉯ 끝까지 감 → 진 쪽은 `REFUND_PENDING`·`REFUNDED`와 같은 취소 ID·금액, 결제사 취소 한 번. `R-T54 ③ 세부 3` 같은 승인의 이어 받기 둘이 모두 읽기를 마친 뒤 겨룸 → 둘 다 저장된 상태로 답함 |
| RV-02 | 높음 | **이상 표시(FLAGGED) 환불의 실제 모양인 행을 아무 시험도 쓰지 않는다.** 이 환불의 대상은 입장 기록이 나와 `entry_recorded_at`이 있고 `refund_due_at`이 빈 보류 취소다(`markEntryRecorded`). ⑤의 씨앗(`heldCancellation`)과 `cancellation.int`의 IR-11 씨앗은 둘 다 `entry_recorded_at`이 비어 있다. `resumeForApproval`에 환급 실행기의 `claimDue` 조건(`entry_recorded_at`이 빈 행만)을 옮겨 적은 틀린 구현을 넣어도 121개가 모두 통과한다. 그러면 이상 표시 환불은 늘 409다 | `Fix-By: test`. `R-T54 ⑤ 세부 4` `entry_recorded_at`이 있고 `refund_due_at`이 빈 70,000원 행을 이어 받다 상태 쓰기가 실패 → `REFUND_PENDING`, 1분 뒤 실행기가 `REFUNDED`·결제사 취소 70,000 한 번. 맞는 임시 구현에서 통과하는 것을 보았다 |
| RV-03 | 중간 | **운영 조립(`start.ts`)에 `approvalWrites`를 빠뜨려도 모두 통과한다.** 선택 칸이라 타입 검사도 잡지 못하고, 없으면 모든 승인 환불이 409다. `start.ts`를 잇지 않은 임시 구현에서 purchase-svc 단위 시험 전체를 돌려도 이 빠짐으로 실패한 시험이 없었다 | `Fix-By: test`. `R-T54 단위 ③ 세부 2` `start.ts`의 환불 조립이 `approvalWrites`에 `writes`와 같은 저장소를 넘기는지 본다. 선례는 `test/consumers.test.ts`의 `P-T39 ② PRF-175 S-04`(선택 인자라 글로 본다)다 |

#### 물음마다 본 것

| 물음 | 본 것 |
| --- | --- |
| 정답이 결제사인가 | 맞다. `pgCancels`는 시뮬레이터가 처리한 취소 목록을 읽고, 시험마다 원장·취소 행·결제사 합을 견준다. 시뮬레이터는 같은 멱등키면 보관한 답을, 다른 본문이면 거절을 주고, 새 키는 잔액 안에서 처리하므로 이중 환불을 숨기지 않는다. ticket-svc 대역도 다른 취소 ID에 `ALREADY_CANCELLED`로 답한다 |
| §5.3 실패 창 | 모든 줄에 시험이 있다. 티켓 취소 뒤 멈춤은 ① 세부 2, 3시간 조회와 계좌 대기는 이 묶음이 고치지 않는 payment-svc·환급 실행기의 기존 시험 몫이다. 빠진 창은 RV-01이다 |
| 느린 요청과 실행기 둘이 겹침 | 요청이 첫 답을 받고 멈춘 사이 실행기 둘이 같은 행을 함께 보내고 요청이 이어 가게 했다. 주문마다 한 번씩만 나갔고 요청의 답은 `REFUND_PENDING`이다. 취소 ID가 행에 묶여 payment-svc가 막는다 |
| 실행기가 보류 행을 먼저 집음 | 이어 받기는 409이고 70,000원이 한 번 나간다 |
| 부분 성공 뒤 승인 철회 | 길이 없다. 철회·만료는 승인 전 상태에서만 된다(§7.2 T7~T12) |
| 고친 옛 단언 | 약해지지 않았다. IR-21은 '호출 1번'에서 금액 목록 `[10,000, 10,000]`으로 더 좁아졌고 다시 실행의 추가 호출을 여전히 막는다. `deductionAmount: 0` 네 곳은 포트에 없는 값이라 지우는 것이 맞고, 실제 DB의 공제 0원은 시스템 잘못(`approval-refund.int` 204·320줄), 면제·미성년자(정상 세부 3·4)가 본다. 마감 뒤 환급(`REQUESTED`)의 공제만 직접 보는 곳이 없다(참고 1) |
| 실행기가 뒤 행을 먼저 집음 | 돈에 안전하다. 차례를 뒤집고 결제사가 처리 전·처리 뒤에 한 번·다섯 번 끊는 네 경우를 돌렸다. 모두 100,000원씩 한 번이고 실패 표시가 없으며, 한 번 끊긴 경우는 둘째 틱(1분 뒤)에 끝났다. 이 묶음은 실행기와 payment-svc를 고치지 않으므로 시험으로 못 박지 않아도 된다(참고 2) |

#### 참고(고정을 막지 않는다)

1. 마감 뒤 환급 행의 `deduction_amount`가 0인지 보는 단언을 `approval-refund.int`의 '입장 시작 뒤' 시험에 한 칸 더하면 지운 네 곳이 모두 메워진다.
2. 두 행의 다음 시각이 같아 `dueRefunds`의 차례는 정해져 있지 않다. 정본 R-T54 ④ '첫 틱 뒤 두 행 모두 `REFUNDED`'는 앞 행을 먼저 집을 때만 맞다. 시험은 넣은 차례로 읽혀 안정적이지만, 정본에 '뒤 행을 먼저 집으면 다음 틱'을 덧붙이는 편이 정확하다.
3. 단위 ① 세부 5는 첫 주문이 `REFUND_AFTER_CLOSE`면 둘째 주문의 티켓 취소를 부르지 않는 지금 동작을 호출 1번으로 굳힌다. 그 표는 살아 있는 채 환급 행만 생긴다(입장하면 실행기가 환급하지 않는다). 이 묶음 전부터 있던 동작이라 따로 볼 일이다.
4. 결제 취소가 나가는 동안 CS가 그 행을 무효로 끝내면 결제사는 70,000원을 처리했는데 행은 `VOIDED`로 남는다(재현함). 건이 하나라 REFUND와 VOID가 함께 오지 않는 것에 기대며, 예전 차례에도 있던 틈이다.

#### 다시 보기(2026-12-16, `ce0b4c297..2b2e90762`)

**판정: RV-01~RV-03 닫힘. 시험을 고정한다(고정 커밋 `2b2e90762`).**

- **새 §5.2**: 다시 읽기 전에 커밋된 것은 다시 읽기가, 그 뒤에 커밋된 것은 `beginApproval`·`resumeForApproval`의 `REPLAYED`가 받는다. 진 쪽이 읽은 값에는 이긴 쪽의 행이 없어 판정도 같다. 이긴 쪽이 행을 적고 죽으면 진 쪽은 `REFUND_PENDING`이고 실행기가 끝낸다. 적기 전에 죽으면 진 쪽이 그대로 이긴다. 돈이 두 번 나가거나 멈추는 틈은 찾지 못했다.
- **정답**: ③ 세부 2·3과 ⑤ 세부 4는 결제사가 처리한 취소 목록, 결제사 요청 수, 저장된 행과 `approval_refund`를 함께 본다. 진 쪽의 답도 상태·취소 ID·금액까지 견준다.
- **확인**: 스크래치 사본의 임시 구현에서 단위 51개와 통합 네 파일 135개가 모두 통과했다. 옛 설계(맨 앞에서만 봄)는 ③ 세부 2의 열하나, `entry_recorded_at` 조건은 ⑤ 세부 4, 이어 받기의 진 쪽을 `CHANGED`로 답함은 ③ 세부 3, `start.ts` 빠뜨림은 단위 ③ 세부 2가 잡는다.

참고(고정을 막지 않는다, 구현 리뷰에서 본다):

5. §5.2 2의 '답의 취소 ID 고르는 법'은 첫 주문에 남은 금액이 없거나 이어 받는 행이 둘 이상일 때만 지금 코드(`#resultOf`)와 달라진다. 그 자리를 보는 시험은 없다. 지금처럼 `rows[0]`을 고른 임시 구현도 모두 통과한다. ops-svc는 이 답의 상태만 쓰므로 돈과 승인 결과에는 닿지 않는다.
6. 미성년자 계약 취소에서 이긴 쪽은 입장 시작 직전, 진 쪽은 직후에 시각을 보면 진 쪽이 409일 수 있다. 입장 시작 순간에 같은 승인이 겹칠 때뿐이고 돈은 한 번만 나간다.

### 구현 리뷰

리뷰 담당 `refund-1216-implreview`, 2026-12-16, 대상 `44f065b76`.

**판정: 고침 필요 1(IR-01, 이 커밋이 만든 되돌아감). 전부터 있던 돈 결함 2(IR-02·IR-03)는 감독이 이 묶음에 넣을지 따로 열지 정한다.** 먼저 적고 나중에 보내는 차례, 한 트랜잭션, 잠금 차례, 다시 읽기와 커밋 사이, 환급 실행기와의 겹침에서는 돈이 두 번 나가는 길을 찾지 못했다.

재현은 고정 시험의 바탕(실제 PostgreSQL·payment-svc·시뮬레이터)에 임시 시험을 얹어 했고, 앞 커밋의 `approval-refund.ts`·`drizzle-cancellation.ts`를 같은 시험에 꽂아 견주었다. 임시 파일은 지웠다.

#### 꼭 고칠 것

| ID | 심각도 | 자리 | 무엇이 언제 잘못되나 | 재현 | 고칠 방향 |
| --- | --- | --- | --- | --- | --- |
| IR-01 | 높음 | `services/purchase-svc/src/modules/refund/adapters/db/drizzle-cancellation.ts:365`(`resumeForApproval`의 승인 ID 조건) | **승인이 만든 보류 취소가 이상 표시되면 CS의 환급이 영영 409다.** 입장 시작 뒤 시스템 잘못 환불은 승인 ID가 달린 `REQUESTED` 행을 만든다. 마감 뒤 실행기가 입장 기록을 찾으면 환급하지 않고 이상 표시 건을 연다. CS가 REFUND를 고르면 건에서 만든 새 승인 ID로 이 행을 이어 받는데, '승인 ID가 비었거나 같을 때만' 조건이 늘 막는다. 실행기도 이 행을 다시 집지 않고, 건은 승인 업무를 만들 때 이미 해결돼 다시 고를 수 없다. 정본 §7.2의 409 까닭(실행기·회차 취소·CS 무효)에 '다른 승인의 행'은 없다. 고정 시험 ⑤ 세부 3은 이 조건을 이상 표시가 없는 행으로 굳힌다 | 재현함. 새 코드는 409, 결제사 취소 0건, 행 `REQUESTED` 그대로. 앞 커밋은 같은 시험에서 `REFUNDED`, 100,000원 한 번 | `Fix-By: plan, test, impl`. 이상 표시된 행(`entry_recorded_at` 있음)은 다른 승인의 것이어도 이어 받게 한다. 행의 승인 ID를 바꿀지 남길지 먼저 정한다. 남기면 새 승인의 다시 실행과 `updateStatus`의 `approval_refund` 맞추기가 행을 승인 ID로 찾지 못하므로 `approval_refund.cancellation_id`로 찾아야 한다. 시험은 입장 기록이 있는 경우를 더하고(첫 실행·다시 실행·상태 쓰기 실패 뒤 실행기), ⑤ 세부 3은 이상 표시가 없는 행으로 이름을 좁힌다 |
| IR-02 | 높음(전부터) | `services/payment-svc/src/modules/payment/application/cancel-confirmed-payment.ts`의 `#settlePrior` | **가상계좌 주문의 같은 금액 표 둘에서 한 장 값만 나가고 둘 다 환급으로 적힌다.** 두 행이 계좌를 기다릴 때 팬이 첫 행에 계좌를 냈는데 결제사가 처리한 뒤 답과 이어진 조회가 모두 끊기고, 곧바로 둘째 행에 계좌를 낸다. payment-svc는 같은 결제의 진행 중 행을 취소 ID와 상관없이 '앞 시도'로 보고 금액이 같으면 둘째도 끝난 것으로 답한다. 팬이 표 둘을 따로 취소해도 같은 코드다. 표마다 나눠 보내기(ADR-0473 결정 2)가 기대는 자리이고, 계획 §4의 '지연 환급 계좌 다시 받기: 문제 없음'은 틀렸다 | 재현함(앞 커밋도 같다). 행 100,000원 둘 `REFUNDED`·주문 `REFUNDED`, 결제사 취소와 원장은 100,000원. R-T54 마지막 문장이 깨진다 | payment-svc 묶음을 따로 연다. 앞 행의 반영을 새 시도의 끝으로 보는 것은 같은 취소 ID(굿즈는 대신한 옛 취소 ID)일 때만 한다. 다른 취소면 앞 행만 원장에 반영하고 새 시도는 보낸다. payment §4.1·ADR-0316도 고친다 |
| IR-03 | 중간(전부터) | `services/purchase-svc/src/modules/refund/application/approval-refund.ts`의 `entryStarted` 갈래(`afterClose`) | **티켓 없는 닫힌 주문을 입장 시작 뒤 승인하면 환급이 영영 나가지 않는다.** 행이 `REQUESTED`이고 `ticket_id`는 항목 열쇠라 ticket-svc가 모르는 표다. 실행기는 모르는 표를 환급하지 않고 매 틱 건너뛴다. 승인은 DONE이고 CS 건도 열리지 않는다 | 재현함(앞 커밋도 같다). 마감이 지난 틱 셋 모두 `unverified` 1, 결제사 취소 0건 | 티켓이 없는 항목은 입장할 수 없으므로 마감을 기다리지 않고 `REFUND_PENDING`으로 적어 바로 보낸다. 이 묶음에 넣지 않으면 정리 목록에 남긴다 |

#### 참고(낮음)

| ID | 자리 | 내용 | 재현 | 고칠 방향 |
| --- | --- | --- | --- | --- |
| IR-04 | 이 파일 §9 '티켓만 취소되고 멈춘 승인' | 티켓 취소 뒤 행을 적기 전에 다른 면제 10,000원이 끼면 첫 실행 409, 같은 승인 다시 실행 422다. §9는 새 승인을 올리라고 하지만 새 시스템 잘못 환불은 취소 ID가 달라 ticket-svc가 '이미 취소'로 답해 409다. 나머지 90,000원은 재량 면제로만 나간다 | 재현함 | §9와 RB-19에 재량 면제로 돌려주라고 적는다 |
| IR-05 | `approval-refund.ts` `#markRefunded` | 결제 취소 중에 CS가 행을 무효로 끝내면 70,000원이 나가고 행은 `VOIDED`다(시험 리뷰 참고 4). 실행기는 이때 SEV1 `cancellation-refunded-after-void`를 남기는데 이 길은 기록 없이 `REFUND_PENDING`으로 답한다. '실행기가 마저 적는다'는 주석도 이 경우엔 틀리다 | 재현함 | 0행이면 행을 다시 읽어 `VOIDED`일 때 같은 SEV1을 남긴다 |
| IR-06 | `approval-refund.ts` `cancellationRef` | 소문자로 맞춘 것은 주문 ID뿐이다. 대문자 취소 ID는 행을 찾고도 글자 비교에서 떨어져 409다. 주문 ID 쪽은 부작용이 없다 | 재현함 | `cancellationRef`를 찾은 행의 `cancellationId`로 둔다 |
| IR-07 | 이 파일 §5.5 | 교체 중 옛 파드와 새 파드가 같은 승인을 함께 실행할 때 막지 못하는 것은 여러 주문 면제만이 아니다. 티켓 둘인 주문 하나도 옛 파드가 승인 ID로 합계를, 새 파드가 같은 ID로 한 장 값을 부른다. 원장이 막아 더 나가지는 않지만 둘째 행이 실패로 끝날 수 있다. 새 행만 본 옛 파드는 결제사를 부르지 않고 저장된 상태로 답한다 | 코드로만 봄 | '여러 주문 면제'를 '승인 환불 모두'로 넓힌다 |

#### 문제를 찾지 못한 것

- **트랜잭션과 잠금**: 결제 취소는 커밋 뒤에만 나간다. 주문 행을 ID 차례로 먼저 잡아 `updateStatus`·팬 취소·회차 취소 전환과 엇갈리지 않는다.
- **읽기와 커밋 사이**: 취소 행을 먼저 읽고 수·합·주문 상태를 잠금 안에서 다시 봐, 그사이 생기거나 무효가 되거나 금액이 바뀐 행을 모두 잡는다.
- **환급 실행기**: 요청이 1분을 넘겨 겹쳐도 같은 취소 ID·금액이라 payment-svc가 한 번으로 묶는다. 5회 상한과 실패 건은 그대로다.
- **금액·사건·응답**: 면제 몫은 합이 승인 금액과 같고 주문마다의 남은 값을 넘지 않는다(나눗셈이 없어 반올림도 없다). 주문 사건은 T22 뒤 T23으로 ADR-0473 '결과'와 같다. ops-svc가 읽는 답의 모양과 감사는 그대로다.
- **쓰지 않는 길**: `create`의 승인 갈래(`approval_refund` 더하기)를 부르는 곳이 이제 없다. 남아도 돈에 닿지 않는다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | refund-1216-plan | claude-opus-5-5 | 2026-12-16T19:50+09:00 | 2026-12-16T20:05+09:00 |
| test | refund-1216-test | claude-opus-5-5 | 2026-12-16T20:07+09:00 | 2026-12-16T21:13+09:00 |
| review | refund-1216-review | claude-opus-5-5 | 2026-12-16T21:15+09:00 | 2026-12-16T21:30+09:00 |
| plan | refund-1216-plan | claude-opus-5-5 | 2026-12-16T21:30+09:00 | 2026-12-16T21:34+09:00 |
| review-fix(시험) | refund-1216-test | claude-opus-5-5 | 2026-12-16T21:35+09:00 | 2026-12-16T21:42+09:00 |
| review(다시 보기) | refund-1216-review | claude-opus-5-5 | 2026-12-16T21:44+09:00 | 2026-12-16T21:48+09:00 |
| impl | refund-1216-impl | claude-opus-5-5 | 2026-12-16T21:49+09:00 | 2026-12-16T22:20+09:00 |
| review(구현) | refund-1216-implreview | claude-opus-5-5 | 2026-12-16T22:24+09:00 | 2026-12-16T22:30+09:00 |
| plan | refund-1216-plan | claude-opus-5-5 | 2026-12-16T22:31+09:00 | 2026-12-16T22:34+09:00 |

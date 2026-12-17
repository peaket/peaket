# 작업 계획: FIX-reconciled-ledger-double-2026-12-18 — 대사 완료 원장이 같은 환급의 표시용 `CANCELED` 행을 두 번 세는 결함

- **묶음**: `FIX-reconciled-ledger-double-2026-12-18`(R-T16, FR-047, POL-014). **A등급**(돈 원장·보고 집계). 계획 → 시험 → 시험 리뷰 → 구현 → 구현 리뷰(ADR-0381). 소유자 결정 D18-4(2026-12-18, 출시 전에 고친다, `docs/lanes/owner-decisions-2026-12-18.md`).
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/ticket-cancel-refund-1217`, 가지 `fix/reconciled-ledger-double-2026-12-18`, 기준 `origin/develop` `94856d0fd`(R-1128).
- **출처**: [FIX-va-refund-settle-2026-12-17](FIX-va-refund-settle-2026-12-17.md) §9 나, `docs/lanes/lane2-cleanup.md` '출시 전에 소유자에게 다시 물을 것' 4번, `docs/lanes/owner-decisions-2026-12-18.md` D18-4.
- **정본**: docs/features/payment.md §4.1 '지연 환급 계좌 다시 받기의 두 번째 시도'·§8 '정산·대사'·§11 P-T76, docs/features/settlement.md §4.1 '계산', docs/features/transfer-refund.md §11 R-T16, [ADR-0434](../../adr/0434-kopis-reconciled-ledger-day-sources.md) 결정 4·5, ADR-0316, ADR-0474, docs/data.md `payment_cancel`의 `status`.
- **말 풀이**: '대사 완료 원장'은 `GetReconciledLedgerDay`가 읽는 그날 대사가 끝난 payment 원장(회차별 승인·환급 금액·건수)이다. '실제 환급 행'은 `payment.cancelled_amount`를 늘리며 `CANCELED`가 된 `payment_cancel` 행이고, '표시용 `CANCELED` 행'은 같은 환급의 앞 시도가 이미 반영된 것을 새 시도가 알아낼 때 `payment.cancelled_amount`에 더하지 않고 같은 시도의 재시도가 다시 보내지 않게 표시로만 남기는 `CANCELED` 행이다(`satisfyWithPriorCancel`, payment §4.1). '사슬'은 같은 취소 ID의 시도들(`attempt` 0~3, 멱등키 `cancel-{cancellationId}`·`cancel-{cancellationId}-a{n}`)이다. 'KST 하루'는 `[00:00, 다음 날 00:00)` KST다.

## 계획

### 1. 목표와 비목표

- **목표**: `DrizzleReconciledLedger.totals`의 환급 건수·금액이 실제로 돈이 나가 `payment.cancelled_amount`에 더해진 취소를 같은 환급마다 한 번만, 그 행의 `canceled_at`이 든 KST 하루에 세게 한다. 같은 환급의 표시용 `CANCELED` 행은 빼고, 표시 행이 다른 날 생겨도 실제 환급의 날짜를 옮기지 않는다.
- **비목표**
  - `payment_cancel` 쓰기 경로(`satisfyWithPriorCancel`, `beginConfirmedCancel`, `finishConfirmedCancel`, `settlePriorConfirmedCancel`·`#settleByKey`, `reconcileClosedCancels`)와 상태·금액 불변식은 바꾸지 않는다. 표시 행은 같은 시도의 재시도가 다시 보내지 않게 남는 기존 설계다.
  - DB 스키마·마이그레이션·색인, gRPC 계약, `payment`/`payment_cancel`의 다른 읽기(정산 계산·대사 실행기·불변식 검사기)는 바꾸지 않는다.
  - 승인 건수·금액, `TICKET`만 세기, `MERCH`·`DEPOSIT_CANCELED` 제외, KST 경계, 대사 실행 상태(`runsFor`) 규칙은 그대로다.
  - `FIX-va-refund-settle-2026-12-17.md` §9의 다른 항목(가·다·라 등)과 다른 소유자 결정(D18-1·D18-2·D18-3·D18-5)은 건드리지 않는다.
  - ADR을 새로 만들지 않는다. ADR-0434 결정 5는 기록으로 두고, 정본(payment §4.1·§8, settlement §4.1)에 이 규칙을 잇는다.

### 2. 재현

- 근거: `docs/review/plans/FIX-va-refund-settle-2026-12-17.md` §9 나 — 같은 환급의 표시 행이 '대사 완료 원장'에 환급으로 한 번 더 잡혀 100,000원 환급이 200,000원·2건이 됐다(돈은 맞고 집계만 틀림). 같은 문서 §5.1 5에 따라 표시 행은 이제 같은 환급에만 생기고, 다른 환급의 표시 행은 없어지지만 같은 환급의 표시 행은 남는다.
- 실제 행 모양은 기존 실제 PostgreSQL 시험 `services/payment-svc/test-int/payment-cancel-refund-account.int.test.ts` `P-T76 ①`(565~606행)이 만든다. 시도 0 행이 `REQUESTED`로 남고(답만 끊김), 같은 취소 ID의 시도 1이 계좌를 싣고 오면 결제사 조회가 반영을 확인해 시도 0을 `CANCELED`로 고치고 `payment.cancelled_amount`에 25,000원을 한 번 더한다. 새 시도 1 행은 `status='CANCELED'`·`attempt=1`·`idempotency_key='cancel-{id}-a1'`·`amount=25,000`·`expected_balance=60,000`·`full_cancel=false`·`created_at=canceled_at=지금`으로 남는다(원장에 더하지 않음). `satisfyWithPriorCancel`(`drizzle-confirm-jobs.ts:923-949`)이 그 모양을 만들고 `#applyCancelRows`(`:967-986`)가 실제 행을 `CANCELED`로 바꾸며 `payment.cancelled_amount`를 더한다.
- `DrizzleReconciledLedger.totals`의 환급 조회(`drizzle-reconciled-ledger.ts:63-75`)는 `payment_cancel c`에서 `c.status='CANCELED'`이고 `c.canceled_at`이 그날인 행을 모두 세므로 두 행을 둘 다 세어 `refundedCount=2`, `refundedAmount=2×금액`을 돌려준다(100,000원 환급이면 200,000원·2건). 표시 행의 `canceled_at`이 다른 날이면 그 날에 따로 잡힌다.
- 계획 단계에서는 제품·시험 코드를 쓰지 않았다. 시험 담당이 실제 PostgreSQL 18에서 `test-int/reconciled-ledger-day.int.test.ts`에 새 시험을 먼저 넣어 기준 트리 실패를 `## 실패 확인`에 적는다.

### 3. 원인

1. **쓰기 경로는 `payment_cancel` 한 행만 실제 환급으로 원장에 더한다.** `CANCELED`가 되는 길이 둘이다.
   - 실제 환급: `beginConfirmedCancel`이 `REQUESTED` 행을 만들고(또는 `FAILED(SUPERSEDED)`를 잇는 새 시도가 `REQUESTED` 행을 만들고), 결제사 성공을 `finishConfirmedCancel`·`settlePriorConfirmedCancel`(3시간 지난 재시도 조회)·`reconcileClosedCancels`(닫은 시도 늦은 처리)가 `#applyCancelRows` 한 번으로 `CANCELED`로 바꾸며 같은 트랜잭션에서 `payment.cancelled_amount`에 금액을 한 번 더한다. 이 행은 시도 0일 수도, 앞 시도가 `FAILED(SUPERSEDED)`로 닫힌 뒤의 시도 1~3일 수도 있다.
   - 표시용 행: 같은 취소 ID의 새 시도가 앞 진행 중 행의 반영을 조회로 확인하면(`#settlePrior`, `cancel-confirmed-payment.ts:326-395`) `satisfyWithPriorCancel`이 새 시도 행을 곧바로 `status='CANCELED'`로 넣는다. `payment.cancelled_amount`는 늘리지 않는다. 이 행이 없으면 같은 시도의 재시도가 다시 보내지므로 표시로 남긴다(payment §4.1, data.md `payment_cancel.status`).
2. **원장 조회는 행 합계로 센다.** `DrizzleReconciledLedger.totals`의 환급 쿼리는 `status='CANCELED'` 행을 `canceled_at` 날짜로 거르고 `count(*)`·`sum(c.amount)`를 구할 뿐, 어느 행이 `payment.cancelled_amount`에 더해졌는지 구분하지 않는다. 그래서 같은 취소 ID의 같은 금액 `CANCELED` 행 둘(실제+표시)이 같은 날이면 `refundedCount`가 2, `refundedAmount`가 2배가 된다. 표시 행이 다른 날이면 그 날 원장에 환급이 더 생기고 실제 날짜가 옮겨진다.
3. **`attempt > 0`만 빼거나 문자열 정규식으로 사슬을 묶으면 안 된다.**
   - 실제 환급이 시도 1~3인 길이 있다: `P-T76 ①_M9a`(시도 0 `FAILED(SUPERSEDED)` 뒤 시도 1 `CANCELED`), `P-T76 ②`(시도 1 거절 뒤 시도 2 `CANCELED`). `attempt > 0`을 다 빼면 이 실제 환급이 누락된다.
   - 취소 ID는 `[A-Za-z0-9_-]{9,64}`라 `-a1` 꼴로 끝날 수 있다(ADR-0474 결정 1이 `cancel-{ID}-a1`과 `cancel-{ID}` 시도 1을 구분하려고 글자 앞부분 비교를 금지한 이유). 시도 0의 멱등키 `cancel-{cancellationId}`(끝이 `-a1`)에서 `-a1`을 떼면 다른 취소 ID의 키와 섞이거나 같은 사슬의 시도 1(`cancel-{id}-a1-a1`)과 base가 어긋난다. 사슬 기준은 `attempt` 칸으로만 정한다: `attempt=0`이면 멱등키 전체, `attempt>=1`이면 그 시도의 접미사 `-a{attempt}`만 뗀다.
   - 만든 시각(`created_at`·`canceled_at`)으로 실제 행을 고르지 않는다. 파드마다 시계가 다를 수 있고(ADR-0474의 교훈) 시험에서 같은 시각으로 심을 수 있다. 시도 번호는 같은 취소 ID의 환급 시도를 부를 때만 오르고(0→1→2→3, 계좌 다시 받기), 정본도 표시 행을 "앞 시도의 반영으로 이미 끝난 새 시도 행"으로 정의한다.

### 4. 판정

- **규칙**: `payment`가 `TICKET`(`order_kind='TICKET'`, `event_id` 있음)인 `payment_cancel`의 `CANCELED` 행 가운데 같은 결제·같은 취소 ID 사슬마다 **시도 번호가 가장 작은 `CANCELED` 행 하나만** 그날의 환급으로 센다. 사슬 기준 열쇠는 `(payment_id, chain_base)`이고,
  - `attempt = 0`이면 `chain_base = idempotency_key`(전체),
  - `attempt >= 1`이면 `chain_base`는 `idempotency_key`에서 끝의 `-a{attempt}`(정확히 `char_length('-a' || attempt::text)` 글자)만 뗀 것이다.

  대표 행은 날짜와 상관없이 모든 `CANCELED` 행을 보고 고른 뒤, 그 대표 행의 `canceled_at`이 `$1 <= canceled_at < $2` KST 하루에 드는 행만 회차별로 `count(*)`·`sum(amount)` 한다. 같은 사슬에 `CANCELED` 행이 하나뿐이면 그 행이 대표다.
- **의미**: 실제로 `payment.cancelled_amount`에 더해진 `CANCELED` 행은 같은 사슬에서 가장 앞 시도의 `CANCELED` 행 하나이고, 뒤 시도의 `CANCELED` 행은 `satisfyWithPriorCancel`이 남긴 표시 행이다(같은 취소 ID 시도 0→1·1→2). 표시 행을 새 칸이나 마이그레이션 없이 이 대표 규칙으로 뺀다.
- **경우별 기대**
  - 같은 사슬 시도 0 실제 + 시도 1 표시, 같은 날: `refundedCount=1`, `refundedAmount=100,000`.
  - 시도 0 `FAILED(SUPERSEDED)` 뒤 시도 1 실제(표시 없음): `1 / 100,000`. 시도 0 `FAILED(SUPERSEDED)`·시도 1 실제·시도 2 표시: `1 / 100,000`.
  - 같은 결제의 다른 두 취소 ID 사슬(같은 금액): 사슬이 둘이므로 `2 / 2×금액`.
  - 표시 행의 `canceled_at`이 실제 행과 다른 날: 실제 행의 `canceled_at` 날에 `1 / 금액`, 표시 행 날에는 0(그 날 그 회차 행 자체가 없다).
  - 시도 0 키가 `-a1`·`-a2`로 끝나는 다른 두 사슬: `attempt=0`은 키를 자르지 않으므로 두 사슬 모두 살아 `2 / 합`. 취소 ID가 `-a1`로 끝나는 한 사슬의 시도 0(`cancel-X-a1`)과 시도 1 표시(`cancel-X-a1-a1`)는 같은 base `cancel-X-a1`로 묶여 `1 / 금액`.
  - `REQUESTED`·`CANCEL_PENDING`·`FAILED` 행은 대표가 아니고 세지 않는다(기존 `status='CANCELED'` 조건 그대로). `CANCELED` 행의 `canceled_at`이 비면 대표라도 그날 합에 들지 않는다(기존 경계 조건 그대로; 표시 행으로 대신 세지 않는다).
  - 승인 집계·KST 경계·`MERCH` 제외·`DEPOSIT_CANCELED` 제외·`runsFor`는 바뀌지 않는다. 환급만 있는 날의 회차는 지금처럼 승인 0으로 실린다.
- **틀린 구현이 걸리는 곳**: 표시 행을 빼지 않는 기준 트리(①), `attempt > 0`을 다 빼는 구현(실제 시도 1·2 시험), 날짜 필터를 먼저 하고 사슬 안에서 고르는 구현(다른 날 표시 시험), 정규식으로 `-a[0-9]+$`를 떼는 구현(`-a1` 끝 시험), 결제 단위나 금액으로 묶어 한 번만 세는 구현(다른 사슬 둘 시험)이 각각 실패한다.

### 5. 설계

#### 5.1 원장 쿼리 (`drizzle-reconciled-ledger.ts`)

`DrizzleReconciledLedger.totals`의 환급 서브쿼리만 바꾼다. 승인 서브쿼리·`runsFor`·숫자 `safe()` 검사·`byEvent` 합치기는 그대로 둔다. 참고 SQL(구현은 같은 뜻이면 된다):

```sql
select p.event_id::text as event_id,
       count(*)::bigint as refunded_count,
       coalesce(sum(c.amount), 0)::bigint as refunded_amount
  from payment_cancel c
  join payment p on p.id = c.payment_id
 where c.status = 'CANCELED'
   and c.canceled_at >= $1 and c.canceled_at < $2
   and p.event_id is not null
   and p.order_kind = 'TICKET'
   and not exists (
     select 1
       from payment_cancel e
      where e.payment_id = c.payment_id
        and e.status = 'CANCELED'
        and e.attempt < c.attempt
        and (case when e.attempt = 0 then e.idempotency_key
                  else left(e.idempotency_key, char_length(e.idempotency_key) - char_length('-a' || e.attempt::text)) end)
          = (case when c.attempt = 0 then c.idempotency_key
                  else left(c.idempotency_key, char_length(c.idempotency_key) - char_length('-a' || c.attempt::text)) end)
   )
 group by p.event_id
```

- 뜻: 바깥의 `c`는 그날의 `CANCELED` 행 후보이고, 같은 결제·같은 `chain_base`에 `attempt`가 더 작은 `CANCELED` 행 `e`가 있으면 `c`는 뒤 시도의 표시 행이므로 뺀다. `e`에는 날짜 조건을 걸지 않는다(다른 날의 실제 행도 표시 행을 막아야 하고, 표시 행 날에 다시 잡히지 않아야 한다). `c.attempt=0`이면 `e.attempt < 0`이 될 수 없어 언제나 통과하므로 시도 0 키가 `-a1`이어도 잘리지 않는다.
- 또는 같은 뜻을 `with canceled as (… chain_base …) select distinct on (payment_id, chain_base) … order by payment_id, chain_base, attempt, id`로 먼저 사슬별 대표를 고른 뒤 그 대표의 `canceled_at`으로 날짜를 거는 한 문장으로 써도 된다. **날짜 필터를 대표 선택 앞에 두면 안 된다**: 표시 행만 그날에 있어도 그날 대표로 뽑혀 다시 세진다. 어느 쪽이든 구현은 한 가지만 쓰고, 주석에 규칙을 적는다.
- `attempt`는 `0..3` 정수다. `attempt >= 1`의 멱등키는 언제나 `cancel-{취소 ID}-a{n}` 꼴이므로(`confirmedCancelIdemKey`), 접미사 길이는 `char_length('-a' || attempt::text)`로 정확히 뗀다(예: `attempt=1`이면 `-a1` 3글자). `attempt=0`은 절대 떼지 않는다. SQL에 문자열을 이어 붙이지 않고 바인딩 `$1`·`$2`(Date)를 그대로 쓴다.
- **성능·색인**: 현재 환급 쿼리도 `payment_cancel`에서 `status='CANCELED'`·`canceled_at` 범위를 거르느라 표를 훑는다(해당 조건 색인 없음). 위 `not exists`는 그날 후보 행마다 같은 `payment_id`의 행만 `payment_cancel_payment_idempotency_key`(유일 색인, `payment_id` 앞부분)로 좁혀 보기를 기대한다. 전체 `CANCELED` 행을 정렬하는 창 함수보다 추가 비용이 작다. 새 색인·마이그레이션은 두지 않는다(표시 행은 같은 결제에 시도 수만큼만 생기고, 대사 보고 읽기는 하루 몇 번이다). 구현 뒤 실제 PostgreSQL에서 `EXPLAIN`을 돌려 계획을 보고, 색인 추가가 필요할 정도면 이 묶음에서 정하지 않고 계획으로 되돌린다.

#### 5.2 정본 문장

- `docs/features/payment.md` §4.1 '새 시도 전 앞 행 닫기' ② 끝에 표시 행은 `payment.cancelled_amount`에 더하지 않으므로 대사 완료 원장의 환급 건수·금액에도 세지 않는다고 한 문장을 더한다.
- `docs/features/payment.md` §8 `GetReconciledLedgerDay` 문단에 환급 집계 규칙(같은 취소 ID 시도마다 시도 번호가 가장 작은 `CANCELED` 행 하나, 표시 행 제외, 표시 행의 날짜가 달라도 실제 환급 날에만, 시도 0 키는 `-a{n}` 꼴이어도 자르지 않음)을 잇는다. 줄 수가 늘지 않게 같은 문단에 쓴다(장부 경고 줄 번호 유지).
- `docs/features/settlement.md` §4.1 첫 문단에 정산 환급은 결제 원장 누적 취소액에서 읽고, 대사 완료 원장의 환급은 실제로 원장에 더해진 `CANCELED` 행만 한 번 세며 표시용 `CANCELED` 행은 세지 않는다는 문장을 더한다.
- `docs/features/transfer-refund.md` §11 R-T16은 세부 번호 `⑭`가 payment DB 어댑터를 가리키고 새 번호가 필요하지 않으므로 고치지 않는다(§7 참고). ADR-0434·`docs/lanes/owner-decisions-2026-12-18.md`·`docs/lanes/lane2-cleanup.md`는 건드리지 않는다.

#### 5.3 손대지 않는 것

- `payment_cancel` 쓰기·스키마·마이그레이션, `drizzle-confirm-jobs.ts`, `cancel-confirmed-payment.ts`, 계약·gRPC 생성물, 정산 계산 코드(`drizzle-payment-source.ts` 등), 대사 실행기(`drizzle-reconciliation.ts`), 다른 서비스는 건드리지 않는다.
- 기존 `R-T16 ⑭` 시험 4개와 `test/reconciled-ledger-day.test.ts`·`test/reconciled-ledger-numbers.test.ts`는 이름과 단언을 그대로 두고 회귀를 확인한다.

### 6. 손댈 파일

| 파일 | 고침 | 역할 |
| --- | --- | --- |
| `services/payment-svc/src/modules/payment/adapters/db/drizzle-reconciled-ledger.ts` | 환급 서브쿼리에 같은 결제·같은 취소 ID 사슬별 가장 앞 시도만 세는 조건(§5.1). 머리 주석 3~4행의 환급 규칙에 표시용 `CANCELED` 행 제외를 적는다 | impl |
| `services/payment-svc/test-int/reconciled-ledger-day.int.test.ts` | 실제 PostgreSQL 시험에 §7의 `R-T16 ⑭` 새 시험을 더한다. `cancel` 도우미에 `attempt`·`idempotencyKey`·`status`·`createdAt`·`canceledAt`·`failReason`(필요한 만큼)을 넘길 수 있게 넓히고 기존 시험 단언은 그대로 둔다 | test |
| `docs/features/payment.md` | §4.1·§8에 표시용 `CANCELED` 행 제외와 환급 집계 규칙 | plan |
| `docs/features/settlement.md` | §4.1에 같은 환급 한 번 세기·표시 행 제외 문장 | plan |

스키마·마이그레이션·계약 생성물·화면·ADR 변경은 없다. `docs/lanes/owner-decisions-2026-12-18.md`는 추적하지 않는다.

### 7. 시험 목록

실제 PostgreSQL 18에서 `services/payment-svc/test-int/reconciled-ledger-day.int.test.ts`의 `DrizzleReconciledLedger`·`GetReconciledLedgerDay`로 돈다. 시험은 대상 날짜마다 `reconciliation_run`(`TOSS`·`PORTONE`)을 `DONE`으로 심고, 결제는 `TICKET`·`event_id` 있는 행으로 만든다. 표시 행은 `P-T76 ①`과 `satisfyWithPriorCancel`이 남기는 모양 그대로(`attempt=1+`, `idempotency_key=cancel-{id}-a{n}`, `status='CANCELED'`, `amount=실제 행과 같음`, `full_cancel=false`, `expected_balance` 같음, `created_at=canceled_at`) 심는다. 기존 `R-T16 ⑭` 시험 4개는 고치지 않는다.

시험 이름은 기존 `R-T16 ⑭`(payment DB 어댑터 세부, transfer-refund §11 R-T16)를 그대로 단다. R-T16 세부 번호 ①~⑳은 이미 쓰이고 있고 `tools/ci/ledger.mjs`의 동그라미 번호 인식도 ①~⑳까지라, 새 `㉑`을 만들지 않고 `R-T16 ⑭` 아래 설명 이름을 달리한다. payment.md §11에는 R-T16 행이 없다(transfer-refund §11에 있다).

| 이름 | 파일 | 단언 | 정본 | 기준 트리(구현 전) |
| --- | --- | --- | --- | --- |
| `R-T16 ⑭ 같은 환급의 표시용 CANCELED 행은 같은 날 실제 행과 함께 한 번만 센다` | `services/payment-svc/test-int/reconciled-ledger-day.int.test.ts` | 결제 100,000원(`cancelled_amount=100,000`, `CANCELED`), 승인 D 12:00. 실제 행: `attempt=0`, `idempotency_key=cancel-{id}`, `amount=100,000`, `CANCELED`, `canceled_at=D 13:00`. 표시 행: `attempt=1`, `idempotency_key=cancel-{id}-a1`, `amount=100,000`, `CANCELED`, `canceled_at=D 13:00:01`. `day(D)` → 승인 1/100,000, 환급 `refundedCount=1`, `refundedAmount=100,000` | payment §4.1·§8, ADR-0434 결정 5 | 실패(환급 2 / 200,000) |
| `R-T16 ⑭ 앞 시도가 FAILED(SUPERSEDED)로 닫힌 뒤의 시도가 실제 환급이면 한 번 센다` | 같음 | 결제 100,000원. `attempt=0` `FAILED`·`fail_reason='SUPERSEDED'`·`canceled_at` 빔·`amount=100,000`; `attempt=1` `idempotency_key=cancel-{id}-a1` `CANCELED`·`canceled_at=D 13:00`·`amount=100,000`. `day(D)` → `refundedCount=1`, `refundedAmount=100,000` | payment §4.1 '새 시도 전 앞 행 닫기'·§8 | 통과(기준 트리). `attempt>0`을 다 빼는 틀린 구현이 실패하는 회귀 가드 |
| `R-T16 ⑭ 시도 1이 실제 환급이고 시도 2가 표시용 CANCELED 행이면 한 번만 센다` | 같음 | 결제 100,000원. `attempt=0` `FAILED(SUPERSEDED)`; `attempt=1` `cancel-{id}-a1` `CANCELED`·`amount=100,000`·`canceled_at=D 13:00`; `attempt=2` `cancel-{id}-a2` `CANCELED`·`amount=100,000`·`canceled_at=D 13:00:01`. `day(D)` → `refundedCount=1`, `refundedAmount=100,000` | payment §4.1·§8 | 실패(환급 2 / 200,000) |
| `R-T16 ⑭ 서로 다른 두 취소 사슬은 금액이 같아도 각각 한 번 센다` | 같음 | 결제 200,000원. 서로 다른 취소 ID 둘의 `attempt=0` `CANCELED` 행이 각각 100,000원·`canceled_at=D`. `day(D)` → `refundedCount=2`, `refundedAmount=200,000` | payment §8, ADR-0434 결정 5 | 통과(기준 트리). 결제·금액 단위로 묶는 틀린 구현이 실패 |
| `R-T16 ⑭ 서로 다른 결제가 같은 사슬 열쇠를 써도 각각 한 번 센다` | 같음 | 같은 회차 E1의 결제 A(100,000원)·결제 B(100,000원)가 같은 취소 ID 열쇠 `cancel-{shared}`를 쓴다(유일 색인은 `(payment_id, idempotency_key)`라 다른 결제의 같은 키는 허용). 결제 A: `attempt=0` `cancel-{shared}` `CANCELED` 100,000원 `canceled_at=D 13:00`; 결제 B: `attempt=0` `FAILED(SUPERSEDED)`(canceled_at 빔) 뒤 `attempt=1` `cancel-{shared}-a1` `CANCELED` 100,000원 `canceled_at=D 13:00:02`. `day(D)` → 승인 2/200,000, `refundedCount=2`, `refundedAmount=200,000` | payment §8, ADR-0434 결정 5, RV-01 | 통과(기준 트리). 사슬 열쇠에서 `payment_id`를 빼고 `chain_base`만으로 묶는 틀린 구현은 결제 A의 시도 0 행이 결제 B의 시도 1 행을 표시 행으로 막아 1/100,000으로 실패 |
| `R-T16 ⑭ 다른 날에 생긴 표시용 CANCELED 행은 실제 환급의 날짜를 옮기지 않고 그 날에 세지 않는다` | 같음 | 두 날 D1·D2의 대사 `DONE`. 결제 100,000원 승인 D1 12:00. 실제 `attempt=0` `CANCELED` `canceled_at=D1 23:59:59`; 표시 `attempt=1` `cancel-{id}-a1` `CANCELED` `canceled_at=D2 00:00:01`. `day(D1)` → 승인 1/100,000, 환급 1/100,000; `day(D2)` → `{reconciled:true, events: []}` | payment §8 | 실패(기준 트리는 D2에 1/100,000. 날짜를 먼저 거르는 틀린 구현도 D2에 표시 행을 세어 실패) |
| `R-T16 ⑭ 취소 ID가 -a1로 끝나는 사슬의 시도 0 실제 행과 시도 1 표시 행은 한 번만 센다` | 같음 | 취소 ID `refund-chain-a1`(유효한 9자 이상). 결제 100,000원. 실제 `attempt=0` `idempotency_key=cancel-refund-chain-a1` `CANCELED` 100,000원 `canceled_at=D`; 표시 `attempt=1` `cancel-refund-chain-a1-a1` `CANCELED` 100,000원 `canceled_at=D 13:00:01`. `day(D)` → `refundedCount=1`, `refundedAmount=100,000` | payment §8, ADR-0474 결정 1 | 실패(기준 2/200,000. `-a[0-9]+$` 정규식으로 base를 떼는 틀린 구현도 두 base가 갈려 2/200,000) |
| `R-T16 ⑭ 시도 0 멱등키가 -a1·-a2로 끝나는 다른 두 사슬은 섞지 않는다` | 같음 | 결제 20,000원. 취소 ID `refund-a1`·`refund-a2`의 `attempt=0` `CANCELED` 행이 각각 10,000원·`canceled_at=D`: 키 `cancel-refund-a1`·`cancel-refund-a2`. `day(D)` → `refundedCount=2`, `refundedAmount=20,000` | payment §8, ADR-0474 결정 1 | 통과(기준 트리). 시도 0 키에서 `-a{n}`을 떼는 정규식 구현은 base가 `cancel-refund`로 합쳐져 1/10,000으로 실패 |
| `R-T16 ⑭ CANCELED가 아닌 행(REQUESTED·CANCEL_PENDING·FAILED)은 세지 않는다` | 같음 | 결제 100,000원. `attempt=0` `REQUESTED`(canceled_at 빔), `attempt=1` `cancel-{id}-a1` `CANCEL_PENDING`(canceled_at 빔), 다른 사슬 `attempt=0` `FAILED`(canceled_at 빔). `day(D)` → 승인 1/100,000, 환급 `refundedCount=0`, `refundedAmount=0` | payment §8, ADR-0434 결정 5 | 통과(기준 트리, 회귀 가드) |
| 기존 `R-T16 ⑭` 시험 4개, `reconciled-ledger-day.test.ts`, `reconciled-ledger-numbers.test.ts`(회귀) | 같은 파일·단위 파일 | 기존 단언 그대로: KST 경계, `MERCH`·`DEPOSIT_CANCELED`·`FAILED` 제외, 다른 날 승인·환급 분리, PENDING 판정, 숫자 범위 `RangeError` | payment §8, ADR-0434 | 통과(회귀) |

### 8. 명령

```bash
corepack pnpm exec turbo run build --filter=@peaket/payment-svc^...
corepack pnpm --filter @peaket/payment-svc test test/reconciled-ledger-day.test.ts test/reconciled-ledger-numbers.test.ts
# Docker 잠금을 잡고(통합 시험은 Docker 엔진이 필요하다. 없으면 건너뛰지 않고 실패한다)
corepack pnpm --filter @peaket/payment-svc test:integration test-int/reconciled-ledger-day.int.test.ts
corepack pnpm exec turbo run typecheck --filter=@peaket/payment-svc
corepack pnpm lint
python tools/doc-check/check_all.py
```

시험 담당은 기준 트리에서 새 시험을 먼저 돌려 §7의 '기준 트리'란대로 실패(표시 행 한 번 시험·시도 2 표시 시험·다른 날 표시 시험·`-a1` 끝 사슬 시험)와 통과(실제 시도 1·다른 사슬·`-a1`/`-a2` 두 사슬·비 `CANCELED`·기존 회귀)를 확인하고 실패 출력을 `## 실패 확인`에 적는다. 구현 담당은 고친 뒤 위 명령을 모두 돌리고, 합치기 전에는 payment-svc 통합 시험 전체와 이 서비스 원본을 띄우는 ops-svc 통합 시험을 돌린다(CLAUDE.md). Docker 잠금을 잡은 뒤 놓는다. 문서만 고친 계획 단계에서는 `python tools/doc-check/check_all.py`와 `node tools/ci/ledger.mjs --check`를 돌려 본다.

## 실패 확인

기준 트리(제품 코드는 `94856d0fd` 그대로, 계획 커밋 `eb73233a1` 위에 새 시험만 더한 상태)에서 2026-12-18 03:16~03:17 KST에 실제 PostgreSQL 18로 돌렸고, RV-01 시험을 더한 뒤 03:30 KST에 같은 기준 트리에서 다시 돌렸다.

- `corepack pnpm exec turbo run build --filter=@peaket/payment-svc^...` — 성공(5 tasks).
- `corepack pnpm --filter @peaket/payment-svc test test/reconciled-ledger-day.test.ts test/reconciled-ledger-numbers.test.ts` — 2 파일, 18 시험 통과.
- Docker 잠금(`reconciled-ledger-1218-test`)을 잡고 `corepack pnpm --filter @peaket/payment-svc test:integration test-int/reconciled-ledger-day.int.test.ts` — RV-01 시험을 더한 13 시험 중 **4 실패·9 통과**.
  - 실패 1 `R-T16 ⑭ 같은 환급의 표시용 CANCELED 행은 같은 날 실제 행과 함께 한 번만 센다`: 기대 `refundedCount=1`, `refundedAmount=100000`; 실제 `refundedCount=2`, `refundedAmount=200000`.
  - 실패 2 `R-T16 ⑭ 시도 1이 실제 환급이고 시도 2가 표시용 CANCELED 행이면 한 번만 센다`: 기대 `refundedCount=1`, `refundedAmount=100000`; 실제 `refundedCount=2`, `refundedAmount=200000`.
  - 실패 3 `R-T16 ⑭ 다른 날에 생긴 표시용 CANCELED 행은 실제 환급의 날짜를 옮기지 않고 그 날에 세지 않는다`: `day('2026-12-01')`는 통과, `day('2026-12-02')`는 기대 `{reconciled:true, events:[]}`; 실제 `{reconciled:true, events:[{eventId:E1, approvedCount:0, approvedAmount:0, refundedCount:1, refundedAmount:100000}]}`(표시 행이 다른 날에 따로 잡힘).
  - 실패 4 `R-T16 ⑭ 취소 ID가 -a1로 끝나는 사슬의 시도 0 실제 행과 시도 1 표시 행은 한 번만 센다`: 기대 `refundedCount=1`, `refundedAmount=100000`; 실제 `refundedCount=2`, `refundedAmount=200000`.
  - 통과한 새 시험 5개: `앞 시도가 FAILED(SUPERSEDED)로 닫힌 뒤의 시도가 실제 환급이면 한 번 센다`, `서로 다른 두 취소 사슬은 금액이 같아도 각각 한 번 센다`, `서로 다른 결제가 같은 사슬 열쇠를 써도 각각 한 번 센다`(RV-01, 2/200,000), `시도 0 멱등키가 -a1·-a2로 끝나는 다른 두 사슬은 섞지 않는다`, `CANCELED가 아닌 행(REQUESTED·CANCEL_PENDING·FAILED)은 세지 않는다`.
  - 기존 `R-T16 ⑭` 시험 4개는 그대로 통과했다.
- `corepack pnpm exec turbo run typecheck --filter=@peaket/payment-svc` — 성공(9 tasks, RV-01 시험 추가 뒤 다시 돌렸다).
- Docker 잠금은 시험 뒤 놓았다.

## 시험 결과

구현 뒤 2026-12-18 03:38~03:44 KST에 실제 PostgreSQL 18(`postgres:18-alpine`)로 돌렸다.

- `corepack pnpm exec turbo run build --filter=@peaket/payment-svc^...` — 성공(5 tasks).
- `corepack pnpm --filter @peaket/payment-svc exec vitest run test/reconciled-ledger-day.test.ts test/reconciled-ledger-numbers.test.ts` — 2 파일, 18 시험 통과.
- Docker 잠금(`reconciled-ledger-1218-impl`)을 잡고 `corepack pnpm --filter @peaket/payment-svc test:integration test-int/reconciled-ledger-day.int.test.ts` — 1 파일, **13 시험 통과**.
- `corepack pnpm exec turbo run typecheck --filter=@peaket/payment-svc` — 성공(9 tasks).
- `corepack pnpm lint` — 성공(출력 없음, 종료 코드 0).
- `EXPLAIN (ANALYZE, BUFFERS)`(합성 자료, 실제 PostgreSQL 18): 5,000결제·취소 5,500행 → 14.5ms·361 buffers(Hash Anti Join), 200,000결제·취소 200,000행 → 175.9ms·14,414 buffers(Parallel Hash Anti Join). 두 경우 모두 `e`를 `status='CANCELED'` 전체 순차 훑어 해시로 묶었고 `payment_cancel_payment_idempotency_key` 중첩 루프는 고르지 않았다. 하루 몇 번 읽는 보고용 쿼리라 새 색인 없이 200ms 이하이고, 이 묶음에서는 색인을 더하지 않는다(계획 §5.1).
- `python tools/doc-check/check_all.py` — 성공.

## 리뷰

### 시험 리뷰

담당 `reconciled-ledger-1218-review`, 2026-12-18, 대상 `eb73233a1..baa60f2d8`(기준 `94856d0fd`).

**판정: 고침 필요 1(RV-01). 아직 시험을 고정하지 않는다.** 실제 PostgreSQL로 `payment_cancel` 행을 직접 심어 `DrizzleReconciledLedger`·`GetReconciledLedgerDay`를 통해 합계를 단언하는 모양이 맞고, 기준 트리의 실패 네 개(같은 날 표시 행·시도 2 표시 행·다른 날 표시 행·`-a1` 끝 사슬)와 통과 가드 네 개·기존 회귀 네 개도 코드와 일치한다. 다만 사슬 기준 열쇠 `(payment_id, chain_base)` 가운데 `payment_id`로 가르는지 보는 시험이 없다.

#### 고침 필요

| ID | 정도 | 어디가 틀렸나 | 고칠 것 |
| --- | --- | --- | --- |
| RV-01 | 중간 | 계획 §4·§5.1은 사슬 기준 열쇠를 `(payment_id, chain_base)`로 정하는데, 이를 겨누는 시험이 없다. 새 시험 여덟과 기존 네 시험 모두 한 시험에서 취소 행이 붙는 결제가 하나뿐이거나(새 시험 전부) 무작위 멱등키만 써서 다른 결제와 사슬 기준이 겹치지 않는다. 그래서 `not exists`에서 `e.payment_id = c.payment_id` 한 줄만 빼고 같은 `chain_base`·더 작은 `attempt`의 `CANCELED` 행을 막는 틀린 구현이 시험 12개를 모두 통과한다. 그러면 결제 A의 시도 0 `CANCELED`(`cancel-{공유}`)가 다른 결제 B의 시도 1 `CANCELED`(`cancel-{공유}-a1`)를 표시 행으로 오인해 실제 환급을 0으로 놓친다 | `Fix-By: test·plan`. 실제 PostgreSQL 시험에 두 결제가 같은 사슬 기준을 쓰는 경우를 더한다. 예: 같은 회차 `E1`의 결제 A(100,000원)에 시도 0 `CANCELED` `idempotency_key='cancel-{shared}'`, 결제 B(100,000원)에 시도 0 `FAILED`·`fail_reason='SUPERSEDED'` `'cancel-{shared}'`와 시도 1 `CANCELED` `'cancel-{shared}-a1'`을 심고 `day(D)`가 두 사슬을 모두 세어 `refundedCount=2`, `refundedAmount=200,000`(승인 2/200,000)을 단언한다. 이 시험은 기준 트리에서도 통과하는 회귀 가드이므로 계획 §7 표에 이름·단언·기준 트리 칸을 올리고 `## 실패 확인`의 시험 수(12→13)와 통과 목록도 함께 맞춘다 |

#### 확인했으나 문제 없음

- **바뀐 파일·꼬리말·이름**: 시험 커밋 `baa60f2d8`은 `services/payment-svc/test-int/reconciled-ledger-day.int.test.ts`와 이 계획 파일(`## 실패 확인`, 담당 표 test 줄)만 바꿨다. 꼬리말은 `Role: test`·`Agent-Session: reconciled-ledger-1218-test`·`Agent-Model: deepseek-v4.1-flash`·`Batch: FIX-reconciled-ledger-double-2026-12-18`로 맞고, 계획 커밋이 아닌 시험 커밋이라 `Batch-Grade`가 없다. 새 시험 여덟의 이름은 모두 `R-T16 ⑭`와 설명 이름을 달고 계획 §7 표의 이름과 글자까지 같다.
- **기존 시험·도우미**: 기존 `R-T16 ⑭` 시험 네 개의 이름·단언은 그대로다. 도우미 확장은 기본값이 예전 모양을 그대로 재현한다(`payment.cancelled_amount` 기본 0, `cancel`의 `attempt=0`·무작위 키·`full_cancel=false`·`expected_balance=amount`·`created_at=canceled_at=at`·`fail_reason` 빔). 단위 시험 두 파일은 이 작업 폴더에서 다시 돌려 18개 통과를 확인했다.
- **기준 트리 실패**: 기록된 12개 중 4실패·8통과가 코드와 맞는다. 기준 환급 쿼리는 그날의 모든 `status='CANCELED'` 행을 세므로 `같은 날 표시 행` 시험 → 2/200,000, `시도 1 실제+시도 2 표시` 시험 → 2/200,000, `다른 날 표시` 시험의 `D2` → 승인 0/환급 1/100,000, `-a1 끝 사슬` 시험 → 2/200,000이 되어 계획 §7의 '기준 트리' 칸과 맞는다. 통과 가드 넷(SUPERSEDED 뒤 시도 1, 서로 다른 두 사슬, `-a1`·`-a2` 두 사슬, 비 `CANCELED` 행)과 기존 네 시험도 기준 트리에서 통과한다. 이 작업 폴더에는 Docker가 없어 통합 시험은 다시 돌리지 못했고, 기록과 코드를 대조했다.
- **픽스처·격리**: 표시 행은 `satisfyWithPriorCancel`이 넣는 모양과 맞다(`attempt>=1`, `idempotency_key='cancel-{id}-a{attempt}'`, `status='CANCELED'`, 실제 행과 같은 `amount`, `full_cancel=false`, `expected_balance=amount`(=`max(prior.expectedBalance, amount)`), `created_at=canceled_at` 같은 값). `FAILED(SUPERSEDED)` 행은 `canceled_at` 빔, 진행 중 행은 `canceled_at` 빔으로 실제 쓰기 경로와 같고, 0021·0024의 CHECK(`attempt` 0~3, `expected_balance>=amount`, `fail_reason`은 `FAILED`에만 `SUPERSEDED`·`REFUND_ACCOUNT_INVALID`)와 `(payment_id, idempotency_key)` 유일 색인에도 걸리지 않는다. `beforeEach`가 `payment`·`payment_cancel`·`reconciliation_run`을 비우고, 모든 시각은 고정 KST라 결정적이다.
- **틀린 구현**: 표시 행을 빼지 않는 기준 구현, 시도 0 키에서도 `-a1`을 떼는 구현(`-a1 끝 사슬` 시험이 실패하고, `-a1·-a2 두 사슬` 시험은 base가 합쳐져 대표를 하나만 고르는 구현을 잡는다), `attempt>0`을 모두 빼는 구현(`SUPERSEDED 뒤 시도 1`·`시도 1 실제+시도 2 표시` 시험이 실제 시도 1 환급에서 0을 내 실패), 사슬 기준 없이 결제나 금액으로 묶는 구현(`서로 다른 두 사슬` 시험이 1/100,000을 내 실패), 날짜를 먼저 걸러 표시 행을 그날 대표로 세는 구현(`다른 날 표시` 시험의 `D2`가 `events: []` 기대를 깨고 실패), `reason`·`full_cancel`·`expected_balance` 같은 행 칸을 표시 여부 표지로 쓰는 구현(실제 행과 표시 행을 같은 값으로 심어 `같은 날 표시 행` 시험이 0을 내 실패)은 잡는다. 남은 것은 `payment_id`를 빼고 사슬 기준만으로 묶는 구현(RV-01)이다.

#### 다시 보기(2026-12-18, a10d65533)

담당 `reconciled-ledger-1218-review`, 대상 `aa81c1ca6..a10d65533`(RV-01 반영). 바뀐 파일은 이 계획 파일과 `services/payment-svc/test-int/reconciled-ledger-day.int.test.ts`뿐이고 제품 코드는 그대로다. 꼬리말은 `Role: review-fix`·`Fix-By: test`·`Finding: RV-01`과 같은 `Agent-Session: reconciled-ledger-1218-test`·모델·`Batch`다. 기존 시험의 이름·단언은 그대로고 새 시험 하나만 더했다. 계획 §7 표에 새 행, `## 실패 확인`에 13개 중 4실패·9통과와 통과 목록, 담당 표 test 줄이 함께 반영됐다.

| ID | 지적 | 닫힘 확인 | 상태 |
| --- | --- | --- | --- |
| RV-01 | `payment_id`로 사슬을 가르는지 보는 시험 없음 | 새 시험 `R-T16 ⑭ 서로 다른 결제가 같은 사슬 열쇠를 써도 각각 한 번 센다`가 같은 회차 `E1`의 두 결제 A·B(각 100,000원, `CANCELED`, `cancelled_amount=100,000`)에 같은 무작위 취소 ID `shared`를 쓴다. 결제 A는 시도 0 `cancel-{shared}` `CANCELED` `canceled_at=D 13:00`; 결제 B는 시도 0 `cancel-{shared}` `FAILED`·`fail_reason='SUPERSEDED'`·`canceled_at` 빔 뒤 시도 1 `cancel-{shared}-a1` `CANCELED` `canceled_at=D 13:00:02`다. `(payment_id, idempotency_key)` 유일 색인은 다른 결제의 같은 키를 허용하므로 심기가 되고, `FAILED(SUPERSEDED)`·`attempt` 0~3·`expected_balance>=amount` CHECK에도 맞는다. 바깥 행은 결제 B의 시도 1 하나뿐이고 같은 결제 B에 더 작은 `attempt`의 `CANCELED` 행이 없으므로 바른 구현은 두 행을 모두 세어 `refundedCount=2`, `refundedAmount=200,000`(승인 2/200,000)이다. `not exists`에서 `e.payment_id = c.payment_id`를 빼고 `chain_base`만으로 묶는 틀린 구현은 결제 A의 시도 0 `CANCELED`가 결제 B의 시도 1 `CANCELED`를 표시 행으로 막아 1/100,000을 내 이 시험에서 실패한다. 기준 트리는 두 `CANCELED` 행을 모두 세므로 2/200,000으로 통과한다(기록의 4실패·9통과와 맞음). 시험 이름은 `R-T16 ⑭`와 설명 이름을 달고 계획 §7 새 행의 단언·기준 트리 칸과 같다 | 닫힘 |

**판정: 통과. RV-01이 닫혔다. 시험을 고정한다(고정 커밋 a10d65533).**

확인한 것: 이 작업 폴더에서 바뀐 파일은 위 둘뿐이고 기존 시험을 약하게 바꾼 곳은 없다. Docker가 없어 통합 시험은 다시 돌리지 못했고, 기록된 13개 중 4실패·9통과(RV-01 시험은 기준 트리에서 통과, 틀린 구현 두 갈래는 실패)를 코드와 대조했다.

### 구현 리뷰

리뷰 담당 `reconciled-ledger-1218-implreview`, 2026-12-18, 대상 `9f5c94dc2`(시험 고정 `1478a0935`).

**판정: 통과. 고침 필요 없음.**

고침 필요 지적(IR-NN) 없음. 확인했으나 문제 없음:

- **판정 기준과 구현 대조(계획 §4·§5.1)**: `git diff 1478a0935..9f5c94dc2`가 바꾼 제품 코드는 `services/payment-svc/src/modules/payment/adapters/db/drizzle-reconciled-ledger.ts` 하나이고, 환급 서브쿼리의 `not exists`가 계획 §5.1의 참고 SQL과 같은 뜻이다. 안쪽 `e`는 `e.payment_id = c.payment_id`·`e.status = 'CANCELED'`·`e.attempt < c.attempt`로 좁히고, 사슬 기준 `chain_base`는 `attempt = 0`이면 멱등키 전체, `attempt >= 1`이면 `left(idempotency_key, char_length(idempotency_key) - char_length('-a' || attempt::text))`로 그 시도의 `-a{n}`만 뗀다. 그래서 취소 ID가 `-a1`로 끝나는 시도 0(`cancel-refund-chain-a1`)은 자르지 않고 시도 1 표시 행(`cancel-refund-chain-a1-a1`)과 같은 기준으로 묶이며, `attempt` CHECK(0~3)와 `confirmedCancelIdemKey`가 만드는 키 꼴과 맞는다. 바깥 날짜 경계 `>= $1`·`< $2`와 `payment` TICKET·`event_id` 필터, 승인 서브쿼리·`runsFor`·`safe()`·`byEvent` 합치기는 그대로다.
- **A급 돈 불변식**: 안쪽 `e`에는 날짜 조건이 없어 사슬 대표를 모든 날짜의 `CANCELED` 행에서 먼저 고르고, 바깥 `c`의 `canceled_at`으로 그날 합에 넣는다. 같은 사슬에 시도 0 실제 행과 시도 1 표시 행이 같은 날이거나 다른 날이어도 실제 행의 날에 한 번만 세고, 시도 0이 `FAILED(SUPERSEDED)`면 `status = 'CANCELED'` 조건 때문에 시도 1 실제 환급을 막지 않으며, 시도 1 실제+시도 2 표시는 시도 1만 센다. 사슬 기준이 `(payment_id, chain_base)`라 다른 두 취소 사슬과 다른 결제가 같은 키를 쓰는 경우(RV-01)도 각각 세고, `REQUESTED`·`CANCEL_PENDING`·`FAILED` 행과 `canceled_at`이 빈 대표는 기존대로 그날 합에 들지 않는다. 원장 누적액(`payment.cancelled_amount`)·쓰기 경로·상태 불변식은 바뀌지 않는다.
- **동시 실행·되돌림·장애·멱등**: 바뀐 것은 `totals`의 읽기 SELECT 하나뿐이고 트랜잭션·잠금·쓰기·Outbox·gRPC 계약·조립이 그대로다. 같은 자료에 다시 불러도 같은 합을 주며, 두 쿼리의 `Promise.all`과 읽기 전용 성질도 전과 같다. 스키마 변경이 없어 마이그레이션·색인이 필요 없고 되돌리기는 파일 하나 되돌리기로 끝난다. SQL은 `$1`·`$2` 바인딩만 쓰고 입력 문자열을 이어 붙이지 않으며, 새 로그·오류 응답·개인정보·외부 호출이 없다(보안·ASVS 적용 행 변화 없음).
- **시험과 틀린 구현**: 고정 시험 `services/payment-svc/test-int/reconciled-ledger-day.int.test.ts`는 `DrizzleReconciledLedger`·`GetReconciledLedgerDay` 바깥 경계를 실제 PostgreSQL로 지나 금액·건수·승인 합·`events: []`까지 값으로 단언한다. 표시 행 제외(`not exists` 없음·날짜 먼저 거르기), `attempt > 0` 일괄 제외, `-a{n}` 정규식 절단, 결제·금액 단위 묶기(`payment_id` 없음)를 각각 실패시키고, `FAILED(SUPERSEDED)` 뒤 시도 1·다른 사슬·`-a1`/`-a2` 두 사슬·비 `CANCELED` 행·기존 회귀는 통과 가드다. 구현 커밋은 시험 파일을 고치지 않았고 꼬리말(`Role: impl`·`Agent-Session`·`Agent-Model`·`Batch`)과 바꾼 파일이 맞다. 이 작업 폴더에서 단위 시험 두 파일 18개 통과와 `python tools/doc-check/check_all.py`(오류 0, 경고 20)·`node tools/ci/ledger.mjs --check`(장부 맞음)를 다시 확인했다. 이 환경에는 Docker CLI가 없어 통합 시험 13개와 `EXPLAIN`은 다시 돌리지 못했고, 기록된 13개 통과와 `EXPLAIN`(5,000결제·취소 5,500행 14.5ms·361 buffers, 200,000결제·취소 200,000행 175.9ms·14,414 buffers)을 코드·계획과 대조했다.
- **성능·색인·문서**: 새 조건은 같은 결제의 `CANCELED` 행을 해시/안티 조인으로 견주며, 기존 0033 부분 색인(`payment_cancel_settled_idx`)이 바깥 날짜 범위에 쓰일 수 있고 안쪽은 계산 열 비교라 전체 `CANCELED` 행을 훑는다. 20만 행에서 176ms 이하이고 대사 보고 읽기는 하루 몇 번이라 계획 §5.1의 결정대로 새 색인·마이그레이션을 더하지 않는다. 정본 문장도 구현과 맞다: `docs/features/payment.md` §4.1은 표시용 `CANCELED` 행이 `payment.cancelled_amount`와 대사 완료 원장 환급에 들지 않는다고 잇고, §8은 같은 취소 ID의 시도(`cancel-{cancellationId}`·`-a{n}`)마다 시도 번호가 가장 작은 `CANCELED` 행 하나를 그 행의 `canceled_at`이 든 KST 하루에 세며 표시 행이 다른 날이어도 실제 날에만 세고 `FAILED(SUPERSEDED)` 뒤 시도는 세고 시도 0 키는 자르지 않는다고 적는다. `docs/features/settlement.md` §4.1은 정산 환급이 `payment.cancelled_amount`에서 오고 대사 완료 원장 환급도 같은 규칙으로 표시 행을 뺀다고 적는다. 세 문장 모두 실제 코드·계획 §5.2와 어긋나지 않는다.
- **자주 놓친 결함**: KST 경계 양쪽과 다른 날 경계(23:59:59·00:00:01), `MERCH`·`DEPOSIT_CANCELED`·`FAILED` 제외, 다른 날 표시 행, 사슬 키 충돌, 금액이 같은 두 사슬을 양쪽에서 단언한다. 시험 이름은 `R-T16 ⑭`와 계획 §7 표에 맞고, 기존 시험 단언을 약하게 바꾼 곳이 없다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | reconciled-ledger-1218-plan | deepseek-v4.1-flash | 2026-12-18T02:36+09:00 | 2026-12-18T03:04+09:00 |
| test | reconciled-ledger-1218-test | deepseek-v4.1-flash | 2026-12-18T03:15+09:00 | 2026-12-18T03:19+09:00 |
| review | reconciled-ledger-1218-review | deepseek-v4.1-flash | 2026-12-18T03:20+09:00 | 2026-12-18T03:25+09:00 |
| test | reconciled-ledger-1218-test | deepseek-v4.1-flash | 2026-12-18T03:29+09:00 | 2026-12-18T03:32+09:00 |
| review | reconciled-ledger-1218-review | deepseek-v4.1-flash | 2026-12-18T03:33+09:00 | 2026-12-18T03:34+09:00 |
| impl | reconciled-ledger-1218-impl | deepseek-v4.1-flash | 2026-12-18T03:35+09:00 | 2026-12-18T03:44+09:00 |
| review | reconciled-ledger-1218-implreview | deepseek-v4.1-flash | 2026-12-18T03:47+09:00 | 2026-12-18T03:56+09:00 |

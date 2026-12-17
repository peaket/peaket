# 작업 계획: FIX-invariant-p7-refund-2026-12-18 — 불변식 검사 P7 환급 불일치 검사 설계를 정한다

- **묶음**: `FIX-invariant-p7-refund-2026-12-18`(FR-047, POL-014, P7, P8). **B등급**(불변식 검사 도구·출시 전 검사 항목, 소유자 결정 D18-3). 계획 → 시험 → 시험 리뷰 → 구현 → 구현 리뷰.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/ticket-cancel-refund-1217`, 가지 `feature/invariant-p7-refund-2026-12-18`, 기준 `origin/develop` `eb2213d84`.
- **출처**: `docs/lanes/owner-decisions-2026-12-18.md` D18-3, `docs/lanes/lane2-cleanup.md` '출시 전에 소유자에게 다시 물을 것' 3번, [FIX-refund-retry-2026-12-16](FIX-refund-retry-2026-12-16.md) §7, [FIX-va-refund-settle-2026-12-17](FIX-va-refund-settle-2026-12-17.md) §9 '불변식 검사기'.
- **정본**: `docs/verification.md` §2.5 '장애 주입과 기록 검사'·§3.10 'v1 합본 측정 규칙', `docs/features/payment.md` §13 'v0 결제·발권', `docs/features/transfer-refund.md` §11 R-T54, `docs/data.md`의 `order_cancellation.refund_amount`·`payment.cancelled_amount`·`payment.failure_category`.
- **말 풀이**: '검사기'는 `services/invariant-checker`의 명령 `peaket-invariants`다. '결제 원장'은 payment DB의 `payment` 행이고 그 누적 취소액 칸이 `cancelled_amount`다. '취소 행'은 purchase DB의 `order_cancellation` 한 줄이다. '결제사 기록'은 시험 기록 NDJSON의 `pg_charge` 줄(PG 시뮬레이터 원장 한 건)이고 그 취소 누적액 칸이 `canceled_amount`다. '재량 면제'는 취소 수수료로 뗀 돈을 더 돌려주는 승인 예외 환불이다. '㉮'·'㉰'는 앞 두 계획이 제안한 위반 이름이다.

## 계획

### 1. 목표와 비목표

- **목표**: 소유자 결정 D18-3대로 출시 전 불변식 검사에 **P7(취소 행과 결제 원장의 환급 불일치: 이중 환불·덜 준 환불)**과 **P8(결제사 취소 합과 결제 원장의 환급 불일치)**을 더한다.
  - P7은 한 주문의 `order_cancellation` 취소 행과 `payment.cancelled_amount`를 두 방향으로 견준다: 결제 원장 누적 취소액이 VOIDED가 아닌 취소 행 `refund_amount` 합보다 크면 이중 환불(㉮), `REFUNDED` 취소 행 합이 결제 원장 누적 취소액보다 크면 덜 준 환불(㉰)이다.
  - P8은 시험 기록 `pg_charge`의 승인된 결제사 취소 합(`canceled_amount`)과 `payment.cancelled_amount`를 두 방향으로 견준다. 결제사 취소가 원장보다 크거나(PG가 더 돌려줌), 원장 누적 취소액이 결제사 취소 합보다 큰 경우(원장만 더 셈)를 잡는다.
  - 검사기 불변식 수는 17개에서 19개가 된다(P7·P8은 P6 다음, M1 앞). `docs/verification.md` §2.5와 v0 검사 뷰(`v0_check`), 하드코딩된 ID 목록·시험 기대값을 함께 맞춘다.
- **비목표**
  - payment-svc·purchase-svc·pg-simulator의 제품 코드, DB 스키마·마이그레이션, 계약·생성물, 화면, 부하 실행기 로직은 바꾸지 않는다. v0 검사 뷰(`v0_check`)에 검사기가 읽을 칸을 더하는 마이그레이션 하나만 예외다(읽기 전용 뷰, v0 표 자체는 그대로다).
  - 제안 ㉯(같은 승인 ID·주문의 VOIDED가 아닌 재량 면제 행 둘 이상)는 넣지 않는다. D18-3은 돈의 합 비교만 정했고, ㉯는 `approval_id`·`approval_kind` 칸을 더 읽어야 하며 돈 불일치와 다른 규칙이다. 필요하면 뒤 묶음으로 분리한다.
  - P1~P6·M1~M5의 판정, 공개 CLI·CSV 형식(`invariants.csv`·`invariants-detail.ndjson`), SKIPPED 까닭 세 갈래는 바꾸지 않는다.
  - P7·P8은 시험 뒤 검사기 불변식이지 운영의 1분 대조(ADR-0106)나 새 경보가 아니다. 기존 데이터를 고치거나 RB-19를 바꾸지 않는다.
  - P7에 기다리는 시간(유예)을 두지 않는다. 취소 행이 결제 호출보다 먼저 적히고 결제 원장 누적 취소액이 `REFUNDED`보다 먼저 적히므로 두 부등식 모두 기다리지 않고 성립한다(앞 두 계획의 판단과 같다).
  - `payment_cancel` 행 합으로 P7을 세지 않는다. `satisfyWithPriorCancel`이 돈을 더하지 않고 남기는 표시용 `CANCELED` 행이 있어 거짓 위반이 된다(FIX-refund-retry §7, D18-4와 같은 까닭).
  - `docs/lanes/`의 소유자 결정·정리 목록과 생성 장부(`docs/review/ledger/`, `docs/perf-ledger/runs/`)는 건드리지 않는다. 기록 역할이 따로 갱신한다.

### 2. 재현

- 지금 검사기는 `services/invariant-checker/src/invariants.ts`에 17개(Q1·Q2, S1~S4, P1~P6, M1~M5)만 둔다. 환급 금액을 보는 항목은 하나도 없다: P1·P2는 주문마다 승인이 둘 이상인지만 보고, P3~P6은 결제와 발권을 보며, M4는 정산서끼리만 본다.
- `services/invariant-checker/src/tables.ts`와 `sql/tables.sql`은 `payment.cancelled_amount`·`payment.failure_category`·`order_cancellation.refund_amount`를 읽지 않는다. `order_cancellation`은 `id·order_id·ticket_id·status`만, `payment`는 `cancelled_amount`·`failure_category` 없이 읽는다. 그래서 지금 검사기로는 다음 상태를 모두 넣어도 P7·P8 줄이 없고 17개 결과만 나온다(다른 불변식을 건드리지 않게 주문 사건·승인 시각을 맞춘 씨앗에서).
  - 이중 환불: 주문 `REFUNDED`, 취소 행 `REFUNDED` 100,000원 하나, `payment.cancelled_amount = 150,000원`(또는 취소 행 없이 100,000원).
  - 덜 준 환불: 주문 `REFUNDED`, 취소 행 `REFUNDED` 100,000원 하나, `payment.cancelled_amount = 70,000원`. FIX-va-refund-settle §9가 제안한 ㉰ 모양이다.
  - 결제사-원장 어긋남: `payment.cancelled_amount = 30,000원`인데 시험 기록 `pg_charge.canceled_amount = 50,000원`(또는 반대).
- 앞 계획들의 재현은 이 상태를 실제 돈의 흐름으로 만들었다: 승인 환불이 새 취소 ID로 두 번 나가면 원장 누적 취소액이 취소 행 합을 넘고(FIX-refund-retry §2 A·A4·A5), 가상계좌 표 둘을 환불할 때 한 장 값만 나가고 두 행이 `REFUNDED`가 되면 `REFUNDED` 행 합이 원장을 넘는다(FIX-va-refund-settle §2.1). P7·P8은 그 결과 상태를 DB와 시험 기록에서 직접 잡는지 검사한다.
- 계획 단계에서는 제품·시험 코드를 쓰지 않았다. 시험 담당이 실제 PostgreSQL 18에서 새 시험을 먼저 넣어 기준 트리의 결과(17개만 나오고 P7·P8이 없어 새 시험이 실패하는 것)를 `## 실패 확인`에 적는다.

### 3. 원인

1. **환급 불변식이 없다.** 검사기는 결제 원장의 취소액과 취소 행의 환급액을 읽지 않는다. 그래서 이중 환불처럼 원장이 취소 행보다 많이 돌려준 상태와 덜 준 환불처럼 `REFUNDED` 행이 원장보다 큰 상태가 모두 검사 결과에 PASS로 남는다. 두 상태는 앞선 두 묶음의 결함 재현에서 실제로 나왔고, `payment.cancelled_amount`와 `order_cancellation.refund_amount`가 이미 정본 칸인데도 검사기가 읽지 않았다.
2. **결제사 취소 합과 원장을 견주는 항목도 없다.** P2는 결제사 승인이 둘인지만, P6은 결제사 승인이 있는데 원장 승인이 없는지만 본다. `pg_charge.canceled_amount`(결제사가 실제로 취소한 누적액)와 `payment.cancelled_amount`(원장이 적은 누적 취소액)를 맞춰 보는 항목이 없어, 결제사에서 취소가 더 나갔는데 원장이 덜 적거나 원장만 더 센 경우를 잡지 못한다.
3. **행 합을 셀 때 제외해야 하는 상태가 있다.**
   - `VOIDED` 취소 행: 무효로 끝난 취소는 환급 의무가 아니다. 합에 넣으면 취소가 무효화된 뒤의 원장 취소(IR-05 꼴)를 가리거나 반대로 이미 VOIDED인 금액을 다시 세게 된다. VOIDED는 두 합(비VOIDED 합·REFUNDED 합) 모두에서 뺀다.
   - `COMPENSATED` 주문: 발권 전 전액 취소(보상)는 `order_compensation`과 `CancelPayment`가 `payment.cancelled_amount`를 늘리지만 `order_cancellation` 행을 만들지 않는다. 또 보상 결제 취소가 끝나고 주문 T20(`COMPENSATED`)이 커밋되기 전 창에는 주문 상태가 `APPROVED`로 남는다. 그래서 P7 대상은 주문 상태를 `CONFIRMED`·`PARTIALLY_REFUNDED`·`REFUNDED`로 좁히거나 VOIDED가 아닌 취소 행이 있을 때만 보고, `COMPENSATED`는 명시적으로 뺀다.
   - `MERCH` 결제: 굿즈·부가 상품 환급은 core-svc `merch_refund`와 payment-svc `payment_cancel`에 있고 purchase-svc `order_cancellation`에는 없다. P7이 `MERCH`를 보면 취소 행이 없어 원장 취소액이 늘 위반으로 나온다. P7은 `payment.order_kind = 'TICKET'`만 본다. P8은 결제사와 원장이 둘 다 있는 결제면 되므로 `TICKET`·`MERCH` 모두 본다.
   - 입금 전 취소(`payment.failure_category = 'DEPOSIT_CANCELED'`): 결제사에서는 전액 취소(`canceled_amount = amount`)로 보이지만 결제 원장은 `cancelled_amount`를 늘리지 않고 `FAILED`로 남긴다(마이그레이션 0014 주석, 정산·대사 완료 원장도 이 행을 뺀다). P8이 빼지 않으면 입금 전 취소마다 거짓 위반이 난다. 그래서 `payment.failure_category`를 읽어 이 범주를 뺀다.
   - `payment_cancel`의 표시용 `CANCELED` 행: 앞 취소가 이미 반영된 것을 새 시도가 알아낼 때 `payment.cancelled_amount`를 늘리지 않고 남기는 행이다(`satisfyWithPriorCancel`). `payment_cancel` 합을 쓰면 이 행 때문에 원장보다 합이 커져 거짓 ㉰가 난다. P7은 `payment_cancel`을 보지 않고 `order_cancellation`만 본다.
   - 포트원 주문 참조 접두어: P2·P6처럼 `rec_pg_charge.order_ref`가 `pay-{주문 ID}`이면 `pay-`를 벗겨 결제 원장 `order_id`와 맞춘다.
4. **이유 없이 기다리지 않는다.** 결제 취소 경로는 `order_cancellation` 행을 먼저 적고 payment-svc를 부르며, payment-svc는 결제사 성공 뒤 같은 트랜잭션에서 `payment.cancelled_amount`를 늘린다. purchase-svc는 그 답을 받아 행을 `REFUNDED`로 바꾼다. 그래서 진행 중 행(`REQUESTED`·`REFUND_PENDING`)은 원장보다 커도 되고, 원장이 행 금액만큼 먼저 반영돼 행이 아직 `REFUNDED`가 아니어도 비VOIDED 합 안이면 통과한다. 기다리는 시간을 두지 않아도 거짓 위반이 나지 않는다.

### 4. 판정

#### 4.1 P7 — `환불 불일치(취소 행과 결제 원장)`

- **정의 파일**: `services/invariant-checker/sql/p7_refund_mismatch.sql`, `requires: ['payment', 'purchase_order', 'order_cancellation']`, 기록 필요 없음.
- **대상 주문·결제**: `payment.order_kind = 'TICKET'`이고, `payment.order_id`로 찾은 `purchase_order.status`가 `CONFIRMED`·`PARTIALLY_REFUNDED`·`REFUNDED`이거나 그 주문에 `order_cancellation.status <> 'VOIDED'`인 행이 하나 이상 있는 결제. 단 주문 상태가 `COMPENSATED`이면 뺀다(주문 행이 없어도 VOIDED가 아닌 취소 행이 있으면 본다).
- **합**
  - `active` = 그 주문의 `order_cancellation` 가운데 `status <> 'VOIDED'`인 행의 `coalesce(sum(refund_amount), 0)`. `REQUESTED`·`REFUND_PENDING`·`REFUNDED`를 모두 센다.
  - `refunded` = 그 주문의 `order_cancellation` 가운데 `status = 'REFUNDED'`인 행의 `coalesce(sum(refund_amount), 0)`.
  - `ledger` = `payment.cancelled_amount`.
- **위반**
  - ㉮ `ledger > active` → `kind=ledger_gt_rows`. 결제 원장이 돌려준 돈을 뒷받침하는 취소 행이 없다(이중 환불, 행 없는 원장 취소, VOIDED 뒤 원장 취소 포함).
  - ㉰ `refunded > ledger` → `kind=refunded_gt_ledger`. `REFUNDED`로 끝난 취소 행이 원장이 적은 누적 취소액보다 크다(덜 준 환불: 지연 환급 계좌 두 장 가운데 한 장 값만 나갔는데 두 행이 `REFUNDED`가 된 경우 등).
- **통과할 것**: `ledger = active = refunded`; 진행 중 행만 있고 `ledger = 0`; 진행 중 행이 있고 `ledger`가 그 행 금액과 같음(원장이 먼저 반영된 순간); `REQUESTED` 100,000원 + `REFUNDED` 0원에 `ledger = 100,000원`(㉮·㉰ 모두 거짓); 여러 표의 VOIDED 아닌 행 합이 원장과 같음; VOIDED 행은 합에서 빠짐; `MERCH` 결제·`COMPENSATED` 주문·대상 상태가 아니고 취소 행도 없는 결제.
- **한 주문에 한 줄**: ㉮와 ㉰는 `active >= refunded`이므로 동시에 참일 수 없다. 위반 주문 하나에 `subject = order_id`, `detail`은 아래 꼴의 한 줄로 낸다(큰 금액은 정수 원, 없는 주문 상태는 `none`).
  - `kind=ledger_gt_rows ledger=150000 active=100000 refunded=100000 order_status=REFUNDED`
  - `kind=refunded_gt_ledger ledger=70000 active=100000 refunded=100000 order_status=REFUNDED`
- **한계**: 주문 안 표별로 어느 행이 얼마를 받았는지까지는 가르지 않는다. 합으로만 견주므로 한 주문의 한 행이 100,000원 `REFUNDED`이고 다른 행이 0원 `REFUND_PENDING`인데 원장이 100,000원이면 통과한다(정본의 돈 흐름에서 나오는 상태이며 앞 계획들의 합 단언과 같은 뜻이다).

#### 4.2 P8 — `환불 불일치(결제사 취소와 결제 원장)`

- **정의 파일**: `services/invariant-checker/sql/p8_pg_cancel_vs_ledger.sql`, `requires: ['payment']`, `records: true`.
- **대상 결제**: `payment.failure_category IS DISTINCT FROM 'DEPOSIT_CANCELED'`인 모든 `order_kind` 결제 가운데, 승인된(`rec_pg_charge.approved_at IS NOT NULL`) 결제사 기록이 같은 결제사·주문 ID로 있거나 `payment.cancelled_amount > 0`인 행. 입금 전 취소는 뺀다. 아직 승인 기록도 없고 원장 취소액도 0인 결제는 견줄 것이 없어 넣지 않는다.
- **결제사 취소 합**: `rec_pg_charge`에서 `approved_at IS NOT NULL`인 행만 골라 `pg`와 정규화한 주문 참조(포트원은 `^pay-`를 벗긴 `order_ref`, 그 밖은 그대로)로 묶어 `count(*)`(승인 기록 수)와 `coalesce(sum(canceled_amount), 0)`을 구한다. 같은 주문의 승인 기록이 둘 이상이면 취소액을 합한다(P2가 이중 승인을 따로 잡는다).
- **원장 취소액**: `payment.cancelled_amount`.
- **위반**
  - `pg_canceled > ledger` → `kind=pg_gt_ledger`. 결제사가 취소한 합이 원장 누적 취소액보다 크다(결제사에서 돈이 더 나갔는데 원장이 덜 적음).
  - `ledger > pg_canceled` → `kind=ledger_gt_pg`. 원장 누적 취소액이 결제사 취소 합보다 크다(원장만 더 셈). 승인 기록이 아예 없으면 `pg_canceled=0`, `pg_records=0`으로 이 위반이다(기록이 그 결제사의 전체 원장이라는 전제, P2·P6와 같다).
- **통과할 것**: `pg_canceled = ledger`(SIMULATOR·TOSS, PORTONE `pay-` 접두어 포함); 결제 원장 취소액 0이고 승인 기록도 없거나 canceled_amount 0; `DEPOSIT_CANCELED` 행; `approved_at`이 빈 기록은 합에서 빠짐; 다른 결제사의 기록은 그 결제의 기록으로 보지 않음(결제사가 다르면 기록이 없는 것으로 센다).
- **한 주문에 한 줄**: `subject = payment.order_id`, `detail`은 아래 꼴.
  - `kind=pg_gt_ledger ledger=30000 pg_canceled=50000 pg_records=1 pg=SIMULATOR order_kind=TICKET`
  - `kind=ledger_gt_pg ledger=50000 pg_canceled=30000 pg_records=1 pg=TOSS order_kind=TICKET`
  - `kind=ledger_gt_pg ledger=50000 pg_canceled=0 pg_records=0 pg=PORTONE order_kind=MERCH`
- **한계**: 승인 기록은 결제사·주문 ID가 같고 `approved_at`이 있어야 그 결제의 기록으로 본다. 기록에 그 결제의 승인 기록이 없으면 결제사 취소 합을 0으로 보므로, 시험 기록을 일부만 넣는 실행에서는 원장에 취소액이 있는 결제가 `ledger_gt_pg`(`pg_records=0`)로 나올 수 있다(기록이 그 결제사의 전체 원장이라는 전제, P2·P6와 같다). 같은 주문에 결제 행이 둘 이상이면 P1이 따로 잡고 P8은 결제 행마다 같은 `subject`를 낼 수 있다. 정상 운영에서는 `payment.order_id`가 유일하다.

#### 4.3 검사 목록과 문서

- `INVARIANTS` 차례는 Q1, Q2, S1~S4, P1~P6, **P7, P8**, M1~M5로 19개다.
  - P7: `name: '환불 불일치(취소 행과 결제 원장)'`, `file: 'p7_refund_mismatch.sql'`, `requires: ['payment', 'purchase_order', 'order_cancellation']`.
  - P8: `name: '환불 불일치(결제사 취소와 결제 원장)'`, `file: 'p8_pg_cancel_vs_ledger.sql'`, `requires: ['payment']`, `records: true`.
- `docs/verification.md` §2.5에서 불변식 수를 17개에서 19개로 고치고 P7·P8의 대상·제외·두 방향을 적는다. P8은 주문 종류와 상관없이 보되 입금 전 취소를 뺀다고 적는다. `docs/verification.md` §3.10 K7 ①의 v0 불변식 목록(`S1·S4·P1~P6`)도 `P1~P8`로 고치고, v1 기대 SKIPPED 목록은 S3·P5 그대로임을 밝힌다(P7·P8은 v1에도 원본 표와 기록이 있어 세어지고 PASS여야 한다).

### 5. 설계

#### 5.1 검사기가 읽는 표·칸 (`services/invariant-checker/src/tables.ts`, `sql/tables.sql`)

- `order_cancellation`의 고정 칸에 `refund_amount`를 더한다(개인정보 칸 없음).
- `payment`의 고정 칸에 `cancelled_amount`와 `failure_category`를 더한다(개인정보 칸 없음). 주석에 P7은 `TICKET`만, P8은 `DEPOSIT_CANCELED`를 뺀 모든 종류를 본다고 적는다.
- `sql/tables.sql`의 임시 표 형을 맞춘다(금액은 `bigint`로 넓혀 받는다):
  - `order_cancellation`: `refund_amount bigint`(빈 테스트 표에서 NULL이 올 수 있어 nullable, SQL은 `coalesce`로 합산).
  - `payment`: `cancelled_amount bigint NOT NULL DEFAULT 0`, `failure_category text`.
- `services/invariant-checker/test-int/postgres.ts` 시험 픽스처의 `payment` 표에 `cancelled_amount int NOT NULL DEFAULT 0`, `failure_category text`를 더하고, `order_cancellation.refund_amount`는 기존 행이 넣는 기본값을 깨지 않게 `DEFAULT 0`을 둔다(실제 purchase 스키마는 NOT NULL).
- v0 검사 뷰: `services/v0-monolith/migrations/0004_v0_check_refund_columns.sql`(새, `migrations/meta/_journal.json`에 항목 추가)에서 `v0_check.order_cancellation`과 `v0_check.payment`를 `CREATE OR REPLACE VIEW`로 다시 만들어 끝에 칸을 더한다.
  - `v0_check.order_cancellation`: 기존 `id, order_id, ticket_id, status` 뒤에 `NULL::bigint AS refund_amount`(빈 뷰).
  - `v0_check.payment`: 기존 `id, order_id, event_id, pg, amount, status, approved_at, order_kind` 뒤에 `0::bigint AS cancelled_amount`, `NULL::text AS failure_category`. v0에는 환불이 없으므로 원장 취소액은 늘 0, 실패 범주는 빈 값이다.
- `services/v0-monolith/test-int/invariants.int.test.ts`의 `CIFIX2 ①ⓐ`가 `SOURCE_TABLES`의 모든 칸을 뷰가 내는지 보므로 새 칸도 자동으로 검사된다. 새 칸의 값(취소액 0, 실패 범주 null, `order_cancellation` 빈 뷰 0행)도 한 번 직접 본다.

#### 5.2 P7 SQL (`sql/p7_refund_mismatch.sql`)

참고 SQL(구현은 같은 뜻이면 된다):

```sql
WITH c AS (
  SELECT order_id,
         count(*) FILTER (WHERE status <> 'VOIDED') AS active_count,
         coalesce(sum(refund_amount) FILTER (WHERE status <> 'VOIDED'), 0) AS active_sum,
         coalesce(sum(refund_amount) FILTER (WHERE status = 'REFUNDED'), 0) AS refunded_sum
    FROM pg_temp.order_cancellation
   GROUP BY order_id
)
SELECT p.order_id::text AS subject,
       format('kind=%s ledger=%s active=%s refunded=%s order_status=%s',
              CASE WHEN p.cancelled_amount > coalesce(c.active_sum, 0) THEN 'ledger_gt_rows' ELSE 'refunded_gt_ledger' END,
              p.cancelled_amount, coalesce(c.active_sum, 0), coalesce(c.refunded_sum, 0), coalesce(o.status, 'none')) AS detail
  FROM pg_temp.payment p
  LEFT JOIN pg_temp.purchase_order o ON o.id = p.order_id
  LEFT JOIN c ON c.order_id = p.order_id
 WHERE p.order_kind = 'TICKET'
   AND coalesce(o.status, '') <> 'COMPENSATED'
   AND (o.status IN ('CONFIRMED', 'PARTIALLY_REFUNDED', 'REFUNDED') OR coalesce(c.active_count, 0) > 0)
   AND (p.cancelled_amount > coalesce(c.active_sum, 0) OR coalesce(c.refunded_sum, 0) > p.cancelled_amount)
 ORDER BY 1;
```

- `WHERE`의 마지막 두 조건이 위반 ㉮와 ㉰를 함께 고른다. `CASE`는 둘 가운데 참인 쪽을 적는다.
- `coalesce(o.status, '') <> 'COMPENSATED'`로 주문 상태가 `COMPENSATED`인 결제는 취소 행이 있어도 뺀다. 주문 행이 없어도 `c.active_count > 0`이면 대상이다.
- 대상 주문 상태 목록에 `APPROVED`를 넣지 않는 까닭은 보상 취소가 원장에 먼저 적히고 주문 T20(`COMPENSATED`)이 늦게 커밋되는 창을 피하기 위해서다(§3).
- `payment`이 한 주문에 하나라는 정본 제약(`payment.order_id` 유일)이 실제 운영에 있다. 시험 픽스처는 그 제약을 일부러 걸지 않으므로 SQL은 결제 행마다 낸다.

#### 5.3 P8 SQL (`sql/p8_pg_cancel_vs_ledger.sql`)

참고 SQL(구현은 같은 뜻이면 된다):

```sql
WITH pg AS (
  SELECT CASE WHEN r.pg = 'PORTONE' THEN regexp_replace(r.order_ref, '^pay-', '') ELSE r.order_ref END AS order_ref,
         r.pg,
         count(*) AS charges,
         coalesce(sum(r.canceled_amount), 0) AS canceled_sum
    FROM pg_temp.rec_pg_charge r
   WHERE r.approved_at IS NOT NULL
   GROUP BY 1, 2
),
ledger AS (
  SELECT p.order_id, p.pg, p.order_kind, p.cancelled_amount
    FROM pg_temp.payment p
   WHERE p.failure_category IS DISTINCT FROM 'DEPOSIT_CANCELED'
)
SELECT l.order_id::text AS subject,
       format('kind=%s ledger=%s pg_canceled=%s pg_records=%s pg=%s order_kind=%s',
              CASE WHEN coalesce(g.canceled_sum, 0) > l.cancelled_amount THEN 'pg_gt_ledger' ELSE 'ledger_gt_pg' END,
              l.cancelled_amount, coalesce(g.canceled_sum, 0), coalesce(g.charges, 0), l.pg, l.order_kind) AS detail
  FROM ledger l
  LEFT JOIN pg g ON g.order_ref = l.order_id::text AND g.pg = l.pg
 WHERE (g.charges IS NOT NULL OR l.cancelled_amount > 0)
   AND coalesce(g.canceled_sum, 0) <> l.cancelled_amount
 ORDER BY 1;
```

- `pg` CTE는 P2·P6와 같은 정규화(포트원 `pay-` 접두어 제거)로 결제사·주문 참조마다 취소 합을 만든다. 승인 시각이 빈 기록은 세지 않는다.
- `failure_category IS DISTINCT FROM 'DEPOSIT_CANCELED'`로 입금 전 취소를 뺀다(NULL이면 포함).
- `LEFT JOIN`으로 승인 기록이 없는 결제도 `payment.cancelled_amount > 0`이면 `ledger_gt_pg`(`pg_canceled=0`, `pg_records=0`)로 낸다.
- 결제사가 다른 기록은 맞지 않으므로 `pg`가 같은 기록만 견준다.

#### 5.4 정의 (`services/invariant-checker/src/invariants.ts`)

```ts
{ id: 'P7', name: '환불 불일치(취소 행과 결제 원장)', file: 'p7_refund_mismatch.sql', requires: ['payment', 'purchase_order', 'order_cancellation'] },
{ id: 'P8', name: '환불 불일치(결제사 취소와 결제 원장)', file: 'p8_pg_cancel_vs_ledger.sql', requires: ['payment'], records: true },
```

- `run.ts`·`report.ts`·`records.ts`·CLI는 바꾸지 않는다. `run.ts`가 `requires`의 표와 기록 존재 여부로 SKIPPED를 정하고, `INVARIANTS` 차례를 그대로 결과·CSV·요약에 쓴다.
- P7은 기록 없이도 세어지고, P8은 기록이 없으면 `시험 기록 없음`으로 SKIPPED된다. 그래서 payment DB만 있는 시험(`payment-migrated`)에서는 P7이 `원본 없음: purchase`로 SKIPPED되고 P8은 기록(빈 기록 포함)이 있으면 PASS한다.

#### 5.5 정본 문장

- `docs/verification.md` §2.5: 불변식 수 17→19, P7·P8의 뜻·대상·제외·두 방향, P8은 주문 종류와 상관없이 보고 입금 전 취소를 뺀다는 문장. '판정' 문단에 환불 돈 불변식(P7·P8)을 더한다.
- `docs/verification.md` §3.10: K7 ①의 v0 불변식 목록을 `S1·S4·P1~P8`로, v1 기대 SKIPPED 목록은 S3·P5 그대로이고 P7·P8은 세어져 PASS여야 한다는 문장.
- `docs/features/payment.md` §13: v0 검사 뷰가 새 칸(`cancelled_amount` 0, `failure_category` 빈 값, 빈 `order_cancellation.refund_amount`)을 낸다는 문장, v0 시험 목록과 운영 확인 표의 `S1·S4·P1~P6`을 `S1·S4·P1~P8`로.
- `docs/lanes/`·`docs/data.md`(스키마 변경 없음)·`docs/features/transfer-refund.md`(R-T54 문장은 이미 같은 식을 적는다)·ADR은 고치지 않는다.

#### 5.6 손대지 않는 것

- payment-svc·purchase-svc·pg-simulator의 제품 코드, DB 마이그레이션(검사기용 v0 읽기 뷰 제외), 계약·생성물, 화면, `loadtest/run.mjs`·`loadtest/runner/*` 동작은 그대로다.
- `V1_EXPECTED_SKIPPED`는 `['P5', 'S3']` 그대로다. v1 합본은 purchase·payment 원본 표와 시험 기록 파일이 있고 P7·P8이 PASS하므로 기대 SKIPPED가 늘지 않는다. v0 실행기도 기대 목록 대조를 새로 만들지 않는다.
- `docs/perf-ledger/runs/`의 지난 `invariants.csv`(17줄)는 당시 기록이라 고치지 않는다.

### 6. 손댈 파일

| 파일 | 고침 | 역할 |
| --- | --- | --- |
| `docs/review/plans/FIX-invariant-p7-refund-2026-12-18.md`, `docs/verification.md`, `docs/features/payment.md` | 이 계획, §2.5·§3.10 정본, payment §13 v0 검사 문장 | plan(이 커밋) |
| `services/invariant-checker/src/tables.ts`, `services/invariant-checker/sql/tables.sql` | `order_cancellation.refund_amount`, `payment.cancelled_amount`·`failure_category` 칸 추가(§5.1) | impl |
| `services/invariant-checker/src/invariants.ts` | P7·P8 정의 추가(§5.4) | impl |
| `services/invariant-checker/sql/p7_refund_mismatch.sql`(새), `sql/p8_pg_cancel_vs_ledger.sql`(새) | P7·P8 SQL(§5.2·§5.3) | impl |
| `services/v0-monolith/migrations/0004_v0_check_refund_columns.sql`(새), `services/v0-monolith/migrations/meta/_journal.json` | v0_check 읽기 뷰에 새 칸(§5.1) | impl |
| `services/invariant-checker/test-int/postgres.ts` | 시험 픽스처 `payment`에 `cancelled_amount`·`failure_category`, `order_cancellation.refund_amount` 기본값 | test |
| `services/invariant-checker/test-int/invariants.int.test.ts` | 17→19 기대값·SKIPPED 목록·경고, P7·P8 시험(§7) | test |
| `services/invariant-checker/test-int/payment-migrated.int.test.ts` | verdict 목록·줄 수·SKIPPED 문자열·P7/P8 배치 | test |
| `services/v0-monolith/test-int/invariants.int.test.ts` | `V0_INVARIANTS`에 P7·P8, 시험 이름·주석 `P1~P8`, v0 뷰 새 칸 단언 | test |
| `loadtest/e2e/v0-rehearsal.e2e.mjs` | `DB_IDS`에 P7, `RECORD_IDS`에 P8, 이름·주석 `P1~P8` | test |
| `loadtest/test/v1.test.mjs`, `loadtest/e2e/v1-rehearsal.e2e.mjs` | 기대 CSV 행에 P7·P8 PASS, v1 리허설 명시 PASS 목록에 P7·P8(기대 SKIPPED는 그대로) | test |

스키마·마이그레이션(payment/purchase 실제 DB), 계약 생성물, 화면, `loadtest/run.mjs`·`loadtest/runner/v1.mjs` 변경은 없다. `docs/lanes/`·생성 장부는 건드리지 않는다.

### 7. 시험 목록

실제 PostgreSQL 18 컨테이너에서 돈다(`services/invariant-checker` `test:integration`). P7·P8 시험은 다른 불변식의 소음이 끼지 않게 씨앗을 맞춘다: 새 P7 시험은 `payment.cancelled_amount`와 같은 금액의 승인된 `pg_charge` 기록을 함께 넣어 P8이 PASS하게 하고, P8 시험은 결제 원장 취소액과 같은 `REFUNDED` 취소 행(또는 `MERCH` 결제)을 넣어 P7이 PASS하게 한다. 결제 `approved_at`은 `as_of`(기본 11:00) 60초 안(예: 10:59:30)으로 두거나 주문 사건을 심어 P3가 거짓 실패하지 않게 한다(P4는 `order_event`의 발권 대기·확정이나 `ticket_issue_job`을 심지 않으면 위반하지 않는다). `pg_charge.approved_at`도 `as_of` 60초 안으로 두거나 `amount = canceled_amount`인 전액 취소 기록으로 심어 P6이 끼지 않게 한다. 결제와 기록의 `amount`는 취소액 이상(예: 100000원)으로 둔다. P2는 같은 주문의 승인 기록 둘을 합하는 P8 시험(아래 14번 ①)에서만 함께 FAIL하며, 그 시험은 P8 결과만 단언한다.

#### 7.1 새 시험 (`services/invariant-checker/test-int/invariants.int.test.ts`)

| 이름 | 단언 | 정본 | 기준 트리(구현 전) |
| --- | --- | --- | --- |
| `P7 환불 불일치: VOIDED가 아닌 취소 행 합과 REFUNDED 행 합이 결제 원장 누적 취소액과 같으면 통과한다` | 주문 `REFUNDED`·결제 `cancelled_amount=100000`·취소 행 `REFUNDED` 100000원 + 같은 금액의 `pg_charge` → P7 PASS 0. 두 표 주문(`PARTIALLY_REFUNDED`, 행 `REFUNDED` 30000 + `REFUND_PENDING` 20000, `cancelled_amount=50000`) + 같은 금액의 `pg_charge`도 PASS 0 | D18-3, §4.1 | 실패(P7 결과 없음) |
| `P7 이중 환불: 결제 원장 누적 취소액이 VOIDED가 아닌 취소 행 합보다 크면 위반이다` | 주문 `REFUNDED`, 행 `REFUNDED` 100000원 하나, `cancelled_amount=150000`, 같은 금액 `pg_charge` → P7 FAIL 1, `subject=order_id`, `detail='kind=ledger_gt_rows ledger=150000 active=100000 refunded=100000 order_status=REFUNDED'` | D18-3, ㉮, FIX-refund-retry §7 | 실패(P7 결과 없음) |
| `P7 취소 행이 없는데 결제 원장 누적 취소액이 있으면 위반이다` | 주문 `CONFIRMED`, 취소 행 0, `cancelled_amount=100000`, 같은 금액 `pg_charge` → P7 FAIL 1, `detail='kind=ledger_gt_rows ledger=100000 active=0 refunded=0 order_status=CONFIRMED'` | D18-3, ㉮ | 실패(P7 결과 없음) |
| `P7 VOIDED 취소 행은 합에서 빼고, VOIDED 행만 있는데 원장에 취소액이 있으면 위반이다` | ① 주문 `CONFIRMED`, `VOIDED` 100000원만, `cancelled_amount=0` → PASS. ② 주문 `REFUNDED`, `REFUNDED` 50000원 + `VOIDED` 50000원, `cancelled_amount=50000`, 같은 금액 `pg_charge` → PASS(합 50000). ③ 주문 `CONFIRMED`, `VOIDED` 100000원만, `cancelled_amount=100000`, 같은 금액 `pg_charge` → FAIL 1, `detail='kind=ledger_gt_rows ledger=100000 active=0 refunded=0 order_status=CONFIRMED'` | D18-3, ㉮, §3 | 실패(P7 결과 없음) |
| `P7 덜 준 환불: REFUNDED 취소 행 합이 결제 원장 누적 취소액보다 크면 위반이다` | 주문 `REFUNDED`, 행 `REFUNDED` 100000원, `cancelled_amount=70000`, `pg_charge.canceled_amount=70000` → P7 FAIL 1, `detail='kind=refunded_gt_ledger ledger=70000 active=100000 refunded=100000 order_status=REFUNDED'` | D18-3, ㉰, FIX-va-refund-settle §9 | 실패(P7 결과 없음) |
| `P7 진행 중 취소 행과 먼저 반영된 결제 원장은 위반이 아니다` | ① `REQUESTED` 100000원, `cancelled_amount=0` → PASS. ② 같은 행에 `cancelled_amount=100000`, 같은 금액 `pg_charge`(원장이 먼저 반영되고 행 상태가 아직 진행 중) → PASS(㉮·㉰ 모두 거짓). ③ 행 `REFUND_PENDING` 50000 + `REFUNDED` 50000, `cancelled_amount=100000` → PASS | D18-3, §3.4, §4.1 | 실패(P7 결과 없음) |
| `P7 여러 표의 취소 행은 주문 합으로 견주고, 한 행의 REFUNDED 합이 원장을 넘으면 위반이다` | ① 주문 `PARTIALLY_REFUNDED`, 행 `REFUNDED` 30000 + `REFUND_PENDING` 20000, `cancelled_amount=50000`, `pg_charge.canceled_amount=50000` → PASS(active 50000 = 원장 50000, refunded 30000 ≤ 원장). ② 같은 주문·행에 `cancelled_amount=20000`, `pg_charge.canceled_amount=20000` → FAIL 1, `detail='kind=refunded_gt_ledger ledger=20000 active=50000 refunded=30000 order_status=PARTIALLY_REFUNDED'`(원장 20000 ≤ active 50000이라 ㉮는 아니고 REFUNDED 30000 > 원장 20000이라 ㉰). ③ 두 행 모두 `REFUNDED` 30000·20000, 주문 `REFUNDED`, `cancelled_amount=40000`, `pg_charge.canceled_amount=40000` → FAIL 1, `detail='kind=refunded_gt_ledger ledger=40000 active=50000 refunded=50000 order_status=REFUNDED'` | D18-3, §4.1 | 실패(P7 결과 없음) |
| `P7 MERCH·COMPENSATED 결제는 대상이 아니고, VOIDED가 아닌 취소 행이 있는 다른 주문 상태는 본다` | ① `order_kind='MERCH'`·`event_id=null`, `cancelled_amount=100000`, 취소 행 0, 같은 금액 `pg_charge` → P7 PASS. ② 주문 `COMPENSATED`, `cancelled_amount=100000`, 취소 행 0, 같은 금액 `pg_charge` → PASS. ③ 주문 `COMPENSATED`에 `REFUNDED` 행 100000원·`cancelled_amount=70000`·같은 금액 `pg_charge`를 심어도 PASS(명시 제외). ④ 주문 `APPROVED`, 행 `REFUNDED` 100000원, `cancelled_amount=70000`, `pg_charge.canceled_amount=70000` → FAIL 1, `detail='kind=refunded_gt_ledger ledger=70000 active=100000 refunded=100000 order_status=APPROVED'`(`active_count>0`으로 대상) | D18-3, §4.1 | 실패(P7 결과 없음) |
| `P8 결제사 취소 합과 결제 원장 누적 취소액이 같으면 통과한다(SIMULATOR·TOSS·PORTONE pay- 접두어)` | SIMULATOR `TICKET` 결제 `cancelled_amount=50000`·기록 `canceled_amount=50000`; PORTONE `TICKET` 결제 `cancelled_amount=30000`·기록 `order_ref='pay-{orderId}'`·`canceled_amount=30000`; TOSS `MERCH`(`event_id=null`) 결제 `cancelled_amount=20000`·기록 `canceled_amount=20000` → P8 PASS 0(P7도 통과하게 TICKET에는 같은 금액 `REFUNDED` 취소 행을 둔다) | D18-3, §4.2 | 실패(P8 결과 없음) |
| `P8 결제사 취소 합이 결제 원장보다 크면 위반이다` | SIMULATOR `TICKET` 결제 `cancelled_amount=30000`(대응 `REFUNDED` 행 30000), `pg_charge.canceled_amount=50000` → P8 FAIL 1, `subject=order_id`, `detail='kind=pg_gt_ledger ledger=30000 pg_canceled=50000 pg_records=1 pg=SIMULATOR order_kind=TICKET'` | D18-3, §4.2 | 실패(P8 결과 없음) |
| `P8 결제 원장 누적 취소액이 결제사 취소 합보다 크면 위반이다` | SIMULATOR `TICKET` 결제 `cancelled_amount=50000`(대응 `REFUNDED` 행 50000), `pg_charge.canceled_amount=30000` → P8 FAIL 1, `detail='kind=ledger_gt_pg ledger=50000 pg_canceled=30000 pg_records=1 pg=SIMULATOR order_kind=TICKET'` | D18-3, §4.2 | 실패(P8 결과 없음) |
| `P8 결제 원장에 취소액이 있는데 승인된 결제사 기록이 없으면 위반이다` | `MERCH` 결제(`event_id=null`, `pg=SIMULATOR`) `cancelled_amount=50000`, 시험 기록 비어 있음 → P8 FAIL 1, `detail='kind=ledger_gt_pg ledger=50000 pg_canceled=0 pg_records=0 pg=SIMULATOR order_kind=MERCH'` | D18-3, §4.2 | 실패(P8 결과 없음) |
| `P8 입금 전 취소(DEPOSIT_CANCELED)는 결제사 취소가 있어도 대상이 아니고, 승인되지 않은 결제사 기록은 합에서 뺀다` | ① 주문 `FAILED`·`payment.status='FAILED'`·`failure_category='DEPOSIT_CANCELED'`·`cancelled_amount=0`, `pg_charge` `amount=10000`·`canceled_amount=10000`인 승인 기록(전액 취소라 P6도 뺀다) → P8 PASS. ② 주문 `CONFIRMED`·`payment.status='APPROVED'`·`cancelled_amount=0`, `pg_charge` `approved_at=null`·`canceled_amount=10000` → P8 PASS(승인 기록 아님) | D18-3, §3.3, §4.2 | 실패(P8 결과 없음) |
| `P8 결제사별로 맞추고 같은 주문의 승인 기록 취소액을 합한다` | ① `TICKET` 결제 `pg=TOSS`·`cancelled_amount=50000`(대응 `REFUNDED` 행 50000), 같은 주문의 TOSS 승인 기록 둘(`canceled_amount` 20000·30000) → P8 PASS(P2는 승인 기록 둘로 함께 FAIL하지만 이 시험은 P8만 본다). ② 같은 TOSS 결제에 PORTONE 기록(`pay-{orderId}`, `amount=50000`·`canceled_amount=50000`, 전액 취소라 P6도 뺀다)만 있고 TOSS 기록이 없으면 P8 FAIL 1, `detail='kind=ledger_gt_pg ledger=50000 pg_canceled=0 pg_records=0 pg=TOSS order_kind=TICKET'`. ③ PORTONE `TICKET` 결제 `cancelled_amount=40000`(대응 `REFUNDED` 행 40000)·`pay-{orderId}` 기록 `canceled_amount=40000` → PASS | D18-3, §4.2 | 실패(P8 결과 없음) |

#### 7.2 고칠 기존 시험

| 파일 | 고침 |
| --- | --- |
| `services/invariant-checker/test-int/invariants.int.test.ts` | `비어 있으면 17개...` 이름·기대 목록을 19개(`P6, P7, P8`)로. 기록 없는 실행 SKIPPED 목록에 P8 추가(`Q1,Q2,P2,P6,P8`). `{payment:'bare'}` SKIPPED 목록에 P7·P8 추가. `J-T24 ③` SKIPPED 목록·경고 목록에 P7(표 `payment`) 추가와 주석 숫자 갱신. `payment` 도우미에 `cancelledAmount`·`failureCategory`·`orderKind`·`eventId: null` 선택 칸을 더하고 취소 행 도우미를 더한다(기본값은 기존 시험 행 모양 그대로) |
| `services/invariant-checker/test-int/payment-migrated.int.test.ts` | verdict 목록에 `['P7','SKIPPED',0]`(source purchase), `['P8','PASS',0]` 추가. SKIPPED 목록에 P7(source purchase) 추가. 시험 이름의 `P1·P6·M1~M5`를 `P1·P6·P8·M1~M5`로. CLI `SOURCE_SKIPS`에 `P7(원본 없음: purchase), P8(시험 기록 없음)` 추가(차례는 P6 다음). stdout 줄 수 19→21, CSV 18→20, M3 줄 위치 `lines[14]`→`lines[16]`. payment_migrated 요약 `PASS 6→7 · SKIPPED 11→12`, M3 FAIL 요약 `PASS 5→6 · SKIPPED 11→12`. bare payment 요약 `SKIPPED 17→19`와 P7·P8 까닭 추가(표 경고 목록은 그대로) |
| `services/v0-monolith/test-int/invariants.int.test.ts` | `V0_INVARIANTS`에 P7·P8 추가. 시험 이름·머리 주석 `P1~P6`→`P1~P8`. `CIFIX2 ①ⓐ`가 모든 칸을 보므로 새 뷰 칸이 있고 값이 `payment.cancelled_amount=0`·`failure_category=null`, `order_cancellation` 빈 뷰에 `refund_amount` 칸이 있음을 단언 |
| `loadtest/e2e/v0-rehearsal.e2e.mjs` | `DB_IDS`에 P7, `RECORD_IDS`에 P8. K7 v0 리허설 시험 이름·주석 `P1~P8` |
| `loadtest/test/v1.test.mjs`, `loadtest/e2e/v1-rehearsal.e2e.mjs` | 기대 CSV(`ok`)에 P7·P8 PASS 행 추가, v1 리허설 명시 PASS 목록에 P7·P8 추가. `V1_EXPECTED_SKIPPED`와 기대 SKIPPED(`['P5','S3']`)는 그대로 |

### 8. 명령

```bash
corepack pnpm exec turbo run build --filter=@peaket/invariant-checker^... --filter=@peaket/v0-monolith^...
corepack pnpm --filter @peaket/invariant-checker test
# Docker 잠금을 잡고(실제 PostgreSQL 18 컨테이너, Docker가 없으면 건너뛰지 않고 실패한다)
corepack pnpm --filter @peaket/invariant-checker test:integration
corepack pnpm exec turbo run typecheck --filter=@peaket/invariant-checker --filter=@peaket/v0-monolith
corepack pnpm --filter @peaket/v0-monolith test:integration test-int/invariants.int.test.ts
corepack pnpm lint
python tools/doc-check/check_all.py
# loadtest 시험을 고쳤으면
node --test loadtest/test/v1.test.mjs
```

시험 담당은 기준 트리에서 `services/invariant-checker/test-int/invariants.int.test.ts`를 먼저 돌려 P7·P8 결과가 없어 새 시험이 실패하는 출력과 기존 17개 PASS를 `## 실패 확인`에 적는다. Docker 엔진이 없으면 그 사실을 적고 단위 시험(검사기 단위 시험은 통과)과 타입 검사 결과를 남긴다. 구현 담당은 고친 뒤 위 명령을 모두 돌리고, 합치기 전에는 `services/v0-monolith/test-int/invariants.int.test.ts`와 invariant-checker 통합 전체·검사기를 쓰는 시험을 다시 본다. 문서만 고친 계획 단계에서는 `python tools/doc-check/check_all.py`와 `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`를 돌려 본다.

## 실패 확인

시험 담당(`invariant-p7-1218-test`, 2026-12-18)이 기준 트리(`e4c33b107`, 구현 전)에서 시험 파일·픽스처만 고친 뒤 돌렸다.

- **실제 PostgreSQL 통합 시험은 막혔다(Docker 없음)**. 이 PC에는 `docker` 명령이 PATH에 없고(`docker version` → `'docker'` CommandNotFoundException) `C:\Program Files\Docker\Docker\resources\bin\docker.exe`도 없다(`C:\Program Files\Docker` 빈 폴더, `C:\Users\ghwnd\AppData\Local\Docker\installer.error.json` 있음). Docker 잠금은 `take docker invariant-p7-1218-test`로 잡았다가 `drop`으로 놓았다.
  - `corepack pnpm --filter @peaket/invariant-checker test:integration`: 종료 코드 1. 두 파일 모두 `spawnSync docker ENOENT`(`test-int/postgres.ts:11:36`, `startPostgres`)로 시작 전에 실패했고 시험 55개가 건너뛰어졌다(`invariants.int.test.ts` 50개, `payment-migrated.int.test.ts` 5개).
  - `corepack pnpm --filter @peaket/v0-monolith test:integration test-int/invariants.int.test.ts`: 종료 코드 1. `SaleHarness.start` → `startPostgres`에서 `spawnSync docker ENOENT`(`test-int/postgres.ts:19:36`), 시험 6개가 건너뛰어졌다(61.29초).
  - 그래서 기준 트리에서 새 시험이 실제로 실패하는 출력은 얻지 못했다. 기준 트리 제품 코드에는 P7·P8이 없어 `비어 있으면 19개…`는 17개(`… P6, M1 …`)만 받고, 새 P7·P8 시험의 `res(run, 'P7')`·`res(run, 'P8')`는 `undefined`이며, `payment-migrated`의 19줄 기대와 v0의 `V0_INVARIANTS` P7·P8·새 뷰 칸 단언도 실패할 것이다(실제 실행은 Docker 있는 곳에서 다시 확인해야 한다).
- **단위·정적 검사(통과)**
  - `corepack pnpm --filter @peaket/invariant-checker test`: 시험 파일 2개·시험 25개 통과.
  - `corepack pnpm --filter @peaket/invariant-checker exec tsc --noEmit`: 종료 코드 0.
  - `corepack pnpm exec turbo run typecheck --filter=@peaket/invariant-checker --filter=@peaket/v0-monolith`: 15개 작업 성공(15/15).
  - `corepack pnpm lint`: 종료 코드 0.
  - `node --test loadtest/test/v1.test.mjs`: 41개 통과, 실패 0(Docker가 필요한 k6 시험은 건너뜀).
  - `python tools/doc-check/check_all.py`: 오류 0(경고 20, 기준 트리와 같은 종류).
- **계획 §7.2 숫자 정정(실제 `runCli`·`report.ts` 논리)**: `payment-migrated` CLI 시험은 `--records` 없이 돌므로 P8은 `시험 기록 없음`으로 SKIPPED되고 P7은 `원본 없음: purchase`로 SKIPPED다. 그래서 요약은 `PASS 6 · FAIL 0 · SKIPPED 13`, M3 FAIL 요약은 `PASS 5 · FAIL 1 · SKIPPED 13`이고, stdout 21줄·CSV 20줄·M3 `lines[16]`·요약 `lines[19]`는 계획대로다(P8 PASS는 `checkPayment()`가 빈 기록을 넘기는 verdict 시험에만 해당한다). `J-T24 ③` SKIPPED 목록에는 P7(표 payment)과 P8(기록 없음) 둘 다 든다.

## 시험 결과

구현 담당(`invariant-p7-1218-impl`, 2026-12-18, 가지 `feature/invariant-p7-refund-2026-12-18`)이 계획 §5·§6을 구현한 뒤 돌린 결과다.

- **고친 파일**: `services/invariant-checker/src/tables.ts`, `sql/tables.sql`, `src/invariants.ts`, `sql/p7_refund_mismatch.sql`(새), `sql/p8_pg_cancel_vs_ledger.sql`(새), `services/v0-monolith/migrations/0004_v0_check_refund_columns.sql`(새), `migrations/meta/_journal.json`, 이 계획 문서. 시험 파일·픽스처·loadtest·정본 문서는 바꾸지 않았다.
- **빌드**: `corepack pnpm exec turbo run build --filter=@peaket/invariant-checker^... --filter=@peaket/v0-monolith^...` → 8개 작업 성공(8/8, 캐시 6).
- **단위 시험**: `corepack pnpm --filter @peaket/invariant-checker test` → 시험 파일 2개·시험 25개 통과(25/25).
- **Docker 통합 시험은 막혔다(Docker 없음)**: `docker` 명령이 PATH에 없고(`Get-Command docker` 결과 없음) `C:\Program Files\Docker\Docker\resources\bin\docker.exe`도 없다. `C:\Program Files\Git\bin\bash.exe D:/ticketpass-locks/lock.sh take docker invariant-p7-1218-impl`로 잠금을 잡았다가 `drop`으로 놓았다(둘 다 종료 코드 0). 그래서 `corepack pnpm --filter @peaket/invariant-checker test:integration`과 `corepack pnpm --filter @peaket/v0-monolith test:integration test-int/invariants.int.test.ts`는 실행하지 못했다. 막힘은 시험 담당이 기록한 `spawnSync docker ENOENT`와 같으며, 실제 PostgreSQL 18에서의 시험 통과 확인은 Docker가 있는 곳에서 다시 해야 한다.
- **타입 검사**: `corepack pnpm exec turbo run typecheck --filter=@peaket/invariant-checker --filter=@peaket/v0-monolith` → 15개 작업 성공(15/15, 캐시 13).
- **린트**: `corepack pnpm lint` → 종료 코드 0.
- **문서 점검**: `python tools/doc-check/check_all.py` → 오류 0, 경고 20(통과, 경고는 기준 트리와 같은 종류).
- **loadtest 단위 시험**: `node --test loadtest/test/v1.test.mjs` → 41개 통과, 실패 0(Docker가 필요한 k6 시험은 건너뜀).
- **장부**: `node tools/ci/ledger.mjs --check` → 통과(`장부가 맞다(항목 4480개, 빈칸 326, ID만 959, 미검증 17)`). 생성 장부는 건드리지 않았다.
- **역할 검사**: `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` → 구현 커밋 전에는 `[구성] … 코드 묶음에 impl 커밋이 없다`로 종료 코드 1이었고, 구현 커밋 뒤에는 통과(`코드 커밋 4개(plan 1·test 1·impl 1·review 1)`, `통과: 묶음 1개, 커밋 4개`).
- **공백 검사**: `git diff --check` → 종료 코드 0.

## 리뷰

### 시험 리뷰

리뷰 `invariant-p7-1218-review`, 2026-12-18, 범위 `e4c33b107..603f8ef3`(계획 `e4c33b107`, 시험 `603f8ef3`, 기준 `eb2213d84`). 시험 커밋이 고친 파일 8개(이 계획 문서, invariant-checker 통합 시험·payment-migrated 통합 시험·픽스처, v0-monolith 통합 시험, loadtest e2e 둘·v1 단위 시험)만 보았다.

**판정: 통과. 시험을 고정한다(고정 커밋 603f8ef3).**

- **계획 §7.1 구현**: 새 P7·P8 시험 14개의 이름이 계획 표와 글자 그대로 같고, 단언과 `detail` 글 11개도 계획과 같다. P7 #7 정정 산술(② 원장 20000원에 `kind=refunded_gt_ledger ledger=20000 active=50000 refunded=30000 order_status=PARTIALLY_REFUNDED`, ③ 원장 40000원에 `kind=refunded_gt_ledger ledger=40000 active=50000 refunded=50000 order_status=REFUNDED`)도 그대로다.
- **씨앗 분리**: 새 시험 14개의 결제 승인 시각은 모두 `NEAR_AS_OF`(10:59:30, `as_of` 11:00:00의 60초 안)이고 결제사 기록도 같은 시각이거나 승인이 없다. 그래서 P3·P6이 시간 경과로 끼지 않고 P4는 주문 사건·발권 큐를 심지 않아 끼지 않는다. P7 시험은 원장 누적 취소액과 같은 `pg_charge.canceled_amount`를, P8 시험은 같은 금액의 `REFUNDED` 취소 행(또는 MERCH 결제)을 둬서 P7/P8이 서로 소음이 되지 않는다. P8 #14 ①의 승인 기록 둘은 P2를 함께 FAIL시키지만 그 시험은 P8과 P7 PASS만 단언하므로 계획대로 허용이다.
- **기존 기대값**: invariant-checker 통합 시험은 19개 ID 목록(`P6, P7, P8`), 기록 없는 실행 SKIPPED(`Q1,Q2,P2,P6,P8`), bare payment SKIPPED(`P7`·`P8` 추가), J-T24 ③의 P7 table skip·경고·P8 records skip·SKIPPED 목록 16개와 경고 9개를 맞췄다. payment-migrated 시험은 verdict 목록(`P7 SKIPPED` source purchase, `P8 PASS`), skip 목록, 시험 이름 `P1·P6·P8·M1~M5`를 맞췄다. 계획 §7.2가 적은 `PASS 6→7 · SKIPPED 11→12`·`PASS 5→6`은 `--records` 없이 도는 CLI 시험에서 P8까지 `시험 기록 없음`으로 SKIPPED라 실제와 다르며, `cli-main.ts`·`run.ts`·`report.ts` 논리로 확인한 대로 verdict 시험(P8 PASS)과 CLI 시험(`PASS 6 · FAIL 0 · SKIPPED 13`, M3 FAIL `PASS 5 · FAIL 1 · SKIPPED 13`)을 갈라 적고 stdout 21줄·CSV 20줄·`lines[16]` M3·`lines[19]` 요약·`SOURCE_SKIPS`의 P6→P7→P8 차례·bare payment `SKIPPED 19`를 썼다. `## 실패 확인`에 이 정정을 밝힌 것도 옳다.
- **v0 시험**: `V0_INVARIANTS`에 P7·P8, 머리 주석·첫 시험 이름 `P1~P8`을 맞췄고 `CIFIX2 ①ⓐ`에 `order_cancellation.refund_amount`·`payment.cancelled_amount`·`payment.failure_category` 칸과 값(모든 결제 행 0·null, 빈 `order_cancellation` 0행) 단언을 더했다. 기준 트리에는 표·뷰에 새 칸이 없어 이 단언이 실패하고, 구현이 `tables.ts`·마이그레이션 0004·`v0_check` 뷰를 맞추면 통과하는 꼴이다.
- **loadtest**: v0 리허설 `DB_IDS`에 P7, `RECORD_IDS`에 P8, K7 이름 `P1~P8`; v1 리허설 주석·이름·명시 PASS 목록에 P7·P8 추가(기대 SKIPPED `P5·S3` 그대로); `loadtest/test/v1.test.mjs` 기대 CSV에 P7·P8 PASS 행 추가(`V1_EXPECTED_SKIPPED` 그대로). 빠진 자리가 없다.
- **픽스처·도우미**: `postgres.ts`의 `payment`에 `cancelled_amount int NOT NULL DEFAULT 0`·`failure_category text`, `order_cancellation.refund_amount`에 `DEFAULT 0`을 더한 것은 실제 스키마(payment-svc `cancelled_amount` integer NOT NULL default 0·`failure_category` text, purchase-svc `refund_amount` NOT NULL)와 계획 §5.1에 맞고 기존 직접 삽입 행의 모양을 깨지 않는다. `payment` 도우미의 기본값(`orderKind='TICKET'`, `event_id=EVENT`, `cancelled_amount=0`, `failure_category=null`)은 기존 시험 행 모양 그대로이며 MERCH는 `eventId: null`로 픽스처 CHECK를 지난다.
- **커밋 위생**: 시험 커밋의 변경 경로는 계획 §6의 시험 몫 8개뿐이고 제품 코드·마이그레이션·패키지·잠금 파일은 바뀌지 않았다. 커밋 꼬리표는 `Role: test`, `Agent-Session: invariant-p7-1218-test`, `Agent-Model: deepseek-v4.1-flash`, `Batch: FIX-invariant-p7-refund-2026-12-18`이고 `Batch-Grade`는 없다. 담당 표 머리줄 `| 역할 | 세션 ID | 모델 | 시작 | 끝 |`과 시험 행 추가도 맞다. `## 실패 확인`은 Docker 없음(`docker` 명령 없음·`docker.exe` 없음, `spawnSync docker ENOENT`)과 기준 트리에서 실제 실패 출력을 얻지 못한 한계를 숨기지 않았고, 단위·타입 검사·lint·loadtest·문서 점검 결과를 적었다.
- **확인한 검사**: `corepack pnpm --filter @peaket/invariant-checker test` 시험 파일 2개·시험 25개 통과, `corepack pnpm --filter @peaket/invariant-checker exec tsc --noEmit` 종료 코드 0, `node --test loadtest/test/v1.test.mjs` 41개 통과·실패 0(Docker가 필요한 k6 시험 건너뜀), `python tools/doc-check/check_all.py` 오류 0·경고 20. 이 PC에 `docker` 명령이 없어(`C:\Program Files\Docker\Docker\resources\bin\docker.exe` 없음) 실제 PostgreSQL 통합 시험은 돌리지 못했고 코드와 SQL 설계 논리로 대조했다.

### 구현 리뷰

리뷰 `invariant-p7-1218-implreview`, 2026-12-18, 범위 `6024e2528..a4533d05b`(시험 고정 `6024e2528`, 구현 `a4533d05b`, 계획 `e4c33b107`, 기준 `eb2213d84`). 구현 커밋이 고친 파일 8개(이 계획 문서, invariant-checker `tables.ts`·`sql/tables.sql`·`invariants.ts`·새 SQL 둘, v0-monolith 마이그레이션 `0004_v0_check_refund_columns.sql`·`meta/_journal.json`)만 보았다.

**판정: 통과. 고침 필요 없음.**

- **SQL P7·P8**: `p7_refund_mismatch.sql`은 계획 §5.2, `p8_pg_cancel_vs_ledger.sql`은 계획 §5.3의 참고 SQL과 같은 뜻이다(주석만 조금 더 자세하다). `format('%s', …)`는 bigint와 합산 결과 numeric을 정수 글자 그대로(`150000`, `0` 등) 적고, bigint와 numeric 비교·`<>`는 PostgreSQL이 그대로 받는다. `INVARIANTS`에 P6 다음 P7·P8이 계획 §5.4의 이름·파일·requires·records대로 들어갔다.
- **P7 동작**: `order_kind = 'TICKET'`만 보고, `COMPENSATED` 주문은 뺀다. 대상은 주문 상태가 `CONFIRMED`·`PARTIALLY_REFUNDED`·`REFUNDED`이거나 `status <> 'VOIDED'` 취소 행이 하나 이상 있는 결제다. 주문 행이 없으면 상태는 null이라 `coalesce(o.status, '') <> 'COMPENSATED'`를 지나고, 취소 행이 있을 때만 대상이 되며 `detail`의 `order_status`는 `none`이 된다. `VOIDED`는 active·refunded 두 합 모두에서 빠지고, `ledger > active`와 `refunded > ledger`는 함께 참일 수 없어(REFUNDED 행은 active 행의 부분집합) 한 주문에 한 줄만 낸다.
- **P8 동작**: `failure_category IS DISTINCT FROM 'DEPOSIT_CANCELED'`(null 포함)로 입금 전 취소만 빼고, `approved_at IS NOT NULL` 기록만 `order_ref`(PORTONE은 `^pay-`를 벗긴 값)·`pg`로 묶어 승인 기록 수와 `canceled_amount` 합을 만든다. 결제사가 다르면 조인이 맞지 않아 기록이 없는 것으로 세고, 승인 기록이 없고 원장 취소액도 0이면 줄이 없으며, 승인 기록이 없는데 원장 취소액이 0보다 크면 `pg_canceled=0 pg_records=0`으로 `ledger_gt_pg`다.
- **새 시험 14개 손 계산**: 새 `describe('환불(K7, D18-3, P7·P8)')` 시험 14개를 SQL에 대입했다. ①~⑧의 P7 통과·이중 환불·취소 행 없음·VOIDED 제외·덜 준 환불·진행 중 행·여러 행 합·MERCH/COMPENSATED 제외와 APPROVED 주문 포함이 모두 기대대로다. ⑨~⑭의 P8 통과(SIMULATOR·TOSS·PORTONE `pay-`)·`pg_gt_ledger`·`ledger_gt_pg`·기록 없음·DEPOSIT_CANCELED 제외·`approved_at null` 제외·같은 주문 승인 기록 둘 합산과 다른 결제사 기록 제외도 모두 기대대로다. `detail` 11개 글자와 `subject`가 SQL이 내는 값과 글자 그대로 같다. 시험 씨앗은 결제·기록 승인 시각이 `NEAR_AS_OF`(10:59:30)라 P3·P6의 60초가 아직 지나지 않았고 주문 사건·발권 큐가 없어 P4가 끼지 않는다. P8 #14 ①·③의 TOSS 승인 기록 둘은 P2를 함께 FAIL시키지만 그 시험은 P8(과 P7) PASS만 단언하므로 계획대로다.
- **표·칸·임시 표**: `tables.ts`의 `order_cancellation` 칸 차례 `id, order_id, ticket_id, status, refund_amount`와 `payment` 칸 차례 `id, order_id, event_id, pg, amount, status, approved_at, order_kind, cancelled_amount, failure_category`가 `sql/tables.sql` 임시 표와 같다. `test-int/postgres.ts` 픽스처의 `refund_amount int DEFAULT 0`·`cancelled_amount int NOT NULL DEFAULT 0`·`failure_category text`도 시험 고정 커밋에 이미 있어 구현이 픽스처를 더 고칠 필요가 없었다. `run.ts`는 원본 값을 글자로 받아 `json_populate_recordset`에 넘기므로 bigint에 들어가는 숫자 글자와 null이 그대로 처리되고, 더한 칸은 금액·실패 범주뿐이며 개인정보 칸은 없다.
- **v0 마이그레이션**: `0004_v0_check_refund_columns.sql`은 이름 꼴 `NNNN_이름.sql`을 지키고, `_journal.json`의 `idx: 4`·`version: "7"`·`when: 1797545900000`(0003의 1796339948517보다 큼)·`tag: "0004_v0_check_refund_columns"`·`breakpoints: true`가 파일 이름과 차례대로 맞다. Drizzle 마이그레이터가 읽는 2문장은 `--> statement-breakpoint`로 나뉜다. `CREATE OR REPLACE VIEW`는 기존 `v0_check.order_cancellation`의 `id, order_id, ticket_id, status`를 그대로 두고 끝에 `refund_amount bigint`를, `v0_check.payment`의 `id, order_id, event_id, pg, amount, status, approved_at, order_kind`를 그대로 두고 끝에 `0::bigint AS cancelled_amount`와 `NULL::text AS failure_category`를 더한다. 값은 v0의 뜻(원장 취소액 0, 실패 범주 null, 빈 취소 뷰 0행)과 같아 `CIFIX2 ①ⓐ`의 칸·값 단언이 통과하는 꼴이다. 다시 돌려도 같은 `CREATE OR REPLACE VIEW`라 이어지고, v0-monolith에는 `db/roles.sql`이 없어 막히는 역할 제약도 없다.
- **v0 시험·마이그레이션 검사**: 저장소에서 v0 마이그레이션 수나 스냅숏을 박아 실패하는 시험은 찾지 못했다(`_journal.json`을 읽는 v0 시험 없음, `tools/ci/migration-check.mjs check`와 `n1 --base origin/develop` 통과). 계획 §6이 v0 몫으로 SQL과 journal만 정해 `0004_snapshot.json`은 더하지 않았고, Drizzle 마이그레이터는 스냅숏을 읽지 않으며 0004는 `schema.ts` 표를 바꾸지 않아 뒤의 생성에도 영향이 없다.
- **커밋 위생**: 구현 커밋의 변경 경로는 계획 §6의 구현 몫 8개뿐이며 시험·픽스처·loadtest·제품 코드(payment/purchase/pg-simulator)·정본 문서·장부는 바뀌지 않았다. 커밋은 `fix(invariant): FIX-invariant-p7-refund-2026-12-18 — 환급 불일치 불변식 P7·P8을 더한다 (P7, P8)`이고 꼬리표는 `Role: impl`, `Agent-Session: invariant-p7-1218-impl`, `Agent-Model: deepseek-v4.1-flash`, `Batch: FIX-invariant-p7-refund-2026-12-18`이며 `Batch-Grade`는 없다. 계획 문서 머리말·담당 표 머리줄과 impl 행도 세션 ID·모델·시각이 맞다.
- **`## 시험 결과` 정직성**: 구현 담당은 Docker가 없어 실제 PostgreSQL 18 통합 시험(`invariant-checker test:integration`, v0 `invariants.int.test.ts`)을 돌리지 못했다고 적었다. 이 PC에도 `docker` 명령이 없고(`Get-Command docker` 오류) `C:\Program Files\Docker\Docker\resources\bin\docker.exe`도 없어 같은 막힘을 확인했다. 통합 시험을 통과했다고 주장하지 않았고, SQL·시험을 손으로 대조한 검토와 함께 통합 시험은 Docker가 있는 환경에서 다시 확인해야 한다는 한계도 그대로다(시험 담당·시험 리뷰와 같은 조건).
- **확인한 검사**: `corepack pnpm --filter @peaket/invariant-checker test` 시험 파일 2개·시험 25개 통과, `corepack pnpm exec turbo run typecheck --filter=@peaket/invariant-checker --filter=@peaket/v0-monolith` 15개 작업 성공(15/15), `corepack pnpm lint` 종료 코드 0, `node --test loadtest/test/v1.test.mjs` 41개 통과·실패 0(Docker가 필요한 k6 시험 건너뜀), `python tools/doc-check/check_all.py` 오류 0·경고 20, `node tools/ci/ledger.mjs --check` 통과(항목 4480개·빈칸 326·ID만 959·미검증 17), `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` 통과(묶음 1개·커밋 4개), `node tools/ci/migration-check.mjs check`와 `n1 --base origin/develop` 종료 코드 0, `git diff --check` 종료 코드 0.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | invariant-p7-1218-plan | deepseek-v4.1-flash | 2026-12-18T06:17+09:00 | 2026-12-18T06:33+09:00 |
| test | invariant-p7-1218-test | deepseek-v4.1-flash | 2026-12-18T06:47+09:00 | 2026-12-18T07:01+09:00 |
| review | invariant-p7-1218-review | deepseek-v4.1-flash | 2026-12-18T07:04+09:00 | 2026-12-18T07:14+09:00 |
| impl | invariant-p7-1218-impl | deepseek-v4.1-flash | 2026-12-18T07:17+09:00 | 2026-12-18T07:22+09:00 |
| review | invariant-p7-1218-implreview | deepseek-v4.1-flash | 2026-12-18T07:27+09:00 | 2026-12-18T07:38+09:00 |

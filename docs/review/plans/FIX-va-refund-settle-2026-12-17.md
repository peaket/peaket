# 작업 계획: FIX-va-refund-settle-2026-12-17 — 가상계좌 주문의 표 둘을 환불하면 한 장 값만 나가는 결함

- **묶음**: `FIX-va-refund-settle-2026-12-17`(FR-047, FR-015, POL-014, POL-032, P-T76, P-T79, R-T42, R-T43, R-T54). **A등급**(돈). 계획 → 시험 → 시험 리뷰 → 구현 → 구현 리뷰(ADR-0381). 소유자 승인 "재현하고 고치기"(2026-12-17).
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/va-refund-1217`, 가지 `fix/va-refund-settle-2026-12-17`, 기준 `3572aef2c`.
- **출처**: [FIX-refund-retry-2026-12-16](FIX-refund-retry-2026-12-16.md) 구현 리뷰 IR-02, `docs/lanes/lane2-cleanup.md`.
- **정본**: docs/features/payment.md §4.1·§6·§11 P-T76·P-T79, docs/features/transfer-refund.md §3.1, [ADR-0474](../../adr/0474-settle-prior-cancel-by-cancellation-id.md)(이 계획에서 쓴다), ADR-0316.
- **말 풀이**: '취소 행'은 purchase-svc의 `order_cancellation` 한 줄, '결제 취소 건'은 payment-svc의 `payment_cancel` 한 줄이다. '앞 행'은 새 취소를 보내려 할 때 같은 결제에 끝나지 않은 채 남은 결제 취소 건이다. '계좌 대기'는 환불 계좌를 팬에게 다시 받는 상태다. '첫째'·'둘째'는 한 주문의 두 표를 취소한 차례다.

## 계획

### 1. 목표와 비목표

- **목표**: 가상계좌 주문의 환불은 표(굿즈는 환급)마다 한 번 나간다. 앞 취소의 결과를 모를 때도, 겹칠 때도 덜 나가거나 두 번 나가지 않고, 멈추면 팬이 계좌를 다시 넣어 풀 수 있다.
- **비목표**
  - 카드·계좌이체의 취소 규칙(10분 창, 3시간 뒤 조회)은 바꾸지 않는다. 재현에서 돈이 틀리지 않았다.
  - DB 스키마와 화면은 바꾸지 않는다. 계약은 `CancelPaymentRequest`의 불 값 하나만 더한다(§5.3).
  - §9의 다른 결함은 고치지 않고 적는다.

### 2. 재현

실제 PostgreSQL 18(purchase·payment 두 DB), purchase-svc의 실제 `CancelTicket`·`RequestRefundAccount`·`ApprovalRefunds`·`EventTicketCanceller`·환급 실행기(`RefundAfterEntry`), payment-svc의 실제 gRPC 처리기·`CancelConfirmedPayment`·저장소, 실제 `pg-simulator` HTTP(토스 모양·포트원 모양)를 이었다. 대역은 ticket-svc 답, 시계, 호출 한도 보호기뿐이다. 재인증은 꽂지 않았다. 처음에는 실제 보호기를 썼는데, 멈춘 시계에서 포트원 차단기가 열린 채 남아 뒤 시나리오가 결제사에 닿지 않았다. 그 결과는 버리고 다시 쟀다.

임시 시험 `services/purchase-svc/test-int/tmp-va-repro.int.test.ts`는 지웠다. `approval-refund-payment.int.test.ts`의 조립을 가져와 결제 수단만 넓힌 것이다. 명령은 purchase-svc 폴더에서 아래와 같다.

```bash
node node_modules/vitest/vitest.mjs run -c vitest.integration.config.mjs test-int/tmp-va-repro.int.test.ts --silent=false --disable-console-intercept
```

팬 취소는 100,000원 표에 공제 10%가 붙어 한 장 90,000원이다. '실행기 뒤'는 1·1·5·15·60·360분을 차례로 지나며 한 틱씩 돌린 뒤다.

#### 2.1 가상계좌(토스 모양과 포트원 모양이 같은 결과)

| 경우 | 결제사에서 나간 취소 | 장부 | 판정 |
| --- | --- | --- | --- |
| 1 첫째를 처리했는데 **답만** 끊김, 바로 둘째(팬이 따로 취소) | **90,000 한 번** | 원장 90,000, 두 행 모두 `REFUNDED`, 주문 `REFUNDED` | **덜 줌** |
| 2 같은 경우, 11분 뒤 둘째 | **90,000 한 번** | 같음 | **덜 줌** |
| 3 **장애 없이** 두 취소가 겹침(40회, 결제사 처리 30ms, 둘째를 0~108ms 늦춤) | 40회 가운데 **9회가 90,000 한 번** | 9회 모두 두 답이 '환급 완료' | **덜 줌** |
| 4 세 장을 잇달아, 첫째의 답만 끊김 | 180,000(두 장 값) | 세 행 모두 `REFUNDED` | **덜 줌** |
| 5 승인 환불(두 장 200,000) → 계좌 다시 받기 둘, 첫 답과 이어진 조회가 모두 끊김 | **100,000 한 번** | 두 행 모두 `REFUNDED` | **덜 줌** |
| 6 5에서 답만 끊김 | 100,000 두 번 | 맞음 | 정상. 계좌 다시 받기는 답을 모르면 곧바로 한 번 더 조회해 첫째를 끝내기 때문 |
| 7 회차 취소 → 계좌 다시 받기 둘, 답과 조회가 모두 끊김(토스 모양만) | **100,000 한 번** | 둘째 `REFUNDED`, 첫째는 `REFUND_PENDING`에서 **멈춤**(§9 가) | **덜 줌** |
| 8 굿즈 항목 둘(각 25,000), 첫째의 답만 끊김(payment-svc 경계, 토스 모양만) | **25,000 한 번** | 두 답 모두 `CANCELLED` | **덜 줌** |
| 9 첫째가 **처리 전에** 끊김, 바로 둘째 | 90,000 한 번 | 첫째 건을 `FAILED(SUPERSEDED)`로 닫고, 실행기가 첫째를 **환급 실패**로 끝냄 | 자동으로 못 줌(CS에는 보임) |
| 10 결제사가 첫째를 우리 상한보다 늦게 처리(4초), 그 사이 둘째 | **90,000 두 번** | 원장 90,000. 첫째는 돈이 나갔는데 **환급 실패** | **두 번 나갈 길**(CS가 또 돌려주면) |
| 11 첫째의 실행기가 먼저 돎(1분 뒤) → 둘째 | 90,000 두 번 | 맞음 | 정상 |
| 12 두 장 금액이 다름(90,000·45,000), 첫째의 답만 끊김 | 90,000 | 둘째는 보내지 않고 나중에 계좌 대기 | 정상. 다만 계좌를 다시 묻는다 |

핵심 출력(경우 1과 3):

```
[S1 첫 취소 답만 끊김→바로 둘째 가상계좌] 답 ["REFUND_PENDING:UNKNOWN","ACCEPTED"] | 결제사 [90000] 합 90000 | 원장 90000 | payment_cancel 0edb 90000 CANCELED, b1e1 90000 CANCELED
[S1 가상계좌 실행기 뒤] 결제사 [90000] 합 90000 | 취소 행 0edb 90000 REFUNDED, b1e1 90000 REFUNDED | 주문 REFUNDED
[S2 장애 없이 동시 20회 가상계좌] 6회 답 ACCEPTED/ACCEPTED 결제사 90000 환급행 180000 ; 8회 답 ACCEPTED/REFUND_PENDING:UNKNOWN 결제사 90000 환급행 90000 ; 6회 답 ACCEPTED/ACCEPTED 결제사 180000 환급행 180000
```

- 앞 묶음의 리뷰보다 넓다. 팬 취소에서는 답 하나만 잃어도 나고, **장애가 전혀 없어도** 겹치면 난다. 겹쳤을 때는 첫째가 스스로 끝낸 행을 둘째가 '앞 행이 반영됐다'로 읽는다.
- 프로세스가 죽는 것은 따로 돌리지 않았다. 결제사가 처리한 뒤 payment-svc가 죽으면 `REQUESTED` 행만 남아 경우 1과 같은 상태가 된다(코드로 봄).

#### 2.2 카드·계좌이체

| 경우 | 카드(토스 모양)·계좌이체 | 카드(포트원 모양) |
| --- | --- | --- |
| 답만 끊김, 처리 전 끊김, 늦은 처리, 금액 다름 | 표마다 한 번. 장부 맞음 | 같음 |
| 겹침 20회(카드, 토스 모양) | 덜 준 것 0회(10회는 둘째가 기다림) | 재지 않음 |
| 첫째의 답만 끊기고 **실행기가 11분 동안 돌지 않은 채** 둘째 | 두 번 모두 나가고 맞음 | 둘째는 나가지 않고 환급 실패로 남음(CS에 보임, §9 다) |
| 같은 경우에 3시간이 지남 | 나간 합은 맞고 첫째는 결과 모름으로 남음 | 둘 다 결과 모름으로 남음 |

카드는 `beginConfirmedCancel`의 10분 창이 먼저 막고, 앞 행의 반영을 새 취소의 끝으로 보는 코드를 지나지 않는다. 덜 주거나 두 번 주는 것은 가상계좌만이다.

#### 2.3 굿즈의 같은 항목(2026-12-17 시험 담당과 다시 재현)

항목 하나는 25,000원이다. 다른 항목의 잔액이 남아 있어 두 번째도 나간다.

| 경우 | 지금 | 판정 |
| --- | --- | --- |
| 틀린 계좌로 취소(422) → 같은 항목을 맞는 계좌로 새 취소 → 첫 취소의 계좌 다시 받기. **장애 없음**(토스 모양, 시험 담당) | **25,000 두 번** | 이중 환급 |
| 결제사의 늦은 처리, 또는 다시 부르기를 다 쓴 뒤 같은 항목을 새 취소(시험 담당) | 한 번. 앞 행의 반영으로 끝내기 때문이다. 처음 세운 §5.3대로만 고치면 **두 번** | 처음 설계의 빈틈 |
| **카드**: 첫 답을 잃고 다시 부르기 다섯 번(7시간 21분) 내내 결제사에 닿지 못해 `RETRY_EXHAUSTED`, 같은 항목을 새 취소 | 토스 모양 **25,000 두 번**, 원장 25,000. 포트원 모양은 잔액 검사에 걸려 한 번이고 결과 모름으로 남음 | 이중 환급(드묾) |

```
카드 소진 토스 모양: REFUND_PENDING → REJECTED(RETRY_EXHAUSTED) 결제사 [25000] → 새 취소 REFUNDED 결제사 [25000,25000] 원장 25000 건 ["REQUESTED","CANCELED"]
```

셋 다 뿌리가 같다. core-svc가 같은 항목의 앞 환급과 새 환급을 잇지 않아, payment-svc는 둘이 같은 돈인지 알 수 없다.

#### 2.4 코드로만 읽은 것

- 2.1의 굿즈는 core-svc를 띄우지 않고, core-svc가 보내는 것과 같은 요청을 payment-svc에 직접 보냈다.
- 회차 취소는 항목 하나의 실행기(`EventTicketCanceller`)만 돌렸다. 일괄 작업 전체는 돌리지 않았다.
- 실제 토스·포트원 서버로는 하지 않았다.

### 3. 원인

`cancel-confirmed-payment.ts`의 `#settlePrior`는 가상계좌 결제에 계좌를 실은 새 시도가 오면, 그 결제의 진행 중 행을 **취소 ID와 상관없이** '이 환급의 앞 시도'로 본다. 가르는 값은 금액뿐이다.

- 앞 행이 반영됐으면 `satisfyWithPriorCancel`이 새 취소 ID로 `CANCELED` 표시 행을 만들고 보내지 않는다(경우 1~5, 7, 8).
- 앞 행이 아직 반영되지 않았으면 만든 지 얼마 안 됐어도 닫고 새 취소를 보낸다(경우 9·10).

ADR-0316은 굿즈가 계좌를 다시 받을 때 새 취소 ID를 쓰는 것을 위해 이렇게 정했다. 값이 같은 다른 표가 올 수 있다는 것은 따지지 않았다. 굿즈의 부분 취소도 같은 구멍이다.

**결제사 답으로 가를 수 있나**

| | 토스 | 포트원 |
| --- | --- | --- |
| 조회 답의 취소 목록 | `cancels[]`: 금액, 사유, `transactionKey`(취소마다 하나), 시각. `cancelRequestId`는 비동기 결제만이고 일반 결제는 늘 null | `cancellations[]`: `id`, `pgCancellationId`, `totalAmount`, `reason`, `requestedAt`, 상태 |
| 우리 멱등키 | 문서에 돌려준다는 말이 없음 | 스키마에 없음 |
| 우리 어댑터가 읽는 것 | 남은 금액만 | 낸 금액 − 취소 합만 |

답을 잃은 취소의 `transactionKey`·`id`는 우리도 모른다. 그래서 멱등키로 바로 짝지을 수 없고, 짝지으려면 사유 글에 취소 ID를 넣어야 한다. 하지만 한 결제의 취소는 한 번에 하나만 보내므로, **앞 행이 반영됐는지**는 지금처럼 잔액(앞 행의 기대 잔액 − 금액)으로 가를 수 있다. 틀린 것은 그 답을 **다른 환급에** 쓴 것이다.

출처(공개 문서, 2026-12-17 읽음): https://docs.tosspayments.com/reference · https://docs.tosspayments.com/guides/v2/cancel-payment · https://raw.githubusercontent.com/portone-io/developers.portone.io/main/src/schema/v2.openapi.json(1.16.0, `SucceededPaymentCancellation`·`PartialCancelledPayment`·`CancelPaymentBody`)

**시뮬레이터가 숨기거나 만든 것**

- 이 결함을 만들지 않았다. 나간 취소의 수와 합은 시뮬레이터가 실제로 처리한 목록이고, 새 취소를 보내지 않는 쪽은 payment-svc다.
- 더 너그러운 곳: 같은 결제의 취소 둘을 겹쳐 받는다. 토스에는 잇단 요청 거절(`FORBIDDEN_CONSECUTIVE_REQUEST`)이 있고 어댑터는 이를 결과 모름으로 읽으므로, 실제에서는 경우 10이 덜 나고 기다림이 늘 수 있다.
- 더 빠른 곳: 가상계좌 환불을 바로 끝난 것으로 준다. 토스 문서는 은행 입금을 취소 뒤 2영업일로 적는데 그때까지 잔액을 어떻게 주는지는 적지 않았다. 포트원은 `REQUESTED`(비동기)로 답할 수 있다. 새 설계는 둘 다 안전한 쪽으로 간다. 반영으로 보이지 않으면 둘째를 보내지 않는다.

### 4. 판정

| 번호 | 판정 | 심각도 | 범위 |
| --- | --- | --- | --- |
| 1 앞 행의 반영을 다른 환급의 끝으로 적음 | **실제 결함**. 장애 없이도 재현. 장부끼리도 어긋난다(취소 행 합 > 원장) | 높음 | 고친다 |
| 2 방금 보낸 다른 환급을 닫음 | **실제 결함**, 같은 자리. 환급 실패로 남거나, 돈이 나갔는데 실패로 남는다 | 높음 | 고친다 |
| 3 굿즈의 다른 항목 | 1과 같은 뿌리 | 높음 | 고친다 |
| 3-1 굿즈의 같은 항목을 새로 취소(카드 포함), 옛 환급의 계좌 다시 받기 | **실제 결함**. 두 번 나간다(§2.3) | 높음 | 고친다 |
| 4 카드·계좌이체 | 이 결함 없음 | - | 그대로 |

### 5. 설계

대안 비교와 고른 까닭은 [ADR-0474](../../adr/0474-settle-prior-cancel-by-cancellation-id.md)에 있다. 임시 구현으로 §2의 가상계좌 경우를 모두 다시 돌려 확인했고, 임시 구현은 되돌렸다.

#### 5.1 payment-svc

1. `domain/confirmed-cancel.ts`에 '같은 환급의 앞 시도인가'를 가르는 순수 함수를 둔다: `confirmedCancelIdemKey(취소 ID, 앞 행의 attempt) === 앞 행의 idemKey`. 글자 앞부분 비교는 쓰지 않는다(취소 ID가 `-a1`로 끝날 수 있다).
2. `execute`: 앞 행 가운데 같은 환급이 하나라도 있으면 지금의 `#settlePrior` 그대로다. 앞 행이 있고 모두 다른 환급이면 새 메서드로 간다.
   - 행이 둘 이상이거나 차단기·호출 한도에 걸리면 보내지 않음.
   - 단건 조회 한 번 → `settlePriorConfirmedCancel`.
   - `APPLIED` → 지표 `applied`, **결제를 다시 읽고**(누적 취소액이 바뀌었다) `beginConfirmedCancel`로 간다.
   - `RESEND`이고 앞 행이 `REQUESTED`이고 만든 지 `CONFIRMED_CANCEL_BUSY_WINDOW_MS` 이상이면 `closeSupersededCancel` → 닫았으면 `not_applied`, `beginConfirmedCancel`로 간다.
   - 그 밖 → `undecidable`, `REFUND_ACCOUNT_REQUIRED`.
   - `CANCEL_PENDING`인 앞 행도 조회한다(반영됐을 때만 끝낸다).
3. `beginConfirmedCancel`이 `BUSY`인데 가상계좌이고 이번에 계좌를 받았고 자기 행이 없으면 `UNKNOWN`이 아니라 `REFUND_ACCOUNT_REQUIRED`다. 두 요청이 앞 행을 읽은 뒤 겹칠 때다. 계좌 없이 온 호출은 지금 그대로 `UNKNOWN`이다.
4. 저장소 `beginConfirmedCancel`: 자기 행이 `FAILED(SUPERSEDED)`이고 같은 취소 ID의 더 뒤 시도 행이 없으면 `ACCOUNT_REQUIRED`, 있으면 지금처럼 `REJECTED`다. 같은 잠금 안에서 본다. 시도 번호는 3까지라 키 셋을 `=`로 견주면 된다.
5. `satisfyWithPriorCancel`은 같은 환급에만 쓴다.

#### 5.2 purchase-svc

계좌 다시 받기(`RequestRefundAccount`)의 답이 `REFUND_ACCOUNT_REQUIRED`이면 이미 있는 `attemptExists`로 그 시도의 결제 취소 건이 만들어졌는지 본다. 없으면 `saveAnswer`가 같은 문장에서 `refund_attempt`를 앞 번호로 되돌린다(지금 번호가 올린 번호일 때만). 계좌 대기 표시와 답(422)은 그대로다. 확인을 못 하면 되돌리지 않는다. 없으면 둘째를 세 번 누르는 것만으로 상한에 걸려 CS로 간다.

`saveAnswer`의 새 칸은 `clearWaiting`의 `refundAttempt`·`onlyIfAttempt`와 같은 모양이다. 환급 실행기·팬 취소·승인 환불·회차 취소는 고치지 않는다. `REFUND_ACCOUNT_REQUIRED`를 이미 계좌 대기로 다룬다.

#### 5.3 core-svc(굿즈)

2026-12-17에 다시 썼다. 처음에는 계좌 다시 받기만 같은 ID로 이었는데, 같은 항목을 '새 취소'로 환급하는 길이 빠져 두 번 나갔다(§2.3, 시험 담당 재현). 까닭과 대안은 ADR-0474 결정 5~8에 있다.

**말 뜻**

- **사슬**: `replaces_refund_id`로 이어진 환급 행들. **첫 ID**는 아무것도 대신하지 않은 맨 앞 행의 `id`다. **시도 번호**는 첫 행이 0이고 이을 때마다 1 는다. payment-svc에는 늘 (첫 ID, 시도 번호)로 부른다. 환급 행·멱등 기록·화면 답의 취소 ID는 그 행의 `id` 그대로다.
- **가장 나중 환급**: 그 항목을 담은 환급 행 가운데 만든 시각, ID 차례로 맨 뒤다.
- **안 나간 것이 분명함**: 가장 나중 환급이 `PG_REJECTED`이거나, 그 사슬의 **모든** 행이 `REJECTED`·`REFUND_ACCOUNT_REQUIRED`·`attempts = 0`이다. `attempts`가 0이면 첫 부름에서 바로 '계좌 필요'를 받은 것이다. 그때 payment-svc는 보내지 않았거나 결제사가 계좌를 거절했다. 다시 부르기에서 받은 '계좌 필요'(`attempts` 1 이상)는 '아직 반영되지 않음'일 수 있어 분명하지 않다.

**새 취소(`createCancellation`)의 규칙.** 순수 함수 하나(`domain/merch-order.ts`)로 두고, 주문 행을 잠근 트랜잭션 안에서 부른다.

| 고른 항목들의 가장 나중 환급 | 하는 일 |
| --- | --- |
| 하나라도 `REQUESTED`·`CANCEL_PENDING` | 409(지금과 같은 답) |
| 모두 없거나, 있어도 안 나간 것이 분명함 | **새 사슬**: 새 ID, 시도 0. 묶음·금액이 앞과 달라도 된다 |
| 결과를 모른 적이 있는 것이 정확히 하나이고 **항목 묶음과 금액이 모두 같음**, 가상계좌 | **잇기**: `replaces_refund_id` = 그 행, 새 행의 시도 번호 = 앞 번호 + 1, 계좌를 실어 부름 |
| 같은 조건, 카드 | **되살리기**: 새 행을 만들지 않고 그 행(`RETRY_EXHAUSTED`)을 `REQUESTED`·`attempts` 0·`fail_reason` 빔·다음 시각으로 바꾸고 항목 자리를 다시 잡는다. 같은 취소 ID·시도 0이라 결제사 멱등키가 같고, 3시간이 지났으면 payment-svc가 먼저 조회한다. 답의 취소 ID도 그 행이다 |
| 항목이 일부만 겹침(앞 {a}, 지금 {a, b}. 앞 {a, b}, 지금 {a}) | 409 + SEV2 |
| 사슬 둘과 만남(앞 {a}와 {b}, 지금 {a, b}) | 409 + SEV2 |
| 묶음은 같은데 금액이 다름(그사이 다른 항목이 환급돼 배송비가 붙음) | 409 + SEV2. 앞 환급의 계좌 다시 받기는 앞 금액으로 된다 |
| 이을 시도 번호가 3을 넘음 | 409 + SEV2 |

- SEV2는 `merch-refund-unresolved`(주문 ID, 까닭 `overlap`·`two-chains`·`amount`·`attempts`·`unclaimed`)다. 409이면 아무것도 쓰지 않고 payment-svc도 부르지 않는다.
- **팬이 막히지 않는가**: 흔한 경우(계좌를 잘못 적음)는 '분명함'이라 몇 번이든, 어떤 묶음으로든 새로 취소된다. 결과를 모른 적이 있으면 앞과 같은 묶음으로 취소하거나 앞 환급의 계좌를 다시 넣으면 된다. 둘 다 안 되는 것은 상한까지 쓴 사슬과, `RETRY_EXHAUSTED`인데 금액이 달라진 것뿐이다. 사람이 결제사 기록으로 정한다.
- **가상계좌인지**는 `MerchCancel`이 이미 읽은 `virtualAccountPaid`를 넘긴다. 계좌 대기로 끝난 환급은 가상계좌뿐이다.
- **에스크로 주문**은 늘 전체 취소라 묶음이 같다.

**계좌 다시 받기(`beginAccountRetry`)**: 사슬 끝 행이 그 행의 모든 항목에서 가장 나중 환급이고, 항목이 구매자 취소면 `READY`, 미수령이면 `CANCELLED`일 때만 받는다. 아니면 409다. 시도 상한(3회 [가정])은 그대로이고, 보내지 않은 답도 횟수를 쓴다. 상한에 걸릴 때마다 SEV2 `merch-refund-account-attempts-exhausted`를 남긴다. 구매자 취소는 새 취소로 이어 갈 수 있고, 미수령은 항목이 `READY`로 돌아가지 않아 사람이 본다.

**미수령 자동 취소(`cancelUnclaimed`)**: 가장 나중 환급이 결과를 모른 적이 있는 항목은 빼고 만든다(계좌가 없어 이을 수 없다). 뺀 것이 있으면 SEV2를 남긴다. 다음 영업일에도 남아 있으면 다시 남으므로 조용히 멈추지 않는다.

**잠금**: 세 자리(새 취소, 계좌 다시 받기, 미수령) 모두 지금처럼 주문 행을 `FOR UPDATE`로 잡은 뒤에 환급 행을 읽고 쓴다. 그래서 같은 항목의 둘이 동시에 오면 늦은 쪽은 먼저 온 쪽의 끝나지 않은 행을 보고 409다. 다시 부르기의 결과 반영(`refundResult`)은 주문 행을 잠그지 않는다. 그래서 **끝나지 않은 행을 보면 항목 자리를 잡아 보기 전에 409로 끝내야 한다**. 그러지 않으면 읽은 뒤 거절로 풀린 자리를 잡아, 잇지 않은 새 사슬이 생긴다. 항목 자리의 부분 유일 인덱스는 마지막 안전망으로 남는다.

**부르기**: `merch-cancel.ts`·`merch-refund-account.ts`·`merch-refund-retry.ts`·`merch-unclaimed.ts`가 (첫 ID, 시도 번호)로 부르고 `distinct_refund`를 참으로 싣는다. `dueRefunds`·`dueUserRefunds`의 재귀 조회와 메모리 저장소도 첫 ID를 함께 준다.

**payment-svc 쪽**: 계약 `CancelPaymentRequest.distinct_refund`(불, 다음 번호 8)를 더한다. 뜻은 '부르는 쪽은 같은 환급에 늘 같은 취소 ID를 쓴다'다. `order_kind`가 `MERCH`인데 이 값이 거짓이면 §5.1의 2·3을 쓰지 않고 지금 코드 그대로다. 티켓은 값을 보지 않는다.

#### 5.4 멈추거나 겹치는 자리마다의 동작

A는 첫째, B는 둘째 환급이다. 둘 다 가상계좌이고 B가 계좌를 싣고 왔다.

| 자리 | 지금 | 고친 뒤 | 나가는 돈 |
| --- | --- | --- | --- |
| A 처리됨·답 유실 → B | A 반영, B는 보내지 않고 끝 | A 반영, B 보냄 | A 1, B 1 |
| A가 막 끝나는 중 B의 조회가 반영을 봄(겹침) | B는 보내지 않고 끝 | A는 한 번만 원장에 더해지고 B 보냄. A의 늦은 끝내기는 이미 끝난 행을 본다 | A 1, B 1 |
| A를 결제사가 처리하는 중 → B의 조회가 '반영 아님' | A를 닫고 B 보냄. A가 늦게 나감 | B는 계좌 대기. A는 자기 길로 끝남 | A 1, B는 계좌를 다시 넣으면 1 |
| A 처리 안 됨 → 10분 안에 B | A를 닫음(환급 실패), B 보냄 | B는 계좌 대기. A는 1분 뒤 조회로 계좌 대기(계좌를 다시 받은 시도면 15분마다 다시 조회) | 계좌를 다시 넣으면 각 1 |
| A 처리 안 됨 → 10분 뒤 B | 같음 | A를 닫고 B 보냄. A는 다음 호출에서 계좌 대기 | A는 계좌를 다시 넣으면 1, B 1 |
| B의 조회 실패·차단기 열림·한도 | 결과 모름, 행 없음 | 계좌 대기, 행 없음 | B 0(다시 넣으면 1) |
| A `CANCEL_PENDING`(결제사 비동기) | 늘 결과 모름 | 조회해서 반영이면 A를 끝내고 B 보냄. 아니면 계좌 대기 | 두 번 나가지 않음 |
| A를 원장에 더한 뒤 B의 행을 만들기 전에 멈춤 | - | B의 행이 없으므로 다음 호출이 계좌 대기 | B 0(다시 넣으면 1) |
| A를 닫은 뒤 B의 행을 만들기 전에 멈춤 | A 환급 실패 | A·B 모두 다음 호출에서 계좌 대기 | 각 0(다시 넣으면 1) |
| B의 행을 만든 뒤 멈춤 | 다음 호출이 조회로 가름 | 같다 | 많아야 1 |
| 같은 환급의 시도 1이 시도 0을 만남 | ADR-0316 그대로 | 같다 | 1 |
| 카드·계좌이체 | 10분 창 | 같다 | 같다 |
| 굿즈: 앞 환급을 결제사가 늦게 처리한 뒤 같은 묶음을 새 취소 | 한 번 | 이은 시도가 앞 행의 반영을 보고 끝남 | 1 |
| 굿즈: 이은 행을 커밋한 뒤 부르기 전에 멈춤 | - | 다시 부르기가 같은 첫 ID·시도 번호로 부른다. 계좌가 없어 다섯 번 뒤 `RETRY_EXHAUSTED`와 SEV2, 다시 취소하면 잇는다(지금의 계좌 다시 받기와 같다) | 0(다시 취소하면 1) |
| 굿즈: 새 취소로 환급한 뒤 옛 환급의 계좌 다시 받기 | **두 번** | 409, 부르지 않음 | 1 |
| 굿즈 카드: `RETRY_EXHAUSTED` 뒤 새 취소 | 토스 모양 **두 번** | 되살린 행을 같은 취소 ID로 부름. 그사이 같은 주문의 다른 환급이 끝나 잔액으로 가를 수 없으면 결과 모름 → SEV2 | 1 |
| 굿즈: 새 취소 둘, 또는 새 취소와 계좌 다시 받기가 동시 | 항목 자리로 한쪽만 | 주문 행 잠금으로 한쪽만, 늦은 쪽 409 | 1 |

멈춘 채 남는 것은 A가 `CANCEL_PENDING`인데 결제사가 영영 반영하지 않을 때뿐이다. 그때 B는 계좌 대기로 남고 CS '환불 대기' 건이 열려 있다. 지금도 같다.

#### 5.5 마이그레이션·배포·되돌리기

- **마이그레이션 없음**, 되돌리기 하한 없음(ADR-0467). 새 코드가 쓰는 행의 모양은 지금과 같다.
- **배포 차례를 가리지 않는다**(2026-12-17에 바꿈). 처음에는 'core-svc 먼저'로만 지켰는데, 어기면 굿즈의 같은 환급이 두 번 나갔다. `distinct_refund`가 그 차례를 대신한다.

| 함께 도는 것 | 굿즈 | 티켓 |
| --- | --- | --- |
| 새 payment-svc + 옛 core-svc(값 없음) | 지금과 똑같다. 남은 결함도 그대로다(다른 항목은 덜 주고, 옛 환급의 다시 받기는 두 번 나갈 수 있다) | 고쳐짐 |
| 옛 payment-svc + 새 core-svc(모르는 값은 버려진다) | 같은 항목은 한 번. 다른 항목의 덜 준 환불은 남음 | 지금과 같음 |
| 둘 다 새것 | 고쳐짐 | 고쳐짐 |

- 하나 남는 틈: 옛 core-svc가 `cancel-{새 ID}-a{n}`으로 보내 놓고 결과를 모르는 환급을 새 core-svc가 이어 받으면 첫 ID가 달라 다른 환급으로 보인다. 계좌를 다시 받은 굿즈 환급이 진행 중일 때만이고, 나간 배포가 없어 지금은 그런 행이 없다. 첫 출시 뒤에 이 고침을 올리게 되면 `merch_refund`에 `replaces_refund_id`가 있고 끝나지 않은 행이 0인지 먼저 본다.
- 새 payment-svc와 옛 purchase-svc는 계좌 시도 횟수가 더 빨리 닳을 뿐 돈은 같다.
- 옛 payment-svc 파드가 남은 동안에는 지금 결함이 그대로다.
- 이미 잘못 적힌 행을 고치는 코드는 두지 않는다. 스테이징·운영에 나간 배포가 없다(ADR-0471 결정 7). 개발·데모 데이터는 payment DB에서 아래로 찾는다. 같은 취소 ID의 시도끼리 겹친 줄은 정상 표시다.

```sql
SELECT p.order_id, p.cancelled_amount, sum(c.amount) AS rows_total, array_agg(c.idempotency_key) AS keys
  FROM payment p JOIN payment_cancel c ON c.payment_id = p.id AND c.status = 'CANCELED'
 GROUP BY p.id HAVING sum(c.amount) > p.cancelled_amount;
```

### 6. 손댈 파일

| 파일 | 고침 | 역할 |
| --- | --- | --- |
| `docs/adr/0474-…`, ADR-0315·0316·0473 머리, payment §4.1·§6·§11, transfer-refund §3.1·§11 R-T43, data.md, payment.proto 주석, 이 파일 | 정본 | plan |
| `docs/api/proto/peaket/payment/v1/payment.proto`의 `bool distinct_refund = 8`과 그 생성물(`packages/contracts`, `gen`) | 계약 칸. 생성물과 한 커밋이어야 해 구현이 맡는다(지금까지의 계약 고침과 같다) | impl |
| `services/payment-svc/test-int/merch-va-refund-settle.int.test.ts` | P-T79 ⑥·⑧ 끝에서 끝까지 | test |
| `services/purchase-svc/test-int/va-refund-settle.int.test.ts`(새) | P-T79 ①~⑤·⑦ 끝에서 끝까지 | test |
| `services/payment-svc/test-int/payment-cancel-refund-account.int.test.ts`, `services/payment-svc/test/cancel-confirmed-payment-attempt.test.ts` | P-T79의 payment-svc 경계와 §7.2 | test |
| `services/purchase-svc/test/refund-account-rv28.test.ts`(또는 옆의 새 파일) | 시도 번호 되돌리기(단위) | test |
| `services/core-svc/test-int/shop-refund-account.int.test.ts`, `services/core-svc/test/merch-refund-retry.test.ts`, `…/merch-unclaimed.test.ts` | P-T79 ⑥ | test |
| `services/payment-svc/src/modules/payment/domain/confirmed-cancel.ts`, `…/application/cancel-confirmed-payment.ts`, `…/adapters/db/drizzle-confirm-jobs.ts`, `…/domain/ports.ts`(주석) | §5.1. 머리말 주석의 '새 취소 ID 또는'도 고친다 | impl |
| `services/purchase-svc/src/modules/refund/application/request-refund-account.ts`, `…/domain/ports.ts`, `…/adapters/db/drizzle-cancellation.ts` | §5.2 | impl |
| `services/core-svc/src/modules/shop/domain/merch-ports.ts`, `…/domain/merch-order.ts`, `…/adapters/db/drizzle-merch-orders.ts`, `…/adapters/memory-merch-orders.ts`, `…/application/merch-cancel.ts`·`merch-refund-account.ts`·`merch-refund-retry.ts`·`merch-unclaimed.ts`, `…/adapters/grpc-payment.ts` | §5.3 | impl |
| `services/payment-svc/src/modules/payment/inbound/payment.grpc.ts` | `distinct_refund` 읽기 | impl |

### 7. 시험 목록

돈의 정답은 결제사 시뮬레이터가 실제로 처리한 취소 목록이다. 끝에서 끝까지 시험은 모두 마지막에 **결제사 취소 합 = 결제 원장 누적 취소액 = `REFUNDED` 취소 행 합**을 단언한다. 보호기는 늘 열린 대역을 쓴다(§2의 차단기 문제).

#### 7.1 새 시험

| 이름 앞머리 | 단언 | 정본 | 잡아야 할 틀린 구현 | 기준 트리 |
| --- | --- | --- | --- | --- |
| `P-T79 ① 세부 1` 팬이 표 둘을 따로 취소, 첫째의 답만 끊김(토스·포트원, 바로·11분 뒤) `[ASVS v5.0.0-2.3.4]` | 결제사 [90,000, 90,000]. 둘째 답 `ACCEPTED`. 1분 뒤 틱에 첫째도 `REFUNDED`, 주문 `REFUNDED` | payment §4.1 '앞 행이 다른 환급일 때' ① | 금액만 보고 끝냄. 앞 행을 원장에 더하지 않고 보냄(포트원은 잔액이 맞지 않아 실패) | 실패 |
| `P-T79 ① 세부 2` 금액이 다른 두 장 | 결제사 [90,000, 45,000] | 같음 | 금액 검사를 남김 | 실패 |
| `P-T79 ① 세부 3` 세 장을 잇달아 | 결제사 90,000 셋, 원장 270,000 | 같음 | 결제를 다시 읽지 않음 | 실패 |
| `P-T79 ① 세부 4` 승인 환불·회차 취소의 계좌 다시 받기, 답·조회 모두 끊김 | 결제사 [100,000, 100,000], 둘째 `REFUNDED`. 회차 취소의 첫째는 §9 가 때문에 상태를 단언하지 않고 원장 200,000까지만 본다 | 같음 | 첫 시도(0)에만 고침 | 실패 |
| `P-T79 ②` 두 취소를 겹침, 20회 | 문(게이트)으로 ㉮ 둘째가 첫째의 행을 읽은 뒤 첫째가 끝남 ㉯ 둘째의 조회 때 첫째는 결제사에서 처리됨·원장 전 ㉰ 둘 다 앞 행이 없는 것을 읽은 뒤 행을 만듦. 매번 나간 합 = `REFUNDED` 합. 계좌 대기로 남은 쪽을 다시 넣으면 180,000 | §4.1 ①③ | 앞 행이 `CANCELED`로 바뀐 것을 새 환급의 끝으로 봄, 두 번 더함 | 실패 |
| `P-T79 ③ 세부 1` 처리 전 끊김, 바로·599,999ms | 결제사 0건, 둘째의 `payment_cancel` 0행, 둘째 계좌 대기, 첫 건 `REQUESTED` 그대로 | §4.1 ③ | 바로 닫음 | 실패 |
| `P-T79 ③ 세부 2` 600,000ms | 첫 건 `FAILED(SUPERSEDED)`, 둘째 나감. 틱 뒤 첫째는 `refund_failed_at` 빔·계좌 대기, 계좌를 다시 넣으면 나가 합 180,000 | §4.1 ②, '옛 시도의 다시 부름' | 닫힌 첫째를 `REJECTED`로 답함 | 실패 |
| `P-T79 ④` 결제사의 늦은 처리 | 첫 건을 닫지 않음. 처리된 뒤 틱에 첫째 `REFUNDED`, 둘째는 다시 넣어 나감. 합 180,000. 시뮬레이터 `delay`와 짧은 호출 상한을 쓰고, 고정 대기 대신 시뮬레이터의 취소 수가 1이 될 때까지 기다린다 | §4.1 ③ | 닫고 보냄 | 실패 |
| `P-T79 ⑤` 둘째를 다섯 번 거듭 | 다섯 번 모두 422, `refund_attempt` 0, 계좌 대기 유지. 10분 뒤 한 번 더는 `REFUNDED`이고 키는 `-a1`. 대조: 결제사가 계좌를 거절하면(건이 만들어짐) 시도 번호는 오른 채다 | transfer-refund §3.1 | 늘 되돌림, 되돌리지 않음 | 실패 |
| `P-T79 ⑥ 세부 1` 굿즈(core-svc) | 계좌 다시 받기와 그 재시도·미수령 재시도가 사슬 첫 행 ID와 시도 번호(1·2)로 부름. 응답·환급 행은 새 ID | payment §6 '굿즈' | 새 행 ID로 부름, 재시도만 빠뜨림 | 실패 |
| `P-T79 ⑥ 세부 2` payment-svc 경계 | 다른 항목(새 ID, 시도 0·1 모두)은 [25,000, 25,000], 같은 환급(같은 ID, 시도 1)은 [25,000] 한 번 | §4.1 | 시도 번호만 보고 같은 환급으로 봄 | 앞은 실패, 뒤는 통과(회귀) |
| `P-T79 ⑦` 카드로 ①③④ | 앞 행 조회 0번, 표마다 한 번. 10분 안에는 둘째 `UNKNOWN` | 취소 건 기록과 기대 잔액 | 새 길을 카드에도 씀 | 통과(회귀) |
| `P-T79 단위 ①` 같은 환급 가르기 | 시도 0·1·3의 자기 키는 참, 다른 ID는 거짓, ID가 `X-a1`인 다른 취소와 `X`의 시도 1은 거짓 | §4.1 | 앞부분 비교 | 실패 |
| `P-T79 단위 ②` 다른 환급의 갈래 | 앞 행 `CANCEL_PENDING`: 반영이면 보냄, 아니면 보내지 않음. 조회 실패·가를 수 없음·닫기 0행·둘 이상·계좌를 실은 `BUSY`는 `REFUND_ACCOUNT_REQUIRED`·만들기 0(`BUSY`는 전송 0). 지표 값 | §4.1 ①~③ | 결과 모름으로 답함 | 실패 |

**더할 시험(2026-12-17, §5.3을 다시 쓴 뒤).** 따로 적지 않으면 `merch-va-refund-settle.int.test.ts`에 두고 두 결제사 모양으로 돈다. 모두 '한 항목에 한 번'과 세 장부의 합을 본다. 409이면 새 환급 행 0·payment-svc 호출 0·SEV2 한 줄을 함께 본다.

| 이름 앞머리 | 단언 | 정본 | 잡아야 할 틀린 구현 | 기준 트리 |
| --- | --- | --- | --- | --- |
| `P-T79 ⑥ 세부 9·10`(이미 있음) | 그대로 둔다. 이은 새 행이 첫 ID·`-a1`로 불렸다는 단언을 더한다 | payment §6 '같은 항목을 새로 취소할 때' ③ | 새 사슬로 만듦 | 돈은 통과, 더한 단언은 실패 |
| `P-T79 ⑧ 세부 1` 틀린 계좌로 취소 → 새 취소로 환급 → 옛 환급의 계좌 다시 받기(토스 모양) | 마지막은 409, 결제사 [25,000] | ADR-0474 결정 7 | 가장 나중 환급인지 보지 않음 | 실패 |
| `P-T79 ⑧ 세부 2` 계좌만 잘못 적은 뒤 | {a}가 거절된 뒤 {a, b}를 취소하면 새 사슬·시도 0으로 [50,000]. 네 번 거절(처음 + 다시 받기 셋) 뒤 다시 받기는 409, 새 취소는 [25,000]. 그사이 b가 환급돼 배송비가 붙어도 된다 | 결정 6 첫 줄 | 같은 항목이면 늘 잇기, 첫 행만 보고 '분명함' | 일부 실패(시험 담당이 확인) |
| `P-T79 ⑧ 세부 3` 결과를 모른 {a} 뒤 일부 겹침 | {a, b}는 409. {b}는 나감. 이어서 {a}는 첫 ID·다음 시도로 나감 | 결정 6 셋째 줄 | 첫 항목만 보고 이음, 겹쳐도 새 사슬 | 실패 |
| `P-T79 ⑧ 세부 4` 사슬 둘이 만남 | 결과를 모른 {a}와 {b} 뒤 {a, b}는 409, 하나씩은 나감 | 같음 | 하나에만 이음 | 실패 |
| `P-T79 ⑧ 세부 5` 금액이 다름 | 택배 주문(배송비 3,000원, 에스크로 아님으로 씨앗): 결과를 모른 {a} 25,000 → b 환급 → {a} 새 취소는 28,000이라 409. 옛 환급의 다시 받기는 25,000으로 나감 | 같음 | 새 금액으로 이음 | 실패 |
| `P-T79 ⑧ 세부 6` 시도 상한 | 결과를 모른 적이 있고 시도 3까지 쓴 사슬: 다시 받기 409·SEV2, 새 취소 409·SEV2 | 같음, payment §6 '굿즈' | 시도 4로 부름, 조용히 409 | 실패 |
| `P-T79 ⑧ 세부 7` 동시 | 멈춤 자리로 ㉮ 같은 항목 새 취소 둘 ㉯ 새 취소와 옛 환급의 다시 받기 ㉰ 새 취소가 끝나지 않은 행을 읽은 뒤 다시 부르기가 그 행을 거절로 끝냄. 모두 한쪽은 409이고 결제사 한 번. ㉰ 뒤 다시 취소하면 이어진다 | data.md §5 | 잠금 밖에서 읽음, 끝나지 않은 행을 '앞 환급 없음'으로 봄 | 시험 담당이 확인 |
| `P-T79 ⑧ 세부 8` 카드의 `RETRY_EXHAUSTED` | 답을 잃고 보호기를 닫은 채 1·5·15·60·360분. 보호기를 열고 새 취소 → 결제사 [25,000], 환급 행은 하나이고 답의 취소 ID가 그 행, 원장 25,000. 처리 전에 끊긴 경우는 새 취소가 같은 키로 한 번 보냄. 묶음이 다르면 409 | 결정 6 | 새 ID로 부름(토스 모양에서 두 번), 시도 번호 1로 부름(카드는 거절됨) | 토스 모양 실패 |
| `P-T79 ⑧ 세부 9` 카드 회귀 | 업무 거절 뒤 새 취소는 새 ID·시도 0으로 나감. 정상 취소의 결제사 호출 수는 지금과 같음 | P-T64 ③ | 카드도 사슬로 이음 | 통과 |
| `P-T79 ⑧ 세부 10` `distinct_refund`가 없는 굿즈 호출(payment-svc 경계, `payment-cancel-refund-account.int.test.ts`) | 결제 종류가 `MERCH`인 결제에서 답을 잃은 행 뒤, 값 없이 새 ID·시도 1로 부르면 새 전송 0(옛 core-svc). 같은 결제에 값을 참으로 부르면 나감. 티켓은 값이 없어도 나감 | 결정 8 | 값을 보지 않음, 티켓도 값을 요구함 | 첫 단언은 통과, 나머지는 실패 |
| `P-T79 ⑧ 세부 11` 상태가 바뀐 항목(core-svc `shop-refund-account.int.test.ts`) | 거절 뒤 발송·수령된 항목의 다시 받기는 409·호출 0. 미수령(`CANCELLED`)은 지금처럼 받음 | 결정 7 | 상태를 보지 않음 | 앞은 실패 |
| `P-T79 ⑧ 세부 12` 미수령 자동 취소(core-svc `merch-unclaimed.test.ts`) | 결과를 모른 적이 있는 항목은 빠지고 나머지로 환급을 만들며 SEV2 한 줄. 모두 빠지면 환급 행 0 | payment §6 | 새 사슬로 만듦, 조용히 뺌 | 실패 |
| `P-T79 단위 ③` 앞 환급 가르기(core-svc, 순수 함수) | §5.3 표의 줄마다. `attempts` 0·1, 사슬 안의 앞 행만 1인 경우, `PG_REJECTED`, 항목 차례가 달라도 같은 묶음 | 결정 6 | 끝 행만 봄, 묶음을 차례까지 견줌 | 실패(함수 없음이 아니라 저장소 동작으로 쓴다) |

#### 7.2 고칠 기존 시험

임시 구현에서 단위 10개와 통합 7개가 실패했다. 모두 '새 시도'를 **다른** 취소 ID로 만든 P-T76 시험이다. 값은 그대로 두고 앞 행과 새 시도를 **같은 취소 ID**(앞 행 시도 0, 새 시도 1)로 바꾼다.

| 파일 | 고침 |
| --- | --- |
| `test/cancel-confirmed-payment-attempt.test.ts` | 대역의 앞 행 기본 키를 `cancel-{CANCEL}`로. 이 하나로 10개가 풀린다. 첫 시험의 이름 '새 취소 ID에'는 '같은 취소 ID의 새 시도에'로 |
| `test-int/payment-cancel-refund-account.int.test.ts` | P-T76 ① 둘, ③ 셋, ④ 둘. M9a 끝의 '옛 시도를 다시 부르면 `REJECTED`'는 같은 ID에서 그대로 맞다 |

시험 담당이 이미 쓴 시험 가운데 뜻이 바뀌는 것은 없다. ⑥ 세부 1의 사슬 씨앗 가운데 항목 상태가 §5.3의 조건과 다른 것만 맞춘다. core-svc 시험에서 `cancel-{새 ID}`를 단언하는 곳은 시험 담당이 찾아 첫 행 ID로 고친다. purchase-svc의 `refund-account-reentry`·`refund-account`·`cancellation` 통합 시험 61개는 임시 구현에서 그대로 통과했다.

### 8. 명령

```bash
corepack pnpm exec turbo run build --filter=@peaket/purchase-svc^... --filter=@peaket/payment-svc^... --filter=@peaket/core-svc^... --filter=@peaket/pg-simulator
corepack pnpm --filter @peaket/payment-svc test test/cancel-confirmed-payment-attempt.test.ts test/confirmed-cancel.test.ts test/cancel-confirmed-payment-refund-account.test.ts
corepack pnpm --filter @peaket/contracts gen && corepack pnpm --filter @peaket/contracts gen:check
corepack pnpm --filter @peaket/core-svc test test/merch-refund-retry.test.ts test/merch-unclaimed.test.ts
# Docker 잠금을 잡고
corepack pnpm --filter @peaket/payment-svc test:integration test-int/payment-cancel-refund-account.int.test.ts test-int/payment-confirmed-cancel.int.test.ts test-int/merch-va-refund-settle.int.test.ts
corepack pnpm --filter @peaket/purchase-svc test:integration test-int/va-refund-settle.int.test.ts test-int/refund-account-reentry.int.test.ts test-int/refund-account.int.test.ts test-int/cancellation.int.test.ts test-int/approval-refund-payment.int.test.ts
corepack pnpm --filter @peaket/core-svc test:integration test-int/shop-refund-account.int.test.ts test-int/shop-cancel.int.test.ts
corepack pnpm exec turbo run typecheck --filter=@peaket/payment-svc --filter=@peaket/purchase-svc --filter=@peaket/core-svc --filter=@peaket/ops-svc
corepack pnpm lint
```

합치기 전에는 세 서비스의 통합 시험 전체와, 이들의 원본을 띄우는 ops-svc 통합 시험을 돌린다(CLAUDE.md).

### 9. 남은 위험과 이 묶음에서 고치지 않는 것

뿌리가 달라 적기만 한다. 앞의 둘은 돈에 닿으므로 따로 묶음을 여는 것이 좋다.

- **가. 회차 취소 행은 계좌를 다시 받은 뒤 결과를 모르면 아무도 다시 부르지 않는다**(높음, 재현함 + 코드). 환급 실행기는 회차 취소 요청 ID가 달린 행을 집지 않고(재현: 여섯 틱 뒤에도 `REFUND_PENDING`), 일괄 작업은 그 항목을 `ACCOUNT_PENDING`으로 이미 끝냈다(코드로 읽음). 계좌 대기 표시도 지워져 팬이 다시 넣을 수 없고 CS 건도 새로 열리지 않는다. transfer-refund §5는 '그 뒤 재시도는 기존 주인 규칙을 따른다'고 했는데 주인이 없다. 이 묶음 뒤 둘째 표는 제대로 나가지만 첫째 행의 이 멈춤은 남는다. 고칠 방향: 환급 실행기가 항목이 `ACCOUNT_PENDING`으로 끝난 행은 집게 한다.
- **나. 같은 환급의 표시 행이 '대사 완료 원장'에 환급으로 한 번 더 잡힌다**(중간, 재현함). 시도 0이 반영된 것을 시도 1이 알아내면 돈 없는 `CANCELED` 행이 남고, `DrizzleReconciledLedger`는 행 합으로 센다. 100,000원 환급이 200,000원·2건이 됐다. 돈은 맞고 집계만 틀리다. 이 묶음 뒤에는 다른 환급의 표시 행이 생기지 않아 줄지만 같은 환급의 것은 남는다.
- **다. 포트원 카드에서 앞 취소를 10분 넘게 모르면 뒤 취소가 환급 실패로 끝난다**(낮음, 재현함). 앞 취소가 원장에 들어가기 전의 잔액을 저장해 두고 계속 보내서다. 실행기가 10분 넘게 멈춰야 나고 CS에 보인다.
- **라. 실제 payment-svc와 이으면 굿즈 취소가 모두 503이다**(높음, 재현함). `GrpcMerchPayments.getPayment`가 `virtual_account`를 `undefined`로만 가르는데 실제 답에는 `null`이 와서 던진다(`Cannot read properties of null (reading 'bank')`). **카드 주문도 같다**: 실제 어댑터로 카드·가상계좌 주문을 하나씩 취소하니 둘 다 503 `dependency-unavailable`, 환급 행 0, 결제사 취소 0이었다. 돈은 틀리지 않지만 굿즈 구매자 취소가 전혀 되지 않는다. 결제 대기 화면의 가상계좌 안내(`merch-orders-read.ts`)도 같은 함수를 쓰지만 그때는 계좌가 있어 던지지 않을 것으로 읽었다. 한 줄 고침이나 이 묶음에 넣지 않는다. **이 결함을 고치는 순간 굿즈 취소가 처음 열리므로, 이 묶음과 함께이거나 뒤에 고쳐야 한다.**
- **마. 굿즈 계좌 다시 받기는 앞 금액을 그대로 쓴다**(낮음, 코드로 읽음). 그사이 나머지 항목이 환급돼 배송비까지 돌려줄 때가 됐어도 배송비가 빠진다.
- **같은 환급의 새 시도**: ADR-0316대로 10분을 기다리지 않는다. 팬이 새 계좌를 넣을 수 있는 것은 앞 시도를 보낸 지 1분 뒤의 조회가 '반영 아님'일 때부터라, 결제사가 1분 넘게 늦게 처리해야 두 번 나간다. 토스의 읽기 상한 권고가 60초다.
- **계좌를 한 번 더 묻는 일**: 두 취소가 겹치면 둘째는 422나 계좌 대기를 받을 수 있다. 화면 글은 그대로 '환불받을 계좌를 입력해 주세요'다.
- **굿즈의 409**: 결과를 모른 적이 있는 항목을 다른 묶음으로 취소하면 팬은 까닭을 모르는 409를 본다. 화면 글은 바꾸지 않는다. SEV2가 잦으면 안내를 더한다.
- **시도 상한**: 남이 닫은 시도는 실제로 보낸 것이라 횟수에 든다. 세 번째 시도가 닫히면 팬은 더 넣을 수 없고 CS '환불 대기' 건으로 간다.
- **실제 결제사 확인**: 가상계좌 환불 직후 조회 잔액이 바로 주는지는 시험 키로 확인하지 못했다. 바로 줄지 않으면 둘째가 계좌 대기로 남는 쪽이다. 다만 10분이 지나도록 줄지 않으면 첫째를 닫고 둘 다 나갈 수 있으므로, 실제 서버 대조 때 먼저 본다.

**불변식 검사기**: 덜 준 환불을 잡는 항목이 없다. P1·P2는 이중 승인, P3~P6은 결제와 발권, M1~M5는 정산만 본다. `order_cancellation`과 결제 원장의 금액을 견주는 항목은 없다(`src/invariants.ts`를 읽음). 앞 묶음이 제안한 P7 '이중 환불'은 더 나간 쪽만 보므로 여기에 **㉰ `REFUNDED` 취소 행 합 > `payment.cancelled_amount`**(덜 준 환불)를 더하기를 제안한다. 결제 취소가 원장에 먼저 들어가고 취소 행이 나중에 `REFUNDED`가 되므로 기다리는 시간이 필요 없다. 이 결함이면 바로 걸린다. 별도 B등급 묶음이다.

## 실패 확인

시험 담당 `va-refund-1217-test`, 2026-12-17. 돈의 정답은 결제사 흉내 서버가 실제로 처리한 취소 목록(`GET /v1/payments/{paymentKey}`의 `cancels`)이고, 끝에서 끝까지 시험은 마지막에 결제사 취소 합 = 결제 원장 누적 취소액 = 끝난 환급 행 합을 본다(계획 §9 가의 회차 취소 첫 행만 원장까지). 겹침은 확률이 아니라 payment-svc 저장소 호출·결제사 요청의 앞뒤에 한쪽을 세워 두는 자리로 정해 매번 같은 차례로 난다.

### 설계가 성립하지 않는 자리: 굿즈의 '같은 항목을 새로 취소'(구현 전에 정해야 함)

**§5.3대로만 만들면 지금 한 번 나가는 돈이 두 번 나간다.** 굿즈는 환급이 거절로 끝나면 항목이 `READY`로 돌아가, 팬이 계좌 다시 받기 말고 **새 취소**로도 같은 항목을 환급할 수 있다(ADR-0315). 새 취소는 새 ID·시도 0이라, 새 payment-svc에는 '다른 환급'으로 보인다. 끝에서 끝까지 잰 값이다(두 결제사 모양이 같다).

| 경우(25,000원 항목 하나) | 기준 트리 | §5대로 만든 임시 구현 |
| --- | --- | --- |
| 결제사가 첫 취소를 1분 넘게 늦게 처리 → 계좌 대기 → 같은 항목을 새로 취소(⑥ 세부 9) | 25,000 한 번 | **25,000 두 번** |
| 첫 취소의 답을 잃고 다시 부르기 다섯 번의 조회가 모두 실패(`RETRY_EXHAUSTED`) → 같은 항목을 새로 취소(⑥ 세부 10) | 25,000 한 번 | **25,000 두 번** |

⑥ 세부 9·10은 기준 트리에서 통과하는 회귀 시험이고, 부르는 방법이 아니라 '한 항목에 한 번'만 단언한다. 만들 수 있는 길은 하나 확인했다: 가상계좌 주문에서 같은 항목·같은 금액의 거절된 환급 행이 있으면 새 취소도 그 사슬의 다음 행으로 만들고(`replaces_refund_id`), 첫 행의 ID와 다음 시도 번호로 부른다. 이 길로 만든 임시 구현에서 아래 시험이 모두 통과했다. 시도 상한에 걸릴 때와 항목 묶음이 일부만 겹칠 때는 계획이 정해야 한다.

### 쓴 시험

| 파일 | 시험 수(새것·고친 것 포함) | 보는 것 |
| --- | --- | --- |
| `services/purchase-svc/test-int/va-refund-settle.int.test.ts`(새) | 58 | ①~⑤·⑦ 끝에서 끝까지. 팬 취소, 승인 환불·회차 취소의 계좌 다시 받기, 겹침 자리 다섯, 죽는 자리 넷, 늦은 처리, 599,999·600,000ms, 카드·계좌이체 |
| `services/payment-svc/test-int/merch-va-refund-settle.int.test.ts`(새, §6에 없던 파일) | 13 | ⑥ 세부 4~10. core-svc의 취소·계좌 다시 받기·다시 부르기와 payment-svc·결제사를 이음. 이 폴더는 이미 core-svc 원본을 읽어(`merch-path-e2e`) 새 의존이 없다 |
| `services/payment-svc/test-int/payment-cancel-refund-account.int.test.ts` | 35 | ⑥ 세부 2·3, ① 세부 7(`CANCEL_PENDING`), ③ 세부 5·6(닫힌 시도의 다시 부름) |
| `services/payment-svc/test/cancel-confirmed-payment-attempt.test.ts` | 48 | 단위 ①②. 새 함수 이름을 정하지 않고 동작(보냄·안 보냄)으로 본다 |
| `services/purchase-svc/test/refund-account-not-sent.test.ts`(새) | 6 | ⑤ 건이 없음·있음·모름 |
| `services/core-svc/test/merch-refund-retry.test.ts`, `…/merch-unclaimed.test.ts`, `…/test-int/shop-refund-account.int.test.ts` | 20, 12 | ⑥ 세부 1 |

### 기준 트리(구현 전)

위 파일에서 새 실패는 85개다: 단위 23(payment 16, purchase 5, core 2), 통합 62(purchase 44, payment 8, 굿즈 이음 7, core 3). 타입 검사는 세 서비스 모두 통과하고, 실패는 컴파일 오류가 아니라 돈·상태·답의 단언이다.

| 시험 | 기준 트리에서 나온 값 |
| --- | --- |
| ① 세부 1·2·6, ② 세부 1·2 | 결제사 취소 [90,000] 한 번(세부 2는 첫 금액만) |
| ① 세부 3 세 장(첫 답만, 세 번 모두) | [90,000, 90,000] 두 번 |
| ① 세부 4·5 승인 환불·회차 취소 | [100,000] 한 번 |
| ② 세부 3, ③ 세부 3 | 답이 계좌 대기가 아니라 `UNKNOWN` |
| ② 세부 4, ③ 세부 1, ④ 세부 1 | 첫 건을 닫고 둘째를 보냄 |
| ③ 세부 2·4 | 첫 환급이 환급 실패로 끝남, 또는 둘째가 보내지지 않아 죽을 자리에 닿지 않음 |
| ⑤ 세부 1·3 | 첫 건을 닫고 바로 보내 막히는 상태가 되지 않음. 되돌리기 자체는 단위 시험이 시도 1로 실패 |
| ⑥ 세부 4·7·8 / 세부 1·5 | [25,000] 한 번, 또는 닫고 보냄 / 새 행의 ID로 부름 |

기준 트리에서도 통과하는 회귀: ② 세부 5, ④ 세부 2(같은 환급은 한 번), ⑤ 세부 2, ⑦ 전부, ⑥ 세부 3·6·9·10, 같은 취소 ID로 바꾼 P-T76 전부.

### 고친 기존 시험

앞 행과 새 시도가 **다른** 취소 ID였던 P-T76 시험만 **같은 취소 ID의 다음 시도**로 바꿨다. 금액·결제사 호출 수·행 상태·원장 단언은 그대로이고, 바꾼 시험은 기준 트리에서도 모두 통과한다(뜻이 약해지지 않았다). 다른 취소 ID일 때의 새 약속은 P-T79가 맡는다.

- 단위 `cancel-confirmed-payment-attempt`: 앞 행 대역의 기본 키를 `cancel-{이번 ID}`로, 닫은 키 단언 둘과 첫 시험 이름도 맞췄다. 대역의 결제 읽기는 앞 행을 더한 뒤의 누적액을 돌려준다(실제 저장소와 같게).
- 통합 `payment-cancel-refund-account`: P-T76 ① 둘, ③ 셋, ④ 둘. 새 시도의 행은 `-a1`·시도 1이다. 행이 둘인 시험은 시도 0·1을 두고 시도 2로 부른다.
- core-svc `shop-refund-account.int` R-T43 ①: 부른 취소 ID의 기대값을 새 행의 ID에서 첫 행의 ID로(ADR-0474 결정 5). 다른 단언은 그대로다.

### 맞는 임시 구현과 틀린 구현

§5에 위의 '새 취소도 사슬로 잇기'를 더한 임시 구현에서 모두 통과했다(단위 128, 통합 118). §5만 만든 것은 ⑥ 세부 9·10의 네 개만 실패한다. 임시 구현은 되돌렸다. 틀린 구현은 하나씩 넣어 돌렸다. 끝에서 끝까지는 토스 모양과 죽는 자리·⑤만 돌렸다.

| 틀린 구현 | 통합에서 실패한 시험 | 단위 |
| --- | --- | --- |
| 금액이 같으면 같은 환급으로 봄 | ① 세부 1·3~5·7, ⑥ 세부 2(끝에서 끝까지 18개) | ①·② 13개 |
| 멱등키의 앞부분만 견줌 | - | ① 1개 |
| 결제사에서 반영된 앞 행을 원장에 더하지 않고 보냄 | ① 세부 1~3·7, ⑥ 세부 2 | ①·② 6개 |
| 첫 시도(0)에만 고침 | ① 세부 4·5, ③ 세부 3, ⑤ 세부 1·3, ⑥ 세부 2 | ① 1개 |
| 결제를 다시 읽지 않음 | - | ② 2개 |
| 10분 창 없이 바로 닫음 / 600,000ms도 막음 | ② 세부 4, ③ 세부 1, ④ 세부 1, ⑤ 세부 1·3 / ③ 세부 5·6 | ② 1개 / 1개 |
| 조회 실패를 '반영 아님'으로 읽음 | ③ 세부 3(11분 뒤) | ② 2개 |
| 보내지 않은 답을 결과 모름으로 | ② 세부 4, ③ 세부 1·3, ④ 세부 1, ⑤ 세부 1 | ② 9개 |
| 겹쳐서 `BUSY`일 때 결과 모름 그대로 / 이미 보낸 시도의 `BUSY`도 계좌 대기 | ② 세부 3 / - | ② 1개 / 1개 |
| 닫힌 시도는 늘 `REJECTED` / 늘 계좌 대기 / 앞 시도만 있어도 `REJECTED` | ③ 세부 2·4·5·6, ⑤ 세부 1 / P-T76 ①, ③ 세부 5·6 / ③ 세부 6 | - |
| `CANCEL_PENDING`도 10분 뒤 닫음 / 조회하지 않음 | ① 세부 7 / ① 세부 7 | ② 1개 / 2개 |
| 다른 행이 둘인데 첫 행만 봄 / 닫기가 0행인데 보냄 | - | ② 1개 / 1개 |
| 카드에도 새 길을 씀 | ⑦ 세부 1·2 | P-T76 ①·② 3개 |
| 같은 환급도 다른 환급으로 봄 | P-T76 ①·③·④, ⑥ 세부 7. 티켓 끝에서 끝까지는 통과(앞 시도가 `CANCELED`면 새 시도를 만들지 않는 규칙이 이중 환불을 따로 막는다) | P-T76 13개 |
| 시도 번호를 되돌리지 않음 / 늘 되돌림 / 지금 번호·키를 보지 않고 되돌림 | ⑤ 세부 1 / ⑤ 세부 2 / ⑤ 세부 3 | ⑤ 2개 / 3개 / - |
| 굿즈 계좌 다시 받기 / 다시 부르기 / 미수령 다시 부르기가 새 행 ID로 부름 | ⑥ 세부 1·5~8 / ⑥ 세부 1·7·9·10 / ⑥ 세부 1 | ⑥ 2개 / 1개 / 1개 |
| 사슬 조회가 첫 행이 아니라 바로 앞 행을 줌 | ⑥ 세부 1 | - |
| 새 취소를 사슬로 잇지 않음(§5 그대로) | ⑥ 세부 9·10 | - |

넣어 본 27개와 §5 그대로인 것까지 모두 하나 이상에서 잡힌다. 남은 구멍은 찾지 못했다.

### 이 묶음 밖에서 본 것(고치지 않음)

- **굿즈 취소가 실제 payment-svc와 이으면 늘 503이다**(높음, 재현함). `GrpcMerchPayments.getPayment`가 답의 `virtual_account`가 비었을 때 `undefined`로만 가르는데, 실제 답에는 `null`이 온다(`Cannot read properties of null (reading 'bank')`). `MerchCancel`은 이를 503 `dependency-unavailable`로 바꾼다. 카드도 같은 줄을 지난다. 그래서 굿즈 이음 시험은 결제 수단 읽기 하나만 정해진 답으로 두었다.
- **같은 항목에 굿즈 환급이 두 번 나간다**(높음, 기준 트리에서 장애 없이 재현, 토스 모양). 틀린 계좌로 취소(422) → 같은 항목을 맞는 계좌로 새로 취소(25,000) → 처음 취소의 계좌 다시 받기(또 25,000). 다른 항목의 잔액에서 나간다. `beginAccountRetry`가 항목 상태를 보지 않는다. 위의 사슬 잇기로 만들면 마지막이 409가 되고 한 번만 나갔다.
- **굿즈는 보내지 않은 답도 계좌 시도 횟수를 쓴다**(중간, 코드로 읽음). 다시 받을 때마다 사슬에 행이 하나 늘어 세 번이면 409다. ADR-0474 결정 3의 '쓰지 않는다'는 §5.2의 티켓만 만든다.
- 포트원 모양에서는 결제사의 계좌 거절이 업무 거절이 아니라 결과 모름으로 읽힌다. 그래서 계좌 거절로 시작하는 시험은 토스 모양만이다.
- 결제 수단 읽기의 300ms 상한은 바쁜 시험 기계에서 넘긴다. 끝에서 끝까지 시험은 답이 올 때까지 다시 묻는다.

### 돌리지 않은 것

세 서비스의 통합 시험 전체, ops-svc 통합 시험, 실제 토스·포트원 서버, 일괄 환불 작업 전체(항목 하나의 실행기만). `pnpm lint`는 시험 파일을 보지 않는다.

## 시험 결과

## 리뷰

### 시험 리뷰

### 구현 리뷰

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | va-refund-1217-plan | claude-opus-5-5 | 2026-12-17T04:31+09:00 | 2026-12-17T05:03+09:00 |
| test | va-refund-1217-test | claude-opus-5-5 | 2026-12-17T05:06+09:00 | 2026-12-17T07:02+09:00 |
| plan | va-refund-1217-plan | claude-opus-5-5 | 2026-12-17T07:03+09:00 | 2026-12-17T07:18+09:00 |

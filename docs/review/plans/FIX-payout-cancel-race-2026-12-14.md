# FIX-payout-cancel-race-2026-12-14 계획 — 지급 실행과 회차 취소가 겹쳐도 같은 돈이 두 번 나가지 않게 한다

- **무엇**: 지급을 결제사에 보내는 일과 회차 취소로 정산서를 빼고 새로 계산하는 일이 겹치면, 옛 정산서와 새 정산서가 둘 다 지급될 수 있다. 포트원 쪽(IR-06)과 토스 쪽(IR-07) 두 길을 닫고, 이미 겹친 것을 찾는 대조를 더한다. 지급 만료 작업이 조용히 멈추는 IR-03도 한 줄로 고친다. 이 문서는 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **등급·차례**: A등급(`Batch-Grade: A`, 돈이 나가는 경로). 계획 → 시험 → 시험 리뷰 → 시험 고정 → 구현 → 게이트 → 구현 리뷰 → 기록(`docs/architecture.md` §8.6, ADR-0372·0381).
- **바탕**: 가지 `fix/payout-cancel-race-2026-12-14`, 기준 `a351254d3`(ir02-impl의 구현 리뷰). ir02-impl 뒤에 합친다.
- **출처**: `docs/review/plans/F-06-3-ir02-impl.md` '구현 리뷰' IR-03·IR-06·IR-07.
- **정본(자리만)**: [ADR-0466](../../adr/0466-record-payout-intent-before-calling-pg.md), `docs/features/settlement.md` §5.2·§5.3 '보내는 중인 정산건'·§11·§12·§13 J-T41 ①·J-T46, `docs/data.md` §5, [RB-19](../../runbooks/RB-19.md), `docs/security/asvs/settlement.md` v5.0.0-2.3.3·2.3.4·16.5.3.
- **말 풀이**: **정산건**은 포트원에 '이 파트너에게 이만큼 지급할 것'이라고 올려 두는 건이다. 돈은 사람이 콘솔에서 일괄 지급할 때 나간다. **지급 건**은 우리 DB의 `payout` 한 행이다. **살아 있는 지급 건**은 `FAILED`·`CANCELED`가 아닌 것이다. **보내는 중**은 `REQUESTED`이고 결제사 지급 ID(`pg_payout_id`)가 빈 지급 건이다. **새 판**은 다시 계산해 새 ID로 만든 정산서다. **다시 하기**는 다시 계산 요청에 남겨 30분마다 이어 하는 목록이다.
- **하지 않을 것**: 마이그레이션, 공개·내부 API 모양, ops·화면 변경(IR-03 한 줄 빼고), 정산건 ID 규칙, 등록이 끝난 포트원 묶음의 반려, IR-01·02·04·05(`docs/lanes/lane5-cleanup.md`에 적음).

## 1. 코드로 다시 확인한 것

아직 재현하지 않았다. 아래는 `a351254d3`를 읽은 것이고, §5의 시험이 처음으로 재현한다.

| 지적 | 확인 |
| --- | --- |
| IR-06 | 맞다. `settlements.ts` `#submitPortonePlatform`은 `createManualTransfer`가 끝난 뒤에야 `insertPayouts`를 쓴다. `event-recalculation.ts` `#hold`의 `UNBATCH_HOLD`는 지급 건만 보고 포트원을 부르지 않는다. 지급 건이 없으니 묶음에서 빼고, 완료 때 `#recalculate`가 새 ID의 새 판을 만든다 |
| IR-06의 `#pullOut` | 맞다. `portone-payouts.ts`의 `CONFIRMED` 갈래도 포트원을 부르지 않고 `HELD`로 둔다. 새 판은 생기지 않지만 정산건이 남아 콘솔에서 지급될 수 있다 |
| IR-06의 이어 쓰기 | 맞다. `createManualTransfer`는 409면 금액과 날짜만 본다. 취소된 정산건도 이어 쓴다 |
| IR-07 넣기 | 맞다. `#submitBatch`는 지문을 확인한 뒤 `store.insertPayouts`를 트랜잭션 조건 없이 부른다. 외래 키는 묶음과 정산서가 **있는지**만 본다 |
| IR-07 빼기 | 맞다. `#livePayouts`를 트랜잭션 밖에서 읽고, `#writeHold`의 조건에 지급 건이 없다 |
| 더 찾은 것 ① | `#transitionIn`의 묶음 빼기는 정산서 → 묶음 차례로 잠근다. 반려·만료(묶음 → 정산서)와 반대라 교착이 날 수 있다(ir02 계획 §2.8이 남긴 고리) |
| 더 찾은 것 ② | `#recalculate`는 새 판을 만들지 못해도(`supersedeStatement`가 거짓) 다시 하기에서 뺀다. 지금은 '다른 완료가 먼저 썼다'만 거짓이라 괜찮지만, 아래 막이를 더하면 조용히 빠지게 되므로 함께 고친다 |
| 더 찾은 것 ③ | 반려로 묶음을 풀 때도 포트원을 보지 않는다. 답을 잃은 정산건이 남은 채 풀린다 |
| 드러나는 조건 | IR-06은 포트원 플랫폼을 켠 조립에서만, IR-07은 토스 지급대행을 켠 조립에서 생긴다. 지금 운영 배포는 없다 |

## 2. 설계

### 2.1 지급 건을 적는 길 하나: `store.startPayouts`

`SettlementStore`에 더하고 두 결제사가 함께 쓴다. 제품 코드는 `insertPayouts`를 더 부르지 않는다(시험 준비용으로 남긴다).

```ts
startPayouts(input: {
  batchId: string;
  expectTotal: number;                 // 실행이 읽은 묶음 합계
  payouts: readonly PayoutRecord[];    // 정산서마다 1부터 센 새 지급 건
  statements: readonly { statementId: string; payoutAmount: number }[]; // 실행이 읽은 값
}): Promise<{ ok: true; payouts: readonly PayoutRecord[] } | { ok: false; reason: 'BATCH' | 'STATEMENT' }>;
```

한 트랜잭션의 차례:

1. 묶음을 `FOR UPDATE`로 잡는다. `APPROVED`가 아니거나 `approval_id`가 비었거나 합계가 `expectTotal`과 다르면 `BATCH`.
2. 그 묶음의 지급 건을 읽는다. 이미 지급 건이 있는 정산서의 새 지급 건은 버린다(다시 실행, 겹친 실행).
3. 남은 정산서를 **ID 차례로** `FOR UPDATE`로 잡는다. 모두 `CONFIRMED`이고, `payout_batch_id`가 이 묶음이고, 지급액이 읽은 값과 같아야 한다. 하나라도 아니면 `STATEMENT`.
4. 넣고, 그 묶음의 지급 건 전부를 돌려준다.

`ok: false`는 409 `settlement-state-conflict`이고 결제사를 부르지 않는다. 이미 지급 건이 있는 정산서는 잠그지 않는다. 포트원 묶음에서 이미 `CONFIRMED`가 아닌 정산서(앞선 실행이 끝냈거나 보류됨)는 지금처럼 부르는 쪽이 새 지급 건을 만들지 않는다. 결과 반영(지급 건 → 정산서 → 묶음)과 고리를 만들지 않기 위해서다.

**부르는 때(2026-12-14 고침, 애매한 점 1)**: 부르는 쪽이 묶음의 지급 건을 먼저 읽고, 지급 건이 한 행도 없는 `CONFIRMED` 정산서가 있을 때만 부른다. 다시 보내기로 생긴 지급 건을 전송 일꾼이 보낼 때는 묶음이 이미 `SUBMITTED`이고 모든 정산서에 지급 건이 있으므로 부르지 않는다. 읽은 뒤 다른 실행이 먼저 넣은 것은 차례 2가 거른다.

### 2.2 살아 있는 지급 건이 있으면 빼지 않는다: `expect.noLivePayout`

`StatementTransition.expect`에 `noLivePayout?: true`를 더한다. 그 정산서에 살아 있는 지급 건이 **어느 묶음에든** 있으면 쓰기 전체를 되돌린다. 같은 쓰기의 `payoutUpdates`가 먼저 닫은 것은 세지 않는다.

- `unbatch`가 있는 전이: 묶음을 `FOR UPDATE`로 잡는다 → 지급 건을 본다 → 정산서를 바꾼다. 잠그는 차례가 묶음 → 정산서가 되어 '더 찾은 것 ①'의 고리도 사라진다.
- 그 밖의 전이: 정산서를 바꾼(잠근) 뒤 지급 건을 본다. 지급 건을 더하는 쓰기(`startPayouts`, 다시 보내기 `retries`)는 모두 정산서를 먼저 잡으므로 놓치지 않는다.
- 거는 곳: `#writeHold`, `#pullOut`의 두 갈래, `supersedeStatement`의 옛 판 전이.
- `#recalculate`는 새 판을 만들지 못하면 정산서를 다시 읽는다. `SUPERSEDED`가 아니면 다시 하기에 남기고 요청을 `DONE`으로 바꾸지 않는다.

### 2.2.1 실패한 지급 건을 다시 보낼 때 정산서를 본다(`retries`, 2026-12-14 고침, 애매한 점 2)

**구멍**: 조각 하나가 실패하고 다른 조각이 예약된 정산서는 `SCHEDULED`로 돌아갈 수 있다. 회차가 취소되면 예약을 취소하고 `HELD`로 둔다. 그 뒤 사람이 실패한 조각을 다시 보내면 `HELD`(또는 `SUPERSEDED`)인 옛 판에 새 지급 건이 생겨 전송 일꾼이 보낸다. 지금 `retries`는 정산서를 잠그기만 하고 상태를 보지 않는다.

**조건**: `retries`는 정산서를 `FOR UPDATE`로 잡은 뒤, 상태가 `SCHEDULED`나 `FAILED`이고 `payout_batch_id`가 옛 지급 건의 묶음과 같을 때만 넣는다. 아니면 쓰기 전체를 되돌린다(지급 건·감사·묶음의 다음 전송 시각 모두 그대로). 두 저장소에 같이 넣는다. 잠금 차례(지급 건 → 정산서 → 묶음)는 그대로다.

| 부르는 곳 | 조건에 걸리면 |
| --- | --- |
| 사람의 `retryPayout` | 409 `payout-not-retryable`(있는 오류). 결제사를 부르지 않는다 |
| 셀러 승인 뒤 `#retryKycFailures` | 그 지급 건만 건너뛰고 나머지를 이어 간다 |
| 결과 반영의 자동 재요청(`#afterPayoutFact`) | 저장소까지 가지 않는다. 잠근 채 읽은 정산서로 같은 조건을 먼저 보고, 맞지 않으면 실패만 적는다. 새 지급 건·다음 전송 시각·CS `PAYOUT_FAILED`는 만들지 않는다(그 판은 다시 보낼 수 없다). 저장소에서 되돌리면 실패 기록까지 사라져 지급 건이 영영 살아 있는 것으로 남기 때문이다 |

`FAILED` 정산서는 다시 계산이 건너뛰므로(`recalculationActionOf`의 `SKIP`) 새 판이 없고, 다시 보내도 된다. 조건은 순수 함수 하나(`payoutRetryable(statement, batchId)`, `domain/payout-failure.ts`)에 두고 세 곳이 함께 쓴다.

### 2.3 포트원 실행의 새 차례(`#submitPortonePlatform`)

1. 빠진 파트너 등록이 있으면 아무것도 쓰기 전에 503.
2. `startPayouts`로 `CONFIRMED` 정산서마다 지급 건 한 행(`{정산서 ID}-1`, `pg_payout_id` 빔)을 적는다.
3. 보내는 중인 지급 건마다:
   - **잡기**: `payoutUpdates`에 `updated_at`만 새 시각으로 쓴다. 조건은 `REQUESTED`·`pg_payout_id` 빔·`updated_at`이 읽은 값(`expect: { unsent: true; updatedAt }`을 더한다). 새 시각은 그 순간의 앱 시계이고 읽은 값보다 늘 크다(같으면 +1ms). 0행이면 409이고 보내지 않는다.
   - **보내기**: 트랜잭션 밖에서 `createManualTransfer`. 거절이면 502, 모름이면 503이고 지급 건은 그대로 둔다(다시 실행하면 같은 ID로 잇는다).
   - **답 쓰기**: 지급 ID·`SCHEDULED`·감사·`PAYOUT_SCHEDULED`를 한 트랜잭션에. 조건은 잡은 `updated_at`.
   - **늦은 답**: 답 쓰기가 졌으면 다시 읽는다. 다른 실행이 같은 지급 ID를 적었으면 성공으로 본다. 지급 건이 닫혔으면 방금 만든 정산건을 취소하고 409다. 취소가 실패하면 CS `PORTONE_LEDGER_MISMATCH`와 SEV2 `settlement_payout_overlap`을 남긴다. 대상은 지급 건 ID, 사건 키는 둘 다 §2.6과 같은 `payout-overlap:{지급 건 ID}`다(2026-12-14 정함, 애매한 점 5). 취소의 성공과 실패는 답을 바꾸지 않는다. 둘 다 409 `settlement-state-conflict`다: 부른 사람이 알아야 할 것은 이 정산서가 이 실행으로 지급되지 않는다는 것이고, 취소하지 못한 건은 CS 건이 맡는다.
4. 모두 끝나면 지금처럼 `#finishSubmit`.

꺼진 조립(콘솔 수기)은 `startPayouts`를 거치는 것만 다르다. `#submitManual`의 정산서 전이에 `expect: { payoutBatchId }`를 더한다(구현 리뷰의 덧붙임).

### 2.4 답을 모르는 정산건 닫기(새 파일 `application/portone-transfer-closing.ts`)

```ts
closePortoneTransfer(d, { statementId, intent?: PayoutRecord }, nowMs): Promise<'GONE' | 'UNKNOWN'>
```

1. `intent`가 있고 `nowMs - intent.updatedAt < 600_000` [가정]이면 `UNKNOWN`. 기준은 실행을 시작한 때가 아니라 DB에 적힌 지급 건의 `updated_at`(마지막으로 보내기를 잡은 시각)이다.
2. 조회: 없음·`CANCELLED`면 `GONE`. 던지면 `UNKNOWN`.
3. 있으면 취소: 성공이면 `GONE`, 던지면 `UNKNOWN`.

`GONE`을 받은 쪽이 지급 건을 `CANCELED`로 닫는 쓰기를 자기 트랜잭션에 넣는다. 조건은 `unsent`와 읽은 `updated_at`이라, 그 사이 다시 보내기가 잡았으면 전체가 진다.

| 부르는 곳 | 언제 | `UNKNOWN`이면 |
| --- | --- | --- |
| 다시 계산 `#hold` | 포트원 플랫폼이 켜졌고 정산서가 `CONFIRMED`(묶였든 아니든). 지급 건이 없어도 조회한다. 옛 서버가 흔적 없이 남긴 정산건을 여기서 잡는다 | 다시 하기. 아무것도 쓰지 않음 |
| `#pullOut`의 `CONFIRMED` | 보내는 중인 지급 건이 있을 때 | 빼지 않음(거짓) |
| 반려 `releasePayoutBatch` | 포트원 묶음에 보내는 중인 지급 건만 있을 때. 지급 ID가 적힌 건이 하나라도 있으면 지금처럼 409 | 409 `payout-batch-not-releasable` |

반려의 저장소 함수는 `releasePayoutBatch(batchId, closed?: { payoutId, updatedAt }[])`로 넓힌다. 묶음을 잡은 뒤 지급 건이 모두 `closed`에 있고 그대로일 때만 묶음과 함께 지운다. 인자가 없으면 지금과 같다.

어댑터(`http-portone-platform-transport.ts`) 둘: `createManualTransfer`는 이미 있는 정산건이 `CANCELLED`면 이어 쓰지 않고 `REJECTED`다. `cancelManualTransfer`는 404면 성공이고, 다른 4xx면 조회해 `CANCELLED`일 때만 성공이다.

### 2.5 잠금 차례

| 쓰기 | 차례 |
| --- | --- |
| 승인·만료·반려(ir02) | 묶음 → 정산서 |
| 지급 건 적기(새) | 묶음 → 지급 건이 없는 정산서(ID 차례) → 지급 건 넣기 |
| 묶음에서 빼기(바꿈) | 묶음 → 지급 건 읽기 → 정산서 → 미수금 |
| 보류·새 판(묶음 안 바꿈) | 정산서 → 지급 건 읽기 → 미수금 |
| 결과 반영·토스 답 쓰기·마감 미루기·다시 보내기(그대로) | 지급 건 → 정산서 → 묶음 |

마지막 줄에서 묶음까지 잡는 것은 지급 건이 이미 있는 정산서뿐이고(다시 보내기는 `CONFIRMED`면 묶음을 잡기 전에 되돌린다), 새 두 줄은 지급 건이 없는 정산서만 잡으므로 서로 기다리는 고리가 없다. 결제사 호출은 어느 줄에서도 트랜잭션 밖이다.

### 2.6 대조와 경보

**겹친 지급 건**(`checkPayoutOverlaps`, 30분 tick, 두 결제사): 정산서가 `HELD`·`SUPERSEDED`·`CARRIED_OVER`인데 살아 있는 지급 건이 있거나, 살아 있는 지급 건의 묶음이 정산서의 묶음과 다른 것을 찾는다(저장소 `listPayoutOverlaps(limit)`).

- `REQUESTED`이고 지급 ID가 있으면 결제사에 취소를 부르고, 되면 지급 건을 `CANCELED`로 닫는다.
- 취소했든 못 했든 지급 건마다 한 번 CS 건과 SEV2 `settlement_payout_overlap`(대상 = 지급 건 ID, 사건 키 `payout-overlap:{지급 건 ID}`)을 남긴다. 건 종류는 토스 `PAYOUT_ERROR`, 포트원 `PORTONE_LEDGER_MISMATCH`다. 본문에 정산서 ID·지급 건 상태·'취소함' 또는 '취소하지 못함'·할 일을 적는다.

**포트원에만 있는 정산건**(`checkPortoneOrphanTransfers(payoutDate)`, 지급일 09:00 실행 건을 만들기 전): 정산 내역은 한 번만 읽어 계좌 대조와 나눠 쓴다(J-T21이 요청 한 번을 단언한다). 그날 정산 내역의 건마다 정산서를 찾아 `SCHEDULED`·`PAID`·`FAILED`가 아니면 지급할 수 없는 건이다. 포트원 조회가 `CANCELLED`면 넘긴다.

- 정산서가 없거나 `CONFIRMED`면 취소하지 않는다. 그 밖(`HELD`·`SUPERSEDED`·`CARRIED_OVER`·`NOTIFIED`·`DISPUTED`)이면 취소한다.
- 위와 같은 종류의 건과 SEV2(대상 = 정산건 ID, 키 `portone-orphan:{정산건 ID}`)를 남기고, 취소하지 못한 것은 그날 실행 건의 '뺀 정산서' 목록에 `NOT_PAYABLE`로 싣는다. 실행 건이 없는 날에도 본다.
- 정산 내역을 읽지 못하면 실행 건에 'commander 확인 필요'를 달고 다음 tick에 다시 한다.

**오래 모르는 정산건**: 보내는 중인 포트원 지급 건이 1시간 [가정] 넘으면 SEV3 `settlement_portone_transfer_unconfirmed`(키 `portone-unconfirmed:{지급 건 ID}`).

### 2.7 IR-03

`services/ops-svc/src/modules/approvals/application/approval-lifecycle.ts`에서 `expireDue`를 감싼 `catch`가 `failed += 1`을 한다. 그러면 `approval-tick-failed` 로그에 남는다. 다른 만료는 지금처럼 이어 간다.

## 3. 어디서 멈춰도

| 번호 | 멈춘 자리 | 남는 것 | 이어지는 일 |
| --- | --- | --- | --- |
| F1 | 지급 건을 적기 전 | 없음 | 다시 실행하거나 뺀다 |
| F2 | 적은 뒤 보내기 전 | 보내는 중 | 10분 뒤 조회하면 없음 → 닫고 뺀다. 다시 실행하면 잇는다 |
| F3 | 보냈는데 답을 잃음, 또는 답을 쓰기 전에 죽음 | 보내는 중, 정산건 있음 | 10분 뒤 조회 → 취소 → 닫고 뺀다. 다시 실행하면 같은 ID로 잇는다 |
| F4 | 조회·취소 뒤 닫는 쓰기 전 | 보내는 중, 정산건 취소됨 | 다음 바퀴가 조회해 취소됨 → 닫는다. 그 사이 다시 실행하면 502로 멈춘다(돈은 나가지 않음) |
| F5 | 닫은 뒤 옛 요청이 늦게 닿음 | 정산서는 빠졌고 정산건 있음 | 보낸 프로세스가 살아 있으면 취소한다. 죽었으면 지급일 09시 대조가 취소하고 알린다 |
| F6 | 토스 지급 건을 적은 뒤 보내기 전 | 보내는 중 | 전송 일꾼이나 다시 실행이 같은 키로 보낸다. 그동안 빼지 않는다 |

F2와 F3의 토스 묶음은 지금처럼 전송 일꾼이 이어 보낸다. `next_submit_at`이 비어 있으면(처음 실행 도중 죽음) 사람이 다시 승인해야 이어지는 것도 지금과 같다.

## 4. 옛 서버와 새 서버가 함께 도는 동안

| 짝 | 결과 |
| --- | --- |
| 옛 서버 실행, 새 서버 다시 계산 | 옛 서버는 잠그지 않고 넣으므로 두 겹침이 아직 열려 있다. 새 판을 만드는 쪽이 새 서버면 §2.2가 마지막에 막는다 |
| 새 서버 실행, 옛 서버 다시 계산 | 포트원은 지급 건이 먼저 있어 옛 코드도 다시 하기로 둔다. 토스의 짧은 틈은 남는다 |
| 새 서버가 남긴 '보내는 중'을 옛 서버가 다시 실행 | **옛 코드는 지급 건이 있는 정산서를 건너뛰고 묶음을 `SUBMITTED`로 끝낸다.** 정산건이 없을 수 있어 그 정산서가 지급되지 않는다(두 번 나가지는 않는다). 1시간 경보가 드러낸다 |

그래서 **배포와 되돌리기 동안에는 지급 묶음을 승인하지 않는다.** 절차는 다음과 같다.

1. 지급 업무 시간(영업일 09~15시)과 전송 마감(22시) 앞뒤를 피한다. 진행 중인 다시 계산 요청(`PENDING`)이 없는 때를 고른다.
2. payment-svc를 올리고 옛 파드가 모두 내려간 것을 본다. ops-svc(IR-03)는 따로 올린다. 차례는 상관없다.
3. 첫 30분 tick 뒤 `settlement_payout_overlap`이 0인지 본다. 승인을 다시 연다.
4. 되돌릴 때는 보내는 중인 포트원 지급 건이 0인지 먼저 본다(RB-19의 조회문). 남아 있으면 새 서버에서 끝내거나 닫은 뒤 되돌린다.

포트원 플랫폼은 이 묶음이 합쳐지기 전에 켜지 않는다.

## 5. 시험

시험 이름은 `FIX-payout-cancel-race J-T46 …`로 시작한다. 같은 일을 하는 것은 메모리 저장소와 실제 저장소에 같은 계약 시험을 돌린다.

### 5.1 차례를 고정하는 법

기다림 시간으로 겹치게 하지 않는다. 멈춤 지점은 셋이다.

- **결제사 멈춤**: 포트원 대역 서버(`test/support/portone-platform-fake.ts`)와 토스 대역에 '요청이 닿기 전'과 '처리한 뒤 답하기 전'에 멈추는 문을 단다. 시험이 문을 연다.
- **DB 멈춤**: 문지기 연결이 정산서나 묶음 한 행을 잡는다. 둘째 쪽이 잠금을 기다리는 것을 `pg_stat_activity`로 확인한 뒤 푼다(`settlement-release-race.int.test.ts`의 `race`·`untilWaiting`을 공용 도우미로 옮겨 쓴다).
- **시각**: 가짜 시계. 10분과 1시간은 1ms 전과 정각을 함께 본다.

모든 겹침 시험의 끝에 **공통 단언** `oneLiveVersion(회차)`을 부른다: 그 회차·파트너·결제사·상점에서 ① 살아 있는 지급 건과 결제사 대역의 살아 있는 건이 **한 정산서 판**에만 있고 ② 그 합이 그 판의 지급액을 넘지 않으며 ③ 어느 쪽도 교착(`40P01`)으로 끝나지 않았다.

### 5.2 통합 `services/payment-svc/test-int/settlement-cancel-race.int.test.ts`(실제 PostgreSQL 18, 저장소 연결 둘)

| 이름 | 고정한 차례 | 단언 | 잡는 틀린 구현 |
| --- | --- | --- | --- |
| P-01 ① 정산건 요청이 나가 있는 동안 회차가 취소돼도 정산서를 빼지 않는다 | A 실행이 '닿기 전'에 멈춤 → B가 보류 열기 → 문을 엶 → A 끝 → 다음 tick → 완료 | 열기 답은 `retrying`에 S1, S1은 `CONFIRMED`·묶음 그대로, 지급 건 한 행(지급 ID 빔). A는 성공하고 `SCHEDULED`. tick 뒤 정산건 `CANCELLED`·S1 `HELD`·지급 건 `CANCELED`. 완료 뒤 새 판 하나 | **지금 코드(빨강이어야 한다: S1이 빠지고 정산건이 남는다)**, 보낸 뒤에 적기 |
| P-02 ② 만들어졌는데 답을 잃은 정산건 | '처리한 뒤'에 연결을 끊음 → 실행 503 → 보류 열기 → +9:59.999 tick → +10:00 tick | 앞 둘은 다시 하기이고 조회·취소 요청 0. 10분 정각에 조회 하나·취소 하나, 그 뒤 `HELD` | 지금 코드, 시각을 안 봄, 조회 없이 뺌 |
| P-03 ② 닿지 않은 정산건, 보내기 전에 죽은 실행 | '닿기 전'에 끊음 / 잡기 뒤 예외를 던짐 | 10분 뒤 조회 404 → 취소 요청 0 → `HELD` | 404를 실패로 봄(영영 못 뺌) |
| P-04 ② 조회나 취소가 실패하면 아무것도 쓰지 않는다 | 조회 5xx·취소 5xx·조회 모양 틀림을 하나씩 | 다시 하기, 정산서·지급 건·묶음·사건 전후가 같음, 다음 tick에 성공 | 모름을 없음으로 읽음 |
| P-05 ③ 닫기와 다시 보내기: 보내기가 먼저 잡음 | B가 조회 404를 받은 뒤 쓰기 전에 멈춤 → A가 다시 실행해 끝냄 → B를 풂 | B는 져서 다시 하기. S1 `SCHEDULED`, 정산건 하나 | `updated_at` 조건 없음 |
| P-06 ③ 닫기가 먼저 | B가 닫고 커밋 → A가 묵은 지급 건으로 잡기 시도 | A는 409, 만들기 요청 0 | 잡기 없이 보냄 |
| P-07 ③ 닫은 뒤 늦게 만들어진 정산건 | A가 '닿기 전'에 멈춤 → 시계 +10분 → B가 닫고 뺌 → 문을 엶 | A는 409이고 정산건 `CANCELLED`. 취소를 실패시키면 CS 건과 SEV2가 하나씩, 되풀이해도 하나 | 늦은 답을 무시함 |
| T-01 ④ 토스: 지급 건 넣기가 먼저 | B 다시 계산이 지급 건 0개를 읽은 뒤 쓰기(`writePayoutChanges`) 바로 앞에서 멈춤(저장소를 감쌈) → A 실행이 끝까지 감 → B를 풂 | B는 다시 하기, A의 토스 요청 하나, S1 `SCHEDULED`. 다음 tick이 예약을 취소하고 `HELD`, 새 판 하나. A를 토스 '닿기 전'에 세운 채 B를 푸는 경우도 본다(S1은 아직 `CONFIRMED`) | **지금 코드(둘째 경우가 빨강이어야 한다: `CONFIRMED`라 빠진다)**, 뺄 때 다시 보지 않음 |
| T-02 ④ 토스: 빼기가 먼저 | 문지기가 S1을 잡음 → B 빼기가 묶음을 잡고 S1을 기다림 → A 실행이 묶음을 기다림 → 풂 | B 성공(`HELD`, 묶음 합계·건수 줄음), A는 409, 토스 요청 0, 지급 건 0 | **지금 코드(빨강이어야 한다: 지급 건이 들어가고 토스로 나간다)**, 넣을 때 결속을 안 봄 |
| T-03 ④ 지문을 확인한 뒤 넣기 전에 취소가 끝남 | 저장소를 감싸 `startPayouts` 바로 앞에서 멈추고 보류 열기를 끝낸 뒤 풂 | 409, 토스 요청 0. 정산서가 둘인 묶음에서 남은 하나도 보내지 않음 | 남은 것만 보내 승인 합계와 달라짐 |
| T-04 ④ 같은 묶음의 실행 둘 | 문지기가 묶음을 잡고 둘을 세움 | 지급 건 한 벌, 둘 다 같은 멱등키. 적어도 하나는 성공하고, 진 쪽은 409 `settlement-state-conflict`만 된다 | 두 벌 넣기, 둘째가 500 |
| T-05 ④ 반려·만료·승인과 빼기의 교착 없음 | 같은 문지기로 세 짝을 양쪽 차례로(여섯) | 둘 다 끝나고 `40P01` 없음 | 정산서부터 잠금 |
| S-01 ⑤ 살아 있는 지급 건이 있으면 새 판을 만들지 않는다 | `HELD` 정산서에 `REQUESTED`·`IN_PROGRESS`·`COMPLETED` 지급 건을 심고 완료를 부름 | 새 판 0, 요청 `PENDING`·다시 하기에 남음. 지급 건을 `CANCELED`·`FAILED`로 바꾸면 새 판 하나 | 막이 없음, 조용히 `DONE` |
| S-02 ⑤ 실패한 조각을 다시 보낸 지급 건과 보류가 겹침 | `retries`가 정산서를 잡고 있을 때 보류 | 하나만 이김 | 정산서를 잡기 전에 지급 건을 읽음 |
| S-03 ⑤ 보류가 먼저 끝난 정산서의 실패한 지급 건은 다시 보내지 않는다 **(더 쓸 시험)** | S-02와 같은 자료(`SCHEDULED`·`FAILED` 지급 건). 문지기가 정산서를 잡음 → B 보류가 기다림 → A `retryPayout`이 기다림 → 풂. 이어 완료를 불러 새 판을 만든 뒤 한 번 더 `retryPayout` | B 성공(`HELD`). A는 두 번 다 409 `payout-not-retryable`. 지급 건은 `FAILED` 한 행, `payout_retry_audit` 0행, 묶음의 `next_submit_at` 그대로, 전송 일꾼을 돌려도 토스 요청 0. `oneLiveVersion` 통과, `40P01` 없음 | **지금 코드(빨강이어야 한다: `HELD` 정산서에 지급 건이 생긴다)**, 정산서를 잠그기 전에 읽은 상태로 판정 |
| S-04 ⑤ 빠진 정산서의 실패 결과가 늦게 와도 자동으로 다시 보내지 않는다 **(더 쓸 시험)** | `HELD`·`SUPERSEDED` 정산서에 지급 ID가 있는 `REQUESTED` 지급 건을 심고, 일시 오류 `FAILED`를 반영 | 반영됨(`applied: true`), 그 지급 건 `FAILED`. 새 지급 건·재요청 감사·CS `PAYOUT_FAILED` 0, `next_submit_at` 그대로. 정산서가 `SCHEDULED`면 지금처럼 새 순번 하나 | 지금 코드(빨강이어야 한다), 저장소에서 되돌려 실패 기록까지 잃음 |
| R-01 ⑥ 반려: 보내는 중인 건 | 10분 전 / 10분 뒤 없음 / 있음 / 조회 실패 / 지급 ID가 적힌 건 섞임 | 409 / 풀림 / 취소 뒤 풀림 / 409 / 409. 풀리면 묶음·지급 건 0, 정산서 `CONFIRMED`·결속 없음 | 조회 없이 풂, 등록된 건까지 지움 |
| R-02 ⑥ 반려가 닫는 사이 다시 실행이 잡음 | 조회 뒤 멈춤 → 실행 → 풂 | 반려 409, 지급 건 남음 | `closed`의 시각을 안 봄 |
| O-01 ⑦ 이미 겹친 지급 건을 찾는다 | `HELD`·`SUPERSEDED`·묶음이 다른 것 × 토스·포트원 × `REQUESTED`(지급 ID 있음)·`IN_PROGRESS`·`COMPLETED` | 취소는 첫 상태만, 건·SEV2 하나씩, 두 번 돌아도 하나. 정상 자료(`SCHEDULED`·`PAID`·일부 실패·다시 보낸 건)는 0건 | 정상 자료를 잡음, 취소하고 알리지 않음 |
| O-02 옛 서버가 섞여 있을 때 | 보류가 끝난 정산서에 옛 넣기 문장(잠금·결속 확인 없는 INSERT)으로 지급 건을 넣고, 새 서버가 완료를 부름 | 새 판이 생기지 않고 O-01이 찾는다 | 막이를 한 겹만 둠 |

### 5.3 단위

| 자리 | 이름 | 단언 |
| --- | --- | --- |
| `test/settlement-portone-transport.test.ts` | A-01 취소된 정산건은 금액·날짜가 같아도 이어 쓰지 않는다 | `REJECTED`. 살아 있으면 지금처럼 `created: false` |
| 같은 파일 | A-02 취소의 되풀이 | 404 성공, 4xx + 조회 `CANCELLED` 성공, 4xx + `SCHEDULED`·5xx는 던짐 |
| `test/settlement-portone-recon.test.ts` | O-03 지급일 09시에 포트원에만 있는 정산건 | 정산서 상태마다(없음·`CONFIRMED`·`HELD`·`SUPERSEDED`·`SCHEDULED`·`PAID`) 취소 여부·건·SEV2·실행 건 목록. 실행 건이 없는 날도. 내역 조회 실패면 'commander 확인 필요' |
| 같은 파일 | O-04 오래 모르는 정산건 | 59분 59.999초 0건, 1시간 정각 SEV3 하나, 되풀이해도 하나 |
| 같은 파일 | O-05 08시 계좌 대조가 보내는 중인 정산서를 조용히 빼지 않는다 | 모르면 빼지 않음, 닫은 뒤 다음 대조가 뺌 |
| `test/settlement-portone-execute.test.ts` | E-01 파트너 등록이 하나라도 없으면 아무것도 적지 않는다 | 503, 지급 건 0, 포트원 요청 0 |
| `services/ops-svc/test/approval-tick.test.ts` | IR-03 지급 만료가 던지면 `failed`가 1이고 다른 만료는 이어진다 | `failed` 1, 같은 바퀴의 다른 승인은 만료됨 |

**더 쓸 시험(2026-12-14 고침)**

| 자리 | 이름 | 단언 |
| --- | --- | --- |
| `test/settlement-payout-intent-contract.ts`(메모리·PostgreSQL) | C-R1 `retries`는 정산서 상태와 묶음이 맞을 때만 넣는다 | `SCHEDULED`·`FAILED` + 같은 묶음이면 새 순번 하나. `CONFIRMED`·`HELD`·`SUPERSEDED`·`CARRIED_OVER`·`PAID`, 같은 상태라도 묶음이 다르거나 비었으면 `ok: false`이고 지급 건·감사·묶음 전후가 같음 |
| `test/settlement-payout-failure.test.ts` | S-05 셀러가 승인돼도 보류된 정산서의 실패 건은 건너뛴다 | 같은 셀러의 `HELD`와 `FAILED` 정산서에 한도/KYC 실패 지급 건이 하나씩. 새 지급 건은 `FAILED` 쪽에만, `HELD` 쪽이 먼저 걸려도 이어 감 |
| P-07(있는 시험에 더함) | 취소 실패의 사건 키 | CS 건과 SEV2의 `event_key`가 모두 `payout-overlap:{지급 건 ID}` |

### 5.4 고칠 기존 시험

- `test-int/settlement-portone.int.test.ts` J-T41 ①(266줄): Outbox 실패 뒤 지급 건이 0행이 아니라 '보내는 중' 한 행이다. 정산서 `CONFIRMED`·사건 0은 그대로. 제목의 '셋 다 없음'도 고친다.
- `test/settlement-portone-execute.test.ts` 132줄: 금액이 다른 정산건의 502 뒤에도 보내는 중인 지급 건 한 행이 남는다.
- 그 밖의 기존 시험은 그대로 초록이어야 한다. 특히 `recalculationActionOf`의 단언, J-T5·J-T38, J-T44 L-01~L-12.

### 5.5 구현 리뷰가 넣을 변형

① 정산건을 만든 뒤 지급 건 적기 ② 빼기에서 `noLivePayout` 빼기 ③ 넣기에서 결속 조건 빼기 ④ 잡기의 `updated_at` 조건 빼기 ⑤ 10분 빼기 ⑥ 조회 실패를 없음으로 읽기 ⑦ 새 판 막이 빼기 ⑧ 늦은 답의 취소 빼기 ⑨ `retries`에서 상태 조건 빼기(S-03·S-05·C-R1) ⑨-1 묶음 조건만 빼기(C-R1) ⑨-2 `retryPayout`이 앞에서 읽은 상태로만 판정(S-03) ⑩ 자동 재요청의 앞선 판정 빼기(S-04) ⑪ 늦은 답의 사건 키를 시각이나 시도마다 다르게(P-07). 하나마다 §5.2의 적어도 한 시험이 빨강이어야 한다.

## 6. 손댈 파일

| 파일(`services/payment-svc/src/modules/settlement/`) | 하는 일 |
| --- | --- |
| `domain/ports.ts` | `startPayouts`·`listPayoutOverlaps`, `expect.noLivePayout`, `payoutUpdates`의 `expect`, `releasePayoutBatch`의 둘째 인자 |
| `adapters/db/drizzle-settlement-store.ts`, `adapters/memory-settlement-store.ts` | 위의 구현. 묶음 빼기의 잠금 차례 |
| `application/settlements.ts` | `#submitBatch`·`#submitPortonePlatform`·`#submitManual`·`releasePayoutBatch` |
| `domain/payout-failure.ts` | `payoutRetryable`(§2.2.1) |
| `application/portone-transfer-closing.ts`(새) | §2.4 |
| `application/payout-overlap-check.ts`(새) | §2.6의 겹친 지급 건 |
| `application/event-recalculation.ts`, `application/portone-payouts.ts` | 보류·새 판·09시 대조·오래 모름 |
| `application/settlement-due-worker.ts` | 30분 tick에 대조 둘 |
| `adapters/http-portone-platform-transport.ts` | §2.4 끝의 둘 |
| `services/ops-svc/src/modules/approvals/application/approval-lifecycle.ts` | IR-03 |

F-06-3-s2b2와 겹치는 파일은 없다. 정비 묶음과 겹치는 마이그레이션도 없다. §2.6의 조회는 지급 건에서 시작해 정산서를 기본 키로 잇는다. `docs/data.md` §5.1에 쿼리 한 줄과 실행 계획을 구현 때 더한다. 완료된 지급 건까지 훑으므로 최근 90일 [가정]로 좁힌다.

## 7. 게이트

```bash
corepack pnpm install --frozen-lockfile
pnpm exec turbo run build --filter=@peaket/payment-svc^... --filter=@peaket/ops-svc^...
pnpm --filter @peaket/payment-svc typecheck && pnpm --filter @peaket/payment-svc test
pnpm --filter @peaket/ops-svc typecheck && pnpm --filter @peaket/ops-svc test
pnpm lint
node --test tools/ci/f0811-runbooks.test.mjs
pnpm --filter @peaket/payment-svc test:integration   # Docker가 있는 자리
pnpm --filter @peaket/ops-svc test:integration       # payment-svc 원본을 실제로 띄우는 시험이 있다
python tools/doc-check/check_all.py && node tools/ci/roles-check.mjs
```

P-01과 T-01의 둘째 경우, T-02는 **구현 전에 실제 PostgreSQL에서 빨강인 것을 보고** '## 실패 확인'에 실패한 단언까지 적는다. 이 셋이 지적의 첫 재현이다. Docker가 없어 못 돌렸으면 '재현하지 못함'으로 적고 시험을 고정하지 않는다.

## 8. 남는 위험

| 위험 | 크기 | 대응 |
| --- | --- | --- |
| 포트원의 조회·취소·ID 재사용 금지, 정산 내역에 취소한 건이 나오는지는 공개 명세를 읽은 [가정]이다 | 중간 | 계약 때 확인한다. 그 전에는 켜지 않는다 |
| 10분을 넘겨 닿는 요청, 조회가 방금 만든 건을 늦게 보여 줌 | 작다 | 늦은 답 취소와 지급일 09시 대조 |
| 콘솔 지급과 취소가 같은 순간에 겹침 | 작다. 이미 나간 돈은 되돌리지 못한다 | 취소 실패는 다시 하기. 출금 대사가 알린다 |
| 토스 답을 쓰기 전에 처음 실행이 죽으면 전송 일꾼이 잡지 않는다(`next_submit_at` 빔) | 중간. 지금도 같다. 두 번 나가지 않고 늦어진다 | 지금처럼 사람이 다시 승인한다 |
| 보류가 최대 30분 더 늦는다 | 작다 | 그동안 새 판을 만들지 않아 안전하다 |
| 일부만 등록된 포트원 묶음의 반려, 취소한 정산건의 정산서를 다시 확정 | 중간. 지금도 막혀 있다. 돈은 나가지 않는다 | `docs/lanes/lane5-cleanup.md` |
| 배포하는 동안의 지급 금지는 사람이 지킨다 | 작다 | §4. 새 서버의 새 판 막이와 대조가 뒤를 받친다 |

## 9. 열린 질문

없다. 10분·30분·1시간·90일은 [가정]이고 운영 값이 생기면 고친다.

## 실패 확인

시험 담당(2026-12-14). 기준 트리는 계획 커밋 `75a3d1f87`이고 제품 코드는 바꾸지 않았다.

**재현됐다**: 실제 PostgreSQL 18에서 P-01, T-01의 둘째 경우, T-02의 겹침을 만들고 환불 완료·새 판 지급까지 보내면, 세 경우 모두 결제사 대역에 1판 9,065,000원과 2판 5,439,000원이 함께 살아 있다. 실패한 단언은 공통 단언 `oneLiveVersion`의 '결제사에 옛 판의 살아 있는 지급이 있다: [{"revision":1,"amount":9065000},{"revision":2,"amount":5439000}]'이다. 교착으로 끝난 쪽이 없는 것을 먼저 보므로, 시험이 만든 다른 오류로 실패한 것이 아니다.

**기준 트리에서 돌린 것**

| 명령(`services/payment-svc`) | 결과 |
| --- | --- |
| `vitest run --config vitest.integration.config.mjs test-int/settlement-cancel-race.int.test.ts` | 96개 가운데 90개 실패, 6개 통과 |
| 같은 설정 `test-int/settlement-portone.int.test.ts` | 11개 가운데 고친 J-T41 ① 하나 실패(지급 건 행이 없음), 10개 통과 |
| 같은 설정 `test-int/settlement-release-race.int.test.ts`(공용 도우미로 옮긴 것만 다름) | 26개 모두 통과 |
| `vitest run test/settlement-payout-intent.test.ts test/settlement-portone-transport.test.ts test/settlement-portone-recon.test.ts test/settlement-portone-execute.test.ts` | 108개 가운데 새 시험 47개와 고친 시험 1개 실패, 60개 통과 |
| `services/ops-svc`에서 `vitest run test/approval-tick.test.ts` | 4개 가운데 IR-03 하나 실패(`failed`가 0) |

| 시험 | 실패 까닭 |
| --- | --- |
| 끝까지 셋, P-01, T-01 둘째 경우, T-02 | 동작: 나가 있는 지급을 두고 정산서를 뺀다 / 빠진 정산서에 지급 건을 넣고 토스로 보낸다 |
| T-04 | 동작: 둘째 실행이 409가 아닌 오류로 끝난다(지급 건의 유일 제약으로 보이나 오류 종류는 찍어 보지 않았다) |
| T-05 반려·만료의 '빼기 먼저' | 동작: `40P01`. 계획 §1 '더 찾은 것 ①'의 고리가 실제로 난다 |
| S-01 셋, S-02, O-02 둘, 지급 건 없는 `CONFIRMED` | 동작: 살아 있는 지급 건이 있어도 새 판을 만들거나 보류하고, 포트원에 묻지 않는다 |
| P-02~P-06, R-01, R-02 | 동작이지만 앞 단계에서 멈춘다: 보낸 흔적(지급 ID가 빈 지급 건)이 남지 않는다. 뒤의 단언은 틀린 구현으로 실패를 봤다 |
| P-07 둘 | 동작: 요청이 나가 있는데 빼 버려 닫은 지급 건이 없다 |
| O-01 스물여섯, O-03 열, O-04 | 동작: 대조가 없다 |
| O-05 | 동작: 답을 모르는 정산건의 정산서를 조용히 뺀다 |
| A-01, A-02 둘, E-01, 고친 시험 둘 | 동작: 취소된 건을 이어 쓴다 / 404와 이미 취소됨을 실패로 본다 / 앞 정산서를 적고 나서 등록을 본다 / 보내는 중인 행이 없다 |
| 저장소 계약 31개(메모리·PostgreSQL)와 T-03 | 바탕 없음: `startPayouts`가 없다는 전용 단언으로 실패한다. 동작 실패로 세지 않는다 |

기준 트리에서 통과하는 새 통합 시험 여섯: T-01 첫 경우(실행이 끝까지 간 뒤에는 지금도 정산서 상태가 막는다), T-05의 나머지 넷(지금도 잠금 차례가 엇갈리지 않는다), O-01의 정상 자료. 모두 되돌림을 막는 시험이다.

**틀린 구현**: 계획대로 만든 임시 구현에서 새 통합 시험 96개, 이미 있는 정산 통합 시험 여덟 파일 116개가 모두 통과했다. 정산 단위 시험 589개도 모두 통과했다(처음에는 이미 있는 J-T15 ② 둘이 실패해 임시 구현을 고쳤다. 아래 애매한 점 1). IR-03은 `catch`에서 `failed`를 하나 올리면 4개 모두 통과한다. 임시 구현 위에 한 번에 하나씩 틀리게 바꿔 돌렸다. 임시 구현은 지웠다(커밋에 없다). '계약'은 저장소 계약 사례다.

| 틀린 구현(통합, 실제 PostgreSQL) | 실패 수 | 잡은 시험 |
| --- | --- | --- |
| ① 정산건을 만든 뒤 지급 건 적기 | 18 | P-01 끝까지(P-01) P-02 P-03 P-04 P-05 P-06 P-07 R-01 R-02 |
| ② 빼기에서 noLivePayout 빼기 | 3 | S-02 T-01 끝까지(T-01) |
| ③ 넣기에서 결속·상태 조건 빼기(묶음 합계도) | 11 | T-02 끝까지(T-02) T-03 계약 |
| ③-1 정산서만 안 봄 | 3 | 계약 |
| ③-2 묶음만 안 봄 | 5 | 계약 |
| ④ updated_at 조건 빼기 | 2 | P-05 계약 |
| ④-1 잡지 않고 보내기 | 4 | P-03 P-05 P-06 R-02 |
| ⑤ 10분 빼기 | 3 | P-02 R-01 |
| ⑤-1 10분 경계를 <=로 | 12 | P-02 P-03 P-04 P-05 P-06 R-01 R-02 |
| ⑥ 조회·취소 실패를 없음으로 | 5 | P-04 R-01 지급 건 없는 `CONFIRMED` |
| ⑥-1 조회 없이 뺌 | 13 | P-02 P-03 P-04 P-05 R-01 R-02 지급 건 없는 `CONFIRMED` |
| ⑥-2 늘 취소부터 부름 | 3 | P-03 R-01 |
| ⑦ 새 판 막이 빼기 | 5 | O-02 S-01 |
| ⑦-1 새 판을 못 만들어도 조용히 DONE | 5 | O-02 S-01 |
| ⑧ 늦은 답의 취소 빼기 | 2 | P-07 |
| ⑧-1 늦은 답의 취소 실패를 알리지 않음 | 1 | P-07 |
| 정산서부터 잠금 | 4 | T-02 끝까지(T-02) T-05 |
| 정산서를 잡기 전에 지급 건을 읽음 | 1 | S-02 |
| 넣기에서 묶음을 잠그지 않음 | 1 | T-04 |
| 지급 건이 있는 정산서를 안 거름 | 6 | P-05 P-06 R-02 T-04 계약 |
| 취소만 남은 것만 보냄(합계 확인 뺌) | 5 | T-03 계약 |
| 반려: 조회 없이 풂 | 4 | R-01 R-02 |
| 반려: 등록된 건이 섞여도 지움 | 1 | R-01 |
| 반려: 닫은 뒤의 시각을 안 봄 | 2 | R-02 계약 |
| 지급 건 없는 CONFIRMED는 조회 안 함 | 1 | 지급 건 없는 `CONFIRMED` |
| 대조: 취소하고 알리지 않음 | 8 | O-01 |
| 대조: 예약이 아닌 것도 취소 시도 | 16 | O-01 |
| 대조: 다른 묶음을 안 봄 | 6 | O-01 |
| 대조: 살아 있는 모든 지급 건을 잡음 | 1 | O-01 |
| 대조를 일꾼에 잇지 않음 | 28 | O-01 O-02 |

| 틀린 구현(단위) | 실패 수 | 잡은 시험 |
| --- | --- | --- |
| 메모리: noLivePayout을 안 봄 | 7 | 계약 |
| 메모리: 같은 쓰기에서 닫은 것을 셈 | 7 | 계약 O-05, 이미 있는 계좌 대조·보류 시험 |
| 메모리: 그 묶음의 지급 건만 봄 | 1 | 계약 |
| 메모리: 정산서마다 따로 적음(전부 아니면 없음이 아님) | 3 | 계약 |
| 취소된 정산건을 이어 씀 | 1 | A-01 |
| 취소의 404를 실패로 | 1 | A-02 |
| 취소의 4xx를 모두 성공으로 | 2 | A-02 |
| 고아 대조 없음 | 10 | O-03 |
| 고아 대조: CONFIRMED도 취소 | 1 | O-03 |
| 고아 대조: 정산서가 없어도 취소 | 1 | O-03 |
| 고아 대조: 취소하고 알리지 않음 | 7 | O-03 |
| 고아 대조: 못 뺀 것을 실행 건에 안 실음 | 3 | O-03 |
| 고아 대조: FAILED도 고아로 | 1 | O-03 |
| 고아 대조: 내역을 못 읽어도 표시 없음 | 1 | O-03 |
| 고아 대조: 못 읽은 날 다시 안 함 | 1 | O-03 |
| 오래 모름: 1시간 경계를 <=로 | 1 | O-04 |
| 오래 모름: 등록된 건도 | 1 | O-04 |
| 계좌 대조: 모르는 정산건도 조용히 뺌 | 1 | O-05 |
| 파트너를 보면서 바로 보냄 | 1 | E-01 |

**애매한 점(구현·리뷰가 볼 것)**

1. 전송 일꾼이 다시 보낼 때는 묶음이 이미 `SUBMITTED`다. 실행마다 `startPayouts`를 부르면 §2.1의 `BATCH`로 막혀 J-T15 ② 자동 재요청 둘이 깨진다. 모든 정산서에 지급 건이 있으면 부르지 않아야 한다. 계획 글에는 없다.
2. S-02의 반대 차례(보류가 먼저 끝난 뒤 `retryPayout`이 지급 건을 넣음)를 막는 조건이 계획에 없다. 새 판 막이(S-01)와 대조(O-01)만 뒤를 받친다. 시험은 계획의 차례만 본다.
3. 09시 대조는 정산 내역을 한 번만 읽어야 한다. 이미 있는 J-T21이 `GET partner-settlements` 한 번을 단언한다. 고아 찾기와 계좌 대조가 같은 목록을 나눠 쓴다.
4. 10분은 지급 건의 `updated_at`부터 센다. 실행 시작 시각과 1ms 다를 수 있어 시험은 DB 값에서 잰다.
5. 늦은 답을 취소하지 못했을 때의 사건 키는 계획에 없어, 대상(지급 건 ID)마다 건과 SEV2가 하나인 것만 단언한다.

**계획의 답(2026-12-14)**: 1 → §2.1 '부르는 때'. 2 → §2.2.1과 S-03~S-05·C-R1(더 쓸 시험). 3 → §2.6, 시험대로. 4 → §2.4의 1, 시험대로. 5 → §2.3의 '늦은 답': 사건 키 `payout-overlap:{지급 건 ID}`, 답은 취소 성공 여부와 상관없이 409. 겹친 실행 둘(T-04)의 진 쪽도 409만 허락한다.

### 더 쓴 시험의 실패 확인(2026-12-14, 계획 커밋 `f2c30d5f3`)

**재현됐다(S-03)**: 실제 PostgreSQL 18에서 보류(B)가 먼저, 사람의 재요청(A)이 다음으로 정산서를 기다리게 하면, 보류가 끝난 `HELD` 정산서에 새 지급 건이 생기고 재요청이 성공으로 답한다. 이어 전송 일꾼을 돌리고 환불 완료·새 판 지급까지 보내면 토스 대역에 1판 9,065,000원과 2판 5,439,000원이 함께 살아 있다(`oneLiveVersion`에서 실패). 그래서 '끝까지' 시험에도 S-03을 더했다.

| 시험 | 구현 전 | 실패한 단언 |
| --- | --- | --- |
| S-03, S-03 끝까지 | 둘 다 실패 | 재요청이 409가 아니라 성공이다 / 결제사에 옛 판의 살아 있는 지급이 있다 |
| S-04 | `HELD`·`SUPERSEDED` 실패, `SCHEDULED` 통과(지금 동작을 지킴) | 지급 건이 `FAILED` 하나가 아니라 `FAILED`·`REQUESTED`다 |
| S-05(보류된 쪽이 첫째·둘째) | 둘 다 실패 | 보류된 정산서에도 새 순번이 생긴다 |
| C-R1 열하나(메모리·PostgreSQL 각각) | 넣지 않아야 하는 아홉 실패, `SCHEDULED`·`FAILED` + 같은 묶음 둘 통과 | `ok`가 `false`가 아니라 `true`다 |
| P-07 사건 키 | 실패하지만 앞 단언에서 멈춘다 | 키 단언은 아래 ⑪로 실패를 봤다 |

임시 구현에 §2.2.1을 더하면 통합 파일 112개가 모두 통과한다(그 뒤 S-04의 자료를 고쳐 S-01~S-04와 P-07 11개를 다시 봤고 모두 통과). 이미 있는 시험도 통과한다: 정산 단위 시험 602개 전체, `settlement-toss-payout` 10개와 `settlement-recalculation` 11개. 임시 구현은 지웠다(커밋에 없다).

| 틀린 구현 | 실패 수(통합 / 단위) | 잡은 시험 |
| --- | --- | --- |
| ⑨ `retries`에서 상태 조건만 빼기 | 9 / 7 | S-03 끝까지(S-03) S-04 C-R1 S-05 |
| ⑨-0 상태·묶음 조건을 모두 빼기(지금 코드) | 11 / 11 | S-03 끝까지(S-03) C-R1 S-05 |
| ⑨-1 묶음 조건만 빼기 | 4 / 4 | C-R1 |
| ⑨-2 `retryPayout`이 앞에서 읽은 상태로만 판정 | 11 / 해당 없음(PostgreSQL 저장소만 바꿈) | S-03 끝까지(S-03) C-R1 |
| ⑩ 자동 재요청의 앞선 판정 빼기 | 2 / 안 돌림 | S-04 |
| ⑪ 늦은 답의 사건 키를 시각마다 다르게 | 1 / 안 돌림 | P-07 |

실행한 뒤의 보류와 새 판은 묶음을 떼지 않으므로 S-04와 S-05의 자료도 묶음을 남겨 둔다. 묶음을 비우면 묶음 조건이 먼저 막아 ⑨를 놓친다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-payout-cancel-race-plan | claude-opus-5-5 | 2026-12-14T19:41+09:00 | 2026-12-14T19:54+09:00 |
| plan | claude-payout-cancel-race-plan | claude-opus-5-5 | 2026-12-14T19:58+09:00 | 2026-12-14T19:58+09:00 |
| test | claude-payout-cancel-race-test | claude-opus-5-5 | 2026-12-14T20:02+09:00 | 2026-12-14T23:19+09:00 |
| plan | claude-payout-cancel-race-plan | claude-opus-5-5 | 2026-12-14T23:20+09:00 | 2026-12-14T23:22+09:00 |
| test | claude-payout-cancel-race-test | claude-opus-5-5 | 2026-12-14T23:23+09:00 | 2026-12-14T23:58+09:00 |

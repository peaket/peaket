# ADR-0452: 만료 응답을 잃어도 지급 묶음의 알림·경보를 한 번은 내도록 만든다

- **상태**: 채택(2026-12-12, F-06-3-ir02, GAT-290). 설계 결정이며 구현은 후속 묶음이다. ADR-0381 결정 6(시험 먼저·리뷰 고정)을 따른다. **2026-12-14 고침(F-06-3-ir02-impl 계획)**: 결정 2·3·4·5·6의 일부를 아래 '고침'이 바꾼다. 다르면 '고침'이 이긴다.
- **관련**: [docs/features/settlement.md](../features/settlement.md) §5.1 '15시 만료의 구현', [docs/review/plans/F-06-3-s1c.md](../review/plans/F-06-3-s1c.md) IR-02·다시 보기, [docs/review/plans/F-06-3-ir02.md](../review/plans/F-06-3-ir02.md), [ADR-0381](0381-agrade-post-impl-review.md).
- **관련 ID**: F-06-3, GAT-290, IR-02.

## 맥락

- 15시 만료는 ops-svc가 payment-svc 내부 `POST /internal/v1/settlements/payout-batches/{batchId}/expiry`를 불러 묶음을 `EXPIRED`로 바꾸고, 성공 응답을 받은 ops가 판매자 알림 `PAYOUT_POSTPONED`와 운영 경보 `settlement_batch_unapproved`를 낸다.
- `payout_approval` 행이 없는 09시 `PREPARED` 묶음은 ops 쪽에 "이미 알림을 보냈다"는 표시가 없다. 지금은 payment 응답의 `firstExpiry`가 유일한 "처음" 표시다.
- payment가 전이를 **커밋한 뒤** 응답을 잃으면(10초 시간 한도·연결 끊김) ops는 `failed`로만 세고, 다음 tick의 `listBatches({status:['PREPARED']})`에 그 묶음이 없어 다시 부르지 않는다. 판매자 알림과 운영 경보가 영영 나가지 않는다(IR-02).
- `payout_approval` 행이 있는 PENDING 갈래는 ops 행이 남아 다시 부르므로 이 문제가 없다. PREPARED 갈래만의 빈 곳이다.

## 결정

1. **payment를 만료의 정본으로 유지한다.** ops는 payment가 `EXPIRED`를 확인해 준 응답 없이는 만료로 세지 않는다(ASVS 16.5.3 거짓 성공 금지). 응답을 잃은 것을 성공으로 읽지도, 실패로 버리지도 않는다.
2. **ops에 만료 시도 원장을 둔다.** 새 표 `payout_expiry_attempt`는 `batch_id` 기본 키, `attempt_id` UUIDv7, `approval_ref`, `status`(`REQUESTED`·`CONFIRMED`·`FAILED`), `postponed_payout_date`, `promoter_ids` jsonb, `first_expiry` boolean, `notified_at`, `attempted_at`, `last_error`를 갖는다. payment 호출 **전에** `REQUESTED`를 upsert하고, 같은 묶음은 같은 `attempt_id`를 쓴다.
3. **`expireBatch`에 결정적 멱등 키를 더한다.** 내부 요청에 `attemptId`를 싣고, payment는 `payout_expiry_result(batch_id, attempt_id, first_expiry, postponed_payout_date, promoter_ids, created_at)`에 첫 결과를 저장한다. 같은 `(batch_id, attempt_id)` 재시도에는 저장한 첫 응답을 그대로 돌려준다. `firstExpiry`는 첫 호출에서만 참이다.
4. **다음 tick이 같은 키로 재시도한다.** `expireDue`는 PREPARED 목록보다 먼저 오래된 `REQUESTED`를 같은 `attempt_id`로 다시 부른다. `CONFIRMED`가 되면 `notified_at` 조건부 갱신(CAS)으로 판매자 알림·운영 경보를 정확히 한 번 낸다. 두 파드가 동시에 재시도해도 한 번이다.
5. **상태 조회 경로를 둔다.** payment `GET /internal/v1/settlements/payout-batches/{batchId}/expiry`가 `status`·`postponedPayoutDate`·`promoterIds`·`firstExpiry`·`attemptId`를 준다. 재시도가 계속 실패해도 만료 여부를 대조하는 길이다.
6. **옛 payment와 멈춘 시도는 경보로 드러낸다.** 롤링 배포 중 옛 payment가 `attemptId`를 모르면 지금 `firstExpiry` 규칙으로 동작하고 응답 유실 빈 곳은 남는다. ops는 `REQUESTED`가 15분 [가정] 넘게 남으면 SEV3 `payout_expiry_attempt_stuck`(후속 경보)으로 알린다. payment가 `EXPIRED`가 아니라고 확인하면 `FAILED`로 적고 다음 tick에 다시 본다.

## 결과

- 좋은 점: 응답 유실 뒤에도 알림·경보가 한 번 나가고, 같은 만료를 두 번 알리지 않는다. 만료 여부를 ops가 payment 응답 하나에만 의존하지 않고 조회로 대조한다. PREPARED 갈래와 PENDING 갈래의 "처음" 판정이 같은 원장 규칙으로 모인다.
- 나쁜 점: ops 표 하나와 payment 표 하나, 내부 요청·응답 칸이 늘어난다. 마이그레이션과 N-1 호환 기간이 필요하다. `REQUESTED`가 남은 묶음은 다음 tick마다 payment를 다시 부르므로 장애 동안 호출량이 는다(5분 주기·묶음 상한 10,000).
- 남는 한계: 옛 payment가 `attemptId`를 모르는 동안은 지금과 같은 빈 곳이 남는다. 실제 PostgreSQL·SES·Solapi·VAPID와 T4 배포는 후속이다.

## 다른 선택지

| 대안 | 고르지 않은 까닭 |
| --- | --- |
| 상태 조회만 두고 재시도는 하지 않는다 | 응답을 잃은 뒤 조회로 `EXPIRED`를 알 수는 있지만 `firstExpiry`·`promoterIds`가 없어 알림 대상과 "처음"을 가릴 수 없다 |
| 멱등 키 없이 `firstExpiry`만 다시 읽는다 | 재시도 응답이 `firstExpiry:false`라 ops가 "다른 파드가 먼저 만료했다"고 오해해 알림·경보를 건너뛴다(IR-02가 넓어진 자리) |
| ops가 payment 호출 전에 `EXPIRED`로 먼저 적는다 | payment가 거절(409)하면 거짓 만료가 남는다. ASVS 16.5.3과 정본 §5.1에 어긋난다 |
| 만료를 Kafka 사건으로 바꾼다 | 15시 만료는 운영 명령 경로의 동기 승인 흐름이고, 사건으로 바꾸면 순서·중복·지연 보장을 새로 설계해야 한다. 이 빈 곳 하나에 비해 크다 |

## 되돌릴 조건

- `payout_expiry_attempt`·`payout_expiry_result`의 행이 묶음 수만큼 늘어 보존·정리 비용이 감당하기 어려워지면, 30일 [가정] 지난 `CONFIRMED` 행을 지우는 정비 작업을 먼저 더한다.
- 멱등 키가 다른 만료 시도와 섞여 같은 묶음에 알림이 두 번 나가면, 키를 `(batch_id, attempt_id)`에서 `(batch_id, payout_date, postponed_payout_date)`로 좁히거나 원장의 `notified_at` CAS를 다시 본다.
- 옛 payment 호환이 끝난 뒤에도 `REQUESTED`가 15분 넘게 쌓이면, 재시도 주기·상한·경보 임계값을 다시 정한다.

## 고침(2026-12-14, F-06-3-ir02-impl 계획)

구현 전에 설계를 실제 코드와 맞춰 보고 고쳤다. 목표(응답을 잃어도 알림·경보가 빠지지 않는다)와 결정 1(payment가 만료의 정본이다)은 그대로다.

### 실제 코드에서 확인한 것

- payment는 이미 첫 답을 묶음 행에 남긴다(`payout_batch.postponed_payout_date`·`postponed_promoter_ids`). 이미 `EXPIRED`인 묶음을 다시 부르면 읽기만 하고 같은 날짜·목록을 주며, 달라지는 것은 `firstExpiry`가 거짓이 되는 것뿐이다. '다른 선택지' 표 첫 줄의 "`promoterIds`가 없다"는 맞지 않았다.
- 빠져 있던 것은 '답을 모르는 시도가 앞에 있었다'는 ops 쪽 기억뿐이다. 이 기억이 있으면 재시도 응답이 `firstExpiry: false`여도 ops가 알림을 맡아야 한다는 것을 안다.
- 목록에서 사라진 묶음을 다시 부르고 경보를 내려면 결제사와 지급일이 필요한데, 결정 2의 칸 목록에 없었다.
- 승인 행이 있는 갈래도 승인을 저장한 뒤 알림을 보내기 전에 프로세스가 죽거나 발송이 실패하면 알림이 사라진다. 지금 코드는 발송 실패를 삼키고 다시 보내지 않는다. 맥락의 "PENDING 갈래는 이 문제가 없다"는 응답 유실에만 맞다.
- ops의 알림·경보 포트는 로그만 남기는 대역이다.
- ops의 지급 묶음 목록 요청은 상태 필터를 실어 보내지 않았다(`payment-http.ts` `listBatches`가 필터를 `query`가 아니라 `params`로 넘김, 정산서 목록 `listStatements`도 같음). payment는 모든 상태의 최근 묶음을 주므로, 맥락의 "다음 tick의 목록에 그 묶음이 없다"는 설계가 그린 모습이고 실제로는 지난 묶음이 바퀴마다 다시 만료 요청을 받았다. 그때의 답은 `firstExpiry: false`라 알림이 빠지는 결과는 같았다.
- payment의 묶음 풀기(`releasePayoutBatch`, 반려가 부름)는 상태를 잠그지 않고 읽은 뒤 ID만으로 지웠다. 만료와 겹치면 `EXPIRED`가 된 묶음과 감사가 지워지고, 지급 건을 넣는 중이면 그 지급 건까지 지워진다.

### 바꾼 결정

1. **payment-svc의 계약·표와 만료 코드는 바꾸지 않는다(결정 3·5 취소).** 바꾸는 것은 묶음 풀기의 잠금 하나다(아래 7). 멱등 키 `attemptId`, 새 표 `payout_expiry_result`, 조회 경로 `GET …/expiry`를 두지 않는다. 첫 답을 두 곳에 두면 어긋날 수 있고, 조회 경로는 같은 서비스·같은 DB를 읽어 다시 부르기가 실패할 때 함께 실패한다. 사람은 이미 있는 묶음 상세로 상태를 본다. 첫 답은 묶음 행과 수명이 같아 따로 지우는 일이 없다.
2. **원장의 칸과 상태를 고친다(결정 2).** 칸의 정본은 docs/data.md `payout_expiry_attempt`다. 다시 부르기와 경보에 쓰는 결제사·지급일, 판매자별 보냄 기록, 경보 시각, 보내기를 잡은 시간을 더한다. `attempt_id`·`first_expiry`는 두지 않고 `notify_required`(이 ops가 알림을 맡는가)를 둔다. `FAILED`는 '응답을 모름'으로 읽히기 쉬워 `REFUSED`(payment가 만료하지 않았다고 확인)로 부른다.
3. **두 갈래가 같은 원장을 쓴다(맥락·결정 4).** 승인 행이 있는 묶음도 호출 전에 시도를 적는다. 승인을 `EXPIRED`로 저장하는 트랜잭션과 원장 쓰기는 묶지 않는다. 어느 사이에서 죽어도 남은 행이 다음 바퀴에 이어 간다.
4. **정확히 한 번이 아니라 적어도 한 번이다(결정 4).** '보냄'을 먼저 적으면 발송 직전에 죽을 때 알림이 영영 사라지고, 나중에 적으면 한 번 더 갈 수 있다. 돈이 늦는다는 알림은 빠지는 쪽이 더 나쁘므로 보낸 뒤 적는다. 겹쳐 보내기는 잡은 시간과 판매자별 기록으로 줄이고, 나머지는 받는 쪽이 중복 열쇠로 거른다.
5. **답의 판정을 좁힌다(결정 6).** 409 `payout-batch-not-expellable`은 거절로 본다. 404는 그 묶음의 승인이 ops에 `REJECTED`로 있을 때만 거절이다. 반려는 payment가 묶음을 지운 뒤에만 저장되고, payment가 만료된 묶음을 지우지 않으므로(아래 7) 만료된 적이 없다는 증거가 된다. 이 규칙이 없으면 답을 모르는 동안 반려한 묶음의 경보가 닫히지 않는다. 그 밖의 404와 다른 4xx는 주소·토큰·배포 문제일 수 있어 모름으로 두고 경보가 드러내게 한다.
6. **옛 payment의 빈 곳이 없어진다(결정 6).** 응답 유실은 payment 계약이 그대로라 지금 배포된 payment와 새 ops만으로 닫힌다. 만료와 반려가 겹친 묶음만 새 payment가 있어야 닫힌다. 경보 `payout_expiry_attempt_stuck`은 두되 답을 모르는 것과 다 보내지 못한 것을 나눠 본다.
7. **묶음 풀기는 묶음 행을 먼저 잠그고 상태를 다시 본다.** 같은 트랜잭션에서 `payout_batch` 행을 `FOR UPDATE`로 잡고, 승인 대기·승인 상태이며 지급 건이 없을 때만 정산서를 풀고 지운다. 만료·승인과 같은 차례(묶음 → 정산서)라 서로 기다리는 고리가 없고, 지급 건을 넣을 때의 외래 키 잠금과도 줄을 선다. 진 쪽은 지금 있는 409로 답하므로 계약은 그대로다.
8. **원장의 열린 행을 읽지 못한 바퀴도 새로 만료할 묶음은 처리한다.** 앞선 시도가 있었는지는 목록이 아니라 호출 전에 묶음마다 쓰는 원장 행이 알려 준다. 그래서 알림을 잃거나 겹치지 않는다. 원장에 쓰지도 못하면 payment를 부르지 않는다. 읽기 실패는 실패로 센다.
9. **목록 필터를 실제로 싣는다.** 필터가 빠진 채면 이미 알린 옛 묶음이 응답을 한 번만 잃어도 다시 알림 대상이 된다.
10. **승인 대기 묶음은 ops 승인 상태로 가른다.** 목록은 `PREPARED`와 `PENDING_APPROVAL`을 함께 묻는다. 승인 행이 없거나, 승인이 `FAILED`이거나, `EXECUTING`으로 15분 [가정] 넘게 멈춘 묶음은 승인 행이 없는 묶음처럼 만료하고 그 승인 행은 바꾸지 않는다. 살아 있는 대기 승인은 승인 갈래만 처리한다. 막 시작한 실행과 있을 수 없는 짝(`APPROVED`·`DONE`·`REJECTED`·`EXPIRED`)은 만료하지 않는다. 필터가 빠져 우연히 풀리던 묶음이 묶인 채 남는 것을 막으려는 규칙이다. 실행과 겹치면 payment의 조건부 갱신이 하나만 이기게 한다. 상태마다의 표는 구현 계획 §2.9에 있다.

### 남는 한계

- **배포가 섞인 동안**: 옛 ops 파드는 시도를 적지 않으므로, 옛 ops가 응답을 잃으면 지금처럼 빠진다. 또 새 ops의 요청이 payment에 닿지 못한 뒤 옛 ops가 만료하고 알렸다면, 새 ops가 다시 부를 때 한 번 더 알린다(같은 중복 열쇠). 영업일 15시 앞뒤에는 ops를 배포하지 않는 것으로 줄인다.
- **배포 전에 이미 빠진 알림**은 원장에 행이 없어 되살리지 못한다. 배포 때 사람이 한 번 대조한다(구현 계획 '배포 차례').
- **payment보다 ops를 먼저 올리면** 그 사이에 만료와 반려가 겹친 묶음은 거절로 잘못 닫힐 수 있다. payment를 먼저 올린다.
- **회차 취소가 묶음에서 정산서를 빼는 길**은 정산서 → 묶음 차례라 반려·만료와 교착할 수 있다. PostgreSQL이 한쪽을 통째로 되돌리고 다시 시도하므로 기록이 반만 남지는 않는다.
- **멈춘 `EXECUTING` 승인**은 묶음을 만료한 뒤에도 그 상태로 남는다. 지급은 다음 묶음으로 간다. 승인을 닫는 길은 후속이다.
- **발송기가 로그 대역인 동안**에는 '보냄'이 판매자가 받았다는 뜻이 아니다.
- **행을 지우지 않는다.** 만료된 묶음만 한 행이고 하루에 결제사·상점 수만큼이 상한이라 적다. '되돌릴 조건' 첫 줄의 정비 작업은 만들지 않으며, 만들게 되면 끝난 행만 지운다.

### 다시 본 선택지

| 대안 | 고르지 않은 까닭 |
| --- | --- |
| 처음 설계대로 `attemptId`를 payment에 저장한다 | 배포가 섞인 짧은 동안의 겹친 알림 하나만 더 막는다. 그 대신 돈이 나가는 서비스의 표·계약·배포 차례가 늘어난다. 겹친 알림은 중복 열쇠가 이미 거른다 |
| 원장 없이 payment의 최근 `EXPIRED` 묶음을 날마다 다시 훑어 알린다 | ops에 무엇을 알렸는지 기록이 없어 매번 다시 알리거나 빠뜨린다 |
| 반려한 묶음을 지우지 않고 `RELEASED` 같은 상태로 남긴다 | 상태 제약·유일 인덱스·계약이 바뀌는 마이그레이션이 필요하다. 행 잠금 하나로 같은 증거를 얻는다 |
| 묶음 풀기의 잠금 없이 ops가 404를 늘 모름으로 둔다 | 답을 모르는 동안 반려한 묶음의 경보가 영영 닫히지 않고, 지급 건이 함께 지워지는 겹침은 그대로 남는다 |
| 원장을 읽지 못하면 그 바퀴를 멈춘다 | 겹침이나 빠짐을 더 막아 주지 않으면서 처음 만료할 묶음의 만료와 알림까지 늦춘다 |
| 목록에 `PREPARED`만 싣는다 | 승인 행을 쓰지 못한 묶음과 실행이 실패한 묶음의 정산서가 묶인 채 남는다 |
| 승인 대기 묶음을 승인 상태와 상관없이 만료한다 | 살아 있는 대기 승인을 한 바퀴에 두 번 처리하고, 막 승인한 지급을 하루 미룰 수 있다 |
| ops의 Outbox 사건으로 알림을 보낸다 | 발송기와 받는 쪽이 아직 없다. 발송기를 이을 때 같은 포트 뒤에서 정한다 |

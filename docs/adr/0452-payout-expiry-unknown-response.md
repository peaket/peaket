# ADR-0452: 만료 응답을 잃어도 지급 묶음의 알림·경보를 한 번은 내도록 만든다

- **상태**: 채택(2026-12-12, F-06-3-ir02, GAT-290). 설계 결정이며 구현은 후속 묶음이다. ADR-0381 결정 6(시험 먼저·리뷰 고정)을 따른다.
- **관련**: [docs/features/settlement.md](../features/settlement.md) §5.1 '15시 만료의 구현', [docs/review/plans/F-06-3-s1c.md](../review/plans/F-06-3-s1c.md) IR-02·다시 보기, [docs/review/plans/F-06-3-ir02.md](../review/plans/F-06-3-ir02.md), [ADR-0381](0381-role-separated-delivery-and-a-grade-review.md).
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

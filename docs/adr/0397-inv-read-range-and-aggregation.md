# ADR-0397: 조사 저장소 읽기 — 판 범위·`inv_link` 관측 시각·회차별 적재 진행·취소 중복 제거

- **상태**: 채택(추천 적용 2026-12-03). 결정 3의 진행 계산(토픽마다 `max(ingested_at)`)은 [ADR-0464](0464-inv-ingest-progress-keeps-latest-row.md)가 바꿨다. 회차 행을 두는 것은 그대로다.
- **맥락**: F-04-10·F-04-11 동결 로컬 트랙의 독립 리뷰(2026-12-02)가 남긴 네 가지를 닫는다.
  1. `inv_link`의 정렬 키 `(event_id, kind, value, account_id, pid, journey_id)`가 `ReplacingMergeTree(ingest_rank)`라 같은 키의 행이 가장 이른 적재 행 하나만 남는다. 그래서 늦게 적재된 더 이른 사건이 `first_seen_at`을 당기지 못하고, 더 늦은 사건이 `last_seen_at`을 늘리지 못한다. R3 기기 속도·입장 링크 신호가 이 값을 쓴다(F-04-10 계획 §14.4 3).
  2. `loadClusterInput`이 회차의 `FINAL` 행 전체를 읽어 `snapshotVersion`을 이름표로만 썼다. 판 1을 고정한 뒤 늦은 행이 들어오면 같은 판으로 다시 계산한 결과가 달라진다(F-04-11 계획 §15.4 1).
  3. `ingestProgressAt`이 `max(ingested_at)` 하나를 회차·토픽 구분 없이 읽어, 다른 회차가 앞서 있으면 이 회차의 고정이 일찍 결정될 수 있다(F-04-11 계획 §15.4 2). 정본은 "그 회차의 토픽들을 모두 읽었을 때" 고정한다(`docs/features/forensic-replay.md` §6.7.2).
  4. `OrderEvent.REFUNDED`와 `TicketEvent.REFUNDED`·`VOIDED`가 모두 `step=CANCEL`이 되어 `purchasesOfSteps`가 같은 취소를 두 번 뺄 수 있다(F-04-11 계획 §15.4 4). 같은 입장 링크의 기기를 여정 전체 집합으로 세어, 한 여정에서 기기를 바꾼 것도 '다시 쓴 입장 링크'로 보는 오탐이 있었다(§15.4 5).
- **결정**:
  1. **`inv_link` 표 DDL은 바꾸지 않는다.** 후보 계산 읽기는 키마다 `min(first_seen_at)`·`max(last_seen_at)`을 모으고, 판의 소유는 `HAVING max(ingested_at) > range_from`으로 가른다(그 판에 늦게 적재된 더 이른 사건이 있는 키도 다음 판에 든다). 판마다 "그 판까지 적재된 관측"만 모으므로 판 1은 늦은 행에 흔들리지 않고, 다음 판은 더 이른 사건까지 반영한다. `FINAL`은 쓰지 않는다(키로 접으면 관측이 사라진다). 처음·마지막 시각은 키로 들어온 모든 사건의 사건 시각(`ts`)이다.
  2. **표 해시는 정본 §6.7.2대로 `FINAL`을 유지한다.** 해시 대상은 저장된 표의 행이고, 같은 키의 행은 적재 시각이 가장 이른 행 하나라는 `docs/data.md` 규칙을 따른다. 그래서 해시의 `first_seen_at`은 읽기 집계와 다를 수 있다. 이 차이는 의도한 것이며, 후보 규칙의 입력(관측 창)과 해시(저장 행 지문)는 서로 다른 목적이다. DDL을 바꾸지 않고 둘을 모두 만족하는 최소안이다.
  3. **`inv.inv_ingest_progress`에 `event_id`를 더하고 정렬 키를 `(topic, partition, event_id)`로 바꾼다.** 이 표는 정본에 모양이 없는 계획 발명 표다(F-04-10 계획 §1.2 1). 적재 묶음은 `(topic, partition)` 전체를 가리키는 `event_id` 빈 행 하나와, 묶음에 든 회차마다 행 하나를 쓴다. `ingestProgressAt(eventId)`는 그 회차 행이 있는 토픽의 `max(ingested_at)` 가운데 **최솟값**을 돌려준다. 정본의 "토픽들을 모두 읽었을 때"를 그대로 옮긴 것이다. 그 회차 사건이 없는 토픽은 세지 않는다(0으로 두면 영원히 고정하지 못한다). 다른 회차의 적재는 세지 않는다.
  4. **취소는 주문 단위로 한 번만 뺀다.** `purchasesOfSteps`는 (계정, 주문)마다 `max(주문 사건이 가리킨 좌석 수, 전체 환불이면 그 주문의 판매 좌석 수, 티켓 사건의 서로 다른 티켓 수)`를 뺀다. 완료된 결과(`REFUNDED`·`PARTIALLY_REFUNDED`·`VOIDED`)만 세고 `CANCEL_REQUESTED`는 세지 않는다. 좌석 목록이 없으면 티켓 ID, 없으면 원천 사건 키, 그것도 없으면 부분 환불은 사건 시각으로 한 번만 센다.
  5. **다시 쓴 입장 링크는 ADMIT별로 고른 기기로 센다.** 같은 `queue_entry_id`의 ADMIT마다 그 여정에서 ADMIT 시각 전에 마지막으로 본 기기(없으면 가장 이른 기기)를 고르고, 고른 기기가 둘 이상일 때만 다시 쓴 것으로 본다. 한 여정에서 기기를 바꾼 것(ADMIT 하나, 기기 둘)은 신호가 아니다. 기기 속도(R3)는 `first_seen_at`과 `last_seen_at`을 모두 '그 기기를 본 시각'으로 쓴다.
  6. **`inv-ingest` 지표**: `inv_event_date_missing_total`을 실제로 세고(계획의 SEV3 후보 원천), `BatchRefResolver`의 실패 기억(`#retryAt`)도 주기적으로 지워 메모리가 계정 수만큼 무한히 늘지 않게 한다.
- **관련**: [docs/data.md](../data.md) `inv_link`·`inv_ingest_progress`, [docs/features/forensic-replay.md](../features/forensic-replay.md) §6.7.2·§6.7.3, [docs/streaming.md](../streaming.md) §6.4, [docs/review/plans/F-04-10.md](../review/plans/F-04-10.md) §14.4·§15, [docs/review/plans/F-04-11.md](../review/plans/F-04-11.md) §15.4·§16, [services/inv-forensics/src/clickhouse.ts](../../services/inv-forensics/src/clickhouse.ts), [services/inv-forensics/src/cluster.ts](../../services/inv-forensics/src/cluster.ts), [services/inv-ingest/src/sink.ts](../../services/inv-ingest/src/sink.ts), [data/clickhouse/inv/0001_inv_tables.sql](../../data/clickhouse/inv/0001_inv_tables.sql).
- **결과**:
  - `FX-T11 ⑭`(늦은 행이 `first_seen_at`을 당김)와 `FX-T11 ⑮`(판 범위 경계)를 실제 ClickHouse 24.12에서 확인했다. `FX-T11 ⑯`은 기존 `inv_ingest_progress`에 `0003`의 `ADD COLUMN + MODIFY ORDER BY` 한 ALTER를 적용해 옛 행은 빈 `event_id`, 새 행은 회차 ID로 읽히는 것을 확인했다. `FX-T11 ⑫`(취소 중복 제거)·`FX-T11 ⑬`(기기 관측 창)·`FX-T11 ⑤`(ADMIT별 기기)와 `FX-T14 ⑩`(회차·토픽 진행)은 단위 시험과 가짜 리더 시험으로 닫았다.
  - `inv_step`·`inv_request` 읽기는 정본의 `FINAL`과 판 범위를 그대로 쓴다. `loadClusterInput`은 F-04-12의 `FraudSnapshotRecord`(`frozenAtMs`·`rangeFromMs`)와 같은 경계를 받는다(`snapshotRangeOf`).
- **이유와 다른 안**:
  - (가) `inv_link` DDL을 집계 칸(`AggregatingMergeTree`·물질화 뷰)으로 바꾸는 안: 표 엔진·정렬 키가 `docs/data.md` 정본과 달라지고 동결 로컬에서 마이그레이션이 필요해 택하지 않았다. 읽기 집계는 질의 비용이 늘지만 회차 파티션 안의 연결 행 규모(정본 그래프 점 2,000·선 10,000 상한)에서 감당할 수 있다.
  - (나) `inv-ingest`가 기존 행을 읽어 `first_seen_at`을 합쳐 쓰는 안: 파드 사이 상태 공유·경합이 필요하고 `ReplacingMergeTree`의 '가장 이른 적재 행' 규칙과 충돌해 택하지 않았다.
  - (다) 적재 진행을 `inv` 표의 `max(ingested_at)`로 계산하는 안: 사건이 없는 토픽·스킵된 묶음을 셀 수 없어 택하지 않았다.
- **되돌릴 조건**: `inv_link` 읽기 집계가 정본의 1천만 행 규모에서 10분 해시·후보 상한을 넘으면 집계 표(물질화 뷰)나 DDL 변경을 다시 본다. `inv_ingest_progress`의 `event_id`는 로컬·CI 표 모양이므로 운영 배포 전에 실제 MSK 파티션 키(eventId)와 맞는지 재확인한다. 파티션 단위 지연 경보가 필요해지면 `partition` 라벨을 더한다(T4).

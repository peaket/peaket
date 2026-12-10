# ADR-0398: 사람별 대기 기록을 Redis 원장과 텔레메트리 사건으로 낸다

- **상태**: 채택(2026-12-03, 사용자 승인. OPS-190 구현 전 계획 `docs/review/plans/OPS-190.md`).
- **관련**: FR-006, FR-007, FR-008, FR-018, FR-043, FR-072, NFR-001, NFR-009, A-T26 ④, Q-T10·Q-T38·Q-T51·Q-T60, ADR-0052, ADR-0071, ADR-0141, ADR-0171, ADR-0181, ADR-0214, ADR-0233.
- **관련 문서**: `docs/features/queue-admission.md` §4·§6, `docs/data.md` §3, `docs/streaming.md` §7·§8, `docs/features/analytics.md` §3.4, `docs/api/avro/peaket/telemetry/QueueEntryRecord.avsc`.

## 맥락

- `QueueEntryRecord`는 대기가 끝날 때 사람마다 한 건을 `telemetry.queue`에 내는 계약이다. 분석의 대기 오차, 차례 뒤 미입장 비율, 현장 입장률에 쓰고, 조사 적재는 여정 ID로 요청·주문과 잇는다.
- queue-svc는 DB가 없고 대기열 Redis만 쓴다. 지금은 `enteredAt`·`entryMode`·`verifyRoute`·`firstEtaSec`를 저장하지 않고, 대기 중인 사람을 번호 순으로 훑을 인덱스도 없다. 그래서 입장·취소처럼 요청이 있는 경로 말고는 `NO_CONFIRM`·`SALE_END`·`SOLD_OUT`을 낼 수 없다.
- 진입 경로는 A등급이다. 관측을 위해 Redis 왕복을 하나 더 넣거나 Lua를 느리게 만들면 안 된다.
- 텔레메트리는 업무 경로를 막지 않는다. 버퍼가 차면 버리고 수를 세는 지금 규칙(ADR-0141)을 그대로 쓴다.

## 결정

1. **회차별 원장 세 키.** `q:{event:E}:entryidx`(ZSET, score=번호, member=queueEntryId), `q:{event:E}:entrymeta`(HASH, field=queueEntryId, 값은 pid·journeyId·번호·진입 방식·진입 시각·대기표 해시·추가 검증 여부의 파이프 글), `q:{event:E}:entrydue`(ZSET, score=차례 시각+15분, member=queueEntryId)를 둔다. 수명은 `q:dup`과 같게 판매 종료+1일이다.
2. **진입 기록 뒤 별도 Lua로 쓴다.** `q:dup`·`q:adm`은 pid 해시 태그, 원장 키는 event 해시 태그라 Redis Cluster에서 한 스크립트의 키가 같은 슬롯이어야 한다는 규칙을 어긴다(실제 클러스터 시험에서 `CROSSSLOT`). 그래서 `RECORD_LUA`·`BATCH_RECORD_LUA`·`CONVERT_LUA`·`RECORD_LOBBY_LUA`는 그대로 두고, 성공 뒤 `ENTER_LEDGER_LUA`·`PROMOTE_LEDGER_LUA`를 한 번 더 부른다. 왕복 1회가 늘지만 클러스터에서 진입이 깨지지 않는다. 원장 쓰기가 실패해도 진입 자체는 실패시키지 않고 `queue_entry_record_ledger_failures_total`만 올린다.
3. **queueEntryId와 eventKey.** `SHA-256('QueueEntryRecord:' + eventId + ':' + pid + ':' + requestId)`의 앞 16바이트를 UUIDv8로 맞춘 값을 둘 다에 쓴다. 진입 요청 ID는 로비→묶음→번호 변환에도 그대로라 같은 대기표는 늘 같은 값이고, 재전송이 중복으로 지워진다.
4. **종료는 한 번.** 인덱스에서 지우는 쪽이 사건을 낸다. 입장 확정·대기 취소·로비 취소·1인 1순번 거절·차단·15분 만료·매진·판매 종료가 각각 한 경로다. 같은 대기표의 늦은 경로는 인덱스에 없어 사건을 내지 않는다.
5. **배경 종료는 60초 스위퍼.** 회차마다 `SET NX PX` 잠금을 잡은 파드 하나가 `entryidx`의 번호가 serving 이하인 대기를 보고 `entrydue`에 넣거나 `NO_CONFIRM`으로 끝낸다. 판매 종료 시각이 지난 회차는 `SALE_END`, 매진 판의 `soldOutLastSeq` 이하는 `SOLD_OUT`으로 끝낸다. 스위퍼가 중간에 죽으면 잠금 만료 뒤 다른 파드가 이어서 하고, 이미 보낸 사건은 eventKey로 지운다.
6. **전송.** `QueueEntryRecord`를 `telemetry.queue`에 기존 `TelemetrySink`로 내고, 파드마다 초당 2,000건으로 나눈다. 넘치면 `telemetry_dropped_total{record="QueueEntryRecord"}`를 올린다. Kafka 키는 pid, eventKey는 queueEntryId다.
7. **검증 경로.** 종료 때 `q:{event:E}:verify`를 읽어 `DIRECT`·`CHALLENGE_PASSED`·`CHALLENGE_FAILED`·`BLOCKED`를 정한다. `firstEtaSec`는 입장 확정 요청에만 있으므로 없으면 null이다.
8. **남는 한계.** 원장 쓰기 실패·텔레메트리 버퍼 포화·파드가 보낸 뒤 지우기 전에 죽는 경우는 기록이 유실되거나 중복될 수 있다. 각각 실패 지표·`telemetry_dropped_total`·eventKey 중복 제거로 다룬다. 스위퍼 주기 때문에 `NO_CONFIRM` 기록은 실제 만료보다 최대 60초 늦다.

## 대안

| 대안 | 기각 사유 |
| --- | --- |
| 진입 뒤 별도 Redis 호출로 원장을 쓴다 | A등급 진입 경로에 왕복이 하나 늘고, 실패하면 그 대기의 기록을 잃는다. 같은 Lua가 원자적이고 빠르다 |
| 기존 `q:dup` 값에 메타데이터를 붙인다 | 값을 읽는 Lua 정규식과 여러 경로를 함께 고쳐야 하고, 대기 중인 사람을 번호 순으로 훑는 인덱스가 여전히 없다 |
| DB를 새로 둔다 | queue-svc는 DB가 없는 설계다. 대기 경로에 새 저장소·연결 풀·마이그레이션을 더하면 지연과 장애 지점이 는다 |
| 종료 사건을 요청이 있을 때만 낸다 | 대기자가 돌아오지 않는 `NO_CONFIRM`과 배경 `SALE_END`·`SOLD_OUT`을 낼 수 없다 |
| 스위퍼 없이 판매 상태 사건에만 맡긴다 | 판매 종료는 시각으로 정해지고, 사건이 늦거나 사라지면 기록이 영영 없다. 스위퍼가 안전망이다 |

## 결과

- **얻는 것**: 계약의 일곱 종료 사유를 모두 채워 분석·조사가 대기 흐름을 빠짐없이 본다. 진입 기록과 원장 쓰기를 분리해 Redis Cluster에서도 `CROSSSLOT` 없이 동작한다.
- **대가**: 회차마다 ZSET·HASH·ZSET 세 키가 늘고, 대기 중인 사람 수만큼 메타데이터가 든다(100,000명이면 대략 20MB [가정, 측정으로 확인]). 진입마다 Redis 왕복이 하나 늘고, 60초 스위퍼가 회차마다 Redis를 읽는다.
- **되돌릴 조건**: 진입 Lua p99가 원장을 켜기 전보다 5% [가정] 넘게 나빠지거나, 100,000명 회차에서 원장 메모리가 50MB [가정]를 넘으면 메타데이터를 압축하거나 별도 저장소로 옮기는 안을 다시 본다.

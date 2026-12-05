# kind 결과: F-02-5-close `control.settings` 압축 토픽(F025-KIND ①②)

- 날짜: 2026-12-05(KST) 16:34~16:41. 실행 담당 `claude-console-F-02-5-kind-run`. 기준 트리 develop `fabed0f2e`. 시험 파일은 고정된 것을 그대로 돌렸다.
- 계획: `docs/review/plans/F-02-5-close.md` '게이트' kind 줄, '실패 확인' 6, 시험 리뷰 TR-02. 로컬에서 한 번만 돌렸고 CI kind 잡에는 더하지 않았다(감독 결정 D-6).
- 클러스터: 전용 kind 클러스터 `wc-f025`(kind v0.33.0, kubectl v1.35.8), 게이트웨이 시작 포트 `18741`. `up`이 Strimzi 0.47.0 운영자와 Kafka 3.9.1(KRaft, 브로커 겸 컨트롤러 하나, 이미지 `quay.io/strimzi/kafka:0.47.0-kafka-3.9.1`)·PostgreSQL 18·AWS 흉내 서버를 올렸다. 시작 전 이 PC 여유 메모리 8.58GB(전체 31.71GB). 다른 갈래의 `lane4-demo`는 건드리지 않았다.
- Docker 잠금: `docker` 자리, 태그 `wave-console-F-02-5-kind-run`, 16:34:41~16:40:41.
- 비밀: 이 실행은 비밀 값을 쓰지 않는다. 문서에 싣지 않았다.

## 명령과 걸린 시간

| 차례 | 명령(저장소 뿌리) | 시각 | 결과 |
| --- | --- | --- | --- |
| 1 | `PEAKET_CLUSTER=wc-f025 PEAKET_GATEWAY_BASE_PORT=18741 node tools/local/cluster.mjs up` | 16:34:45~16:38:34(약 3분 50초) | 끝 코드 0, '준비됨' |
| 2 | 실패 확인 6: 브로커 파드 안에서 `kafka-topics.sh --create --topic control.settings --partitions 3 --replication-factor 1`(`--config` 없이 틀린 토픽) | 16:38:50 | 만듦 |
| 3 | `PEAKET_CLUSTER=wc-f025 node --test --test-timeout=600000 tools/local/e2e/f025-control-settings-topic.e2e.mjs` | 16:38:55~16:39:02 | **2개 중 2 실패**(아래 표, 기대대로) |
| 4 | 틀린 토픽 지움 `kafka-topics.sh --delete --topic control.settings`, 목록에서 사라진 것 확인 | 16:39:13 | 지움 |
| 5 | 3과 같은 명령(시험의 `before`가 `kafkaTopicArgs`로 토픽을 새로 만든다) | 16:39:17~16:40:13(56초) | **2개 중 2 통과** |
| 6 | `PEAKET_CLUSTER=wc-f025 node tools/local/cluster.mjs down` | 16:40:30~16:40:33 | 끝 코드 0. 뒤에 kind 클러스터는 `lane4-demo`만 남고 `wc-f025` 컨테이너·볼륨·레지스트리 없음 |

## 실패 증명(틀린 토픽, 차례 3)

| 시험 | 결과 | 본 것 |
| --- | --- | --- |
| F025-KIND ① | 실패(동작 단언) | 브로커가 보고한 값이 `cleanup.policy=delete`·`delete.retention.ms=86400000`·`min.compaction.lag.ms=0`(모두 브로커 기본값)이라 정본 값 셋과 다르다 |
| F025-KIND ② | 실패(동작 단언) | 키 없는 레코드를 브로커가 받아 생산자 출력이 `producer-exit=0`뿐이고 'without key' 글이 없다 |

둘 다 '압축 설정이 없는 토픽'이라는 올바른 까닭으로 실패했다. 실행 중 오류·시간 초과는 없었다.

## 통과(올바른 토픽, 차례 5)

| 시험 | 결과 | 본 것 |
| --- | --- | --- |
| F025-KIND ① | 통과(3.6초) | 아래 '브로커가 보고한 토픽 설정' |
| F025-KIND ② | 통과(49.7초, 대부분 소비자의 `--timeout-ms 20000` 기다림) | 키 있는 레코드(`PLATFORM:F025_KIND_PROBE:`)만 처음부터 읽혔고, 키 없는 레코드는 거절됐다 |

TR-02의 [가정]('without key' 글)은 맞았다. 시험 뒤 같은 명령으로 따로 본 생산자 오류 글은 `org.apache.kafka.common.InvalidRecordException: Compacted topic cannot accept message without key in topic partition control.settings-0`이다. 시험 이의는 없다.

## 브로커가 보고한 토픽 설정(시험 뒤, 차례 5와 6 사이)

- `kafka-configs.sh --describe`(토픽에 따로 건 값): `cleanup.policy=compact`(기본 `delete`), `delete.retention.ms=604800000`(7일, 기본 86400000), `min.compaction.lag.ms=86400000`(1일, 기본 0). 정본 ADR-0365 결정 20과 같다.
- `kafka-topics.sh --describe`: `PartitionCount: 3`, `ReplicationFactor: 1`, 파티션 0~2 모두 리더 0.

## 남은 것

- kind 토픽에 ops-svc가 낸 진짜 설정 사건이 쌓이는지는 여전히 못 본다(kind에 ops-svc Outbox 릴레이 배포가 없음, 구간 5·INF-020). 계획 '남은 위험' 그대로다.
- CI에는 이 확인이 없다(D-6, 구간 5의 F-09-8 CI kind).

# 완성 장부: streaming

`tools/ci/ledger.mjs`가 정본에서 다시 쓴다. 손으로 고치지 않는다(상태·등급·사유는 `docs/review/ledger-notes.md`). 원천: `docs/streaming.md`. 전체 개수와 이 도구의 한계는 `docs/review/ledger/README.md`에 있다.

| 등급 | 자동 시험 | ID만 | 측정 | 사람 확인 | 미검증 | 다른 단계 | 없앰 | 해당 없음 | 빈칸 | 합계 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| B | 25 | 0 | 2 | 0 | 0 | 1 | 0 | 0 | 0 | 28 |
| 합계 | 25 | 0 | 2 | 0 | 0 | 1 | 0 | 0 | 0 | 28 |

## docs/streaming.md

| 항목 | 세부 | 제목 | 판정 기준 앞부분 | 상태 | 등급 | 근거 |
| --- | --- | --- | --- | --- | --- | --- |
| ST-T1 | — | 같은 거래 사건을 두 번 보내고(`eventKey`가 같다), 처리… | 판매 좌석·금액 누적이 정답과 같다(두 번 세지 않는다) | 자동 시험 | B | 시험: services/ops-rt/test-int/ops-rt.int.test.ts, services/ops-rt/test/produced-sales.test.ts 외 1곳 |
| ST-T2 | — | 텔레메트리의 한 파티션에만 사건이 오고 나머지는 비어 있다(심장 박동… | 켬: 1초 칸이 끊기지 않고 신선도가 정상이다. 끔: 1초 칸은 그대로 나오지만 심장 박동이 없는 파티션 때문에 신선도가 나빠져 보이고, 3분 뒤… | 자동 시험 | B | 시험: services/ops-rt/test-int/ops-rt.int.test.ts, services/ops-rt/test/rows.test.ts 외 3곳 |
| ST-T3 | — | 사건을 5초·15초·10분 늦게 보낸다 | 셋 모두 제 1초 칸에 들어간다(버리지 않는다). 이미 그린 칸은 다음 조회에서 고쳐진다 | 자동 시험 | B | 시험: services/ops-rt/test-int/ops-rt.int.test.ts, services/ops-svc/test/realtime-table.test.ts |
| ST-T4 | — | ClickHouse를 30초 멈춘다 | 작업자는 묶음을 버리지 않고 그 파티션 소비를 멈췄다가, 돌아오면 이어 싣는다. 누락은 0이고 그동안 신선도가 나빠져 보인다. 원본 적재는 커버리지 대조에서 빈… | 자동 시험 | B | 시험: services/ops-rt/test-int/ops-rt.int.test.ts, services/ops-svc/test/realtime-table.test.ts |
| ST-T5 | — | 한 기기 가명으로 pid 6명이 10분 안에 사전 검증한다. 모드는… | 후보 6건, `TrustVerdict` 그림자 6건, 격리 0건 | 자동 시험 | B | 시험: services/trust-svc/test-int/reassess-candidate.int.test.ts, services/trust-svc/test-int/reassess-chain.int.test.ts… |
| ST-T6 | — | 모드 적용, 격리 상한을 넘는 후보 | 상한까지만 격리되고 나머지는 그림자로 남는다. SEV3가 뜬다. 이미 입장한 사람은 격리되지 않는다 | 자동 시험 | B | 시험: services/trust-svc/test-int/reassess-candidate.int.test.ts, services/trust-svc/test-int/reassess-chain.int.test.ts… |
| ST-T7 | — | 원시 표를 비운 뒤(복원 사고) 다시 채우기를 돌린다. Kafka 7일… | 누적이 정답과 같다. 겹쳐 실린 행은 결과를 바꾸지 않는다 | 자동 시험 | B | 시험: services/ops-rt/test-int/ops-rt.int.test.ts |
| ST-T8 | — | 다른 네임스페이스에서 작업자 파드의 지표 포트가 아닌 포트로 연결한다 | 연결이 막힌다. 작업자에는 관리 API가 없다 | 자동 시험 | B | 시험: deploy/platform/observability/test/scrape-stream-workers.test.mjs |
| ST-T9 | — | 같은 고정 사건 묶음(판매·반환·입금 되돌림과 다시 입금·부분 취소… | 판매 좌석(전체·등급·구역)·판매 금액·확정 주문·발권 티켓이 골드와 같다. 다시 확정된 주문은 퍼널에 한 번만 들어간다 | 자동 시험 | B | 시험: data/tests_int/test_realtime_gold.py |
| ST-T10 | — | 좌석 하나에 PENDING → SOLD → PENDING(입금 되돌림)… | 판매 좌석이 +1 → 0 → +1 → 0으로 바뀌고, 중복과 다시 보낸 옛 사건은 무시된다 | 자동 시험 | B | 시험: services/ops-rt/test-int/ops-rt.int.test.ts, services/ops-rt/test/produced-sales.test.ts 외 2곳 |
| ST-T11 | — | 사건을 계속 보내면서 작업자를 롤링으로 올린다 | 누적이 끊김 없이 정답과 같다. 새 파드는 커밋한 위치에서 이어 읽는다 | 자동 시험 | B | 시험: services/ops-rt/test-int/ops-rt.int.test.ts |
| ST-T12 | — | 가명 키 요청(KMS)을 실패하게 함 | 원문을 쓰지 않고 그 파티션에서 멈춰 다시 시도하며, 소비 밀림 경보가 뜬다. KMS가 돌아오면 빠짐 없이 이어 간다 | 자동 시험 | B | 시험: services/analytics-ingest/test/ingest.test.ts |
| ST-T13 | — | 재평가 문턱을 넘긴 메시지를 처리한 직후, 후보를 발행하기 전에… | 다시 뜬 뒤 그 메시지를 다시 읽어 문턱 때의 후보 전체를 다시 낸다. trust-svc는 같은 후보를 한 번만 처리한다 | 자동 시험 | B | 시험: services/trust-reassess/test-int/reassess.int.test.ts, services/trust-reassess/test/reassess-window.test.ts 외 1곳 |
| ST-T14 | ① | MSK IAM 토큰 함수(기술 검토 높음-26). ① 로컬: 흉내 낸… | ① : 맡은 역할의 세션 이름이 늘 `<작업자>-<환경>`이다. 역할을 못 맡으면 기본 자격으로 넘어가지 않고 연결이 실패하며 소비 밀림 경보가 뜬다. | 자동 시험 | B | 시험: packages/platform/test/msk-iam.test.ts |
| ST-T14 | ② | MSK IAM 토큰 함수(기술 검토 높음-26). ① 로컬: 흉내 낸… | ② : 재인증 실패('Cannot change principals during re-authentication')와 연결 끊김이 0건이고 소비 밀림이 늘지… | 다른 단계 | B | 구간 5(인프라 구축) · 실제 MSK와 EKS Pod Identity가 있어야 한다 |
| ST-T14 | ④ | MSK IAM 토큰 함수(기술 검토 높음-26). ① 로컬: 흉내 낸… | ④ : `plaintext`는 local·ci·demo에서만 평문이고, 그 밖 환경·환경 없음·다른 철자·값 빈 demo는 시작 실패다. demo의… | 자동 시험 | B | 시험: packages/platform/test/msk-iam.test.ts |
| ST-T15 | — | 모르는 열거 기호(기술 검토 중간-087): 작업자가 빌드된 계약 판에… | 레코드를 거절하지 않는다. `ops-rt`는 `UNRECOGNIZED`로 싣고 `stream_unrecognized_symbol_total`이 늘며 5분… | 자동 시험 | B | 시험: packages/platform/test-int/batch-worker.int.test.ts, packages/platform/test/avro-reader.test.ts 외 2곳 |
| ST-T17 | — | 인기 회차 한 파티션(추천 적용 2026-10-28, 기술 검토… | 그 파티션을 맡은 `ops-rt`·`analytics-ingest` 파드의 소비 밀림이 5초 [가정] 안에 머물고 신선도 p95가 NFR-009 안이다. 파드… | 자동 시험 | B | 시험: loadtest/test/analytics.test.mjs, loadtest/test/f048-hot.test.mjs |
| ST-T16 | ① | 레지스트리 정지(기술 검토 중간-088): 컨테이너 레지스트리를 멈춘… | ① : 새 파드는 처음 보는 ID에서 그 파티션 소비를 멈추고 다시 시도한다. 거절은 0건이고, 되살린 뒤 빠짐 없이 이어 읽는다. | 자동 시험 | B | 시험: packages/platform/test-int/batch-worker.int.test.ts, packages/platform/test-int/schema-registry.int.test.ts 외 2곳 |
| ST-T16 | ② | 레지스트리 정지(기술 검토 중간-088): 컨테이너 레지스트리를 멈춘… | ② : 생산자는 설정의 스키마 ID로 Outbox 바이트를 만들어 주문이 성공하고, 시작 확인 실패 경보(SEV3)만 뜬다 | 자동 시험 | B | 시험: packages/platform/test/producer-schemas.test.ts, services/purchase-svc/test-int/schema-registry-down.int.test.ts |
| ST-T18 | — | 키 단위 동시 처리(추천 적용 2026-10-29, ADR-0142):… | 같은 주문의 사건은 넣은 순서대로 반영된다(순서가 뒤집힌 수 0). 커밋 위치는 늘 '그 앞의 사건이 모두 끝난 위치' 이하다. 재조정과 강제 종료 뒤에도 빠진… | 자동 시험 | B | 시험: services/queue-svc/test/consumers.test.ts |
| ST-T20 | ① | 소비자 설정 기본값과 직접 넣은 값(로컬, 2026-10-30 실행):… | ①은 배정 방식 `roundrobin`, 둘째가 들어올 때 첫째가 6개를 모두 내놓음, 죽인 뒤 회복 28.9초. | 측정 | B | wbs 0.5.1 · 2026-10-30 로컬 실행 값이 docs/streaming.md의 그 행에 있다 |
| ST-T20 | ② | 소비자 설정 기본값과 직접 넣은 값(로컬, 2026-10-30 실행):… | ②는 `cooperative-sticky`, 첫째가 3개만 내놓음, 회복 44.7초. 둘 다 그룹 종류 Classic. 통과 기준: … 에서 첫째가 옮길… | 측정 | B | wbs 0.5.1 · 2026-10-30 로컬 실행 값이 docs/streaming.md의 그 행에 있다 |
| ST-T19 | — | 보류 사건(추천 적용 2026-10-29, ADR-0142): 한… | 독 사건은 5회 [가정] 실패한 뒤 `held_event`로 옮겨지고, 주문 A의 뒤 사건 둘도 함께 보류된다. 다른 주문의 처리는 멈추지 않는다. 결제 토픽… | 자동 시험 | B | 시험: services/queue-svc/test-int/consumers.int.test.ts, services/queue-svc/test-int/held-events.int.test.ts 외 2곳 |
| ST-T21 | — | 조사 적재 대응(추천 적용 2026-10-31, ADR-0171): 한… | `inv_step`에 단계 열이 순서대로 하나씩 남고(다시 보낸 묶음은 늘지 않는다), 홀드 시도 행에 좌석과 잡은 시각이, 결제 행에 결제 수단… | 자동 시험 | B | 시험: services/inv-ingest/test-int/identity-refs.grpc.int.test.ts, services/inv-ingest/test-int/inv-ingest.int.test.ts 외… |
| ST-T22 | — | 두 갈래 나눔(추천 적용 2026-10-31, ADR-0171 결정… | 브론즈·실버에 `journeyId`·`deviceRef`·`contactRef`·`paymentMethodRef`·`cardBin` 열이 없다. 토픽 읽기는… | 자동 시험 | B | 시험: services/analytics-ingest/test-int/analytics-ingest.int.test.ts, services/analytics-ingest/test/ingest.test.ts 외 1곳 |
| ST-T23 | — | 기록 고정(추천 적용 2026-10-31, ADR-0171 결정 6):… | 10분: 고정이 기다렸다가 빠짐없이 고정한다. 40분: 30분 뒤 '늦은 적재'로 고정되고 SEV3가 뜨며, 늦은 사건은 다음 판에 들어간다. 같은 입력의 두… | 자동 시험 | B | 시험: services/inv-forensics/test/snapshot.test.ts, services/ops-svc/test/investigation-cluster-scheduler.test.ts |
| ST-T24 | — | 조사 저장소 보존(추천 적용 2026-10-31, ADR-0171 결정… | 지난 회차의 파티션이 표마다 지워지고 `ops_event` `INV_PARTITION_PURGE`(회차·표마다 지운 행 수·결과)가 남으며 그 회차 사건은 증거… | 자동 시험 | B | 시험: services/inv-ingest/test-int/inv-ingest.int.test.ts, services/inv-ingest/test/purge-job.test.ts 외 4곳 |

# ADR-0450: 조사 적재 지연에 `partition` 라벨을 더하고 파티션 경보를 낸다

- **상태**: 채택(2026-12-10, F-04-10-partition, LCH-240). ADR-0440 결정 3의 '`partition`은 더하지 않는다·T4'를 이 결정이 바꾼다. ADR-0440의 다른 결정(토픽별 식·라벨·거르개 없음)은 그대로다. 번호는 2026-12-10의 최댓값 0449 다음을 쓴다(`docs/lanes/coord.md`의 번호 나누기와 대조).
- **관련**: [docs/observability.md](../observability.md) §5 'OPS-100 규칙과 이름이 없던 지표'·§8 '메트릭 카디널리티 규칙', [docs/features/forensic-replay.md](../features/forensic-replay.md) 운영 확인 표, [docs/verification.md](../verification.md) V-T52 ⑬, [docs/review/plans/F-04-10-partition.md](../review/plans/F-04-10-partition.md), [ADR-0171](0171-post-sale-forensics-in-launch-scope.md), [ADR-0373](0373-seven-day-completion-scope-and-light-process.md), [ADR-0418](0418-step-lines-close-at-target-grade.md), [ADR-0440](0440-inv-ingest-lag-topic-label-alert.md).
- **관련 ID**: F-04-10, LCH-240, V-T52 ⑬, F0410P.

## 맥락

- `inv-ingest`는 `inv.inv_ingest_progress`의 가장 늦은 `ingested_at`과 지금 시각의 차를 `inv_ingest_lag_seconds`로 낸다(`services/inv-ingest/src/main.ts`). ADR-0440은 이 게이지에 `topic` 라벨을 붙이고 `inv_ingest_lag_high`를 `max by (topic) (inv_ingest_lag_seconds) > 300 and on() (count(admission_target) > 0)`으로 바꿨다.
- 진행 표의 기본 키(행을 가르는 값)는 `(topic, partition, event_id)`다. 그런데 게이지는 `GROUP BY topic`이라 토픽마다 가장 큰 지연 하나만 남긴다. 같은 토픽의 다른 파티션이 앞서가면 파티션 하나가 멈춰도 토픽 지연이 정상으로 보인다.
- ADR-0440 결정 3은 파티션 단위 경보를 '실제 MSK 파티션 수와 경보 예산을 보는 T4'로 미뤘다. F-04-10 계획 §14.5도 같은 이유로 T4에 두었다. 이 묶음은 감독 지시로 그 몫을 T1으로 당겨 닫는다(계획 §3). 실제 MSK·S3·IAM·1,000만 행 측정은 T4 그대로다.
- 경보 규칙 검사(`tools/ci/alert-check.mjs`)는 허용 라벨을 `docs/observability.md` §8 '허용 라벨(Label)' 줄에서 읽는다. §8에 `partition`이 없으면 `by (topic, partition)`과 `$labels.partition`을 쓰는 규칙은 병합 전에 막힌다.

## 결정

1. **게이지에 `partition` 라벨을 더한다.** `inv_ingest_lag_seconds`의 `labelNames`는 `['topic', 'partition']`이고, `inv.inv_ingest_progress`를 `GROUP BY topic, partition`으로 읽어 `(topic, partition)`마다 표본 하나를 넣는다. 파티션 번호는 `toString(partition)`으로 받은 십진 문자열이며 Kafka 파티션 번호뿐이다. 값의 뜻은 그대로 그 쌍의 가장 늦은 `ingested_at`과 지금 시각의 차(초)이고, 미래 시각은 0으로 자른다. 표본 만들기는 순수 함수 `services/inv-ingest/src/lag.ts`의 `lagSamples`가 맡는다.
2. **토픽 경보는 바꾸지 않는다.** 기존 `inv_ingest_lag_high`는 `max by (topic)`이 `partition` 라벨을 지우므로 식·`for: 0m`·주석이 그대로 동작한다. 300초를 넘은 토픽을 0분에 먼저 알리는 역할을 유지한다.
3. **파티션 경보 `inv_ingest_lag_partition_high`를 더한다.** 식은 `max by (topic, partition) (inv_ingest_lag_seconds) > 300 and on() (count(admission_target) > 0)`, `for: 10m`, `severity: sev3`, `kind: hygiene`이다. 오른쪽 `count(admission_target)`에는 `by`를 두지 않고 빈 라벨 `on()`으로 맞춘다. `labels`에 `topic`·`partition`을 또 적지 않고 식이 낸 라벨을 쓴다. 같은 `(topic, partition)`이 300초를 넘은 채 10분 이어지면 그 파티션 하나가 경보 인스턴스가 된다. 10분은 F-04-10 §14.5 예시를 따른 **[가정]**이다. 토픽이 달라도 파티션 번호가 같으면 `max by (topic, partition)`이 둘을 따로 세므로 섞이지 않는다.
4. **`partition`을 §8 허용 라벨에 더한다.** 값은 Kafka 파티션 번호(작은 정수)이고 사용자 데이터가 아니며, 항상 `topic`과 함께 쓴다. 시계열 수는 `토픽 수 × MSK 파티션 수 × 파드 수`만큼만 늘고, 경보 인스턴스는 300초를 넘은 `(topic, partition)`에만 생긴다. 그래서 §8의 카디널리티 규칙 안이다. 경보 라벨은 `topic`·`partition`을 식이 내는 그대로 쓰고 Alertmanager의 SEV3 `group_by`는 바꾸지 않는다.
5. **`absent()`는 더하지 않는다.** `inv-ingest`는 아직 배포 차트가 없고 `PEAKET_INV_READER_CLICKHOUSE_URL`이 없으면 게이지 자체가 없다. 지금 `absent()`를 더하면 늘 울린다. 실제 MSK·inv-ingest 배포(T4) 때 `absent()`를 둘지 함께 정한다.

## 결과

- 좋은 점: 파티션 하나가 10분 넘게 밀리면 운영자가 조사 패널을 열지 않아도 경보 라벨과 문구로 어느 토픽의 몇 번 파티션인지 안다. 토픽 경보(0분)는 그대로라 짧은 리밸런스 직후의 밀림은 파티션 경보로 번지지 않는다. 새 지표나 새 수집 경로는 필요 없다.
- 나쁜 점: 게이지 시계열이 파티션 수만큼 늘어난다(토픽 10 × 파티션 수 × 파드 수). 300초를 넘은 `(topic, partition)`마다 경보 인스턴스가 생기므로, 여러 파티션이 함께 밀리면 SEV3 경보가 여러 개 생긴다. `summary`·`description`에 두 라벨이 들어가 문구가 길어진다.
- 남는 한계: 진행 표에 행이 없는 파티션은 표본이 없다(토픽 단위와 같은 한계). 실제 MSK·S3·IAM·1,000만 행 측정은 T4다. `inv-ingest` 배포 전에는 새 경보가 잠복한다.

## 다른 선택지

| 대안 | 고르지 않은 까닭 |
| --- | --- |
| 토픽 경보만 두고 파티션은 대시보드에서 본다 | 파티션 하나가 멈춘 것을 10분 넘게 아무도 모른 채 지나갈 수 있다. 진행 표는 `partition`을 이미 갖고 있어 라벨을 더하는 비용이 작다 |
| 게이지에 `partition`을 더하고 토픽 경보도 `by (topic, partition)`으로 바꾼다 | 토픽 경보가 파티션마다 울려 0분 경보가 너무 많아진다. 토픽은 0분에 묶어 알리고, 파티션은 10분 지속에서 지목하는 두 단계가 낫다 |
| `for: 5m`로 토픽 경보와 같은 지속 시간을 쓴다 | F-04-10 §14.5 예시가 파티션 단위에 10분 지속을 든다. 리밸런스 직후의 짧은 밀림을 거르는 값이다 |
| 식에 `topic=~` 같은 알려진 토픽 거르개를 둔다 | ADR-0440 결정 4와 같은 이유다. `INV_TOPICS`가 바뀌면 규칙과 코드가 갈라지고 모르는 토픽의 밀림을 숨긴다 |
| 지금 `absent()`를 더한다 | `inv-ingest` 배포 전에는 지표가 없어 항상 울린다. T4 배포 때 정한다 |

## 되돌릴 조건

- 파티션 값이 MSK 파티션 수를 벗어나 사용자 입력·동적 값이 되거나, 파티션 수가 늘어 시계열·경보 예산이 감당하기 어려워지면 §8에서 `partition`을 빼고 토픽 경보만 남긴다.
- 파티션 경보가 0분 토픽 경보보다 먼저 의미 있게 울리는 환경이라면 `for`를 다시 정한다. 반대로 리밸런스 직후의 짧은 밀림이 잦아 소음이 되면 지속 시간을 늘리거나 경보를 대시보드로 옮긴다.
- 실제 MSK·inv-ingest 배포(T4)에서 지표 가용성·`absent()` 필요·경보 예산을 다시 본다.

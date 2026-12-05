# ADR-0440: 조사 적재 지연 경보를 토픽별로 내고 `topic`을 허용 라벨에 더한다

- **상태**: 채택(2026-12-05, 추천 적용). F-04-10(LCH-240)의 남은 '토픽 라벨 붙은 경보' 몫을 닫는다. W2-ALERTS 계획이 이 몫에 잡아 두었던 ADR-0433은 그 뒤 다른 결정(KOPIS 일일 보고)이 썼다. 0438은 F-06-1-wallet, 0439는 F-01-12-local이 쓰고 있어 이 결정은 0440을 쓴다. 번호는 `docs/lanes/coord.md`의 번호 나누기와 대조했다.
- **관련**: [docs/observability.md](../observability.md) §5 '경보 규칙 검사'·§8 '메트릭 카디널리티 규칙', [docs/features/forensic-replay.md](../features/forensic-replay.md) 운영 확인 표, [docs/verification.md](../verification.md) V-T52 ⑬, [docs/review/plans/F-04-10-topic.md](../review/plans/F-04-10-topic.md), [ADR-0171](0171-post-sale-forensics-in-launch-scope.md), [ADR-0373](0373-seven-day-completion-scope-and-light-process.md), [ADR-0418](0418-step-lines-close-at-target-grade.md)
- **관련 ID**: F-04-10, LCH-240, V-T52 ⑬

## 맥락

- `inv-ingest`는 `inv.inv_ingest_progress`의 토픽별 가장 늦은 `ingested_at`과 지금 시각의 차를 `inv_ingest_lag_seconds{topic}`로 낸다(`services/inv-ingest/src/main.ts`). 토픽 값은 Kafka 토픽 이름이고, 작업자가 읽는 목록은 `services/inv-ingest/src/worker.ts`의 `INV_TOPICS`다(거래 다섯·텔레메트리 넷·조사 하나, 지금 열 개).
- 지금 경보 `inv_ingest_lag_high`는 `max(inv_ingest_lag_seconds) > 300 and on() (count(admission_target) > 0)`이라 어느 토픽이든 300초를 넘으면 경보 하나만 낸다. 운영자는 어느 토픽이 밀렸는지 조사 패널 '적재'를 열어야 안다. `docs/features/forensic-replay.md` 운영 확인 표와 `docs/verification.md` V-T52 ⑬도 '토픽 라벨 없이 하나'로 적혀 있다.
- 경보 규칙 검사(`tools/ci/alert-check.mjs`)는 허용 라벨을 `deploy/platform/observability/alert-check.yaml`이 아니라 `docs/observability.md` §8 '허용 라벨(Label)' 줄과 §5 '경보 규칙 검사'의 이용자 식별값 줄에서 읽는다. `alert-check.yaml`에는 긁기 간격과 시험 간격 예외만 있다. §8에 `topic`이 없어 `by (topic)`과 `$labels.topic`을 쓰는 규칙은 지금 막힌다.
- `topic`은 이미 `consumer_held_events{service, topic}`·`control_consumer_lag_seconds{topic}`·`seat_stream_relay_sent_total{topic}` 같은 지표의 라벨이다. 사용자 데이터가 아니고, 값의 집합은 생산자가 정한 Kafka 토픽 목록으로 닫혀 있다. 경보 라벨로 올려도 시계열 수가 토픽 수만큼만 는다.

## 결정

1. **경보 식을 토픽별 최댓값으로 바꾼다.** `deploy/platform/observability/alerts/ops-100.yaml`의 `inv_ingest_lag_high`는 다음 식을 쓴다.
   ```promql
   max by (topic) (inv_ingest_lag_seconds) > 300
   and on() (count(admission_target) > 0)
   ```
   `for: 0m`, `severity: sev3`, `kind: hygiene`은 그대로다. `max by (topic)`이 파드(`pod`)·네임스페이스(`namespace`)를 지우고 토픽마다 가장 큰 지연 하나를 남기므로, 같은 토픽을 내는 파드가 여럿이어도 경보는 하나다. 오른쪽 `count(admission_target)`에는 `by`를 두지 않는다. 라벨이 없는 한 값이라 `on()`(빈 라벨 맞춤)이 왼쪽의 토픽별 값과 맞고, 진행 중인 회차가 하나도 없으면 오른쪽이 빈 값이라 경보가 나지 않는다.
2. **경보 라벨은 식이 낸 `topic`을 그대로 쓴다.** Prometheus 경보 규칙은 식 결과의 라벨을 경보 라벨로 옮기므로 `labels`에 `topic: '{{ $labels.topic }}'`을 또 적지 않는다. `labels`는 `severity`·`kind`만 두고, `summary`·`description`이 `{{ $labels.topic }}`을 읽어 어느 토픽인지 알린다. 식이 바뀌어 `topic`이 사라지면 빈 값이 조용히 붙는 것보다, `alert-check`가 `by (topic)`과 `$labels.topic`을 함께 보는 편이 낫다.
3. **`topic`을 §8 허용 라벨에 더한다.** 값은 사용자 데이터가 아니라 Kafka 토픽 이름이고, `INV_TOPICS`가 정한 고정 목록만 나온다(지금 열 개). 새 토픽이 생기면 라벨 값이 하나 늘 뿐이며, 동적 값이나 사용자 입력이 들어올 자리는 없다. 그래서 §8의 카디널리티 규칙 안이다. `partition`은 더하지 않는다. 파티션 단위 경보는 실제 MSK 파티션 수와 경보 예산을 보는 T4 그대로다.
4. **규칙 안에 알려진 토픽 목록을 복사하지 않는다.** `topic=~"trade\\.orders|…"` 같은 거르개를 두지 않는다. 그러면 `INV_TOPICS`가 바뀔 때 규칙과 코드가 갈라지고, 모르는 토픽의 지연을 조용히 숨긴다. 모르는 토픽이 300초를 넘으면 그 토픽 이름으로 경보가 울려 생산자 쪽 실수를 드러내게 둔다. Alertmanager의 SEV3 경로 묶기 기준(`kind`·`severity`)은 바꾸지 않는다. 여러 토픽 경보가 한 알림에 묶일 수 있지만, Slack 문구는 경보마다 `summary`를 찍으므로 토픽 이름은 알림 안에 남는다.

## 결과

- 좋은 점: 운영자가 조사 패널을 열지 않아도 어느 토픽이 밀렸는지 경보 라벨과 문구로 안다. 경보 인스턴스가 토픽별로 갈라져 콘솔에서 토픽별로 억제·확인할 수 있다. 새 지표나 새 수집 경로는 필요 없다.
- 나쁜 점: 한 번에 최대 토픽 수만큼 경보 인스턴스가 생긴다. SEV3 경로가 `kind`·`severity`로 묶으므로 여러 토픽이 한 Slack 알림에 함께 올 수 있다(경보 자체는 토픽별로 따로 센다). `summary` 문구가 토픽 이름을 포함하도록 바뀐다.
- 되돌릴 조건: 토픽 값이 고정 목록을 벗어나 사용자 입력·주문 ID 같은 동적 값이 되면 §8에서 `topic`을 빼고 대시보드로 옮긴다. 토픽별로 따로 알림을 보내야 하면 Alertmanager의 SEV3 `group_by`에 `topic`을 더하는 별도 결정을 한다. 파티션 단위 경보가 필요해지면 T4에서 `partition` 라벨과 지속 시간을 함께 정한다.

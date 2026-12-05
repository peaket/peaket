# F-04-10-topic 계획 — 조사 적재 지연 토픽 라벨 경보 (LCH-240 꼬리)

- **무엇**: 기능 F-04-10의 LCH-240 꼬리 가운데 마지막으로 남은 '토픽 라벨 붙은 경보'를 닫는다. 지금 `inv_ingest_lag_high`는 어느 토픽이든 300초를 넘으면 경보 하나만 내고, 운영자는 조사 패널 '적재'에서 토픽을 찾아야 한다. 이 묶음은 경보를 토픽별로 내고 `topic`을 정본 허용 라벨에 더한다. 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **등급·차례**: B. 시험 먼저 코드 기능이다(계획 커밋 꼬리말 `Batch-Order: test-first`). 계획 → 시험(기준 트리에서 실패 확인) → 시험 리뷰 → 구현. 기록은 이 표 밖의 감독 몫이다. 이 계획은 계획 커밋에서 정본(문서·ADR)을 고치고, 시험·규칙 YAML은 뒤 역할이 고친다.
- **바탕**: 작업 폴더 `D:/ticketpass-opencode-F-04-10-topic`, 가지 `feature/lane2-F-04-10-topic`, 출발점 `origin/develop` `34f83b34c`(2026-12-05). 같은 기능 행의 다른 몫(ST-T22 교차 권한, F-04-10-st22)은 이미 끝났다.

## 1. 정본 근거

| 무엇 | 정본 | 이 계획이 쓰는 부분 |
| --- | --- | --- |
| 경보 규칙 위치·검사 | `docs/observability.md` §5 '경보 규칙 검사', §8 '메트릭 카디널리티 규칙' | 규칙 파일 `deploy/platform/observability/alerts/ops-100.yaml`, 허용 라벨은 §8 줄에서 읽는다. `alert-check.yaml`은 허용 라벨의 자리가 아니다 |
| 운영 확인 | `docs/features/forensic-replay.md` 운영 확인 표 '조사용 기록이 늦지 않게 쌓인다' | 온세일 윈도우(`admission_target`이 있는 동안) 안 5분(300초) 넘음, 경보 이름 `inv_ingest_lag_high` |
| 판정 | `docs/verification.md` V-T52 ⑬ | 적재 지연 300초 넘음(진행 중인 회차 있을 때)과 날짜 없는 사건 수 증가 |
| 지표 | `services/inv-ingest/src/main.ts` 72·110~114줄, `services/inv-ingest/src/worker.ts` 15~20줄 | `inv_ingest_lag_seconds{topic}`는 이미 토픽 라벨을 낸다. `INV_TOPICS`는 거래 다섯·텔레메트리 넷·조사 하나 |
| 범위 결정 | `docs/BUILD_ORDER.md` F-04-10 행, `docs/review/plans/W2-ALERTS.md` §1 4·감독 결정(2026-12-05) | W2-ALERTS가 '토픽 라벨 없이 하나'로 먼저 닫고, 토픽 라벨은 남겼다. 이 묶음이 그 남은 몫이다. ADR은 W2-ALERTS가 잡아 둔 0433이 아니라 0440을 쓴다 |
| 결정 | `docs/adr/0440-inv-ingest-lag-topic-label-alert.md`(이 계획 커밋) | 식 모양, `topic` 허용 라벨의 카디널리티·개인정보 근거, 모르는 토픽 처리 |
| 절차 | `docs/architecture.md` §8.6 | 시험 먼저, 역할 분리, `## 실패 확인`·`## 리뷰`·`## 담당 표` |

## 2. 지금 상태

- **규칙**(`deploy/platform/observability/alerts/ops-100.yaml` `ops-100-investigation`): `max(inv_ingest_lag_seconds) > 300 and on() (count(admission_target) > 0)`, `for: 0m`, `severity: sev3`, `kind: hygiene`. 식이 `max` 하나라 결과 라벨이 없고, 경보도 하나다. 주석 `summary`는 '조사 저장소 적재가 5분 넘게 밀렸다'로 토픽을 말하지 않는다.
- **지표**(`services/inv-ingest/src/main.ts`): `inv_ingest_lag_seconds` 게이지의 `labelNames`가 `['topic']`이고, `inv.inv_ingest_progress`를 `GROUP BY topic`으로 읽어 토픽별 최댓값을 넣는다. **제품 코드는 고칠 것이 없다.**
- **허용 라벨**(`docs/observability.md` §8): `topic`이 없다. `tools/ci/alert-check.mjs`가 §8 줄과 §5 '이용자 식별값' 줄에서 허용 라벨을 읽으므로(`readCanon`), `by (topic)`과 `$labels.topic`은 지금 막힌다. BUILD_ORDER의 막힘 설명은 `alert-check.yaml`을 가리키지만, 그 파일에는 `otherScrapeInterval`·`testIntervalExceptions`만 있고 허용 라벨은 없다. 이 계획은 `alert-check.yaml`을 고치지 않는다.
- **규칙 시험**(`deploy/platform/observability/test/ops-100.test.yaml`): V-T52 ⑬-1a(299·300초, 회차 있음 → 없음), ⑬-1b(한 토픽 301초 → 경보 하나, 토픽 라벨 없음), ⑬-1c(두 토픽 301초 → 경보 하나), ⑬-1d(301초, 회차 없음 → 없음), ⑬-2(날짜 없음). 1b·1c의 기대 라벨에 `topic`이 없다.
- **정적 시험**(`tools/ci/alert-rules.test.mjs`): `RULES` 표의 `inv_ingest_lag_high` 기대 조각이 `max(inv_ingest_lag_seconds)`이고, `LEAKY`에 `topic`이 들어 있으며, V-T52 ⑪ 시험이 '적재 지연 경보 식에 `by` 절이 있다'를 실패로 본다(373~375줄). 이 시험은 이 묶음에서 고쳐야 한다.
- **정본 글**: `docs/features/forensic-replay.md` 868줄과 `docs/verification.md` V-T52 ⑬이 '토픽 라벨 없이 하나'라고 적고 있다. 이 계획 커밋에서 토픽별로 고쳤다.

## 3. 결정 — 경보 모양과 라벨

### 3.1 식

```yaml
- alert: inv_ingest_lag_high
  expr: |
    max by (topic) (inv_ingest_lag_seconds) > 300
    and on() (count(admission_target) > 0)
  for: 0m
  labels:
    severity: sev3
    kind: hygiene
  annotations:
    summary: '토픽 {{ $labels.topic }}의 조사 저장소 적재가 5분 넘게 밀렸다'
    runbook_url: https://github.com/peaket/peaket/blob/develop/docs/features/forensic-replay.md
    dashboard_url: /d/peaket-observability-pipeline
    description: '진행 중인 회차가 있는 동안 토픽 {{ $labels.topic }}의 조사 적재 지연이 300초를 넘었다. 그 토픽의 소비자·릴레이·ClickHouse 적재를 본다.'
```

- `max by (topic)`은 토픽마다 가장 큰 지연 하나를 남긴다. `namespace`·`pod`·`instance`는 집계에서 빠지므로 경보 라벨에 새지 않는다. 같은 토픽을 내는 파드가 여럿이면 가장 밀린 파드의 값이 그 토픽의 값이 된다.
- `count(admission_target)`에는 `by`를 두지 않는다. 라벨이 없는 한 값이 되고, `on()`(빈 라벨 맞춤)이 왼쪽의 토픽별 값과 맞는다. 진행 중인 회차가 없으면 `count`가 빈 값이라 `and`가 왼쪽을 버린다. 기존 식의 이 맞춤을 그대로 쓴다.
- `> 300`은 300초를 **넘을 때**만 참이다. 299·300초는 울리지 않고 301초부터 울린다. 기존 경계와 같다.
- `for: 0m`은 그대로다. 지표 값 자체가 이미 '밀린 시간'이라 지속 시간을 더 두지 않는다. 토픽별 경보가 늘어도 `for`를 새로 두는 것은 이 묶음의 범위가 아니다.

### 3.2 경보 라벨은 식이 낸 `topic`을 그대로 쓴다

Prometheus 경보 규칙은 식 결과의 라벨을 경보 라벨로 옮긴다. 그래서 `labels:`에 `topic: '{{ $labels.topic }}'`을 또 적지 않는다. `labels`는 `severity`·`kind`만 두고, `topic`은 `max by (topic)`이 만든 라벨이 그대로 경보에 붙는다.

- 이렇게 하는 까닭: 식이 `max by (topic)`에서 `by`를 잃으면 `topic` 라벨 자체가 사라진다. `labels`에 틀을 적어 두면 그때 빈 문자열이 조용히 붙어 '토픽 없는 경보'가 된다. `by (topic)`과 `$labels.topic`을 함께 보는 `alert-check`가 그 어긋남을 잡는다.
- 경보 인스턴스의 이름은 계속 `inv_ingest_lag_high`다. Alertmanager는 라벨 집합으로 인스턴스를 구분하므로 토픽마다 별도 경보로 센다. Alertmanager의 SEV3 경로 묶기 기준은 `[kind, severity]`라 여러 토픽이 한 Slack 알림에 묶일 수 있다. 그래도 Slack 문구는 `.Alerts`를 돌며 경보마다 `summary`를 찍으므로 토픽 이름은 알림 안에 남는다. 토픽별로 따로 알림을 보내야 하면 `group_by`에 `topic`을 더하는 별도 결정이 필요하고, 이 묶음은 하지 않는다.

### 3.3 모르는 토픽

규칙 안에 `topic=~"trade\\.orders|…"` 같은 알려진 목록 거르개를 두지 않는다. `inv.inv_ingest_progress`에 남은 토픽 이름이 `INV_TOPICS` 밖이어도 300초를 넘으면 그 이름으로 경보가 울린다.

- 까닭: 목록을 규칙에 복사하면 `INV_TOPICS`가 바뀔 때 코드와 규칙이 갈라지고, 모르는 토픽의 적재 지연을 조용히 숨긴다. 모르는 토픽은 생산자·설정 실수의 신호라 숨기지 않는 편이 낫다.
- `topic`이 사용자 입력이나 주문 ID 같은 동적 값이 되면 이 결정을 되돌린다(ADR-0440 '되돌릴 조건').

### 3.4 하지 않는 것

- `partition` 라벨과 파티션 단위 경보는 T4 그대로다(실제 MSK 파티션 수·경보 예산을 보는 배포 결정, `docs/review/plans/F-04-10.md` §14.5).
- `inv_ingest_lag_seconds`의 정의·질의·게이지 이름은 바꾸지 않는다. 토픽 라벨은 이미 있다.
- `alert-check.yaml`(긁기 간격·시험 예외)과 `tools/ci/alert-check.mjs`(허용 라벨을 정본에서 읽는 도구)는 바꾸지 않는다.
- Alertmanager `group_by`·문구 틀은 바꾸지 않는다.

## 4. 바꿀 파일

| 파일 | 담당 | 내용 | 커밋 |
| --- | --- | --- | --- |
| `docs/review/plans/F-04-10-topic.md` | plan | 이 계획 | 계획 |
| `docs/adr/0440-inv-ingest-lag-topic-label-alert.md` | plan | 새 ADR(식 모양·`topic` 허용 근거·모르는 토픽) | 계획 |
| `docs/observability.md` §8 | plan | `topic`을 허용 라벨에 더하고 `INV_TOPICS` 고정 목록·비사용자 데이터 근거를 적는다 | 계획 |
| `docs/features/forensic-replay.md` 868줄 | plan | 운영 확인 표를 토픽별 경보로 고친다 | 계획 |
| `docs/verification.md` V-T52 ⑬ | plan | 판정 기준을 토픽별로 고친다 | 계획 |
| `deploy/platform/observability/alerts/ops-100.yaml` | impl | `inv_ingest_lag_high` 식·주석만 고친다 | 구현 |
| `deploy/platform/observability/test/ops-100.test.yaml` | test | V-T52 ⑬-1a~1f를 토픽별로 고치고 더한다 | 시험 |
| `tools/ci/alert-rules.test.mjs` | test | V-T52 ⑪ `RULES`·`LEAKY`·`by` 단언을 토픽 허용에 맞춘다 | 시험 |
| `tools/ci/alert-check.test.mjs` | test | V-T54 ②에 `topic` 허용·`partition` 거절 사례를 더한다 | 시험 |

- `docs/BUILD_ORDER.md`, `docs/review/ledger/*`, `docs/PROGRESS.md`, 기록(`docs/review/records*`)은 이 묶음에서 고치지 않는다. 기록 담당이 구현 뒤에 F-04-10 행의 '남은 것'과 장부를 맞춘다.
- `services/inv-ingest` 제품 코드, `deploy/platform/observability/alert-check.yaml`, `tools/ci/alert-check.mjs`는 바뀌지 않는다.

## 5. 시험 계획 (V-T52 ⑬)

`deploy/platform/observability/test/ops-100.test.yaml`의 V-T52 ⑬-1 묶음을 다음으로 바꾼다. 입력 간격 15초·평가 30초는 그대로다.

| 시험 이름 | 입력 | 기대 |
| --- | --- | --- |
| `V-T52 ⑬-1a 지연이 299·300초이면 회차가 있어도 울리지 않는다` | `trade.orders` 299, `trade.payments` 300, `admission_target` 있음 | `ALERTS{alertname=~"inv_ingest_lag_high",alertstate="firing"}`가 빈 값 |
| `V-T52 ⑬-1b 한 토픽만 301초이면 그 토픽 경보 하나가 운다` | `trade.orders` 299, `trade.payments` 301, 회차 있음 | `topic="trade.payments"` 경보 하나, `kind="hygiene"`·`severity="sev3"`, 값 1. `trade.orders` 경보 없음 |
| `V-T52 ⑬-1c 토픽 둘 다 301초이면 토픽마다 경보가 운다` | 두 토픽 301, 회차 있음 | `topic="trade.orders"`·`topic="trade.payments"` 경보 둘, 각 값 1 |
| `V-T52 ⑬-1d 301초여도 진행 중인 회차가 없으면 울리지 않는다` | `trade.orders` 301, `admission_target` 없음 | 빈 값 |
| `V-T52 ⑬-1e 같은 토픽을 내는 파드가 둘이면 가장 밀린 값 하나로 경보 하나다` | `trade.orders` 파드 0 301, 파드 1 299, 회차 있음 | `topic="trade.orders"` 경보 하나. `pod`·`namespace` 라벨 없음 |
| `V-T52 ⑬-1f 모르는 토픽도 301초이면 그 이름으로 운다` | `topic="trade.unknown"` 301, 회차 있음 | `topic="trade.unknown"` 경보 하나. 알려진 목록 거르개가 없음을 보인다 |
| `V-T52 ⑬-2 날짜 없음이 계속 늘면 5분 지속 뒤에만 SEV3이다` | 기존 `inv_event_date_missing_total` 0+1x60 | 기존과 같다(4분 없음, 5분30초부터 있음) |

- `ALERTS` 기대 라벨은 `alertname`·`alertstate`·`kind`·`severity`·`topic`만이다. `namespace`·`pod`·`instance`가 붙으면 promtool의 라벨 대조에서 실패해야 한다.
- 경계는 299·300·301초를 모두 넣는다. `> 300`이라 300은 울리지 않는다.
- `admission_target`은 값이 아니라 존재로 본다. `count`가 1 이상이면 회차가 있는 것이다. 값 0짜리 시계열을 더 넣을 필요는 없다(정본의 '있는 동안'과 같은 뜻).
- ⑬-1f는 '모르는 토픽을 거절'이 아니라 '거절하지 않고 그대로 알린다'는 이 계획의 결정을 고정한다. 알려진 목록을 식에 복사하지 않았는지는 아래 정적 시험이 함께 본다.

### 5.1 정적 시험

`tools/ci/alert-rules.test.mjs`(V-T52 ⑪):

- `RULES` 표의 `inv_ingest_lag_high` 기대 조각을 `max by (topic)`·`inv_ingest_lag_seconds`·`> 300`·`admission_target`으로 바꾼다.
- `LEAKY`에서 `topic`을 빼고, `by`/`without` 이름 검사에서 `topic`은 `inv_ingest_lag_high`에만 허용한다. `label`·`reason`·`pod`·`namespace`·`instance`·`job`은 다섯 경보 모두에서 계속 막는다.
- '적재 지연 경보 식에 `by` 절이 있다'를 실패로 보던 단언을 뒤집어 `max by (topic)`을 요구하고, `topic=~` 목록 거르개가 없음을 단언한다.
- `summary`·`description`이 `{{ $labels.topic }}`을 읽는지 단언한다.

`tools/ci/alert-check.test.mjs`(V-T54 ②):

- 통과 사례: `max by (topic) (inv_ingest_lag_seconds) > 300` 식과 `{{ $labels.topic }}` 주석이 `alert-check`를 통과한다(§8에 `topic`이 있다는 증명).
- 막힘 사례: 같은 식을 `max by (partition) (...)`으로 바꾸면 `partition`이 허용 목록 밖이라 막힌다. `topic` 하나만 열렸고 허용 목록이 무제한이 아님을 보인다.
- 이 시험은 계획 커밋의 §8 변경 때문에 기준 트리에서도 통과할 수 있다(빨간 시험이 아님). 규칙 쪽 빨강은 `alert-rules.test.mjs`와 V-T52 ⑬가 만든다.

## 실패 확인

시험 담당 `opencode-f0410-topic-test`가 2026-12-05T21:40+09:00부터 기준 트리 `2a0b20002`(규칙 YAML은 아직 옛 모양)에서 돌린 결과다. 출력은 붙여 넣지 않는다.

| 명령 | 결과 | 까닭 |
| --- | --- | --- |
| `node --test tools/ci/alert-rules.test.mjs` | 시험 8개: 통과 6·실패 2 | `inv_ingest_lag_high` 식이 아직 `max(inv_ingest_lag_seconds)`라 `max by (topic)` 조각 검사(계획 §5.1)와 `max by (topic)`·`$labels.topic` 단언이 실패했다. 예상한 두 실패다. |
| `node --test tools/ci/alert-check.test.mjs` | 시험 12개: 통과 12·실패 0 | V-T54 ②에 더한 `by (topic)` 통과 사례와 `by (partition)` 막힘 사례가 모두 통과했다. 계획 커밋이 `docs/observability.md` §8에 `topic`을 더해 둔 덕분이며, 계획 §5.1대로 이 파일은 이 묶음의 빨간 시험이 아니다. |
| `node tools/ci/alert-check.mjs` | 끝 코드 0, 규칙 파일 15개(묶음 28개·경보 90개)·규칙 시험 파일 10개 통과 | 옛 규칙에는 `by` 절이 없어 새 허용 라벨 검사에 걸리지 않는다. |
| `python -I -X utf8 tools/doc-check/check_all.py` | 오류 0·경고 13, 통과 | 경고는 이 묶음 밖(예정 문서·openapi 응답 설명·mermaid 생략)이다. |
| `node tools/ci/prom-rules.mjs test` | 돌리지 못함 | Docker 데몬이 없다(`docker info`가 `npipe:////./pipe/dockerDesktopLinuxEngine` 연결 실패). `PEAKET_PROMTOOL`도 없고 `promtool`도 PATH에 없다. 이 역할에서는 Docker·kind·k6를 돌리지 않는다. |

- V-T52 ⑬의 promtool 실행 확인은 남았다. 옛 식 `max(inv_ingest_lag_seconds)`는 `topic` 라벨 없는 경보 하나를 내므로 ⑬-1b·1e·1f는 기대 표본의 `topic="…"`과, ⑬-1c는 경보 수(하나 대 둘)에서 어긋나 실패할 것으로 본다. ⑬-1a·1d·⑬-2는 옛 식에서도 통과할 것으로 본다. Docker가 있는 곳에서 시험 리뷰나 구현 담당이 `node tools/ci/prom-rules.mjs test`로 이 실패를 먼저 확인해야 한다.
- ⑬ YAML은 `yaml` 파서로 읽어 시험 묶음 9개(1a~1f와 ⑬-2 셋)가 모두 파싱되는 것까지만 확인했다. 예상 밖 실패는 없었고, 정본·계획과 어긋난 곳도 없어 `## 시험 이의`는 비워 둔다.

## 시험 이의

아직 없음. 시험 담당이 시험을 쓰다 정본·계획과 어긋난 곳을 찾으면 여기에 적고 그 항목을 멈춘다.

## 리뷰

`opencode-f0410-topic-review`가 시험 커밋 `0627ebb8c`를 정본·계획·ADR-0440과 대조했다(2026-12-05). 높음 0, 중간 0, 낮음 0.

- V-T52 ⑬-1b·1c·1e·1f가 `topic` 라벨과 토픽별 경보 수를 정확히 단언하고, ⑬-1e는 `pod`·`namespace`가 새지 않는지 본다. ⑬-1a는 300초 경계, ⑬-1d는 `admission_target` 없음, ⑬-2는 기존 5분 지속을 지킨다.
- `alert-rules.test.mjs`는 `max by (topic)`·`$labels.topic`·`topic=~` 없음·`topic`은 `inv_ingest_lag_high`에만 허용을 단언하고, `label`·`reason`·`pod`·`namespace`는 계속 막는다. `alert-check.test.mjs`는 `by (topic)` 통과와 `by (partition)` 거절을 실제 읽기 방식(`docs/observability.md` §8)과 맞게 본다.
- 시험은 `labels`에 `topic`을 또 적었는지 같은 구현 세부를 고정하지 않고, 정본(토픽별 경보·300초·회차 존재)만 본다.
- 기준 트리 실패는 `alert-rules` 2/8(옛 `max(...)` 식)이고, `alert-check` 12/12는 이미 `topic` 허용 라벨이 계획 커밋에 들어와 통과한다. V-T52 ⑬의 promtool 실행은 Docker가 없어 하지 못했다. 구현 게이트에서 Docker 잠금을 잡고 `prom-rules`를 먼저 돌려 ⑬-1b·1c·1e·1f를 확인한 뒤 구현을 마친다.
- ⑬-1b의 "`trade.orders` 경보 없음"을 별도 `ALERTS{...topic="trade.orders"}` 빈 결과로 명시한 것은 계획 표의 뜻을 그대로 옮긴 것이다. 시험 이의 없음.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | opencode-f0410-topic-plan | deepseek-v4.1-flash | 2026-12-05T21:30+09:00 | 2026-12-05T21:55+09:00 |
| test | opencode-f0410-topic-test | deepseek-v4.1-flash | 2026-12-05T21:40+09:00 | 2026-12-05T21:55+09:00 |
| review | opencode-f0410-topic-review | deepseek-v4.1-flash | 2026-12-05T21:55+09:00 | 2026-12-05T22:05+09:00 |
| impl | opencode-f0410-topic-impl | deepseek-v4.1-flash | 2026-12-05T22:05+09:00 | 2026-12-05T22:30+09:00 |

- 이 묶음의 역할은 plan·test·review·impl 넷이다(verify·record 없음). test·review·impl 담당은 자기 커밋에서 이 표에 자기 행을 더한다.
- `Batch-Order: test-first`라 시험 커밋이 구현 커밋보다 앞이고, 시험 리뷰가 시험을 고정한 뒤 구현이 시작한다. 구현 담당은 시험 파일을 고치지 않는다.

## 열린 질문(감독 결정)

1. **ADR 번호(확정)**: 0440을 쓴다. 0438은 F-06-1-wallet, 0439는 F-01-12-local이 이미 쓰고 있어 비켜 갔다. `docs/lanes/coord.md`의 번호 나누기와 대조했고, 파일 이름·본문·참조를 0440으로 맞췄다. W2-ALERTS 계획이 이 몫에 적어 둔 0433은 그 뒤 KOPIS 일일 보고가 썼다.
2. **토픽별 경보로 가는 결정**: 2026-12-05 감독 결정은 W2-ALERTS에서 '토픽 라벨 없이 하나'를 유지하고 토픽 라벨은 남기는 것이었다. 이 묶음은 그 남은 몫을 닫는 것이 맞는가? 아니라면 이 계획을 멈추고 W2-ALERTS의 결정을 따른다.
3. **Alertmanager 묶기**: SEV3 경로가 `[kind, severity]`로 묶어 여러 토픽 경보가 한 Slack 알림에 올 수 있다. 토픽별로 따로 알림을 보내야 하면 `group_by`에 `topic`을 더하는 별도 결정이 필요하다. 이 묶음은 문구의 `summary`로 토픽을 남기는 데서 멈춘다.
4. **모르는 토픽**: 이 계획은 '숨기지 않고 그대로 알린다'를 골랐다. 모르는 토픽을 조용히 버리는 쪽을 원하면 식에 목록 거르개를 넣어야 하고, 그때는 `INV_TOPICS`와 규칙의 동기화 방법을 먼저 정해야 한다.
5. **카디널리티**: 지금 토픽은 열 개다. 토픽 목록이 크게 늘거나 동적 값이 되면 §8의 `topic` 허용을 다시 본다. `partition`은 T4까지 넣지 않는다.
6. **BUILD_ORDER·장부**: F-04-10 행의 '막힘: alert-check.yaml 허용 라벨' 설명은 낡았고(허용 라벨은 `docs/observability.md` §8에서 읽는다), '남은 것'도 이 묶음이 닫는다. 기록 담당이 구현 뒤에 행과 장부를 맞춘다. 이 계획 커밋은 그 파일들을 고치지 않는다.

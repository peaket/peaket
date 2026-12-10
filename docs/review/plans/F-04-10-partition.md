# F-04-10-partition 계획 — 조사 적재 지연 파티션 경보 (LCH-240 꼬리)

- **무엇**: F-04-10 행의 남은 T1 가운데 `inv_ingest_lag_seconds`의 **파티션 단위** 경보를 닫는다. 토픽 경보(R-915, ADR-0440)는 그대로 두고, 같은 지표에 `partition` 라벨을 더해 어느 파티션이 10분 넘게 밀리는지 SEV3로 지목한다. 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **등급·차례**: B. 시험 먼저. 계획 → 시험(기준 트리 실패 확인) → 시험 리뷰 → 구현 → 기록. 구현 리뷰·검증 없음(ADR-0372, B).
- **바탕**: `D:/ticketpass/.claude/worktrees/lane-f-0410-partition`, 가지 `feature/lane-lch-F-04-10-partition`, 기준 `44256cd33`. 열차: **다음다음 열차**. 기록 **R-1005**. 이 계획 커밋은 이 파일만 고친다(감독 제한).

## 1. 정본 근거

| 무엇 | 정본 | 쓰는 부분 |
| --- | --- | --- |
| 규칙·검사 | `docs/observability.md` §5 '경보 규칙 검사', §8 '메트릭 카디널리티 규칙' | `deploy/platform/observability/alerts/ops-100.yaml`의 `ops-100-investigation`. `alert-check.mjs`가 허용 라벨을 §8 줄에서 읽는다 |
| 운영 확인·판정 | `docs/features/forensic-replay.md` '조사용 기록이 늦지 않게 쌓인다', `docs/verification.md` V-T52 ⑬ | 온세일 윈도우(`admission_target`) 안 5분(300초) 넘음, SEV3. 지금은 토픽마다, 파티션은 이 계획이 더한다 |
| 지표 | `services/inv-ingest/src/main.ts` 72·110~114, `src/sink.ts` 82~87, `src/worker.ts` 15~20 | 진행 표는 `(topic, partition, event_id)` 행을 쓴다. 게이지는 지금 `topic`만 낸다 |
| 범위 | BUILD_ORDER F-04-10 행, `docs/review/plans/F-04-10.md` §14.5, ADR-0440 결정 3 | §14.5의 '파티션 단위 + 10분 지속' 예시를 이 묶음이 T1으로 당긴다(감독 지시) |

## 2. 지금 상태

- **규칙**: `inv_ingest_lag_high` = `max by (topic) (inv_ingest_lag_seconds) > 300 and on() (count(admission_target) > 0)`, `for: 0m`, sev3·hygiene. 토픽까지만 알린다.
- **지표**: 게이지 `labelNames`가 `['topic']`, 질의가 `GROUP BY topic`이다. 진행 표에는 `partition`이 있고 싱크가 `batch.partition`을 쓴다. **제품 코드를 고쳐야 `partition`이 나온다.**
- **정본 라벨**: §8에 `partition`이 없어 `by (topic, partition)`·`$labels.partition`을 `alert-check`가 막는다.
- **시험**: `ops-100.test.yaml` V-T52 ⑬-1a~1f(토픽), 실행기 이름 '토픽 라벨 없이'는 낡았다. `alert-rules.test.mjs`는 경보 47개를 단언하고 `alert-check.test.mjs`는 `by (partition)`을 막힘 사례로 쓴다.
- **BUILD_ORDER**: 행은 파티션 단위를 T4로, 2026-12-04 다시 나눔 줄은 '선택'으로 적는다. 이 계획은 행을 고치지 않고 기록 담당이 R-1005에서 T1/T4 표기를 맞춘다.
- **지표 가용성**: `inv-ingest`가 배포돼야 지표가 있다(감독에게 3).

## 3. 결정

### 3.1 지표 — 토픽·파티션마다 표본

`services/inv-ingest/src/lag.ts`(새 순수 함수)에 `lagSamples(rows, now)`를 두고 `main.ts`가 게이지에 넣는다.

```ts
const lag = new Gauge({ name: 'inv_ingest_lag_seconds', labelNames: ['topic', 'partition'], … });
const rows = await reader.rows(`SELECT topic, toString(partition) AS partition,
  toUnixTimestamp64Milli(max(ingested_at)) AS at_ms
  FROM inv.inv_ingest_progress GROUP BY topic, partition`);
for (const s of lagSamples(rows, Date.now())) lag.set({ topic: s.topic, partition: s.partition }, s.seconds);
```

- 값 뜻은 그대로다: 그 `(topic, partition)`의 가장 늦은 `ingested_at`과 지금 시각의 차(초). 미래 시각은 0으로 자른다.
- `partition`은 십진 문자열이고 값은 Kafka 파티션 번호뿐이다. 진행 표에 행이 없는 파티션은 표본이 없다(지금 토픽 단위와 같은 한계).
- 기존 `max by (topic)` 경보는 `partition`을 지우므로 그대로 동작한다.

### 3.2 경보 — 이름·심각도·임계·창

- 이름 `inv_ingest_lag_partition_high`, 식 `max by (topic, partition) (inv_ingest_lag_seconds) > 300 and on() (count(admission_target) > 0)`, `for: 10m`, `severity: sev3`, `kind: hygiene`.
- `summary`는 `{{ $labels.topic }}`·`{{ $labels.partition }}`을, `description`은 두 라벨과 '10분 지속은 [가정]'을 담는다. `runbook_url`·`dashboard_url`은 토픽 경보와 같다.
- 임계 `> 300`은 정본 그대로, `for: 10m`은 F-04-10 §14.5 예시를 따른 **[가정]**이다. 토픽 경보(0m)가 먼저 울리고 같은 파티션이 10분 넘게 이어지면 이 경보가 파티션을 지목한다(리밸런스 직후의 짧은 밀림은 따로 울리지 않는다).
- `labels`에 `topic`·`partition`을 또 적지 않는다. 식이 낸 라벨이 경보 라벨로 간다. `count(admission_target)`에는 `by`를 두지 않고 `on()`이 왼쪽과 맞는다. Alertmanager `group_by`는 그대로이며 `summary`가 토픽·파티션을 남긴다.
- 토픽 경보의 이름·식·`for: 0m`·주석은 바꾸지 않는다.

### 3.3 `partition` 허용 라벨과 정본 글

- `docs/observability.md` §8 허용 라벨 줄에 `partition`(Kafka 파티션 번호. `topic`과 함께 쓰고 MSK 파티션 수만큼만 늘어난다)을 더한다.
- 새 ADR(번호 0450, 구현 때 최댓값을 다시 본다)로 ADR-0440 결정 3의 '`partition`은 더하지 않는다·T4'를 바꾼다.
- 같은 구현 커밋에서 `docs/observability.md` §5 '경보 다섯'을 '여섯'으로, `docs/features/forensic-replay.md` 운영 확인 표와 `docs/verification.md` V-T52 ⑬에 파티션 경보를 더한다.
- 계획 커밋은 정본을 못 고친다(감독 제한). 시험은 §3으로 단언하고 구현이 정본·ADR을 옮긴다.

### 3.4 하지 않는 것

- 토픽 경보와 V-T52 ⑬-1a~1f의 뜻(300초·회차 존재·토픽별)은 그대로다.
- `absent()`, Alertmanager `group_by`·문구, 대시보드(이 지표를 읽는 패널 없음), `alert-check.yaml`은 바꾸지 않는다.
- 실제 MSK·S3·IAM·1,000만 행, 모르는 JSON 칸(소유자)은 T4·소유자 몫 그대로다.

## 4. 바꿀 파일

| 파일 | 담당 | 내용 | 커밋 |
| --- | --- | --- | --- |
| `tools/ci/alert-rules.test.mjs` | test | `F0410P ①-1` 정적 단언, `F0410P ③` 48개·이름·라벨 범위 | 시험 |
| `tools/ci/alert-check.test.mjs` | test | `F0410P ③` `by (topic, partition)` 통과, 막힘을 `account_id`로, `by (topic)` 회귀 | 시험 |
| `deploy/platform/observability/test/ops-100.test.yaml` | test | `F0410P ②-1~④` 합성 시계열 | 시험 |
| `deploy/platform/observability/test/ops-100.test.mjs` | test | `F0410P ②` 실행기, V-T52 ⑬-1 이름 | 시험 |
| `services/inv-ingest/test/lag.test.ts` | test | `F0410P ①-2` 표본 계약(새 파일) | 시험 |
| `deploy/platform/observability/alerts/ops-100.yaml` | impl | 새 경보 하나 | 구현 |
| `services/inv-ingest/src/lag.ts` | impl | `lagSamples`(새 파일) | 구현 |
| `services/inv-ingest/src/main.ts` | impl | 게이지 라벨·`GROUP BY topic, partition` | 구현 |
| `docs/observability.md` §5·§8, `docs/features/forensic-replay.md` 운영 확인 표, `docs/verification.md` V-T52 ⑬ | impl | `partition` 허용·경보 여섯·파티션 판정 | 구현 |
| 새 ADR(0450) | impl | ADR-0440 결정 3을 바꿈 | 구현 |
| PROGRESS·BUILD_ORDER·lanes·consistency-review·00-summary | record | R-1005·행 T1/T4 정리 | 기록 |

## 5. 시험 계획

### F0410P ① 정적 규칙·지표 계약

- **①-1** `alert-rules.test.mjs`: `OPS_ALERTS`에 새 경보(sev3·hygiene·`10m`·`max by (topic, partition)`·`> 300`·`admission_target`)를 더하고 차례·경보 47→48·`$labels` 두 라벨·거르개 없음·`by` 이름 허용 범위(`topic`은 두 적재 경보, `partition`은 새 경보만; `label`·`reason`·`pod`·`namespace`·`instance`·`job`은 계속 막음)를 본다.
- **①-2** `services/inv-ingest/test/lag.test.ts`: `lagSamples`가 `(topic, partition)`마다 표본 하나를 내고, 같은 토픽의 다른 파티션·다른 토픽의 같은 파티션을 섞지 않으며, `partition`이 문자열이고, 미래 시각은 0, 빈 입력은 빈 배열임을 단언한다.

### F0410P ② 합성 시계열(promtool, Docker)

`ops-100.test.yaml`에 `F0410P ②` 묶음을 넣고 `ops-100.test.mjs`가 `runGroups('F0410P ②')`로 돌린다. 입력 15초·평가 30초는 그대로다.

| 시험 | 입력 | 기대 |
| --- | --- | --- |
| `F0410P ②-1` 300초 넘은 채 10분 이어지면 그 파티션만 | `trade.orders` 파티션 0: 파드 0=301, 파드 1=299, 파티션 1=299, 회차 있음 | 9분 30초 없음. 10분에 `topic="trade.orders",partition="0"` 하나(값 1). 파티션 1 없음 |
| `F0410P ②-2` 토픽이 달라도 파티션 번호가 같으면 안 섞는다 | `trade.orders`·`trade.payments` 모두 파티션 0, 하나만 301, 회차 있음 | 301인 `(topic, partition)` 하나만. 교차곱 없음 |
| `F0410P ②-3` 300초는 울리지 않고 301초만 | 같은 토픽 파티션 0=300, 파티션 1=301, 회차 있음 | 10분에 파티션 1만(값 1) |
| `F0410P ②-4` 회차가 없으면 10분이어도 안 운다 | 파티션 0=301, `admission_target` 없음 | 11분에 빈 값 |

- 기대 라벨은 `alertname`·`alertstate`·`kind`·`severity`·`topic`·`partition`만이다. `pod`·`namespace`·`instance`가 새면 promtool 라벨 대조에서 실패해야 한다. 기존 V-T52 ⑬-1a~1f는 그대로 통과해야 한다(새 규칙이 `partition=""`로 더 울려도 조회 식이 `alertname="inv_ingest_lag_high"`라 섞이지 않는다).

### F0410P ③ alert-check·회귀

- `alert-check.test.mjs`: `max by (topic, partition) … > 300`과 `{{ $labels.partition }}`이 통과한다(§8에 `partition`이 있다는 증명). 기존 `by (topic)` 통과는 그대로 두고, 막힘은 `by (account_id)`로 바꿔 허용 목록이 무제한이 아님을 유지한다.
- `node tools/ci/alert-check.mjs`가 19파일·39묶음·138경보로 끝 코드 0이고, `node --test "deploy/platform/observability/test/*.test.mjs"`(promtool 포함)와 `node --test tools/ci/alert-rules.test.mjs`가 통과한다.

### 기준 트리 실패(예상)

시험 커밋 직후 ①-1·①-2·②·③가 실패하고 기존 V-T52 ①~⑫·⑬-2는 통과해야 한다. 실제 명령·시험 수는 시험 담당이 `## 실패 확인`에 적는다.

### 게이트

`alert-check`·`prom-rules check/test`(Docker)·`deploy/platform/observability/test/*.test.mjs`·`inv-ingest test`/`typecheck`·`doc-check`·`ledger --batch F-04-10 --require`·`release-scope --check`·`records --check`.

## 실패 확인

시험 담당이 시험 커밋 직전 기준 트리(구현 없음)에서 돌린 결과다(2026-12-10 23:0x KST). 새 시험은 실패하고 기존 시험은 통과해야 한다.

| 명령 | 시험 수 | 실패 | 까닭 한 줄 |
| --- | --- | --- | --- |
| `node --test tools/ci/alert-rules.test.mjs` | 21 | 5 | `ops-100-investigation`에 `inv_ingest_lag_partition_high`가 없어 `V-T52 ⑪`(경보 48개·이름 집합·조사 경보 여섯)·`OPS-140-S3-A4`(경보 수 48)·`F0410P ①-1`이 실패한다. 나머지 16개는 통과한다 |
| `node --test tools/ci/alert-check.test.mjs` | 13 | 2 | `vt54_topic_partition_by`가 §8 허용 라벨에 `partition`이 없어 `by (…)`·`$labels.partition`으로 막히고(막음 2줄), `F0410P ③`은 전역 경보가 137개라 138개 단언이 실패한다. 나머지 11개는 통과한다 |
| `corepack pnpm --filter @peaket/inv-ingest test test/lag.test.ts` | 0(시험 파일 1) | 1 | `src/lag.ts`가 없어 `Cannot find module '../src/lag.js'`로 시험 파일이 뜨지 못한다 |
| `node --test deploy/platform/observability/test/ops-100.test.mjs`(Docker, promtool) | 24 | 1 | `F0410P ②`만 실패한다. 그 묶음 넷 가운데 `②-1`·`②-2`·`②-3`이 새 경보가 없어 기대 표본과 다르고, `②-4`(회차 없음)는 빈 값이라 통과한다. 나머지 23개는 통과한다 |
| `node tools/ci/alert-check.mjs`(기준 트리) | — | 0 | 경보 137개로 아직 통과한다(구현이 138개가 되면 `F0410P ③`가 초록불) |

- **시험이 제대로 실패하는지 확인(test-the-test)**: 임시로 `ops-100.yaml`에 계획 §3.2의 규칙과 `docs/observability.md` §8의 `partition`을 넣은 트리에서 `alert-rules`+`alert-check` **34/34**와 `ops-100.test.mjs` **24/24**(promtool)가 통과하는 것을 확인한 뒤 두 파일을 되돌렸다. 임시 `lagSamples` 구현에서는 `lag.test.ts` **4/4**와 `@peaket/inv-ingest` typecheck가 통과했고, 임시 파일은 지웠다. 즉 실패는 규칙·허용 라벨·함수가 없어서이고, 구현이 계획대로 들어오면 초록불이 된다.
- `node --check tools/ci/alert-rules.test.mjs`·`tools/ci/alert-check.test.mjs`·`deploy/platform/observability/test/ops-100.test.mjs`는 셋 다 0으로 끝났고, `ops-100.test.yaml`은 `yaml` 파서로 읽어 `F0410P ②` 묶음 넷을 확인했다.
- `python -X utf8 tools/doc-check/check_all.py`는 오류 0·경고 26이다(계획 문서만 더한 기준선과 같다). 뿌리 `corepack pnpm lint`도 0이다.

## 시험 이의

아직 없음.

## 시험 결과

- 구현 위(`D:/ticketpass/.claude/worktrees/lane-f-0410-partition`, 머리 `aefbe6df5` + 이 구현, 2026-12-10 23:51~2026-12-11 00:02 KST)에서 계획 §5의 게이트를 모두 돌렸다.
- `node --test tools/ci/alert-rules.test.mjs` → **21/21 통과**(실패 0). 새 경보 `inv_ingest_lag_partition_high`(sev3·hygiene·10m·`max by (topic, partition)`·`> 300`·`admission_target`)와 경보 48개·조사 경보 여섯·`topic`/`partition` 허용 범위·토픽 경보 불변을 단언한다. `F0410P ①-1` 초록불.
- `node --test tools/ci/alert-check.test.mjs` → **13/13 통과**(실패 0). `by (topic, partition)`·`$labels.partition`이 §8 허용 라벨로 통과하고, `by (topic, partition, account_id)`는 막히며, `F0410P ③` 전역 138경보가 초록불이다.
- `corepack pnpm --filter @peaket/inv-ingest test test/lag.test.ts` → **4/4 통과**(시험 파일 1). `lagSamples`가 (topic, partition)마다 표본 하나를 내고, 같은 토픽의 다른 파티션·다른 토픽의 같은 파티션 번호를 섞지 않으며, `partition`은 문자열이고 미래 시각은 0, 빈 입력은 빈 배열이다.
- `node --test deploy/platform/observability/test/ops-100.test.mjs`(Docker promtool, 잠금 자리 `docker`, 갈래 이름 `lane-f-0410-partition`) → **24/24 통과**(실패 0). `F0410P ②-1~④`가 9분 30초 없음·10분 발생, 300초 경계, 토픽·파티션 비혼합, 회차 없음(빈 값)을 본다. 끝나고 잠금을 놓았고 `prom-rules-*` 컨테이너도 남지 않았다.
- `node tools/ci/alert-check.mjs` → 규칙 파일 19개(묶음 39개, **경보 138개**)·규칙 시험 파일 14개 통과, 끝 코드 0.
- `corepack pnpm --filter @peaket/inv-ingest typecheck` 0, `corepack pnpm lint` 0, `python -X utf8 tools/doc-check/check_all.py` 오류 0·경고 26(기준선과 같다), `node tools/ci/records.mjs --check` 통과, `node tools/ci/ledger.mjs --batch F-04-10 --require` 통과, `node tools/ci/release-scope.mjs --check` 통과.
- **구현 결함: 없음.** 계획 §4와 다르게 쓴 곳: ADR 번호는 구현 직전 최댓값이 0449라 계획대로 `0450`을 썼다(계획 §3.3의 '구현 때 최댓값을 다시 본다' 확인). `services/inv-ingest/src/lag.ts`의 `lagSamples`는 같은 (topic, partition) 행이 두 번 와도 늦은 쪽 하나만 표본으로 내고, 숫자가 아닌 `at_ms`는 건너뛰어 게이지에 NaN을 넣지 않는다(정본 값 뜻은 그대로).
- 바꾼 파일: `services/inv-ingest/src/lag.ts`(새 파일)·`src/main.ts`, `deploy/platform/observability/alerts/ops-100.yaml`, `docs/observability.md` §5·§8, `docs/features/forensic-replay.md` 운영 확인 표, `docs/verification.md` V-T52 ⑬, `docs/adr/0450-inv-ingest-lag-partition-label-alert.md`(새 파일). 시험 파일은 고치지 않았다(스테이징 전 `git diff --cached --name-only`로 확인).

## 리뷰

### 시험 리뷰(ses_d9fa637daffej9M2g2iOH7OS7v, 시험 커밋 `9ef8a8d81`, 2026-12-10 23:29~23:50)

**판정: 통과 — 시험 고정(지적 0).** 시험 다섯 파일이 계획 §5의 ①-1·①-2·②·③을 그대로 단언하고, 기준 트리 실패가 계획 `## 실패 확인`과 같다. 제품·규칙은 바뀌지 않았고 `skip`·`only`·`retry`·고정 대기·`as any`도 없다.

- **기준 트리 재확인**: `node --test tools/ci/alert-rules.test.mjs` 21개 가운데 통과 16·실패 5(`V-T52 ⑪` 둘: 경보 이름 집합과 경보마다 새 규칙 하나, `OPS-140-S3-A4` 경보 수 48, 조사 경보 여섯, `F0410P ①-1`), `tools/ci/alert-check.test.mjs` 13개 가운데 통과 11·실패 2(`V-T54 ②`의 `by (topic, partition)` 통과와 `F0410P ③` 138경보), `services/inv-ingest`의 `lag.test.ts`는 `src/lag.js`가 없어 파일 1개가 뜨지 못했고(0개), promtool은 24개 가운데 통과 23·실패 1(`F0410P ②`만. `②-4` 회차 없음은 빈 값이라 통과).
- **①-1**: 새 경보의 이름·sev3·hygiene·`10m`·식(`max by (topic, partition) … > 300 and on() (count(admission_target) > 0)`)·라벨 두 키·`summary`/`description`의 `$labels.topic`·`$labels.partition`·`[가정]`·runbook/dashboard를 정확히 본다. `absent()`와 `topic=~` 거르개를 막고, 토픽 경보의 이름·식·`0m`·라벨·summary가 그대로임을 함께 고정한다. 경보 47→48과 조사 경보 다섯→여섯, `by`의 `topic` 둘·`partition` 하나 허용, `label`·`reason`·`pod`·`namespace`·`instance`·`job` 막음도 그대로다.
- **①-2**: `lagSamples`가 `(topic, partition)`마다 표본 하나를 내고 같은 토픽의 다른 파티션·다른 토픽의 같은 파티션을 섞지 않으며, `partition`이 문자열이고 미래 시각은 0, 빈 입력은 빈 배열임을 단언한다. 표본 차례는 계약으로 묶지 않아 질의 행 차례에 기대지 않는다.
- **②**: `ops-100.test.yaml`의 네 묶음이 300초 경계(300은 안 울리고 301만), 10분 경계(9분 30초 없음·10분 발생), 토픽·파티션 비혼합, 회차 없음(빈 값)을 본다. `②-4`는 규칙이 없어도 통과하는 빈 값 사례라, 계획 §3.2 규칙을 넣은 임시 사본에서 `F0410P ②` 4묶음이 모두 통과하는 것을 직접 확인했다(같은 사본의 시험 파일 14개도 모두 통과). 기대 라벨은 alertname·alertstate·kind·severity·topic·partition뿐이라 pod·namespace가 새면 실패한다.
- **③**: `alert-check --root <임시 사본>`에 규칙과 §8 `partition` 허용 라벨을 넣어 `규칙 파일 19개(묶음 39개, 경보 138개)·규칙 시험 파일 14개 통과`·끝 코드 0을 직접 확인했다. `by (account_id)` 막힘은 허용 목록이 무제한이 아님을 유지하고, `by (topic)` 통과 회귀도 남아 있다.
- **test-the-test**: 계획의 기록(규칙·§8을 임시로 넣은 트리에서 alert-rules+alert-check 34/34, promtool 24/24, 임시 `lagSamples` 4/4와 typecheck)과 기준 실패 까닭이 맞는다. promtool은 시험 담당 기록에 더해 위 임시 사본으로 독립 재현했고, 되돌린 뒤 이 트리에 제품·규칙 변경이 없음을 `git diff`로 확인했다.
- **검사**: `pnpm --filter @peaket/inv-ingest typecheck`는 `src/lag.js`가 없어 `lag.test.ts` 한 줄만 실패한다(구현 몫, 시험 결함 아님). `pnpm lint` 0, `python -X utf8 tools/doc-check/check_all.py` 오류 0·경고 26(이 묶음 몫 없음), `node tools/ci/ledger.mjs --batch F-04-10 --require` 통과(자동 3·빈칸 0).
- **참고(지적 아님)**: `tools/ci/alert-rules.test.mjs` 465·471줄 주석이 아직 '경보 다섯'·'topic은 inv_ingest_lag_high에만'이라고 적혀 새 여섯·두 경보와 어긋난다. 단언(523·528~529줄)은 새 값을 맞게 보므로 시험 고정을 막지 않는다.

## 기록

- **R-1005**(2026-12-11, 기록 담당): F-04-10-partition 구현을 PROGRESS 맨 위 진행 로그에 R-1005로 넣고, 오래된 R-997 줄은 `docs/progress-archive.md` 끝으로 옮겼다(PROGRESS 40,313바이트, 40,960 이하). BUILD_ORDER F-04-10 행에 파티션 경보 T1 완료·토픽 경보(R-915) 불변·남은 T4(실제 MSK/S3/IAM·1,000만 행)와 모르는 JSON 칸(소유자)을 적었고 상태는 `일부 완료` 그대로다. lane6 정리 목록에 닫힘과 남은 것을 적었다. `records.mjs`로 `docs/review/consistency-review.md` R 표와 `docs/00-summary.md` §4 줄을 만들었다.
- **확인**: `alert-rules` 21/21, `alert-check` 13/13(경보 138개), `lag.test.ts` 4/4, promtool 24/24, typecheck·lint·doc-check·`ledger --batch F-04-10 --require`·`release-scope --check`·`roles-check --base 44256cd33 --head HEAD` 통과.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_d9fde8adeffe6Zv4qr7DR92kAY | deepseek-v4.1-flash | 2026-12-10T22:20+09:00 | 2026-12-10T22:55+09:00 |
| test | ses_d9fc78c20ffe4m6yBvt4Uo3Fp7 | deepseek-v4.1-flash | 2026-12-10T22:58+09:00 | 2026-12-10T23:23+09:00 |
| review | ses_d9fa637daffej9M2g2iOH7OS7v | deepseek-v4.1-flash | 2026-12-10T23:29+09:00 | 2026-12-10T23:50+09:00 |
| impl | ses_d9f90c56cffeE0zJi2PVQcs7RT | deepseek-v4.1-flash | 2026-12-10T23:51+09:00 | 2026-12-11T00:02+09:00 |

- 역할은 plan·test·review·impl·record다(구현 리뷰·검증 없음). test·review·impl·record 담당은 자기 커밋에서 이 표에 행을 더한다.

## 감독에게

1. **`partition` 카디널리티**: 값은 Kafka 파티션 번호(작은 정수)뿐이고 사용자 데이터가 아니다. 시계열은 `토픽 10 × 파티션 수 × 파드 수`로 늘고, 경보 인스턴스는 300초를 넘은 `(topic, partition)`만 생긴다. ADR-0440 결정 3은 이를 T4로 미뤘는데 이 묶음은 T1으로 당긴다(감독 지시). §8에 더하지 않으면 멈춘다.
2. **선택 몫의 T1 승격**: BUILD_ORDER F-04-10 행의 2026-12-04 다시 나눔 줄과 ADR-0418은 '파티션 단위는 선택', 남은 것 줄은 T4로 적는다. 이 계획은 감독 지시대로 T1으로 닫고 기록 담당이 R-1005에서 표기를 맞춘다. 선택으로 남기라는 결정이면 멈춘다.
3. **지표 가용성**: `inv-ingest`는 배포 차트가 없고 local·kind에 뜨지 않으며, `PEAKET_INV_READER_CLICKHOUSE_URL`이 없으면 게이지 자체가 없다. 새 경보는 실제 MSK·inv-ingest 배포(T4) 전까지 잠복한다. `absent()`는 지금 항상 울리므로 더하지 않는다. T4 배포 때 absent 여부를 함께 정할지 확인해 달라.

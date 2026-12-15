# 작업 계획: ALERT-rules-test-2026-12-16 — Outbox 경보 시험에 지속 시간 경계와 설명 문구 단언을 더한다

- **묶음**: `ALERT-rules-test-2026-12-16`(기능 F-01-11, OPS-140, 시험만 묶음). `Batch-Kind: test-only`다. 계획 → 시험 → 시험 리뷰로 끝내고 구현 커밋은 없다(`docs/architecture.md` §8.6 '시험만 기능', ADR-0372 T5). `Batch-Grade`·`Batch-Order`는 달지 않는다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/lane18-alert-tests-2026-12-16`, 가지 `feature/lane18-alert-tests-2026-12-16`, 기준 `origin/develop` `858db705a`.
- **정본·근거**: `docs/lanes/lane1-cleanup.md` 419~421행의 TR-01~TR-03(원래 `docs/review/plans/F-01-11-outbox.md`의 시험 리뷰 비차단 참고), `docs/observability.md` §5 'Outbox 릴레이·정리 신호'(239~240·486행), `deploy/platform/observability/alerts/outbox.yaml`, `docs/review/plans/F-01-11-outbox.md` §3·§4·리뷰.
- **말 풀이**: '합성 시계열 시험'은 규칙 파일에 가짜 지표 값을 넣어 promtool로 경보가 울리는지 보는 시험이다. `for`는 경보 조건이 참인 채 유지되어야 하는 지속 시간이고, `eval_time`은 그 시험에서 어느 시점의 경보 상태를 보는지 정하는 값이다.
- **손대지 않는 곳**: 경보 규칙 `deploy/platform/observability/alerts/outbox.yaml`, 도구·제품 코드, `docs/lanes/lane1-cleanup.md`(줄 닫힘은 별도 문서 묶음 `ALERT-rules-test-doc-2026-12-16`), `docs/PROGRESS.md` 같은 기록 문서, 남의 미완 변경.

## 계획

### 1. 목표

TR-01~TR-03을 시험 파일 두 개만 고쳐 처리한다. 경보 규칙의 동작은 그대로 두고, 틀린 구현(`for` 값을 바꾼 구현, 설명 문구를 바꾼 구현)을 시험이 잡도록 단언을 더한다.

### 2. 지금 모습과 원인

- TR-01: `deploy/platform/observability/test/outbox.test.yaml`의 `outbox_relay_no_leader` 시험 둘(서비스별 리더 합 0, 지표 없음)은 `eval_time: 2m`만 본다. 경보 규칙의 `for: 1m`이 `for: 0m`이 되어도 2분 시점에는 발생하므로 동적 시험이 통과한다.
- TR-02: 같은 파일의 파티션 시험은 `outbox_partitions_ahead_low`·`outbox_partitions_overdue`를 `eval_time: 30s`에서만 본다. 규칙의 `for: 0m`이 `for: 30s`가 되어도 30초 시점에는 발생하므로 통과한다.
- TR-03: `tools/ci/alert-rules.test.mjs`의 `OPS-140 Outbox 경보 넷은 …` 시험은 `summary`·`runbook_url`·`dashboard_url`이 비지 않은지만 보고 `description`의 조건 문구는 보지 않는다. 현재 `outbox.yaml`의 description은 경보마다 정본 조건을 글로 적는다(릴레이 지연: `5초`·`1분`, 리더 없음: `0`·`1분`, 미리 만든 파티션: `3 [가정]보다 적다`, 지난 파티션: `0보다 크다`, RB-39 안내). `3일`·`개` 단위는 summary에 있다.
- 세 항목 모두 기준 `858db705a`에서 아직 고쳐지지 않았다.

### 3. 고칠 방향

- TR-01: 리더 없음 시험 둘에 `ALERTS{alertname="outbox_relay_no_leader",alertstate="firing"}`의 `eval_time: 30s`, `exp_samples: []` 기대를 더한다. `for: 0m` 구현이면 30초에 이미 발생해 실패한다.
- TR-02: 파티션 시험에 `outbox_partitions_ahead_low`(service=`purchase-svc`)과 `outbox_partitions_overdue`(service=`payment-svc`)의 `eval_time: 0s` 발생 기대를 더한다. `for: 30s` 구현이면 첫 평가(0초)에 발생하지 않아 실패한다. 기존 30초 기대는 그대로 둔다.
- TR-03: `tools/ci/alert-rules.test.mjs`에 `OPS-140 Outbox 경보 넷의 description은 정본 조건 문구와 RB-39 안내를 적는다` 시험을 더한다. 경보마다 조건 문구(`outbox_relay_lag_high`: `5초`·`1분`·`RB-39`, `outbox_relay_no_leader`: `0`·`1분`·`RB-39`, `outbox_partitions_ahead_low`: `3 [가정]보다 적다`, `outbox_partitions_overdue`: `0보다 크다`·`RB-39`)를 `description`에서 직접 확인하고, 단위(`3일`, `개`)는 `summary`에서 확인한다. 모든 경보의 `runbook_url`이 RB-39를 가리키는 기존 단언은 그대로 둔다.
- 경보 규칙 파일은 바꾸지 않는다. 시험만 묶음의 시험 커밋은 시험 파일과 이 계획 파일만 바꾼다.

### 4. 시험 목록

| ID | 파일 | 지킬 것 | 기준 트리(고침 전)에서 기대 |
| --- | --- | --- | --- |
| TR-01 | `deploy/platform/observability/test/outbox.test.yaml` (고친 리더 시험 둘) | `for: 1m` 전 30초에는 `outbox_relay_no_leader`가 발생하지 않는다(서비스 합 0·지표 없음 둘 다) | 새 단언은 기준 규칙에서 통과. `for: 0m` 틀린 구현에서는 30초 기대가 실패해야 한다 |
| TR-02 | 같은 파일 (고친 파티션 시험) | `for: 0m` 경보 `outbox_partitions_ahead_low`·`outbox_partitions_overdue`는 첫 평가(0초)부터 발생한다 | 새 단언은 기준 규칙에서 통과. `for: 30s` 틀린 구현에서는 0초 기대가 실패해야 한다 |
| TR-03 | `tools/ci/alert-rules.test.mjs` (새 description 시험) | description이 조건 문구와 RB-39 안내를 적고 summary에 단위가 있다 | 새 단언은 기준 규칙에서 통과. description의 조건 문구를 지우거나 바꾼 틀린 구현에서 실패해야 한다 |

- 기존 시험 이름은 바꾸지 않는다.

### 5. 게이트와 명령

모두 `D:/ticketpass/.claude/worktrees/lane18-alert-tests-2026-12-16`에서 돌린다. 이 PC에는 `promtool` 실행 파일이 `C:/Users/ghwnd/AppData/Local/Temp/opencode/prometheus-3.14.0/prometheus-3.14.0.windows-amd64/promtool.exe`에 있고 `PEAKET_PROMTOOL`로 가리켜 쓴다(Docker Desktop은 시작할 수 없다).

1. `node tools/ci/prom-rules.mjs check` — 규칙 파일 23개 통과
2. `node tools/ci/prom-rules.mjs test` — 시험 파일 18개 통과
3. `node --test tools/ci/alert-rules.test.mjs` — 기존 21개 + 새 1개 통과
4. `node tools/ci/alert-check.mjs` — 규칙 파일 23개(묶음 44개, 경보 150개)·규칙 시험 파일 18개 통과
5. `python -X utf8 tools/doc-check/check_all.py` — 오류 0
6. `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` — 이 묶음(시험만)과 뒤의 문서 묶음 통과

### 6. 차례

1. **계획**(이 커밋): 이 파일만. 꼬리말 `Batch-Kind: test-only`.
2. **시험**: 두 시험 파일을 고치고, 틀린 구현 사본으로 실패를 확인해 `## 실패 확인`에 적는다. 시험 커밋은 시험 파일과 이 계획 파일만 바꾼다.
3. **시험 리뷰**(새 세션): 단언·범위·틀린 구현 실패·게이트를 대조해 `## 리뷰`에 적는다.
4. **문서 묶음**(`ALERT-rules-test-doc-2026-12-16`): `docs/lanes/lane1-cleanup.md`의 TR-01~TR-03 줄을 별도 plan → doc → review로 닫는다. 기록 문서(`docs/PROGRESS.md` 등)는 건드리지 않는다.

## 실패 확인

- 시험 담당(`lane18-alert-test-20261216`)이 2026-12-16에 확인했다. Docker Desktop은 시작할 수 없어 `promtool` 3.14.0 실행 파일(`C:/Users/ghwnd/AppData/Local/Temp/opencode/prometheus-3.14.0/prometheus-3.14.0.windows-amd64/promtool.exe`)을 `PEAKET_PROMTOOL`로 가리켜 썼다.
- **고치기 전(갭 확인)**: 규칙 사본을 틀린 구현으로 바꿔 기존 시험을 돌렸다. `outbox_relay_no_leader`의 `for: 1m`을 `for: 0m`으로 바꾼 사본은 `outbox.test.yaml` 4묶음이 모두 통과했다(TR-01). 파티션 두 규칙의 `for: 0m`을 `for: 30s`로 바꾼 사본도 4묶음이 모두 통과했다(TR-02). description의 `5초`·`1분`·`3`·`0`·`RB-39`와 summary의 `3일`을 바꾼 사본 여섯은 `alert-rules.test.mjs`가 21/21 통과였다(TR-03). 모두 임시 사본으로만 돌렸고 저장소의 규칙 파일은 바꾸지 않았다.
- **고친 뒤(현재 규칙)**: `node tools/ci/prom-rules.mjs test --root <outbox 규칙·시험만 복사한 임시 저장소>` → `outbox.test.yaml` 시험 묶음 4개 통과(promtool 3.14.0). `node --test tools/ci/alert-rules.test.mjs` → 22개 통과(새 description 시험 포함). `node tools/ci/alert-check.mjs` → 규칙 파일 23개(묶음 44개, 경보 150개)·규칙 시험 파일 18개 통과. `node tools/ci/prom-rules.mjs check` → 규칙 파일 23개 통과. `python -X utf8 tools/doc-check/check_all.py` → 오류 0·경고 23 통과.
- **틀린 구현(고친 뒤)**: 같은 사본 변형에서 TR-01은 리더 시험 묶음 둘 다 실패(30초 빈 결과), TR-02는 파티션 시험 묶음 하나 실패(0초 기대), TR-03은 여섯 변형 모두 새 description 시험 하나만 실패(22개 중 21 통과·1 실패)했다. 변형은 임시 폴더에만 만들고 지워 저장소에 남기지 않았다.

## 리뷰

### 시험 리뷰

- **일시**: 2026-12-16 (세션 `lane18-alert-review-20261216`, 모델 `deepseek-v4.1-flash`).
- **본 것**: 계획 커밋 `d1f21c78f`와 시험 커밋 `88457256e`의 변경(`deploy/platform/observability/test/outbox.test.yaml`, `tools/ci/alert-rules.test.mjs`, 이 계획 파일), `deploy/platform/observability/alerts/outbox.yaml`, `docs/lanes/lane1-cleanup.md` 419~421행, `docs/review/plans/F-01-11-outbox.md` §4·리뷰, `docs/observability.md` §5 'Outbox 릴레이·정리 신호'를 대조했다. 시험 커밋은 시험 파일 둘과 이 계획 파일의 `## 실패 확인`만 바꿨고 규칙 파일·도구·기록 문서는 바꾸지 않았다.
- **확인**:
  - TR-01: 리더 없음 시험 둘(서비스별 합 0·지표 없음) 모두 `eval_time: 30s`의 `ALERTS{... alertstate="firing"}` 빈 기대를 더했다. `for: 1m` 전 30초에 발생하지 않음을 보고 2분 기대는 그대로다. `for: 0m` 사본에서 두 시험 묶음이 실패함을 확인했다.
  - TR-02: 파티션 경보 둘(`outbox_partitions_ahead_low`·`outbox_partitions_overdue`)에 `eval_time: 0s` 발생 기대를 더했다. `for: 0m`은 첫 평가부터 발생하고 `for: 30s` 사본에서는 0초 기대가 실패함을 확인했다. 30초 기대와 경계(2일/3일, 0개/1개)는 그대로다.
  - TR-03: 기존 시험과 별도로 `OPS-140 Outbox 경보 넷의 description은 정본 조건 문구와 RB-39 안내를 적는다` 시험을 더했다. description에서 `5초`·`1분`·`RB-39`(릴레이 지연), `0인 채`·`1분`·`RB-39`(리더 없음), `3 [가정]보다 적다`(파티션 미리 만들기), `0보다 크다`·`RB-39`(지난 파티션)를 보고, summary에서 `3일`·`개` 단위를 본다. 원 지적의 `3일`·`0개` 문구가 description에 아니라 summary에 있는 현재 구현을 그대로 반영하되, 조건 숫자·단위·RB-39가 바뀌면 실패하도록 했다(사본 변형 여섯 모두 실패). 모든 경보의 `runbook_url`이 RB-39를 가리키는 기존 단언은 그대로다.
  - 실패 확인이 사본 변형으로 갭과 고침 후 실패를 모두 보였고, 저장소에 사본이 남지 않았다(작업 트리에 임시 폴더 없음).
- **실행**: `node tools/ci/prom-rules.mjs test --root <outbox만 복사한 임시 저장소>` → 시험 묶음 4개 통과(promtool 3.14.0). `node --test tools/ci/alert-rules.test.mjs` → 22/22 통과. `node tools/ci/alert-check.mjs` → 규칙 파일 23개(묶음 44개, 경보 150개)·규칙 시험 파일 18개 통과. `node tools/ci/prom-rules.mjs check` → 규칙 파일 23개 통과. `python -X utf8 tools/doc-check/check_all.py` → 오류 0·경고 23 통과.
- **지적**: 없다.
- **판정**: 통과. 시험만 묶음의 단언이 TR-01~TR-03을 각각 겨누고, 규칙 파일과 기록 문서를 건드리지 않았다. 이 리뷰 커밋은 이 계획 파일의 이 절만 바꾼다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | lane18-alert-plan-20261216 | deepseek-v4.1-flash | 2026-12-16T05:50+09:00 | 2026-12-16T06:03+09:00 |
| test | lane18-alert-test-20261216 | deepseek-v4.1-flash | 2026-12-16T06:03+09:00 | 2026-12-16T06:10+09:00 |
| review | lane18-alert-review-20261216 | deepseek-v4.1-flash | 2026-12-16T06:10+09:00 | 2026-12-16T06:16+09:00 |

# 기능 계획: F-01-11-outbox (F-01-11 경보 규칙 슬라이스)

- **무엇**: 기능 F-01-11(관측·경보, B, 단계 OPS-140)의 첫 슬라이스다. Outbox 릴레이 밀림·리더 없음, Outbox 일 파티션을 미리 만든 날이 모자람·지난 파티션이 남음에 대한 경보 규칙을 넣는다.
- **왜 이 슬라이스인가**: F-01-11 전체는 처리량 급감(퍼널 단계 지표 `funnel_stage_total`과 기준선 게이지 `funnel_baseline_ratio`)·자원 누수·Outbox/정비 경보·결제 확정 소요 지표·월간 경보 위생 보고(CronJob·GitHub 앱)·`ALERTS` 패널·콘솔 접힌 줄·F-01-6이 넘긴 파이프라인 경보 둘까지라, 행에 적힌 1.5일보다 크다. 그중 **지금 원천 지표가 이미 있고 Docker·kind 없이 합성 시계열로 검증되는 Outbox 경보 넷**부터 닫는다. OPS-300 kind와 파일이 겹치지 않는다.
- **바탕**: 작업 폴더 `D:/ticketpass-opencode-F-01-11`, 가지 `feature/lane1-F-01-11`, 출발 `origin/develop` `fddad2b8d`(2026-12-05). 작업 트리는 깨끗했다.
- **등급과 차례**: B(`docs/BUILD_ORDER.md:58`). 계획 → 시험 → 시험 리뷰(다시 보기) → 구현 → 기록. B등급이라 별도 구현 리뷰 커밋은 두지 않고, 시험 리뷰가 통과하면 구현한다(ADR-0283의 B·C 짧은 고리).
- **정본**: `docs/observability.md:239`(Outbox 릴레이 밀림·리더 없음), `:240`(Outbox 일 파티션), `:486`(Outbox 릴레이·정리 신호), `docs/verification.md:161`(경보 규칙 경계 사례), `docs/runbooks/RB-39.md`, ADR-0116.

## 1. 범위

- 넣는다: `deploy/platform/observability/alerts/outbox.yaml` 경보 규칙 넷.
  1. `outbox_relay_lag_high`: 가장 오래된 보내지 않은 행의 나이(`outbox_relay_lag_seconds`)가 5초를 1분 넘게 넘음. SEV2, `kind: cause`, `dependency: outbox-relay`.
  2. `outbox_relay_no_leader`: `outbox_relay_is_leader`의 `service`별 합이 0인 채 1분, 또는 지표가 없음. SEV2, `kind: cause`, `dependency: outbox-relay`.
  3. `outbox_partitions_ahead_low`: 미리 만든 Outbox 일 파티션 수(`outbox_partitions_ahead_days`)가 3보다 적음. SEV2, `kind: hygiene`.
  4. `outbox_partitions_overdue`: 지울 날에서 하루 더 지나도 남은 파티션 수(`outbox_partitions_overdue`)가 0보다 큼. SEV2, `kind: hygiene`.
- 넣지 않는다(후속 슬라이스):
  - 처리량 급감(V-T11)과 퍼널 단계 지표·기준선 게이지. `funnel_stage_total`·`funnel_baseline_ratio`를 내는 코드가 아직 없다.
  - 자원 누수 의심(메모리·FD·핸들·DB 연결 추세)과 정비 잡 일반(`maintenance_*`, `partitions_ahead`) 경보.
  - 결제 확정 소요 지표의 패널(지표 `payment_confirm_resolution_seconds`는 이미 있다).
  - 월간 경보 위생 보고(CronJob·ops-svc 읽기 경로·GitHub 앱), `ALERTS` 패널, 콘솔 접힌 줄.
  - '런북 없음' 위생 티켓 지표 `ops_alert_runbook_missing_total`(ops-svc가 Alertmanager 경보를 받는 길이 먼저 필요하다).
  - F-01-6이 넘긴 파이프라인 경보 둘(이미지 입장 검증 오류·가지 30분 깨짐).

## 2. 정본 빈칸·결정

- **ADR 없음**: 새 결정이 아니라 `docs/observability.md:239~240:486`과 ADR-0116이 이미 정한 조건을 규칙으로 옮기는 일이다.
- **계약 없음**: `docs/api/`를 바꾸지 않는다. 규칙은 클러스터 안 PrometheusRule이다.
- **ASVS 새 행 없음**: 새 입력·저장소·비밀·외부 연결이 없는 관측 규칙이다. 경보 라벨은 `service`·`severity`·`kind`·`dependency`만 쓴다(§8 허용 라벨).
- **정하지 않은 값**: `for` 1분·0분, 임계 5초·3일·0개는 정본의 [가정] 값을 그대로 쓴다. 새 값을 만들지 않는다.
- **대시보드**: 아직 Outbox 전용 Grafana 대시보드가 없어 `dashboard_url`은 관측 파이프라인 대시보드 `/d/peaket-observability-pipeline`를 가리킨다. 스트림 작업자 화면 패널은 후속(콘솔 접힌 줄) 몫이다.
- **런북**: 넷 다 RB-39(Outbox 릴레이 밀림 대응)를 가리킨다. 파티션 경보도 RB-39 ③이 "보내지 않은 행이 오래된 파티션에 남아 있으면 지우기를 미룬다"를 다룬다.

## 3. 인터페이스

`deploy/platform/observability/alerts/outbox.yaml`:

```yaml
apiVersion: monitoring.coreos.com/v1
kind: PrometheusRule
metadata:
  name: outbox
  namespace: observability
  labels:
    app.kubernetes.io/part-of: peaket
spec:
  groups:
    - name: outbox
      interval: 30s
      rules:
        - alert: outbox_relay_lag_high
          expr: max by (service) (outbox_relay_lag_seconds) > 5
          for: 1m
          labels: { severity: sev2, kind: cause, dependency: outbox-relay }
          annotations: { summary, runbook_url, dashboard_url, description }
        - alert: outbox_relay_no_leader
          expr: |
            sum by (service) (outbox_relay_is_leader) == 0
            or
            label_replace(absent(outbox_relay_is_leader), "service", "unknown", "", "")
          for: 1m
          labels: { severity: sev2, kind: cause, dependency: outbox-relay }
          annotations: { summary, runbook_url, dashboard_url, description }
        - alert: outbox_partitions_ahead_low
          expr: min by (service) (outbox_partitions_ahead_days) < 3
          for: 0m
          labels: { severity: sev2, kind: hygiene }
          annotations: { summary, runbook_url, dashboard_url, description }
        - alert: outbox_partitions_overdue
          expr: max by (service) (outbox_partitions_overdue) > 0
          for: 0m
          labels: { severity: sev2, kind: hygiene }
          annotations: { summary, runbook_url, dashboard_url, description }
```

- `summary`·`runbook_url`·`dashboard_url`은 비지 않는다. `runbook_url`은 `https://github.com/peaket/peaket/blob/develop/docs/runbooks/RB-39.md`.
- `description`에는 정본의 조건(5초·1분·3일·0개)과 RB-39를 적는다.
- `alert-check`가 보는 간격: 규칙 묶음 `interval: 30s`(§4 '그 밖의 규칙 평가 간격'), 시험 입력 `interval: 15s`(§4 '그 밖의 긁기 작업').

## 4. 시험

- `deploy/platform/observability/test/outbox.test.yaml`(합성 시계열, `evaluation_interval: 30s`, `interval: 15s`):
  1. **릴레이 지연 경계**: `outbox_relay_lag_seconds{service="purchase-svc"}`를 5초와 5.1초로 나눠, 5초는 1분이 지나도 발생하지 않고 5.1초만 1분 뒤 발생한다. `ALERTS{alertname="outbox_relay_lag_high",alertstate="firing"}`로 본다.
  2. **리더 없음**: `outbox_relay_is_leader{service="purchase-svc"}`가 1인 경우 발생하지 않고, 0인 경우 1분 뒤 발생한다. 지표가 아예 없는 경우에도 `service="unknown"`으로 발생한다(`absent`).
  3. **파티션 경계**: `outbox_partitions_ahead_days` 2는 발생, 3은 발생하지 않는다. `outbox_partitions_overdue` 0은 발생하지 않고 1은 즉시 발생한다.
- `tools/ci/alert-rules.test.mjs`에 정적 시험 블록 추가:
  - 파일·metadata·묶음 이름·평가 간격 30초.
  - 경보 이름 넷과 `severity`·`kind`·`dependency`·`for`.
  - 식에 `outbox_relay_lag_seconds`, `outbox_relay_is_leader`, `absent(`, `outbox_partitions_ahead_days`, `< 3`, `outbox_partitions_overdue`, `> 0`이 있는지.
  - 주석 셋이 비지 않고 `runbook_url`이 GitHub 정본을 가리키며 `dashboard_url`이 `/d/peaket-observability-pipeline`인지.
  - 다른 규칙 파일과 경보 이름이 겹치지 않는지.
- `tools/ci/alert-check.mjs`·`tools/ci/alert-check.test.mjs`는 새 파일을 자동으로 읽으므로 도구를 고치지 않는다. 구현 뒤 `node tools/ci/alert-check.mjs`와 `node tools/ci/prom-rules.mjs test`로 확인한다.

## 5. 실패 확인

시험 담당 `opencode-f0111-outbox-test`, 2026-12-05. 기준 트리는 계획 커밋 `ad2e74c29`에 시험 파일만 더한 트리다. 구현 파일 `deploy/platform/observability/alerts/outbox.yaml`이 없다.

- `node tools/ci/prom-rules.mjs test` → 끝 코드 1. `막음: deploy/platform/observability/test/outbox.test.yaml: rule_files deploy/platform/observability/alerts/outbox.yaml: 파일이 없다`. 다른 시험 파일 10개는 통과했다.
- `node --test tools/ci/alert-rules.test.mjs` → 9건 가운데 8건 통과, 새 `OPS-140 Outbox 경보 넷은 …` 1건 실패. 까닭: `경보 규칙 파일이 없다: deploy/platform/observability/alerts/outbox.yaml`. 기존 8건은 통과했다.
- `node tools/ci/alert-check.mjs` → 끝 코드 1. `막음: deploy/platform/observability/test/outbox.test.yaml: evaluation_interval: 평가 간격 30s가 rule_files 묶음의 평가 간격(없음) 가운데 하나가 아니다`. 규칙 파일이 없어 묶음 간격을 읽지 못한 것이 맞다.
- 구현 뒤에는 `outbox.yaml`을 더해 세 명령이 모두 통과해야 한다. 특히 합성 시계열 시험은 5초/5.1초, 리더 0/1/지표 없음, 파티션 2/3·0/1의 경계를 본다.

## 리뷰

시험 리뷰 담당 `opencode-f0111-outbox-test-review`, 2026-12-05. 판정: **통과**, 차단 발견 없음.

- **범위**: 네 경보만 있고 범위 밖 경보는 없다. 정적 시험이 이름·차례를 넷으로 고정한다.
- **경계**: 릴레이 5/5.1초(`>` 5), 리더 1/0/지표 없음(`absent`, `service="unknown"`), 파티션 2/3일(`< 3`), 지난 파티션 0/1개(`> 0`)를 확인한다. `>=`·`<=`·`>= 0` 구현과 `min by`/`max by`/`sum by`·`for` 오류를 동적·정적 시험이 나눠 잡는다.
- **YAML**: `rule_files` 경로, `evaluation_interval: 30s`와 묶음 `interval: 30s`, 입력 `interval: 15s`가 정본 간격과 맞는다. `ALERTS` 기대 라벨 집합도 규칙 라벨과 같고, 30초에 잘못 firing하는 경우는 lag 시험의 `eval_time: 30s` 빈 결과가 막는다.
- **정적 시험**: 이름·severity·kind·dependency·for·주석·RB-39 URL·대시보드 URL·중복 이름·자격 증명을 본다.
- **실패 확인**: 구현 파일 없는 임시 트리에서 `prom-rules` 10/11 통과·1건 막힘, `alert-check` 평가 간격 막힘, `alert-rules` 8/9 통과·1건 실패를 재현했다. 계획 §5와 일치한다.
- **비차단 참고(후속 정리)**: 리더 시험에 `eval_time: 30s` 빈 결과를 더하면 `for: 0m` 구현을 동적 시험만으로도 막을 수 있고, 파티션 시험은 `eval_time: 0s`/15초를 더하면 `for: 30s`를 막을 수 있다. `description`의 조건 문구(5초·1분·3일·0개·RB-39)를 정적 시험에 더하면 회귀 방지가 강해진다. 지금은 정적 시험이 `for`를 정확히 대조해 전체 게이트는 막는다.

## 시험 결과

구현 담당 `opencode-f0111-outbox-impl`, 2026-12-05. 구현 파일은 `deploy/platform/observability/alerts/outbox.yaml` 하나이고, 시험 파일은 고치지 않았다.

- `node tools/ci/prom-rules.mjs test`: 시험 파일 11개 통과(prom/prometheus:v3.14.0).
- `node --test tools/ci/alert-rules.test.mjs`: 9/9 통과(새 OPS-140 정적 시험 포함).
- `node tools/ci/alert-check.mjs`: 규칙 16파일·묶음 29개·경보 94개, 시험 11개 통과.
- `node --test tools/ci/alert-check.test.mjs`: 12/12 통과.
- `git diff --check`: 깨끗함.

## 6. 게이트

- `node tools/ci/prom-rules.mjs test`
- `node --test tools/ci/alert-rules.test.mjs tools/ci/alert-check.test.mjs`
- `node tools/ci/alert-check.mjs`
- `pnpm lint`, `python -I -X utf8 tools/doc-check/check_all.py`
- `node tools/ci/records.mjs`, `node tools/ci/ledger.mjs --batch F-01-11`, `node tools/ci/release-scope.mjs --check`, `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`

## 7. 남은 몫(후속)

- F-01-11 나머지: 퍼널 단계 지표·기준선 게이지·처리량 급감, 자원 누수, 정비 잡 경보, 결제 확정 소요 패널, 월간 경보 위생 보고, `ALERTS` 패널, 콘솔 접힌 줄, '런북 없음' 지표, F-01-6 파이프라인 경보 둘.
- OPS-140 단계 줄은 F-01-11 전체가 끝날 때 체크한다. 이 슬라이스만으로는 체크하지 않는다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | opencode-f0111-outbox-plan | deepseek-v4.1-flash | 2026-12-05T16:30+09:00 | 2026-12-05T16:40+09:00 |
| test | opencode-f0111-outbox-test | deepseek-v4.1-flash | 2026-12-05T16:40+09:00 | 2026-12-05T16:55+09:00 |
| review | opencode-f0111-outbox-test-review | deepseek-v4.1-flash | 2026-12-05T16:50+09:00 | 2026-12-05T17:00+09:00 |
| impl | opencode-f0111-outbox-impl | deepseek-v4.1-flash | 2026-12-05T17:00+09:00 | 2026-12-05T17:15+09:00 |

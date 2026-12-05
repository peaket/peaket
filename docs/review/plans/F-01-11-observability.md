# 기능 계획: F-01-11-observability (OPS-140 남은 로컬 관측 묶음)

- **무엇**: 기능 F-01-11(관측·경보, B, OPS-140)의 두 번째 슬라이스다. Outbox 경보 넷은 앞 슬라이스 `F-01-11-outbox`(R-908)에서 끝났다. 이 슬라이스는 남은 OPS-140 가운데 **Docker·kind·로컬 Prometheus/Grafana 없이 지금 저장소의 시험로 닫을 수 있는 두 화면**만 다룬다: ① 관측 파이프라인 대시보드의 `ALERTS` 패널 ② 구매 콘솔 '결제사' 위젯의 결제 확정 소요 p99 표시.
- **왜 이 둘인가**: 나머지 항목은 규칙만 더하면 되는 것이 아니다. 처리량 급감·퍼널 기준선은 원천 지표(`funnel_stage_total`·`funnel_baseline_ratio`)와 ClickHouse 골드가 없고, 자원 누수는 컨테이너 메모리·DB 연결 수·온세일 규모 지표가 없으며, 나눠 지우기 지연은 `maintenance_retention_*`·`partitions_ahead`를 내는 정비 일이 서비스 릴레이에 아직 붙어 있지 않다. 월간 경보 위생 보고·런북 없음 지표·콘솔 접힌 줄의 실제 경보 경로·F-01-6 파이프라인 경보는 각각 CronJob/GitHub 앱, Alertmanager, GitHub/Argo가 필요하다. 반면 `ALERTS`는 Prometheus가 만드는 합성 시계열이고, 결제 확정 소요는 `payment_confirm_resolution_seconds`가 이미 payment-svc에서 나오며 통합 시험에도 있다. 둘 다 합성 응답·정적 검사로 완결할 수 있다.
- **바탕**: 작업 폴더 `D:/ticketpass-opencode-F-01-11-obs`, 가지 `feature/lane1-F-01-11-obs`, 바탕 `f5ad03b18`(F-01-11-outbox 뒤, PR #83 위에 쌓음). 작업 트리는 깨끗했다.
- **등급과 차례**: B(`docs/BUILD_ORDER.md:58`). 계획 → 시험 → 시험 리뷰 → 구현. B등급이라 별도 구현 리뷰 커밋은 두지 않는다(ADR-0283의 B·C 짧은 고리).
- **정본**: `docs/observability.md:454`(`ALERTS` 패널), `:157`·`:260`·`:476`(결제 확정 소요 지표와 `direct`/`retry_queue`), `docs/features/control-tower.md` §2(판매 중 탭 '결제사' 위젯), `docs/verification.md` V-T50 ⑦(관측 파이프라인 대시보드), V-T11(처리량 급감, 이 슬라이스에서는 열린 채 둔다), ADR-0069·0105·0360.

## 1. 남은 일 표

| # | 항목 | 정본 | 지금 있는 것 | 로컬 지금? | 시험 형태 | 이 계획 |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Outbox 릴레이 밀림·리더 없음·파티션 경보 넷 | `docs/observability.md:239~240:486`, ADR-0116 | `alerts/outbox.yaml`, `test/outbox.test.yaml`, 정적 시험 | 끝남 | 합성 시계열·정적 | 범위 밖(R-908) |
| 2 | `ALERTS` 패널(대기→발생 비율, 대기만 하다 끝난 경보) | `docs/observability.md:454` | `tools/local/dashboards.mjs`의 `pipelineDashboard()`에 Alertmanager 행 없음. `ALERTS`를 쓰는 패널 없음 | **예** | 정적 대시보드 생성(`V-T50 ⑦`) | **이 슬라이스** |
| 3 | 결제 확정 소요 지표 표시 | `docs/observability.md:157`·`:260`·`:476`, control-tower §2 | `payment_confirm_resolution_seconds`를 payment-svc가 내고 통합 시험 있음. `purchase-pg-status` 위젯은 `confirmP99: '—'`, `PrometheusWidgetSource`에 확정 소요 질의 없음 | **예** | 단위(가짜 Prometheus)·위젯 글자·계약 생성 검사 | **이 슬라이스** |
| 4 | 콘솔 접힌 줄 | `docs/observability.md:430~436`, control-tower §8 | `alert-fold.ts`·`alert-groups.ts`와 시험(`alert-groups.test.mjs`, `live-widgets.test.mjs`)이 이미 있다. `OpsAlert.detail.foldedUnder` 경로도 시험 있음. Alertmanager→OpsAlert 웹훅·`inhibitedBy` 읽기가 없다 | 아니오(모델은 끝남, 실제 경보 경로는 Docker Alertmanager 필요) | 이미 있는 모델 시험 + Alertmanager 통합 | 미룸(S3). 모델은 더 할 일 없음 |
| 5 | 나눠 지우기 지연·정비 잡 일반 | `docs/observability.md:486`, `docs/data.md` §2(보존·파티션 규칙) | 지표 정의(`maintenance_retention_incomplete`·`maintenance_retention_overdue_seconds`·`partitions_ahead`)는 `packages/platform/src/maintenance.ts`에 있음. 그러나 `retentionTask`·`monthlyPartitionTasks`를 서비스 릴레이에 붙인 곳이 없어 지표가 실제로 나오지 않는다 | 아니오(규칙만 두면 죽은 규칙) | 원천 배선 단위 시험 + PostgreSQL 통합(Docker) + 합성 시계열 | 미룸(S2) |
| 6 | 자원 누수 의심 | `docs/observability.md:484` | prom-client 기본값으로 RSS·열린 FD·활성 핸들은 나온다. 컨테이너 메모리 한도·DB 연결 수·대형/중형 온세일 규모 지표는 없다 | 아니오(일부만 가능, 네 자원·온세일 승격을 다 덮지 못함) | 합성 시계열(부분) + exporter | 미룸(S2) |
| 7 | 처리량 급감·퍼널 기준선 게이지 | `docs/observability.md:478~483`, V-T11 | `funnel_stage_total`·`funnel_baseline_ratio`를 내는 코드가 없다. 기준선은 ClickHouse 골드의 같은 규모 중앙값이 필요하다 | 아니오 | V-T11 합성 시계열(원천 생긴 뒤) + ClickHouse | 미룸(S3) |
| 8 | 월간 경보 위생 보고 | `docs/observability.md:451~453` | CronJob `alert-hygiene-report`·ops-svc 읽기 경로·GitHub 앱이 없다 | 아니오 | kind CronJob + GitHub 앱 | 미룸(S3) |
| 9 | `ops_alert_runbook_missing_total`과 그 SEV3 | `docs/observability.md:430`·`:440` | ops-svc가 Alertmanager 경보를 받는 경로가 없다(내부 `ops-alerts`만 받는다). 지표·규칙 없음 | 아니오 | Docker Alertmanager + 단위 | 미룸(S3) |
| 10 | F-01-6이 넘긴 파이프라인 경보 둘·지표(이미지 입장 검증 오류 1%, 가지 30분 깨짐) | `docs/observability.md:472`, `docs/devops.md:903` | GitHub/Argo/CI 지표 원천이 저장소에 없다 | 아니오 | GitHub/Argo 연동 시험 | 미룸(S3) |

- 5~7은 "규칙 파일만 더하면 끝"이 아니다. 5는 원천 배선, 6은 exporter·지표 추가, 7은 서비스 계측과 골드 조회가 먼저다. 이 슬라이스에서 규칙을 먼저 쓰면 `ALERTS`가 영원히 비는 죽은 규칙이 된다.
- 4의 모델은 이미 있으므로 이 슬라이스에서 콘솔 코드를 고치지 않는다. 실제 Alertmanager 경보가 `foldedUnder`를 채워 콘솔에 닿는 길만 S3로 남긴다.

## 2. 이 슬라이스 범위

- **넣는다**:
  1. `tools/local/dashboards.mjs`의 `pipelineDashboard()`에 `Alertmanager` 행과 패널 셋을 더하고, `deploy/local/dashboards/platform/observability-pipeline.json`을 생성기로 다시 만든다.
  2. 구매 위젯 `purchase-pg-status.summary`에 결제 확정 소요 p99(전환 검토용 `direct`, 전체 경로)와 승인 호출 p99를 더한다. 계약(`docs/api/openapi.yaml`)·생성물·ops-svc 위젯 원천·위젯 글자 변환을 함께 고친다.
  3. 두 화면의 시험: `V-T50 ⑦` 확장, `OPS-140-W1`(ops-svc 위젯 원천), `OPS-140-W2`(위젯 글자), `OPS-140-W3`(계약 생성 검사, 장부 ID 아님).
- **넣지 않는다**:
  - 새 경보 규칙(위 표 5~10).
  - `funnel_stage_total`·`funnel_baseline_ratio` 계측, 처리량 급감 규칙, V-T11 닫기.
  - 정비 일·보존 지우기 배선, `maintenance_*` 규칙.
  - 자원 누수 규칙.
  - Alertmanager→ops-svc 웹훅, `inhibitedBy` 읽기, 런북 없음 지표, 콘솔 접힌 줄 live 경로.
  - 월간 경보 위생 CronJob·GitHub 앱, F-01-6 파이프라인 경보.
  - 로컬 Grafana를 띄워 패널을 눈으로 보는 확인, kind·Docker·k6.

## 3. 인터페이스

### 3.1 `ALERTS` 패널

`pipelineDashboard()`의 기존 행 뒤(y=27)에 행 `Alertmanager`를 더한다. 패널 셋:

1. **경보 상태별 수**(timeseries, y=28, w=12):
   - `sum by (severity, alertstate) (ALERTS)`
   - 범례 `{{severity}} {{alertstate}}`
2. **대기→발생 비율**(stat, y=28, x=12, w=6, unit `percentunit`):
   - `(count(count by (alertname) (max_over_time(ALERTS{alertstate="firing"}[$__range]))) or vector(0)) / clamp_min((count(count by (alertname) (max_over_time(ALERTS{alertstate=~"pending|firing"}[$__range]))) or vector(0)), 1)`
3. **대기만 하다 끝난 경보**(table, y=28, x=18, w=6, instant):
   - `count by (alertname, severity) (max_over_time(ALERTS{alertstate="pending"}[$__range])) unless count by (alertname, severity) (max_over_time(ALERTS{alertstate="firing"}[$__range]))`

- `ALERTS`는 Prometheus가 대기·발생 경보마다 저장하는 합성 시계열이다. 패널은 `alertstate`의 `pending`·`firing`만 읽고, `for:` 길이를 고르는 데 쓴다.
- 대시보드 JSON은 손으로 고치지 않는다. `node tools/local/dashboards.mjs`로 다시 만들고 `--check`로 견준다.

### 3.2 결제 확정 소요 위젯

`OpsWidgetPurchasePgStatusSummary`의 `pgs[]`에 다음 nullable 숫자를 더한다(응답 확장, 기존 칸은 그대로):

| 칸 | 뜻 | PromQL(요지) |
| --- | --- | --- |
| `callP99Seconds` | 결제사 승인 호출 p99 | `histogram_quantile(0.99, sum by (le, pg) (rate(payment_confirm_seconds_bucket[5m])))` |
| `confirmP99DirectSeconds` | 승인 요청 시작→결과 확정 p99, 재시도 큐에 안 들어간 `direct` 경로(RB-07 전환 검토 기준 5초) | `histogram_quantile(0.99, sum by (le, pg) (rate(payment_confirm_resolution_seconds_bucket{path="direct"}[5m])))` |
| `confirmP99AllSeconds` | 같은 p99, `direct`+`retry_queue` 합(NFR-006 Degraded 60초) | `histogram_quantile(0.99, sum by (le, pg) (rate(payment_confirm_resolution_seconds_bucket[5m])))` |

- 값이 없는 결제사·경로는 `null`이다. 위젯은 `null`을 `—`로 그린다.
- `PgStatusWidget`은 `callP99`를 승인 호출 p99로, `confirmP99`를 `direct` p99로 그린다. 전체 경로 p99는 그 아래 작은 줄로 `전체(재시도 포함) p99 … · Degraded 목표 60초`처럼 보인다.
- `approval`(승인률)은 이 슬라이스에서도 `—`다. `payment_confirm_total{outcome}`의 분모·분자 정의(특히 `already`·`waiting`·`in_progress` 처리)가 정본에 없어 새로 만들지 않는다(열린 질문 1).
- 계약 변경 뒤 `pnpm --filter @peaket/contracts gen`, `pnpm --filter @peaket/api-client gen`을 돌리고 생성물을 함께 커밋한다.

### 3.3 바뀔 파일

| 파일 | 역할 | 내용 |
| --- | --- | --- |
| `tools/local/dashboards.mjs` | 구현 | `pipelineDashboard()`에 `Alertmanager` 행·패널 셋 |
| `deploy/local/dashboards/platform/observability-pipeline.json` | 구현(생성물) | 생성기로 다시 만든 JSON |
| `tools/local/observability-dashboard.test.mjs` | 시험 | `ROWS`에 `Alertmanager`, 패널 식 검사, 행 삭제 시 `--check` 1 |
| `docs/api/openapi.yaml` | 구현(계약) | `OpsWidgetPurchasePgStatusSummary.pgs[]`에 세 칸 |
| `packages/contracts/src/gen/**`, `packages/api-client/src/gen/**` | 구현(생성물) | `gen` 결과만 |
| `services/ops-svc/src/modules/live/domain/widgets.ts` | 구현 | Zod 스키마 세 칸 |
| `services/ops-svc/src/modules/live/adapters/prometheus-widget-source.ts` | 구현 | 질의 셋·pg별 매핑 |
| `services/ops-svc/test/ops-live-widget-pg.test.ts` | 시험 | `OPS-140-W1` |
| `apps/widgets/purchase/src/pg-status-value.ts` | 구현 | `PgRow` 세 칸, 글자 변환 |
| `apps/widgets/purchase/src/PgStatusWidget.tsx` | 구현 | 전체 경로 p99 작은 줄 |
| `apps/widgets/purchase/src/pg-status-value.test.mjs` | 시험 | `OPS-140-W2` |
| `apps/widgets/purchase/package.json` | 구현 | `"test": "node --test"` |
| `apps/console-host/src/pages/dashboard/ui/live/live-widgets.test.mjs` | 시험 | 전체 경로 p99 줄 렌더 확인 |

## 4. 시험 계획

| 시험 ID | 사례 | 기대 | 파일 |
| --- | --- | --- | --- |
| `V-T50 ⑦`(확장) | 관측 파이프라인 대시보드에 `Alertmanager` 행이 있고, 상태별 수·비율·대기만 경보 패널이 있다. 생성기와 커밋된 JSON이 같다. 행을 지우면 `--check`가 1이다 | 네 행·패널 셋·식에 `ALERTS`·`alertstate="pending"`·`alertstate="firing"`·`max_over_time`·`unless`·`clamp_min`이 있다 | `tools/local/observability-dashboard.test.mjs` |
| `OPS-140-W1-1` | 가짜 Prometheus가 `payment_confirm_seconds_bucket`·`payment_confirm_resolution_seconds_bucket{path="direct"}`·같은 bucket(전체)에 p99 표본을 준다 | `pgs[]`의 `callP99Seconds`·`confirmP99DirectSeconds`·`confirmP99AllSeconds`가 pg별로 맞고, `direct` 질의에만 `path="direct"`가 있다 | `services/ops-svc/test/ops-live-widget-pg.test.ts` |
| `OPS-140-W1-2` | 한 결제사의 시계열이 없고 다른 결제사만 있다 | 없는 쪽 세 칸은 `null`, 있는 쪽만 값 | 같음 |
| `OPS-140-W1-3` | Prometheus 응답이 `status:error`·깨진 JSON·시간 초과 | `source-unavailable`(기존 동작)이고 값이 부분만 채워지지 않는다 | 같음 |
| `OPS-140-W2-1` | `callP99Seconds: 1.2`, `confirmP99DirectSeconds: 2.3`, `confirmP99AllSeconds: 7.2` | 글자에 `1.2초`, `2.3초`, `전체(재시도 포함) p99 7.2초`가 있다 | `apps/widgets/purchase/src/pg-status-value.test.mjs` |
| `OPS-140-W2-2` | 세 칸이 `null` | `—`이고 `NaN`·`undefined`가 없다 | 같음 |
| `OPS-140-W2-3` | 값이 없거나 `error: source-unavailable` | 기존 '결제사 지표 없음'·'받지 못함' 문구가 그대로다 | 같음 |
| `OPS-140-W3-1` | `docs/api/openapi.yaml` 수정 뒤 `gen` 없이 `gen:check` | 실패(생성물이 다르다) | `pnpm --filter @peaket/contracts gen:check`, `pnpm --filter @peaket/api-client gen:check` |
| `OPS-140-W3-2` | `gen` 뒤 `gen:check`·계약 시험 | 통과, 기존 위젯 응답 시험이 깨지지 않는다 | 같음 + `pnpm --filter @peaket/contracts test`, `@peaket/api-client test` |

- `V-T11`은 이 슬라이스에서 닫지 않는다. 처리량 급감 규칙·퍼널 지표가 없어 합성 시계열을 넣어도 죽은 규칙이 된다. S3에서 원천 계측과 함께 닫는다.
- 새 장부 ID는 만들지 않는다. `OPS-140-W1`~`W3`은 이 묶음의 시험 이름이고, 기록 담당이 필요하면 `V-T56`(현재 V-T55 다음, 충돌 없음)으로 장부에 올릴 수 있다.

## 실패 확인

시험 담당이 기준 트리(계획 커밋 `6ebce51ab` 위에 시험 파일만 더한 상태)에서 돌린 결과다. 구현 파일이 없어 새 동작이 실패하고, 기존 문구를 지키는 W2-3만 통과한다.

- `node --test tools/local/observability-dashboard.test.mjs` — 1개 중 1개 실패. `checkPipeline`의 `ROWS`가 `Alertmanager`를 기대하는데 커밋된 `observability-pipeline.json`에는 세 행(증거 수집기·OTel 수집기·Loki)만 있어 깊은 비교가 실패했다. 기존 세 행 검사는 그 앞까지 통과했다.
- `corepack pnpm --filter @peaket/ops-svc exec vitest run test/ops-live-widget-pg.test.ts` — 5개 중 5개 실패. W1-1·W1-2는 `pgs[]`에 `callP99Seconds`·`confirmP99DirectSeconds`·`confirmP99AllSeconds`가 없어 `toMatchObject`가 실패했고, W1-3 ①②③은 p99 질의를 하지 않아 읽기가 새 칸 없이 성공해 `rejects` 단언이 실패했다(세 p99 질의·칸이 아직 없다).
- `node --test src/pg-status-value.test.mjs`(작업 폴더 `apps/widgets/purchase`) — 3개 중 2개 실패. W2-1은 `callP99`가 `—`라 `1.2초` 단언이 실패했고, W2-2는 `전체(재시도 포함)` p99 줄 자체가 없어 실패했다. W2-3(값 없음·`source-unavailable` 문구)은 기존 그대로라 통과했다.
- `pnpm --filter @peaket/widget-purchase test` — 지금 `package.json`에 `test` 스크립트가 없어 아무 시험도 돌지 않고 0으로 끝난다. 구현 담당이 계획 §3.3대로 `"test": "node --test"`를 더한 뒤 이 명령이 위 3개를 돌려야 한다. 시험 담당은 같은 파일을 `node --test src/pg-status-value.test.mjs`로 직접 돌려 위 결과를 냈다.
- `node tools/local/dashboards.mjs --check` — 0(대시보드 14개가 생성기와 같다). 시험만 더한 트리에서는 생성기를 안 고쳤으므로 아직 0이다. 구현이 `pipelineDashboard()`에 Alertmanager 행을 더하고 JSON을 다시 만들면 0이어야 한다.
- `OPS-140-W3-1`·`W3-2`는 새 시험 파일이 아니라 명령 확인이다. 이 트리에서는 `docs/api/openapi.yaml`을 아직 고치지 않아 `pnpm --filter @peaket/contracts gen:check`·`@peaket/api-client gen:check`가 둘 다 0(생성물이 계약과 같다)이다. 구현이 계약을 고친 뒤 `gen` 없이 돌리면 1이어야 하고(W3-1), `gen` 뒤에는 0이고 `@peaket/contracts test`·`@peaket/api-client test`가 통과해야 한다(W3-2). `gen`은 구현 담당이 돌린다.
- `corepack pnpm exec turbo run typecheck --filter=@peaket/ops-svc` — 11개 작업 성공(새 시험 파일의 타입 오류 없음).

## 리뷰

`opencode-f011-obs-test-review`가 시험 커밋 `8d200a809`를 정본·계획과 대조했다(2026-12-05). 높음 0, 중간 0, 낮음 0.

- `V-T50 ⑦` 확장은 기존 세 행(증거 수집기·OTel 수집기·Loki)과 패널을 지우지 않고 `Alertmanager` 행·패널 셋을 더하는지 본다. 식에 `ALERTS`·`alertstate`·`max_over_time`·`unless`·`clamp_min`이 있고, 분모 0이 `NaN`이 아니라 0으로 보이는지도 본다. 생성기 결과와 커밋된 JSON을 함께 견준다.
- 결제 확정 p99는 `payment_confirm_seconds`(승인 호출)와 `payment_confirm_resolution_seconds{path="direct"}`(전환 검토), 전체 경로(재시도 포함)를 가른다. 없는 시계열은 `null`, 원천 실패는 기존 `source-unavailable`로 끝나 부분 값을 돌려주지 않는다.
- 위젯 글자는 `1.2초`·`2.3초`·`전체(재시도 포함) p99 7.2초`를 쓰고, null은 `—`, 값 없음은 기존 문구다. `NaN`·`undefined`가 새지 않는지 문자열 전체를 훑는다.
- 경계 가짜는 시계와 Prometheus HTTP 응답뿐이다. 실제 Prometheus·Grafana·kind는 쓰지 않는다.
- 실패 확인은 구현 전 `V-T50 ⑦` 1/1, W1 5/5, W2 2/3 실패로, 행·칸·질의가 없어서 실패한 것이다. 수집 실패·문법 오류가 아니다.
- 게이트 주의: `apps/widgets/purchase/package.json`에 `test` 스크립트가 없어 `pnpm --filter @peaket/widget-purchase test`가 조용히 0으로 끝난다. 구현 담당이 `"test": "node --test"`를 더해 게이트가 실제로 시험을 돌게 해야 한다(계획 §5).
- 계약 확장(W3)은 openapi를 고친 뒤 `gen` 없이 `gen:check`가 실패하고, `gen` 뒤 통과하는지로 본다. 이 슬라이스는 실제 Grafana 렌더링·Prometheus scrape를 하지 않는다.

## 5. 게이트

- `node --test tools/local/observability-dashboard.test.mjs`
- `node tools/local/dashboards.mjs --check`
- `pnpm --filter @peaket/ops-svc exec vitest run test/ops-live-widget-pg.test.ts`
- `pnpm --filter @peaket/widget-purchase test`
- `pnpm --filter @peaket/console-host exec node --test src/pages/dashboard/ui/live/live-widgets.test.mjs`
- `pnpm --filter @peaket/contracts gen:check`, `pnpm --filter @peaket/api-client gen:check`
- `pnpm --filter @peaket/contracts test`, `pnpm --filter @peaket/api-client test`
- `pnpm exec turbo run typecheck --filter=@peaket/ops-svc --filter=@peaket/widget-purchase --filter=@peaket/console-host --filter=@peaket/contracts --filter=@peaket/api-client`
- `pnpm lint`
- `python -I -X utf8 tools/doc-check/check_all.py`
- `git diff --check`
- `node tools/ci/roles-check.mjs --base f5ad03b18 --head HEAD`

## 6. 열린 질문

1. **승인률 정의**: `payment_confirm_total{outcome}`에서 `approved`·`already`·`declined`·`unknown`·`expired`·`restart`·`no_adapter`·`circuit_open`·`waiting`·`in_progress` 가운데 분모에 무엇을 넣는가. 정본에 없다. 이 슬라이스는 `approval`을 `—`로 두고 새 정의를 만들지 않는다.
2. **`ALERTS` 비율의 정확한 뜻**: '대기에서 발생으로 넘어간 비율'을 경보 이름 단위(이 계획)로 볼지, 표본 단위로 볼지. 경보 이름 단위가 `for:` 길이를 고르는 데 더 맞다고 판단했다. 구현이 다른 해석을 택하면 시험의 식 조각을 함께 고친다.
3. **결제 확정 소요 화면의 자리**: 정본은 구매 화면의 의존성 패널이다. 이 슬라이스는 콘솔 위젯을 고친다. Grafana 전용 대시보드를 따로 만들지는 않는다.
4. **장부 ID**: `V-T56`을 새로 만들지, `OPS-140-W*` 이름만 쓸지. 이 계획은 새 ID를 만들지 않는다. 기록 담당이 필요하면 `V-T56`으로 올린다.
5. **`ALERTS` 패널의 실제 렌더링**: 이 슬라이스는 `dashboards.mjs --check`·정적 시험까지다. 로컬 Grafana에서 눈으로 보는 확인은 OPS-460 T2/F-08-12의 몫으로 남긴다.

## 7. 미룬 것과 제안 슬라이스

- **S2 — 정비·자원 규칙의 원천 배선**: `retentionTask`·`monthlyPartitionTasks`를 purchase/payment/ticket 등 릴레이에 붙이고 `maintenance_retention_incomplete`·`maintenance_retention_overdue_seconds`·`partitions_ahead`를 실제로 내게 한 뒤 경보 규칙과 합성 시계열을 더한다. 컨테이너 메모리·DB 연결 수·대형/중형 온세일 규모 지표를 붙인 뒤 자원 누수 규칙을 더한다. PostgreSQL 통합 시험(Docker)이 필요하다.
- **S3 — 나머지**: 퍼널 단계 계측·기준선 게이지·V-T11 처리량 급감(ClickHouse 골드), 월간 경보 위생 보고(CronJob·ops-svc 읽기 경로·GitHub 앱), `ops_alert_runbook_missing_total`과 SEV3, Alertmanager→ops-svc 웹훅·`inhibitedBy`→`foldedUnder`·콘솔 접힌 줄 live 경로(Docker Alertmanager), F-01-6 파이프라인 경보 둘(GitHub/Argo).
- **이번에 하지 않는 확인**: 로컬 Grafana 렌더링, kind에서 `/api/v1/rules`·`ALERTS` 확인, 실제 Prometheus scrape, k6.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | opencode-f011-obs-plan | deepseek-v4.1-flash | 2026-12-05T18:00+09:00 | 2026-12-05T18:30+09:00 |
| test | opencode-f011-obs-test | deepseek-v4.1-flash | 2026-12-05T18:30+09:00 | 2026-12-05T19:30+09:00 |
| review | opencode-f011-obs-test-review | deepseek-v4.1-flash | 2026-12-05T19:10+09:00 | 2026-12-05T19:35+09:00 |
| impl | opencode-f011-obs-impl | deepseek-v4.1-flash | 2026-12-05T19:35+09:00 | 2026-12-05T20:20+09:00 |

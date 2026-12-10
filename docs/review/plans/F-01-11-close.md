# 기능 계획: F-01-11-close (OPS-140 남은 목표 T1 닫기)

- **무엇**: F-01-11(관측·경보, B, OPS-140)의 남은 목표 T1을 닫는 묶음이다. ① 경보 기록 표 `ops_alert_record`의 13개월 보존 지우기와 지연 경보 ② 월간 경보 위생 보고(CronJob `alert-hygiene-report`, ops-svc 읽기 전용 집계 경로, 가짜 GitHub 시험) ③ 자원 누수 SEV2 올림(다가올 대형·중형 온세일 윈도우 게이지와 규칙 넷) ④ 이미지 입장 검증 오류 SEV2(RB-27, Kyverno 1.20) ⑤ 관측 파이프라인 대시보드의 런북 없음·동기화 실패 패널. 퍼널·처리량 급감·정비 잡·결제 확정 패널·`ALERTS` 패널·콘솔 접힌 줄·런북 없음 지표는 앞 조각에서 끝났으므로 다시 만들지 않는다.
- **왜**: s5(R-977)가 Alertmanager 수신·억제 접기·런북 없음 지표·콘솔 접힌 줄을 끝냈고, 남은 것은 월간 보고·13개월 지우기·누수 SEV2·이미지 입장 검증 오류·F-01-6 파이프라인 경보뿐이다(`docs/BUILD_ORDER.md:58`, s5 계획 §10). 이 가운데 파이프라인 경보는 원천 선택(GitHub vs Pushgateway)이 소유자 결정 대기라 이 묶음에서 넣지 않는다. 나머지를 닫아야 행을 `일부 완료`에서 움직일 수 있다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/lane-obs-f0111-close`, 가지 `feature/lane-obs-F-01-11-close`, `origin/develop` `dad12dfc2`. 이 계획 커밋은 이 파일만 바꾼다.
- **등급·차례**: B(`docs/BUILD_ORDER.md:58`). 계획 → 시험(기준 트리 실패 확인) → 시험 리뷰 → 구현(ADR-0372, B등급이라 구현 리뷰 없음) → 검증. 목표 등급 T1+T2(`docs/planning/05-portfolio-scope.md:21`). T2는 이미지 입장 검증 지표 이름의 로컬 kind 확인 하나이고, 브라우저 확인은 넣지 않는다.
- **크기**: 약 2.5일 [가정]. A(보존·월간 보고)와 B(누수 SEV2·이미지·패널)로 나눠 구현 커밋 둘로 쌓아도 된다.

## 1. 남은 것과 증거(중복 금지)

| 항목 | 지금 상태·근거 | 이 묶음 |
| --- | --- | --- |
| 퍼널 단계 지표·기준선 게이지 | `packages/platform/src/funnel.ts`, `services/ops-svc/src/modules/funnel-baseline/`, `ops-140.yaml` `funnel_stage_total`·`funnel_baseline_ratio`(R-957). | 이미 됨 |
| 처리량 급감 넷(V-T11) | `ops-140.yaml` `throughput_drop_*` 넷(온세일 둘·평시 둘, R-957). | 이미 됨 |
| 자원 누수 SEV3 넷 | `ops-140.yaml` `resource_leak_*` 넷(6h 추세·24h 예측, R-957). | SEV2만 더함 |
| 정비 잡 일반 | `ops-100.yaml` `ops-100-maintenance`의 `maintenance_task_stale`·`failures`·`absent`·보존·파티션(R-920·R-925). | 이미 됨 |
| 결제 확정 소요 패널 | 구매 대시보드 p99 세 칸(승인 호출·direct·전체, R-913). | 이미 됨 |
| `ALERTS` 패널 셋 | `observability-pipeline.json` Alertmanager 행(상태별 수·대기→발생 비율·대기만, R-913). | 이미 됨 |
| 콘솔 접힌 줄 | `apps/console-host/src/shared/model/alert-fold.ts`·`LiveAlertPanel`, s5 E1·C-T55. | 이미 됨 |
| 런북 없음 지표 | `ops_alert_runbook_missing_total`·`ops-140-hygiene`(R-977). | 이미 됨 |
| 월간 경보 위생 보고 | 저장소에 `alert-hygiene-report`·읽기 경로·보고 작업이 없다(`git grep` 0). | **넣음** |
| 경보 기록 13개월 지우기 | `0063_ops_alert_record.sql`은 `ops_app`에 DELETE를 주지 않고, 정비 작업도 없다. | **넣음** |
| 자원 누수 SEV2 올림 | `ops-140.yaml`은 SEV3만. 다가올 온세일 윈도우 게이지가 없다. | **넣음** |
| 이미지 입장 검증 오류 SEV2(RB-27) | Kyverno 지표를 긁지 않고 규칙도 없다. | **넣음** |
| 파이프라인 경보 둘·파이프라인 지표 | 원천이 GitHub/Argo. 소유자 결정 대기(`docs/lanes/handoff-2026-12-09.md:33`). | **넣지 않음** |
| 런북 없음·동기화 실패 패널 | Alertmanager 행에 `ops_alert_runbook_missing_total`·`ops_alertmanager_sync_failures_total` 패널이 없다. | **넣음**(작음) |

## 2. 범위

**넣는다**

1. `ops_alert_record` 13개월 보존: ops-svc 정비 작업(보존 시간 창, `received_at` 기준), `ops_maintenance` 권한, 늦은 지우기 SEV3 위생 규칙.
2. 월간 보고: ops-svc 내부 읽기 전용 집계 `GET /internal/v1/ops-alerts/hygiene?month=YYYY-MM`, 전용 Bearer, 메시 부르는 쪽 `alert-hygiene-report`; `services/ops-svc/src/jobs/alert-hygiene-report.ts`; `deploy/jobs/alert-hygiene-report.yaml`(ExternalSecret·ServiceAccount·CronJob); 가짜 GitHub 시험.
3. 누수 SEV2: ops-svc가 `onsale_window_active`·`onsale_window_upcoming`(대형·중형, T-10분~T+60분)을 내고, `ops-140.yaml`의 누수 SEV3 넷을 윈도우 밖으로 좁히며 `resource_leak_*_onsale` SEV2 넷을 더한다.
4. 이미지 입장 검증: `prometheus/scrape-kyverno.yaml`(Kyverno 1.20 `kyverno_image_validating_policy_results_total`)과 `image_admission_verification_error_high`(5분 오류율 1% [가정] 초과, SEV2 `kind: change`).
5. 대시보드: Alertmanager 행에 `런북 없음 증가`·`경보 목록 동기화 실패` 패널 둘. 생성기 `tools/local/dashboards.mjs`로 만든다.
6. 정본: `docs/observability.md` §5·§3, `docs/features/control-tower.md` §8, `docs/data.md` `ops_alert_record`, `docs/security/secrets-and-keys.md`, `docs/architecture.md` 포트 표.

**넣지 않는다**

- F-01-6 파이프라인 경보 둘·파이프라인 지표(소유자 결정 전). 결정이 나면 다음 묶음.
- T4/AWS GitHub 앱·Secrets Manager·월간 실행. 보고 CronJob은 `suspend: true`로 두고 시험은 가짜 GitHub로 돈다.
- 브라우저 확인, kind 전체 배포, k6·부하 시험.
- 계약(`docs/api/`)·생성물, 결제·미수금(F-07-15), F-02-7 deploy/infra, K5 e2e.
- 이미 끝난 퍼널·처리량·정비·결제 패널·`ALERTS`·접힌 줄 복제.

## 3. 바꿀 것

### 3.1 13개월 보존(ops-svc 정비)

- `services/ops-svc/src/modules/alerts/domain/alert-record-retention.ts`(새):
  ```ts
  export const ALERT_RECORD_RETENTION_MS = 13 * 31 * 24 * 60 * 60 * 1000; // 13개월 상한 [가정]
  export function alertRecordRetentionTask(database, clock, metrics: MaintenanceMetrics): MaintenanceTask;
  export async function alertRecordOverdueSeconds(database, clock): Promise<number>;
  ```
  `received_at < now − 13개월`인 행을 `deleteInBatches`로 나눠 지운다(`id` UUIDv7가 아니라 `received_at` 기준, `id`는 선택·삭제에만). `when: 'window'`, 이름 `ops_alert_record-retention`. 끝나면 `maintenance_retention_incomplete{service:"ops-svc",table:"ops_alert_record"}`를 0/1, `maintenance_retention_overdue_seconds`를 남은 가장 오래된 행의 기한 초과 초로 쓴다. DB 오류면 incomplete=1을 먼저 쓰고 overdue는 best effort 뒤 던진다. `aborted`면 갱신하지 않는다.
- `services/ops-svc/src/relay-app.ts`: `opsMaintenanceTasks(database, clock, metrics)`로 넓히고 `maintenanceTasks: (metrics) => opsMaintenanceTasks(...)` 공장으로 넘긴다(플랫폼의 공장형은 s2에서 이미 있다).
- `services/ops-svc/db/roles.sql`: `GRANT MAINTAIN ON "ops_alert_record" TO "ops_maintenance"; GRANT SELECT ("id","received_at"), DELETE ON "ops_alert_record" TO "ops_maintenance";` `ops_app`에는 DELETE를 주지 않는다.
- `deploy/platform/observability/alerts/ops-100.yaml`: 기존 `maintenance_retention_overdue`의 식을 `maintenance_retention_overdue_seconds{table!="ops_alert_record"} > 5 * 24 * 3600`로 좁히고, `ops_alert_record_retention_overdue`(`...{table="ops_alert_record"} > 5 * 24 * 3600`, `for: 5m`, `sev3`·`hygiene`)를 더한다. `maintenance_retention_incomplete` SEV3 규칙은 그대로 적용된다.

### 3.2 월간 경보 위생 보고

- **집계 경로**: `GET /internal/v1/ops-alerts/hygiene?month=YYYY-MM`(KST 달, 없으면 지난달). `Authorization: Bearer <PEAKET_ALERT_HYGIENE_TOKEN>`를 `constantTimeEqual`로 보고, 틀리면 401·기록 없음. 토큰이 없으면 이 경로는 503이고 다른 내부 경로는 기존 `InternalTokenGuard` 그대로다. `Roles(['public'])`.
  ```ts
  interface AlertHygieneReport {
    month: string; from: string; to: string;
    severity: { SEV1: number; SEV2: number; SEV3: number };
    kind: Record<string, number>; total: number;
    onsales: number; alertsPerOnsale: number | null; sev1PerWeek: number;
    unactioned: { alertId: string; severity: string; kind: string; title: string; eventId?: string; startsAt: string }[];
  }
  ```
  `starts_at`이 `[from,to)`인 행을 센다. `onsales`는 `event_id`가 있는 행의 서로 다른 회차 수, `alertsPerOnsale = total/onsales`(소수 첫째 자리), `sev1PerWeek = SEV1 수 ÷ (그달 일수/7)`(소수 첫째). `unactioned`는 `status='RESOLVED'`이고 24시간 안에 ① 같은 `event_id`의 `ops_command.created_at` ② `kind='security'`면 `security_incident.aware_at` ③ 보고 작업이 GitHub에서 찾은 같은 지문의 `peaket-alert` 이슈가 없는 경보다. ①·②는 SQL이, ③은 작업이 판정한다. `title`은 저장된 2차 마스킹 글 그대로.
- **작업**: `services/ops-svc/src/jobs/alert-hygiene-report.ts`(새). 지난달(KST)을 정하고, 내부 경로를 Bearer로 읽고, GitHub 앱 설치 토큰으로 `peaket-alert` 라벨 이슈를 `state=all`로 페이지 읽어 지문 줄(`peaket-alert-fingerprint: …`)과 `created_at`을 맞춘다. `alert-hygiene` 라벨(없으면 만든다)의 `[경보 위생] YYYY-MM` 이슈가 있으면 본문을 PATCH, 없으면 POST. GitHub 호출은 `createExternalHttpClient`(ASVS 15.3.2), 실패는 끝 코드 1. 본문 항목은 등급·종류별 수, 온세일당 경보 수, 주당 SEV1, 조치 없이 닫힌 경보 목록, 대시보드 링크다. 제목은 다시 `maskPiiText`하고 계정·이메일·전화번호를 싣지 않는다.
- **배포**: `deploy/jobs/alert-hygiene-report.yaml`(새) — `CronJob alert-hygiene-report`(platform, `schedule: "0 0 1 * *"` UTC=1일 09:00 KST [가정], `timeZone: Etc/UTC`, `concurrencyPolicy: Forbid`, `suspend: true`(T4 전), `restartPolicy: Never`), `ServiceAccount alert-hygiene-report`, `ExternalSecret alert-hygiene-report-secrets`(`PEAKET_ALERT_HYGIENE_TOKEN`·GitHub 앱 개인 키), 이미지 `ghcr.io/peaket/ops-svc:0.1.0`, 명령 `dist/jobs/alert-hygiene-report.js`, 환경 `PEAKET_OPS_ALERT_HYGIENE_URL`, `PEAKET_GITHUB_*`, `HOME=/tmp`. `deploy/jobs/README.md`에 한 줄.
- **메시**: `deploy/platform/mesh/port-allow.yaml`에 `alert-hygiene-report`(주체 `cluster.local/ns/platform/sa/alert-hygiene-report`, 메시 없는 고르개 `{namespace: platform, podLabels: {app.kubernetes.io/name: alert-hygiene-report}}`)를 더하고 `ops-svc.rest.callers`에 넣는다. 생성물 `policies.yaml`·`meshless-networkpolicies.yaml`은 `node tools/ci/mesh-policies.mjs --write`로만 만든다. `ops-svc`는 `ops-svc-secrets`의 `PEAKET_ALERT_HYGIENE_TOKEN`을 읽고, 보고 작업은 같은 키를 platform 네임스페이스 ExternalSecret으로 읽는다.

### 3.3 자원 누수 SEV2

- `services/ops-svc/src/modules/funnel-baseline/domain/funnel-baseline.ts`: `ONSALE_WINDOW_BEFORE_MS = 10분`, `ONSALE_WINDOW_AFTER_MS = 60분`(T-10~T+60, `docs/features/control-tower.md:10`), `OnsaleWindowGauge { set(active: 0|1, upcoming: 0|1): void }`.
- 새 `OnsaleWindowRefresher`(기준선 갱신과 분리, ClickHouse 불필요): 60초마다 core 목록을 `[now−70분, now+24시간+70분+1ms)`로 읽어 `LARGE`·`MEDIUM`만 본다. `active`는 지금이 어느 창의 반열림 `[opensAt−10분, opensAt+60분)` 안, `upcoming`은 지금부터 24시간 안에 창 시작이 있는지다. `scale=null`·`SMALL`은 무시하고, core 실패는 이전 값을 유지한다. `main.ts`는 `PEAKET_CORE_HTTP_URL`만 있으면 이 갱신을 시작한다(기존 `funnelBaselineFromEnv`의 ClickHouse 조건과 별개).
- 새 게이지 `onsale_window_active`·`onsale_window_upcoming`(라벨 없음, 0/1, ops-svc 레지스트리). `main.ts`에서 `PromOnsaleWindowGauge`를 붙이고 `onsaleWindowFromEnv`에 넘긴다.
- `ops-140.yaml` `ops-140-leak`: 기존 SEV3 넷의 식 끝에 `and on() (max(onsale_window_active or vector(0)) == 0) and on() (max(onsale_window_upcoming or vector(0)) == 0)`를 더하고, 같은 기본 식에 `and on() (max(onsale_window_active or vector(0)) == 1 or max(onsale_window_upcoming or vector(0)) == 1)`를 단 SEV2 넷 `resource_leak_memory_onsale`·`_fds_onsale`·`_handles_onsale`·`_db_connections_onsale`(`for: 1h`, `severity: sev2`, `kind: hygiene`, `summary`는 기존 `$labels.pod`만, `runbook_url` RB-31)을 더한다. 게이지가 없으면 `or vector(0)`으로 0이 되어 SEV3만 운다. "닿을 시각이 창 안"을 정확히 비교하는 대신 24시간 안 예측+24시간 안 창 시작/진행을 보수적으로 올린다 [가정].

### 3.4 이미지 입장 검증 오류 SEV2

- `deploy/platform/observability/prometheus/scrape-kyverno.yaml`(새): `ServiceMonitor`(namespace `kyverno`, selector `app.kubernetes.io/component: admission-controller`, endpoint `metrics-port`/`/metrics`, `interval: 15s`). 실제 포트 이름은 `F011C ⑬` kind 확인으로 고정한다.
- `ops-140.yaml` 새 묶음 `ops-140-image`(30초):
  ```yaml
  - alert: image_admission_verification_error_high
    expr: |
      (sum(rate(kyverno_image_validating_policy_results_total{execution_cause="admission_request",result="error"}[5m]))
        / clamp_min(sum(rate(kyverno_image_validating_policy_results_total{execution_cause="admission_request"}[5m])), 0.001)) > 0.01
    for: 0m
    labels: { severity: sev2, kind: change }
    annotations: { summary: '이미지 입장 검증 오류가 5분 동안 1%를 넘었다', runbook_url: '…/docs/runbooks/RB-27.md', dashboard_url: '/d/peaket-observability-pipeline', description: '…' }
  ```
  Kyverno 1.20의 `kyverno_image_validating_policy_results_total`을 쓴다(2026-12-10 Kyverno 문서 확인). `result="fail"`은 정상 거절이라 세지 않고 `result="error"`만 센다.

### 3.5 대시보드

- `tools/local/dashboards.mjs` `pipelineDashboard()`의 Alertmanager 행 뒤에 시계열 둘: `런북 없음 증가`(`sum(increase(ops_alert_runbook_missing_total[$__range]))`, unit ops)와 `경보 목록 동기화 실패`(`sum(rate(ops_alertmanager_sync_failures_total[$__rate_interval]))`, unit ops). `deploy/local/dashboards/platform/observability-pipeline.json`은 생성기로 다시 만든다.

### 3.6 정본

- `docs/observability.md`: §5 월간 보고에 경로·토큰·항목 넷·`alert-hygiene-report`를, §3 운영 확인 표에 13개월 지우기·보고 한 줄을 더한다.
- `docs/features/control-tower.md` §8: 읽기 전용 경로와 `alert-hygiene-report` 서비스 계정을 exact path로 적는다.
- `docs/data.md` `ops_alert_record.received_at`: 13개월 지우기 작업 이름·지표를 적는다.
- `docs/security/secrets-and-keys.md`: `PEAKET_ALERT_HYGIENE_TOKEN`과 GitHub 앱 개인 키 줄(기존 위생 보고 줄에 토큰 칸을 더한다).
- `docs/architecture.md` 포트 표: ops-svc REST 8080 부르는 쪽에 `alert-hygiene-report`를 더한다(새 포트 없음).

## 4. 시험 계획

시험 이름 앞에 `F011C`와 세부 번호를 단다. 단언 값은 정본·계획에서 읽고 코드 상수를 가져오지 않는다. 시간은 가짜 시계, DB는 Docker 잠금을 잡고 실제 PostgreSQL을 쓴다.

| ID | 파일 | 기대 |
| --- | --- | --- |
| `F011C ①` | `services/ops-svc/test/alert-record-retention.test.ts` | 경계: `received_at`이 `지금−403일−1ms`는 지우고 `−403일`·`−403일+1ms`는 남긴다. `starts_at`이 오래돼도 `received_at`이 새로우면 남는다. FIRING도 기간이 지나면 지운다. 2건 묶음·중단·DB 오류(incomplete=1·overdue best effort·던짐)를 본다. 라벨 `{service:"ops-svc",table:"ops_alert_record"}`, 작업 이름·`when:"window"`, `relay-app.ts` 공장 조립. |
| `F011C ②` | `services/ops-svc/test-int/alert-record-retention.int.test.ts` | 실제 표·역할: `SET ROLE ops_maintenance`로 지우기가 되고 `ops_app`은 DELETE가 거부된다. `received_at` 기준으로만 지운다. |
| `F011C ③` | `tools/ci/alert-rules.test.mjs` | `maintenance_retention_overdue`가 `table!="ops_alert_record"`를 갖고, `ops_alert_record_retention_overdue`가 `{table="ops_alert_record"} > 5*24*3600`·`sev3`·`hygiene`·`for: 5m`다. 기존 `OPS-140-S2-A4`·`S3-A4`의 이름 목록·경보 수(46→47)도 고친다. `alert-check` 0. |
| `F011C ④` | `services/ops-svc/test/alert-hygiene.test.ts` | KST 달 경계, 등급·종류별 수, `onsales`·`alertsPerOnsale`·`sev1PerWeek`(반올림), `unactioned`은 RESOLVED만, 같은 회차 명령 24시간 경계(포함·제외), 보안 사고 경계, 24시간 밖 미연결, `title` 마스킹. |
| `F011C ⑤` | `services/ops-svc/test-int/alert-hygiene.int.test.ts` | 실제 PostgreSQL·실제 컨트롤러: `GET …/hygiene?month=2026-11` 정확한 JSON. 토큰 없음·틀림 401, `month=2026-13` 400, GET만, 쓰기 0. |
| `F011C ⑥` | `services/ops-svc/test/alert-hygiene-report.test.ts` | 가짜 ops HTTP·가짜 GitHub: 2026-12-01T00:00Z 실행→2026-11 보고. 네 항목·마스킹·이슈 지문으로 조치 판정. 같은 달 이슈가 있으면 PATCH만, 없으면 POST+라벨 생성. ops 503이면 GitHub 호출 0·끝 코드 1. GitHub 5xx는 끝 코드 1. |
| `F011C ⑦` | `tools/ci/f011c-report.test.mjs`(새) | CronJob/ExternalSecret/ServiceAccount: 이름·namespace·schedule·timeZone·Forbid·suspend·이미지·명령·환경 값·비밀 참조·인라인 키 없음. `deploy/jobs/README.md` 줄. `port-allow.yaml`의 주체·고르개와 ops-svc REST callers. |
| `F011C ⑧` | `services/ops-svc/test/onsale-window.test.ts` | LARGE/MEDIUM만, 반열림 `[T-10분, T+60분)` 경계(시작 정각 안·끝 정각 밖·1ms 차이), SMALL·null 무시, 24시간 upcoming 경계, core 실패 시 이전 값 유지, ClickHouse 없이도 시작, 60초 틱·stop, 게이지 등록·`main.ts` 조립. |
| `F011C ⑨` | `deploy/platform/observability/test/ops-140.test.yaml`·`ops-140.test.mjs` | 누수 메모리 사례: 게이지 없음/0이면 SEV3만, `active=1` 또는 `upcoming=1`이면 SEV2만, 둘 다 1시간 경계(59m 대기·60m 발생). FD·핸들·DB도 같은 표. |
| `F011C ⑩` | `tools/ci/alert-rules.test.mjs` | 누수 SEV2 이름 넷·`sev2`·`hygiene`·`for: 1h`·식에 `onsale_window_*`·`or vector(0)`; SEV3 넷에 윈도우 제외; 이름 중복 0; 주석 `$labels.pod`만. `OPS-140-S4-A1`·`S5-A1`의 묶음 목록을 넷(flow·leak·hygiene·image)으로, 경보 이름 집합도 고친다. |
| `F011C ⑪` | `ops-140.test.yaml`·`ops-140.test.mjs` | 이미지: 0.9%는 안 울리고 1.1%는 5분 창에서 바로 울린다. `result="fail"`만 있으면 0, `error`와 전체가 없으면 NaN/0으로 안 울린다. `kind: change`. |
| `F011C ⑫` | `tools/ci/kyverno-scrape.test.mjs`(새) | `scrape-kyverno.yaml`의 namespace·selector·endpoint·path·interval. 정적 `alert-check` 0. |
| `F011C ⑬` | `tools/local/e2e/kyverno-metrics.e2e.mjs`(T2, Docker·kind) | 로컬 kind Kyverno `/metrics`에 `kyverno_image_validating_policy_results_total`과 `result`·`execution_cause` 라벨이 있다. 없으면 구현 담당이 멈추고 보고한다(규칙 이름을 바꾸지 않는다). |
| `F011C ⑭` | `tools/local/observability-dashboard.test.mjs` | Alertmanager 행 패널 5개, 새 제목 둘·식 둘, 생성기 `--check`가 커밋된 JSON과 같다. |

## 5. 실패 확인

기준 트리 `dad12dfc2`에서 구현 전에 아래가 실패해야 한다. Docker는 잠금 `lane-obs-F-01-11-close`. 시험 담당이 2026-12-10에 실제로 돌린 결과다.

- **ops-svc 단위**(`test/alert-record-retention.test.ts`·`alert-hygiene.test.ts`·`alert-hygiene-report.test.ts`·`onsale-window.test.ts`): `Test Files 4 failed (4)`, `Tests 21 failed (21)`. `alert-hygiene-report.test.ts`는 `../src/jobs/alert-hygiene-report.js`가 없어 파일 단계에서 실패(0개 실행)했고, 나머지 셋은 새 함수·상수가 `undefined`라 21개가 실패했다. `F011C ①④⑥⑧`.
- **ops-svc 통합**(`test-int/alert-record-retention.int.test.ts`·`alert-hygiene.int.test.ts`): `Test Files 2 failed (2)`, `Tests 6 failed (6)`. ②는 `ops_maintenance` DELETE 권한이 없고(권한 조회 `m_del:false`), `alertRecordRetentionTask`·`alertRecordOverdueSeconds`가 없어 3개 실패. ⑤는 경로가 없어 `GET …/hygiene`이 404이고 401·400 기대도 404로 실패해 3개 실패. `F011C ②⑤`.
- **정적**: `alert-rules.test.mjs` 20개 중 8개 실패(경보 이름 집합·S2·S3· 새 `F011C ③`·S4 ①·S5 ①·`F011C ⑩`), `f011c-report.test.mjs` 4개 모두 실패(CronJob·ExternalSecret·ServiceAccount·메시 파일 없음), `kyverno-scrape.test.mjs` 3개 중 2개 실패(scrape 파일 없음, 규칙 없음. `alert-check` 0은 통과), `observability-dashboard.test.mjs` 2개 모두 실패(Alertmanager 패널 3개). `F011C ③⑦⑩⑫⑭`.
- **promtool**(`ops-140.test.mjs`): `Tests 14`, `pass 12`, `fail 2` — `F011C ⑨`(누수 SEV2 규칙 없음, 6개 사례 모두 `got: nil`)와 `F011C ⑪`(이미지 규칙 없음, 1.1% 사례 `got: nil`)가 실패한다.
- **대시보드**: Alertmanager 행 패널이 3개라 `F011C ⑭`와 기존 `V-T50 ⑦`이 `3 !== 5`로 실패한다(위 정적 2개에 포함).
- `node tools/ci/alert-check.mjs`: 기준 트리에서 **0**이다(현재 규칙 파일이 유효하고 새 규칙이 아직 없기 때문). 구현이 `ops_alert_record_retention_overdue`·누수 SEV2 넷·이미지 규칙을 더한 뒤 다시 0인지 본다.
- `node tools/ci/mesh-policies.mjs --check`: 기준 트리에서 **0**(원천·생성물이 같다). 구현이 `port-allow.yaml`을 고치면 `--write`로 생성물을 함께 만들어야 0이 된다.
- `F011C ⑬`(kind Kyverno 지표): **미실행+이유** — 이 작업 환경에 `kind` 실행 파일이 없어(2026-12-10 확인) 로컬 kind 무대를 세울 수 없었다. `tools/local/e2e/kyverno-metrics.e2e.mjs`를 kind 무대에서 돌려 `kyverno_image_validating_policy_results_total`과 `result`·`execution_cause` 라벨을 확인한다. 못 돌리면 '미실행+이유'로 남기고 규칙 이름을 바꾸지 않는다. CI/kind 창에서 한 번 돌리는 것을 게이트로 남긴다.
- **구현 중 드러난 고정 시험 결함(2026-12-10, `F011C ⑦-1`)**: Kubernetes에서 `restartPolicy`는 파드 템플릿(`cron.spec.jobTemplate.spec.template.spec`)에만 있고 `jobTemplate.spec`에는 없다. 고정 시험이 잘못된 자리(`job.restartPolicy`)를 읽어 구현 담당이 두 자리에 모두 넣게 했다. 시험을 파드 템플릿의 `restartPolicy: Never`만 읽고 `jobTemplate.spec`에는 `restartPolicy`가 없음을 단언하도록 고쳤다. 현재 구현 `385af3e45`의 `deploy/jobs/alert-hygiene-report.yaml`은 잘못된 자리에 `restartPolicy: Never`를 남겨 `node --test tools/ci/f011c-report.test.mjs`가 `tests 4 / pass 3 / fail 1`(⑦-1의 `restartPolicy in job` 단언)이다. 구현 담당이 잘못된 필드를 지우면 4/4다.

## 시험 결과

구현 담당(2026-12-10)이 구현 뒤 다시 돌린 결과다. Docker 잠금은 `lane-obs-F-01-11-close`(`PEAKET_TEST_CONTAINER_PREFIX`)이고, 시험 파일은 고정본 그대로다.

- **ops-svc 단위**(`test/alert-record-retention.test.ts`·`alert-hygiene.test.ts`·`alert-hygiene-report.test.ts`·`onsale-window.test.ts`): `Test Files 4 passed (4)`, `Tests 25 passed (25)`(①6·④8·⑥4·⑧7). 계획 §5의 기준선 21 실패(⑥은 파일 단계 실패로 0개 실행)가 모두 통과로 바뀌었다.
- **ops-svc 전체**(`pnpm --filter @peaket/ops-svc test`): `Test Files 261 passed | 1 failed (262)`, `Tests 2130 passed | 7 skipped (2137)`이고 실패 단언은 0이다. 유일한 실패 묶음은 `test/event-report-domain.test.ts`의 `beforeAll`이 `Hook timed out in 10000ms`로 끝난 것이고, 이 묶음만 단독 실행하면 `7 passed (7)`(8.8초)다. 보고 모듈 import가 이 Windows PC에서 10초에 걸치는 기존 기계 속도 문제이며 F-01-11-close가 바꾸지 않은 파일이다(시험·보고 모듈 무변경).
- **platform**(`pnpm --filter @peaket/platform test`): `Test Files 78 passed | 2 failed (80)`, `Tests 906 passed | 2 failed | 1 skipped (909)`이고 platform typecheck는 0이다. 실패 둘은 `test/grpc-server.test.ts`·`test/metric-rules.test.ts`의 `Test timed out in 5000ms`이고, 둘만 단독 실행하면 `17 passed (17)`(10.2초)이다. 이 PC의 기존 시간 flake이고 이 묶음은 platform 소스를 바꾸지 않았다.
- **ops-svc 통합**(`test-int/alert-record-retention.int.test.ts`·`alert-hygiene.int.test.ts`): `Test Files 2 passed (2)`, `Tests 6 passed (6)`(②3·⑤3). `ops_maintenance` DELETE 성공·`ops_app` DELETE 42501 거부, `GET …/hygiene?month=2026-11` 정확한 JSON·401·400을 실제 PostgreSQL 18에서 봤다.
- **정적**(`node --test tools/ci/alert-rules.test.mjs tools/ci/f011c-report.test.mjs tools/ci/kyverno-scrape.test.mjs tools/local/observability-dashboard.test.mjs`): `tests 29`, `pass 29`, `fail 0`(③⑦⑩⑫⑭). `node tools/ci/alert-check.mjs`는 `규칙 파일 19개(묶음 39개, 경보 137개)` 통과(0).
- **promtool**(`node --test deploy/platform/observability/test/ops-140.test.mjs`): `tests 14`, `pass 14`, `fail 0`(⑨⑪). Docker promtool 고정 판으로 누수 SEV2 여섯 사례(게이지 없음·active·upcoming·FD·핸들·DB)와 이미지 0.9%/1.1%/fail만/시계열 없음을 봤다.
- **대시보드**: `node tools/local/dashboards.mjs --check` → `대시보드 14개가 생성기와 같다`(0). `F011C ⑭`가 Alertmanager 행 패널 다섯과 커밋본=생성기를 본다.
- **⑬ kind Kyverno 지표**(T2): `node tools/local/e2e/kyverno-metrics.e2e.mjs` → `F011C ⑬ 통과: kyverno-svc-metrics:metrics-port/metrics에 kyverno_image_validating_policy_results_total 1줄(admission_request 1, result 1, error 0)`(끝 코드 0). `ensureTool('kind')`로 받은 kind v0.33.0으로 `peaket` 클러스터를 만들고 `node tools/local/cluster.mjs kyverno --env demo`(Kyverno 차트 3.10.0 = appVersion v1.20.0)로 세웠다(F-02-8 무대 `lane-obs-f028`은 쓰지 않았고, 끝난 뒤 클러스터를 지웠다). 이 차트는 지표 서비스가 넷(`kyverno-svc-metrics`가 admission controller, background·cleanup·reports가 따로)이라 고정 시험의 '첫 metrics 포트' 고르기가 background를 먼저 골랐다. 그래서 kind 무대에서 다른 컨트롤러 지표 서비스 셋을 지워 admission controller만 남기고 다시 돌려 통과했다(제품·시험 파일은 바꾸지 않았다. 시험 스크립트의 서비스 선택은 고칠 점으로 보고한다). 지표 이름과 `execution_cause`·`result` 라벨은 계획 §3.4 그대로다.
- **구현 리뷰 반영(restartPolicy 자리)**: `deploy/jobs/alert-hygiene-report.yaml`에서 `jobTemplate.spec.restartPolicy`(잘못된 자리)와 "시험 F011C ⑦-1이 이 자리에서 읽는다" 안내 주석을 지우고, Kubernetes가 요구하는 파드 템플릿 `template.spec.restartPolicy: Never`만 남겼다. `node --test tools/ci/f011c-report.test.mjs` → `tests 4`, `pass 4`, `fail 0`(⑦-1 통과). 정적 넷(`alert-rules`·`f011c-report`·`kyverno-scrape`·`observability-dashboard`) → `tests 29`, `pass 29`, `fail 0`. `node tools/ci/alert-check.mjs` 0, `pnpm lint` 0, `python -X utf8 tools/doc-check/check_all.py` 오류 0(경고 26).
- **Gates**: `pnpm --filter @peaket/ops-svc typecheck` 0, `pnpm lint` 0, `node tools/ci/alert-check.mjs` 0, `node tools/ci/mesh-policies.mjs --check` 0(생성물 2개 같음), `python -X utf8 tools/doc-check/check_all.py` 오류 0(경고 26, 기준선과 같음), `node tools/ci/trace-check.mjs --ids F011C --report <단위 JSON> --report <통합 JSON> --report <정적 JUnit>` → `F011C 통과 41`, `대조 통과: ID 1개(시험 2172개를 봄)`. `roles-check`는 기록 담당 뒤 최종 확인 몫이다.

## 리뷰

### 시험 리뷰

**판정: 고칠 것 5(RV-01~RV-05) 뒤 시험 고정.** 새 시험 ID 14개가 계획 §4의 ID·단언을 갖추었고, 기준 트리 `dad12dfc2`의 실패를 다시 돌려 확인했다(단위 21 실패(21), 통합 6 실패(6), 정적 16 실패(29), promtool 2 실패(14), `⑬` 미실행+이유). 제품·배포 원천은 바뀌지 않았고 `deploy/platform/observability/test/*` 둘은 시험 원천이다. `skip`·`only`·고정 대기·`as any`/`as unknown as`는 없고, 대역은 `as Database` 한 번이다. 다만 아래 다섯은 구현 전에 고쳐야 한다.

- **RV-01(중간, `F011C ⑤`)**: `test-int/alert-hygiene.int.test.ts`의 `d-firing` 씨앗이 `status`를 주지 않아 기본값 `RESOLVED`가 된다. 같은 회차 명령·보안 사고가 없어 `unactioned`에 `d-firing`이 들어가는데 ⑤-1의 정확한 JSON은 `c-unactioned`만 기대해 올바른 구현이 실패한다. `insertAlert({ …, status: 'FIRING' })`로 고친다.
- **RV-02(중간, `F011C ⑧`)**: `test/onsale-window.test.ts` ⑧-2 둘째 절반이 `h.clock.advance(MIN)` 뒤 event 4(`opensAt=NOW+10분+1ms`)를 `active:0·upcoming:1`로 기대한다. 1분 뒤에는 창 시작(`NOW+1ms`)이 이미 지나 `active:1`이다. `advance`를 빼거나 event 4를 `NOW+11분+1ms`로 옮긴다.
- **RV-03(중간, `F011C ⑧`)**: ⑧-1이 `SMALL`·`null`을 무시하는지 격리해 보지 않는다. `LARGE`·`MEDIUM`이 함께 있어 게이지가 0/1인 탓에 규모를 아예 안 거르는 구현도 `{active:1, upcoming:1}`로 통과한다. `SMALL`·`null`만 있는 틱에서 `{0,0}`을 보이는 사례(또는 규모별 사례)를 더한다.
- **RV-04(중간, `F011C ⑧`)**: ⑧-2가 `T+60분`을 창 안(포함)으로 단언하지만 정본 `docs/features/control-tower.md:108`과 기존 `services/ops-svc/src/modules/commands/domain/onsale-window.ts`는 `[T−10분, T+60분)` 반열림이다(`T+60` 정각은 창 밖). 또 ⑧-2 첫 절반은 `T+60` 사례를 `T−10` 사례와 함께 두어 0/1 게이지로는 경계를 가른다. 정본에 맞춰 `T+60`은 창 밖, `T+60−1ms`만 창 안으로 고치고 시험 이름과 계획 §3.3 문구도 반열림으로 맞춘다(정본이 이긴다, §8.6 6).
- **RV-05(중간, `F011C ⑪`)**: `1.1%가 5분 창에서 바로`를 10분에만 본다. `for: 0m`이면 5분에 발생하고 `for: 5m`이어도 10분에는 발생해 구분하지 못한다. 5분(또는 창이 찬 첫 평가, 5m30s)에 `firing`을 보이거나 정적 시험에서 `for: 0m`을 단언한다.
- **RV-06(참고, `F011C ③`)**: `tools/ci/alert-rules.test.mjs` `V-T52 ⑪` 이름이 아직 `경보 46개`인데 목록·단언은 47이다. 이름을 47로 고친다(동작에는 영향 없음).

**고친 것 반영(2026-12-10, 시험 담당)**

- **RV-01**: `d-firing` 씨앗에 `status: 'FIRING'`을 넣었다. ④-4의 'unactioned은 RESOLVED만' 규칙과 맞춰 `d-firing`은 등급·종류별 수(total 4·SEV3 1·hygiene 1)에는 들어가고 `unactioned`에는 들어가지 않는다. 리뷰 문구의 'unactioned에 포함'은 ④-4와 어긋나 시험끼리 모순이 되므로, FIRING을 미조치 목록 밖에 두는 쪽으로 반영하고 ⑤-1 주석에 그 뜻을 적었다.
- **RV-02·RV-04**: ⑧-2에서 `advance(MIN)`을 없애고 반열림 `[T−10분, T+60분)` 경계를 한 틱씩 본다. `T−10분` 정각은 `active:1`, `T−10분+1ms`는 `active:0·upcoming:1`, `T+60분` 정각은 `active:0·upcoming:0`, `T+60분−1ms`는 `active:1`이다. 시험 이름과 계획 §3.3 문구도 반열림으로 맞췄다.
- **RV-03**: ⑧-1 뒤에 `SMALL`·`null`만 있는 틱을 더해 `{active:0, upcoming:0}`을 단언했다.
- **RV-05**: ⑪-1.1%를 5분(창이 다 찬 첫 평가)에 `firing`으로, 같은 시각 `pending`이 없음을 함께 단언했다. `for: 5m`이면 5분에 pending이라 이 시험이 실패한다(10분 발생도 유지).
- **RV-06**: `V-T52 ⑪` 이름의 경보 수를 47로 고쳤다.
- 위 수정 뒤 기준선은 그대로다: 단위 21 실패(①6·④8·⑥0·⑧7), 통합 6 실패(②3·⑤3), 정적 16/29, promtool 14 중 2 실패, ⑬ 미실행+이유.

#### 다시 보기(RV-01~05)

**판정: 시험 재고정.** 고친 7파일은 시험 6개(서비스·도구 4 + `deploy/platform/observability/test/*` 2)와 계획뿐이고 제품·배포 원천은 바뀌지 않았다. 기준선은 그대로다(단위 21 실패(①6·④8·⑥0·⑧7), 통합 6 실패(②3·⑤3), 정적 16/29, promtool 2/14, `⑬` 미실행+이유). `node --check`·`pnpm lint`·doc-check(오류 0/경고 26)·`trace-check --ids F011C`(통과)도 다시 확인했다.

- **RV-01 닫힘**: `d-firing`이 `status: 'FIRING'`이 됐고, ⑤-1은 total 4·SEV3 1·hygiene 1에는 들어가되 `unactioned`에는 `c-unactioned`만 남긴다. 계획 §3.2와 ④-4의 "unactioned는 RESOLVED만"과 일치한다. 첫 리뷰가 `d-firing`을 `unactioned`에 넣는다고 적은 것은 씨앗이 RESOLVED로 남을 때의 결과를 그대로 쓴 것이고, FIRING을 미조치 목록에서 빼는 계획의 뜻을 흐린 잘못이다. 그 문구를 정정한다.
- **RV-02·RV-04 닫힘**: ⑧-2는 `advance` 없이 ①`T−10분` 정각 `active:1`, ②`T−10분+1ms` `{0,1}`, ③`T+60분` 정각 `{0,0}`, ④`T+60분−1ms` `active:1`을 한 틱씩 본다. 계획 §3.3과 시험 이름도 반열림 `[T−10분, T+60분)`으로 맞다.
- **RV-03 닫힘**: ⑧-1이 `SMALL`·`null`만 있는 틱에서 `{0,0}`을 단언한다. 규모를 안 거르는 구현은 이제 실패한다.
- **RV-05 닫힘**: 1.1%가 5분에 `firing`이고 같은 시각 `pending`은 없으며 10분 발생도 남는다. ⑫-2가 `for: 0m`(또는 없음)을 단언한다. 임시 사본에서 같은 규칙을 `for: 0m`으로 돌리면 F011C-I 4묶음이 통과하고, `for: 5m`으로 바꾸면 5분에 pending이 생겨 ⑪이 실패하는 것도 확인했다.
- **RV-06 닫힘**: `V-T52 ⑪` 이름이 `경보 47개`다.
- **새 지적 없음(RV-07 없음)**: 고친 곳에서 새로 약해진 단언이나 제품·배포 원천 변경은 찾지 못했다. `⑬`은 여전히 kind가 없어 미실행+이유이며, 게이트는 그대로다.

#### 리뷰 반영: CronJob restartPolicy(2026-12-10, 시험 담당)

- **문제**: `tools/ci/f011c-report.test.mjs`의 `F011C ⑦-1`이 `const job = cron.spec.jobTemplate.spec; assert.equal(job.restartPolicy, 'Never')`로 잘못된 자리를 읽었다. Kubernetes의 `restartPolicy`는 파드 템플릿(`cron.spec.jobTemplate.spec.template.spec.restartPolicy`)에만 허용되고, `jobTemplate.spec.restartPolicy`는 API 서버가 모르는 필드다. 구현 담당은 시험을 맞추려고 두 자리에 모두 넣었다(`deploy/jobs/alert-hygiene-report.yaml:69-70` 잘못된 자리, `:80` 올바른 자리).
- **고침**: `job.template.spec.restartPolicy === 'Never'`를 단언하고, `assert.ok(!('restartPolicy' in job))`로 `jobTemplate.spec`에 다시 들어오지 않게 막았다. 시험 이름·주석도 "restartPolicy Never는 파드 템플릿에만"으로 고쳤다.
- **기준 실패(현재 구현 `385af3e45`, 잘못된 필드가 남은 상태)**: `node --test tools/ci/f011c-report.test.mjs` → `# tests 4`, `# pass 3`, `# fail 1`, `not ok 1 - F011C ⑦-1 … restartPolicy Never는 파드 템플릿에만 …`. 실패 지점은 `jobTemplate.spec`에 `restartPolicy`가 있다는 단언이다.
- **구현 담당 몫**: `deploy/jobs/alert-hygiene-report.yaml`의 `jobTemplate.spec.restartPolicy` 한 줄을 지운다. 파드 템플릿 쪽은 그대로 둔다. 그 뒤 `f011c-report.test.mjs`가 4/4이고, 정적 29개도 다시 29/29가 된다.

#### 다시 보기(restartPolicy 파드 템플릿)

**판정: 시험 재고정.** 원인·수정·기준 실패를 다시 대조했고, 다른 F011C 시험은 바뀌지 않았다. 고친 파일은 `tools/ci/f011c-report.test.mjs`와 계획 둘뿐이다(`4a2fe1085`).

- **원인**: ⑦-1이 `cron.spec.jobTemplate.spec.restartPolicy`를 읽었다. Kubernetes의 `restartPolicy`는 파드 템플릿(`cron.spec.jobTemplate.spec.template.spec.restartPolicy`)에만 허용되고 `jobTemplate.spec.restartPolicy`는 API 서버가 모르는 필드다. 구현 담당이 두 자리에 모두 넣은 것은 시험이 잘못된 자리를 읽었기 때문이다.
- **수정**: 이제 `job.template.spec.restartPolicy === 'Never'`를 단언하고, `assert.ok(!('restartPolicy' in job))`로 `jobTemplate.spec`에 다시 들어오지 않게 막는다. 시험 이름과 주석도 "restartPolicy Never는 파드 템플릿에만"을 가리킨다. 올바른 테스트 퍼스트다.
- **기준선(현재 구현 `385af3e45`, 잘못된 필드가 남은 상태)**: `node --test tools/ci/f011c-report.test.mjs` → `# tests 4`, `# pass 3`, `# fail 1`(⑦-1의 `restartPolicy in job` 단언). 구현 담당이 `deploy/jobs/alert-hygiene-report.yaml:70`의 잘못된 필드를 지우면 4/4가 된다. 그 위의 "시험 ⑦-1이 이 자리에서 읽는다"는 안내 주석(69행)도 함께 지워야 한다(시험은 필드만 본다).
- **다른 F011C 시험**: `4a2fe1085`는 `tools/ci/f011c-report.test.mjs`와 계획만 바꿨다. ①~⑥·⑧~⑭ 시험 파일은 그대로다.
- **검사**: `node --check`·`pnpm lint` 0, doc-check 오류 0/경고 26. `RV-08` 없음.

**확인했으나 문제 없음**

- `F011C ①`: 403일 경계 양쪽·`received_at`·FIRING·묶음·중단·DB 오류·지표·`relay-app` 조립. `②`: 실제 PostgreSQL 역할과 `ops_app` DELETE 거부, `received_at` 기준. `③`: 새 sev3·hygiene 규칙과 legal 규칙의 표 제외, 47개. `④`: KST 달·`[from,to)`·등급·비율·24시간 명령/사고 경계·마스킹. `⑤`의 토큰 401·month 400·읽기 전용, `⑥`의 PATCH/POST·라벨·503/5xx, `⑦`의 CronJob/ExternalSecret/SA/메시, `⑨`의 SEV2/SEV3 1시간 경계, `⑩`의 이름·라벨·식 조각, `⑫`·`⑭`는 계획과 맞다. `⑬`은 kind가 없어 미실행+이유이며 규칙 이름을 바꾸지 않는 게이트가 맞다.
- `⑧-4`~`⑧-7`, `⑨` FD·핸들·DB, `⑪` 0.9%/fail만/지표 없음, `⑭` 5패널·생성기 `--check`는 의도대로다.

## 6. 게이트

저장소 뿌리에서:

```bash
pnpm exec turbo run build --filter=@peaket/ops-svc^...
pnpm exec turbo run typecheck test --filter=@peaket/ops-svc --filter=@peaket/platform
pnpm lint
node --test tools/ci/alert-rules.test.mjs tools/ci/f011c-report.test.mjs tools/ci/kyverno-scrape.test.mjs
node --test tools/local/observability-dashboard.test.mjs
node --test tools/ci/mesh-policies.test.mjs deploy/platform/mesh/test/mesh-policies.test.mjs
node tools/ci/mesh-policies.mjs --write && node tools/ci/mesh-policies.mjs --check
node tools/ci/alert-check.mjs
node --test deploy/platform/observability/test/ops-140.test.mjs   # Docker promtool
pnpm --filter @peaket/ops-svc test:integration test-int/alert-record-retention.int.test.ts test-int/alert-hygiene.int.test.ts
python -X utf8 tools/doc-check/check_all.py
node tools/ci/roles-check.mjs --base origin/develop --head HEAD
git diff --check
```

- `F011C ⑬`은 kind가 있는 사람/CI에서 한 번. 못 돌리면 '미실행+이유'로 남기고 이미지 규칙을 합치지 않는다.
- 새 규칙·CronJob·scrape 파일은 생성기가 아니라 손으로 쓴 원천이다. 대시보드 JSON·메시 생성물만 `--write`로 만든다.

## 7. 차례

1. 시험 파일 `F011C ①~⑭`를 쓰고 기준 트리 실패를 `## 5`에 채운다(시험 리뷰 뒤 고정).
2. 보존(도메인·`relay-app`·`roles.sql`) → ①; 보고(집계·SQL·컨트롤러·가드) → ④⑤, 작업·GitHub → ⑥, CronJob·ExternalSecret·메시 → ⑦.
3. 누수(게이지·refresher·`main.ts`) → ⑧, 규칙 → ⑩, promtool ⑨; 이미지(scrape → ⑫, 규칙 → ⑪, kind ⑬).
4. 대시보드 ⑭·정본 → 게이트. `BUILD_ORDER`·`PROGRESS`·장부·기록은 감독/기록 담당 몫이다.

## 8. Train notes

- 바탕 `dad12dfc2`(origin/develop). 현재 다음 train 뒤에 별도 train으로 rebase해 쌓는다. 이 계획 커밋은 rebase 전 기준이다.
- 기록은 R-996(그래프 원천 R-995 다음, 현재 다음 train 뒤 별도 train). 이 계획 커밋에는 R 번호를 달지 않는다.
- 계약·생성물 없음. `deploy/platform/mesh/policies.yaml`·`meshless-networkpolicies.yaml`은 `mesh-policies.mjs --write`, 대시보드 JSON은 `dashboards.mjs`, 나머지 규칙·CronJob·scrape는 원천이다.
- 가지 `feature/lane-obs-F-01-11-close`; 이 역할은 push·merge하지 않는다.

## 9. 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_da2a94173ffeu0DU7hO935wLxl | deepseek-v4.1-flash | 2026-12-10T09:33+09:00 | 2026-12-10T10:05+09:00 |
| test | ses_da2998d75ffebmA2FH4ubwGCjh | deepseek-v4.1-flash | 2026-12-10T10:05+09:00 | 2026-12-10T10:30+09:00 |
| review | ses_da2714204ffeQnhnuZSCBp853D | deepseek-v4.1-flash | 2026-12-10T10:30+09:00 | 2026-12-10T10:55+09:00 |
| test | ses_da2998d75ffebmA2FH4ubwGCjh | deepseek-v4.1-flash | 2026-12-10T11:00+09:00 | 2026-12-10T11:25+09:00 |
| review | ses_da2714204ffeQnhnuZSCBp853D | deepseek-v4.1-flash | 2026-12-10T11:05+09:00 | 2026-12-10T11:30+09:00 |
| impl | ses_da23a2e5fffeiH25Ge9cz9p5ht | deepseek-v4.1-flash | 2026-12-10T11:35+09:00 | 2026-12-10T13:00+09:00 |
| test | ses_da2998d75ffebmA2FH4ubwGCjh | deepseek-v4.1-flash | 2026-12-10T13:00+09:00 | 2026-12-10T13:15+09:00 |
| review | ses_da2714204ffeQnhnuZSCBp853D | deepseek-v4.1-flash | 2026-12-10T13:02+09:00 | 2026-12-10T13:20+09:00 |
| impl | ses_da23a2e5fffeiH25Ge9cz9p5ht | deepseek-v4.1-flash | 2026-12-10T13:01+09:00 | 2026-12-10T13:12+09:00 |

## 기록

- **R-996(2026-12-10)**: F-01-11-close를 기록했다. `ops_alert_record` 403일(13×31) 보존 정비 잡(`received_at` 기준, 1만 건 묶음, `maintenance_retention_incomplete`·`overdue_seconds`, `ops_maintenance` 권한, `ops_app` DELETE 회수), 월간 경보 위생 보고(`GET /internal/v1/ops-alerts/hygiene`, KST, `unactioned`=RESOLVED만, GitHub `peaket-alert` 지문 PATCH/POST, `alert-hygiene-report` CronJob/ExternalSecret/SA `suspend: true`), 누수 SEV2(`onsale_window_active`·`onsale_window_upcoming` 게이지, `resource_leak_*_onsale` SEV2 넷, 기존 SEV3 넷 윈도우 밖), Kyverno 이미지 입증 오류 SEV2(scrape·5분 1% 규칙), Alertmanager 패널 둘(총 5)을 닫았다. `F011C ①~⑭`: 단위 25·통합 6·정적 29·promtool 14·대시보드, kind ⑬ 통과(스테이지에서 다른 컨트롤러 지표 서비스 셋을 지워 admission controller 지표 확인 — 고정 e2e가 첫 `metrics-port`를 고르는 시험 결함, 제품·시험 파일 무변경, `peaket` 클러스터 삭제). 남은 것: F-01-6 파이프라인 경보 둘(소유자 결정 GitHub vs Pushgateway), 월간 보고 실제 실행 T4(GitHub 앱 키·Secrets Manager·운영 저장소, `suspend: true`), kind e2e 서비스 선택 시험 수정.
- **장부**: `node tools/ci/ledger.mjs --batch F-01-11 --require`는 기존 `C-T32 ①` ID만(경보 패널 시험은 ②③만 있고 ① 세부 시험이 없다)으로 실패한다. 새 `F011C` 시험은 장부 시나리오 ID가 아니어서 이 범위 밖이고, 기록은 이 상태를 그대로 적는다.

## 감독에게

1. **묶음 크기**: A(보존·월간 보고)와 B(누수·이미지·패널)를 한 묶음으로 두면 약 2.5일 [가정]이다. 추천: 한 계획·시험 묶음, 구현 커밋 둘(A/B). 더 줄이려면 이미지(3.4)를 다음 묶음으로 뺀다.
2. **파이프라인 경보**: 소유자 결정(GitHub vs Pushgateway)이 없다(`handoff-2026-12-09.md:33`). 추천: 이 묶음에서 넣지 않고, 결정 전이면 F-01-11을 `일부 완료`로 두며 '미실행+이유'를 적는다.
3. **월간 보고의 실제 실행**: GitHub 앱 키·Secrets Manager·운영 저장소는 T4다. 추천: 가짜 GitHub 시험과 `suspend: true` CronJob으로 T1을 닫고, 실제 실행은 INF-020/T4에서 켠다. 이 뜻으로 닫아도 되는지 확인.
4. **13개월 구현 값**: 달력 13개월 대신 403일(13×31) [가정]을 쓴다. 보수값이며, 달력 기준을 원하면 알려 준다.
5. **'조치 없이 닫힌' 연결**: 같은 회차 명령 24시간, 보안 경보는 보안 사고 24시간, GitHub `peaket-alert` 지문 이슈 24시간으로 본다(감사 로그 전체를 뒤지지 않는다). 확인.
6. **이미지 규칙**: Kyverno 1.20 `kyverno_image_validating_policy_results_total{execution_cause="admission_request",result="error"}`. `F011C ⑬` kind 확인이 실패하면 규칙을 넣지 않고 '미실행+이유'로 남긴다.
7. **보존 경보 등급**: `ops_alert_record` 지우기 지연은 법정 보존이 아니므로 `sev3`·`hygiene`(5일 초과)로 두고, 기존 legal 규칙에서 이 표만 뺀다. 확인.
8. **새 ADR 없음**: 보고 경로·토큰은 `docs/observability.md` §5·`control-tower` §8의 '읽기 전용 경로'를 exact path로 채우는 것이고, 이미지 규칙은 ADR-0054·RB-27을 따른다.

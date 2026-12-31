# 관측 설정 원천

관측 저장소(지표·로그·요청 기록을 모아 두는 곳)와 exporter(저장소·클라우드의 상태를 Prometheus 형식 지표로 바꿔 내놓는 작은 프로그램), Grafana 연결의 설정 파일이다. 무엇을 왜 그렇게 두는지의 정본은 [docs/observability.md](../../../docs/observability.md) §1 '관측 저장소 설정 원천과 로컬 확인'이다. 이 글은 파일 차례와 쓰는 법만 적는다. 실제 배포(Helm 차트 값, 영역별 복제, 객체 저장소·KMS 권한)는 INF-020이 이 파일을 그대로 싣는다.

## 파일

| 자리 | 무엇 | 검사 |
| --- | --- | --- |
| `mimir/config.yaml` | Mimir 운영 판(인제스터 링 복제·영역 인식) | `observability-stores.mjs` |
| `mimir/runtime-overrides.yaml` | Mimir 테넌트별 보존 | `observability-config.mjs` |
| `mimir/values.yaml`, `mimir/application.yaml` | Mimir 운영 무대 Helm 값(`mimir-distributed` 6.2.3, 고전 구조)·Argo CD Application(T3, ADR-0403) | `f01-10-t3.test.mjs` |
| `loki/config.yaml`, `loki/local.yaml` | Loki 운영 판과 로컬 판(복제·보존·한도·OTLP 색인 라벨) | `observability-stores.mjs` |
| `loki/values.yaml`, `loki/application.yaml` | Loki 운영 무대 Helm 값(7.6.0)·Argo CD Application(T3) | `f01-9-t3.test.mjs` |
| `tempo/config.yaml`, `tempo/local.yaml` | Tempo 운영 판과 로컬 판(쓰기 큐·보존·서비스 그래프·원격 쓰기) | `observability-stores.mjs` |
| `tempo/values.yaml`, `tempo/application.yaml` | Tempo 운영 무대 Helm 값(grafana-community `tempo-distributed` 4.4.0)·Argo CD Application(T3) | `f01-9-t3.test.mjs` |
| `grafana/provisioning/datasources-platform.yaml` | Grafana 운영 데이터 소스와 신호 연결(정본) | 둘 다 |
| `grafana/values.yaml`, `grafana/application.yaml` | Grafana 운영 무대 Helm 값(10.5.15)·Argo CD Application(T3, 데이터 소스 연결 포함) | `f01-9-t3.test.mjs` |
| `access-log/jobs.yaml`, `access-log/retention.yaml` | 법정 접속기록 대조·앵커·사본·파기 작업 값 | `access-log-config.mjs`·`access-log-retention.mjs` |
| `access-log/chart/`, `access-log/application.yaml` | 법정 접속기록 CronJob·복원 Job Helm 무대와 Argo CD Application(T3) | `f01-8-t3.test.mjs` |
| `exporters/postgres-exporter.yaml` | postgres_exporter 이미지와 인자(쿼리 통계) | `observability-stores.mjs` |
| `exporters/yace.yaml` | CloudWatch 내보내기 도구 YACE의 CloudFront 수집 작업 둘 | `observability-stores.mjs` |
| `prometheus/remote-write.yaml` | 클러스터 Prometheus → Mimir 원격 쓰기 | `observability-config.mjs` |
| `prometheus/scrape-gateway-edge.yaml` | gw-queue·gw-fan 프록시의 Envoy 502·504 업스트림 응답을 `gateway_50x_responses_total{distribution}`으로 바꿔 긁기(엣지 502·504 몫, ADR-0403) | `f01-10-t3.test.mjs` |
| `prometheus/scrape-stream-workers.yaml` | 스트림 작업자 다섯(`ops-svc-bot-sample`·`ops-rt`·`analytics-ingest`·`inv-ingest`·`trust-reassess`)의 관리 포트 `/metrics` 긁기. `up{app}`이 '지표 없음' 경보의 근거다 | `scrape-stream-workers.test.mjs` |
| `rules/`, `alerts/` | 기록 규칙과 경보 규칙 | `observability-config.mjs` |
| `alerts/ops-100-deployed.yaml` | 운영·스테이징 Prometheus에만 싣는 경보(결제수단 가명 열쇠 없음 SEV2). local·ci·demo에는 싣지 않는다 | `alert-rules.test.mjs`, `local-alerts.test.mjs` |
| `alertmanager/` | Alertmanager 받는 곳 여섯·경로·Slack 문구 틀, 데드맨 규칙의 받는 곳 | `tools/ci/alertmanager-config.test.mjs`, 플랫폼 통합 시험 |
| `alertmanager/values.yaml`, `alertmanager/application.yaml` | Alertmanager 운영 무대 Helm 값(`prometheus-community/alertmanager` 2.5.3, 원천 설정·문구 틀과 같은 내용)·Argo CD Application(T3, ADR-0403) | `f01-10-t3.test.mjs` |
| `alert-check.yaml` | 경보 규칙 검사의 '그 밖의 긁기 작업' 간격과 규칙 시험 간격 예외 목록(docs/observability.md §4 '검사 방법' ③) | `alert-check.mjs` |
| `grafana/` | Grafana 조직·폴더, 데이터 소스(신호 연결 포함)·대시보드 공급자 | 둘 다 |
| `pyroscope/values.yaml`, `pyroscope/application.yaml` | Pyroscope 운영 무대 Helm 값(`grafana/pyroscope` 2.5.1, S3 버킷·168시간 보존·4040)·Argo CD Application(INF-020 ④⑬, 프로젝트 `peaket-observability`) | `inf020-observability.test.mjs` |
| `collector/k8s/`, `collector/application.yaml` | OTel 수집기 셋 배포(DaemonSet·Deployment·Service·RBAC·Egress NetworkPolicy·설정 ConfigMap·이미지 서명 정책)·Application(`otel` 네임스페이스, 프로젝트 `peaket-platform`) | `inf020-observability.test.mjs`·`mesh-policies.test.mjs` |
| `exporters/k8s/`·`exporters/{kube-state-metrics,node-exporter}/`·`exporters/application.yaml` | postgres_exporter·YACE 배포(Secret 참조만)·kube-state-metrics·node_exporter 공식 차트 Application(`otel` 네임스페이스) | `inf020-observability.test.mjs` |
| `exporters/clickhouse-prometheus.yaml` | ClickHouse 서버 Prometheus 절(9363·`/metrics` 자리) | `inf020-observability.test.mjs` |
| `prometheus/scrape-*.yaml` | 수집기 `:8888`·exporter·ClickHouse·MSK 열린 모니터링·일반 15초 긁기(`slo-fast` 다섯·`telemetry-ingest` 제외) | `inf020-observability.test.mjs` |
| `prometheus/application.yaml`·`rules-application.yaml`·`alerts-application.yaml` | 긁기 매니페스트·기록 규칙·경보 규칙을 싣는 Argo CD Application | `inf020-observability.test.mjs` |
| `mimir/rules-sync/`, `mimir/rules-sync-application.yaml`, `mimir/measurements.yaml` | Mimir 규칙(28일 예산)을 raw 테넌트 규칙 API로 올리는 ConfigMap·Job·Application과 ADR-0120 측정 항목 | `inf020-observability.test.mjs` |
| `tempo/msk-iam.yaml` | Tempo 전용 MSK IAM 역할·세션·토픽 계획(자리 표시자만, 실제 IAM은 T4) | `inf020-observability.test.mjs` |

검사는 저장소 뿌리에서 돌린다. 어긋나면 tools-check가 병합 전에 막는다.

```bash
node tools/ci/observability-stores.mjs --check
node tools/ci/observability-config.mjs --check
```

## 로컬 판 겹치기

Loki·Tempo는 설정 파일을 하나만 읽는다. 그래서 운영 판(`config.yaml`) 위에 로컬 판(`local.yaml`)을 겹쳐 한 파일로 만든다. 표(키와 값의 묶음)는 키마다 합치고, 목록과 값은 로컬 판이 통째로 바꾸며, 로컬 판에 `null`로 적은 키는 지운다. 로컬 판은 한도·라벨·보존을 덮지 않는다. 그래서 Docker로 띄운 로컬 판이 운영 판의 한도와 라벨을 그대로 시험한다.

```bash
node tools/ci/observability-stores.mjs --render loki > loki.yaml
node tools/ci/observability-stores.mjs --render tempo > tempo.yaml
```

## 시험에 쓰는 이미지

플랫폼 통합 시험(`packages/platform/test-int/`의 `tempo-service-graph`·`loki-labels`·`loki-limits`·`postgres-exporter`, V-T50 ③④⑤·V-T30 ④)이 아래 판으로 띄운다. 값의 원본은 시험 도우미 `packages/platform/test-int/observability-stores.ts`의 상수이고, 판을 올리면 그 상수와 이 표를 함께 고친다. postgres_exporter는 `exporters/postgres-exporter.yaml`의 `image`가 같은 값이어야 한다(V-T50 ⑤가 본다).

| 도구 | 이미지 |
| --- | --- |
| Loki | `grafana/loki:3.7.10@sha256:b43c257ccfc925d4a50b8717cac61a3b51df8c48d01847936057e5c4075a24a7` |
| Tempo | `grafana/tempo:3.1.1@sha256:64e2fbd56d9c2b3412a4b430a58ea59e91a670b1e75f920a0c702213ad145044` |
| Prometheus | `prom/prometheus:v3.14.0@sha256:e906cef998316bbe319f98711e1b4d8613ad37e14b08ff831d7036e77b7464f9`(`deploy/local/observability.yaml`과 같은 판) |
| postgres_exporter | `prometheuscommunity/postgres-exporter:v0.21.1@sha256:3b8e05a84282cd1199ad2fb6c66f362738bf4c68c1547d8f4226a34a7dd6d8d7` |
| PostgreSQL | `postgres:18-alpine`(`packages/platform/test-int/postgres.ts`) |

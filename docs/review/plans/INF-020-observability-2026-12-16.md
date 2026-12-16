# 작업 계획: INF-020-observability-2026-12-16 — 관측 수집기·저장소·exporter·SLO 규칙 배포 자리와 대조 시험을 갖춘다

- **묶음**: `INF-020-observability-2026-12-16`(INF-020 넘겨받은 몫 ④⑤⑦⑧⑨⑫⑬⑭). 코드·시험·문서 묶음이고 시험 먼저다(계획 → 시험(구현 전 기준 실패 확인) → 시험 리뷰 → 구현 → 기록, `docs/architecture.md` §8.6, ADR-0372).
- **바탕**: `origin/develop` `ab91b6994` 위의 작업 가지 `feature/lane37-INF-020-observability-2026-12-16`, 작업 폴더 `D:/ticketpass/.claude/worktrees/lane37-inf020-observability-2026-12-16`.
- **정본**: `docs/BUILD_ORDER.md` 833행 INF-020 ④⑤⑦⑧⑨⑫⑬⑭, `docs/observability.md` §1·§4·§5·§7·§8·§9·§10, `docs/devops.md` §5.2(네임스페이스 지도: `observability`=관측 저장소, `otel`=수집기·exporter)·§9.4·§10.4, `docs/infra.md` §4·§9, `docs/architecture.md` §5 '포트별 허용 표', `docs/security/asvs/delivery.md` 16.1.1·16.2.2·16.2.3·16.2.4, `docs/security/auth-controls.md` AC-T7 ④, ADR-0076·0077·0078·0120·0125·0356, `deploy/projects/appprojects.yaml`.
- **말 풀이**: **수집기**는 텔레메트리(추적·로그)를 받아 저장소로 보내는 OpenTelemetry Collector 셋(노드마다 도는 에이전트, 꼬리 표본·2차 마스킹을 맡는 게이트웨이, 쿠버네티스 이벤트를 읽는 클러스터)이다. **exporter**는 저장소·클라우드의 상태를 Prometheus 형식 지표로 바꿔 내놓는 작은 프로그램(postgres_exporter, YACE, kube-state-metrics, node_exporter, ClickHouse Prometheus 절, MSK 열린 모니터링)이다. **Argo CD Application**은 Git에 적은 매니페스트·Helm 값을 클러스터에 맞추는 배포 단위다.
- **손대지 않는 곳**: 기록 문서(`docs/PROGRESS.md`·`docs/progress-archive.md`·`docs/review/consistency-review.md`·`docs/00-summary.md`)와 `docs/BUILD_ORDER.md`는 기록 커밋에서만 고친다. 실제 AWS `plan`/`apply`·계정 ID·자격 증명·kind/실제 클러스터 동기화·Helm 설치·Prometheus/Grafana/Loki/Tempo/Mimir/Pyroscope 런타임 확인(T4)은 하지 않는다.

## 지금 모습

- `deploy/platform/observability/{loki,tempo,mimir,grafana,alertmanager,access-log}/application.yaml` 여섯은 `project: peaket-platform`을 쓰지만 `deploy/projects/appprojects.yaml`의 `peaket-platform` destinations에 `observability` 네임스페이스가 없다. 같은 파일의 `peaket-observability`가 `observability`·`platform`을 destination으로 갖고 관측 저장소 설명을 달고 있다.
- `deploy/platform/observability/collector/`에는 설정 원천(`agent.yaml`·`gateway.yaml`·`cluster.yaml`·`access-log.yaml`, `generated/`, `local/`, `README.md`)만 있고 DaemonSet·Deployment·Service·ServiceAccount·RBAC·NetworkPolicy·Argo CD Application이 없다. 설정은 아직 `otel-gateway-headless.observability`·`otel-gateway.observability.svc`·`lease_namespace: observability`를 가리킨다. 수집기 `:8888`을 긁는 PodMonitor와 이미지 서명 확인 정책도 없다.
- `deploy/platform/observability/pyroscope/`가 없다. Grafana 데이터 소스·메시 정책 기대만 문서에 있다. `infra/stacks/staging/observability.tf`의 버킷 지도에는 `loki`·`tempo` 둘뿐이다.
- `deploy/platform/observability/exporters/`에는 `postgres-exporter.yaml`·`yace.yaml` 원천 둘뿐이고 배포·긁기 설정이 없다. kube-state-metrics·node_exporter·ClickHouse Prometheus 절·MSK 열린 모니터링·Mimir 측정 항목·Tempo MSK IAM 계획 파일이 없다. `infra/modules/cloudfront-waf/main.tf`의 CloudFront 배포 여덟에는 `peaket.io/distribution` 태그가 없다.
- `deploy/platform/observability/prometheus/`에는 5초 `slo-fast`와 몇몇 예외 긁기만 있고 일반 15초 긁기 작업, exporter·저장소 자체 지표 긁기, 규칙/PodMonitor를 적용하는 Argo CD Application이 없다. `mimir/rules/slo-budget28d.yaml`을 Mimir 규칙 저장소에 올리는 매니페스트가 없다.
- `deploy/platform/observability/grafana/values.yaml`의 `dashboardProviders`는 `PEAKET` 하나(`/var/lib/grafana/dashboards/peaket`)뿐이라 `provisioning/dashboards.yaml`의 폴더 여섯(`queue`·`purchase`·`ticketing`·`bot-detection`·`platform`·`onsale`)과 마운트가 어긋난다.
- `deploy/platform/mesh/port-allow.yaml`에는 `loki`·`pyroscope` 수신 정책이 없고, `deploy/platform/mesh/namespaces.yaml`에 `otel` 네임스페이스가 없다. `tools/ci/gitops-check.mjs`의 `MESH_NAMESPACES`와 메시 시험의 목록도 싱크가 필요하다.
- Grafana SSO 신원 공급자·비밀 경로의 구체 값은 정본에 없다(`docs/observability.md` §9 'Grafana 권한'은 신원 공급자를 쓴다는 [가정]과 그룹 이름 자리만 두고 실제 연결은 INF-020에서 확정한다고 적는다). 정본이 정하지 않은 공급자·비밀 경로를 지어 넣지 않고, 남은 설계 결정으로 기록한다.

## 목표와 비목표

목표:

1. **Argo CD AppProject 정합(④⑬ 일부)**: 관측 저장소·규칙·Pyroscope·Prometheus 긁기 Application은 `peaket-observability`(destination `observability`)로, `otel` 네임스페이스의 수집기·exporter Application은 `peaket-platform`(destination `otel`)으로 맞춘다. `peaket-platform` clusterResourceWhitelist에 수집기 이미지 확인 `ImageValidatingPolicy`(`policies.kyverno.io`)를 더한다.
2. **④⑫ OTel 수집기 배포·긁기·서명 확인**: `deploy/platform/observability/collector/k8s/`에 에이전트 DaemonSet(호스트 로그·경로, `K8S_NODE_NAME`, `PEAKET_CLUSTER` 자리), 게이트웨이 Deployment 복제 3(관측 풀·우선순위), 클러스터 Deployment 복제 2(리더 Lease), ServiceAccount·RBAC, Service `otel-gateway`(:4317/:4318/:8888)와 헤드리스 `otel-gateway-headless`, 네트워크 나감 정책(들어옴 규칙 없음), 설정 ConfigMap 셋(원천과 같은 내용), `ImageValidatingPolicy`(이미지 서명·다이제스트, otel 네임스페이스)를 둔다. 설정 원천의 `observability` 네임스페이스 참조를 `otel`로 고치고 `prometheus/scrape-otel-collectors.yaml`로 `:8888/metrics`를 15초마다 긁는다. 수집기 Application은 `deploy/platform/observability/collector/k8s`를 `otel`에 적용한다.
3. **④⑬ Pyroscope·저장소 버킷**: `deploy/platform/observability/pyroscope/{values.yaml,application.yaml}`(공식 `grafana/pyroscope` 2.5.1, 복제 2, 관측 풀, S3 버킷 `peaket-obs-pyroscope-profiles`, 보존 168h, 자체 인증 없음, alloy/minio 끔, ServiceMonitor 15초)을 더하고, `infra/stacks/staging/observability.tf` 버킷 지도와 `variables.tf`에 Pyroscope 버킷 변수를 더한다.
4. **④⑬ exporter·ClickHouse·MSK 열린 모니터링·측정 항목·Tempo MSK IAM 자리**:
   - `exporters/k8s/`에 postgres_exporter(원천 이미지·인자 그대로, 접속 주소는 Secret 참조만)·YACE(원천 설정 ConfigMap 그대로, 이미지·지역 고정) Deployment·Service를 두고 Application을 붙인다.
   - kube-state-metrics·prometheus-node-exporter 공식 차트 Application·값(판 고정, 관측 풀, node_exporter에 `--collector.timex --collector.netstat`)을 두고, `prometheus/scrape-exporters.yaml`(15초)·`scrape-clickhouse.yaml`(9363·`/metrics`)·`scrape-msk-open-monitoring.yaml`(11001·https·자리 표시자), `exporters/clickhouse-prometheus.yaml`을 둔다.
   - `mimir/measurements.yaml`에 ADR-0120 결정 5의 측정 항목을 적고, `tempo/msk-iam.yaml`에 Tempo 전용 MSK IAM 역할·세션·토픽 계획(자리 표시자만)을 두며 `tempo/values.yaml`에 역할 ARN 자리 환경 값을 더한다.
5. **④ CloudFront 태그·mesh 정책**: `infra/modules/cloudfront-waf/main.tf`의 배포 여덟에 `tags = { Name = "peaket-<배포>", "peaket.io/distribution" = "<배포>" }`를 달아 YACE 두 번째 작업의 `^(queue|api)$`와 맞춘다. `tools/ci/mesh-policies.mjs`에 포트 종류 `ingest`를 더하고 `port-allow.yaml`에 `otel-gateway`·`otel-cluster`·`grafana` 부르는 쪽과 `loki`(3100: 게이트웨이·클러스터 수집기·Grafana·Prometheus), `pyroscope`(4040: Grafana·Prometheus·Node 서비스들) 작업을 더해 생성 파일 둘을 `--write`로 다시 만든다. `namespaces.yaml`·`gitops-check.mjs`·메시 시험·`docs/architecture.md` §5 표를 맞춘다.
6. **⑤ 대조 시험(정적으로 가능한 몫)**: 새 `tools/ci/inf020-observability.test.mjs`와 기존 시험 고침으로 16.1.1 로그 목록·보존, 16.2.3 목록 밖 내보내기 금지(허용 목록 밖 exporter·호스트 없음), AC-T7 ④ 정적 연결(HIBP 경로 틀·PII 처리·기존 런타임 시험), 16.2.2 `node_timex_offset_seconds` 원천(node_exporter), 16.2.4 Loki 라벨 넷·Grafana 주석/Loki 데이터 소스, Pyroscope·exporter·수집기·SLO 규칙 배포 자리를 둔다.
7. **⑦⑧⑨⑭ 배포 자리 보완**: Grafana `values.yaml`의 대시보드 공급자·ConfigMap 마운트를 `provisioning/dashboards.yaml`과 맞춰 온세일 주석 대시보드가 Loki 데이터 소스와 함께 실리게 한다. Mimir 규칙을 raw 테넌트 규칙 API로 올리는 ConfigMap·Job(`mimir/rules-sync/`)과 Application, 규칙·경보·Prometheus 긁기 Application, 15초 일반 긁기 PodMonitor(`scrape-general.yaml`, `slo-fast` 다섯과 `telemetry-ingest` 제외)를 더한다. Grafana SSO는 정본에 구체 공급자·비밀 경로가 없어 값을 지어 넣지 않고 남은 결정으로 적는다.

비목표:

- 실제 AWS `plan`/`apply`, 계정 ID·ARN 실값, 자격 증명·Secret 값, EKS Pod Identity 연결 생성, Argo CD 동기화, Helm 차트 내려받기·렌더·설치, kind/실제 클러스터 배포·Grafana/Loki/Tempo/Mimir/Pyroscope 런타임 확인(T4 미실행).
- Grafana SSO 신원 공급자·Client ID/Secret·비밀 경로의 발명. 정본 확인 뒤 별도 결정·구현으로 남긴다.
- `deploy/data`·`infra/modules/msk-iam`의 기존 워크로드 계획 변경(Tempo 권한은 `tempo/msk-iam.yaml` 계획으로만 둔다). `services/` 코드·`packages/` 변경.

## 고칠 방향

### 1. AppProject 정합

- `loki`·`tempo`·`mimir`·`grafana`·`alertmanager`·`access-log`·새 `pyroscope`·`mimir/rules-sync-application.yaml`·`prometheus/application.yaml`·`rules-application.yaml`·`alerts-application.yaml`은 `project: peaket-observability`, `destination.namespace: observability`.
- `collector/application.yaml`·`exporters/application.yaml`·`exporters/kube-state-metrics/application.yaml`·`exporters/node-exporter/application.yaml`은 `project: peaket-platform`, `destination.namespace: otel`.
- `deploy/projects/appprojects.yaml`의 `peaket-platform.spec.clusterResourceWhitelist`에 `{ group: policies.kyverno.io, kind: ImageValidatingPolicy }`를 더하고 `deploy/projects/test/projects.test.mjs`·`tools/ci/f01-9-t3.test.mjs`·`tools/ci/f01-10-t3.test.mjs` 기대를 맞춘다.

### 2. 수집기 배포(`collector/k8s/`·`collector/README.md`)

- `agent.yaml`: 해석기 `service: otel-gateway-headless.otel`, `endpoint: otel-gateway.otel.svc:4317`, 제외 경로 `/var/log/pods/otel_otel-*/*/*.log`.
- `access-log.yaml`: 제외 경로 셋을 `/var/log/pods/otel_otel-*/*/*.log`로.
- `cluster.yaml`: `lease_namespace: otel`.
- `collector/k8s/collector.yaml`(다중 문서): Namespace는 AppProject `CreateNamespace=true`와 mesh `namespaces.yaml`에 `otel`을 두므로 별도 Namespace 객체를 만들지 않는다. ServiceAccount `otel-agent`·`otel-gateway`·`otel-cluster`, ClusterRole/ClusterRoleBinding `otel-agent`(pods·namespaces·replicasets get/list/watch), ClusterRole/ClusterRoleBinding `otel-cluster`(events get/list/watch), Role/RoleBinding `otel-cluster`(leases get/watch/update), ConfigMap `otel-agent`(agent.yaml·access-log.yaml), `otel-gateway`(gateway.yaml·generated/tail-sampling.yaml·generated/pii-masking.yaml), `otel-cluster`(cluster.yaml), DaemonSet `otel-agent`(hostNetwork, `/var/log/pods` read-only hostPath, `/var/lib/otelcol` hostPath, `K8S_NODE_NAME` downward API, `PEAKET_CLUSTER` 자리, args `--config=/etc/otelcol/agent.yaml --config=/etc/otelcol/access-log.yaml`), Deployment `otel-gateway`(replicas 3, 관측 풀, priorityClass `peaket-addon`, env `PEAKET_CLUSTER` 자리, args `--config=/etc/otelcol/gateway.yaml --config=/etc/otelcol/generated/tail-sampling.yaml --config=/etc/otelcol/generated/pii-masking.yaml`), Deployment `otel-cluster`(replicas 2, 관측 풀, priorityClass, args cluster.yaml), Service `otel-gateway`(ClusterIP, ports grpc 4317·http 4318·metrics 8888) 및 `otel-gateway-headless`(clusterIP None, 4317), NetworkPolicy `otel-collectors`(policyTypes [Egress]만, DNS·관측 저장소·otel 4317·443 허용; 들어옴 규칙 없음).
- 이미지 `docker.io/otel/opentelemetry-collector-contrib:0.165.0@sha256:e40d61f10c9a617cca1ffd1be4d7e2b3a4b0f0001798ff07e58cabe82e618cea`(README 고정 값).
- `collector/k8s/collector-image-policy.yaml`: `ImageValidatingPolicy` `peaket-otel-collector-image`, namespace `otel` 파드 CREATE만, `matchImageReferences`에 `docker.io/otel/opentelemetry-collector-contrib:*`, `validationConfigurations.required: true`·`verifyDigest: true`, cosign keyless attestor(공급자 저장소·워크플로 신원은 [가정, T4 확인] 주석), `validationActions: [Deny]`, `failurePolicy: Fail`.
- `collector/application.yaml`(directory `deploy/platform/observability/collector/k8s`, project `peaket-platform`, namespace `otel`), `prometheus/scrape-otel-collectors.yaml`(PodMonitor, `namespaceSelector.matchNames: [otel]`, selector `app.kubernetes.io/name: otel-collector`, port `metrics`, `/metrics`, 15s).

### 3. Pyroscope·저장소 버킷

- `pyroscope/values.yaml`: `pyroscope.replicaCount: 2`, `nodeSelector {peaket.io/pool: observability}`, toleration 관측 풀, `priorityClassName: peaket-addon`, `podDisruptionBudget.enabled: true`, `structuredConfig.storage` S3(`endpoint: s3.ap-northeast-2.amazonaws.com`, `region: ap-northeast-2`, `bucket_name: peaket-obs-pyroscope-profiles`), `structuredConfig.limits.retention_period: 168h`·`max_query_lookback: 168h`, `service.port: 4040`, `alloy.enabled: false`, `agent.enabled: false`, `minio.enabled: false`, `serviceMonitor.enabled: true` interval 15s.
- `pyroscope/application.yaml`: `grafana/pyroscope` 2.5.1, 값 파일, namespace observability, project `peaket-observability`.
- `infra/stacks/staging/observability.tf`: `local.observability_buckets`에 `pyroscope` 항목, `variables.tf`에 `pyroscope_bucket_name` 기본값 `peaket-obs-pyroscope-profiles`.

### 4. exporter·ClickHouse·MSK 열린 모니터링·측정 항목·Tempo MSK IAM

- `exporters/k8s/exporters.yaml`: ConfigMap `yace-config`(`config.yml` = 원천 `yace.yaml`), Deployment/Service `postgres-exporter`(이미지·args는 `postgres-exporter.yaml`과 같음, `DATA_SOURCE_NAME`은 `secretKeyRef: peaket-postgres-exporter/data-source-name`, port `metrics` 9187), Deployment/Service `yace`(image `ghcr.io/nerdswords/yet-another-cloudwatch-exporter:v0.68.0`, `AWS_REGION=us-east-1`, `/config/config.yml`, port `metrics` 5000). `exporters/application.yaml`은 `exporters/k8s`를 `otel`에 적용.
- `exporters/kube-state-metrics/{values.yaml,application.yaml}`(`prometheus-community/kube-state-metrics` 9.2.0, `otel`, 관측 풀, `prometheus.monitor.enabled: false`), `exporters/node-exporter/{values.yaml,application.yaml}`(`prometheus-community/prometheus-node-exporter` 6.0.0, `otel`, `extraArgs: ['--collector.timex', '--collector.netstat']`, `service.port 9100`, `prometheus.monitor.enabled: false`).
- `exporters/clickhouse-prometheus.yaml`: ClickHouse 서버 Prometheus 절 `prometheus: { endpoint: '0.0.0.0:9363', metrics: true, events: true, asynchronous_metrics: true, status_info: true }`.
- `prometheus/scrape-exporters.yaml`(ServiceMonitor/pod monitor multi-doc: postgres-exporter·yace·kube-state-metrics·node_exporter 각 15초), `scrape-clickhouse.yaml`(PodMonitor namespace `data`, selector `app.kubernetes.io/name: clickhouse`, port `metrics`, `/metrics`, 15s), `scrape-msk-open-monitoring.yaml`(`ScrapeConfig`, https, static target 자리 `<msk-broker-1>:11001` 등, 15s).
- `mimir/measurements.yaml`: ADR-0120 결정 5의 측정 항목(테넌트별 하루 저장량 raw·agg5m, 활성 시계열 수, compactor·store-gateway CPU·메모리, 28일 예산 규칙 1회 평가 시간, 부품별 운영 시간).
- `tempo/msk-iam.yaml`: 역할 이름 `peaket-msk-tempo`, ARN `arn:aws:iam::<ACCOUNT_ID>:role/peaket-msk-tempo`, 세션 이름 `tempo-{env}`, 클러스터 `observability`, 토픽 `tempo-ingest`, 자격 파일 경로, [가정] 주석. `tempo/values.yaml` `defaults.extraEnv`에 `PEAKET_OBS_KAFKA_MSK_ROLE_ARN` 자리와 `AWS_REGION=ap-northeast-2`를 더하고 주석을 계획 파일로 잇는다.

### 5. CloudFront 태그·mesh 정책

- `infra/modules/cloudfront-waf/main.tf`: 배포 여덟(`www`·`queue`·`queue_files`·`api`·`partner`·`console`·`scanner`·`developers`) 블록마다 `tags = { Name = "peaket-<이름>", "peaket.io/distribution" = "<이름, queue_files는 queue-files>" }`. `queue`·`api` 값이 YACE `^(queue|api)$`와 맞는다.
- `tools/ci/mesh-policies.mjs`: `PORT_KINDS = ['rest', 'grpc', 'control', 'webhook', 'metrics', 'ingest']`.
- `deploy/platform/mesh/port-allow.yaml`:
  - `callers`: `otel-gateway`(`cluster.local/ns/otel/sa/otel-gateway`, meshless `otel`/`app.kubernetes.io/name: otel-gateway` + component service), `otel-cluster`(같은 꼴), `grafana`(`cluster.local/ns/observability/sa/grafana`, meshless `observability`/`app.kubernetes.io/name: grafana` + component service).
  - `workloads`: `loki`(namespace observability, podLabels `app.kubernetes.io/name: loki`, `ingest {port: 3100, callers: [otel-gateway, otel-cluster, grafana, prometheus]}`), `pyroscope`(namespace observability, podLabels `app.kubernetes.io/name: pyroscope`, `ingest {port: 4040, callers: [prometheus, grafana, admission-ctrl, core-svc, identity-svc, image-worker, ops-svc, payment-svc, purchase-svc, queue-svc, realtime-gw, seatmap-worker, ticket-svc, trust-svc]}`).
- `deploy/platform/mesh/namespaces.yaml`에 `otel` 앰비언트 네임스페이스 추가, `tools/ci/gitops-check.mjs` `MESH_NAMESPACES`·`deploy/platform/mesh/test/mesh-policies.test.mjs`(`AMBIENT_NAMESPACES`·`NAMESPACE_OF`·`WORKLOADS`·`serviceLabels`·`INGEST_*`·`METRICS_RECEIVERS`·`ALL_PORTS`·`wantPorts`·MS-10/MS-16) 맞춤, 생성 파일 둘은 `node tools/ci/mesh-policies.mjs --write`로 다시 만든다. `docs/architecture.md` §5 포트별 허용 표에 로그·프로파일 수신 포트 행을 더한다.

### 6. Grafana·SLO 규칙·긁기 Application

- `grafana/values.yaml`: `dashboardProviders.dashboardproviders.yaml.providers`를 `provisioning/dashboards.yaml`의 여섯 공급자(orgId 1, `folder`, `folderUid`, `path /var/lib/grafana/dashboards/<uid>`)와 같이 맞추고, `extraConfigmapMounts`를 폴더별 ConfigMap 마운트 여섯으로 맞춘다(ConfigMap 실제 생성은 T4 주석).
- `prometheus/scrape-general.yaml`: PodMonitor `general`, namespace observability, `matchLabels: {'app.kubernetes.io/component': 'service'}`, `matchExpressions`로 `app.kubernetes.io/name` NotIn `[queue-svc, purchase-svc, payment-svc, admission-ctrl, realtime-gw, telemetry-ingest]`, endpoint port `management`, `/metrics`, 15s, relabel `app` from pod name label. (다섯 `slo-fast` 대상과 전용 5초 작업이 있는 `telemetry-ingest`를 뺀다.)
- `prometheus/application.yaml`(directory path `deploy/platform/observability/prometheus`, include `scrape-*.yaml`, project `peaket-observability`, namespace observability), `rules-application.yaml`(path `.../rules`), `alerts-application.yaml`(path `.../alerts`).
- `mimir/rules-sync/rules-sync.yaml`(ConfigMap `mimir-rules-raw`의 `slo-budget28d.yaml` = 원천 `mimir/rules/slo-budget28d.yaml`, Job `mimir-rules-sync`는 Argo 동기화 훅으로 curl 이미지가 `POST http://mimir.observability.svc:8080/prometheus/config/v1/rules/slo-budget28d`에 `X-Scope-OrgID: raw`·`Content-Type: application/yaml`로 그 파일을 올린다), `mimir/rules-sync-application.yaml`(path `.../mimir/rules-sync`, project `peaket-observability`, namespace observability).

### 7. 시험

- 새 `tools/ci/inf020-observability.test.mjs`에 `INF020-OBS ①`~`⑩` 시험(아래 표).
- 기존 시험 고침: `tools/ci/f01-9-t3.test.mjs`·`tools/ci/f01-10-t3.test.mjs`의 project 기대(`peaket-observability`), `deploy/projects/test/projects.test.mjs`의 platform whitelist 기대(`policies.kyverno.io/ImageValidatingPolicy`), `deploy/platform/mesh/test/mesh-policies.test.mjs`의 Loki·Pyroscope ingest 포트/호출자/네임스페이스 기대.
- `docs/observability.md` §1 배포 문단·§9(SSO 남은 결정 표시는 유지)과 `deploy/platform/observability/README.md` 파일 차례를 구현과 맞춘다.

## 시험 목록(시험 먼저, ADR-0372)

| ID | 파일 | 지킬 것 | 기준 트리 기대 |
| --- | --- | --- | --- |
| INF020-OBS ① | `tools/ci/inf020-observability.test.mjs` | 기존 관측 Application 여섯과 새 저장소·규칙·긁기 Application은 `peaket-observability`, 수집기·exporter Application은 `peaket-platform`+`otel`; AppProject destinations·whitelist(ImageValidatingPolicy 포함) | 실패(기존 여섯 project가 `peaket-platform`, 새 Application·whitelist 없음) |
| INF020-OBS ② | `tools/ci/inf020-observability.test.mjs` | `collector/k8s` DaemonSet·Deployment 복제·Service·RBAC·Egress-only NetworkPolicy·ConfigMap 원천 동기·이미지 다이제스트·otel 네임스페이스 설정 참조·`scrape-otel-collectors` 15초 `:8888` | 실패(배포 매니페스트·PodMonitor 없음) |
| INF020-OBS ③ | `tools/ci/inf020-observability.test.mjs` | 수집기 `ImageValidatingPolicy`(otel·다이제스트·서명), `tempo/msk-iam.yaml` 역할·토픽·세션 자리 표시자와 `tempo/values.yaml` 환경 값, 12자리 계정 ID 없음 | 실패(정책·계획·환경 값 없음) |
| INF020-OBS ④ | `tools/ci/inf020-observability.test.mjs` | delivery 16.1.1 로그 목록·보존(관측 §9 정형 로그 30일·트레이스 14일·프로파일 7일·k8s 이벤트 30일·진단 증거 14일과 Loki/Tempo/Pyroscope/증거 `lifecycle.json` 값 일치)과 16.2.3 목록 밖 exporter·호스트 없음(수집기 셋의 exporter 허용 목록·내부 호스트만·debug/zpages/pprof 없음, 수집기 filelog 입력 경로 목록) | 실패(Pyroscope 값·증거/수집기 배포 대조 파일 없음) |
| INF020-OBS ⑤ | `tools/ci/inf020-observability.test.mjs` | AC-T7 ④ 정적 연결: HIBP 어댑터 `/range/{prefix}`·`Add-Padding`·provider·traceparent 미전달, 기존 런타임 시험 `AC-T7③`, 게이트웨이 2차 마스킹·Loki 라벨 처리기 존재, 수집기 설정에 SHA-1 접두사 속성 없음 | 실패(수집기 배포·정적 대조 없음, 기존 런타임 시험 문자열만 있음) |
| INF020-OBS ⑥ | `tools/ci/inf020-observability.test.mjs` | 16.2.2 `node_timex_offset_seconds` 원천: node-exporter 공식 차트 판·`--collector.timex`/`--collector.netstat`·9100·15초 긁기, kube-state-metrics 9.2.0·15초, postgres_exporter/YACE 원천 일치·Secret 참조만, ClickHouse 9363 `/metrics`·MSK 열린 모니터링 11001 https 자리, `mimir/measurements.yaml` ADR-0120 항목 | 실패(차트 Application·exporter 배포·긁기·측정 파일 없음) |
| INF020-OBS ⑦ | `tools/ci/inf020-observability.test.mjs` | 16.2.4 Loki 라벨 넷·게이트웨이 라벨 처리기·Grafana Loki 데이터 소스와 온세일 주석 셋(Loki uid·켬)·대시보드 공급자/마운트가 `provisioning/dashboards.yaml`과 일치, Grafana SSO 값·비밀 미기재(익명·가입 끔, generic_oauth/client_secret 없음) | 실패(Grafana values 공급자·마운트가 프로비저닝과 다름) |
| INF020-OBS ⑧ | `tools/ci/inf020-observability.test.mjs` | Pyroscope Application·값(차트 2.5.1·S3·168h·복제 2·관측 풀·4040·ServiceMonitor 15초·alloy/minio 끔)·staging 버킷 지도·변수 일치, mesh 정책 파일의 Loki(3100)·Pyroscope(4040) 허용 주체와 `otel` 앰비언트 등록 | 실패(pyroscope 파일·버킷·mesh 정책 없음) |
| INF020-OBS ⑨ | `tools/ci/inf020-observability.test.mjs` | ⑭ `scrape-general` 15초가 서비스 파드를 고르되 `slo-fast` 다섯·`telemetry-ingest` 파드는 고르지 않음, 긁기·규칙·경보 Application, Mimir 규칙 동기 ConfigMap 원천 일치·Job API·raw 테넌트·비밀 없음, Mimir `ruler` 켬·테넌트 보존 | 실패(일반 긁기·Application·규칙 동기 없음) |
| INF020-OBS ⑩ | `tools/ci/inf020-observability.test.mjs` | CloudFront 배포 여덟에 `peaket.io/distribution` 태그(값=배포 이름, queue·api가 YACE 정규식과 일치), YACE 두 작업과 태그 대조, Terraform에 12자리 계정 ID·실제 버킷 주소 없음 | 실패(태그 없음) |
| 기존 T3 | `tools/ci/f01-9-t3.test.mjs`·`tools/ci/f01-10-t3.test.mjs` | 관측 Application project 기대를 `peaket-observability`로(구현 전 기준 트리는 아직 `peaket-platform`) | 실패(project 기대 바뀜) |
| 기존 프로젝트 | `deploy/projects/test/projects.test.mjs` | `peaket-platform` whitelist에 `policies.kyverno.io/ImageValidatingPolicy` 기대 | 실패(아직 whitelist에 없음) |
| 기존 메시 | `deploy/platform/mesh/test/mesh-policies.test.mjs` | Loki·Pyroscope ingest 포트·호출자·otel 네임스페이스 기대(생성 파일은 구현 뒤 `--write`) | 실패(정책·생성 파일에 없음) |

## 손댈 파일

| 파일 | 역할 |
| --- | --- |
| `docs/review/plans/INF-020-observability-2026-12-16.md` | 계획(이 파일) |
| `tools/ci/inf020-observability.test.mjs` | 시험(새) |
| `tools/ci/f01-9-t3.test.mjs`·`tools/ci/f01-10-t3.test.mjs`·`deploy/projects/test/projects.test.mjs`·`deploy/platform/mesh/test/mesh-policies.test.mjs` | 시험(기존 기대 고침) |
| `deploy/projects/appprojects.yaml` | 구현(whitelist) |
| `deploy/platform/observability/{loki,tempo,mimir,grafana,alertmanager,access-log}/application.yaml` | 구현(project) |
| `deploy/platform/observability/collector/{agent.yaml,access-log.yaml,cluster.yaml,README.md}`·`collector/k8s/*`·`collector/application.yaml` | 구현 |
| `deploy/platform/observability/pyroscope/{values.yaml,application.yaml}` | 구현 |
| `deploy/platform/observability/exporters/*`·`exporters/k8s/*`·`exporters/kube-state-metrics/*`·`exporters/node-exporter/*` | 구현 |
| `deploy/platform/observability/prometheus/{application.yaml,scrape-*.yaml}` | 구현 |
| `deploy/platform/observability/{rules-application.yaml,alerts-application.yaml}`·`mimir/rules-sync/*`·`mimir/rules-sync-application.yaml`·`mimir/measurements.yaml` | 구현 |
| `deploy/platform/observability/grafana/values.yaml`·`tempo/msk-iam.yaml`·`tempo/values.yaml` | 구현 |
| `tools/ci/mesh-policies.mjs`·`deploy/platform/mesh/{port-allow.yaml,namespaces.yaml,policies.yaml,meshless-networkpolicies.yaml}`·`tools/ci/gitops-check.mjs` | 구현(mesh) |
| `infra/stacks/staging/{observability.tf,variables.tf}`·`infra/modules/cloudfront-waf/main.tf` | 구현(Terraform) |
| `docs/observability.md`·`docs/architecture.md`·`deploy/platform/observability/README.md`·`deploy/platform/mesh/namespaces.yaml` 주석 | 구현(정본·설명) |
| `docs/PROGRESS.md`·`docs/progress-archive.md`·`docs/review/consistency-review.md`·`docs/00-summary.md`·`docs/BUILD_ORDER.md` | 기록(R-1103) |

## 실패 확인

- **일시**: 2026-12-16 (세션 `inf020-obs-test-20261216`, 모델 `deepseek-v4.1-flash`). 구현 전 기준 트리 `ab91b6994`에 시험만 더한 결과다(Docker·kind·AWS·Helm 다운로드 없음).
- **명령**: `node --test tools/ci/inf020-observability.test.mjs tools/ci/f01-9-t3.test.mjs tools/ci/f01-10-t3.test.mjs deploy/projects/test/projects.test.mjs deploy/platform/mesh/test/mesh-policies.test.mjs` → 시험 56, 통과 36, 실패 20, 끝 코드 1.
- **실패 까닭**:
  - 새 `INF020-OBS ①`~`⑩` 10개 모두 실패: 기존 관측 Application 여섯이 `peaket-platform`, AppProject whitelist에 `ImageValidatingPolicy` 없음, `collector/k8s`·`collector/application.yaml`·`scrape-otel-collectors.yaml`·`pyroscope/`·`exporters/k8s`·공식 exporter 차트 값·`scrape-exporters`·`scrape-clickhouse`·`scrape-msk-open-monitoring`·`mimir/measurements.yaml`·`mimir/rules-sync`·`scrape-general.yaml`·긁기/규칙/경보 Application·`tempo/msk-iam.yaml` 없음, Pyroscope staging 버킷 변수 없음, CloudFront 배포 태그 없음, Grafana 대시보드 공급자·마운트가 프로비저닝 파일과 다름.
  - 기존 `OPS-080 T3 Loki`·`Tempo`·`Grafana` 및 `OPS-100 T3 ①`·`②` 실패: Application project 기대를 `peaket-observability`로 바꿨는데 구현 전 파일은 `peaket-platform`이다.
  - 기존 `DP-01` 실패: `peaket-platform` whitelist 기대에 `policies.kyverno.io/ImageValidatingPolicy`를 더했는데 구현 전 파일에는 없다.
  - 기존 메시 `MS-01`·`MS-10`·`MS-15`·`OPS-140-S5-M1 ②` 실패: `port-allow.yaml`·생성 파일에 `loki`(3100)·`pyroscope`(4040) 정책과 `otel` 앰비언트 네임스페이스가 없다(정책이 없어 NetworkPolicy가 모든 포트를 여는 상태로 보여 `①·②`도 함께 실패).

## 리뷰

- **일시**: 2026-12-16 (세션 `inf020-obs-review-20261216`, 모델 `deepseek-v4.1-flash`). 대상: 시험 커밋 `e9f7b2dae`의 새 `tools/ci/inf020-observability.test.mjs`(10시험)와 기존 시험 고침 넷(f01-9/f01-10 project, projects whitelist, mesh Loki/Pyroscope/otel), 이 계획 파일. 정본(`docs/BUILD_ORDER.md` INF-020, `docs/observability.md` §1·§4·§9, `docs/devops.md` §5.2·§10.4, `docs/security/asvs/delivery.md` 16.1.1·16.2.2·16.2.3·16.2.4, `docs/security/auth-controls.md` AC-T7 ④, ADR-0120, `deploy/projects/appprojects.yaml`)과 대조했다. 시험 파일은 고치지 않았다.
- **맞는 점**:
  - ① AppProject destinations와 whitelist(`policies.kyverno.io/ImageValidatingPolicy`)를 실제 원천 파일에서 읽어, 관측 Application이 `peaket-observability`/`observability`, 수집기·exporter가 `peaket-platform`/`otel`인지 본다.
  - ② 수집기 ConfigMap이 설정 원천과 같은 내용인지(게이트웨이는 생성 파일 둘 포함), 에이전트 호스트 로그 경로·`K8S_NODE_NAME`·`PEAKET_CLUSTER` 자리·Node/Cluster 수집기 복제·Service·RBAC·Egress-only NetworkPolicy(들어옴 규칙 없음으로 MS-20과 충돌하지 않음)·README 고정 이미지·15초 `:8888` PodMonitor를 본다.
  - ③ 수집기 이미지 서명 정책의 네임스페이스·다이제스트·키리스 발급자, Tempo MSK IAM 계획의 역할·토픽·세션·자격 파일 자리와 값 파일의 ARN 자리, 12자리 계정 ID 금지를 본다.
  - ④ docs §9 다섯 보존 행과 Loki 30일·Tempo 336h·Pyroscope 168h·진단 증거 수명 주기 파일을 대조하고, 수집기 셋의 exporter 키 집합·내부 호스트·금지 디버그 내보내기·filelog 입력 경로 셋을 본다. ⑤ HIBP 경로 틀·PII·기존 `AC-T7③` 런타임 시험을 정적으로 잇는다.
  - ⑥ node_exporter의 `timex`·`netstat` 인자, ServiceMonitor 넷(15초, 올바른 셀렉터·포트), postgres_exporter/YACE 배포가 원천 이미지·인자·ConfigMap·Secret 참조만 쓰는지, ClickHouse 9363·MSK 열린 모니터링 11001 https 자리, ADR-0120 측정 항목을 본다.
  - ⑦ Loki 라벨 넷·게이트웨이 라벨 문장·Grafana 공급자/마운트가 프로비저닝 파일과 같은지, 온세일 주석 셋이 Loki를 켰는지, SSO 값·비밀을 지어 넣지 않았는지 본다.
  - ⑧ Pyroscope 2.5.1 값·staging 버킷 변수·mesh 정책의 허용 주체를 원천과 독립된 기대 목록으로 본다. ⑨ 일반 긁기가 다섯 `slo-fast` 대상과 `telemetry-ingest`를 빼고 서비스 다섯을 고르는지 흉내 내어 보고, Application 넷·Mimir 규칙 동기 ConfigMap/Job·Mimir ruler/보존을 본다. ⑩ CloudFront 여덟 태그를 파일 블록에서 읽어 YACE 태그 정규식과 대조한다.
- **지적**: 없다(높음 0·중간 0·낮음 0). 구현 담당은 시험 파일을 고치지 않는다. 구현하다 시험의 해석이 정본·기존 게이트와 충돌하면(Docker 없이 정적으로 확인 가능한 범위) 현상을 멈추고 계획 파일에 적어 알린다.
- **판정**: 통과. 시험을 고정한다.
- **보완(시험 고침)**: 에이전트의 `K8S_NODE_NAME` Downward API 필드가 파드 이름(`metadata.name`)이 아니라 노드 이름(`spec.nodeName`)이어야 `k8s_attributes.filter.node`와 맞는다. 시험의 그 기대 한 줄을 `spec.nodeName`으로 고치고 다시 고정한다(2026-12-16, 세션 `inf020-obs-test-20261216`).
- **보완(시험 고침 2)**: ④ 보존 표 행 찾기가 `| 정형 로그 |` 표 행 대신 `| 정형 로그 샘플링 …` 줄을 먼저 잡지 않게 정확한 표 행 머리(`| 정형 로그 |`)로 고치고, ⑤ HIBP 소스의 `traceparent` 금지는 주석 설명이 아니라 실행 코드에서 본다. 두 기대를 고치고 다시 고정한다(2026-12-16, 세션 `inf020-obs-test-20261216`).
- **보완(시험 고침 3)**: ④ 보존 표 행 머리가 `이름(`로 시작하는 행(`쿠버네티스 이벤트(ADR-0070)`, `진단 증거(…)`)도 읽게 고치고, ⑤ 게이트웨이 2차 마스킹은 `gateway.yaml` 단독이 아니라 생성 파일 둘(`tail-sampling.yaml`·`pii-masking.yaml`)을 겹친 실효 설정에서 본다(원천 설계대로). 다시 고정한다(2026-12-16, 세션 `inf020-obs-test-20261216`).
- **보완(시험 고침 4)**: ② 수집기 NetworkPolicy는 설정 ConfigMap과 같은 파일에 두면 메시 시험 MS-20의 `from:` 글자 검사가 ConfigMap 속 `from:` 줄을 NetworkPolicy 규칙으로 오인한다. NetworkPolicy를 `collector/k8s/networkpolicy.yaml`로 나눠 싣고 ②가 그 파일에서 읽게 고친다(MS-20은 넓히지 않는다). 다시 고정한다(2026-12-16, 세션 `inf020-obs-test-20261216`).

## 시험 결과

- **일시**: 2026-12-16 (세션 `inf020-obs-impl-20261216`, 모델 `deepseek-v4.1-flash`). 시험 고정 `072451aa2` 위 구현. Docker·kind·AWS·Helm 렌더/설치 없음.
- `node --test tools/ci/inf020-observability.test.mjs tools/ci/f01-9-t3.test.mjs tools/ci/f01-10-t3.test.mjs deploy/platform/mesh/test/mesh-policies.test.mjs deploy/projects/test/projects.test.mjs` → 시험 56, 통과 56, 실패 0.
- `node --test tools/ci/collector-config.test.mjs tools/ci/observability-config.test.mjs tools/ci/observability-stores.test.mjs tools/ci/f09-4-t3.test.mjs tools/ci/f027t3-iac.test.mjs tools/ci/kyverno-policies.test.mjs deploy/platform/test/platform-addons.test.mjs` → 시험 90, 통과 90, 실패 0.
- `node --test tools/ci/gitops-check.test.mjs tools/ci/platform-security.test.mjs` → 시험 74, 통과 74, 실패 0.
- `node tools/ci/collector-config.mjs --check`·`observability-config.mjs --check`·`observability-stores.mjs --check`·`alert-check.mjs`(규칙 23개·시험 18개)·`mesh-policies.mjs --check`(생성 파일 2개)·`kyverno-policies.mjs --check` 통과. `node tools/ci/platform-security.mjs all` 끝 코드 0. `node tools/ci/gitops-check.mjs --check` 통과(통과 2·건너뜀 4·실패 0).
- `terraform fmt -check -recursive infra` 통과. 임시 복사 `infra/modules/cloudfront-waf`에서 `terraform init -backend=false` 뒤 `terraform validate` → `Success! The configuration is valid.` (임시 폴더 삭제). 스테이징 스택 `terraform validate`는 전체 모듈·provider 초기화가 필요해 이 환경에서 돌리지 않았다.
- `python -X utf8 tools/doc-check/check_all.py` → 오류 0, 경고 22(기존 경고), 통과. `git diff --check` 통과.
- 생성 파일(`deploy/platform/mesh/policies.yaml`·`meshless-networkpolicies.yaml`)은 `node tools/ci/mesh-policies.mjs --write`로만 다시 만들었다(`loki-ports`·`pyroscope-ports`와 `otel` 앰비언트 등록). 수집기 설정 ConfigMap은 원천과 같은지 시험 ②가 대조한다.
- **해석·가정으로 둔 것**: 수집기 이미지 키리스 서명 신원(OpenTelemetry 릴리스 GitHub Actions·rekor.sigstore.dev)은 `[가정]`이며 T4 첫 적용에서 실제 서명으로 확인한다. Pyroscope 2.5.1 설정 키(`limits.retention_period`·`max_query_lookback` 168h, S3)와 ClickHouse PodMonitor의 파드 포트 이름 `metrics`·네임스페이스 `data`도 `[가정]`이다. Tempo MSK IAM 권한·자격 파일 주입은 계획 파일만 두고 기존 `infra/modules/msk-iam`은 건드리지 않았다. 수집기 NetworkPolicy는 들어옴 규칙 없이 나가는 쪽만 좁힌 Egress-only며, 설정 ConfigMap과 다른 `collector/k8s/networkpolicy.yaml`에 둔다.
- **남은 설계 결정(정본에 구체 값 없음)**: Grafana SSO 신원 공급자·OAuth 클라이언트·비밀 경로(`docs/observability.md` §9는 같은 신원 공급자를 쓴다는 [가정]과 그룹 이름 자리만 둔다). 공급자·비밀 값을 지어 넣지 않았고 `grafana/values.yaml`은 익명·가입 끔과 그룹 자리만 둔 채 시험 ⑦이 이를 지킨다. 실제 연결은 공급자 확정 뒤 별도 구현이다.
- **T4 미실행**: Argo CD 동기화, Helm 차트 렌더·설치, 실제 AWS `plan`/`apply`(Pyroscope 버킷·CloudFront 태그·MSK IAM·Pod Identity), kind/실제 클러스터의 Prometheus/Grafana/Loki/Tempo/Mimir/Pyroscope 런타임 확인.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | inf020-obs-plan-20261216 | deepseek-v4.1-flash | 2026-12-16T11:05+09:00 | 2026-12-16T11:15+09:00 |
| test | inf020-obs-test-20261216 | deepseek-v4.1-flash | 2026-12-16T11:15+09:00 | 2026-12-16T11:35+09:00 |
| review | inf020-obs-review-20261216 | deepseek-v4.1-flash | 2026-12-16T11:35+09:00 | 2026-12-16T11:45+09:00 |
| impl | inf020-obs-impl-20261216 | deepseek-v4.1-flash | 2026-12-16T11:45+09:00 | 2026-12-16T12:45+09:00 |

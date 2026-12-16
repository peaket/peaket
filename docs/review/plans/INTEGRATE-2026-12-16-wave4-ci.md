# 작업 계획: INTEGRATE-2026-12-16-wave4-ci — wave4 통합 뒤 CI의 대역 포트·일반 긁기·Trivy 설정 검사 실패를 고친다

- **묶음**: `INTEGRATE-2026-12-16-wave4-ci`(CI·시험, INF-020·F-01-5·F-11-2). 정본: `docs/observability.md` §1·§4·§9, `docs/devops.md` §4.4 외부 보안 검사 게이트(ADR-0263)·§5.2, `docs/architecture.md` §5 '포트별 허용 표', `docs/infra.md` §4·§9.
- **바탕**: `origin/develop` `ce2ee94fe`, 작업 폴더 `D:/ticketpass/.claude/worktrees/integrate-wave4-2026-12-16`.

## 실패 확인

CI 실행 `49703986655`(ce2ee94fe)가 네 잡에서 실패했다.

1. `security-scan / iac-config`: `scan-gate.mjs --tool trivy-config`가 막음 7건을 냈다. `KSV-0009`(등급 8) `deploy/platform/observability/collector/k8s/collector.yaml:1809`는 `otel-agent` DaemonSet의 `hostNetwork: true`다. `KSV-0118`(등급 8) 여섯은 `otel-agent`(1820)·`otel-gateway`(1901)·`otel-cluster`(1970), `deploy/platform/observability/exporters/k8s/exporters.yaml`의 `postgres-exporter`(80)·`yace`(157), `deploy/platform/observability/mimir/rules-sync/rules-sync.yaml`의 `mimir-rules-sync` Job(90)이 파드 수준 `securityContext`를 두지 않아 기본(root 허용) 보안 맥락을 쓴다는 지적이다. 컨테이너 수준 `securityContext`는 있어도 Trivy는 파드 수준 `runAsNonRoot`를 본다.
2. `tools-check / slo-rules`: `deploy/platform/observability/test/scrape-stream-workers.test.mjs:101` `F112M ③`이 `general도 이 파드를 고른다`로 1건 실패했다. 새 `prometheus/scrape-general.yaml`이 `component: service` 라벨을 고르는데 작업자 모드 Deployment(`ops-svc-bot-sample`)도 공용 차트의 같은 라벨을 달아, 전용 `scrape-stream-workers`와 일반 긁기가 같은 파드를 두 번 긁는다.
3. `tools-check / tools`·`kind / kind-gateways-auth`: `tools/local/mesh-netpol-objects.mjs:44`가 `port-allow.yaml: loki에 받는 포트가 없어 대역이 들을 곳이 없다`로 멈췄다. `mesh-policies.mjs`의 `PORT_KINDS`에는 `webhook`·`ingest`가 있지만 `mesh-netpol-objects.mjs`의 `PORT_KINDS`는 `rest`·`grpc`·`control`·`metrics`뿐이라, `ingest` 포트 하나만 받는 Loki·Pyroscope의 포트가 걸러져 비었다. kind 잡은 `cluster.mjs mesh-netpol` 준비 단계에서 같은 오류로 끝났다.

## 고칠 방향

1. `tools/local/mesh-netpol-objects.mjs`: `PORT_KINDS`를 `mesh-policies.mjs`와 같은 `['rest', 'grpc', 'control', 'webhook', 'metrics', 'ingest']`로 맞춘다. 대역이 Loki 3100·Pyroscope 4040과 ops-svc webhook 8081을 듣는지 시험에 더한다(`tools/local/mesh-netpol-objects.test.mjs`).
2. `deploy/platform/observability/prometheus/scrape-general.yaml`: `app.kubernetes.io/name` `NotIn` 목록에 `ops-svc-bot-sample`을 더해 `scrape-stream-workers`와 같은 파드를 두 번 긁지 않게 한다. `tools/ci/inf020-observability.test.mjs`의 `INF020-OBS ⑨` 기대 목록과 빠짐 단언을 함께 고친다.
3. `deploy/platform/observability/collector/k8s/collector.yaml`: `otel-agent`의 `hostNetwork: true`와 `dnsPolicy: ClusterFirstWithHostNet`을 뺀다. 정본 `docs/observability.md` §1의 에이전트는 노드마다 DaemonSet으로 `/var/log/pods`를 hostPath로 읽고 `K8S_NODE_NAME`을 하향 API로 받으며 게이트웨이로 내보내므로 호스트 네트워크가 필요하지 않다. `KSV-0009`를 받아들이는 ADR·예외를 더하지 않고 위험 표면을 줄인다.
4. 여섯 워크로드의 파드 수준 `securityContext`에 `runAsNonRoot: true`, 이미지 기본 사용자와 같은 `runAsUser`·`runAsGroup`(`otel/opentelemetry-collector-contrib` 10001, `postgres-exporter`·`yace`·`curl` 65534), `seccompProfile: RuntimeDefault`를 둔다. `tools/ci/inf020-observability.test.mjs`가 OTel 셋·exporter 둘·rules-sync Job 모두에서 이를 단언하고 `hostNetwork`가 없음을 본다.

## 리뷰

- **일시**: 2026-12-16 12:18 KST, 세션 `integrate-20261216-wave4-ci-review`, 모델 `deepseek-v4.1-flash`.
- **판정**: 통과. 구현 전 트리에서 고친 시험이 `INF020-OBS ②⑥⑨` 3건(`otel-agent: hostNetwork를 쓰지 않는다`, `postgres-exporter: runAsNonRoot`, `scrape-general` 제외 목록)과 `FIXMT ②` 3건(`loki에 받는 포트가 없어 대역이 들을 곳이 없다`)으로 실패하는 것을 확인했다. `mesh-netpol-objects.mjs`의 포트 종류를 `mesh-policies.mjs`의 `PORT_KINDS`(`rest`·`grpc`·`control`·`webhook`·`metrics`·`ingest`)와 맞추는 방향이 맞고, Loki 3100·Pyroscope 4040·ops-svc webhook 8081은 `port-allow.yaml` 원천과 같다. `scrape-general`에서 `ops-svc-bot-sample`을 빼는 것은 작업자 모드가 공용 차트의 `component: service` 라벨을 달아 전용 `stream-workers`와 같은 파드를 두 번 긁지 않게 하는 최소 고침이다. `otel-agent`의 `hostNetwork` 제거는 `docs/observability.md` §1의 DaemonSet(hostPath 로그·`K8S_NODE_NAME` 하향 API·게이트웨이 내보내기)에 필요하지 않고 `KSV-0009`를 받아들이는 ADR·예외를 더하지 않는 방향이 맞다. 파드 보안 맥락의 사용자 값 10001은 `otel/opentelemetry-collector-contrib` 이미지의 `10001:10001`, 65534는 `postgres-exporter`·`yace`의 `nobody`와 `curl` 컨테이너가 이미 쓰는 값이며, `runAsNonRoot`·`RuntimeDefault` seccomp가 Kyverno 정책과 Trivy `KSV-0118`을 함께 만족한다. 실제 kind·Trivy 검사는 CI에서 다시 본다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | integrate-20261216-wave4-ci-plan | deepseek-v4.1-flash | 2026-12-16T12:13+09:00 | 2026-12-16T12:15+09:00 |
| test | integrate-20261216-wave4-ci-test | deepseek-v4.1-flash | 2026-12-16T12:15+09:00 | 2026-12-16T12:21+09:00 |
| review | integrate-20261216-wave4-ci-review | deepseek-v4.1-flash | 2026-12-16T12:21+09:00 | 2026-12-16T12:23+09:00 |
| impl | integrate-20261216-wave4-ci-impl | deepseek-v4.1-flash | 2026-12-16T12:23+09:00 | 2026-12-16T12:31+09:00 |

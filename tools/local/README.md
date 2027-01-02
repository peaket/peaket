# tools/local — 로컬·CI kind 클러스터

로컬 PC와 CI가 같은 스크립트로 쿠버네티스 클러스터를 띄워 시험합니다(docs/infra.md §3 '로컬', openspec 변경 `add-local-cluster-and-relay-deployment`). 계정이나 인증 토큰이 필요한 것은 없습니다. 모두 의존성 없는 Node 스크립트이고(차트 렌더 시험만 뿌리 개발 의존성 `yaml`을 씁니다) Node 24와 Docker 엔진이 있어야 합니다.

## 쓰는 법

저장소 뿌리에서 실행합니다.

```bash
node tools/local/cluster.mjs up
```

kind 클러스터 `peaket`을 만들고 Strimzi Kafka, PostgreSQL, AWS 흉내 서버를 띄웁니다(처음에는 이미지를 받느라 몇 분 걸립니다). 사용자의 `~/.kube/config`는 바꾸지 않고 전용 kubeconfig `.cache/peaket-tools/kubeconfig-peaket`을 씁니다. `up --v0-only`는 v0가 쓰는 PostgreSQL만 띄우고 Kafka·AWS 흉내 서버는 건너뜁니다. 야간 성능 비교가 CPU 4개인 CI 러너에 두 판과 부하 발생기를 함께 놓으려고 씁니다(docs/devops.md §3.3).

```bash
node tools/local/cluster.mjs image
```

서비스 뼈대 이미지(`peaket/example-svc:local`, `packages/platform/template/Dockerfile`)를 만들어 클러스터에 싣습니다.

```bash
node --test tools/local/e2e/aws-emulator.e2e.mjs tools/local/e2e/relay-takeover.e2e.mjs
```

```bash
node tools/local/cluster.mjs observability
node tools/local/cluster.mjs grafana
node tools/local/cluster.mjs prometheus
```

로컬 관측 최소(Prometheus v3.14.0·Grafana 13.2.5, `deploy/local/observability.yaml`)를 올리고 템플릿 대시보드(`deploy/local/dashboards/<팀>/*.json`)를 Grafana에 싣습니다. `grafana`는 Grafana를 `http://127.0.0.1:3000`에 포트 전달합니다(익명 보기만, 로그인 화면 없음). Prometheus는 `prometheus.io/scrape` 주석을 단 파드(공용 차트의 서비스·릴레이 파드)를 5초마다 긁습니다. 성능 장부는 `node tools/local/cluster.mjs prometheus`(전용 kubeconfig로 127.0.0.1:9090에 포트 전달)를 켜 두고 `collect.py --prom-url http://127.0.0.1:9090`으로 읽습니다(docs/observability.md §3 '로컬 관측 최소와 템플릿 대시보드'). 확인: `node --test tools/local/e2e/observability.e2e.mjs`(relay-takeover가 올린 example-svc를 씁니다).

대시보드는 손으로 고치지 않습니다. 생성기를 고친 뒤 `node tools/local/dashboards.mjs`로 다시 쓰고, CI(tools-check)는 `--check`로 커밋된 파일과 견줍니다. 대상은 docs/architecture.md §3.1 서비스 맵의 업무 서비스와 `example-svc`·`v0-monolith`, 파일은 CODEOWNERS 주인 팀 폴더 `deploy/local/dashboards/<팀>/<서비스>.json`이고 온세일 공용 대시보드가 `onsale/`에 있습니다. Grafana 조직·팀은 `deploy/platform/observability/grafana/access.yaml`, 데이터 소스·공급자는 같은 폴더의 `provisioning/`이 원천이고, `observability` 명령이 그 파일로 ConfigMap을 만들어 기본 조직 몫으로 띄운 뒤 `tools/local/grafana-access.mjs`로 조직·팀을 만들고 제한 조직 몫까지 다시 읽힙니다(ADR-0356 결정 1·2). 검사는 `node tools/ci/observability-config.mjs --check`입니다.

```bash
node tools/local/cluster.mjs v0
node tools/local/cluster.mjs v0-forward
node tools/local/cluster.mjs v1 [--redis-tls on|off] [--replicas N]
node tools/local/cluster.mjs v1-down
```

v0 배포(K6·K9의 비교 기준, docs/infra.md §3 'v0 배포')를 네임스페이스 `v0`에 올립니다. 이미지 둘(`peaket/v0-monolith:local`·`peaket/pg-simulator:local`)을 만들어 싣고, Valkey 8.1·metrics-server(CPU HPA의 지표)·DB `v0`·Secret(처음 한 번 만든 시험 키, 입구 TLS 인증서)·마이그레이션 잡·PG 시뮬레이터·앱(CPU HPA, 앱 포트는 입구만)·입구(HTTPS 8443, IP 레이트 리밋)를 차례로 올립니다. 토큰 서명 개인키는 이 PC의 `.cache/peaket-tools/v0-token-key.json`에만 두고 클러스터에는 공개키 목록만 넣습니다(`node tools/local/v0-token.mjs sign <계정>`이 시험 토큰을 찍습니다). `v0-forward`는 입구를 `https://127.0.0.1:8443`에 포트 전달합니다(자체 서명 인증서). 확인: `node --test tools/local/e2e/v0-deploy.e2e.mjs`(입구를 거친 v0 흐름, 머리 지우기·토큰·출처·레이트 리밋, 앱 포트 막기, CPU 부하에 HPA가 복제본을 늘리는 것).

`v1`은 증명 핵심 측정의 무대(docs/verification.md §3.8 '합본의 v1 무대')를 네임스페이스 `v1`에 올리고, `v1-down`은 그 네임스페이스와 kind 노드 폴더를 지웁니다(클러스터는 그대로). 전제: 대기 상태 파일 앞 캐시의 고정 판 nginx(`nginxinc/nginx-unprivileged:1.29.3-alpine@sha256:5aea7cc5…`, `v1-objects.mjs`의 `V1_NGINX_IMAGE`)가 이 PC의 Docker에 미리 받아져 있어야 합니다(`docker pull <그 판>`. `v1`은 이미지를 받지 않고, 태그의 이미지 ID가 고정 다이제스트와 같고 Docker 엔진 아키텍처의 매니페스트가 있는지 본 뒤 그 플랫폼 하나만 싣습니다). 같은 클러스터에 다시 올리면 합본·릴레이를 먼저 0개로 줄이고 전용 PostgreSQL·Valkey·시험 키를 새로 만듭니다. 확인: `node --test --test-concurrency=1 loadtest/e2e/v1-rehearsal.e2e.mjs`(무대를 `--replicas 2`로 올린 뒤).

```bash
node tools/local/cluster.mjs f028
node --test --test-timeout=600000 tools/local/e2e/f028-leader-swap.e2e.mjs
node tools/local/cluster.mjs f028-down
```

F-02-8(OPS-300) 제어 포트·리더 Lease·kind 리더 교체 무대입니다. 전용 클러스터 `lane-obs-f028`(`PEAKET_CLUSTER`, 게이트웨이 포트 시작 18741, kubeconfig `.cache/peaket-tools/kubeconfig-lane-obs-f028`)에 `services/admission-ctrl/Dockerfile`로 `peaket/admission-ctrl:local`을 만들어 싣고, 네임스페이스 `f028`에 Valkey 8.1·Secret `admission-ctrl-secrets`·공용 차트 릴리스 `f028-admission-ctrl`(복제 3)를 올립니다. e2e는 합성 회차 `f028-swap` 하나만(`startsAtMs = now + 2일`, 판매 종료 `now + 1일`, `q:{admission}:events` 점수 `startsAtMs`) 심고 ⑥ 기준선 → ⑦ 리더 강제 종료 뒤 새 리더·끝점 이동 → ⑧ serving 번호 중복 0·공백 한도를 봅니다. 측정값은 `docs/review/measurements/F-02-8.json`에 남깁니다. `f028-down`은 네임스페이스만 지웁니다(클러스터·kubeconfig는 그대로). Docker 잠금(`bash D:/ticketpass-locks/lock.sh take docker lane-obs-F-02-8`) 안에서 실행합니다. `ci-kind.yml`은 Kyverno e2e까지 모두 통과한 뒤 메인 클러스터를 내리고 이 무대를 단계 상한 30분으로 돌며, 측정 파일을 `kind-f028-measurements` 산출물로 올리고 f028 실패를 모은 뒤 main·f028 클러스터를 차례로 지웁니다.

```bash
PEAKET_CLUSTER=peaket-gw node tools/local/cluster.mjs gateways   # 클러스터가 없으면 게이트웨이 포트 매핑을 건 채로 만든다
PEAKET_CLUSTER=peaket-gw node --test tools/local/e2e/gateways.e2e.mjs
PEAKET_CLUSTER=peaket-gw node --test tools/local/e2e/gateway-limits.e2e.mjs   # 경로별 메서드·한도·게이트웨이 오류(HOT-410). 1분 창 시험이 있어 몇 분 걸린다
PEAKET_CLUSTER=peaket-gw node --test tools/local/e2e/gateway-routes.e2e.mjs   # 생성 라우트의 인증 종류·백엔드·시간 상한(BAT-055 웨이브 끝 리뷰 지적)
node --test tools/local/e2e/queue-cors.e2e.mjs   # 먼저 tools/web-checks에서 pnpm install --frozen-lockfile(Playwright 브라우저 셋)
```

게이트웨이 다섯(docs/infra.md §4.1 'Envoy 게이트웨이의 첫 구현'·'경로별 메서드·한도·게이트웨이 오류')을 올리고 kind·브라우저 시험을 돌립니다. 접속 정보는 `.cache/peaket-tools/gateways-e2e.json`(개인키가 들어 있어 이 PC에만)입니다.

- **이 PC로 잇는 법**(docs/infra.md §4.1 '로컬 kind에서 이 PC로 잇는 법'): kubectl 포트 전달(쿠버네티스 API 서버를 거쳐 파드 포트를 이 PC로 잇는 명령)은 쓰지 않습니다. 포트 전달은 Envoy가 연결 하나를 RST(연결을 바로 끊는 신호)로 끊으면 통째로 끝나, 그 뒤 시험이 모두 연결 거절로 실패했습니다(2026-11-16 CI와 Windows 로컬). 대신 클러스터를 만들 때 kind 노드에 포트 매핑(`extraPortMappings`, 이 PC 쪽은 `127.0.0.1`만)을 걸고, `gateways`가 게이트웨이마다 로컬 전용 NodePort Service `peaket-local-<게이트웨이>`(노드 포트 `gw-queue` 30441, `gw-fan` 30442, `gw-partner` 30443, `gw-ops` 30444, `gw-scanner` 30445)를 둡니다. 그래서 `gateways`가 끝나면 다섯이 곧바로 `https://127.0.0.1:18441~18445`에서 답합니다(`gateways`가 다섯 포트의 TLS 응답까지 기다린 뒤 '준비됨'을 찍습니다). 접속 정보의 `ports`는 kind 노드 컨테이너의 실제 포트 공개(`docker inspect`)에서 읽습니다.
- **이미 있는 클러스터**: 포트 매핑은 클러스터를 만들 때 정해집니다. 이 방식 전에 만든 클러스터(매핑 없음)나 `127.0.0.1` 밖에 열린 클러스터에서는 `gateways`가 다시 만들라는 말과 함께 멈추므로, `node tools/local/cluster.mjs down` 뒤 `up`을 한 번 합니다. 시작 포트를 바꾸려면 `up` 전에 `PEAKET_GATEWAY_BASE_PORT`를 정합니다(한 PC에서 두 클러스터를 같은 시작 포트로 띄우면 두 번째 `up`이 포트를 잡지 못합니다). 만든 kind 설정은 `.cache/peaket-tools/kind-<클러스터 이름>.yaml`에 남습니다(`deploy/local/kind.yaml`에 매핑만 더한 것).
- **컨트롤러 설정**: 설치 파일의 컨트롤러 설정 자리에 `deploy/gateways/controller/envoy-gateway.yaml`을 그대로 넣습니다(Lua 확장, 전역 레이트 리밋 백엔드, 레이트 리밋 서비스 복제 2·키 접두사 `rl:`). 로컬 덧씌우기는 없습니다: 카운터 저장소는 같은 이름의 Service `peaket-ratelimit-redis`(게이트웨이 네임스페이스, TLS 포트 6379만 여는 Valkey 8.1)이고, 인증서 Secret `peaket-ratelimit-redis-tls`(`tls.crt`·`tls.key`·`ca.crt`)는 v1 무대와 같은 법(`redisTlsCertArgs`)으로 이 PC에서 새로 만듭니다. 레이트 리밋 서비스는 Envoy Gateway가 만드는 Deployment `envoy-ratelimit`입니다.
- **라우트**: API 호스트 다섯의 HTTPRoute는 생성 파일 `deploy/gateways/<게이트웨이>.routes.yaml`입니다(`node tools/ci/gateway-routes.mjs --write`, 원천 `deploy/gateways/routes/`). 생성 파일도 다른 정의처럼 대역 백엔드로 바꿔 올립니다.
- **접속 정보의 새 칸**(BAT-060, `tools/local/e2e/gateway-limits.e2e.mjs` 머리의 약속): `rateLimit`(`namespace`, `deployment`: `envoy-ratelimit`), `rateLimitRedis`(`namespace`, `target`: `deploy/peaket-ratelimit-redis`, `container`: `valkey`, `cli`: TLS로 붙는 `valkey-cli --tls --cacert /tls/ca.crt -h localhost -p 6379`, `plainCli`: 같은 포트에 평문으로 붙는 `valkey-cli -h localhost -p 6379`), `replicas`의 `gw-partner`(1), `stats`(프록시 통계 `19001`·`/stats/prometheus`).
- **확인 경로**(`probes`): 생성 라우트는 계약의 (경로, 메서드)만 넘기므로 계약의 GET 경로입니다. gw-fan은 전역 한도(계정당 60회/분)가 없는 구매 경로의 좌석 스냅샷, gw-partner는 회차 관객 목록, gw-ops는 회차 실시간 현황입니다.
- **대역 백엔드의 늦은 응답**: 요청 머리 `x-e2e-delay-ms: <밀리초>`(60,000까지)를 달면 그만큼 기다린 뒤 답합니다(W7-CON-02 경로별 시간 상한).
- **대역 백엔드의 Problem 흉내**: 요청 머리 `x-e2e-problem-status: <상태>`를 달면 그 상태와 `application/problem+json` 본문(`traceId`는 받은 `traceparent`의 trace-id)을 돌려줍니다(D-T43 ②).

```bash
node tools/local/cluster.mjs observability        # 수집기를 긁을 Prometheus(없으면 telemetry-ingest가 멈춘다)
node tools/local/cluster.mjs telemetry-ingest     # 수집기 이미지 빌드·적재·배포, gw-fan 텔레메트리 라우트를 실제 수집기로 되돌림
node --test --test-timeout=600000 tools/local/e2e/telemetry-ingress.e2e.mjs   # V-T56 ⑤ K1~K4·K6
node --test --test-timeout=900000 tools/local/e2e/telemetry-browser.e2e.mjs   # V-T56 ⑤ K5(로컬 전용, 웹 운영 빌드 필요)
```

화면 텔레메트리 수집기(F-01-12, OPS-070, ADR-0439)를 게이트웨이 뒤에 붙입니다. `telemetry-ingest`는 `gateways`와 `observability`가 먼저 있어야 하고(없으면 먼저 돌릴 명령을 알리며 멈춥니다), 공용 차트에 `deploy/workloads/telemetry-ingest/values.yaml`·`deploy/envs/local/telemetry-ingest.yaml`을 주어 `observability/telemetry-ingest`(복제 1 [가정], 태그 `local`)를 올립니다. 이어서 gw-fan의 생성 라우트 `gw-fan-telemetry` 백엔드를 대역에서 실제 수집기로 되돌리고(ReferenceGrant `observability/peaket-gateways` 포함), Prometheus가 `up{job="telemetry-ingest"} == 1`이 될 때까지(최대 120초) 기다립니다. 로컬 Prometheus는 수집기만 따로 `honor_labels: true`로 긁어 지표의 화면 앱 라벨(`app="web"` 등)을 지킵니다. 시험은 먼저 라우트를 대역으로 되돌려 게이트웨이 몫(K1·K2)을 보고, 다시 실제 수집기로 되돌려 K3·K4·K6을 봅니다. K5는 웹 운영 빌드와 Playwright가 필요해 CI kind에는 넣지 않습니다(계획 D-3).

```bash
node tools/local/cluster.mjs mesh-netpol   # gateways 뒤에(게이트웨이 프록시 파드가 있어야 MK-08이 본다)
node --test --test-timeout=300000 tools/local/e2e/mesh-netpol.e2e.mjs
```

메시 없는 실행의 포트별 허용 NetworkPolicy(D-T36, ADR-0285 결정 13, BUILD_ORDER HOT-420)를 봅니다. kind에 Istio는 올리지 않고, 기본 네트워크 kindnet이 NetworkPolicy를 지킵니다.

- **올리는 것**: 원천 `deploy/platform/mesh/port-allow.yaml`의 워크로드마다 받는 쪽 대역(Deployment `<워크로드>-mesh-netpol-standin`·Service `<워크로드>`, 복제 1, 라벨은 원천 `podLabels`에 대역 라벨 `peaket.io/mesh-netpol: stand-in`을 더한 것)과 생성 파일 `deploy/platform/mesh/meshless-networkpolicies.yaml`(그대로 적용)입니다. 대역은 그 워크로드의 모든 포트(REST·업무 gRPC·제어·지표)에서 TCP 연결을 받아 `ok\n`을 쓰고 닫습니다. 네임스페이스(워크로드·부르는 쪽의 것)는 없을 때만 만듭니다. 이미지는 게이트웨이 대역 백엔드와 같은 고정 Node 이미지라 새로 받는 것이 없습니다.
- **이름이 갈린 까닭**: Deployment 이름을 실제 워크로드와 같게 두면, 실제 Deployment가 이미 있는 곳(예: `observability/telemetry-ingest`)에서 바꿀 수 없는 `.spec.selector`를 바꾸려다 적용이 실패합니다(2026-12-09 병합 열차 CI). 그래서 Deployment에만 `-mesh-netpol-standin`을 붙이고, Service는 정본 e2e 호스트(`<워크로드>.<네임스페이스>.svc.cluster.local`)를 지키려고 워크로드 이름 그대로 둡니다. 롤아웃은 대역 Deployment를 기다립니다.
- **대가와 되돌리기**: 대역 Service가 실제 Service와 이름이 같아, 이 무대 뒤 같은 네임스페이스·이름의 실제 Service(현재는 `observability/telemetry-ingest`)는 대역 파드(`ok\n` 답)를 가리킵니다. 수집기를 쓰려면 `node tools/local/cluster.mjs telemetry-ingest`를 다시 돌리세요(Service 고르개를 실제 값으로 되돌립니다). 대역을 수집기보다 먼저 올린 클러스터라면 `kubectl -n observability delete svc telemetry-ingest` 뒤에 `telemetry-ingest`를 돌립니다. CI는 클러스터를 지워 무해합니다.
- **대역 라벨**: Service·Deployment 고르개에 대역 라벨이 있어, 부르는 쪽 라벨을 단 시험 파드가 같은 네임스페이스에 떠도 대역 Service의 끝점이 되지 않습니다. NetworkPolicy는 원천 `podLabels`만 봅니다.
- **접속 정보**: `.cache/peaket-tools/mesh-netpol-e2e.json`(비밀 없음, 환경 값 `PEAKET_MESH_NETPOL_E2E`로 바꿈). 칸은 `image`(시험 파드 이미지), `reply`, `policies`, `namespaces`, `standInLabel`, `workloads`(워크로드마다 `namespace`·`host` `<워크로드>.<네임스페이스>.svc.cluster.local`·`ports`(`rest`·`grpc`·`control`·`metrics` 가운데 있는 것))입니다.
- 내리는 명령은 없습니다. 다시 돌려도 됩니다(덮어쓰기, 서버 쪽 적용으로 충돌을 이깁니다). 클러스터를 지우면(`down`) 함께 없어집니다. 예전 무대에서 워크로드 이름 그대로 만든 대역 Deployment가 남아 있으면 `kubectl delete deploy -A -l peaket.io/mesh-netpol=stand-in`으로 먼저 지웁니다(실제 Deployment에는 이 라벨이 없어 안전합니다).

```bash
node tools/local/cluster.mjs kyverno --env demo   # Kyverno 3.10.0 설치 + 데모 정책(감사) 적용
node --test --test-timeout=900000 tools/local/e2e/kyverno.e2e.mjs  # 시험 담당이 더하면
```

Kyverno CEL 입장 정책(docs/devops.md §4.3, D-T11·D-T18 ②·D-T33, BUILD_ORDER BAS-150·BAT-085, ADR-0318)을 kind에서 봅니다. 2026-12-11 F-02-8-kyverno부터 다섯째 정책 `peaket-leader-pod-mark`가 `queue`의 admission-ctrl 서비스 계정이 보내는 파드 UPDATE를 `role`·`pod-deletion-cost`로 제한하고, `peaket-image-admission`은 CREATE이거나 이미지가 바뀌는 UPDATE만 검증합니다. e2e의 `F028K ②`·`③`이 그 판정과 Kyverno v1.20의 `oldObject` 지원을 봅니다. `kyverno`는 차트 3.10.0(appVersion v1.20.0)을 `deploy/platform/kyverno/values.yaml`(복제 3·PDB `minAvailable: 2`·관제 풀·이미지 다이제스트 고정)로 설치하고, `deploy/policies/kyverno/envs/<환경>/policies.yaml`을 적용한 뒤 admission controller가 준비될 때까지 기다립니다. 환경은 `--env demo|staging|prod`(기본 demo)입니다. 서명·출처 검증 시험은 테스트 서명 키를 시험할 때 임시 폴더에 만들고 지웁니다(저장소에 비밀 키를 두지 않습니다). 오프라인 검증 PoC의 기준은 `docs/review/measurements/BAT-085-offline-verify.md`, GHCR 익명 끌어오기는 `BAT-085-ghcr.md`에 적습니다.

```bash
node tools/local/cluster.mjs down
```

판단 부분의 시험은 클러스터 없이 돕니다.

```bash
node --test "tools/local/*.test.mjs"
```

## 파일

| 파일 | 하는 일 |
| --- | --- |
| `tools.mjs` | kind·kubectl·helm을 공식 주소에서 받아 표의 SHA-256과 견주고, 맞을 때만 `.cache/peaket-tools`(커밋하지 않음)에 둡니다. 압축으로 받는 helm은 푼 실행 파일의 해시도 표에 있습니다. 받아 둔 것도 쓸 때마다 표의 해시와 다시 견줍니다 |
| `cluster.mjs` | `up [--v0-only]`·`image`·`observability`·`telemetry-ingest`·`grafana`·`prometheus`·`v0`·`v0-forward`·`v1`·`v1-down`·`gateways`·`gateways-admission`(`restore`·`empty`·`remove`)·`mesh-netpol`·`kyverno [--env demo|staging|prod]`·`status`·`down`. `kyverno`는 Kyverno 3.10.0을 설치하고 그 환경의 CEL 정책을 적용한다(BUILD_ORDER BAS-150·BAT-085, ADR-0318). `mesh-netpol`은 메시 없는 포트별 허용 NetworkPolicy 무대다(위 '메시 없는 실행', 객체는 `mesh-netpol-objects.mjs`). 클러스터 이름은 환경 값 `PEAKET_CLUSTER`(기본 `peaket`, kubeconfig는 `.cache/peaket-tools/kubeconfig-<이름>`)로 바꾼다(여러 작업 폴더가 한 PC에서 따로 띄울 때). `gateways`는 게이트웨이 다섯의 바탕이다(docs/infra.md §4.1 'Envoy 게이트웨이의 첫 구현', BUILD_ORDER HOT-400): 클러스터가 없으면 만들고, Envoy Gateway 설치 파일(해시 고정, Lua 확장 켬)을 올리고, 이 PC에서 새로 만든 리스너 인증서(자체 서명 하나)·원본 확인 값 Secret·시험 키 넷(fan·admin·staff·admission)과 입장 토큰 시험 키 넷(지금 키 = admission·다음 키·끝 시각이 남은 옛 키·끝 시각이 지난 옛 키, 공개 부분은 gw-fan 프록시가 받는 ConfigMap `peaket-admission-jwks`, docs/infra.md §4.1 '입장 토큰 확인', BAT-057)을 두고, 대역 백엔드 `gateway-echo`(`gateway-echo.mjs`: 받은 요청을 JSON으로 돌려주고 시험 공개키 묶음을 낸다)와 `deploy/gateways`의 로컬 덧씌우기(`gateway-objects.mjs`: 백엔드는 대역으로, 프록시 Service는 ClusterIP, ReferenceGrant 뺌, 프록시 envoy 컨테이너의 CPU 요청만 `100m`(정의의 2 × 다섯 파드가 CI의 vCPU 4 러너에 들어가지 않는다. 일꾼 수 2·메모리 요청·한도 없음은 정의 그대로, ADR-0287 결정 4), 호스트·출처는 그대로)를 올려 다섯이 Programmed가 될 때까지 기다린다. 이어서 게이트웨이마다 로컬 전용 NodePort Service `peaket-local-<게이트웨이>`(노드 포트 30441~30445)를 두고, 시험 접속 정보 `.cache/peaket-tools/gateways-e2e.json`(개인키 포함, 이 PC에만)을 쓰고, 컨트롤러가 받지 않은 정의(조건이 참이 아닌 것)를 적고, 다섯 포트가 TLS로 답할 때까지(60초) 기다린다. 이 PC 포트는 클러스터를 만들 때 건 kind 포트 매핑(127.0.0.1:18441~18445, `PEAKET_GATEWAY_BASE_PORT`로 바꿈, `up` 전에 정한다)이고 접속 정보의 `ports`는 노드 컨테이너의 실제 공개에서 읽는다. 매핑이 없거나 127.0.0.1 밖에 열린 클러스터면 `down` 뒤 `up`으로 다시 만들라며 멈춘다. kubectl 포트 전달은 쓰지 않는다. 시험은 `tools/local/e2e/gateways.e2e.mjs`·`queue-cors.e2e.mjs`다. 접속 정보의 `admission`(`issuer`·`current`·`next`·`previous`·`expired`, 옛 키 둘은 `{ jwk, until }`)과 확인 경로의 `admission: true`(gw-fan 구매 경로는 입장 토큰도 붙인다)는 BAT-057이 더했다. `gateways-admission`(`restore`·`empty`·`remove`)는 그 ConfigMap을 처음 값·빈 묶음·지움으로 바꾸고 gw-fan 프록시를 다시 띄워 옛 파드가 사라질 때까지 기다린다(복구 경로 장애 주입). `v1`은 증명 핵심 측정의 무대(docs/verification.md §3.8 '합본의 v1 무대', BUILD_ORDER PRF-215)다: 합본 이미지(`services/bundle/Dockerfile`)·시뮬레이터를 싣고, 네임스페이스 `v1`에 대기열·좌석 Valkey(TLS 켬이 기본)·전용 PostgreSQL(연결 한도 600, DB `v1_purchase`·`v1_payment`, 새로 만듦)·시험 키 Secret(이 PC에서 새로 만듦)·무대 공개 값 ConfigMap `v1-stage-public`·생산자 스키마 ID 고정 파일 ConfigMap `schema-ids`(레지스트리가 없어 계약의 주제를 이름 차례로 1부터 번호 매긴 생성물 `packages/contracts/src/gen/avro/local-schema-ids.json`, purchase-svc 릴레이가 붙인다, ADR-0357 결정 4. 합본은 같은 값을 스스로 임시 파일로 쓴다)·마이그레이션 잡·Kafka 토픽·합본(복제 3)과 릴레이 둘·대기 상태 파일 앞 nginx 캐시를 올린다. 객체는 `v1-objects.mjs`, 키와 서비스별 환경 파일은 `v1-stage.mjs`가 만든다(시험 `v1-stage.test.mjs`). Strimzi 설치 파일은 받아 해시를 본 뒤 네임스페이스·운영자 메모리(512Mi)·운영자 이미지 다이제스트(운영자와 엔티티 운영자·초기화 컨테이너)를 고쳐 올립니다. 설치 파일의 이미지 표 가운데 쓰지 않는 것(Kafka Connect 빌드·브리지 등)은 태그로 남고, 쓰는 Kafka 이미지는 `deploy/local/kafka.yaml`에서 다이제스트로 고정합니다 |
| `mesh-netpol-objects.mjs` | `mesh-netpol`의 배치(원천에서 워크로드·네임스페이스·포트), 받는 쪽 대역 객체, 시험 접속 정보(BUILD_ORDER HOT-420, ADR-0285 결정 13) |
| `telemetry-objects.mjs` | `telemetry-ingest`의 덧씌우기(라우트 백엔드를 실제 수집기 `observability/telemetry-ingest:8080`으로, observability ReferenceGrant 함께)·대역 라우트·helm·docker 인자(F-01-12, ADR-0439) |
| `chart.test.mjs` | 공용 차트(`deploy/charts/peaket-service`) 렌더 시험 |
| `dashboards.mjs` | 서비스마다 템플릿 대시보드 JSON을 만든다(첫 행 네 신호). `--check`는 커밋된 파일과 견준다 |
| `dev-clickhouse.mjs` | 호스트 개발 스택의 ClickHouse. 컨테이너 인자, 표·사용자 넣기, core DB의 판매 대상 좌석 수를 옮기기. `dev-stack.mjs`가 부른다 |
| `dev-prometheus.mjs` | 호스트 개발 스택의 Prometheus(지표 저장소). 긁을 서비스와 기록 규칙 설정, 컨테이너 인자. 관제 대시보드의 그래프가 읽는다. `dev-stack.mjs`가 부른다 |
| `dev-readiness.mjs` | 관제의 T-30분 점검이 읽는 값 가운데 서비스가 내지 않는 것(저장소, 화면 셋, 동결 창, 다시 굽는 서비스 수, 경보 받는 곳)을 15초마다 재서 낸다(ADR-0677). `dev-stack.mjs`가 부른다 |
| `dev-traffic.mjs` | 로컬 서버에 예매하러 온 사람을 흉내 내 보낸다(진입 → 입장 → 좌석 홀드 → 놓기 → 나가기). 관제 대시보드의 그래프가 움직이는 것을 볼 때 쓴다. 결제는 하지 않고, 1초 20명까지만 보낸다(ADR-0655) |
| `dev-slo-burn.mjs`·`dev-ticket-issue.mjs` | 소진 경보 울리기, 회차 하나의 발권 거절하기. 쓰는 법은 아래 '호스트 개발 스택'에 있다(ADR-0728) |
| `access-log-jobs.mjs` | 법정 접속기록 5분 대조·일 해시 앵커·하루 사본 내보내기/복원(기능 F-01-8, V-T21~V-T23). `--reconcile`은 인자 대신 `--clickhouse`·`--envoy`로 실제 행 수와 원천 요청 수를 읽고, 원천 0은 종료 1, 빈 `seq`만 경보로 세며 중복은 세지 않는다. `--anchor`는 ClickHouse·앵커 파일을 읽어 원천·적재·파일 행 수·SHA-256을 견주고, `--copy`/`--restore`는 ClickHouse HTTP의 Parquet 결과를 S3 호환 서버(Object Lock)에 올리고 다시 넣는다. `--purge`는 3개월이 지난 하루 파티션을 `DROP PARTITION`으로 지우고 `ACCESS_LOG_PARTITION_PURGE`(PLANNED·DROPPED·FAILED)를, `--admin-copy`는 관리 계정 줄만 `ADMIN_ACCESS_LOG`로, `--reapply`는 스냅샷 뒤 파기 기록의 날짜를 다시 지운다(기능 F-02-4, OPS-330). T3(2026-12-02)부터 `--reconcile`·`--anchor`·`--copy`·`--restore`도 `--metrics <파일>`로 Pushgateway에 밀 지표를 쓰고, Object Lock PUT에는 `Content-MD5`를 붙인다 |
| `observability.test.mjs` | 대시보드 생성기, Prometheus·Grafana 매니페스트(다이제스트·권한·익명 보기·클러스터 안 주소), 차트의 수집 주석 시험 |
| `e2e/observability.e2e.mjs` | 실제 kind에서 수집·대시보드 조회 식·Grafana 익명 보기를 봅니다 |
| `v0-token.mjs` | v0 입구 시험 토큰. 시험 키 쌍을 이 PC에 만들어 개인키는 `.cache/peaket-tools/`에만 두고, 팬 액세스 토큰(ES256, `typ` at+jwt, `aud` fan)을 찍습니다 |
| `e2e/v0-deploy.e2e.mjs` | v0 배포를 실제 kind에서 봅니다(docs/infra.md §3 'v0 배포'의 '확인') |
| `e2e/aws-emulator.e2e.mjs` | AWS 흉내 서버가 우리가 쓰는 기능을 흉내 내는지 봅니다 |
| `e2e/relay-takeover.e2e.mjs` | V-T28 ①의 kind 부분: 쓰기를 흘리며 Outbox 릴레이 리더를 SIGSTOP으로 멈추고 이어받기·빠짐·순서를 봅니다 |
| `demo-images.mjs` | BAT-087 데모 이미지 10개의 계획·정적 점검(`--check`)·빌드(`--build`). 기존 `bundle`·`ops-svc`·`pg-simulator`는 재사용합니다 |
| `demo-objects.mjs` | 데모 무대의 순수 객체·값: 워크로드 표, 네임스페이스, PostgreSQL·Valkey·Kafka 토픽, Secret, 모의 기관, 로컬 S3(moto)·버킷·모의 악성 코드 검사기, 실제 백엔드를 보는 게이트웨이 객체(출처 포트·bundle 네임스페이스) |
| `mock-malware-scanner.mjs` | F-10-2 모의 악성 코드 검사기(moto S3 객체에 `GuardDutyMalwareScanStatus` 태그). `--once`·`--watch --interval-ms <ms>`. 데모는 ConfigMap으로 core의 `mock-malware-scanner` 파드에 마운트한다 |
| `demo-image-origin.mjs` | 로컬 데모에서 CDN 자리를 대신하는 읽기 전용 이미지 출처(ADR-0528). moto에 게시된 파생본만 GET·HEAD로 내준다. `PEAKET_ENV=local node tools/local/demo-image-origin.mjs --endpoint <S3 주소> --bucket <버킷> --host 127.0.0.1 --port <포트>`이고 local·ci에서만 뜬다. 데모는 ConfigMap으로 core의 `demo-image-origin` 파드에 마운트한다 |
| `mock-siteverify.mjs` | 파트너·관제 로그인과 팬 웹 추가 검증의 사람 확인 흉내 검증 서버(Cloudflare siteverify의 꼴, ADR-0519). 개발용 흉내 창의 토큰만 한 번씩 받는다. `PEAKET_ENV=local node tools/local/mock-siteverify.mjs <포트>`이고 local·ci에서만, 루프백에만 뜬다. `dev-stack`이 28921에 띄우고 identity-svc와 trust-svc에 `PEAKET_TURNSTILE_URL`·`PEAKET_TURNSTILE_SECRET`을 준다 |
| `local-edge.mjs` | CDN 엣지 대역(ADR-0659). 관제 명령 6 '몰릴 때 순번 나눠 주기'가 부르는 쓰기 함수와, 게이트웨이 대역이 진입 요청마다 묻는 엣지 함수를 운영 코드 그대로 돌린다. 저장소는 메모리라 다시 띄우면 꺼진 상태로 돌아간다 |
| `local-image-worker.mjs` | 이미지 처리 대역. 진짜 image-worker의 gRPC 서버와 검사·파생본 코드(`services/core-svc/dist/image-worker`)를 쓰고 저장소만 S3 대신 폴더로 바꾼다. 악성 코드 검사는 하지 않고 모두 '위협 없음'으로 본다. `PEAKET_ENV=local node tools/local/local-image-worker.mjs <gRPC 포트> <폴더> <HTTP 포트>`이고 local·ci에서만, 루프백에만 뜬다. HTTP 포트로는 게시된 그림만 내준다(GET·HEAD). `dev-stack`이 25056·28922에 띄우고 core-svc와 같은 `.cache/peaket-dev/core-images`를 보게 한다 |
| `demo-auth.mjs` | 데모 인증 도우미: 팬 gRPC `CreateSession`, 관리·파트너 공개 로그인(비밀번호+TOTP), 패스키 CDP 입력, 데모 비밀 생성(`prepare`) |
| `dev-browser.mjs` | 관리 화면을 그 계정의 시험용 패스키가 든 창으로 연다. 배송·예매자 명단 내려받기처럼 패스키까지 묻는 일을 로컬에서 볼 때 쓴다(기본 `stella-admin`). 인증 앱 코드도 터미널에 이어서 보인다 |
| `dev-accounts.mjs` | 로컬 시험 계정을 보강한다(ADR-0719 결정 13, ADR-0728). 패스키가 있는 CS 책임자 `hana`·`bora`, 총괄 `yuna`(접속기록 점검자), 파트너 관리자 `stella-second`를 더하고, `jun`·`minho`에 패스키를, `second@peaket.test`에 부정 거래 조사관 지정을 준다. `dev-stack.mjs up`이 저절로 부른다. 붙이는 것이 없으면 없는 것만 보이고 `--apply`를 붙이면 더한다 |
| `dev-event.mjs`·`dev-deposit.mjs`·`dev-network.mjs`·`dev-nogo.mjs` | 지금 볼 회차 만들기, 가상계좌 입금, 팬의 접속 통신망 바꾸기, 점검 한 항목을 실패로 만들기. 쓰는 법은 아래 '호스트 개발 스택'에 있다(ADR-0728) |
| `local-s3.mjs`·`local-webhook-receiver.mjs`·`local-errors.mjs`·`local-solapi-templates.mjs` | 파일 저장소, 파트너의 웹훅 수신 서버, 오류 모음, 알림톡 템플릿 심사의 대역. `dev-stack.mjs`가 띄운다(ADR-0728) |
| `dev-investigation.mjs`·`dev-settings.mjs` | 부정 거래 조사의 저장소·적재기·시험 자료와, 서비스에 더 주는 로컬 설정. `dev-stack.mjs`가 부른다(ADR-0728) |
| `dev-terminal.mjs` | 매표소의 흉내 카드 단말기에 카드를 댄다. 매표소 화면에서 결제를 시작한 뒤 `approve`(기본)나 `decline`으로 돌린다(ADR-0648) |
| `flows/` | 켜져 있는 로컬 서버에서 서비스 사이를 진짜로 잇는 흐름을 처음부터 끝까지 돌리고, 서비스마다의 숫자가 같은지 표로 낸다(아래 '끝에서 끝 흐름'). 공용 도구는 `flows/lib/` |
| `settle-now.mjs` | 정산일을 기다리지 않고 정산서를 만들어 본다. 붙이는 것이 없으면 미리 보기(읽기 전용)다(아래 '정산서를 바로 보기') |
| `fraud-approval-seed.mjs` | F-04-15-stage 합성 `FRAUD_ACTION` 승인 업무 시드(`--check`·`--apply`). ops DB에 묶음·사건·승인 업무를, identity DB에 대상 팬 계정의 `account`·`identity_verification` 행을 넣는다(아래 '합성 승인 업무 시드') |
| `demo-seed.mjs` | `deploy/envs/demo/seed/base.yaml` 검사(`--check`)·적용(`--apply`). 부트스트랩 Job 뒤 공개·관리 API로 시드하고 개수를 다시 읽습니다. 로컬 데모 예외로 공연장·스태프 배정은 직접 SQL로 넣습니다(README '로컬 데모 전용 예외') |
| `e2e/demo-stage.e2e.mjs` | `demo`→`demo-seed`→게이트웨이 응답→`demo-down` 연기 시험(시험 담당 몫, 계획 §6 DS-07~10) |
| `demo.mjs` | BAT-086 한 명령 데모 재현과 수동 테스트 도우미: `all`·`doctor`·`plan`·`up`(무대+기본 시드)·`seed`·`fixtures`·`open`·`play`·`status`·`compat`·`cloud-plan`·`down`. 선행이 없으면 닫힌 실패(exit 1), 모르는 인자·시나리오는 exit 2 |
| `demo-manual-fixtures.mjs` | `demo.mjs fixtures`의 수동 테스트용 추가 시드: 찜·문의·CS 케이스·후기·실제 구매 흐름의 티켓·판매 검토 대기 공연. 기본 시드·자동 시나리오는 건드리지 않고 결정적 ID로 멱등하게 넣는다 |
| `demo/scenarios.mjs` | S1~S9 정의(화면 번호·계정·선행·결과 확인). `plan --check`가 정본 d5 §10.6 표와 대조 |
| `demo/runner.mjs` | Playwright 재생기: 시나리오마다 새 맥락, 조건 기다리기, 실패 그림, S1~S9 실제 API·화면 재생(증거 전용 화면은 `evidenceOnlyScreens`) |
| `demo/measure.mjs` | 측정 Markdown(`docs/review/measurements/BAT-086-demo.md` 정본 + 실행별 `BAT-086-demo-<runId>.md`)과 비밀 가리기 |
| `demo/compat.mjs` | 운영 판 호환 검사 시연(D-T48): 임시 복제본에서 같은 커밋 통과·마지막 출시 태그 실패 |
| `demo/cloud-plan.mjs` | `deploy/demo/cloud-plan.yaml` 값 검사(TTL·예산 산술·정리 차례·서명 GHCR) |

## 호스트 개발 스택(서비스 코드 자동 반영)

Docker는 PostgreSQL·Valkey·Kafka·ClickHouse·Prometheus만 띄우고, 백엔드 서비스는 호스트 Node로 실행한다. 서비스 `src/`를 고치면 그 서비스만 `tsc`로 다시 굽고 재시작하므로 kind 이미지 재빌드 없이 서버 코드를 볼 수 있다. 데이터는 `.cache/peaket-dev/snapshot/`에 한 번 떠 둔 시드를 쓰며, 없으면 kind 데모 무대가 떠 있을 때 `snapshot`으로 만든다.

```bash
node tools/local/dev-stack.mjs up [--no-frontends] [--solapi-sim]   # 인프라 + 서비스 + 웹·파트너·관제·스캐너·대기실 dev 서버
node tools/local/dev-stack.mjs down [--all]          # 호스트 프로세스만 중지(--all이면 컨테이너와 자료까지)
node tools/local/dev-stack.mjs snapshot              # kind의 시드 DB·Valkey·좌석맵을 스냅샷으로
node tools/local/dev-stack.mjs status
```

- 포트: 웹 3000, 파트너 3001, 관제 3002, 스캐너 3003, 대기실 3004, 게이트웨이 대역 4010·4011·파트너 4012·스캐너 4013, identity 28080/25051, core 28081/25052, queue 28082/25053, purchase 28083/25054, payment 28084/25055, pg-simulator 28085, ticket 28087/25058, ops 28088/29468, trust 28089/25059, realtime-gw 28090, 관제 제어 gRPC(queue 25061·admission 25062·purchase 25063·payment 25064), 이미지 처리 대역 25056·그림 주소 28922, 엣지 대역 28923, 사람 확인 흉내 검증 28921, 파일 저장소 28925, 웹훅 수신 28926, 오류 모음 28927, 조사 적재기 29476(상태 확인), ops-rt 29474(상태 확인), PostgreSQL 55432, Valkey 56379, Kafka 59092, ClickHouse 58123, Prometheus 29090.
- `services/*/src` 변경은 자동 반영된다. `packages/platform` 같은 공용 패키지는 `pnpm --filter @peaket/platform build` 뒤 서비스를 다시 띄운다.
- 로컬 결제는 저장소 뿌리의 `pg-secrets..env`(또는 환경 값 `PEAKET_PG_TOSS_SECRET_KEY`·`PEAKET_PG_TOSS_CLIENT_KEY`)가 있으면 토스페이먼츠 테스트 API(결제창·승인)로 돈다. `dev-stack`은 payment-svc에 그 시험 키를 넘기고 `PEAKET_PG_DEFAULT=TOSS`·`PEAKET_PG_FALLBACK=none`으로 띄우며, 공연 서버 DB(원본)와 결제 서버 DB(사본)의 회차 결제사 지정을 함께 `TOSS`로 맞추고 전환·정지 행을 지운다. 추가 공연 '겨울밤 재즈 클럽' 회차만은 늘 흉내 결제사(`SIMULATOR`)로 결제한다. 키가 없으면 예전처럼 pg-simulator(`SIMULATOR`)로 돈다. 키 파일은 커밋하지 않는다.
- 같은 파일에 포트원 시험 값 넷(`PEAKET_PG_PORTONE_SECRET`·`_STORE_ID`·`_CHANNEL_KEY`·`_WEBHOOK_SECRET`)이 모두 있으면 추가 공연 '한여름 밤의 꿈' 회차만 진짜 포트원 시험 채널로 결제한다. 채널에 '수동 승인'이 켜져 있어야 한다. 시크릿은 포트원 관리자 콘솔의 V2 API Secret이다. 토스 키를 넣었거나 값이 빠졌으면 까닭을 알리고 모든 회차를 토스로 둔다(`tools/local/local-pg.mjs`). 채널의 하위 결제사는 `PEAKET_PG_PORTONE_CHANNEL_PROVIDERS`(예 `{"<채널 키>":"KCP_V2"}`)로 적을 수 있다.
- 그림 주소는 이미지 처리 대역의 HTTP 포트 `http://127.0.0.1:28922`다. 파트너 화면에서 올려 게시된 그림(`.cache/peaket-dev/core-images/public/`)을 먼저, 없으면 시드 그림(`apps/web/public`)을 내준다. 원본(`quarantine/`)과 준비 위치(`staging/`)는 내주지 않는다. 굿즈 그림은 전처럼 웹 dev 서버(`http://localhost:3000/demo/goods/…`)가 내준다. 파트너 dev 서버의 CSP는 보고 모드라 그림은 보이고 콘솔에 위반만 남는다.
- 로컬 지급대행(파트너에게 정산금을 보내는 결제사 기능)은 pg-simulator에만 붙고 외부 결제사를 부르지 않는다. 결제가 진짜 포트원 시험 채널을 써도 그대로다(`PEAKET_PAYOUT_PORTONE_URL`·`PEAKET_PAYOUT_PORTONE_SECRET`). 판매 승인을 요청할 때는 시드 파트너의 상호 그대로와 신한은행(88) 계좌 `000000000000`을 적는다. `up`이 이 계좌의 예금주만 등록해 두므로 다른 계좌는 422 `payout-account-holder-mismatch`다. 토스 지급대행도 같은 pg-simulator의 토스 흉내(`services/pg-simulator/src/toss-payout.ts`)에 붙어, 승인을 요청할 때 토스 셀러까지 등록되고 관제에서 판매를 승인할 수 있다. 흉내를 붙이기 전에 접수한 요청은 토스 셀러가 없어 409 `sale-review-payout-registration-incomplete`이므로 반려하고 다시 요청한다. 흉내 서버는 다시 켜면 셀러를 잊어 `up`이 결제 DB의 등록을 다시 넣는다. 토스 잔액과 정산 조회는 흉내 내지 않는다.
- 웹 dev 서버는 `NODE_ENV=development`·`PEAKET_ENV=local`로 띄워 `/queue/{eventId}` rewrite와 개발용 사람 확인 시뮬레이터를 쓴다. 대기열 게이트웨이(4011)도 웹 출처 `http://localhost:3000`을 허용한다.
- ticket-svc·ops-svc까지 호스트에서 돈다. 파트너·관제·스캐너는 각각 로컬 게이트웨이 대역(`tools/local/partner-gateway.mjs`, `apps/console-host/scripts/ops-proxy.mjs`, `tools/local/scanner-gateway.mjs`)을 거쳐 실제 서비스에 붙는다.
- trust-svc(봇 위험 판정)는 kind 데모와 같은 합성 규칙으로 돈다. 사람 확인 비밀을 두지 않아 그 점수만 검증 보류다. 판정 기록은 Kafka로 보내지 않는다.
- realtime-gw(좌석 실시간)는 팬 게이트웨이 대역(4010)이 `/v1/events/{eventId}/seats/stream`을 넘겨 붙는다. 좌석 화면은 전체 보기에서는 구독하지 않고, 확대해 구역이 크게 보일 때만 변경을 받는다.
- 관제의 T-30분 점검을 진행(Go)까지 보려면 30분 안에 열리는 회차를 고르고, 화면까지 켠 채(`--no-frontends` 없이) 동결 창을 계산하는 `freeze-calendar`를 한 번 빌드해 둔다. 대기실·공연 상세·결제 화면은 오픈 앞뒤 한 시간에만 열어 본다. 클라우드 네 항목은 로컬에서 '이 환경에 없음'이고 판정에 들지 않는다.
- 관제 대시보드의 그래프는 지표 저장소(Prometheus, 컨테이너 `peaket-dev-prometheus`, 메모리 512MB까지)에서 읽는다. 서비스의 관리 포트를 5초마다 읽어 하루치를 볼륨 `peaket-dev-prometheus-data`에 쌓는다. Redis·Kafka·서버의 내보내기 도구는 없어 '포화도 요약'은 이벤트 루프만 값이 나온다. 요청이 없으면 그래프가 0이므로 `node tools/local/dev-traffic.mjs --rate 3 --minutes 10`으로 움직이게 한다. 결제 그래프는 화면에서 직접 결제해야 움직인다.
- 소진 경보로 인원이 줄어드는 것(SCR-030): 서버를 `node tools/local/dev-stack.mjs up --auto-admission`으로 켠 뒤, 판매 중인 회차의 동시 예매 인원을 정하고 `node tools/local/dev-slo-burn.mjs on`을 돌린다. 20초쯤 뒤 운영 명령 화면에 인원이 줄었다는 안내가 나온다. 좌석 잡기 실패 지표만 1분 동안 늘려 내고, 판단하는 규칙과 줄이는 일은 운영과 같다.
  - 경보는 회차를 가리지 않는다. 판매 중인 다른 회차의 인원도 함께 줄고, 관제의 남은 허용 실패가 70분 동안 낮게 보인다. 줄어든 회차는 `--auto-admission` 없이 다시 켜도 '자동 증액 멈춤'으로 남는다.
  - 자동 입장 조절은 이 선택지를 붙일 때만 켠다. 켜면 PC가 느릴 때 시연 중에 입장 수가 저절로 줄어든다(ADR-0728).
- 돈은 냈는데 표가 나오지 않은 주문(SCR-045): `node tools/local/dev-ticket-issue.mjs <회차 ID> refuse` 뒤 그 회차의 표를 사면 몇 초 안에 CS 처리함에 미발권 건이 열린다. `normal`로 되돌리고 건에서 [다시 발권]을 누르면 표가 나온다. 구매 서버와 티켓 서버 사이의 중계(포트 25065)가 그 회차의 발권 요청에만 거절을 답한다.
- 파트너 판매 현황은 실시간 집계 저장소(ClickHouse, 컨테이너 `peaket-dev-clickhouse`, 메모리 1.5GB까지)에서 읽는다. 표와 사용자는 운영과 같은 SQL(`data/clickhouse/`)로 `up`마다 맞추고, 자료는 볼륨 `peaket-dev-clickhouse-data`에 남는다. 비밀번호는 다른 로컬 비밀과 같은 `secrets.json`의 `clickhousePassword`다.
  - 대기 인원과 대기열 진입 수는 ops-rt가 Kafka에서 읽어 싣는다. `up`이 순번 기록을 지운 회차는 이 누적도 함께 0으로 돌린다.
  - 판매 좌석과 결제 금액도 운영과 같이 ops-rt가 Kafka의 사건(`trade.seats`·`trade.payments`)에서 싣는다(ADR-0645). 표를 사면 몇 초 안에 바뀐다. 판매 대상 좌석 수만 `dev-stack.mjs`가 20초마다 core DB에서 읽어 싣는다(`dev-clickhouse.mjs`). 좌석 수 파일을 쓰는 코드가 아직 없어 로컬에만 있는 길이다.
  - 2026-12-28 전에 JSON으로 낸 `trade.seats`·`trade.payments` 사건이 Kafka에 남아 있으면 ops-rt 로그에 `stream-rejected` 경고가 그 수만큼 남는다. 새 사건은 실린다.
- 아직 붙지 않은 것: 파트너 공연 결과(야간 집계 `close-runner`와 dbt가 만드는 표가 있어야 해 503이다), Prometheus가 드는 값(나머지 관제 위젯, 자동 입장 조절), 실시간 표의 신선도(심장 박동 `rt-pulse`를 띄우지 않아 관제 위젯이 '3,600초 전'과 저하 상태로 보인다), 팬 메일(파일로 남는다)·문자(`--solapi-sim`일 때만 흉내가 받는다) 발송, ticket의 Outbox 릴레이(쿠버네티스 Lease가 있어야 뜬다). 관제의 설정형 명령(로그 레벨 등)은 `ops-relay`가 내보내지만, 서비스마다 받았는지는 Prometheus로 확인하므로 로컬에서는 '적용 확인'이 끝나지 않는다.
- 로컬 계정은 시드 스냅샷과 같은 `.cache/peaket-tools/demo-secrets/secrets.json`의 `accounts` 값을 쓴다(비밀번호·TOTP 시드). 파트너 `stella-admin@peaket.test`·`stella-member@peaket.test`, 관제 `sujin@peaket.test`(commander)·`minho@peaket.test`(operator)·`seoyeon@peaket.test`(viewer)·`daeun@peaket.test`(cs_agent)·`jun@peaket.test`(cs_lead)·`second@peaket.test`(commander). 웹 모의 OIDC는 카카오 `jimin`, 구글 `haneul`로 로그인된다. `staff.localhost:3000`에서 같은 구글 계정으로 로그인하면 팬과 분리된 스태프 계정(LUMEN 회차 gate_lead 배정)이다.
  - 2인 승인과 재인증을 끝까지 볼 계정은 `up`이 없는 것만 더한다(`dev-accounts.mjs`, 이메일은 모두 `<이름>@peaket.test`): CS 책임자 `hana`·`bora`, 총괄이면서 접속기록 점검자 `yuna`, 파트너 관리자 `stella-second`. `jun`과 `minho`에는 패스키를, `second`에는 부정 거래 조사관 지정을 준다. 조사관이 요청한 조치의 승인은 `sujin`이나 `yuna`가 한다.
  - 새 계정의 비밀번호·인증 앱 시드·패스키 열쇠도 `secrets.json`에만 있다. `node tools/local/dev-browser.mjs <이름>`으로 열면 패스키가 든 창이 뜬다. DB에 바로 넣으므로 감사 기록은 남지 않는다. 배포하는 데모의 시드에는 없다.
- 클라우드나 다른 회사가 맡는 것의 대역과, 일부러 상황을 만드는 명령(ADR-0728). 모두 서버 폴더에서 돌린다.
  - 부정 거래 조사(SCR-070·071): `second`로 로그인해 `/investigations`에서 회차 '겨울밤 재즈 클럽'을 연다. 서버를 처음 켜고 5분쯤 뒤 후보 묶음, 단계 시각표, 연결 그래프가 나오고 규칙 돌려 보기를 할 수 있다. 이 회차의 여정과 계정은 지어낸 것이라 취소할 표가 없다. 진짜로 산 회차는 판매를 연 지 한 시간 뒤 후보 계산이 돈다.
  - 법정 파일과 증거: 파일은 `.cache/peaket-dev/files/`에 남고, 올리면 바로 악성 코드 검사를 지난 것으로 표시된다. 시험용 악성 파일(EICAR)은 위협으로 표시된다.
  - 가상계좌: 흉내 결제사로 결제하는 회차에서 가상계좌를 고르면 계좌번호가 나온다. `node tools/local/dev-deposit.mjs`가 입금한다(`--list`는 기다리는 계좌 보기). 서버를 다시 켜면 흉내 결제사가 잊으므로 그 전에 입금한다.
  - 지금 볼 회차: `node tools/local/dev-event.mjs lobby --minutes 15`는 오픈 전 대기실이 바로 열려 있는 회차를, `sale`은 1분 반 뒤 여는 회차를 만든다. `--pay simulator`를 붙이면 흉내 결제사로 결제하고 가상계좌도 고를 수 있다.
  - 추가 검증(SCR-009): `node tools/local/dev-network.mjs jimin@example.test hosting` 뒤 그 계정으로 줄을 서면 추가 검증으로 간다. 되돌리려면 `home`이다. 대역 차단 명령의 효과 줄도 이렇게 들어온 사람이 있어야 값이 나온다.
  - 진행 불가(No-Go): `node tools/local/dev-nogo.mjs redis` 뒤 T-30분 점검을 새로 읽는다. `off`로 되돌린다. 적지 않으면 고를 수 있는 항목을 보인다.
  - 파트너 웹훅: 파트너 콘솔에 `https://webhook.receiver.example/orders`를 등록하면 `http://localhost:28926` 화면에 받은 것이 보인다. 등록할 때 받은 비밀 값을 그 화면에 넣으면 서명을 확인한다. 실패와 재전송은 주소 끝을 `/fail`로 등록해 본다.
  - 새로 생긴 오류(SCR-029): 서비스 로그의 오류 줄을 세어 보인다. 지난번까지 본 적 없는 오류가 '새로 생긴 오류'다.
- 끝에서 끝 흐름(LCH-150): `node tools/local/flows/booking-to-settlement.mjs`가 새 팬과 새 회차(제목이 `[흐름 시험]`으로 시작)를 만들어 줄 서기 → 결제 → 발권 → QR 입장 → 한 장 취소 → 판매 현황 → 정산서 → 분석 마감까지 돌리고 숫자를 견준다. 서버를 띄운 폴더에서 돌리고, 다른 폴더에서는 `--server-root <서버 폴더>`를 붙인다. 실패가 하나라도 있으면 끝 코드가 1이다.
  - 5분에서 20분 걸린다. 서버가 공연끼리 오픈을 5분 넘게 떼어 놓게 하고, 회차 기준 자료는 10분마다 나온다. 분석까지 볼 필요가 없으면 `--skip-warehouse`를 붙이고, 고친 dbt 모델을 서버에 반영하기 전에 보려면 `--model-root <저장소 폴더>`를 준다. 분석 마감에는 dbt가 있어야 한다(`cd data; uv sync --locked`).
  - 결제사와 본인확인 기관만 흉내이고 나머지는 진짜 API다. 시험 회차의 자료를 직접 고친 것(결제사 지정, 정산서를 위한 결제사 이름)은 끝에 따로 적는다. 만든 회차와 정산서는 지우지 않는다.
  - `flows/event-cancellation.mjs`(35~45분): 표를 판 회차를 취소해 전액 환불·배상·표 무효를 보고, 다른 회차는 연기해 표 유지와 공제 없는 환급, 입장한 표의 환급 거절을 본다. 하나만 돌리려면 `--only cancel`이나 `--only postpone`을 붙인다.
  - `flows/box-office.mjs`(15~30분): 매표소 켜기·열기, 흉내 단말기 판매, 종이 표 입장·다시 뽑기·취소, 온라인 표의 종이 교환, 초대권을 돌리고 파트너 판매 현황과 견준다. 매표소는 온라인 판매가 끝나야 열려 판매를 6분만 연다.
  - `flows/account-withdrawal.mjs`(5~15분): 표를 가진 팬의 탈퇴(환급 안내·공제·서비스마다의 파기)와 계정 병합 뒤의 QR 입장을 본다.
  - 새 흐름은 `flows/` 아래에 스크립트를 하나 두고 `lib/flow.mjs`의 `runFlow`로 감싼다. 팬(`fan.mjs`), 관리 계정(`admin.mjs`), 회차(`event.mjs`), 예매(`purchase.mjs`), 결제사 흉내(`payment.mjs`), 월렛(`wallet.mjs`), 스캐너(`scanner.mjs`), 판매 숫자(`sales.mjs`), 정산(`settlement.mjs`), 분석(`warehouse.mjs`), 불변식(`invariants.mjs`)을 골라 쓴다. 관리 계정은 비밀번호를 틀리면 잠기므로 로그인이 한 번 실패하면 멈춘다.
  - 팬 알림: `node tools/local/flows/fan-notifications.mjs`가 오픈 알림 신청 → 예매 → 한 장 취소 → 회차 연기마다 알림함, 이메일 파일, 문자·알림톡 발송 기록을 견준다. 서버를 `dev-stack.mjs up --solapi-sim`으로 켜야 하고, 문자·알림톡은 이 PC의 Solapi 흉내(`local-solapi.mjs`)로만 간다. 알림이 밖으로 나갈 수 있는 설정이면 아무것도 만들지 않고 멈춘다. 15분쯤 걸린다. 관제의 알림톡 템플릿 등록과 심사도 이 흉내가 받아 10초 뒤 승인한다.
  - 굿즈 반품: `node tools/local/flows/merch-return.mjs`가 새 상품 둘을 게시해 택배 주문 → 송장 → 한 상품 반품 → 도착 확인 → 환급, 현장 수령, 굿즈 정산의 셈까지 돌린다. 굿즈의 결제사는 회차처럼 지정할 수 없어, 만든 결제 시도의 결제사만 흉내로 바꿔 적는다. 토스 시험 키로 켠 서버여야 택배 결제가 시작된다. 상품 정산서는 셈만 하고, `--settle-goods`를 붙이면 진짜로 만든다(같은 파트너의 정산되지 않은 다른 굿즈 주문도 함께 들고 지울 수 없다).
  - 순번 나눠 주기: `node tools/local/flows/queue-spread.mjs [--fans <2~20>]`가 관제 명령 '몰릴 때 순번 나눠 주기'(ADR-0659)를 두 총괄 책임자로 켜고 팬 여럿(기본 8명)을 한꺼번에 줄 세운다. 번호가 겹치지 않는지, 새로고침·재접속에도 그대로인지, 모두 차례가 오는지 본다. 명령이 서버 전체에 걸려, 켜 둔 몇 분 동안 다른 회차에 줄을 서는 사람도 0~15초 늦게 들어간다. 끝나면 끄고, 끄지 못해도 10분 뒤 꺼진다.
  - 추가 오픈: `node tools/local/flows/extra-open.mjs`가 새 회차에서 다섯 자리를 유보석으로 빼 두고, 추가 오픈을 정했다 취소하고, 다시 정해 풀린 자리를 산다. 남은 좌석과 판매율이 유보석을 뺀 값인지(ADR-0713)도 견준다. 추가 오픈은 24시간 앞부터만 정할 수 있어 그 시각을 당기는 것만 DB에서 고친다. 회차 기준 자료를 기다리느라 15분쯤 걸린다.
  - 관리 계정은 로그인을 둘까지만 유지한다. 흐름이 `stella-admin`·`minho`·`sujin`으로 로그인하면 그 계정으로 열어 둔 가장 오래된 브라우저가 로그아웃될 수 있다. 같은 까닭으로 흐름 여럿을 동시에 돌리지 않는다.
- 정산서를 바로 보기(LCH-150): 회차 정산서는 회차가 끝난 다음 영업일 06시에, 상품 정산서는 주의 첫 영업일 06시에만 계산한다. `node tools/local/settle-now.mjs`가 그날을 기다리지 않고 같은 계산을 부른다. 서버를 띄운 폴더에서 돌리고, 다른 폴더에서는 `--server-root <서버 폴더>`를 붙인다.
  - 붙이는 것이 없으면 미리 보기다. 만들 때는 `--goods --apply`(굿즈) 또는 `--event <회차 ID> --apply`(티켓 한 회차)다. 만든 정산서는 지울 수 없다.
  - 주문과 회차의 날짜는 바꾸지 않는다. 굿즈는 정산 기준일(받은 날부터 7일이 지난 다음 날 등, `docs/features/settlement.md` §4.5)이 든 미래의 주를 넘기고, 티켓은 회차의 진짜 끝나는 시각을 넘긴다. 회차가 끝나기 전에 만들면 그 뒤에 팔린 표는 들지 않는다.
  - 결제사 흉내(`SIMULATOR`)로 낸 결제는 정산서에 들 수 없다. 토스나 포트원 시험 결제로 새로 사야 한다. 상품은 보냈거나(송장 등록) 받은 뒤여야 한다.
  - 이의 기한(2영업일)과 지급일은 앞당기지 않는다. 확정은 서버를 켜 둔 채 기한이 지나면 30분 안에 된다.
- 스캐너 시험: `up`이 티켓 DB에 기기 `동문-01`과 LUMEN 회차 배치를 넣는다. 관제 `/scanner-devices`에서 `동문-01`의 새 등록 코드를 받아 스캐너 `/enroll?live=1`에 넣고, 스캐너 `/login?live=1`에 뜬 승인 주소(`staff.localhost:3000`)를 열어 `haneul`(Google)로 로그인하고 승인하면 근무 준비·스캔 화면까지 이어진다.
- 파트너·관제·스캐너는 비로그인 상태로 보호 화면 주소를 열면 화면을 그리기 전에 서버(파트너는 Next proxy, 관제는 dev/preview 서버, 스캐너는 Vite 미들웨어)가 `/login`으로 보낸다. 스캐너는 IndexedDB의 토큰 대신 로그인 때 심는 표시 쿠키(`peaket_scanner_session`)로 먼저 가른다.
- 관제 dev 서버는 로컬에서 Module Federation 원격 빌드 없이 `PEAKET_CONSOLE_BUILD=single`로 띄운다.
- `up`은 스냅샷의 빈 좌석·가격 등급·공연 이미지 표를 채우고, `tools/local/dev-content.mjs`로 추가 공연 5개(예정·판매 중·매진·종료)·홈 테마 2개·굿즈 상품 12개(이미지·재고·판매 상태·현장 수령 시간대 포함)와 스캐너 시험용 기기·배치를 멱등하게 넣는다. 스냅샷의 스태프 배정을 스태프 전용 계정으로 옮기고(ADR-0490), 구역 없이 발권된 티켓에 게이트 구역을 채운다(ADR-0524). 추가 공연은 회차 ID가 손으로 정한 값이라 좌석 기록·입장 스캔·스캐너 변경 표에 그 ID 범위의 파티션도 만든다. 매번 새 회차 일정 사본을 넣는다. 대기 순번은 다시 켜도 남아, 켜기 전에 받은 대기표로 이어서 기다리거나 입장할 수 있다. 다만 스냅샷을 막 부었을 때는 모두, 아직 오픈 전인 추가 공연은 켤 때마다(오픈 시각이 뒤로 밀리므로) 순번 기록을 지운다(`tools/local/queue-state.mjs`).
- 스냅샷 복원은 데이터가 빈 DB에만 하고, 뜬 날과 복원하는 날이 달라도 멈추지 않게 붓기 전에 SQL을 손질한다(`tools/local/snapshot-sql.mjs`): 스냅샷에만 있는 일별 파티션(`outbox_pYYYYMMDD`)을 만들고, 마이그레이션 기록(`peaket_migration`)은 지금 판을 남기며, 스냅샷이 채울 표를 먼저 비운다. 공연 일정은 뜬 날 기준이라 시간이 지나면 판매가 끝난 회차가 늘어난다(`dev-content.mjs`가 넣는 추가 공연은 늘 오늘 기준).

```bash
node tools/local/cluster.mjs demo [--skip-build] [--only <목록>]
node tools/local/cluster.mjs demo-update <목록> [--skip-build]
node tools/local/cluster.mjs demo-seed [--check|--apply] [--json]
node tools/local/cluster.mjs demo-status [--json]
node tools/local/cluster.mjs demo-down
```

BAT-086 재현 스크립트가 도는 **로컬 데모 무대**를 올립니다(계획 `docs/review/plans/BAT-087.md`, 정본 `docs/infra.md` §3 '로컬 데모 무대'). 클러스터는 `lane4-demo`, kubeconfig는 `.cache/peaket-tools/kubeconfig-lane4-demo`이고 다른 갈래의 `peaket`·`lane4-*` 클러스터는 건드리지 않습니다. `demo`가 ① 이미지 14개(새 이미지 10개·도구 1개 + `bundle`·`ops-svc`·`pg-simulator`) 빌드·kind 적재 ② 네임스페이스 여섯과 `peaket-local`(`queue`·`purchase`·`ticket`·`trust`·`core`·`web`·`peaket-local`) ③ 로컬 S3(moto, `deploy/local/aws.yaml`)와 `peaket-image` 버킷 ④ PostgreSQL 하나(논리 DB 여섯)·Valkey·Kafka 토픽·Secret·모의 악성 코드 검사기 ⑤ 마이그레이션 잡 ⑥ 공용 차트 14개(image-worker 포함) ⑦ 실제 백엔드를 보는 게이트웨이 ⑧ 준비 대기까지 합니다. 중간에 하나라도 실패하면 그 자리에서 멈추고 exit 1이며 '준비됨'을 찍지 않습니다.

- **고른 워크로드만 빠르게 반영**: 이미 떠 있는 무대에서 화면이나 서비스 하나를 고쳤으면 `demo-update`를 쓴다. 예: `node tools/local/cluster.mjs demo-update web,queue-room`는 그 두 이미지만 빌드·kind 적재하고 그 두 워크로드만 Helm으로 갱신·재시작한다. DB 마이그레이션·Secret·게이트웨이·시드를 다시 하지 않는다. `bundle`·`ops-svc`·`pg-simulator`처럼 이미지를 재사용하는 워크로드와 `core-svc`/`image-worker`처럼 같은 이미지를 쓰는 워크로드는 함께 반영한다. 변경된 이미지만 모두 다시 구울 때보다 훨씬 짧다.
- **이미지**: `peaket/<워크로드>:demo`, `pullPolicy: Never`. 새 이미지는 `services/{identity-svc,ticket-svc,trust-svc,core-svc,realtime-gw}`와 `apps/{web,partner,console-host,scanner}`,`apps/web/queue-room`의 Dockerfile 10개입니다. `node tools/local/demo-images.mjs --check`가 폴더·기본 이미지 다이제스트·`latest` 없음·비루트 사용자·`.dockerignore` 예외를 정적으로 보고, `--build`는 Docker 잠금 안에서만 부릅니다. `bundle`(queue·admission·purchase·payment), `ops-svc`, `pg-simulator`는 기존 이미지를 그대로 씁니다. `image-worker`는 새로 굽지 않고 `core-svc`의 데모 이미지를 다른 진입점(`dist/image-worker/main.js`)으로 씁니다.
- **이미지 처리(LCH-150 T1)**: core-svc는 `image-worker.core:50051`과 moto S3 `peaket-image` 버킷을 보고, image-worker는 core-svc에서만 50051로 들어오며 나가는 통신은 `peaket-local/aws:5000`과 S3 VPC 443만 엽니다. 모의 검사기는 `mock-malware-scanner.mjs`를 ConfigMap으로 마운트해 100ms마다 새 객체에 `GuardDutyMalwareScanStatus` 태그를 붙이고(비밀 없음), image-worker는 태그가 붙기 전 경합을 없애려고 `PEAKET_IMAGE_SCAN_WAIT_MS=5000`까지 다시 읽습니다(기본 0은 제품 동작 그대로).
- **환경**: `PEAKET_ENV=local`입니다(`demo`가 아닙니다: 합본은 `local`·`ci`에서만 시작하고 identity KMS·웹 모의 OIDC 제공자도 local 전제입니다).
- **호스트·포트**: 정본 이름에 이 PC 포트를 붙입니다(`https://www.peaket.example:18441`~`https://scanner.peaket.example:18445`). identity gRPC는 `127.0.0.1:19051`, 모의 본인확인기관은 `127.0.0.1:18920`이고 브라우저에서는 www 같은 출처 `/mock-idv/verify`로도 엽니다(HTTPS 화면의 혼합 콘텐츠 차단 회피). 브라우저는 Playwright `--host-resolver-rules=MAP *.peaket.example 127.0.0.1`·`ignoreHTTPSErrors: true`, 사람은 hosts 파일을 씁니다(아래 표).
- **인증**: `node tools/local/demo-auth.mjs fan <accountKey>`·`admin <accountKey>`가 표준 출력 한 줄 JSON `{ accountKey, kind, cookies, passkey? }`를 냅니다. 팬은 identity gRPC `CreateSession`, 관리·파트너는 공개 로그인 API(비밀번호→TOTP)입니다. 브라우저에서 직접 로그인할 때는 web 이미지로 띄운 모의 OIDC 제공자(`web/mock-oidc`, www 호스트 `/mock-oidc`)를 거치며 값·비밀은 `.cache/peaket-tools/demo-secrets/`(0600)에만 있습니다. 이 제공자는 로컬 데모에만 넣고 운영·클라우드에는 넣지 않습니다.
- **사람 인증(Turnstile)**: 로컬 데모 web 이미지는 Cloudflare Turnstile 공개 테스트 sitekey(`1x00000000000000000000AA`, 항상 통과)를 빌드 인자로 굽습니다. 추가 검증 화면에서 동의한 뒤에만 띄웁니다(ADR-0590). queue-room은 도구를 싣지 않습니다. www 게이트웨이도 `/_q/`·`/queue/{id}`·`/shop/{id}/queue`를 queue-room으로 보내 같은 출처에서 웹이 저장한 사전 검증 토큰을 읽게 합니다. 로컬 trust-svc는 비밀키를 두지 않아 검증 보류(PENDING)로 동작합니다.
- **좌석맵 파일**: `www` 게이트웨이의 `demo-www-seatmap` 라우트가 `/v1/events/{id}/seatmap-layouts/{판}.json`을 core-svc로 보내고, core-svc가 공개 파일 저장소(`PEAKET_PUBLIC_FILE_DIR` 아래 `public/`)에서 읽어 immutable로 답합니다. 운영은 `www` 배포의 정적 S3/CDN 파일입니다. 판매 설정 사본의 `layoutVersion`은 core DB `event`·`venue`에서 읽어 직접 선택 회차에만 싣습니다(ADR-0478).
- **사진 파일**: `www`의 `demo-www-images` 라우트가 `/review/`·`/production/`·`/banner/`의 게시된 파생본을 `demo-image-origin`으로 보냅니다. 운영은 CDN이 맡습니다(ADR-0528). 게이트웨이 정규식에 `{8}` 같은 반복 횟수를 적으면 Envoy가 크기 상한으로 거절해 `www` 라우트 전체가 적용되지 않으니 짧게 씁니다.
- **실제 알림 발송(선택)**: 데모 비밀 파일 `.cache/peaket-tools/demo-secrets/secrets.json`의 `notify`에 SES·Solapi 값을 넣으면 `demoNotifyEnv`가 Secret `demo-core`로만 옮깁니다. `notify.sms.webhookSecret`에는 원래 비밀이 아니라 Secrets Manager에 넣는 것과 같은 `SHA1(secret)`의 소문자 hex 40자를 넣습니다(런북 §5 단계 4, 원래 비밀은 Solapi 콘솔에만). 이때 `notify.testAllowlist`(글자 또는 배열, 받아도 되는 번호·메일)가 `PEAKET_NOTIFY_TEST_ALLOWLIST`로 함께 가야 하고, 목록이 메일(ses)·문자(solapi) 채널을 덮지 않으면 core-svc가 시작하지 않습니다(ADR-0420 결정 1, 런북 `docs/runbooks/F-06-6-notify-providers.md` §6).
- **시드**: `demo-seed --check`가 참조·비밀 없음·개수 계약을 보고, `--apply`가 부트스트랩 Job 둘 뒤 공개·관리 API로 공연·회차·좌석맵·기기·판매 승인을 넣습니다. 승인 전에 purchase-svc가 읽는 좌석맵 판 파일(`/tmp/seatmaps/{eventId}.json`)을 `kubectl exec`로 bundle 파드에 채웁니다(로컬 데모 전용 예외). 두 번 적용해도 개수가 같고, 두 번째에는 좌석맵을 다시 PUT하지 않지만 판 파일은 다시 씁니다. `--json`은 `created`(`counts`, `purchaseSeatMaps` 포함)·`total`·`eventIds`를 냅니다. 첫 관리자·promoter만 부트스트랩 예외이고 **감사 기록이 남지 않습니다(한계)**. 이어서 `demo.mjs up`은 `fixtures`(수동 시드)까지 자동 적용합니다.
- **로컬 데모 전용 예외(직접 SQL)**: 파트너 공연 목록·상세·스태프 초대 API가 아직 core-svc에 없어(HOT-260·R-548), 로컬 데모 시드만 공연장(`place`)과 스태프 배정(`staff_assignment`)을 직접 SQL로 넣고 기존 공연·회차·스태프를 찾는 읽기도 SQL로 합니다. 공연·회차·좌석맵·기기는 공개·관리 API로만 만듭니다. 판매 심사 제출은 BAT-616의 `POST /v1/partner/productions/{productionId}/sale-review`를 씁니다. 좌석맵 판 파일은 core의 `/var/peaket/public`과 purchase의 `/tmp/seatmaps`가 달라 시드가 bundle 파드에 직접 씁니다. 운영은 파일을 쓰지 않고 purchase-svc가 승인된 판을 core-svc에서 읽습니다. 로컬에서도 판 파일이 없는 회차는 `PEAKET_CORE_HTTP_URL`이 있으면 그렇게 읽습니다(`dev-stack.mjs`는 이 값을 넣고, kind 데모의 합본은 아직 넣지 않습니다. ADR-0610). 이 예외는 운영·클라우드에 쓰지 않습니다.
- **알림 한 줄기(F-06-1, ADR-0421 결정 4)**: identity Outbox 릴레이(`identity-svc-outbox-relay`, 복제 1)를 켜고 Kafka 토픽에 `identity.login-methods-changed`·`identity.accounts-merged`와 세션 종료 사건 `control.sessions-terminated`(`v1-objects.mjs`의 `DEMO_EXTRA_KAFKA_TOPICS`, v1 무대 목록에는 없음)를 더합니다. 릴레이는 Outbox를 차례대로 보내므로 토픽 하나가 없으면 뒤 사건이 모두 막힙니다. core-svc는 gRPC 50051에서 병합 확인과 병합 통지를 받습니다. 릴레이는 `demo-status`의 준비 목록에 넣지 않습니다. 알림 kind 시험의 덧씌우기는 `tools/local/e2e/notify-stage.mjs`입니다.
- **정리**: `demo-down`은 데모 네임스페이스 여섯과 `peaket-local`(moto)을 지우고 `lane4-demo` 클러스터는 남깁니다. 두 번 불러도 exit 0입니다.
- **한계**: 합본 재사용(운영 모양과 다름), 로컬 전용 이미지(GHCR·서명 없음), 부트스트랩 감사 없음, OTel 수집기 없음. 이미지 처리는 로컬 moto·모의 검사기이고 실제 S3·CDN·GuardDuty·IRSA는 T4 몫입니다. 자세한 것은 `deploy/envs/local/demo/README.md`.

```bash
node tools/local/demo-images.mjs --check
node tools/local/demo-seed.mjs --check
node tools/local/cluster.mjs demo-status --json
```

## 한 명령 데모 재현(BAT-086)

빈 PC에서 무대·시드·시연 S1~S9·측정·정리까지 한 번에 합니다(계획 `docs/review/plans/BAT-086.md`, ADR-0325). Node 24와 Docker가 있어야 하고, Playwright는 `tools/web-checks`의 1.64.1을 빌려 씁니다(새 패키지 없음). `doctor`는 패키지와 chromium 실행 파일을 함께 보고, 없으면 설치 명령과 함께 exit 1입니다.

```bash
pnpm --dir tools/web-checks install --frozen-lockfile
pnpm --dir tools/web-checks exec playwright install chromium
node tools/local/demo.mjs doctor
node tools/local/demo.mjs all
```

- **명령**: `all`(무대 → 시드 → S1~S9 → 측정 → 정리), `down`, `status`, `up`, `seed`, `play`, `doctor`, `plan`, `compat`, `cloud-plan`. `all`은 `--skip-build`(이미지가 이미 있으면), `--seed-only`, `--skip-play`, `--keep`(무대를 남김), `--scenarios S1,S4`, `--headed`, `--video`, `--measure <파일>`을 받습니다.
- **두 경로**: 로컬(기본, 0원)은 BAT-087의 `peaket/<워크로드>:demo`와 `deploy/envs/local/demo` 오버레이를, 클라우드(선택)는 `deploy/envs/demo/*.yaml`의 서명 GHCR 다이제스트를 씁니다. 클라우드는 이 묶음에서 실행하지 않고 `deploy/demo/cloud-plan.yaml`의 값 검사(TTL 6시간 [가정]·예산 5만 원 상한·정리 차례)와 `docs/devops.md` §5.1 절차로만 둡니다. 같은 `play`가 두 경로에 쓰입니다.
- **시나리오**: 정본은 `docs/design/d5-screen-blueprint.md` §10.6입니다. `node tools/local/demo.mjs plan --check`가 화면 번호·순서를 대조합니다. S1~S9 모두 실제 API·화면으로 끝까지 부릅니다. S1·S3·S4·S6은 구매 세션 서명(ECDH+HKDF)과 데모 PG 시뮬레이터, S2는 대기열 Redis 매진 픽스처, S5는 팬 재인증·취소, S7은 패스키 재인증·2인 승인(API 세션 둘), S8은 보존한 DPoP 기기 키·판정 넷, S9는 회차 취소·일괄 환불입니다. 화면 방문 실패는 시나리오 실패이고, 증거로만 여는 화면은 `scenarios.mjs`의 `evidenceOnlyScreens`에 적습니다(S1 SCR-001, S5 SCR-014·SCR-041, S9 SCR-044·SCR-043). 확인하지 못한 시나리오는 통과로 세지 않습니다.
- **데모 시계**: 회차 오픈을 지금+30초로 당기고(파트너 회차 고치기, 공개 전에만), 화면의 조건을 기다립니다. 고정 `sleep`으로 화면을 넘기지 않습니다.
- **측정**: `all`은 `docs/review/measurements/BAT-086-demo.md`(정본)와 실행별 `BAT-086-demo-<runId>.md`에 커밋·날짜·PC·도구 판·콜드 스타트(명령 시작~첫 화면)·전체 시간·시나리오별 결과·정리 결과를 씁니다. 실패한 실행도 지우지 않고 실패 단계를 남깁니다. `play`만 돌리면 정본을 덮지 않고 `docs/review/measurements/play/`에 씁니다. `--seed-only`·`--skip-play`처럼 0건 실행은 '건너뜀'으로 적고 통과로 세지 않습니다. 비밀·토큰·쿠키는 싣지 않습니다.
- **호환 시연**: `node tools/local/demo.mjs compat`는 임시 `git clone --shared`에서 같은 커밋 통과와 `v0.0.0` 태그와 견준 깨짐(응답 필드 하나 삭제) 검출을 보입니다(계획의 `v0.0.0-demo`는 출시 태그 규칙 vX.Y.Z 밖이라 v0.0.0을 씁니다). 실제 저장소·원격·태그는 건드리지 않고, Docker가 없으면 exit 2입니다.
- **한계**: S7의 2인 승인은 API 세션 둘(브라우저 맥락 하나)입니다. S8은 보존한 DPoP 키로 기기를 등록하지만 실제 카메라·기기는 쓰지 않습니다. Docker·kind 실행은 Docker 잠금(`bash D:/ticketpass-locks/lock.sh take docker <갈래-묶음>`) 안에서 합니다.

## 수동 테스트 데이터와 계정 열기(로컬 데모)

`lane4-demo`를 사람이 직접 눌러 보기 위한 추가 데이터와 브라우저 열기 도우미다. 자동 시나리오(`play`·`all`)와 클라우드 데모는 기본 시드만 쓰므로 영향받지 않는다.

```bash
node tools/local/demo.mjs up          # 무대를 올리고(이미 있으면 재사용) 기본 시드와 수동 시드를 자동 적용
node tools/local/demo.mjs fixtures    # 수동 테스트용 데이터를 멱등하게 추가(두 번 돌려도 중복 없음)
node tools/local/demo.mjs open jimin --path /my/tickets
node tools/local/demo.mjs open stella-admin --origin partner
node tools/local/demo.mjs open sujin --origin console
```

- **`up`**: 클러스터가 이미 준비돼 있어도 `demo-seed --apply`를 자동으로 불러 공연·배너가 빈 화면으로 남지 않게 하고, 이어서 `fixtures`도 적용해 홈 coming soon·검색 조건·굿즈 스토어가 바로 채워지게 한다.
- **`fixtures`로 들어가는 것**: 위 수동 데이터에 더해 홈 coming soon·검색 필터용 오픈 예정 공연 3개(연극·클래식·기타, 서로 다른 공연장·일정), 파트너 상품 3개(응원봉·티셔츠·프로그램북, 게시 상태), 팬 `jimin`의 찜 2개·문의 1건(CS 케이스 포함)·E-1 공개 후기 1건·E-1 실제 구매 티켓(2좌석)·파트너 `stella-admin`이 제출한 판매 검토 대기 공연 1건. 티켓은 실제 공개 API 구매 흐름(대기열→좌석 홀드→주문→결제→발권)으로 만들며, 이미 있으면 다시 만들지 않는다.
- **소셜 로그인(로컬 전용)**: `/login`의 제공자 버튼은 클러스터 안 `web` 이미지로 띄운 모의 OIDC 제공자와 실제 로그인 경로를 탄다. 카카오는 시드 팬 `jimin`(`demo-kakao-jimin`), 구글은 `haneul`(`demo-google-haneul`)로 로그인되고, 네이버는 새 계정으로 가입 흐름부터 시작한다. 모의 OIDC는 `lane4-demo`의 web 이미지·`demo-web` Secret으로만 들어가며 운영·클라우드 경로에는 없다. 브라우저는 `https://www.peaket.example:18441/mock-oidc/...`의 같은 출처 인가 주소로 간다.
- **카카오톡 공유**: 로컬 web 이미지를 빌드할 때 `apps/web/.env.social.local`(또는 환경 변수)의 공개 `NEXT_PUBLIC_KAKAO_JS_KEY`를 빌드 인자로 넣는다. 값이 없으면 기존 주소 복사 폴백을 유지하며, 실제 공유 창은 카카오 콘솔 웹 도메인에 로컬 데모 출처(`https://www.peaket.example:18441`)가 등록돼 있어야 열린다.
- **장소 지도**: 공연 상세 장소 섹션은 카카오 지도 JavaScript SDK로 지도와 표식을 그리고, 키가 없거나 SDK를 싣지 못하면 오픈스트리트맵 삽입 지도로 위치를 유지한다(ADR-0501). 같은 `NEXT_PUBLIC_KAKAO_JS_KEY` 앱에서 카카오 콘솔의 지도/로컬 서비스를 켜고 웹 도메인(`https://www.peaket.example:18441`)을 등록해야 실제 카카오 지도가 뜬다. 꺼져 있으면 SDK가 `403 App disabled OPEN_MAP_AND_LOCAL service`로 거절된다. 로컬 데모 공연장 다섯 곳의 주소는 가짜라서 이름별 서울 좌표를 쓴다.
- **브라우저 HTTPS 인증서**: 게이트웨이 인증서는 클러스터를 만들 때 이 PC에서 만든 자체 서명 인증서다. `www`에서 경고를 넘겨도 `api.peaket.example` 등 다른 호스트는 브라우저가 따로 신뢰하지 않아 검색·로그인 요청이 `net::ERR_CERT_AUTHORITY_INVALID`로 실패한다. `.cache/peaket-tools/demo-contract.json`의 `caPem`을 파일로 저장해 현재 사용자 신뢰된 루트에 넣고 브라우저를 다시 시작한다(Windows: `certutil -user -addstore Root <파일>`). 클러스터를 새로 만들면 인증서가 바뀌므로 다시 넣는다.
- **`open <계정>`**: 제품 앱에 우회 경로를 만들지 않고, `demo-auth`가 만든 세션 쿠키를 Playwright Chromium 창에 넣어 열어 준다. 관리자 계정은 데모 패스키를 가상 인증기로 등록한다. `--origin`을 생략하면 팬은 `www`, 파트너 관리자·구성원은 `partner`, 그 밖의 운영 계정은 `console`으로 열린다. `--origin scanner`·`--origin queue`도 고를 수 있다. 창을 닫으면 명령이 끝난다.
- **계정(시드 비밀은 `.cache/peaket-tools/demo-secrets/`에만 있음)**: 팬 `jimin`·`haneul`·`doyun`·`newbie`, 운영 `sujin`(commander)·`minho`(operator)·`seoyeon`(viewer)·`daeun`(cs_agent)·`jun`(cs_lead)·`second-commander`, 파트너 `stella-admin`·`stella-member`. 패스키 계정은 `sujin`·`second-commander`·`stella-admin`.
- **화면별로 보이는 것**:
  - 팬: 홈 배너 3개·공연 7개(판매 중 4 + coming soon 3), 굿즈 스토어 상품 3개, 공연 상세의 후기 1건, `/my/likes` 찜 2개, `/inquiries` 문의 1건, `/my/orders`·`/my/tickets` 구매 1건과 ISSUED 티켓 2장, 스캐너는 `haneul` 배정(E-1)과 기기 7대.
  - 파트너(`stella-admin`): 공연 목록 8개(기본 4 + coming soon 3 + `수동 테스트용 신규 공연`), 판매 검토 대기 1건, 상품 목록 3개.
  - 관제(`sujin`·`minho`): `/sale-reviews` 판매 검토 대기 1건, `/cs/inbox` 문의 케이스 1건, `/dashboard`·`/commands`·`/audit`는 기존 시드 계정으로 확인.
- **한계**: `fixtures`는 로컬 `lane4-demo` DB에만 쓰는 보조 데이터이고 운영·클라우드 경로에 넣지 않는다. 후기는 공연 종료 전 공개 후기 API가 막으므로 로컬 데모에서만 직접 SQL로 넣는다. 굿즈 이미지는 현재 상품 속성 스키마가 허용하지 않아 기본 아이콘으로 보인다. 실제 결제·알림 발송·실기기 스캔은 하지 않는다.

## 합성 승인 업무 시드(F-04-15-stage)

`fraud-approval-seed.mjs`는 무대·통합 시험에서 쓸 합성 `FRAUD_ACTION` 승인 업무(`restrict`·`cancel`·`own`)를 만든다. 계획은 `docs/review/plans/F-04-15-stage.md` §3.1~§3.2, 단위 시험은 `fraud-approval-seed.test.mjs`(Docker 없음)다.

```bash
# DB에 닿지 않는 인자·환경 점검(저장소를 만들지 않는다)
PEAKET_ENV=local node tools/local/fraud-approval-seed.mjs --check --tag <태그>

# 실제 적용: ops DB + identity DB(로컬·CI 루프백만)
PEAKET_ENV=local PEAKET_DATABASE_URL=postgres://…@127.0.0.1:5432/peaket \
  node tools/local/fraud-approval-seed.mjs --apply --tag <태그> \
  --requester <관리 계정 UUID> [--owner <관리 계정 UUID>] [--event <회차 UUID>] \
  [--variant restrict,cancel,own] --identity-database-url postgres://…@127.0.0.1:5432/identity
```

- **막는 장치(저장소를 만들기 전에 판정)**: ① `PEAKET_ENV`가 `local`·`ci`가 아니면(없음·빈 값·`demo`·`staging`·`prod` 포함) exit 2 ② 두 DB 주소의 호스트가 루프백(`127.0.0.1`·`localhost`·`[::1]`)이 아니면 exit 2 ③ 모르는 인자·빈 태그·모르는 변형·UUID가 아닌 requester/owner/event는 exit 2. `--check`는 DB에 닿지 않고 ops-svc `dist`도 읽지 않는다.
- **합성 표시**: 모든 ID는 `sha256('peaket-fraud-seed:' + 태그 + ':' + 자리)`에서 뽑은 UUID 꼴이고, 사건 의견·기록 메모는 `[합성 시드]`로 시작한다. 같은 태그를 두 번 넣어도 업무·사건 수가 늘지 않는다(이미 있는 승인 업무는 건너뛴다).
- **요약 값**: 묶음 구매 수 7·한도 2·점수대 `MEDIUM`·공유 속성 둘, 사유 범주는 `MACRO_BOT` 밖이다. 서버 기본값(한도 4·`HIGH`·빈 목록)이 새면 단위 시험이 잡는다.
- **시각**: 요청·기한·마감을 UTC 15:30(KST 다음 날 00:30)으로 맞춘다. 요청 시각이 지금보다 뒤면 하루 앞으로 당긴다.
- **identity 행**: 대상 팬 계정마다 `account`(id, ACTIVE, created_at)를 먼저 넣고(외래키), `identity_verification`(ci_hmac 32바이트·키 판 1, pid·키 판 1, `source_record` `STAGE_FRAUD_SEED:<태그>`)을 넣는다. 둘 다 `on conflict do nothing`이다. 이 행이 없으면 이용 제한 실행이 `NO_VERIFICATION`으로 끝난다(계획 '감독에게' 4, M12).
- **identity 주소를 주지 않으면**: ops 기록만 넣고 `identityRows: 0`을 낸다(무대는 늘 준다).
- **출력**: 표준 출력 한 줄 JSON(`ok`, `mode`, `tag`, `variants`, `created`, `skipped`, `approvals`, `verificationAccounts`, `identityRows`). 비밀·접속 주소는 싣지 않는다.
- **dist 의존**: `--apply`는 늦게 `services/ops-svc/dist`의 Drizzle 저장소와 `packages/platform/dist`를 읽는다. 먼저 서비스를 빌드한다(`pnpm exec turbo run build --filter=@peaket/ops-svc`).

## 고정 판(2026-11-01)

| 무엇 | 판 | 고른 까닭 |
| --- | --- | --- |
| kind | v0.33.0 | 최신. 노드 이미지는 이 판이 만든 `kindest/node:v1.35.8`을 다이제스트로 고정합니다(`deploy/local/kind.yaml`) |
| kubectl | v1.35.8 | 노드 쿠버네티스와 같은 판(판 차이 없음) |
| helm | v3.22.1 | ArgoCD가 그리는 v2 차트 형식과 같습니다. 4.x로 갈 이유가 아직 없습니다 |
| Strimzi | 0.47.0 | Kafka 3.9를 받는 마지막 판입니다(0.48.0이 3.9를 뺐고 1.x는 4.2 이상만). 운영 MSK와 같은 3.9.x를 쓰려고 고릅니다(docs/devops.md §9.4). 더 고쳐지지 않는 판이라 로컬·CI에만 씁니다 |
| Kafka | 3.9.1(KRaft, 브로커 겸 컨트롤러 하나) | Strimzi가 3.9.2 이미지를 내지 않습니다. 통합 시험의 공식 컨테이너는 3.9.2입니다 |
| PostgreSQL | 18(`postgres:18-alpine` 다이제스트) | 통합 시험과 같은 이미지 |
| AWS 흉내 서버 | moto 5.2.5(Apache-2.0) | LocalStack은 계정·인증 토큰이 있어야 떠서(infra §3) 계정 없는 대역으로 바꿨습니다(추천 적용 2026-11-01) |
| Prometheus | v3.14.0(다이제스트, 2026-11-02 확인) | 로컬 관측 최소의 지표 저장소. exemplar 저장을 켭니다(docs/observability.md §2) |
| Grafana | 13.2.5(다이제스트, 2026-11-02 확인) | 로컬 관측 최소의 대시보드. 13.2 줄의 최신 고침 판입니다 |
| metrics-server | v0.9.1(설치 파일 해시·이미지 다이제스트, 2026-11-03 확인) | v0 배포의 CPU HPA 지표. kind 노드의 kubelet 인증서가 자체 서명이라 `--kubelet-insecure-tls`를 더합니다 |
| Valkey | 8.1(`valkey/valkey:8.1-alpine` 다이제스트) | v0 배포의 대기열 Redis. 통합 시험과 같은 이미지입니다 |
| Envoy Gateway | 1.10.0(설치 파일 해시·컨트롤러 이미지 다이제스트, 프록시는 이 판의 기본 Envoy 1.40.2 다이제스트, 2026-11-16 확인) | 게이트웨이 다섯의 컨트롤러(docs/infra.md §4.1 'Envoy 게이트웨이의 첫 구현', BUILD_ORDER HOT-400). 공식 릴리스(envoyproxy)의 최신 안정판이고, 게이트웨이가 쓰는 출처 확인(`SecurityPolicy.csrf`)·응답 머리 `addIfAbsent`·Lua 환경 값 허용이 이 판에 있습니다. 로컬에서는 컨트롤러·프록시 이미지를 태그로 미리 싣습니다(`cluster.mjs gateways`) |
| Kyverno | 차트 3.10.0(appVersion v1.20.0), 네 컨트롤러 이미지 다이제스트 고정(2026-11-20 GHCR 목록 다이제스트) | Kyverno CEL 입장 정책의 kind 시험(BUILD_ORDER BAS-150·BAT-085, ADR-0318). `cluster.mjs kyverno`가 Helm으로 설치하고 그 환경의 정책을 적용합니다. 차트는 `deploy/platform/kyverno/values.yaml`(복제 3·PDB 2·관제 풀·이미지 다이제스트) |
| Envoy 레이트 리밋 서비스 | `docker.io/envoyproxy/ratelimit:5ae0682e`(목록 다이제스트 `sha256:b95206e32b1a5f824fb06062fbb85bbdfb7f5de54135e92afe8462f22c979681`, 2026-11-16 레지스트리 조회) | 전역 레이트 리밋의 판정 서버(docs/infra.md §4.1 '전역 레이트 리밋 걸기', BUILD_ORDER HOT-410). 판을 따로 고르지 않고 Envoy Gateway 1.10.0 설치 파일의 기본값을 씁니다(감독 승인 2026-11-16: 공식 레지스트리·다이제스트 고정·판 기록). 로컬에서는 태그로 미리 싣습니다 |

## AWS 흉내 서버의 한계(2026-11-01 확인)

- 서명과 IAM 권한을 검사하지 않습니다. 권한 시험은 이것으로 하지 않습니다.
- S3 보존 기한 읽기(`GetObjectRetention`)를 구현하지 않고 객체를 돌려줍니다. 보존 값은 객체 머리(`HeadObject`의 `ObjectLockMode`·`ObjectLockRetainUntilDate`)로 봅니다. 보존·법적 보존이 판 지우기를 막는 것은 같습니다.
- KMS 검증이 틀린 서명에 `KMSInvalidSignatureException` 대신 `SignatureValid: false`로 답합니다. 어댑터는 실제 AWS처럼 예외로 다뤄야 하고, 시험은 두 답을 모두 '검증 실패'로 봅니다.

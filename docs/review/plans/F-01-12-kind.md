# 기능 계획: F-01-12-kind (OPS-070 수집기 kind 배포·텔레메트리 라우트 실제 수집기·Prometheus app 라벨·브라우저→지표 확인)

- **무엇·왜**: F-01-12(관측·경보, B, OPS-070)의 남은 몫 **V-T56 ⑤**. T1(R-914)이 만든 `services/telemetry-ingest`와 gw-fan `/_t/*` 입구를 kind에 올리고, 화면이 보낸 세 경로 사건(검색 품질 포함, ADR-0271 결정 20)이 Prometheus 지표로 보이는지 본다. BUILD_ORDER 완료 정의가 "로컬 kind에서 화면이 보낸 사건이 지표로 보인다"이고, 장부 `V-T56 ①~⑤` 가운데 ⑤만 'ID만'이다(2026-12-09 `ledger.mjs`: 자동 4·ID만 1). ADR-0439 결정 8·앞 계획 §15가 "⑤가 통과해야 완료"로 정했다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/lane-obs-f0112-kind`, 가지 `feature/lane-obs-F-01-12-kind`, 기준 `origin/develop` `e7a952e9d`. 이 계획 커밋은 문서 한 파일만 바꾼다.
- **등급·차례**: **B**. 계획 → 시험 → 시험 리뷰(고정) → 구현. B라 구현 리뷰·검증·`Batch-Grade`가 없다(ADR-0372·ADR-0331). ADR-0332 **구간 5의 kind 몫**이라 ADR-0331 결정 7·9의 kind 유예를 받지 않는다. `PEAKET_KIND_IN_CI`를 켜는 일은 소유자 몫이고, 이 묶음은 `ci-kind.yml` 주간·수동 단계와 로컬 kind 확인까지다.
- **넣지 않는 것**: CloudFront 화면 배포 넷·원본 머리(F-09-4/INF-020, T3/T4), WAF IP당 제한(T4), Sentry 전달(ADR-0439 결정 7). kind에는 CloudFront가 없어 시험 클라이언트가 대역 머리를 붙인다.
- **정본**: `docs/verification.md` V-T56 ⑤(656행), `docs/api/guidelines.md` §9(260~264행), `docs/infra.md` §3(279행)·§4.1(358~384행), `docs/observability.md` §1(106·294행)·§8(616행)·§11(718행), `docs/frontend.md` §5.16(1563~1590행), `docs/api/asyncapi.yaml` `RumSample`(679~700행), ADR-0439·0145·0271·0076·0079, `docs/devops.md` §3.1(189행)·§3.3(231행)·§5.2(409행).

## 1. 지금 있는 것과 빈자리(기준 트리)

| # | 필요한 것 | 지금 | 자리 | 이 묶음 |
| --- | --- | --- | --- | --- |
| 1 | 수집기 이미지·배포 값 | Dockerfile은 있다. 빌드 기록·`ci.yml` 이미지 잡 행렬·값 파일이 없어 메시 생성기가 대조를 건너뛴다. `.dockerignore` 예외는 CIFIX-mq가 더했다 | `services/telemetry-ingest/Dockerfile`, `.dockerignore` 31행, `deploy/workloads/`, `deploy/envs/local/` | **명령이 빌드·싣기, 기본·로컬 값 새로** |
| 2 | 메시 원천 | 있다. `observability`, 라벨 `app.kubernetes.io/name: telemetry-ingest`·`component: service`, REST 8080, 지표 9464. 라벨은 `[가정]` | `deploy/platform/mesh/port-allow.yaml` 294~301행 | 값이 라벨·포트와 같게, 가정 닫기 |
| 3 | gw-fan 라우트·정책 | POST 라우트·정책은 있다. 비POST는 `gw-fan-not-found` 404로 간다(405 규칙 없음) | `deploy/gateways/routes/gw-fan.yaml` 539~588행, `deploy/gateways/gw-fan.yaml` 921~948·1281~1316행, `00-common.yaml` 1269~1288행 | **POST 유지, 405 규칙 새로(§5.5)** |
| 4 | 로컬 게이트웨이 무대 | `localGatewayObjects`가 모든 라우트 백엔드를 `gateway-echo`로 바꾸고 ReferenceGrant를 모두 뺀다 | `tools/local/gateway-objects.mjs` 252~288행 | **텔레메트리 라우트만 실제 수집기로** |
| 5 | 로컬 Prometheus | 있다(`observability`, 5초, `auto-reload-config` 10초). `pods` 일이 주석 파드를 긁고 대상 `app`을 파드 라벨에서 옮긴다 | `deploy/local/observability.yaml` 54~84·281~282행, observability §1 294행 | **라벨 충돌 해소(§4)** |
| 6 | 데모 무대 | `demoGatewayObjects`가 라우트·정책·`observability` 객체를 뺀다. 주석은 "V-T56 ⑤가 데모·kind에 배포할 때 이 빼기를 거둔다"라 이 묶음 뒤에 거짓 | `tools/local/demo-objects.mjs` 666~692행 | 그대로 두고 주석만(D-4) |
| 7 | CI kind·kind 시험 | `gateways` → 게이트웨이 e2e → `mesh-netpol` → Kyverno. 텔레메트리 단계·kind 시험 없음 | `.github/workflows/ci-kind.yml` 81~102행 | **명령·시험·CI 단계 둘(§6.3)** |

- **원인**: T1의 라우트·수집기·ReferenceGrant를 로컬 무대가 대역으로 바꾸고 빼며, 수집기를 올릴 값·명령이 없다. Prometheus `pods` 일의 대상 `app`과 수집기 지표 `app`이 충돌한다(§4).

## 2. 범위

### 2.1 하는 것

1. **kind 명령·모듈**: `telemetry-ingest` 명령(이미지 빌드·적재, `observability` 배포, `gw-fan-telemetry` 실제 백엔드·ReferenceGrant, 롤아웃·`up` 대기)과 `tools/local/telemetry-objects.mjs`(라우트·grant·helm·docker 인자)를 만든다(§5.1·§5.2). 선행 `gateways`·`observability`가 없으면 멈춘다.
2. **비POST 405 규칙(RV-01)**: `gw-fan-not-found` 라우트(`deploy/gateways/gw-fan.yaml`)에 세 Exact 경로 × 비POST 메서드 맞춤을 `/.*` 404 규칙 앞에 더하고, `00-common.yaml`의 새 직접 응답 필터(405·`Allow: POST`·Problem)를 건다. POST·404·생성물은 그대로다(§5.5).
3. **배포 값**: `deploy/workloads/telemetry-ingest/values.yaml`(기본, 운영 복제 3 [가정])과 `deploy/envs/local/telemetry-ingest.yaml`(로컬: `PEAKET_ENV: local`, 복제 1 [가정], `Never`, 태그 `local`, 8080·9464, 프로브, Secret 없음). 차트 기본 `template/dist/main.js`를 `dist/main.js`로 덮는다(§5.3).
4. **Prometheus 라벨 충돌**: 로컬 `pods` 일에서 수집기를 빼고 전용 일(`honor_labels: true`)을 더한다(§4). 운영 원천 `scrape-telemetry-ingest.yaml`(새 PodMonitor, `honorLabels: true`, `management`/`/metrics`)도 넣는다. 일반 긁기 일은 INF-020(D-2).
5. **CI kind 단계 둘**: 게이트웨이 e2e 뒤, `mesh-netpol` 앞에 `cluster.mjs telemetry-ingest`·`telemetry-ingress.e2e.mjs`(K1~K4·K6). K5·잡 한도는 그대로(D-3, §6.3).
6. **문서·주석·확인**: README·runbook·devops §3.1·infra §3·observability §1 294행·`port-allow.yaml` 가정 닫기·`demo-objects.mjs` 주석(D-4). §7 kind 확인을 '시험 결과'에 남긴다(`pause`면 미실행).

### 2.2 하지 않는 것

| 하지 않는 것 | 까닭·갈 곳 |
| --- | --- |
| CloudFront 화면 배포 넷·원본 정책·`X-Peaket-App` 실제 값, WAF IP당 제한, Sentry 실제 전달 | F-09-4/INF-020(T3/T4)·ADR-0439 결정 7. kind는 시험 클라이언트가 대역 |
| 데모 무대(`lane4-demo`)에 수집기 | 다른 갈래 클러스터, Prometheus 없음(D-4) |
| 수집기 코드·지표 이름·라벨 바꾸기 | T1 고정. 결함은 '시험 이의' 또는 새 고침 묶음 |
| 운영 Prometheus Operator 실제 적용(일반 긁기 일 제외 포함) | INF-020. 원천 파일과 정적 시험까지(D-2) |
| K5를 CI kind에서 돌리기·`PEAKET_KIND_IN_CI` 켜기 | D-3, 소유자·INF-010 몫 |
| 허니팟 경로 확인, `sampleRate` 보정·복제 사이 중복 제거 | 경로는 설정 값이라 kind에 없다(V-T56 ①이 정적으로 봄). 나머지는 ADR-0439 한계 |

## 3. kind 무대

- **도구**: `tools/local/tools.mjs`가 세 도구를 받아 SHA-256과 맞을 때만 `.cache/peaket-tools/`에 두고 쓸 때마다 해시를 다시 본다. `PEAKET_TOOLS_DIR`로 메인 폴더를 바로 가리키지 않는다(kubeconfig·`gateways-e2e.json` 개인키 자리라 다른 갈래와 섞인다).
- **클러스터 [가정]**: `PEAKET_CLUSTER=lane-obs`, `PEAKET_GATEWAY_BASE_PORT=18641`(기본 18441·lane4-demo와 안 겹치게), kubeconfig `.cache/peaket-tools/kubeconfig-lane-obs`(전용). `lane4-demo`는 재사용하지 않는다(다른 갈래 데모 무대, BAT-087).
- **순서**: `gateways`(클러스터가 없으면 포트 매핑을 건 채 만든다. Kafka·PostgreSQL·AWS 흉내는 필요 없어 `up`을 돌리지 않는다) → `observability` → `telemetry-ingest` → 대역(K1·K2) → 수집기(K3·K4·K6) → 브라우저(K5) → `down`.
- **405 규칙(RV-01)**: `deploy/gateways/gw-fan.yaml`의 손 라우트 `gw-fan-not-found`에 세 Exact 경로 × 비POST 메서드(GET·HEAD·PUT·PATCH·DELETE·OPTIONS) 18 맞춤을 `/.*` 404 규칙 **앞**에 두고, `00-common.yaml`의 새 직접 응답 필터(405·`Allow: POST`·Problem·보안 머리)를 건다. 생성기·`gw-fan.routes.yaml`·메시 원천은 그대로다.
- **잠금**: `bash D:/ticketpass-locks/lock.sh take docker lane-obs-F-01-12-kind`, 끝나면 `drop`; 남은 시험 컨테이너는 `docker rm -f -v`. `pause`가 있으면 docker 잠금이 1로 끝나므로 kind 단계를 하지 않고 '미실행(측정 창)'(2026-12-09 현재 pause 없음). 웹 운영 빌드(K5)는 Docker를 쓰지 않아 잠금 밖에서 미리 한다.

## 4. Prometheus `app` 라벨 충돌(정본 빈칸)

- **증상(예측)**: 로컬 `pods` 일은 대상 `app`을 파드 라벨 `app.kubernetes.io/name`에서 넣는다(observability §1 294행, `deploy/local/observability.yaml` 81~84행). 수집기 파드의 값은 `telemetry-ingest`이고, 수집기 지표는 자기 `app`(web·partner·console·scanner)을 갖는다. Prometheus 기본(`honor_labels: false`)은 겹친 긁은 쪽 라벨을 `exported_app`으로 바꾸고 대상 라벨을 남긴다. 그러면 `search_results_shown_total{app="web",route="/search"}`가 비어 V-T56 ⑤ 판정 글이 그대로는 통과하지 못한다.
- **선택지와 정함**: 나(`exported_app` 읽기)·다(지표 라벨 이름 변경)·라(`metric_relabel_configs`)는 판정 글·계약 라벨을 바꾸거나 T1 고정 시험을 다시 열어 쓰지 않는다. **가(전용 일+`honor_labels: true`)를 채택한다(D-2)**: `job_name: telemetry-ingest`가 그 파드만 긁고 `honor_labels: true`, `pods` 일은 그 파드를 `drop`. 판정 글·계약 라벨 `app`이 그대로이고, `app` 없는 수집기 자신 지표는 대상 `app="telemetry-ingest"`를 받는다.
- **구현**: `deploy/local/observability.yaml`의 `prometheus.yml`과 운영 원천 `scrape-telemetry-ingest.yaml`(새)을 고치고, observability §1 294행에 "수집기는 화면 앱 라벨 `app`을 지표에 실으므로 따로 긁고 `honor_labels`를 켠다(ADR-0439)" 한 문장을 더한다. 대상 `namespace`·`pod`·`component`는 수집기 지표에 같은 이름이 없어 그대로 붙고, `app`은 긁은 지표가 이긴다. **확인**: S3·S5가 설정을 정적으로, K6이 `exported_app` 0과 `up{job="telemetry-ingest"} == 1`을 본다.

## 5. 공개 인터페이스와 계약

### 5.1 `tools/local/telemetry-objects.mjs`(새)

```js
export const TELEMETRY = { route: 'gw-fan-telemetry', namespace: 'observability', service: 'telemetry-ingest',
  image: 'peaket/telemetry-ingest:local', app: 'telemetry-ingest', appPort: 8080, managementPort: 9464, prometheusJob: 'telemetry-ingest' };
export function telemetryOverlay(source);
export function telemetryEchoRoute(source);
export function telemetryHelmArgs(root);
export function telemetryBuildArgs(root);
```

- `source`는 `readGatewayObjects('deploy/gateways')`. `telemetryOverlay`는 라우트나 `observability` ReferenceGrant가 없으면 던진다. 반환은 새 배열·새 객체이고 입력 불변, 두 번 적용해도 같다. 명령·e2e가 이 모듈만 쓴다.

### 5.2 `cluster.mjs telemetry-ingest`(새 명령)

- 차례: ① `docker info`·`ensureTool`·kubeconfig(클러스터가 없으면 "gateways를 먼저") ② 빌드·`preloadLocalImages` ③ `observability`·`deploy/prometheus`·`gateway/gw-fan`이 없으면 먼저 돌릴 명령을 알리며 멈춤 ④ helm upgrade --install(로컬 `PEAKET_ENV: local`·복제 1·태그 local) ⑤ `telemetryOverlay(defs)`를 `kubectl apply --server-side --force-conflicts`로 싣고 `rollout status deploy/telemetry-ingest --timeout=300s` ⑥ `up{job="telemetry-ingest"} == 1`을 120초까지 조건으로 기다림(자동 다시 읽기 10초+5초 긁기). 실패하면 파드·대상 상태를 붙인다. 쓰는 법은 파일 머리·오류·README에 적는다.

### 5.3 배포 값·Prometheus 계약

- 공용 차트. `name: telemetry-ingest`, `managementPort: 9464`, `service.port: 8080`, `service.command: ["node","--import","@peaket/platform/telemetry/register","dist/main.js"]`, `service.replicas: 3 [가정]`, 프로브 켬(기본), `secretEnvFrom` 없음, `outboxRelay.enabled: false`(기본). 로컬: `PEAKET_ENV: local`, 복제 1 [가정], `tag: local`, `Never`.
- 파드 라벨은 메시 원천과 같다(`app.kubernetes.io/name: telemetry-ingest`, `component: service`); 컨테이너 8080·9464, Service 8080; 차트가 `prometheus.io/scrape: "true"`·`port: "9464"`·`path: /metrics`를 단다.
- 운영 원천 PodMonitor: `namespaceSelector.any: true`, 고르개 `app.kubernetes.io/name In [telemetry-ingest]` 하나, `port: management`·`path: /metrics`·`interval: 5s`·`honorLabels: true`·파드 라벨→`app` relabeling. 다른 PodMonitor(`slo-fast`)는 이 파드를 고르지 않는다.

### 5.4 kind 시험 접속·전달 계약

- `gateway-client.mjs`의 `loadContract()`(`ports`·`hosts.api`·`originVerify`·`caPem`). 요청은 `https://127.0.0.1:<gw-fan 포트>`에 SNI·Host `api.peaket.example`, CloudFront 대역 머리 `x-peaket-app`·`x-peaket-origin-verify`. kubectl 포트 전달은 쓰지 않는다.
- Prometheus는 `observability.e2e.mjs`처럼 API 서버 프록시(`/api/v1/namespaces/observability/services/prometheus:9090/proxy/api/v1/query`)로 읽는다. 단언은 **보내기 전·뒤 차이**이고 보낸 수와 **정확히 같아야** 한다. 5초 긁기라 60초 [가정]까지 조건을 다시 묻는다(고정 대기 금지).
- K1·K2는 `telemetryEchoRoute(defs)`를 적용해 대역으로 돌린 뒤, 그 뒤 `telemetryOverlay(defs)`를 다시 적용해 K3·K4·K6을 돈다. 배포는 파일이 아니라 CI·게이트가 `cluster.mjs telemetry-ingest`로 먼저 한다. 그래서 다시 돌려도 라우트가 실제/대역 어느 쪽이든 시작할 수 있다.

### 5.5 텔레메트리 비POST 405 라우트 규칙 계약(RV-01)

- **형태**: 별도 HTTPRoute를 만들지 않고, api 호스트의 남은 경로·메서드를 받는 손 라우트 `gw-fan-not-found`에 더 좁은 규칙을 둔다. 그래서 CORS·인증 정책을 새 라우트에 또 붙이지 않고, POST 텔레메트리 라우트도 건드리지 않는다.
- **자리**: `deploy/gateways/gw-fan.yaml`의 `gw-fan-not-found`(921~948행)에 규칙을 더한다. 생성 파일이 아니므로 `deploy/gateways/routes/gw-fan.yaml`·`gw-fan.routes.yaml`·`gateway-routes.mjs`는 바꾸지 않는다.
- **규칙**: ① 세 Exact 경로(`/_t/rum`·`/_t/csp`·`/_t/err`) × `GET`·`HEAD`·`PUT`·`PATCH`·`DELETE`·`OPTIONS`=18 맞춤 + `ExtensionRef` 405 필터 ② 기존 `/.*` 404 규칙. Exact가 404보다 먼저 맞고, POST는 기존 `gw-fan-telemetry`가 맡는다.
- **필터**: `deploy/gateways/00-common.yaml`의 새 `HTTPRouteFilter` `peaket-telemetry-method-not-allowed`: 405·Problem 본문·`Allow: POST`·HSTS·nosniff·CSP·`X-Trace-Id`. 본문을 읽지 않고 백엔드에 닿지 않는다. 확인은 K2(kind)와 §7 게이트다.

## 6. 시험 계획

시험 이름은 `V-T56 ⑤ <세부> …`이고 세부는 `S1`·`K1`처럼 글자+숫자다. `V-T56 ⑤ ①`처럼 쓰면 장부(`NAME_SUBS`)가 `⑤①`로 읽어 V-T56 ①을 주장한 것으로 센다. 단언 값은 정본(V-T56 ⑤, guidelines §9 64KiB, asyncapi `RumSample`, infra §4.1 머리)에서 가져오고 코드 상수를 가져오지 않는다. 시험 담당은 `peaket-test-antipatterns`를 먼저 읽는다.

### 6.1 저장소에 남는 정적 시험(클러스터 없음, tools-check)

| 이름 | 파일 | 본다 |
| --- | --- | --- |
| `V-T56 ⑤ S1` 텔레메트리 덧씌우기는 그 라우트만 실제 수집기로 돌리고 나머지는 대역에 둔다 | `tools/local/telemetry-objects.test.mjs`(새) | ① `telemetryOverlay`의 `gw-fan-telemetry` 모든 백엔드가 `{telemetry-ingest, observability, 8080}` ② `localGatewayObjects(defs)`의 다른 HTTPRoute 백엔드는 모두 `gateway-echo` ③ ReferenceGrant는 `observability/peaket-gateways` 하나뿐이고 `from`이 원천과 같다 ④ 라우트를 겨눈 정책 둘이 남아 있다 ⑤ `telemetryEchoRoute`는 라우트 하나·모든 백엔드 대역 ⑥ 입력 불변·두 번 적용 동일 ⑦ helm·docker 인자(차트·값 둘·이미지·Dockerfile) |
| `V-T56 ⑤ S2` 수집기 배포 값은 메시 원천·공용 차트와 맞는다 | 같은 파일 | 로컬 값으로 `helm template`: ① Deployment·Service가 `observability/telemetry-ingest` ② 파드 라벨이 `port-allow.yaml`의 `podLabels`와 같다 ③ 컨테이너 8080·9464, Service 8080 ④ 파드 주석 `scrape: "true"`·`port: "9464"`·`path: /metrics` ⑤ `PEAKET_ENV=local`, 이미지 `peaket/telemetry-ingest:local`·`Never`, `service.command`가 `dist/main.js` ⑥ Secret·Outbox 릴레이 없음 ⑦ 프로브 `/ready`·`/livez`. `mesh-policies.mjs --check`도 통과 |
| `V-T56 ⑤ S3` 로컬 Prometheus는 수집기를 따로 긁고 화면 앱 라벨을 지킨다 | `tools/local/observability.test.mjs`에 더함 | `prometheus.yml`: ① `job_name: telemetry-ingest`+`honor_labels: true` ② `keep`이 `app.kubernetes.io/name=telemetry-ingest`만 ③ `pods` 일이 그 파드를 `drop` ④ 다른 일은 `honor_labels` 없음 ⑤ 새 일이 `namespace`·`pod`·`component`·`app`을 파드 라벨에서 옮긴다 ⑥ 기존 `rule_files`·`peaket-local-alerts`(V-T55) 그대로 |
| `V-T56 ⑤ S4` CI kind가 수집기 단계를 게이트웨이 뒤·메시 앞에 돈다 | 같은 파일 | `ci-kind.yml` `run` 차례: `gateways` < `telemetry-ingest` < `telemetry-ingress.e2e.mjs` < `mesh-netpol`; 사이에 `observability` 네임스페이스 삭제 없음; 두 단계 `if:` 없음; `telemetry-browser.e2e.mjs` 없음; `timeout-minutes: 90`. `docs/runbooks/F-09-8-kind-nightly-recovery.md`가 두 명령을 담는다(`kind-recovery.test.mjs` INF-010 ①) |
| `V-T56 ⑤ S5` 운영 긁기 원천도 수집기를 따로 긁고 화면 앱 라벨을 지킨다 | `deploy/platform/observability/test/scrape-telemetry-ingest.test.mjs`(새) | ① `kind: PodMonitor`, 고르개가 `app.kubernetes.io/name In [telemetry-ingest]` 하나 ② `port: management`·`path: /metrics`·`interval: 5s`·`honorLabels: true` ③ 다른 PodMonitor는 `honorLabels` 없음·telemetry 미선택 ④ `alert-check`·V-T51 ⑧ 그대로 통과 |

- 판정 근거: S1은 V-T56 ⑤·①, S2는 infra §4.1·메시 원천, S3는 observability §1·§8, S4는 D-3·kind-recovery INF-010 ①, S5는 V-T51 ⑧·observability §4. 기준 트리 실패는 모두 모듈·값·일·단계가 없어서다.
- **405 규칙**은 S1 고정 시험이 직접 보지 않는다. V-T56 ① 정적 시험(405·Allow)과 K2(kind)가 보고, `gateway-routes --check`는 생성물 불변만 본다(§5.5).
- `S1 ②`는 덧씌우기가 모든 라우트를 실제 백엔드로 돌려 게이트웨이 e2e를 깨는 결함을 잡는다. 데모 무대 `CIFIXMQ ⑧`(텔레메트리 객체 빼기)은 그대로 통과해야 한다(D-4).

### 6.2 kind 시험(저장소에 남는다. K1~K4·K6은 CI kind·한 번 확인, K5는 한 번 확인만)

파일 `tools/local/e2e/telemetry-ingress.e2e.mjs`(새). 접속·전달 계약은 §5.4.

| 이름 | 단계 | 본다 |
| --- | --- | --- |
| `V-T56 ⑤ K1` 텔레메트리 입구는 바깥 머리를 지우고 앱 머리만 승격해 넘긴다 | 대역 | 네 앱(web·partner·console·scanner)마다 `POST /_t/rum`에 쿠키·인증·`x-peaket-origin-app: forged`·`x-peaket-browser-traceparent: forged`·`x-peaket-app: <앱>`·원본 확인을 보낸다. echo가 받은 머리에 `x-peaket-app`=그 앱이 있고 쿠키·인증·원본 확인·`x-peaket-origin-app`·`x-peaket-browser-traceparent`가 없다. 원본 확인이 틀리거나 앱이 없거나 열거 밖(`queue-room`·`forged`)이면 204·본문 없음이고 echo에 닿지 않는다 |
| `V-T56 ⑤ K2` 세 경로의 메서드·크기 경계를 게이트웨이가 지킨다 | 대역 | 세 경로 GET·PUT·DELETE·PATCH는 405·`Allow: POST`, 2xx 0. 65,537바이트는 413, 65,536바이트는 413이 아니다(echo에 닿는다). `/_t/other`는 405도 echo도 아닌 404 |
| `V-T56 ⑤ K3` 수집기가 게이트웨이를 지난 표본을 화면 앱 라벨로 센다 | 수집기 | `RumSample` 하나(app web, route `/search`, counters `search_results_shown_total{zero:"false"}`=3 [시험 값])를 보내 204·본문 없음. `sum(search_results_shown_total{app="web",route="/search",zero="false"})`가 정확히 3 늘고, 같은 `eventKey` 재전송은 늘지 않으며 `telemetry_ingest_requests_total{path="rum",result="duplicate"}`가 1 는다. partner·console·scanner 표본은 각 앱 `rum_lcp_seconds_count`가 1 는다. 헤더 web·본문 partner는 `app_rejected`만 늘고 지표는 늘지 않는다 |
| `V-T56 ⑤ K4` CSP 보고와 오류 봉투가 게이트웨이를 지나 수집기 지표가 된다 | 수집기 | `/_t/csp`에 `application/reports+json` 배열(`csp-violation`, `script-src-elem`)과 `application/csp-report` 객체를 보내 204, `csp_violation_total{app="web",directive=…}`가 보낸 수만큼 는다. `/_t/err` Sentry 봉투는 204, `telemetry_ingest_requests_total{path="err",result="accepted"}`가 1 는다. 라벨에 문서 주소·차단 주소·사용자 식별값이 없다 |
| `V-T56 ⑤ K5` 웹 검색 화면이 보낸 사건이 지표로 보인다 | 수집기+브라우저 | `tools/local/e2e/telemetry-browser.e2e.mjs`(새, Playwright는 `queue-cors.e2e.mjs`처럼 `createRequire`). 웹 운영 빌드를 `serverCommand(web,'prod')`로 띄우고 `/v1/search*`는 고정 응답, `/search?q=…`에서 결과를 본 뒤 화면을 떠난다. 가로챈 `/_t/rum` 본문을 CloudFront 대역이 바이트·`Content-Type` 그대로 gw-fan에 넘기고(앱 web·원본 확인) 204를 브라우저에 돌려준다. `sum(search_results_shown_total{app="web",route="/search"})`가 본문 counters 합만큼 정확히 늘고 1 이상, 넘긴 본문이 원문과 바이트로 같고 검색어 글이 없다 |
| `V-T56 ⑤ K6` 수집기 지표는 화면 앱 라벨을 그대로 갖고 긁기 대상이 산다 | 수집기 | `up{job="telemetry-ingest"} == 1`, `{__name__=~"rum_.*"}`·`{__name__=~"search_.*"}`·`{__name__="csp_violation_total"}`에 `exported_app`이 붙은 시계열이 0, `search_results_shown_total` 라벨 이름이 `{app, route, zero}`+대상 라벨(`job`·`instance`·`namespace`·`pod`·`component`)뿐(IP·주소·사용자 식별값 없음) |

- 판정 근거: K1·K2는 V-T56 ⑤·①, K3는 V-T56 ⑤·③, K4는 V-T56 ④, K5는 V-T56 ⑤·ADR-0271 20, K6은 observability §8.

- **K1은** 게이트웨이 몫이 T1에 있어 기준 트리에서도 통과할 수 있다(특성 확인). **K2는 이 묶음의 405 규칙 전에는 `gw-fan-not-found` 404로 실패**하고, 405 규칙 구현 뒤 통과한다(RV-01). K3~K6은 값·명령이 없어 실패해야 한다. K1 '닿지 않음'은 echo가 받은 요청을 JSON으로 돌려주므로 204·빈 본문으로 판정하고, 접근 로그는 보조로만 쓴다(`accessLog` 204·상류 없음 칸 [가정, 시험 담당이 정의에서 확인]).
- **K5**는 웹 운영 빌드·Playwright가 무거워 D-3으로 CI에 넣지 않고 §7에서만 돈다. 파일 머리에 '로컬 전용, CI 잡 없음'과 실행 명령을 적고, 대기는 `waitForResponse`·`expect.poll` 같은 조건으로 한다(`waitForTimeout`·`networkidle` 금지).
- **비시험 확인**: `gateway-routes.mjs --check`, `mesh-policies.mjs --check`, `node --test "tools/local/*.test.mjs"`, `node --test "deploy/platform/observability/test/*.test.mjs"`, `alert-check.mjs`, `python -X utf8 tools/doc-check/check_all.py`, `pnpm lint`.

### 6.3 CI kind 배치

- 게이트웨이 e2e 묶음 다음, `mesh-netpol` **앞**. `mesh-netpol`은 원천 워크로드마다 같은 이름의 대역 Deployment·Service(`telemetry-ingest`, `observability`)와 NetworkPolicy를 올리므로, 실제 수집기 시험을 먼저 끝내고 메시 단계가 덮게 둔다. 메시 단계가 실제 Service를 덮는 것이 메시 시험을 바꾸지 않는지 구현 담당이 CI 한 번으로 확인한다(바꾸면 '시험 이의'). Prometheus는 앞 `observability.e2e`가 올린 것을 쓴다.
- 더하는 것은 `cluster.mjs telemetry-ingest`와 `telemetry-ingress.e2e.mjs`(K1~K4·K6) 둘뿐. K5·웹 빌드·Playwright는 더하지 않고 `timeout-minutes: 90`도 그대로(D-3). 이미지 빌드 몇 분이 더해지므로 첫 CI 잡 시간을 '시험 결과'에 적고 85분을 넘으면 감독에게 알린다. runbook에도 두 명령을 넣어 `kind-recovery.test.mjs` INF-010 ①을 통과시킨다.

## 7. 한 번 돌리는 kind 확인(이 PC)

게이트(구현 뒤)에서 구현 담당이 돌리고 '시험 결과'에 명령·시험 수·실패 수·까닭 한 줄만 남긴다. 측정 창이면 하지 않는다.

```bash
bash D:/ticketpass-locks/lock.sh take docker lane-obs-F-01-12-kind     # 1이면 기다림(10분마다, 40분까지) 또는 '미실행(잠김)'
export PEAKET_CLUSTER=lane-obs PEAKET_GATEWAY_BASE_PORT=18641
node tools/local/cluster.mjs gateways
node tools/local/cluster.mjs observability
node tools/local/cluster.mjs telemetry-ingest
node --test --test-timeout=600000 tools/local/e2e/telemetry-ingress.e2e.mjs   # K1·K2 → K3·K4·K6
pnpm --filter @peaket/web... build                                            # K5 전에
node --test --test-timeout=900000 tools/local/e2e/telemetry-browser.e2e.mjs   # K5
node --test --test-timeout=300000 tools/local/e2e/gateways.e2e.mjs            # 게이트웨이 회귀
node tools/local/cluster.mjs down
bash D:/ticketpass-locks/lock.sh drop docker lane-obs-F-01-12-kind
```

- `gateways.e2e.mjs`를 함께 도는 까닭: 덧씌우기가 HOT-400 '바깥 머리 지우기' 시험(CIFIX-mq K-1)과 부딪치지 않는지 본다. 결과에는 Prometheus `search_results_shown_total{app="web",route="/search"}` 차이와 시험 시각만 적는다.
- **합치기 전 게이트**: typecheck(@peaket/telemetry-ingest)·lint·doc-check·trace-check(`V-T56 ⑤`)·roles-check(감독). **405 정적**: `deploy/gateways/test/telemetry-ingress.test.mjs`(V-T56 ① Lua 405·Allow)·`deploy/gateways/test/limits-errors.test.mjs`(404 회귀)·`node tools/ci/gateway-routes.mjs --check`(생성물 불변). **kind**: K2가 405 규칙·`Allow: POST`·백엔드 미도달을 본다.

## 8. 감독 결정 자리

**감독 결정(2026-12-08, lane-obs)**: D-1 추천대로(새 `lane-obs`, 역할마다 만들고 지움, `lane4-demo` 불변). D-2 가(로컬·운영 원천 둘 다, S3·S5). D-3 **K5는 CI kind에 넣지 않는다**(한도 유지). D-4 추천대로. D-5 추천대로. 아래는 정함과 까닭이다.

- **D-1**: `lane-obs`(18641)를 만들고 끝나면 지운다. `lane4-demo`는 갈래 4 데모 무대(BAT-087)이고 대역·`observability`·Prometheus가 없어 재사용하지 않는다.
- **D-2**: 가(전용 일+`honor_labels: true`). 판정 글·계약 라벨을 안 바꾸는 가장 작은 고침이고, 운영을 빼면 `exported_app` 문제가 남는다.
- **D-3**: CI에는 K1~K4·K6만. 웹 빌드+Playwright가 무거워 잡 한도(90분)에 가깝다. K5 파일은 저장소에 남긴다.
- **D-4**: 데모는 그대로. `demo-objects.mjs` 주석만 "kind는 V-T56 ⑤가 수집기를 올린다. 데모는 Prometheus가 생길 때"로 고친다(지금 주석은 이 묶음 뒤에 거짓).
- **D-5**: K5 화면을 kind 밖(이 PC 웹 빌드+고정 응답)에서 띄워도 완료로 본다 [가정]. 뒤집으면 데모 무대에 Prometheus·수집기를 올리는 큰 묶음이 필요하다(소유자).
- **D-6 RV-01**: 405 규칙을 **이 묶음에 포함**(추천). T1의 손 라우트·공통 필터 작은 변경이고, 빼면 K2가 kind에서 404로 실패해 완료할 수 없다. 별도 T1으로 넘기면 K2를 게이트에서 빼고 F-01-12를 '일부 완료(T1 405 미비)'로 두며 그 T1 뒤에 다시 연다.

## 9. 열린 질문

1. **로컬 복제 1 [가정]**: 프로세스 안 중복 제거(ADR-0439 한계)가 복제 사이에서 새므로 K3 중복 단언을 위해 1개. 운영 기본 3 [가정]은 앞 계획 §12 값.
2. **NetworkPolicy**: 차트 `service.networkPolicy`는 기본 꺼짐, 포트별 허용은 메시 원천이 맡는다. 로컬에서 켜지 않는다(다른 네임스페이스 고르개를 차트가 받지 못한다). 메시 없는 실행은 `mesh-netpol`이 본다.
3. **접근 로그 칸·`/_t/other`**: K1 '상류 없음' 칸은 infra §4.1 '접근 로그'에서 시험 담당이 고르고, 못 정하면 echo 응답 본문 유무만 본다. `/_t/other`는 정본이 없어 K2가 '405도 echo도 아님'만 본다.
4. **이미지**: Dockerfile의 `pnpm deploy`·`verify-native-binding`이 깨지면 이 묶음 구현 몫. `image` 잡 포함은 묶음 밖이고 CI kind가 실제 빌드로 본다.

## 감독에게

- **RV-01**: 시험은 고정됐고(정본 V-T56 ①·⑤ 405·`Allow: POST`), T1 `gw-fan`에 비POST 405 규칙이 없어 K2가 기준 트리에서 404로 실패한다. 이 보완은 405 규칙을 이 묶음 범위에 넣는다(§5.5, D-6). 별도 T1으로 넘기면 K2를 게이트에서 빼고 F-01-12를 그 T1 뒤로 미룬다.
- **새 방향 결정은 D-6 하나다.** D-1~D-5는 2026-12-08 정했고 이 계획은 그 값을 실행 순서·시험·값으로 옮겼다. D-5를 뒤집으면 데모 무대용 새 묶음이 필요하다(K5를 옮긴다).
- **T4/소유자 몫**: CloudFront 화면 배포 넷·`/_t/*` 캐시·원본 확인 값(F-09-4/INF-020), WAF, Sentry 전달, 이미지 게시·다이제스트, 운영 Prometheus Operator(INF-020), `PEAKET_KIND_IN_CI`(INF-010).
- **의존·위험**: F-01-11-s5는 `ops-svc` 8081·`deploy/platform/observability` 시험을 더했지만 이 묶음은 그 파일을 고치지 않아 부딪치지 않는다. develop CI `node`는 FIX-flaky 전까지 빨강일 수 있어(핸드오프 2026-12-09 §1) 게이트는 전체 `pnpm test` 대신 손댄 패키지 typecheck·tools/local 시험·문서 점검으로 한다. `pause`면 kind 확인을 미실행으로 적는다.

## 11. 바뀔 파일(시험·구현 담당 몫)

| 파일 | 역할 | 내용 |
| --- | --- | --- |
| `tools/local/telemetry-objects.mjs`(새), `tools/local/cluster.mjs` | impl | §5.1 덧씌우기·되돌리기·helm·docker 인자, `telemetry-ingest` 명령 |
| `tools/local/telemetry-objects.test.mjs`(새), `tools/local/observability.test.mjs`, `deploy/platform/observability/test/scrape-telemetry-ingest.test.mjs`(새) | test | S1·S2·S4, S3, S5 |
| `tools/local/e2e/telemetry-ingress.e2e.mjs`(새), `tools/local/e2e/telemetry-browser.e2e.mjs`(새) | test | K1~K4·K6, K5(로컬 전용) |
| `deploy/workloads/telemetry-ingest/values.yaml`(새), `deploy/envs/local/telemetry-ingest.yaml`(새), `deploy/local/observability.yaml`, `deploy/platform/observability/prometheus/scrape-telemetry-ingest.yaml`(새) | impl | §5.3, §4 가, D-2 |
| `.github/workflows/ci-kind.yml`, `docs/runbooks/F-09-8-kind-nightly-recovery.md` | impl | §6.3 단계 둘, ci-kind 두 명령(kind-recovery INF-010 ①) |
| `deploy/gateways/gw-fan.yaml`, `deploy/gateways/00-common.yaml` | impl | §5.5 405 규칙·직접 응답 필터. `routes/gw-fan.yaml`·`gw-fan.routes.yaml`·`gateway-routes.mjs`는 그대로 |
| `tools/local/demo-objects.mjs`, `deploy/platform/mesh/port-allow.yaml` | impl | 688행 주석(D-4), 295행 `[가정]` 닫기 |
| `tools/local/README.md`, `docs/infra.md` §3, `docs/observability.md` §1, `docs/devops.md` §3.1 | impl | §2.1 6 |
| `services/telemetry-ingest/Dockerfile` | impl(필요할 때만) | §9의 4 |

- 생성 파일(`deploy/gateways/*.routes.yaml`, 메시 생성물)은 바꾸지 않는다. 바꿔야 하면 생성기(`gateway-routes.mjs --write`, `mesh-policies.mjs --write`)로만.
- `docs/BUILD_ORDER.md`·`docs/PROGRESS.md`·장부는 고치지 않는다(감독 기록 몫). F-01-12 상태와 OPS-070 체크는 K1~K6과 한 번 확인이 통과한 뒤 감독이 바꾼다.

## 실패 확인

시험 담당(2026-12-09). 기준 트리 `e7a952e9d`(계획 커밋 `7bedcdce3`)에서 정적 시험을 돌렸다. S1~S5는 모두 구현이 없어 실패했고, K1~K6은 kind 무대를 만들지 않아 미실행이다.

| 시험 | 명령(저장소 뿌리) | 결과 | 까닭 |
| --- | --- | --- | --- |
| S1·S2 | `node --test tools/local/telemetry-objects.test.mjs` | 2개 중 0 통과·2 실패 | S1: `tools/local/telemetry-objects.mjs`가 없어 `ERR_MODULE_NOT_FOUND`. S2: `deploy/workloads/telemetry-ingest/values.yaml`·`deploy/envs/local/telemetry-ingest.yaml`이 없어 `helm template`이 파일을 열지 못함 |
| S3·S4 | `node --test tools/local/observability.test.mjs` | 13개 중 11 통과·2 실패 | S3: `prometheus.yml`에 `job_name: telemetry-ingest`가 없음. S4: `ci-kind.yml`에 `cluster.mjs telemetry-ingest` 명령이 없음. 기존 11개(V-T47·V-T55·차트 주석 등)는 통과 |
| S5 | `node --test deploy/platform/observability/test/scrape-telemetry-ingest.test.mjs` | 1개 중 0 통과·1 실패 | `deploy/platform/observability/prometheus/scrape-telemetry-ingest.yaml`이 없음 |
| K1~K6 | `node --test --test-timeout=600000 tools/local/e2e/telemetry-ingress.e2e.mjs`, `node --test --test-timeout=900000 tools/local/e2e/telemetry-browser.e2e.mjs` | **미실행(kind 무대)** | 구현이 없어 `telemetry-objects.mjs`·수집기 배포 값·`cluster.mjs telemetry-ingest`가 없고, 이 PC에서 `lane-obs` kind 무대(게이트웨이·관측·수집기)를 새로 만드는 일은 구현 뒤 게이트 몫이다. K1은 T1 게이트웨이 몫이라 구현 뒤 kind에서 통과할 수 있고, K2는 405 규칙 구현 뒤 통과한다(RV-01). K5는 웹 운영 빌드와 Playwright 브라우저 설치가 더 필요해 이 단계에서 돌리지 않았다. skip 표시는 두지 않았다 |

- `node --check`는 새 시험 다섯 파일 모두 통과했다. `corepack pnpm exec eslint <다섯 파일>`도 오류 0이다.
- `python -X utf8 tools/doc-check/check_all.py`는 오류 0·경고 19(기존 문서 경고)로 통과했다.
- `node tools/ci/trace-check.mjs --ids "V-T56 ⑤"`는 `--report`(시험 결과 파일)가 있어야 해서 이 단계에서 돌리지 않았다. 게이트에서 구현 담당의 보고서로 돈다.
- 시험이 기준 트리에서만 빨간 것이 아니라 구현을 따를 때 초록이 되는지도 보려고, 계획 §5.1·§5.3을 그대로 흉내 낸 임시 모듈·값 파일·PodMonitor로 S1·S2·S3·S4·S5를 한 번 통과시킨 뒤 임시 파일을 지웠다(커밋하지 않음). K1~K6의 실제 통과는 kind 게이트에서 본다.

## 리뷰

### 시험 리뷰(2026-12-09T13:16+09:00~2026-12-09T13:30+09:00, ses_da7010b79ffeu75Q2znaqukZH7)

**판정: 시험 고정(시험 결함 0).** 시험 11개(S1~S5·K1~K6)가 계획 §6.1·§6.2의 파일·이름·층에 있고, S1~S5의 기준 트리 실패가 시험 담당 기록과 같으며, skip·only·재시도·고정 대기·`as any`/`as unknown as`가 없다. RV-01은 시험이 아니라 T1 게이트웨이 거동에 대한 구현 이의다(아래).

**받은 것**

- 시험 커밋 `8257807d4`(기준 `e7a952e9d`, 계획 `7bedcdce3`). `git diff --name-status e7a952e9d 8257807d4`로 시험 파일 다섯과 계획 파일 하나만 바뀐 것을 확인했다: `tools/local/telemetry-objects.test.mjs`(새), `tools/local/observability.test.mjs`, `deploy/platform/observability/test/scrape-telemetry-ingest.test.mjs`(새), `tools/local/e2e/telemetry-ingress.e2e.mjs`(새), `tools/local/e2e/telemetry-browser.e2e.mjs`(새), `docs/review/plans/F-01-12-kind.md`. 제품 코드·배포 값·생성 파일·장부는 바뀌지 않았다.
- 계획 §6.1·§6.2의 시험 표, `docs/verification.md` V-T56 ①·⑤, `docs/api/guidelines.md` §9, `docs/infra.md` §4.1, `docs/observability.md` §1·§8·§11, `docs/frontend.md` §5.16, `docs/api/asyncapi.yaml` `RumSample`, `docs/devops.md` §3.3·§5.2, ADR-0145·0271·0332, `tools/local/gateway-objects.mjs`·`cluster.mjs`·`tools/local/e2e/gateway-client.mjs`, `deploy/gateways/routes/gw-fan.yaml`·`gw-fan.yaml`·`00-common.yaml`, `deploy/local/observability.yaml`, `deploy/platform/observability/prometheus/*`, `deploy/charts/peaket-service`, `deploy/platform/mesh/port-allow.yaml`, `.github/workflows/ci-kind.yml`, `tools/local/kind-recovery.test.mjs`와 대조했다.

**명령과 결과**(저장소 뿌리, 기준 트리)

- `node --test tools/local/telemetry-objects.test.mjs` → 2개 중 0 통과·2 실패. S1은 `tools/local/telemetry-objects.mjs`가 없어 `ERR_MODULE_NOT_FOUND`, S2는 `deploy/workloads/telemetry-ingest/values.yaml`이 없어 `helm template`이 exit 1. 시험 담당 기록과 같다.
- `node --test tools/local/observability.test.mjs` → 13개 중 11 통과·2 실패. S3는 `prometheus.yml`에 `job_name: telemetry-ingest`가 없어 실패, S4는 `ci-kind.yml`에 `cluster.mjs telemetry-ingest`가 없어 실패. 기존 11개(V-T47·V-T55·차트 주석 등)는 통과. 기록과 같다.
- `node --test deploy/platform/observability/test/scrape-telemetry-ingest.test.mjs` → 1개 중 0 통과·1 실패. `deploy/platform/observability/prometheus/scrape-telemetry-ingest.yaml`이 없어 실패. 기록과 같다.
- `node --check` 다섯 시험 파일 모두 0, `corepack pnpm exec eslint` 다섯 파일 모두 0, `git diff --check` 0.
- `node tools/ci/alert-check.mjs` → exit 0(규칙 파일 19·묶음 38·경보 131·규칙 시험 14 통과). S5 ④가 기대는 기존 검사가 기준 트리에서 통과한다.
- `node --test --test-name-pattern="V-T51 ⑧" deploy/platform/observability/test/slo-rules.test.mjs` → 3개 통과. S5 ④의 나머지 절반이다.
- K1~K6은 돌리지 않았다. 이 작업 폴더에 `lane-obs` kind 무대(게이트웨이·관측·수집기)가 없고, 이 리뷰는 kind를 요구하지 않는다. 두 e2e 파일에 `skip` 표시가 없고, K5는 파일 머리의 '로컬 전용, CI 잡 없음'과 계획 D-3대로다. '미실행'의 까닭은 시험 skip이 아니라 무대 부재다.
- `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`(리뷰 커밋 전) → `[차례] ... 시험 파일을 고친 마지막 시험 커밋 뒤에 review 커밋이 없다`와 `[구성] ... impl 커밋이 없다` 둘. 앞은 이 리뷰 커밋이 채우고, 뒤는 구현 커밋이 채운다. 이 리뷰 커밋 뒤 `HEAD`로 다시 돌려 `[구성]`만 남는 것을 확인했다(최종 결과는 아래 '역할 검사').

**발견**

| ID | 정도 | 자리 | 무엇 | 다음 |
| --- | --- | --- | --- | --- |
| RV-01 | 중간(구현 이의, 이 묶음 밖) | `deploy/gateways/routes/gw-fan.yaml` 556~569, `deploy/gateways/gw-fan.yaml` 921~948, `deploy/gateways/00-common.yaml` 1005~1020, `tools/local/e2e/telemetry-ingress.e2e.mjs` 130~143 | K2는 세 경로의 GET·PUT·DELETE·PATCH에 405·`Allow: POST`를 단언한다. 그런데 T1 라우트는 세 경로 모두 `method: POST` 맞춤뿐이고, 비POST는 `gw-fan-not-found`(정규식 `/.*`, 404 직접 응답)로 간다. Lua의 `telemetryIngress` 405 갈래는 그 라우트가 맞은 뒤에만 도므로 이 요청에는 닿지 않는다. 계획 §6.2의 "K1·K2는 기준 트리에서도 통과할 수 있다"는 K2에는 성립하지 않는다. 시험은 정본 V-T56 ①·⑤(405)를 따르므로 시험을 404로 고치면 정본과 T1 계획 §4를 함께 고쳐야 한다. | `deploy/gateways/test/limits-errors.test.mjs` 256~271·468~479의 '맞지 않는 메서드 404' 선례와 `tools/ci/gateway-routes.mjs` 331이 같은 방향이다. 감독이 이 묶음에서 405 라우트를 더할지(계획 §2.1 '그대로 쓴다'를 넘는 변경), 별도 고침 묶음으로 뺄지 정한다. K2가 kind에서 실패하면 시험은 옳고 T1 게이트웨이가 틀린 것으로 본다. |

**확인했으나 문제 없음**

- **시험 11개·이름·층**: S1·S2는 `tools/local/telemetry-objects.test.mjs`, S3·S4는 `tools/local/observability.test.mjs`, S5는 `deploy/platform/observability/test/scrape-telemetry-ingest.test.mjs`, K1~K4·K6은 `tools/local/e2e/telemetry-ingress.e2e.mjs`, K5는 `tools/local/e2e/telemetry-browser.e2e.mjs`에 있다. 이름은 모두 `V-T56 ⑤ S1`~`S5`·`K1`~`K6`으로, 계획의 표와 글자까지 같다. `⑤ ①` 꼴이 없어 장부의 `NAME_SUBS` 충돌도 없다. 빠지거나 이름이 바뀐 시험은 없다.
- **S1**: `telemetryOverlay`가 `gw-fan-telemetry`의 모든 백엔드를 `{telemetry-ingest, observability, 8080}`으로 바꾸고, `localGatewayObjects`의 다른 HTTPRoute는 모두 `gateway-echo`를 가리키며, ReferenceGrant는 `observability/peaket-gateways` 하나이고 `spec`이 원천과 같고, 라우트를 겨눈 정책 둘이 남고, `telemetryEchoRoute`는 라우트 하나·모든 백엔드 대역이며, 입력 불변·두 번 적용 동일, helm·docker 인자가 차트·값 파일 둘·이미지·Dockerfile·저장소 뿌리를 가리킨다. `deploy/gateways/routes/gw-fan.yaml` 583~588·`00-common.yaml` 1271~1288·`gw-fan.yaml` 1284~1318과 맞는다.
- **S2**: 로컬 값 `helm template`으로 Deployment·Service 이름, `port-allow.yaml`의 `podLabels`, 컨테이너 8080·9464와 Service 8080, `prometheus.io/*` 주석, `PEAKET_ENV=local`·이미지 `peaket/telemetry-ingest:local`·`Never`·`dist/main.js`(차트 기본 `template/dist/main.js` 아님), Secret·ExternalSecret·Outbox 릴레이 없음, 프로브 `/ready`·`/livez`(관리 포트)를 본다. `_helpers.tpl` 47~50·71~99·371~384와 `port-allow.yaml` 296~301에 맞고, `mesh-policies.mjs --check`도 단언한다.
- **S3**: 전용 일 `telemetry-ingest`의 `honor_labels: true`·5초·pod SD, `keep` 하나가 `app.kubernetes.io/name=telemetry-ingest`만 고름, `pods` 일의 `drop`, 다른 일의 `honor_labels` 없음, `namespace`·`pod`·`component`·`app` relabeling, 기존 `rule_files`·`peaket-local-slo`·`peaket-local-alerts`(10개) 그대로를 본다. `deploy/local/observability.yaml` 46~84·88~132와 V-T55 ①에 맞는다.
- **S4**: `ci-kind.yml`의 `run` 글에서 `gateways` < `telemetry-ingest` < `telemetry-ingress.e2e.mjs` < `mesh-netpol` 차례, 사이의 `observability` 삭제 없음, 두 단계의 `if:`·`continue-on-error:` 없음, `telemetry-browser.e2e.mjs` 없음(D-3), 잡 `timeout-minutes: 90`, 복구 절차의 두 명령과 `kind-recovery.test.mjs` INF-010 ① 통과를 본다. 계획 §6.3과 맞고, `commandIndex`가 `gateways-admission` 같은 다른 명령을 잘못 세지 않도록 줄 끝을 본다.
- **S5**: PodMonitor 하나의 `namespaceSelector.any`·`app.kubernetes.io/name In [telemetry-ingest]` 고르개, `management`·`/metrics`·`5s`·`honorLabels: true`·파드 라벨→`app` relabeling, 다른 PodMonitor(`slo-fast`·`gateway-edge`)의 `honorLabels` 없음·수집기 미선택, `alert-check`와 V-T51 ⑧ 통과를 본다. `deploy/platform/observability/prometheus/scrape-slo-fast.yaml`·`scrape-gateway-edge.yaml`와 맞고, 적용은 INF-020으로 미룬다.
- **K1**: 네 앱마다 `x-peaket-app` 승격, 쿠키·인증·원본 확인·`x-peaket-origin-app`·`x-peaket-browser-traceparent` 제거, 원본 확인 실패·앱 없음·열거 밖(`queue-room`·`forged`)의 204·빈 본문·대역 미도달을 본다. `gw-fan.yaml` 68~80의 earlyRequestHeaders mutations(바깥 origin-app 지우기 → x-peaket-app 옮기기 → x-peaket-app 지우기)와 `00-common.yaml` 1000~1020의 Lua 차례에 맞는다.
- **K2**: 65,537바이트 413·65,536바이트 413 아님(대역 도달)·`/_t/other` 404는 계획·정본과 맞다. 405 부분만 RV-01이다.
- **K3**: RumSample 하나(app web, `/search`, `search_results_shown_total{zero:"false"}`=3), 정확히 +3, 같은 `eventKey` 재전송의 `duplicate` +1과 지표 불변, partner·console·scanner의 `rum_lcp_seconds_count` +1, 헤더 web·본문 partner의 `app_rejected`만 증가와 지표 불변을 본다. `services/telemetry-ingest/src/rum.ts` 108~205와 맞는다.
- **K4**: `application/reports+json` 배열 둘과 `application/csp-report` 객체 하나로 `csp_violation_total{app="web",directive="script-src-elem"}` +3, Sentry 봉투 204와 `telemetry_ingest_requests_total{path="err",result="accepted"}` +1, 라벨에 문서·차단 주소·사용자 식별값·`RUN`이 없음을 본다. `csp.ts` 42~85·`sentry.ts` 30~55와 맞는다.
- **K5**: 웹 운영 빌드(`serverCommand(web,'prod')`)·`/v1/search*` 고정 응답·`/_t/rum` 바이트 그대로 전달·`Content-Type` 유지·204·본문 counters 합과 지표 증가의 정확 일치·검색어 없음을 본다. `queue-cors.e2e.mjs`처럼 `createRequire`로 Playwright를 쓰고, `page.route`는 검색 API 준비와 CloudFront 대역에만 쓰며 지표 경로는 실제 gw-fan으로 넘긴다. 고정 대기·`networkidle` 없이 `until`·`waitFor` 조건으로 기다린다.
- **K6**: `up{job="telemetry-ingest"}==1`, `rum_*`·`search_*`·`csp_violation_total`의 `exported_app` 0, `search_results_shown_total` 라벨 이름이 `{app, route, zero}`+`job`·`instance`·`namespace`·`pod`·`component`뿐임을 본다. `honor_labels: true`와 전용 일의 relabeling(계획 §4 가)에 맞는다.
- **금지 패턴**: 다섯 파일에 `skip`·`only`·`todo`·`retry`·`waitForTimeout`·`networkidle`·`as any`·`as unknown as`가 없다(grep). `until`의 `sleep`은 조건 재확인 간격이고 고정 대기가 아니다.
- **임시 mock 제거**: 시험 담당이 S1~S5를 한 번 통과시키려고 만든 임시 모듈·값 파일·PodMonitor는 커밋에 없다. `git diff --name-status e7a952e9d 8257807d4`가 시험 다섯과 계획 하나만 보이고, `git status`도 깨끗하다.
- **기준 실패 일치**: S1·S2 2/2, S3·S4 11/13, S5 0/1이 시험 담당의 `## 실패 확인`과 같다. 실패 까닭도 모듈·값·일·단계 부재로 같다.
- **K 미실행 까닭**: kind 무대 부재다. 두 e2e 파일은 `skip` 없이 실제 `kubectl`·`loadContract()`·`kubectl get --raw` Prometheus 프록시를 쓰고, K1·K2는 `telemetryEchoRoute`, K3·K4·K6은 `telemetryOverlay`를 적용한다. K5는 로컬 전용이며 CI 단계가 없다(S4가 `telemetry-browser.e2e.mjs` 부재를 본다).
- **역할 검사**: 이 리뷰 커밋 뒤 `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`는 `[구성] F-01-12-kind - 코드 묶음에 review·impl 커밋이 없다` 가운데 impl만 남는다(구현 전 B 묶음의 정상 상태). 다른 실패는 없다.

**판정: 시험 고정(시험 결함 0).** S1~S5는 계획·정본의 값을 정확히 단언하고 기준 트리에서 기록대로 실패하며, K1~K6은 실제 kind·텔레메트리 무대를 쓰고 skip으로 덮지 않는다. RV-01은 T1 게이트웨이의 405 거동에 대한 구현 이의로, kind 게이트에서 K2가 실패하면 시험을 고치지 않고 감독이 405 라우트 추가(이 묶음 범위 변경) 또는 별도 고침 묶음을 정한다.

## 시험 결과

구현 담당(2026-12-09, `ses_da6daa2c8ffec58EBH1nSH9AWe`). 저장소 뿌리는 `D:/ticketpass/.claude/worktrees/lane-obs-f0112-kind`이고, kind는 `PEAKET_CLUSTER=lane-obs`·`PEAKET_GATEWAY_BASE_PORT=18641`로 이 PC에서만 돌렸다.

### 정적 시험

| 시험 | 명령 | 결과 |
| --- | --- | --- |
| S1·S2 | `node --test tools/local/telemetry-objects.test.mjs` | 2개 중 2 통과·0 실패 |
| S3·S4 | `node --test tools/local/observability.test.mjs` | 13개 중 13 통과·0 실패 |
| S5 | `node --test deploy/platform/observability/test/scrape-telemetry-ingest.test.mjs` | 1개 중 1 통과·0 실패 |
| 게이트웨이 정적(V-T56 ①·K2 405·404 회귀) | `node --test "deploy/gateways/test/*.test.mjs"` | 136개 중 136 통과·0 실패 |
| 생성 라우트 불변 | `node tools/ci/gateway-routes.mjs --check` | 통과(생성 파일 5개가 openapi·원천과 같다) |
| 경보 규칙 | `node tools/ci/alert-check.mjs` | 통과(규칙 파일 19·묶음 38·경보 131·규칙 시험 14) |
| kind 복구 절차 | `node --test tools/local/kind-recovery.test.mjs` | 5개 중 5 통과·0 실패(INF-010 ①②③·INF-040 ①②) |
| 메시 정책 대조 | S2 안에서 `node tools/ci/mesh-policies.mjs --check` | 통과 |
| 문서 | `python -X utf8 tools/doc-check/check_all.py` | 오류 0·경고 19(기존 문서 경고) 통과 |
| 린트 | `corepack pnpm lint` | 통과 |

- `node --test "tools/local/*.test.mjs"` 전체도 돌렸다. 350개 중 336 통과·7 실패·7 건너뜀이었고, 실패 7은 이 PC 환경(openssl PATH 없음 4·identity-svc `dist` 없음 2·Grafana 접근 시험의 Windows 종료 코드)에서 온 기존 실패다. 이 묶음이 고친 파일의 시험(S1~S5)은 위 표대로 모두 통과했다.

### kind 확인(로컬, `node tools/local/cluster.mjs`)

| 시험 | 명령 | 결과 |
| --- | --- | --- |
| K1·K2·K3·K4·K6 | `node --test --test-timeout=600000 tools/local/e2e/telemetry-ingress.e2e.mjs` | 5개 중 5 통과·0 실패(대역 K1·K2, 실제 수집기 K3·K4·K6) |
| K5 | `node --test --test-timeout=900000 tools/local/e2e/telemetry-browser.e2e.mjs` | **실패(시험 설계)**. 아래 K5 절 |
| 게이트웨이 회귀 | `node tools/local/cluster.mjs gateways` 뒤 `node --test --test-timeout=300000 tools/local/e2e/gateways.e2e.mjs` | 44개 중 44 통과·0 실패 |

- 무대: `gateways`(클러스터가 없어 포트 매핑을 건 채 새로 만듦) → `observability` → `telemetry-ingest`(수집기 이미지 빌드·적재, `up{job="telemetry-ingest"}==1`까지 확인). Docker 잠금은 `lane-obs-F-01-12-kind`(docker-2 자리)를 잡았고, 끝난 뒤 `cluster.mjs down`과 남은 웹 서버 프로세스 정리로 클러스터를 지우고 잠금을 놓았다.
- K5는 로컬 전용이라 CI kind에 넣지 않았다(D-3). CI kind 잡 시간은 이 PC에서 재지 않았다(첫 원격 실행 몫). `mesh-netpol`이 실제 수집기 Service를 같은 이름의 대역으로 덮는 것은 CI 한 번으로 확인할 몫이다.
- **K5 실패의 까닭(시험 설계, 구현 결함 아님)**: 시험은 `page.route('**/_t/rum')`로 브라우저가 보낸 본문을 가로채 gw-fan에 넘긴다. 그런데 화면은 `pagehide`·`visibilitychange`에서만 `fetch(..., { keepalive: true })`로 보내고(60초 주기 전), **Playwright의 `page.route`는 pagehide 때 나가는 keepalive fetch를 가로채지 못한다**(최소 재현: route 등록 `routed []`, 서버 hit `/_t/rum` 1). 그래서 전달된 본문이 0이고 `until('검색 품질 /_t/rum 전달')`가 120초에 실패한다. 시험 코드는 고정이라 고치지 않았다. 같은 화면에서 `page.evaluate`로 `pagehide`를 직접 디스패치하면 `forwarded 1`·gw-fan 204·본문 counters가 그대로 잡히고 지표도 늘어, **앱·게이트웨이·수집기 경로 자체는 정상**임을 확인했다. K5를 통과시키려면 시험을 고쳐 pagehide 전에 보내게 하거나(고정 해제) 웹 운영 빌드에서 직접 `/_t/rum`을 받는 대역이 필요하다(감독·시험 담당 몫).

### kind에서 드러난 구현 고침 둘(시험은 고치지 않았다)

1. **K1(공통 Lua)**: 라우트 수준 Lua에서 `headers:set`/`headers:add`로 넣은 `x-peaket-app`이 백엔드에 닿지 않았다(수집기·대역 모두). 같은 스크립트의 `headers:replace`는 닿아, 승격을 `replace`로 바꿨다(`deploy/gateways/00-common.yaml`). 2026-12-09 lane-obs 확인.
2. **K2(405 Allow)**: 게이트웨이 수준 `gw-fan-responses`의 405 응답 고치기가 직접 응답의 `Allow`를 지웠다. `gw-fan-not-found` 라우트에만 405 고치기(`BackendTrafficPolicy/gw-fan-telemetry-method-responses`, `mergeType: StrategicMerge`)를 더해 `Allow: POST`를 다시 달았고, TRACE 405(`gw-fan-trace`)는 그대로 Allow가 없다. 2026-12-09 lane-obs 확인.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_da7348196ffeaVvwkOYVBynJWy | deepseek-v4.1-flash | 2026-12-09T12:20+09:00 | 2026-12-09T13:46+09:00 |
| test | ses_da716e6ffffeWmW3Gi14FVtm8W | deepseek-v4.1-flash | 2026-12-09T12:52+09:00 | 2026-12-09T13:10+09:00 |
| review | ses_da7010b79ffeu75Q2znaqukZH7 | deepseek-v4.1-flash | 2026-12-09T13:16+09:00 | 2026-12-09T13:30+09:00 |
| impl | ses_da6daa2c8ffec58EBH1nSH9AWe | deepseek-v4.1-flash | 2026-12-09T14:05+09:00 | 2026-12-09T16:45+09:00 |

## 기록

- 기록 담당(2026-12-09, `ses_da637a0ccffeciu8CXgAFy2VtQ`, deepseek-v4.1-flash). `docs/PROGRESS.md` R-986, `docs/BUILD_ORDER.md` F-01-12 행(상태 `일부 완료` 그대로)과 OPS-070 단계 줄(체크하지 않음), `docs/lanes/lane6-cleanup.md` 남은 다섯 줄, 완성 장부(`docs/review/ledger/README.md`·`verification.md`)를 맞췄다. 제품 코드·시험 코드는 고치지 않았다.
- 장부는 `node tools/ci/ledger.mjs`로 다시 만들었다: 항목 4,400·빈칸 344·ID만 960·미검증 15. `V-T56 ⑤`가 `ID만`에서 `자동 시험`이 되면서 B 자동 시험 118→119·ID만 5→4가 됐다(빈칸·미검증 수는 그대로). `--batch F-01-12`는 5개 모두 자동 시험, `--check`는 통과다.
- `docs/release/v1-scope.md`·`v1-scope.json` F-01-12는 상태가 바뀌지 않아 고치지 않았다(`일부 완료`·frozen-local). `node tools/ci/release-scope.mjs --check` 통과(기능 118·release 39·frozen-local 79).
- 게이트(작업 폴더, 2026-12-09): `python -X utf8 tools/doc-check/check_all.py` 오류 0·경고 19, `node tools/ci/ledger.mjs --batch F-01-12`·`--check` 통과, `node tools/ci/release-scope.mjs --check` 통과, `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` 통과(코드 커밋 5·기록 1), `git diff --check` 0. `node tools/ci/records.mjs --check`는 R-978~R-980·R-986의 `docs/review/consistency-review.md`·`docs/00-summary.md` §4 표 행을 요구하는데, 표는 감독 기록 몫이라 이 커밋에서 고치지 않았다.
- 남은 것(이 기록으로 닫지 않는다): K5 시험 고침(Playwright `page.route`가 `pagehide` keepalive fetch를 가로채지 못함)+시험 재리뷰, T2 브라우저 확인, CI kind 원격 1회(잡 시간 측정), `mesh-netpol`이 실제 수집기 Service를 같은 이름 대역으로 덮는지 CI 확인, T4/소유자(CloudFront 화면 배포 넷·WAF·Sentry 전달·`PEAKET_KIND_IN_CI`·운영 Prometheus Operator·이미지 게시). 그래서 F-01-12는 `일부 완료`이고 OPS-070 줄은 체크하지 않았다.

# 작업 계획: FIX-mergetrain-2026-12-09 — 병합 열차 CI 3건(생성 라우트·mesh 대역 이름·core 타임아웃) 고침

- **무엇**: `develop` CI 48258173262(`db54bcc46`)의 세 실패를 고친다. ① 게이트웨이 생성 라우트 다섯의 계약 sha가 낡았다. ② `mesh-netpol` 대역 Deployment가 실제 `telemetry-ingest`와 이름이 같아 바꿀 수 없는 `spec.selector`에서 멈춘다. ③ core-svc 시험 셋이 CI 부하에서 Vitest 기본 5,000ms를 넘겼다. 정본이 이긴다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/fix-mergetrain-2026-12-09`, 가지 `fix/mergetrain-2026-12-09`, 기준 `origin/develop` `db54bcc46`.
- **묶음**: `FIX-mergetrain-2026-12-09`, B등급 코드, 시험 먼저(계획 → 시험 → 시험 리뷰 고정 → 구현 → 기록). 구현 리뷰·검증 없음.
- **정본**: `docs/devops.md` D-T42·D-T36, `docs/infra.md` §4.1, `docs/architecture.md` §8.6, `tools/local/README.md`의 `mesh-netpol` 절. `F-01-12-kind.md` §6.3은 앞선 계획(정본 아님)이다.

## 목표

1. 실행 48258173262의 세 실패를 초록으로 만든다.
2. 생성 라우트 다섯을 `node tools/ci/gateway-routes.mjs --write`로 다시 만들어 커밋한다. 각 파일 2번째 줄(계약 sha)만 바뀌고 본문은 그대로여야 한다.
3. 대역 Deployment 이름을 `<워크로드>-mesh-netpol-standin`으로 가르고, Service 이름 `<워크로드>`는 지키며, 롤아웃도 대역을 보게 한다. 클러스터 없이 지키는 정적 시험을 더한다.
4. core-svc `testTimeout`을 저장소의 다른 서비스와 같은 30,000ms로 올린다. 재시도·고정 대기로 통과시키지 않는다.

## 비목표

- `docs/api/openapi.yaml`·`packages/contracts`·`packages/api-client`를 고치지 않는다. R-984(`515de404f`)가 이미 `Receivable.createdAt`을 넣었고, 이 묶음은 생성 라우트만 맞춘다.
- 라우트 원천·손 정책·생성기 로직, 실제 `observability/telemetry-ingest` Deployment·Helm 값·`deploy/platform/mesh/port-allow.yaml`을 고치지 않는다. 대역 때문에 실제 워크로드를 지우거나 이름을 바꾸지 않는다.
- `tools/local/e2e/mesh-netpol.e2e.mjs`의 정본 호스트(`<워크로드>.<ns>.svc.cluster.local`)와 단언, core-svc 시험 본문·`afterEach`·`pool`·`maxWorkers`를 바꾸지 않는다.
- `docs/BUILD_ORDER.md`·`docs/PROGRESS.md`·장부·다른 계획을 고치지 않는다(기록 담당 몫). BAT-061 계획의 4.4절 '같은 이름의 대역 Deployment' 문장은 그때 계획이라 고치지 않고, 현재 동작은 `tools/local/README.md`에 적는다.

## 원인·증거

### 3.1 생성 라우트 다섯이 낡았다(`tools-check`)

- R-984의 `515de404f`가 `docs/api/openapi.yaml` 939행 `Receivable`에 `createdAt`을 더했지만 생성 라우트를 다시 만들지 않았다. 생성기는 헤더 2번째 줄에 openapi 전체의 정규화 JSON sha256을 적는다(`tools/ci/gateway-routes.mjs` 280~281·419~424행). 스키마 칸 하나만 늘어도 다섯 파일 헤더가 모두 달라진다.
- `node tools/ci/gateway-routes.mjs --check`(2026-12-09): 다섯 파일 모두 `줄 2: 저장소 … 20ce191e… / 생성 … f789b0b9…`로 실패했다(5건, 종료 코드 1).
- `node --test tools/ci/gateway-routes.test.mjs`의 `D-T42 ①②`(985~991행)가 같은 줄에서 실패한다.
- 임시 폴더에 입력을 복사해 `--write --root <임시>`로 만든 뒤 저장소 파일과 견줬다. 다섯 파일 모두 **2번째 줄 한 줄만** 달랐고(옛 sha → 새 sha), 3번째 줄부터는 바이트가 같았다. 계약 변경은 라우트 내용을 바꾸지 않았다.

### 3.2 mesh 대역 Deployment 이름이 실제 Deployment와 같다(`kind`)

- `tools/local/mesh-netpol-objects.mjs` 66행은 대역 Deployment 이름을 `w.name`, 97행은 대역 Service 이름을 `w.name`으로 둔다. 대역 라벨은 원천 `podLabels`+`peaket.io/mesh-netpol: stand-in`이고, Deployment·Service 고르개도 같다.
- F-01-12 이후 `cluster.mjs telemetry-ingest`가 `observability/telemetry-ingest` Deployment를 실제로 만든다(`tools/local/telemetry-objects.mjs` 15~21행, `cluster.mjs` 577~578행 Helm). `ci-kind.yml` 101→106행 차례가 `telemetry-ingest`를 `mesh-netpol` 앞에 두므로, mesh가 같은 이름의 대역 Deployment를 적용하려다 바꿀 수 없는 `.spec.selector`를 바꾸게 된다.
- CI 로그: `The Deployment "telemetry-ingest" is invalid: spec.selector: Invalid value: {"matchLabels":{"app.kubernetes.io/component":"service","app.kubernetes.io/name":"telemetry-ingest","peaket.io/mesh-netpol":"stand-in"}…}`.
- telemetry만의 문제가 아니다. 원천 15개 대역 Deployment 이름이 모두 워크로드 이름과 같다(`meshNetpolStandIns` 확인: 15/15). 지금 CI 차례에는 telemetry만 실제 Deployment가 있어 먼저 드러났고, 다른 서비스 무대를 먼저 올리는 로컬에서는 그 서비스에서도 난다.
- `cluster.mjs` 1314행은 롤아웃을 `deploy/${w.name}`으로 기다린다. 이름을 바꾸면 이 줄도 대역 이름을 봐야 한다. 그대로 두면 실제 Deployment를 기다린다.
- 정적 시험은 없다. `tools/local/observability.test.mjs`는 `ci-kind.yml`의 단계 차례만 보고(297~334행), 대역 객체 이름은 보지 않는다.

### 3.3 core-svc 기본 시험 한도가 5,000ms다(`node`)

- `services/core-svc/vitest.config.mjs` 15~23행에는 `testTimeout`이 없어 Vitest 기본값 5,000ms다. 시험 셋은 `createService`로 앱을 처음 띄우고 여러 번 `http.inject`를 하므로, CI 러너가 붐빌 때 첫 부팅만으로 5초를 넘길 수 있다.
- CI 로그: `test/f025-review-flag.test.ts`의 `F025-FLAG ①`, `test/home.http.test.ts`의 `HOT-305`, `test/seller-change-audit.http.test.ts`의 `J-T43 ①`가 `Test timed out in 5000ms`로 실패했다. 셋 다 로컬·단독에서는 통과한다.
- 같은 저장소의 다른 서비스 10곳은 이미 `testTimeout: 30_000`을 둔다(예 `services/ops-svc/vitest.config.mjs` 20행, `services/telemetry-ingest/vitest.config.mjs` 21행, `packages/contracts/vitest.config.mjs` 14행). core-svc만 기본값을 쓰는 예외다.
- 2026-12-05 `docs/review/plans/W4-CIFIX-5-2026-12-05.md`의 '시험 결과'에도 core-svc 전체 실행의 `f025-review-flag` 등이 같은 5,000ms로 흔들렸고 단독 재실행에서 통과했다. 반복되는 부하 흔들림이므로 이번에 기본값을 고친다.

## 고칠 범위

### 4.1 게이트웨이 생성 라우트 다섯을 다시 만든다

- 저장소 뿌리에서 `node tools/ci/gateway-routes.mjs --write`를 돌려 `deploy/gateways/gw-*.routes.yaml` 다섯을 커밋한다.
- `git diff -- deploy/gateways`로 **각 파일 2번째 줄 한 줄만** 바뀌었는지 확인한다. 본문이 바뀌면 멈추고 원천·생성기 변경이 섞였는지 감독에게 알린다.
- `--write`가 `경고(정책을 고친다): …`를 내면 멈춘다(이 실행에는 없었다). 계약 생성물은 R-984가 이미 맞췄으므로 `gen`을 다시 돌리지 않는다.

### 4.2 mesh 대역 Deployment 이름을 가르고 롤아웃·정적 시험을 맞춘다

| 객체·자리 | 지금 | 고친 뒤 |
| --- | --- | --- |
| 대역 Deployment 이름(`mesh-netpol-objects.mjs` 66행) | `<워크로드>` | `<워크로드>-mesh-netpol-standin` |
| 대역 Service 이름(97행) | `<워크로드>` | `<워크로드>`(정본 유지) |
| Deployment·Service 라벨·고르개(61·69·98행) | 원천 `podLabels` + `peaket.io/mesh-netpol: stand-in` | 그대로 |
| 롤아웃(`cluster.mjs` 1314행) | `deploy/<워크로드>` | `deploy/<워크로드>-mesh-netpol-standin` |
| 대역 적용(`cluster.mjs` 1310행) | `kubectl apply -f -` | `kubectl apply --server-side --force-conflicts -f -` |
| 접속 정보 host(`meshNetpolContract`) | `<워크로드>.<ns>.svc.cluster.local` | 그대로 |

- `mesh-netpol-objects.mjs`에 `meshNetpolStandInName(name)`와 `meshNetpolRolloutTargets(layout)`를 더해 Deployment 이름과 `cluster.mjs` 롤아웃 루프가 같은 규칙을 쓴다. `meshNetpolStandInName(name)`은 `<이름>-mesh-netpol-standin`을 돌려주고, `meshNetpolRolloutTargets(layout)`는 워크로드 순서대로 `{ namespace, name }`(name은 대역 Deployment 이름)을 돌려준다(정적 시험 `FIXMT ②`가 이 꼴을 단언한다). `cluster.mjs meshNetpol()`은 targets를 돌며 `kubectl -n <ns> rollout status deploy/<대역 이름> --timeout=300s`를 기다리고, apply는 `--server-side --force-conflicts`로 바꾼다(같은 파일 582행과 같은 방식).
- **Service 이름을 유지하고 실제 Service 고르개를 덮는 것은 이 무대의 의도된 동작이다.** 실제 차트 Service 고르개는 `name`+`component`이고(`deploy/charts/peaket-service/templates/deployment.yaml` 61~63행), 대역도 같은 두 라벨을 단다. 실제 Service를 두어도 대역이 끝점에 섞이므로, 대역 Service(같은 이름)가 대역 라벨까지 골라 끝점을 대역 하나로 정한다. `F-01-12-kind.md` §6.3의 "수집기 시험 뒤 mesh가 Service를 덮게 둔다"와 같은 뜻이다.
- **대가**: `mesh-netpol` 뒤 로컬 `observability/telemetry-ingest` Service는 대역(`ok\n`)을 가리킨다. CI는 클러스터를 지워 무해하고, 로컬은 `node tools/local/cluster.mjs telemetry-ingest` 재실행으로 되돌린다. 대역을 수집기보다 먼저 올린 클러스터는 `kubectl -n observability delete svc telemetry-ingest` 뒤 `telemetry-ingest`를 돌린다. 이 차례·복구를 `tools/local/README.md` 81~84행에 적는다.
- **택하지 않은 길**: 실제 Deployment를 지우거나, Service 이름을 바꾸거나(정본 e2e 호스트 수정 필요), 이름이 같을 때 대역을 건너뛰면(끝점 없음) 각각 Helm 상태·e2e·연결이 깨진다. 대역에 Helm 소유 이름표(`app.kubernetes.io/managed-by: Helm`·`meta.helm.sh/*`)도 달지 않는다. 15개 Deployment 이름·Service 이름·롤아웃 대상·host를 정적 시험으로 고정한다(5절).

### 4.3 core-svc Vitest 기본 한도를 30초로 올린다

- `services/core-svc/vitest.config.mjs`의 `test` 칸에 `testTimeout: 30_000`을 더하고, 다른 서비스와 같은 값인 까닭(CI 부하에서 첫 부팅이 5초를 넘는 반복 흔들림, 재시도·고정 대기 없이 한도만 올림)을 한 줄 주석으로 단다.
- `test/home.http.test.ts`의 `HOT-305` 첫 시험의 `{ timeout: 20_000 }`은 그대로 둔다. 시험별 값이 우선이며, CI가 5,000ms로 실패했다는 것은 **시험별 값이 없는** 시험이었다는 뜻이다.
- `hookTimeout`(10초)은 이번 증거 밖이라 바꾸지 않는다. `retry`·`pool`·`maxWorkers`·고정 대기를 더하지 않는다. 30초를 계속 넘는 시험은 진짜 느린 시험이므로 통과로 뭉개지 않는다.

### 4.4 문서·기록

- `tools/local/README.md`의 `mesh-netpol` 절(81~84행)에 Deployment 이름, Service 이름(실제 고르개를 덮음), `telemetry-ingest` 뒤 차례, 수집기로 되돌리는 명령, 다시 돌려도 되는 이유를 적는다.
- `docs/PROGRESS.md`·장부는 기록 담당 몫이다(R-987). `108606b1b`(R-981~986 표)는 이제 origin/develop에 있다. 이 가지는 `db54bcc46` 위라 한 커밋 뒤이므로 합치기 전에 origin/develop 위로 rebase한다.

## 시험 계획

이름표는 `FIXMT`다. 장부 기능이 아니므로 `trace-check --ids` 대상은 아니다. `skip`·`only`·`retry`·고정 대기 없음.

| ID | 파일 | 무엇을 보나 | 기준 트리 |
| --- | --- | --- | --- |
| `FIXMT ①` | `tools/ci/gateway-routes.test.mjs`(기존 `D-T42 ①②`) + `--check` | 다섯 생성 파일이 지금 openapi·원천으로 다시 만든 것과 한 글자도 같다 | 실패: 다섯 파일 줄 2 sha `20ce…` vs `f789…` |
| `FIXMT ②` | `tools/local/mesh-netpol-objects.test.mjs`(새) | Deployment 이름은 `<워크로드>-mesh-netpol-standin`, Service 이름은 `<워크로드>`, 고르개는 원천 `podLabels`+대역 라벨, host는 정본 그대로, `meshNetpolRolloutTargets`가 대역 Deployment 이름을 돌려준다 | 실패: Deployment 15/15가 워크로드 이름과 같다 |
| `FIXMT ③` | core-svc 세 시험 파일(기존) | 세 파일이 30초 기본 한도 안에서 통과한다(단독·부하). 새 시험 없음: CI 로그가 재현이고 다음 develop CI가 최종 판정이다 | 로컬 통과·CI `Test timed out in 5000ms` 셋 |

- **`FIXMT ①`은 새 시험을 쓰지 않는다.** 기존 `D-T42 ①②`가 회귀를 잡고 `--check`가 저장소 전체를 대조한다. 시험 담당은 기준 트리 실패 문장과 `--check` 5건을 `## 실패 확인`에 적는다.
- **`FIXMT ②`의 새 시험**은 `node:test`·`node:assert/strict`로 모듈을 이름공간(`import * as mesh`)으로 불러 쓴다(첫 시험이 새 함수 없이도 실행되게). 클러스터·Docker가 필요 없어 `node --test "tools/local/*.test.mjs"`에서 돈다. 대역 객체를 `(kind, namespace, name)`으로 정렬해 견주고, 원천 15개가 모두 있는지도 센다(0개 통과 방지). 이름을 하나라도 워크로드 이름으로 되돌리면 첫 단언에서 실패해야 한다.
- **`FIXMT ③`은 새 시험을 쓰지 않는다.** 세 파일이 이미 CI 재현이고, 새 시험은 같은 부팅 비용을 한 번 더 쓰면서 설정값을 복제한다. 시험 담당은 기준 트리의 로컬 통과와 CI 로그를 `## 실패 확인`에 옮기고, 구현 뒤 다시 돌린다.
- kind 무대는 `FIXMT ②`가 보지 못하는 마지막 경계다. 게이트 절 차례로 한 번 돌리고, 못 돌리면 '미실행'과 까닭을 적은 뒤 CI kind 잡을 게이트로 남긴다.

## 실패 확인

계획 담당이 기준 트리 `db54bcc46`에서 확인한 것을, 시험 담당이 `origin/develop` `108606b1b` 위로 rebase한 뒤(2026-12-09) 실제 명령 출력으로 다시 확인했다. 생성 파일은 고치지 않았다(구현 담당 몫).

| ID | 지금 결과 | 근거 |
| --- | --- | --- |
| `FIXMT ①` | **실패(재현 확인)** | `node tools/ci/gateway-routes.mjs --check`: 다섯 파일 모두 줄 2가 저장소 `20ce191e…` / 생성 `f789b0b9…`로 다르고 종료 코드 1. `node --test tools/ci/gateway-routes.test.mjs`: 43개 중 42 통과·1 실패, `D-T42 ①② 저장소의 생성 파일이 지금 openapi와 원천으로 다시 만든 것과 같다`가 같은 줄에서 실패 |
| `FIXMT ②` | **실패(시험 담당 확인)** | 새 시험 `node --test tools/local/mesh-netpol-objects.test.mjs`: 3개 중 1 통과·2 실패. 첫 단언이 워크로드와 같은 이름의 대역 Deployment 15개를 나열하고, 셋째 시험이 `meshNetpolStandInName`이 `undefined`라 실패한다. 둘째 시험(라벨·host)은 기준 트리에서도 통과한다(이미 맞는 부분) |
| `FIXMT ③` | **CI 실패·로컬 통과** | 실행 48258173262 `node / node`: `F025-FLAG ①`·`HOT-305`·`J-T43 ①`이 `Test timed out in 5000ms`. 로컬 세 파일은 3 파일·42 시험 통과(벽시계 40.55초). `services/core-svc/vitest.config.mjs`에 `testTimeout`이 없는 것이 원인 |

- `FIXMT ②` 첫 실패 문장(15/15, 워크로드 이름 그대로):
  `대역 Deployment가 실제 워크로드와 같은 이름이다: queue/admission-ctrl, core/core-svc, core/identity-svc, core/image-worker, core/ops-svc, web/partner, purchase/payment-svc, purchase/purchase-svc, queue/queue-svc, purchase/realtime-gw, core/seatmap-worker, observability/telemetry-ingest, ticket/ticket-svc, trust/trust-svc, web/web`
  셋째 실패: `mesh-netpol-objects.mjs가 meshNetpolStandInName을 내보낸다` (actual `undefined`). 실행 불가(모듈 없음·문법 오류)가 아니라 단언 실패다.
- `FIXMT ③` 재현 명령은 `pnpm --filter @peaket/core-svc test <파일>`이 아니라 `pnpm --filter @peaket/core-svc exec vitest run test/f025-review-flag.test.ts test/home.http.test.ts test/seller-change-audit.http.test.ts`를 썼다. `test` 스크립트가 `vitest run && node --test "test/migration-*.test.ts"`라 파일 인자가 뒤 명령에 붙어 전체 시험이 돈다(같은 이유로 `core-svc` 의존 패키지 `dist`를 먼저 만들었다: `pnpm exec turbo run build --filter=@peaket/core-svc^...`).
- 새 시험 `node --check`·`pnpm exec eslint tools/local/mesh-netpol-objects.test.mjs` 통과. `python -X utf8 tools/doc-check/check_all.py` 통과.
- kind 무대(`gateways`→`observability`→`telemetry-ingest`→`mesh-netpol`→e2e)는 시험 담당이 돌리지 않았다. 이미지 빌드가 길고 로컬 클러스터를 다른 세션이 쓸 수 있어, 계획 §게이트의 허용대로 구현 뒤 develop CI `kind / kind`를 최종 게이트로 남긴다.

## 게이트

저장소 뿌리에서 실행한다. Docker가 필요한 무대는 잠금을 잡고 돌린 뒤 놓는다.

```bash
node tools/ci/gateway-routes.mjs --check
node --test tools/ci/gateway-routes.test.mjs

node --test tools/local/mesh-netpol-objects.test.mjs
node --test tools/local/observability.test.mjs
node --test "tools/local/*.test.mjs"

pnpm --filter @peaket/core-svc exec vitest run test/f025-review-flag.test.ts test/home.http.test.ts test/seller-change-audit.http.test.ts
pnpm --filter @peaket/core-svc typecheck

pnpm lint
python -X utf8 tools/doc-check/check_all.py
node tools/ci/roles-check.mjs --base origin/develop --head fix/mergetrain-2026-12-09
```

- **kind 무대(가능하면 한 번)**: Docker 잠금 `fix-mergetrain-2026-12-09`를 잡고 `node tools/local/cluster.mjs gateways` → `observability` → `telemetry-ingest` → `mesh-netpol` → `node --test --test-timeout=300000 tools/local/e2e/mesh-netpol.e2e.mjs`를 돈다. `peaket` 클러스터를 다른 세션이 쓰면 `PEAKET_CLUSTER=fixmt`와 겹치지 않는 `PEAKET_GATEWAY_BASE_PORT`(예 18641)를 모든 명령에 같은 값으로 준다. 끝나면 `down`과 잠금 해제를 한다. 못 돌리면 그 사실을 `## 실패 확인`에 적고 develop CI `kind / kind`를 최종 게이트로 남긴다.
- `pnpm lint`는 뿌리 ESLint다. 새 `.mjs` 시험 파일이 규칙에 걸리면 고친다.

## 리스크·열린 질문

1. **실제 Service 덮어쓰기의 대가(4.2).** mesh 뒤 로컬 `observability/telemetry-ingest` Service는 대역을 가리킨다. CI는 클러스터를 지워 무해하고, 로컬은 `telemetry-ingest` 재실행으로 되돌린다. 대역을 수집기보다 먼저 올린 클러스터는 Service를 먼저 지워야 한다. 받아들일 수 없으면 Service 이름을 바꾸고 e2e 호스트까지 고치는 별도 범위가 된다.
2. **`--server-side --force-conflicts`의 소유권.** 실제 Service의 `spec.selector`를 대역이 차지한다. 나중에 Helm이 다시 설치·업그레이드하면 Helm 값으로 돌아간다. 서버 쪽 적용이 실패하면 일반 `apply`로 되돌리지 말고 `kubectl get svc -o json`으로 selector를 확인한다.
3. **30초가 진짜 멈춤을 가릴 수 있다.** 한도는 재시도가 아니라 상한이다. 세 파일을 단독으로 돌려 30초를 넘는 시험이 있으면 통과시키지 말고 대기·부팅을 조사한다. `hookTimeout`(10초)은 이번 증거 밖이라 그대로 둔다.
4. **생성 라우트 본문이 바뀌면 멈춘다.** 계약 스키마 한 칸 때문에 헤더만 바뀌어야 한다. 본문이 바뀌면 다른 계약 변경이 섞였거나 생성기·원천이 바뀐 것이므로 끌어들이지 않고 감독에게 알린다.
5. **지역 kind 재사용.** 예전 `mesh-netpol`을 돌린 클러스터에는 워크로드 이름의 옛 대역 Deployment가 남는다. 먼저 `kubectl delete deploy -A -l peaket.io/mesh-netpol=stand-in`으로 지운다(실제 Deployment에는 이 라벨이 없어 안전하다). CI는 새 클러스터라 해당 없다.
6. **`FIXMT ①`·③에 새 시험이 없는 것.** ①은 기존 `D-T42 ①②`, ③은 CI 로그·설정값이 재현이라 새 시험을 쓰지 않는다. 시험 리뷰가 받아들이지 않으면 ①은 `--check` 호출 시험을, ③은 세 파일을 묶은 게이트 시험을 더한다(설정값 복제 시험은 피한다).
7. **R-987과 `108606b1b`.** `108606b1b`(R-981~986 표)는 이제 origin/develop에 있다. 이 가지는 `db54bcc46` 위라 한 커밋 뒤이므로, 그 위로 rebase한 뒤 기록 담당이 R-987을 쓰고 R-987 행을 맞춘다.

## 리뷰

### 시험 리뷰(2026-12-09T18:56+09:00~2026-12-09T19:00+09:00, ses_da5ca5eb7ffeYTinsJqkZhrPnN)

**판정: 시험 이의(RV-01 막음·RV-02 주의).** `FIXMT ②`의 셋째 시험이 계획대로 고친 트리에서도 실패한다. `cluster.mjs` 1674행(데모)이 `deploy/${w.name}`을 정당하게 쓰는데, 시험이 파일 전체에서 그 글자를 금지하기 때문이다. 시험을 좁혀 고치기 전에는 구현이 게이트를 통과할 수 없고, `tools-check`(48행 `node --test "tools/local/*.test.mjs"`)도 초록이 될 수 없다. ①·③은 시험 변경 없이 근거가 정직하고, ②의 나머지 단언은 계획과 맞는다.

**받은 것**

- 시험 커밋 `d10cfe797`(계획 `f83ab2a5e`, 기준 `108606b1b`). `git diff --stat f83ab2a5e..d10cfe797`는 계획과 `tools/local/mesh-netpol-objects.test.mjs`(110행) 둘뿐이다. 제품 코드·생성 파일·기존 시험은 바뀌지 않았다.
- ①은 새 시험이 없다. 기존 `D-T42 ①②`와 `--check`가 회귀를 잡는다. ③도 시험을 고치지 않고 `vitest.config.mjs`의 한도만 올리는 계획이다(구현 담당 몫).
- 새 시험 3개는 모두 `FIXMT ②`이고 `node:test`·`node:assert/strict`만 쓴다. `skip`·`only`·`todo`·`retry`·고정 대기·`as any`·`as unknown as`가 없다(grep). 클러스터·Docker 없이 돈다.

**명령과 결과**(저장소 뿌리, `d10cfe797`)

| 명령 | 결과 |
| --- | --- |
| `node --test tools/local/mesh-netpol-objects.test.mjs` | 3개 중 1 통과·2 실패. 첫째는 워크로드와 같은 이름의 대역 Deployment 15개(`queue/admission-ctrl` … `web/web`)를, 셋째는 `meshNetpolStandInName`이 `undefined`임을 단언에서 실패. 기록과 같다 |
| `node tools/ci/gateway-routes.mjs --check` | 종료 코드 1, 다섯 파일 모두 줄 2 `20ce191e…` / `f789b0b9…` |
| `node --test tools/ci/gateway-routes.test.mjs` | 43개 중 42 통과·1 실패. `D-T42 ①②`가 991행에서 같은 sha로 실패 |
| `node --test tools/local/observability.test.mjs` | 13개 모두 통과 |
| `pnpm --filter @peaket/core-svc exec vitest run test/f025-review-flag.test.ts test/home.http.test.ts test/seller-change-audit.http.test.ts` | 3 파일·42 시험 통과, 27.61초(시험 담당 기록 40.55초, 같은 42개 통과) |
| `node --check`·`pnpm exec eslint tools/local/mesh-netpol-objects.test.mjs` | 둘 다 0 |
| `python -X utf8 tools/doc-check/check_all.py` | 오류 0·경고 26(기존) |
| `git show --check d10cfe797` | 0 |

- 계획 §4.2대로 임시 복사본(`.cache/fixmt-review-sim`, 커밋하지 않음)을 고쳐 돌렸다. `meshNetpolStandInName`·`meshNetpolRolloutTargets`를 더하고 Deployment 이름을 바꾸고 `cluster.mjs` 롤아웃을 `deploy/${t.name}`으로 바꾸자 1·2번 시험은 통과했지만 3번 시험이 108행에서 `롤아웃이 워크로드 이름(실제 Deployment)을 기다리면 안 된다`로 실패했다. `cluster.mjs` 1674행 `demo()`의 `for (const w of workloads) … deploy/${w.name}`이 남기 때문이다. 계획이 바꾸는 자리는 1314행뿐이다.

**발견**

| ID | 정도 | 자리 | 무엇 | 다음 |
| --- | --- | --- | --- | --- |
| RV-01 | 막음(시험 결함) | `tools/local/mesh-netpol-objects.test.mjs` 108행 | `!cluster.includes('deploy/${w.name}')`가 파일 전체를 본다. `cluster.mjs` 1674행(데모)은 실제 워크로드 Deployment를 기다리는 정당한 줄이라, 계획대로 `meshNetpol()` 1314행만 고쳐도 이 단언은 계속 거짓이다. 시험을 그대로 두면 구현은 데모 루프 변수를 바꾸는 무관한 편집을 하거나 `FIXMT ②`·`tools-check`에서 막힌다. | 단언을 `meshNetpol()` 함수 본문으로 좁힌다. 예: `meshNetpolRolloutTargets(layout)`를 도는 루프가 `deploy/${t.name}`을 기다리고, 그 함수 안에 `deploy/${w.name}`이 없음을 본다. 데모 루프 변수 이름을 바꿔 통과시키지 않는다(무관한 변경). |
| RV-02 | 주의(같은 자리) | 같은 파일 109행 | `'rollout', 'status',`와 `deploy/${`를 찾는 정규식은 기준 트리에서 이미 참이다(509·578행 등 16곳). `meshNetpol()`이 대역 이름을 기다리는지 전혀 구별하지 못한다. | RV-01과 함께 `meshNetpolRolloutTargets`/`t.name`에 묶은 단언으로 바꾼다. |

**확인했으나 문제 없음**

- **API 계약**: `meshNetpolStandInName(name)` → `<name>-mesh-netpol-standin`, `meshNetpolRolloutTargets(layout)` → 워크로드 순서의 `{ namespace, name }`은 계획 §4.2에 그대로 적혀 있고, 시험의 이름·순서·개수 단언과 맞는다. 구현이 모양을 짐작할 여지가 없다.
- **이름·라벨·고르개·host**: 1번 시험은 `(kind, namespace, name)` 전체 목록을 정렬해 견주어 Deployment는 꼬리, Service는 워크로드 이름 그대로임을 못 박는다. 2번 시험은 `podLabels`+대역 라벨을 Deployment 라벨·고르개·파드 라벨·Service 라벨·고르개에 정확히 대고, host가 `<워크로드>.<ns>.svc.cluster.local`임을 본다. 기준 트리에서 2번 시험이 통과하는 것은 이미 맞는 부분만 보기 때문이며, 1번 시험이 이름 회귀를 잡는다.
- **10+ 가드·정렬**: 원천 워크로드가 15개이고 `sourceNames.length >= 10` 가드가 있어 0개 통과를 막는다. 객체 목록·이름·롤아웃 대상은 모두 정렬해 견주며, 롤아웃은 워크로드 순서(`layout.workloads`)와 인덱스까지 맞춘다. 결정적이다.
- **회귀 감지**: Deployment 이름을 하나라도 워크로드 이름으로 되돌리면 1번 첫 단언이, Service에 꼬리를 붙이면 1번 목록 단언이, 새 함수가 실제 이름을 돌려주거나 `standIns`가 실제 이름을 쓰면 3번 시험이 실패한다. RV-01만 빼면 계획의 의도를 지킨다.
- **① 근거**: `--check` 5건과 `D-T42 ①②` 1건이 모두 줄 2 sha에서 실패해 기록과 같다. ①을 위해 시험을 고치지 않았고, 라우트도 저장소에서 다시 만들지 않았다(리뷰는 `--check`만 돌렸다). 계획 §4.1의 "본문은 그대로, 줄 2만"은 임시 `--root`로 다시 만들어 확인했다: `git diff --no-index --numstat`가 다섯 파일 모두 `1 1`(한 줄 추가·한 줄 삭제)이었다.
- **③ 근거**: `services/core-svc/vitest.config.mjs`에 `testTimeout`이 없고, 다른 서비스 10곳은 `30_000`을 쓴다. `package.json`의 `test`가 `vitest run && node --test "test/migration-*.test.ts"`라 파일 인자를 주려면 `exec vitest run`이 맞다. 세 파일 42 시험이 로컬에서 통과했고(내 실행 27.61초), 시험 본문·`afterEach`·`pool`·`maxWorkers`는 바뀌지 않았다. 30초는 재시도가 아니라 상한이며, 계속 30초를 넘는 시험은 통과로 덮지 않는다는 계획의 조건이 맞다.
- **금지 패턴·제품 코드**: 새 시험에 `skip`·`only`·`todo`·`retry`·고정 대기·`as any`·`as unknown as`가 없고, 시험 커밋은 계획과 시험 파일만 바꾼다. 제품 코드·생성 파일·기존 시험은 건드리지 않았다.
- **kind 미실행**: 이 리뷰는 kind 무대를 돌리지 않았다. 새 시험은 정적이고, 계획대로 구현 뒤 develop CI `kind / kind`가 최종 게이트다. `--server-side --force-conflicts` 적용은 정적 시험이 보지 않으므로 구현 담당이 §4.2 표를 따라야 한다(빠지면 kind에서 드러난다).

**판정: 시험 이의(RV-01).** ①·③은 시험을 고치지 않은 채 근거가 정직하고, ②의 계약·이름·라벨·host·정렬·10+ 가드는 계획과 맞는다. 그러나 RV-01 때문에 `FIXMT ②`는 계획대로 고친 트리에서도 실패하고 `tools-check`가 초록이 될 수 없다. 시험 담당이 RV-01·RV-02를 반영해 108~109행을 `meshNetpol()` 본문으로 좁힌 뒤, 기준 트리 실패(함수 없음·이름 같음)를 다시 기록하고 시험 리뷰를 다시 받는다. 구현은 그 뒤에 시작한다.

#### 리뷰 반영(2026-12-09T19:05+09:00~2026-12-09T19:12+09:00, test)

**RV-01·RV-02 반영.** 108~109행의 파일 전체 검사를 없애고 `meshNetpol()` 본문만 본다.

- `meshNetpolBody(source)`를 더해 `async function meshNetpol(`부터 다음 최상위 `async function ` 앞까지만 자른다. `cluster.mjs` 1674행 `demo()`의 정당한 `deploy/${w.name}`는 이 범위 밖이라 건드리지 않는다(데모 루프 변수 이름도 바꾸지 않았다).
- 파일 수준 `import` 단언은 그대로 둔다(가져오기는 파일 위쪽이다).
- 본문 안에서 `meshNetpolRolloutTargets(layout)`를 도는 `for (const <변수> of …)` 루프를 찾고, 본문의 `'rollout', 'status', \`deploy/${…}\`` 명령이 정확히 하나이며 그 값이 그 대상의 이름(`<변수>.name`, 구조 분해면 `name`/별칭)인지 단언한다. `meshNetpol()` 안에 `deploy/${w.name}`(워크로드 이름, 실제 Deployment)이 없음도 함께 본다. `t` 같은 루프 변수 이름은 바꿔도 통과하지만, targets를 쓰지 않거나 실제 Deployment를 기다리면 실패한다(RV-02).
- 기준 트리 결과는 그대로다: 3개 중 1 통과·2 실패. 첫째가 같은 이름 Deployment 15개(`queue/admission-ctrl` … `observability/telemetry-ingest` … `web/web`)를, 셋째가 `meshNetpolStandInName`이 `undefined`임을 단언해 실패한다. 새 API가 없어 셋째는 첫 단언에서 멈추므로, 아래 임시 복사본으로 본문 단언 자체를 따로 확인했다.
- 임시 복사본(`.cache/fixmt-test-sim`, 커밋하지 않고 지웠다)에 계획 §4.2 구현을 흉내 냈다: `meshNetpolStandInName`·`meshNetpolRolloutTargets` 추가, Deployment 이름 변경, `meshNetpol()` 롤아웃만 `deploy/${t.name}`으로 교체(데모 1674행은 그대로). 시험 3개 모두 통과했다. 같은 복사본에서 `meshNetpol()` 롤아웃만 `deploy/${w.name}`으로 되돌리자 셋째 시험이 `meshNetpol()은 롤아웃 대상의 대역 Deployment(t.name) 하나를 기다린다`로 실패했다. RV-01(데모와 분리)·RV-02(실제 이름과 구별)가 모두 해소됐다.
- `node --check`·`pnpm exec eslint tools/local/mesh-netpol-objects.test.mjs` 0, `python -X utf8 tools/doc-check/check_all.py` 오류 0·경고 26(기존). kind 무대는 여전히 미실행이며 develop CI `kind / kind`가 최종 게이트다.
- 담당 표 test 행 끝을 19:12로 고쳤다. 다음은 시험 재리뷰다.

#### 다시 보기(RV-01·02)(2026-12-09T19:14+09:00~2026-12-09T19:19+09:00, ses_da5ca5eb7ffeYTinsJqkZhrPnN)

**판정: 시험 고정.** RV-01·RV-02 닫힘, 새 지적 없음.

- 받은 것: `a26294d92`(`fe72f33f3..a26294d92`)는 시험 파일과 이 계획뿐이다. 제품 코드·생성 파일·임시 파일은 커밋에 없다(`git show --stat`, `git status`).
- `meshNetpolBody(source)`: `async function meshNetpol(`(1297행)부터 다음 최상위 `async function`(`kyverno`, 1343행) 앞까지 자른다. `demo()`의 1674행 `deploy/${w.name}`는 범위 밖이다. 범위에 demo가 들어오면 `!w.name` 단언이 실패하므로, 흉내 구현 3/3 통과가 이 경계를 뒷받침한다. 슬라이스는 `kyvernoPlan` 구간까지 포함하지만 그 구간에 롤아웃·`w.name`이 없어 단언에 영향이 없다.
- 본문 단언: `for (const t of meshNetpolRolloutTargets(layout))` 루프와 `'rollout', 'status',` 다음의 `deploy/${t.name}` 하나를 찾고, 본문에 `w.name`이 없음을 본다. 루프 변수를 `target`으로 바꾼 복사본은 3/3 통과. targets 루프를 빼고 기준 트리처럼 `for (const w of layout.workloads) … deploy/${w.name}`으로 되돌리면 3번이 루프 단언에서, targets 루프는 두고 대상만 `w.name`으로 바꾸면 `meshNetpol()은 롤아웃 대상의 대역 Deployment(t.name) 하나를 기다린다`에서 실패했다.
- 기준 트리: `node --test tools/local/mesh-netpol-objects.test.mjs` → 3개 중 1 통과·2 실패(15개 동명 Deployment, `meshNetpolStandInName` undefined). `node --check`·eslint 0, doc-check 오류 0·경고 26.
- 흉내 구현(임시 복사본, 커밋하지 않고 지움): 계획 §4.2대로 함수·이름·롤아웃을 바꾸면 3/3 통과. 시험 담당의 자체 검증과 같은 결과다.
- 역할 검사: 이 커밋 뒤 `[구성] impl 커밋이 없다` 하나만 남았다.
- RV-01(데모의 정당한 `deploy/${w.name}`와 분리), RV-02(파일 전체가 아니라 본문의 실제 targets/name을 봄) 닫힘.

**판정: 시험 고정.** 다음은 구현이다. 구현 뒤 `node --test tools/local/mesh-netpol-objects.test.mjs` 3/3과 develop CI `tools-check`·`kind / kind`가 최종 확인이다.

## 시험 결과

### 구현(2026-12-09T19:22+09:00~19:36+09:00, ses_da5ac6bffffeI9FF3MSDL7S6x8)

- **닫은 것**: `FIXMT ①`·②·③을 모두 고쳤다. 라우트 다섯은 `node tools/ci/gateway-routes.mjs --write`로 다시 만들어 각 파일 2번째 줄(계약 sha `20ce191e…` → `f789b0b9…`)만 바뀌었고 3번째 줄부터는 그대로다. 대역 Deployment 이름을 `<워크로드>-mesh-netpol-standin`으로 가르고(`meshNetpolStandInName`·`meshNetpolRolloutTargets` 추가), `cluster.mjs meshNetpol()`은 targets를 돌며 대역 Deployment를 기다리며 적용을 `--server-side --force-conflicts`로 바꿨다. core-svc `vitest.config.mjs`에 `testTimeout: 30_000`을 더했다(시험별 값·`hookTimeout`·`retry`·`pool`·`maxWorkers`는 그대로). `tools/local/README.md`의 `mesh-netpol` 절에 Deployment/Service 이름, 실제 Service를 덮는 대가, `telemetry-ingest` 재실행 되돌리기, 옛 대역 지우기를 적었다.
- `node tools/ci/gateway-routes.mjs --check` → 종료 코드 0(`생성 파일 5개가 openapi·원천과 같다`).
- `node --test tools/ci/gateway-routes.test.mjs` → 43개 모두 통과(28,271ms).
- `node --test tools/local/mesh-netpol-objects.test.mjs` → 3개 모두 통과.
- `node --test tools/local/observability.test.mjs` → 13개 모두 통과.
- `pnpm --filter @peaket/core-svc exec vitest run test/f025-review-flag.test.ts test/home.http.test.ts test/seller-change-audit.http.test.ts` → 3 파일·42 시험 모두 통과(벽시계 76.11초). 느린 셋은 `F025-FLAG ①` 7,096ms·`HOT-305` 6,990ms·`J-T43 ①` 7,069ms이고 30초를 넘는 시험은 없다. 이 셋은 기본 5,000ms로는 실패하던 값이라 이번 설정이 실제로 막던 실패다.
- `pnpm --filter @peaket/core-svc typecheck` 통과(0). 처음에는 작업 폴더의 부분 설치로 `services/ticket-svc/node_modules`가 없어 core-svc가 가져오는 ticket-svc 원본을 풀지 못했다. `pnpm install --frozen-lockfile` 뒤 0이 됐고, 바꾼 파일과 무관한 설치 문제였다.
- `pnpm lint` 0. `python -X utf8 tools/doc-check/check_all.py` 오류 0·경고 26(기존).
- `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`(구현 커밋 전)는 `[구성] impl 커밋이 없다` 하나만 실패했고, 이 구현 커밋 뒤에는 묶음 1개·커밋 6개(plan 1·test 2·impl 1·review 2)로 통과했다.
- kind 무대는 돌리지 않았다(계획 §게이트의 허용). develop CI `kind / kind`가 최종 게이트다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_da5f55c96ffeQipZ6CEFQtyX4T | deepseek-v4.1-flash | 2026-12-09T18:05+09:00 | 2026-12-09T18:40+09:00 |
| test | ses_da5db22ceffexXoFBj7ckPEWYf | deepseek-v4.1-flash | 2026-12-09T18:28+09:00 | 2026-12-09T19:12+09:00 |
| review | ses_da5ca5eb7ffeYTinsJqkZhrPnN | deepseek-v4.1-flash | 2026-12-09T18:56+09:00 | 2026-12-09T19:00+09:00 |
| impl | ses_da5ac6bffffeI9FF3MSDL7S6x8 | deepseek-v4.1-flash | 2026-12-09T19:22+09:00 | 2026-12-09T19:36+09:00 |
| doc | ses_da59f41c7ffeY7geeohQJZyXPe | deepseek-v4.1-flash | 2026-12-09T19:38+09:00 | 2026-12-09T19:55+09:00 |

뒤 역할은 시작할 때 자기 줄을 더한다. test는 `FIXMT ②` 새 시험과 기준 실패 기록, review는 시험 리뷰(구현 리뷰 없음), impl은 라우트 재생성·mesh 이름/롤아웃/apply/README·core `testTimeout`, record는 R-987을 맡는다. `108606b1b`는 섞지 않는다.

## 기록

- 누가: 기록 담당 `ses_da59f41c7ffeY7geeohQJZyXPe`, 2026-12-09. 받은 것은 이 계획 파일, `git log 108606b1b..HEAD`, 구현 담당이 '시험 결과'에 남긴 명령·숫자다. 코드·시험은 고치지 않았고 문서(이 파일·`docs/PROGRESS.md`·`docs/progress-archive.md`)만 고쳤다.
- 왜 이 묶음인가: `develop` CI 실행 48258173262(`db54bcc46`)의 세 잡이 빨강이었다. `tools-check`는 R-984(`515de404f`)가 openapi에 `Receivable.createdAt`을 더한 뒤 생성 라우트 다섯을 다시 만들지 않아 계약 sha가 어긋났고, `kind / kind`는 `mesh-netpol` 대역 Deployment가 실제 `observability/telemetry-ingest`와 이름이 같아 바꿀 수 없는 `.spec.selector`를 바꾸려다 실패했으며, `node / node`는 core-svc 시험 셋(`F025-FLAG ①`·`HOT-305`·`J-T43 ①`)이 Vitest 기본 5,000ms를 넘겼다. 근거는 계획 §3.1~3.3과 `## 실패 확인`이다.
- 커밋(차례대로): 계획 `f83ab2a5e`, 시험 `d10cfe797`, 시험 리뷰 `fe72f33f3`, 리뷰 반영 `a26294d92`·`cb3f12987`, 구현 `6c7f2e2f5`, 기록(이 커밋).
- 무엇을 고쳤나: ① `deploy/gateways/gw-*.routes.yaml` 다섯을 `node tools/ci/gateway-routes.mjs --write`로 다시 만들어 각 파일 2번째 줄 계약 sha만 `20ce191e…` → `f789b0b9…`로 바뀌고 3번째 줄부터는 그대로다(계약 원천·생성물은 건드리지 않았다). ② `meshNetpolStandInName(name)`(`<이름>-mesh-netpol-standin`)·`meshNetpolRolloutTargets(layout)`를 더해 대역 Deployment 이름만 가르고, Service 이름은 정본 e2e host(`<워크로드>.<ns>.svc.cluster.local`)를 지키려고 `<워크로드>` 그대로 뒀다. `cluster.mjs meshNetpol()`은 targets로 롤아웃을 기다리고 적용을 `--server-side --force-conflicts`로 바꿨다(실제 Service 고르개를 대역이 덮는 것은 이 무대의 의도된 동작). `tools/local/README.md`에 이름이 갈린 까닭·대가·`telemetry-ingest` 재실행 복구·옛 대역 지우기를 적었다. ③ core-svc `vitest.config.mjs`에 `testTimeout: 30_000`과 까닭 주석을 더했다(시험별 `{ timeout }`·`hookTimeout`·`retry`·`pool`·`maxWorkers`는 그대로, 다른 서비스 10곳과 같은 값).
- 결과(기록 담당이 2026-12-09 19:38~19:50에 다시 돌린 값): `node tools/ci/gateway-routes.mjs --check` → 0(`생성 파일 5개가 openapi·원천과 같다`), `node --test tools/ci/gateway-routes.test.mjs` → 43/43(27.5초), `node --test tools/local/mesh-netpol-objects.test.mjs` → 3/3, core 세 파일 → 3 파일·42/42(벽시계 47.63초. 구현 담당 실행은 76.11초였고 가장 느린 셋이 7,096·6,990·7,069ms라 30초 안에 든다), `python -X utf8 tools/doc-check/check_all.py` → 오류 0·경고 26(기존), `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` → 통과. `pnpm --filter @peaket/core-svc typecheck`·`pnpm lint`는 구현 담당이 0으로 확인했다(계획 §게이트).
- 남은 것: ① develop CI의 `tools-check`·`kind / kind`·`node / node` 세 잡이 다시 초록인지가 최종 게이트다. kind 무대는 시험·구현·기록 담당이 돌리지 않았다(이미지 빌드가 길고 계획 §게이트가 허용). ② 로컬 `mesh-netpol`을 돌린 클러스터는 같은 이름의 `observability/telemetry-ingest` Service가 대역(`ok\n`)을 가리키므로, 수집기를 쓰려면 `node tools/local/cluster.mjs telemetry-ingest`를 다시 돌린다(README에 적음). 옛 무대의 워크로드 이름 대역 Deployment는 `kubectl delete deploy -A -l peaket.io/mesh-netpol=stand-in`으로 먼저 지운다. ③ 이 묶음은 CI 고침이라 `docs/BUILD_ORDER.md` 단계 줄·장부 범위가 없다. ④ `docs/review/consistency-review.md`·`docs/00-summary.md`의 R-987 행은 합친 뒤 `node tools/ci/records.mjs`가 맞춘다(기록 담당은 손대지 않았다). ⑤ `docs/PROGRESS.md`가 40,960바이트 상한에 가까워 가장 오래된 진행 로그 R-983을 `docs/progress-archive.md` 끝으로 옮겼다(옮긴 뒤 40,382바이트).
- 역할 확인: `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` 통과 — 묶음 1개·커밋 7개(plan 1·test 2·impl 1·review 2·record 1). 담당 표에는 검사기가 받는 이름(`doc`)으로 적었다(`record`는 표 역할 목록에 없고, 표에 없는 record 커밋은 검사기가 건너뛴다). `node tools/ci/records.mjs --check`는 이 기록 커밋 뒤 `docs/review/consistency-review.md`의 R-987 행과 `docs/00-summary.md` §4의 R-987 줄을 더하라고 알린다(합친 뒤 전체 감독 몫, 예상된 상태).
- 정합 점검: | R-987 | R-984 뒤 생성 라우트 다섯의 계약 sha가 낡고, `mesh-netpol` 대역 Deployment가 실제 워크로드와 이름이 같아 selector를 못 바꾸며, core-svc 시험 기본 한도가 5,000ms라 CI 부하에서 셋이 넘겼다 | deploy/gateways/gw-fan·gw-ops·gw-partner·gw-queue·gw-scanner.routes.yaml, tools/local/mesh-netpol-objects.mjs, tools/local/cluster.mjs, tools/local/README.md, services/core-svc/vitest.config.mjs | 라우트 다섯을 `--write`로 다시 만들고, 대역 Deployment 이름을 `<워크로드>-mesh-netpol-standin`으로 가르며 롤아웃·apply를 맞추고, core-svc `testTimeout`을 30,000ms로 올려 gateway-routes 43/43·mesh 3/3·core 42/42를 통과시켰다 | 통과 |

## 감독에게

- **결정을 확인받고 싶은 것**: `mesh-netpol`이 실제 `observability/telemetry-ingest` Service의 고르개를 대역으로 덮는 것을 이 무대의 의도된 동작으로 받아들인다(4.2). 대가와 복구는 README에 적는다. 받아들이지 않으면 Service 이름을 바꾸고 e2e의 정본 호스트까지 고치는 별도 범위가 된다.
- **kind 게이트**: 전체 무대는 이미지 빌드 때문에 오래 걸린다. 시험·구현 담당이 한 번 시도하고, 막히면 '미실행'과 까닭을 적은 뒤 develop CI의 `kind / kind`를 최종 판정으로 남긴다.
- **R-987**: R-986 다음 번호다. `108606b1b`(R-981~986 표)는 이제 origin/develop에 있으니, 이 가지를 그 위로 rebase한 뒤 기록 담당이 R-987을 쓴다.
- 계획 커밋은 이 파일 하나만 바꾼다. 합치기·푸시는 하지 않는다. 합친 뒤 develop CI의 세 잡(`tools-check`·`kind`·`node`)이 다시 초록인지가 최종 확인이다.

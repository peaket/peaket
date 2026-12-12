# 작업 계획: FIX-ci-split — node·kind·reflow 잡을 나눠 나란히 돌린다

- **묶음**: FIX-ci-split(B등급 CI 고침, INF-010). 소유자 결정 2026-12-12 "네 제안대로 해주세요"(③ node → ② kind → ④ reflow 차례).
- **바탕**: 가지 `fix/ci-split-2026-12-12`, 기준 `origin/develop` `063406a45`. 같은 날의 FIX-ci-push-base와 함께 한 번에 푸시한다(그 묶음은 `ci.yml`·`contract-check.yml`을, 이 묶음은 `ci-node.yml`·`ci-kind.yml`·`ci-web.yml`을 고친다).
- **정본**: [ADR-0453](../../adr/0453-split-ci-jobs-and-batch-develop-pushes.md), `docs/devops.md` §3.1, `docs/architecture.md` §8.5·§8.6.
- **지킬 것**: 지금 도는 시험을 하나도 빼지 않는다. 제품 코드와 시험 내용은 바꾸지 않는다. 모든 잡 이름은 `node`·`kind`·`web` 부르는 잡 아래에 남아 `ci-summary`가 그대로 센다.

## 1. 푸시 규칙(계획 커밋에서 고친다)

`CLAUDE.md`, `docs/architecture.md` §8.5 5·§8.6의 푸시 문장을 ADR-0453 결정 1로 맞춘다.

## 2. node(`ci-node.yml`)

- **`node` 잡**: 지금의 앞부분 그대로다(설치, Turborepo 캐시, `id: turbo` 단계, `pnpm lint`, `report.test.mjs`, 캐시 정리). 통합 시험과 그 앞 의존 빌드를 뺀다. `timeout-minutes: 120`과 그 주석의 2026-12-11 기록은 남긴다(FIXNT ①).
- **`integration` 잡**(새로 만듦): `strategy.fail-fast: false`, `matrix.group: [a, b, c, d]`, `timeout-minutes: 60`. `node`를 기다리지 않는다. 설치 뒤 `actions/cache/restore`로 같은 Turborepo 캐시를 읽기만 한다(저장은 `node`만).
  - 통합 시험마다 지금의 의존 빌드·시험 단계 짝을 주석과 함께 그대로 옮기고, 단계의 `if`는 `${{ !cancelled() && steps.install.outcome == 'success' && matrix.group == '<무리>' }}`다. 앞 시험의 실패가 뒤 시험을 가리지 않는다(CIFIX-3). 실패를 삼키지 않는다.
  - 지금 의존 빌드 단계가 없는 패키지(platform·identity-svc·web)는 앞의 turbo 단계가 만든 dist에 기댔다. 이제 그 단계가 없으므로 빌드 단계를 더한다. bundle·payment-svc·realtime-gw는 자기 dist까지(`...`) 빌드하는 지금 모양을 지킨다. ops-svc·trust-svc·purchase-svc·core-svc처럼 다른 서비스 원본을 상대 경로로 읽는 시험은 그 서비스의 의존 dist도 있어야 한다(CLAUDE.md '의존 선언 밖 상대 경로 가져오기'). 구현 담당은 무리마다 dist를 모두 지운 상태에서 무엇이 필요한지 확인한다.

| 무리 | 통합 시험 | 잰 시간(실행 48685162643) |
| --- | --- | --- |
| a | core-svc · ticket-svc · identity-svc | 668초 |
| b | platform · purchase-svc | 645초 |
| c | ops-svc · ops-rt · trust-reassess · evidence-collector | 약 640초 |
| d | payment-svc · queue-svc · analytics-ingest · bundle · trust-svc · realtime-gw · invariant-checker · admission-ctrl · inv-ingest · inv-forensics · web | 약 705초 |

- **`asvs` 잡**(새로 만듦): `needs: [node, integration]`, `if: ${{ !cancelled() }}`, `continue-on-error: true`. 시험 보고서(`test-report*.json|xml`)를 앞 잡들이 폴더 구조째 산출물로 올리고(`if: ${{ !cancelled() }}`, 이름 `test-reports-<node|무리>`, 보관 1일), 이 잡이 모아 지금의 ASVS 리포트를 낸다. 나눈 뒤에도 요약에 모든 시험이 든다.

## 3. kind(`ci-kind.yml`)

네 잡이 서로 기다리지 않고 저마다 새 클러스터를 띄운다. 러너는 모두 `ubuntu-24.04`, 상한은 60분이다. 디스크 비우기(`sudo rm -rf …`)는 빼고 여유 공간은 `df -h /`로 로그에 남긴다.

| 잡 | 차례 |
| --- | --- |
| `kind` | `up` → `image` → aws-emulator·relay-takeover → observability → probes → diagnose → 산출물 `kind-bat075-measurements` |
| `kind-v0-policy` | `up --v0-only` → `observability`(v0 시험의 관측 네임스페이스 사례) → `v0` → v0-deploy → v0 네임스페이스 삭제 → `kyverno --env demo` → kyverno 시험 → F-02-8 단계(메인 `down` → `f028` → 시험, 단계 상한 30분) → 산출물 `kind-f028-measurements` |
| `kind-gateways` | `up --v0-only` → `gateways` → Playwright 설치 → gateways·queue-cors·gateway-limits·gateway-routes |
| `kind-gateways-auth` | `up --v0-only` → `gateways` → gateway-admission → gateway-admission-fault → `observability` → `telemetry-ingest` → telemetry-ingress → `mesh-netpol` → mesh-netpol |

- 단계의 명령·시험 상한·차례 안 이유 주석은 지금 것을 옮긴다. 시험 단계에는 `if`·`continue-on-error`를 두지 않는다.
- 실패 수집(`if: ${{ failure() }}`)은 지금 한 단계에 모인 줄을 그 무대가 있는 잡으로 나눈다. 지금 남기는 줄은 어느 잡엔가 모두 있다. 잡마다 `cluster.mjs status`와 FailedScheduling은 남긴다.
- 잡마다 `always()` 정리 `cluster.mjs down || true`가 있고, f028 정리는 `kind-v0-policy`의 마지막 단계다.
- 예약·수동 실행과 `workflow_call`, 이슈를 열지 않는 것은 그대로다. 복구 절차 문서(`docs/runbooks/F-09-8-kind-nightly-recovery.md`)의 '같은 차례로 돈다' 설명을 맞춘다.

## 4. reflow(`ci-web.yml`)

- `reflow` 잡에 `strategy.fail-fast: false`, `matrix.browser: [chromium, webkit, firefox]`를 둔다. 시험 단계는 환경 변수로 받은 이름으로 `pnpm run reflow --project "$BROWSER-*"`를 돈다. 산출물 이름은 `reflow-reports-<브라우저>`다.
- 세 브라우저의 프로젝트를 합치면 지금 설정(`playwright.reflow.config.mjs`)의 프로젝트 전부다. 설정 파일은 바꾸지 않는다.

## 5. 시험 계획

| ID | 무엇을 보나 | 파일 |
| --- | --- | --- |
| CIS ① | 통합 시험이 있는 작업 공간 전부가 네 무리 가운데 **정확히 하나**에서 돌고, 단계 조건이 §2대로이며, 시험마다 같은 무리의 앞에 의존 빌드가 있다. 실패를 삼키지 않는다 | 새 `tools/ci/ci-split.test.mjs` |
| CIS ② | `node` 잡에 통합 시험이 없고 turbo·린트·보고 도움 시험이 남아 있다. 캐시 저장은 `node`만 한다 | 같은 파일 |
| CIS ③ | 보고서 산출물이 모든 잡·무리에서 올라가고 `asvs`가 모두 모은다 | 같은 파일 |
| CIS ④ | kind 네 잡이 서로 기다리지 않고, 지금 있는 e2e 파일 16개가 **정확히 한 잡**에서 한 번 돌며, 잡마다 필요한 무대 명령이 시험보다 앞에 있다(§3 표) | 같은 파일 |
| CIS ⑤ | kind 잡마다 실패 수집과 `always()` 정리가 있고, 디스크 비우기가 없다. 나누기 전 실패 수집의 조회가 모두 남아 있다 | 같은 파일 |
| CIS ⑥ | reflow의 브라우저 목록이 설정 파일의 브라우저와 같고, 고르개가 프로젝트를 빠짐도 겹침도 없이 나눈다 | 같은 파일 |

잡 하나를 전제로 한 기존 시험은 **뜻을 지키며** 새 자리에 맞춘다(시험 담당 몫): `ci-node-int-steps.test.mjs`(CIFIX3 ①), `check-workflows.test.mjs`(CF3-03·KE-01·KE-02·F028K ④), `f09-8-t3.test.mjs`(KIND ②·F028K ④), `observability.test.mjs`(V-T56 ⑤ S4), `mesh-policies.test.mjs`(MG-10 V21), `brief.test.mjs`·`web-test-split.test.mjs`·`kind-recovery.test.mjs`(필요할 때만). 차례를 보는 단언은 '같은 잡 안의 차례'로 본다.

## 6. 구현 파일

`.github/workflows/ci-node.yml`·`ci-kind.yml`·`ci-web.yml`, `tools/ci/brief.mjs`(잡 표), `docs/devops.md` §3.1의 세 행, `docs/runbooks/F-09-8-kind-nightly-recovery.md`, `tools/ci/README.md`(필요할 때).

## 7. 확인과 위험

- 로컬: 위 시험, `check-workflows.mjs`, 문서 점검. 무리마다 dist 없이 시작하는 통합 시험과 kind 잡 순서는 로컬에서 돌려 볼 수 있는 것만 돌리고, 못 돌린 것은 여기에 적는다.
- 최종 증거는 푸시 뒤 `develop` CI다. 잡마다 걸린 시간을 여기에 적는다.
- 위험: 앞 단계가 우연히 남긴 것에 기댄 시험이 새 클러스터에서 깨질 수 있다. 그때는 그 전제를 그 잡에 드러내 더한다.

## 실패 확인

구현 전 트리(`b405ef201`)에서 관련 파일만 돌렸다(2026-12-12, 시험 담당 ci-split-test). 실패는 모두 나눈 잡이 아직 없어서 난 단언 실패다.

| 시험 | 구현 전 | 실패 까닭 |
| --- | --- | --- |
| `ci-split.test.mjs` CIS ①~⑥(22개) | 21 실패 · 1 통과 | `integration`·`asvs`·`kind-v0-policy`·`kind-gateways`·`kind-gateways-auth` 잡과 `matrix.browser`가 없다. `node` 잡에 통합 시험이 남아 있다. 통과한 하나(CIS ④ ⓒ `kind`)는 지금 차례를 지키는 시험이다 |
| `ci-node-int-steps.test.mjs` CIFIX3 ① ⓐ~ⓓ | 4 실패 | `integration` 잡이 없다 |
| `f09-8-t3.test.mjs` KIND ②·F028K ④ | 2 실패 · 9 통과 | kind 잡이 넷이 아니다, `kind-v0-policy`가 없다 |
| `check-workflows.test.mjs` CF3-03·F028K ④ | 2 실패(KE-01·KE-02·INF-030은 통과) | `kind-gateways`·`kind-v0-policy`가 없다 |
| `observability.test.mjs` V-T56 ⑤ S4 | 1 실패 · 12 통과 | 수집기 단계가 든 잡의 상한이 60분이 아니다 |
| `brief.test.mjs` F-06-2 RV-05 ① | 1 실패 | `integration` 잡이 없다 |
| `web-test-split.test.mjs` HOT-381 | 1 실패 · 1 통과 | `pnpm run reflow --project "$BROWSER-*"` 단계가 없다 |
| `mesh-policies.test.mjs` MG-10 V21, `ci-node-timeout.test.mjs` FIXNT ①, `brief.test.mjs` 잡 표 | 통과 | 지켜 온 뜻이라 나누기 앞뒤 모두 통과해야 한다 |

- **통과할 수 있다**: 저장소 밖 사본에 이 계획대로 만든 일회용 워크플로에서 위 시험이 모두 통과했다(사본은 지웠다).
- **틀린 구현을 잡는다**: 사본을 일부러 32곳 틀리게 했을 때 31곳을 CIS가 잡았다(시험 빠짐·겹침, 조건, 의존 빌드, 산출물 뿌리, 무대 차례, 실패 수집, 정리, 고르개 등). 못 잡은 하나는 틀린 것이 아니다: `trust-svc` 앞의 `queue-svc` 의존 빌드를 빼도 같은 무리의 `bundle` 빌드가 `@peaket/shuffle`의 dist를 만든다. 새 e2e·새 통합 시험·새 브라우저를 더하고 CI에 안 넣은 경우도 실패했다.
- **지금 빌드 줄을 그대로 옮기면 CIS ① ⓓ가 실패한다**: 무리 d의 `payment-svc` 시험은 `purchase-svc`·`core-svc` 원본을 거쳐 `@peaket/onsale-window`·`@peaket/search-normalize`의 dist를 읽는데, `--filter=@peaket/payment-svc...`만으로는 만들어지지 않는다.

## 리뷰

### 시험 리뷰

시험 리뷰 담당 ci-split-review가 2026-12-12에 시험 커밋 `7c78ab8da`를 봤다. 저장소 밖 사본에 §2~§4대로 일회용 워크플로를 만들어 돌리고, 같은 사본을 일부러 틀리게 한 뒤 다시 돌렸다(사본은 지웠다). Docker와 클러스터는 쓰지 않았다.

**확인한 것**

- 계획대로 만든 워크플로에서 CIS 22개와 고친 기존 시험이 통과한다(`ci-node-int-steps`·`ci-node-timeout`·`web-test-split`·`f09-8-t3`·`check-workflows`·`mesh-policies`·`observability`, 고치지 않은 `kind-recovery`도). `brief.test.mjs`는 돌리지 않고 읽기만 했다. 옳은 구현을 막는 지나친 고정은 찾지 못했다.
- 고친 기존 시험은 뜻을 잃지 않았다. 차례를 보는 단언(CF3-03, V-T56 ⑤ S4, MG-10 V21, KE-01)은 같은 잡 안에서 보고, CIFIX3 ①은 두 잡에서 조건과 실패 삼킴을 보며, FIXNT ①은 `node` 잡만 본다. 상한 115분이 60분으로 바뀐 것은 계획 §3의 값이다.
- kind 네 잡의 무대: e2e 파일과 `cluster.mjs`를 하나씩 읽어, §3 표에 없는데 앞 단계가 우연히 남긴 것에 기대는 시험을 찾지 못했다. 아래 '구현 담당 주의'에 근거를 적었다.
- §2 표의 무리별 시간은 실행 48685162643의 단계 시간을 더한 값과 맞는다(a 668초, b 645초, c 632초, d 696초). 의존 빌드 시간은 들어 있지 않다.

| 번호 | 심각도 | 지적과 근거 | 바라는 고침 |
| --- | --- | --- | --- |
| RV-01 | 중간 | `integration` 잡에 `matrix.exclude: [{ group: d }]`를 넣어도 시험이 모두 통과했다. 그러면 무리 d의 시험 11개가 조용히 빠진다. CIS ⑥은 reflow의 `matrix`에 다른 축·제외가 없는지 보는데 CIS ①은 보지 않는다 | CIS ① ⓐ에 `Object.keys(strategy.matrix)`가 `['group']`인지 보는 단언 하나를 더한다 |
| RV-02 | 중간 | `node` 잡의 `id: turbo` 단계에 `continue-on-error: true`나 `set +e`를 넣어도 통과했다. 그러면 단위 시험·타입 검사·빌드 실패가 초록으로 끝난다. CIS ② ⓐ는 린트·보고 도움 시험에만 `swallows`를 본다. 나누기 전부터 있던 구멍이다 | CIS ② ⓐ에서 turbo 단계에도 `swallows`와 `if` 없음을 본다 |
| RV-03 | 중간 | `platform` 앞의 빌드를 `--filter=@peaket/platform^...`(의존만)로 적어도 통과했다. 실제로는 `packages/platform/test-int`의 `shutdown-child.mjs`·`st18-child.mjs`·`batch-worker-child.mjs`가 `../dist/index.js`·`../dist/stream-worker.js`를 읽으므로 자기 dist가 있어야 한다. CI에서는 빨강으로 드러난다(조용히 빠지지는 않는다) | `NEEDS_OWN_DIST`에 `@peaket/platform`을 더한다 |
| RV-04 | 중간 | CIS ① ⓓ는 글자 그대로 적은 `import('…')`만 따라간다. `import(new URL('…').href)`처럼 계산한 경로는 보지 못한다. 실제 빈틈은 하나다: `invariant-checker`의 `payment-migrated.int.test.ts`가 `payment-svc/scripts/migrate.mjs`를 거쳐 `@peaket/platform`의 dist를 읽는데, 이 패키지의 작업 공간 의존은 `config`뿐이다. 무리 d의 맨 앞에 두고 지금 빌드 줄만 옮겨도 시험은 통과했다. 나머지 서비스의 계산한 경로도 손으로 따라가 봤고, 자기 의존 밖의 dist는 없었다 | 구현이 빌드 줄에 `@peaket/platform`을 드러내 더한다. 시험에는 이 쌍을 손 목록으로 적는다 |
| RV-05 | 낮음 | reflow 잡에 `if: false`를 넣어도 통과했다. kind의 e2e 줄을 `if …; then … fi` 안에 넣어 돌지 않게 해도 통과했다. 줄 글자만 견주기 때문이다 | CIS ⑥에 잡 조건 없음을 더한다. kind는 구현이 새 셸 조건을 만들지 않는다 |
| RV-06 | 낮음 | `node` 잡의 캐시 정리 단계(`find .turbo/cache … -delete`)를 지워도 통과했다. 계획 §2는 남기라고 한다 | 구현이 남긴다. 시험은 더하지 않아도 된다 |
| RV-07 | 낮음 | 계획 §6에 빠진 글이 있다: 복구 절차 §7의 '약 115분 상한'과 `brief.mjs`의 `node / node` 설명('서비스 통합 시험') | 구현이 함께 고친다 |

RV-01~RV-05의 시험 고침은 시험 담당이 원하면 한 줄씩 더한다. 더하지 않아도 아래 주의를 지키면 이 묶음의 구현에서는 생기지 않는 결함이라 고정을 막지 않는다.

**구현 담당 주의**

1. **통합 시험의 의존 빌드**. 지금 줄을 그대로 옮기고 아래 여섯만 더하거나 바꾼다. 각 빌드는 같은 무리에서 그 시험 바로 앞에 둔다.
   - `platform`: `--filter=@peaket/platform`(자기 dist까지, `^...` 아님)
   - `identity-svc`: `--filter=@peaket/identity-svc^...`
   - `web`: `--filter=@peaket/web^...`. `...`로 적으면 Next 운영 빌드까지 돈다
   - `payment-svc`: 지금 줄에 `--filter=@peaket/onsale-window --filter=@peaket/search-normalize`
   - `trust-svc`: 지금 줄에 `--filter=@peaket/queue-svc^...`(`@peaket/shuffle`)
   - `invariant-checker`: 지금 줄에 `--filter=@peaket/platform`(RV-04)
2. **하지 않는 것**: `matrix`에 `group`·`browser` 밖의 축이나 `exclude`·`include`, turbo 단계의 `continue-on-error`·`set +e`·`|| true`, reflow 잡의 `if`, e2e 줄을 감싸는 새 셸 조건. `invariant-checker` 단계의 `PEAKET_START_FILES_PREBUILT`는 `bundle` 시험만 읽는 값이지만 이 묶음에서는 지금 모양대로 옮긴다.
3. **`node` 잡의 차례**: 린트 → 보고 도움 시험 → 보고서 올리기 → 캐시 정리. 캐시 정리(`if: always()`)를 보고서 앞에 두면 CIFIX3 ① ⓑ가 실패한다.
4. **산출물**: 올릴 경로는 저장소 뿌리부터 폴더가 남게 `**/test-report*.json`·`**/test-report*.xml`·`!**/node_modules/**`로 적고, `asvs`는 `pattern: test-reports-*`·`merge-multiple: true`로 뿌리에 푼다. `asvs-report.mjs`는 Node 기본 모듈과 저장소 파일만 쓰므로 `pnpm install`이 필요 없다. 이 잡은 막지 않으므로 첫 실행에서 작업 요약에 통합 시험 행이 있는지 눈으로 본다. 내려받기 액션은 저장소가 이미 고정해 쓰는 판(`actions/download-artifact` v7.0.0)을 쓴다.
5. **kind 잡마다 더할 단계**(§3 표가 전부다. 더 필요한 무대는 찾지 못했다)
   - `kind`: 지금 앞부분 그대로다. `observability` 무대는 `observability.e2e.mjs`가 스스로 올린다.
   - `kind-v0-policy`: v0는 `up --v0-only`가 올린 PostgreSQL만 있으면 되고 Valkey·이미지·metrics-server는 `cluster.mjs v0`가 올린다. `observability`를 빼면 v0의 관리 포트 사례가 알림만 찍고 조용히 건너뛰므로 v0 시험 앞에 꼭 둔다. Kyverno 시험이 쓰는 `queue` 네임스페이스는 전에는 `mesh-netpol`이 남겼지만, 없으면 시험이 만들고 지운다. 노드 라벨(`peaket.io/pool=ops`)과 우선순위 클래스는 `cluster.mjs kyverno`가 단다. `example`·`kafka` 네임스페이스 삭제 단계는 필요 없다.
   - `kind-gateways`: `gateways`의 정의는 모두 `envoy-gateway-system`에 들어가 `observability` 네임스페이스가 없어도 된다. Playwright 설치(`tools/web-checks`)는 `queue-cors` 때문에 이 잡에만 필요하다.
   - `kind-gateways-auth`: 입장 시험은 `gateways`가 쓰는 접속 정보 파일과 kind 노드 시계만 쓴다. `telemetry-ingest`는 `observability`(네임스페이스·Prometheus)와 `gw-fan`이 없으면 던진다. 전에는 앞의 `observability.e2e.mjs`가 올려 주던 것이다. `mesh-netpol`의 Node 이미지는 없으면 스스로 싣고 네임스페이스도 스스로 만든다.
6. **실패 수집**: 메인 클러스터를 보는 수집은 F-02-8 단계 **앞**에 둔다. 그 단계가 메인 클러스터를 내리기 때문이다. f028 수집은 그 뒤에 따로 둔다. `kind` 잡의 첫 `failure()` 단계에 진단 조회가 모두 있어야 한다(KE-02·KIND ②가 첫 단계만 본다). 주석에도 `port-forward`라는 글자를 쓰지 않는다(CF3-03).
7. **지시서 잡 표**(`brief.mjs`): `JOBS`에 새 잡 다섯(`node / integration`·`node / asvs`·`kind / kind-v0-policy`·`kind / kind-gateways`·`kind / kind-gateways-auth`)을 더하고 `node / node`의 설명에서 통합 시험을 옮긴다. 경로별 잡 목록은 `brief.test.mjs`가 지금 값으로 고정하므로 건드리지 않는다.
8. **복구 절차**: `kind-recovery.test.mjs`가 한 클러스터에서 차례로 도는 명령과 네임스페이스 삭제 줄을 요구한다. 명령은 그대로 두고 설명만 '잡마다 새 클러스터'로 고친다.

**러너 자원과 시간**(실행 48685162643의 로그로 어림)

- 디스크: 비운 뒤 145GB 가운데 42GB를 쓰고 104GB가 남았다. 비우지 않았을 때의 값은 로그에 없다. 잡마다 올리는 이미지가 줄어 모자랄 까닭은 찾지 못했지만, 첫 실행의 `df -h /` 줄로 확인한다.
- 시간 [가정]: `kind` 약 19분, `kind-v0-policy` 약 13분, `kind-gateways` 약 19분, `kind-gateways-auth` 약 15분이다. `kind-v0-policy`는 f028 단계가 상한 30분을 다 써도 60분 안이다.
- CPU: `kind-v0-policy`에서 v0 네임스페이스 삭제를 기다리지 않고 Kyverno를 올린다. v0 파드가 자리를 비우는 동안 Kyverno 파드가 잠시 대기할 수 있으나 설치가 10분까지 기다린다.

**확인하지 못한 것**: 나눈 잡의 실제 실행(새 kind 클러스터, dist가 전혀 없는 상태의 통합 시험), 산출물 올리기·받기의 실제 폴더 모양, 디스크를 비우지 않은 여유 공간. 푸시 뒤 첫 `develop` CI에서 본다.

판정: 높음 0, 중간 4, 낮음 3. 시험을 고정한다.

## 구현 결과

구현 담당 ci-split-impl이 2026-12-12에 §2~§4·§6과 '구현 담당 주의'대로 고쳤다. 시험 파일은 고치지 않았다.

| 확인 | 결과 |
| --- | --- |
| §5의 시험 파일 10개(`ci-split`·`ci-node-int-steps`·`ci-node-timeout`·`f09-8-t3`·`check-workflows`·`mesh-policies`·`brief`·`web-test-split`·`observability`·`kind-recovery`) | 168개 가운데 167 통과 · 0 실패 · 1 건너뜀(`check-workflows`) |
| `check-workflows.mjs` | 통과(워크플로 26개) |
| `check_all.py` | 오류 0(경고 23은 모두 이 묶음과 상관없는 파일) |
| 나누기 앞뒤의 `run` 줄 견주기 | 사라진 시험·실패 수집 줄 0. 없앤 것은 디스크 비우기(`sudo rm -rf …`)와 v0 앞의 `example`·`kafka` 네임스페이스 삭제 둘이다. 바뀐 꼴로 남은 것은 필터를 더한 의존 빌드 셋(payment-svc·trust-svc·invariant-checker)과 `pnpm run reflow`다 |
| 무리별 의존 빌드(`turbo run build --dry=json`) | 20개 모두 필요한 dist를 만든다. `web^...`는 Next 운영 빌드를 부르지 않는다. 계산한 경로로 가져오는 원본(웹·스캐너 흐름 모듈, ops-svc가 띄우는 서비스)도 따라가 봤고 목록 밖의 dist는 없었다 |

- **주의 4와 다르게 한 것**: 보고서는 `**/test-report*` 글롭으로 바로 올리지 않고, 나누기 전 ASVS 단계와 같은 `find`로 `ci-reports/`에 폴더 구조째 모아 올린다. 올리기 액션은 글롭을 풀 때 폴더를 링크까지 따라가며 훑는데, 제외 줄은 결과만 거르고 `node_modules`로 들어가는 것을 막지 않는다고 알고 있어서다(액션 원본으로 확인하지는 않았다). CIS ③ ⓐ가 허용하는 꼴이다.
- **돌리지 못한 것**: 통합 시험(Docker)과 kind 잡의 무대 순서. 다른 세션과 겹칠 수 있어 이 PC에서 돌리지 않았다. 산출물 올리기·받기와 reflow 고르개도 실제 실행은 CI가 처음이다.
- **첫 CI에서 눈으로 볼 것**: `node / asvs` 작업 요약에 통합 시험 행이 있는지, kind 잡마다 `df -h /`의 여유, 잡마다 걸린 시간(무리끼리 두 배 넘게 벌어지는지), reflow 세 잡의 시험 수 합이 나누기 전 921개인지.

## 첫 실행 결과

실행 48926933101에서 잰 값이다. 전체는 19.5분이 걸렸다.

| 잡 | 걸린 시간 |
| --- | --- |
| kind 네 잡 | `kind-gateways` 18.8분, `kind` 17.2분, `kind-gateways-auth` 15.1분, `kind-v0-policy` 11.3분 |
| `integration` 네 무리 | a 11.2분, b 11.7분, c 9.4분, d 11.2분. d는 analytics-ingest 시험의 흔들림으로 실패했고, 다시 돌려 12.6분에 통과했다 |
| `reflow` 세 잡 | chromium 7.5분, webkit 10.8분, firefox 8.2분 |

- reflow 세 잡의 시험 수를 더하면 921개로 나누기 전과 같다.
- 디스크는 비우지 않고도 85GB가 남았다. 디스크 비우기 단계를 되살릴 까닭이 없다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ci-split-plan | claude-opus-5-5 | 2026-12-12T11:21+09:00 | 2026-12-12T11:41+09:00 |
| test | ci-split-test | claude-opus-5-5 | 2026-12-12T11:44+09:00 | 2026-12-12T12:16+09:00 |
| review | ci-split-review | claude-opus-5-5 | 2026-12-12T12:17+09:00 | 2026-12-12T12:32+09:00 |
| impl | ci-split-impl | claude-opus-5-5 | 2026-12-12T12:33+09:00 | 2026-12-12T12:40+09:00 |

- 뒤 역할(test·review·impl)은 자기 작업 때 이 표에 자기 줄을 더한다.

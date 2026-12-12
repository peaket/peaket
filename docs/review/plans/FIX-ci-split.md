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

시험 리뷰 담당이 적는다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ci-split-plan | claude-opus-5-5 | 2026-12-12T11:21+09:00 | 2026-12-12T11:41+09:00 |
| test | ci-split-test | claude-opus-5-5 | 2026-12-12T11:44+09:00 | 2026-12-12T12:16+09:00 |

- 뒤 역할(test·review·impl)은 자기 작업 때 이 표에 자기 줄을 더한다.

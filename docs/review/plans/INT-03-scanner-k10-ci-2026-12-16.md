# 작업 계획: INT-03-scanner-k10-ci-2026-12-16 — scanner-k10·scanner-t1 시험을 tools/web-checks test와 ci-web에 잇는다

- **묶음**: `INT-03-scanner-k10-ci-2026-12-16`(갈래 6 정리 목록 INT-03, 2026-12-14 통합 R-1033). B급 코드 묶음이고 시험 먼저 차례다(계획 → 시험 → 시험 리뷰 → 구현, ADR-0372). `Batch-Grade`는 달지 않는다.
- **가지**: `feature/lane12-INT-03-2026-12-16`, 기준 `origin/develop` `2077e8be1`. push하지 않는다.
- **정본·근거**: `docs/lanes/lane6-cleanup.md`의 INT-03 줄, `tools/web-checks/package.json`, `tools/web-checks/README.md`, `.github/workflows/ci-web.yml`, `tools/web-checks/playwright.scanner-t1.config.mjs`, `tools/web-checks/playwright.scanner-k10.config.mjs`, `docs/devops.md` §3.1 ci-web.yml 행, `tools/ci/brief.mjs`·`tools/ci/brief.test.mjs`·`tools/ci/check-workflows.mjs`·`tools/ci/web-test-split.test.mjs`.
- **말 풀이**: **node 시험**은 `node --test`로 도는 순수 함수·파일 계약 시험이다. **Playwright 시험**은 실제 브라우저를 띄워 페이지 동작을 본다. `scanner-t1`은 제품 스캐너 앱을 빌드하지 않고 빈 페이지에 대역 API 라우트만 걸어 `PUT /v1/scanner/queue-reports/{eventId}` 경로를 보는 Playwright 시험이다.

## 확인한 빠진 연결

1. `tools/web-checks/scanner-k10/`에는 `*.test.mjs` 넷(`k10-contract`·`k10-lib`·`k10-schedule`·`queue-reports-field`)이 있고 `test()`가 모두 **51개**다. `tools/web-checks`에서 `node --test "scanner-k10/*.test.mjs"`를 직접 돌리면 51/51 통과한다(169ms, 브라우저·Docker 없음).
2. 그러나 `tools/web-checks/package.json`의 `test` 스크립트는 `seed-css`·`lib`·`seatmap`·`seats`·`budgets`·`static`·`reflow`·`console-baseline`만 골라 `scanner-k10`은 빠져 있다. 그래서 `pnpm test`는 다른 200개만 돌리고 이 51개는 돌지 않는다.
3. CI에서 `tools/web-checks`의 `pnpm test`를 부르는 곳은 `.github/workflows/ci-web.yml`의 `visual` 잡 한 곳이다(Playwright 컨테이너, `tools/web-checks` 설치 뒤 `pnpm test` → `pnpm run visual`). `scanner-k10`을 `test` 스크립트에 넣으면 새 잡 없이 이 경로로 돈다.
4. `scanner-t1`은 `tools/web-checks/package.json`의 스크립트와 `playwright.scanner-t1.config.mjs`, 본체 `scanner-k10/queue-reports.spec.mjs`(시험 3개)가 모두 있지만 CI 어느 잡도 `pnpm run scanner-t1`을 부르지 않는다. 설정 주석과 파일 머리에 적힌 대로 제품 스캐너 빌드·웹서버가 필요 없고, 빈 페이지에 대역 API 라우트를 걸어 fetch만 본다. `playwright.scanner-k10.config.mjs`는 `K10_MEASURE=1` 측정 창 전용이라 평소 CI 대상이 아니다.
5. `ci-web.yml`에 잡을 새로 더하면 `tools/ci/brief.test.mjs`가 ci-web.yml 잡 이름 목록과 `brief.mjs` 안내 글을 맞춰 보므로 `brief.mjs`까지 고쳐야 한다. `visual` 잡의 기존 `pnpm test` 경로와 같은 컨테이너에 `scanner-t1` 단계를 더하면 새 잡·`brief.mjs` 변경 없이 기존 구조를 지킨다. `changes.mjs`의 `web` 범위는 이미 `tools/web-checks/`와 `.github/workflows/ci-web.yml`을 포함한다.

## 목표

1. `tools/web-checks`의 `test` 스크립트가 `scanner-k10/*.test.mjs`(51개)를 함께 돌린다.
2. `.github/workflows/ci-web.yml`의 `visual` 잡이 같은 Playwright 컨테이너·같은 `tools/web-checks` 설치 뒤 `pnpm run scanner-t1`을 돌린다. 제품 스캐너 빌드나 웹서버를 더하지 않고, `if:`·`continue-on-error`로 건너뛰거나 실패를 삼키지 않는다.
3. 위 두 연결이 다시 빠지면 `tools/ci`의 node 시험(`node --test "tools/ci/*.test.mjs"`, tools-check 잡)이 브라우저·Docker 없이 실패한다.

## 비목표

- `scanner-k10` 시험 내용·`k10-lib.mjs`·`fixture.mjs`·`k10-measure.spec.mjs`의 측정 하네스와 단언을 바꾸지 않는다.
- `scanner-t1` 본체·설정·대역 API 계약을 바꾸지 않는다. 10분 K10 측정(`playwright.scanner-k10.config.mjs`, `K10_MEASURE=1`)을 CI에 넣지 않는다.
- `tools/web-checks`의 다른 스크립트·시험, `brief.mjs`·`changes.mjs`, 새 CI 잡을 만들지 않는다.
- `docs/PROGRESS.md`·`docs/progress-archive.md`·`docs/review/consistency-review.md`·`docs/00-summary.md` 같은 기록 문서는 건드리지 않는다(기록 담당 몫).
- `docs/lanes/lane6-cleanup.md`의 INT-03 줄 닫힘 표시는 코드 묶음에 `Role: doc`을 섞으면 문서 묶음으로 판정되므로 별도 문서 묶음(`INT-03-scanner-k10-ci-doc-2026-12-16`)으로 처리한다.

## 고칠 방향

- `tools/web-checks/package.json`: `scripts.test`의 `node --test` 인자 목록에 `"scanner-k10/*.test.mjs"`를 더한다. 다른 글자는 바꾸지 않는다.
- `.github/workflows/ci-web.yml`: `visual` 잡의 `pnpm test`(working-directory `tools/web-checks`) 바로 뒤, `pnpm run visual` 앞에 단계를 더한다.
  - `run: pnpm run scanner-t1`
  - `working-directory: tools/web-checks`
  - `env: HOME: /root`(Playwright 컨테이너의 root 브라우저 실행, 기존 `visual` 단계와 같음)
  - 잡 주석의 설명에 `scanner-t1`이 제품 빌드 없이 도는 대역 API 시험이라는 한 줄을 더한다.
- `tools/ci/web-checks-ci.test.mjs`(새 시험 파일, `node:test`, `yaml` 해석): 아래 세 시험을 둔다.

| 시험 | 파일 | 단언 |
| --- | --- | --- |
| `INT-03 ①` | `tools/ci/web-checks-ci.test.mjs` | `tools/web-checks/package.json`의 `test` 스크립트가 `scanner-k10/*.test.mjs`를 인자로 포함하고, `scanner-k10`에 `*.test.mjs` 파일이 있다. |
| `INT-03 ②` | 같은 파일 | `ci-web.yml`에 Playwright 컨테이너 잡이 있고, 그 잡이 `tools/web-checks`에서 `pnpm install --frozen-lockfile` 뒤 `pnpm test`와 `pnpm run scanner-t1`을 모두 실행한다. 두 단계는 `if:`·`continue-on-error`가 없고, 그 잡은 제품 스캐너 빌드(`seed-css/build.mjs scanner`, `--filter @peaket/scanner` build)를 하지 않으며 scanner-t1 단계는 `HOME: /root`를 준다. |
| `INT-03 ③` | 같은 파일 | `playwright.scanner-t1.config.mjs`를 설정 대역으로 불러 `testMatch`가 `scanner-k10/queue-reports.spec.mjs`만 고르고 `webServer`가 없음을 보고, `tools/web-checks`의 `scanner-t1` 스크립트가 이 설정 파일을 부른다. |

## 지켜야 할 단언

- `scanner-k10/*.test.mjs` 51개는 그대로 통과한다(직접 실행과 `tools/web-checks` `pnpm test` 편입 뒤 둘 다).
- `tools/web-checks`의 기존 `pnpm test` 200개가 계속 통과한다(합계 251개 기대).
- `scanner-t1`은 브라우저 Chromium 하나로 브라우저 설치 없이 도는 기존 설정을 쓴다. 설정에 `webServer`을 더하거나 제품 앱을 띄우지 않는다.
- `ci-web.yml`은 `tools/ci/check-workflows.mjs`의 모든 규칙(체크아웃 `persist-credentials: false`, 잡 `timeout-minutes`, 액션 SHA 고정 등)을 통과한다.
- `tools/ci/brief.test.mjs`·`tools/ci/web-test-split.test.mjs`·`tools/ci/ci-split.test.mjs`(CIS ⑥)가 ci-web.yml 변경 뒤에도 통과한다. 새 잡을 만들지 않으므로 `brief.mjs` 잡 표·안내 글은 바꾸지 않는다.

## 게이트

- 시험 먼저 실패 확인: `node --test tools/ci/web-checks-ci.test.mjs`(구현 전 ①·② 실패, ③ 통과 예상).
- `corepack pnpm test`(tools/web-checks): 기존 200개 + scanner-k10 51개 = 251개 통과.
- `node --test "scanner-k10/*.test.mjs"`(tools/web-checks): 51개 통과.
- `corepack pnpm run scanner-t1`(tools/web-checks): Playwright Chromium 시험 3개 통과(로컬 브라우저 있을 때. Docker 아님).
- `node tools/ci/check-workflows.mjs` 및 `node --test tools/ci/check-workflows.test.mjs tools/ci/web-test-split.test.mjs tools/ci/ci-split.test.mjs tools/ci/brief.test.mjs`.
- `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`(커밋 뒤).
- `python -X utf8 tools/doc-check/check_all.py`(문서 변경이 있을 때).
- Docker가 필요한 검증은 하지 않는다.

## 차례

1. plan 커밋: 이 계획 파일.
2. test 커밋: `tools/ci/web-checks-ci.test.mjs`와 계획 `## 실패 확인`·`## 담당 표` 시험 줄.
3. review 커밋: 계획 `## 리뷰`와 `## 담당 표` 리뷰 줄(시험 리뷰·고정).
4. impl 커밋: `tools/web-checks/package.json`·`.github/workflows/ci-web.yml`과 계획 `## 시험 결과`·`## 담당 표` 구현 줄. 시험 파일은 고치지 않는다.
5. 문서 묶음(`INT-03-scanner-k10-ci-doc-2026-12-16`): 별도 계획·`Role: doc`·리뷰로 `docs/lanes/lane6-cleanup.md` INT-03 줄을 닫힘으로 적는다.

## 실패 확인

시험 담당(2026-12-16, 가지 `feature/lane12-INT-03-2026-12-16`)이 구현 전 트리에서 `node --test tools/ci/web-checks-ci.test.mjs`를 돌렸다. 시험 3개 가운데 **1개 통과·2개 실패**다.

- `INT-03 ①` 실패: `tools/web-checks/package.json`의 `test` 스크립트에 `scanner-k10/*.test.mjs`가 없다. 현재 스크립트는 `node --test "seed-css/*.test.mjs" "lib/*.test.mjs" "seatmap/*.test.mjs" "seats/*.test.mjs" "budgets/*.test.mjs" "static/*.test.mjs" "reflow/*.test.mjs" "console-baseline/*.test.mjs"`이다.
- `INT-03 ②` 실패: `ci-web.yml`에 `tools/web-checks`에서 `pnpm run scanner-t1`을 도는 잡이 없다(`pnpm test`를 도는 `visual` 잡은 있다).
- `INT-03 ③` 통과: `scanner-t1` 스크립트와 `playwright.scanner-t1.config.mjs`의 `testMatch`·`webServer` 없음은 이미 갖춰져 있다(배선 전 지킴 시험).

배선과 별개로 시험 자체는 건강하다: `tools/web-checks`에서 `node --test "scanner-k10/*.test.mjs"`가 **51개 모두 통과**(169ms, 브라우저·Docker 없음), `corepack pnpm run scanner-t1`이 **3개 모두 통과**(2.0s, 로컬 Chromium).

## 리뷰

### 시험 리뷰

- **판정: 시험 고정.** 시험 커밋 `4b26b3cfd`의 `tools/ci/web-checks-ci.test.mjs`와 계획 파일을 `tools/web-checks/package.json`, `.github/workflows/ci-web.yml`, `playwright.scanner-t1.config.mjs`, `docs/devops.md` §3.1 ci-web.yml 행, `tools/ci/brief.test.mjs`·`tools/ci/web-test-split.test.mjs`와 대조했다. 시험 파일은 고치지 않는다.
- **단언 확인**:
  - `INT-03 ①`은 `test` 스크립트가 `node --test`로 시작하는지와 인자 토큰에 `scanner-k10/*.test.mjs`가 있는지 본다. 따옴표 유무를 가리지 않고, `scanner-k10`에 `*.test.mjs` 파일이 하나 이상 있는지 확인해 빈 디렉터리 거짓 통과를 막는다.
  - `INT-03 ②`는 `ci-web.yml`을 YAML로 해석해 `tools/web-checks`에서 `pnpm test`와 `pnpm run scanner-t1`을 함께 도는 잡을 찾는다. 판을 고정한 Playwright 컨테이너인지, `pnpm install --frozen-lockfile`이 두 단계보다 앞인지, 두 단계에 `if:`·`continue-on-error`가 없는지, `scanner-t1` 단계에 `HOME: /root`가 있는지, 그 잡이 `scanner-t1` 전에 `seed-css/build.mjs scanner`나 `--filter @peaket/scanner` 빌드를 하지 않는지 본다. 계획의 '새 잡 없이 `visual` 잡의 기존 경로 재사용, 제품 빌드 없음'과 맞다.
  - `INT-03 ③`은 설정을 `@playwright/test` 대역으로 불러 `testMatch`가 `scanner-k10/queue-reports.spec.mjs`만 고르고 `webServer`가 없음을 본다. `scanner-t1` 스크립트가 그 설정을 가리키고 시험 파일이 있는지도 확인한다. 이미 있던 동작이라 구현 전에도 통과하며, 앞으로 제품 서버·측정 실행이 섞이는 것을 막는 지킴 시험이다.
  - 구현 전 실행 결과는 `## 실패 확인`에 적힌 대로 ①·② 실패, ③ 통과다. 0개 통과로 지나가는 시험이 없고, 노드 시험 수·파일 위치를 실제 저장소에서 읽는다.
- **안티패턴 없음**: 건너뛰기·`only`·고정 대기·업무 로직 모킹이 없다. 브라우저·Docker 없이 돌고, ③의 설정 로딩은 설정 객체만 읽는 대역이며 제품 동작을 바꾸지 않는다.
- **남은 위험**: `visual` 잡 안에서 `pnpm test` 다음, `pnpm run visual` 앞에 `scanner-t1`을 두는 순서가 구현에서 지켜져야 한다. 시각 회귀보다 뒤에 두면 시각 회귀 실패가 scanner-t1 결과를 가린다. 구현 커밋에서 단계 차례를 확인한다. `brief.test.mjs`는 ci-web.yml 잡 이름 목록을 보므로 새 잡을 만들지 않는 구현이어야 통과한다.

## 시험 결과

구현 담당(2026-12-16, 가지 `feature/lane12-INT-03-2026-12-16`)이 고정된 시험을 통과시키고 확인한 결과다. 시험 파일은 고치지 않았다.

- 바꾼 구현: `tools/web-checks/package.json`의 `test` 스크립트에 `"scanner-k10/*.test.mjs"`를 더했고, `.github/workflows/ci-web.yml`의 `visual` 잡에서 `pnpm test` 바로 뒤·`pnpm run visual` 앞에 `pnpm run scanner-t1`(working-directory `tools/web-checks`, `HOME: /root`) 단계와 주석을 더했다. 새 CI 잡·제품 스캐너 빌드·웹서버는 없다.
- `node --test tools/ci/web-checks-ci.test.mjs`: 3/3 통과(INT-03 ①~③).
- `corepack pnpm test`(tools/web-checks): 251/251 통과(기존 200 + `scanner-k10` 51, 3.3s).
- `corepack pnpm run scanner-t1`(tools/web-checks): Playwright Chromium 시험 3/3 통과(3.0s, 로컬 브라우저, Docker 없음).
- `node tools/ci/check-workflows.mjs`: 워크플로 27개 통과.
- `node --test tools/ci/check-workflows.test.mjs tools/ci/web-test-split.test.mjs tools/ci/brief.test.mjs tools/ci/ci-split.test.mjs`: 116개 가운데 115 통과·1 건너뜀(CI 전용 확인), 실패 0.
- `python -X utf8 tools/doc-check/check_all.py`: 오류 0, 경고 23(기존 경로·API·mermaid 경고), 통과.
- Docker가 필요한 검증은 하지 않았다(이 배선 시험은 Docker·브라우저 없이 돈다. `scanner-t1`은 로컬 설치 Chromium으로 실행).

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | int03-scanner-k10-20261216-plan | deepseek-v4.1-flash | 2026-12-16T04:27:42+09:00 | 2026-12-16T04:31:00+09:00 |
| test | int03-scanner-k10-20261216-test | deepseek-v4.1-flash | 2026-12-16T04:31:00+09:00 | 2026-12-16T04:31:52+09:00 |
| review | int03-scanner-k10-20261216-review | deepseek-v4.1-flash | 2026-12-16T04:32:00+09:00 | 2026-12-16T04:34:00+09:00 |
| impl | int03-scanner-k10-20261216-impl | deepseek-v4.1-flash | 2026-12-16T04:34:00+09:00 | 2026-12-16T04:39:00+09:00 |

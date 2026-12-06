# CIFIX-web-code-2026-12-06 계획 — web 검사 설정 가드 시험과 scanner-enroll·visual 고침

- **무엇**: PR #95가 처음 돌린 웹 검사에서 드러난 두 기준선 실패를 고친다. ① WebKit `scanner-enroll`이 서비스 워커가 `page.route` 대역을 가로채 2건 실패한다. ② `web / visual` 잡이 `pnpm test` 안의 `console-commands/stage-demo.test.mjs`가 요구하는 `services/ops-svc/dist`를 빌드하지 않아 스크린샷 전에 멈춘다. 이 계획은 설정을 바꾸는 **B등급 코드 묶음**이고, 같은 회귀를 잡는 가드 시험을 먼저 쓴다.
- **등급·종류**: B등급 코드 묶음. 계획 → 시험 → 시험 리뷰 → 구현 → 기록 순서다. 제품 코드·SQL·워크플로는 바꾸지 않는다.
- **원천**: `docs/review/plans/CIFIX-web-2026-12-06.md` 진단, CI PR #95 `web / scanner-enroll`·`web / visual`(2026-12-06), `docs/features/offline-gate.md` §6.1 O-T37 ①.

## 1. 정본 근거

| 무엇 | 정본 | 이 계획이 쓰는 부분 |
| --- | --- | --- |
| 판정 | `docs/features/offline-gate.md` §6.1 | O-T37 ① 기기 등록 화면 진입·코드 표시·410 만료 안내 |
| 시험 환경 | `tools/web-checks/playwright.scanner-enroll.config.mjs` | 세 브라우저, `page.route`로 scanner-api 대역 |
| 시각 회귀 | `tools/web-checks/playwright.visual.config.mjs`, `.github/workflows/ci-web.yml` visual 잡 | `pnpm test` 뒤 `pnpm run visual` |
| CI 정책 | `docs/architecture.md` §8.6, ADR-0169 | 워크플로 변경은 별도 PR |

## 2. 범위

### 2.1 하는 것

- `tools/web-checks/playwright.scanner-enroll.config.mjs`의 `use`에 `serviceWorkers: 'block'`을 더한다.
- `tools/web-checks/package.json`의 `test`에서 `console-commands/*.test.mjs`를 빼고 `test:console-commands`를 따로 둔다.
- `tools/web-checks/lib/cifix-web-code.test.mjs`(새 파일)로 두 설정이 되돌아가지 않게 막는다.
  - scanner-enroll 설정에 `serviceWorkers: 'block'`이 있다.
  - `test` 스크립트에 `console-commands/*.test.mjs`가 없고 `test:console-commands`에 있다.

### 2.2 빼는 것과 까닭

- **제품 서비스 워커 코드**: 스캐너 앱의 워커는 오프라인 입장의 제품 기능이다. 이 시험은 `page.route` 대역을 쓰므로 환경에서만 끈다.
- **워크플로 변경**: `.github/workflows/ci-web.yml`에 ops-svc 빌드 + `test:console-commands` 단계를 넣는 일은 워크플로 전용 후속 PR로 분리한다(ADR-0169). 그 전까지 stage-demo 2건은 CI에서 돌지 않는다는 공백을 계획에 남긴다.
- **visual 기준 이미지**: 이 고침은 visual 잡이 스크린샷 단계에 도달하게만 한다. 실제 기준 이미지 차이는 CI가 따로 판정한다.

## 3. 시험 목록

| 시험 | 단언 |
| --- | --- |
| `CIFIX-WEB-01 scanner-enroll 설정은 서비스 워커를 막는다` | `playwright.scanner-enroll.config.mjs`의 `use`에 `serviceWorkers: 'block'`이 있다 |
| `CIFIX-WEB-02 visual 잡의 기본 test는 console-commands를 돌리지 않는다` | `package.json`의 `scripts.test`에 `console-commands/*.test.mjs`가 없고 `scripts['test:console-commands']`에 있다 |

시험은 `tools/web-checks`의 기존 `test` 글롭(`lib/*.test.mjs`)에 들어간다. 기준 트리에서는 두 설정이 없어 2건 실패해야 한다.

## 4. 실행·게이트

```bash
cd tools/web-checks
corepack pnpm install --frozen-lockfile
corepack pnpm test                 # 새 가드 시험 포함
corepack pnpm exec playwright test -c playwright.scanner-enroll.config.mjs  # 9/9
```

- `python -I -X utf8 tools/doc-check/check_all.py` 오류 0.
- `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`: 계획 < 시험 < 시험 리뷰 < 구현.
- 제품 코드·워크플로 변경 0.
- visual Playwright는 Linux 컨테이너 전용이라 이 PC에서 돌리지 않는다. CI가 확인한다.

## 5. 실패 확인(시험 담당)

- 기준 트리에서 새 가드 시험 2건이 `serviceWorkers`·`test:console-commands` 부재로 실패하는 것을 확인한다.
- 기준 트리 `corepack pnpm test`는 `console-commands/stage-demo.test.mjs` 2건이 ops-svc dist 부재로 실패한다(165건 중 163 통과·2 실패).
- scanner-enroll 기준 트리는 WebKit 1 통과·2 실패(전체 9건 중 7 통과·2 실패)다.

## 6. 완료의 정의

- 새 가드 시험 2/2 통과, `tools/web-checks` `pnpm test` 165/165(새 2건 포함), scanner-enroll 9/9.
- visual 잡은 스크린샷 단계까지 도달(CI 확인). stage-demo는 워크플로 후속 PR 전까지 CI에서 빠진다.
- roles-check·doc-check 통과.

## 7. 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | opencode-cifix-web-code-plan | deepseek-v4.1-flash | 2026-12-06T19:55+09:00 | 2026-12-06T20:05+09:00 |
| test | opencode-cifix-web-code-test | deepseek-v4.1-flash | 2026-12-06T20:05+09:00 | 2026-12-06T20:20+09:00 |
| review | opencode-cifix-web-code-review | deepseek-v4.1-flash | 2026-12-06T20:20+09:00 | 2026-12-06T20:30+09:00 |
| impl | opencode-cifix-web-code-impl | deepseek-v4.1-flash | 2026-12-06T20:30+09:00 | 2026-12-06T20:45+09:00 |

## 8. 리뷰

(시험 리뷰 담당이 채운다.)

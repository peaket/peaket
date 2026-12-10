# CIFIX-web-code-2026-12-06 계획 — web 검사 설정 가드 시험과 scanner-enroll·visual 고침

- **무엇**: PR #95가 처음 돌린 웹 검사에서 드러난 두 기준선 실패를 고친다. ① WebKit `scanner-enroll`이 서비스 워커가 `page.route` 대역을 가로채 2건 실패한다. ② `web / visual` 잡이 `pnpm test` 안의 `console-commands/stage-demo.test.mjs`가 요구하는 `services/ops-svc/dist`를 빌드하지 않아 스크린샷 전에 멈춘다. 이 계획은 설정을 바꾸는 **B등급 코드 묶음**이고, 같은 회귀를 잡는 가드 시험을 먼저 쓴다.
- **등급·종류**: B등급 코드 묶음. 계획 → 시험 → 시험 리뷰 → 구현 → 기록 순서다. 제품 코드·SQL·워크플로는 바꾸지 않는다.
- **원천**: 같은 날 진단 `CIFIX-web-2026-12-06`(별도 가지, 이 가지에 아직 합쳐지지 않음), CI PR #95 `web / scanner-enroll`·`web / visual`(2026-12-06), `docs/features/offline-gate.md` §6.1 O-T37 ①.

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

**구현 담당 확인(2026-12-06, `opencode-cifix-web-code-impl`)**: 이 PC에서 가드 2/2, `pnpm test` 165/165, `test:console-commands` 2/2, scanner-enroll 9/9를 확인했다. visual Playwright는 Linux 컨테이너·CI 몫이라 돌리지 않았다. 명령과 준비 과정은 아래 `## 실패 확인` 끝의 구현 기록에 있다.

## 실패 확인

시험 담당(2026-12-06, `fix/CIFIX-web-code-2026-12-06` `e8e966af0`, 제품 코드·워크플로는 계획 커밋 그대로). 새 시험은 `tools/web-checks/lib/cifix-web-code.test.mjs` 하나다.

- **준비**: 이 작업 트리에는 `tools/web-checks`와 뿌리 `node_modules`가 모두 없어 `cd tools/web-checks && corepack pnpm install --frozen-lockfile`과 뿌리에서 같은 명령을 먼저 돌렸다. 추적 파일은 바뀌지 않았다.
- **가드 2건 실패(계획대로)**: `cd tools/web-checks && corepack pnpm exec node --test lib/cifix-web-code.test.mjs` → 시험 2, 통과 0, 실패 2.
  - `CIFIX-WEB-01 scanner-enroll 설정은 서비스 워커를 막는다`: `use 객체에 serviceWorkers: 'block'이 없다`. 지금 `use`는 `{ locale: 'ko-KR', timezoneId: 'Asia/Seoul', trace: 'retain-on-failure', baseURL: … }`다.
  - `CIFIX-WEB-02 visual 잡의 기본 test는 console-commands를 돌리지 않는다`: `scripts.test가 console-commands/*.test.mjs를 아직 돌린다`.
- **전체**: `cd tools/web-checks && corepack pnpm test` → 시험 167, 통과 163, 실패 4. 실패는 새 가드 2건과 `console-commands/stage-demo.test.mjs` 2건(`ops-svc 빌드가 없다(…/services/ops-svc/dist/modules/compliance/authority-extraction-wiring.js)`)뿐이다. 계획 §5의 165건 기준선에 새 가드 2건이 더해져 167건이다.
- **고친 값과의 대조**: 설정 문자열에 `serviceWorkers: 'block'`을 넣고 `test`에서 `console-commands/*.test.mjs`를 빼면 두 가드의 정규식·포함 단언이 참이 되는 것을 저장소 밖 임시 스크립트로 확인했다(파일은 고치지 않았다).
- **돌리지 않은 것**: `playwright.scanner-enroll`과 visual Playwright는 이 PC에서 돌리지 않았다(scanner-enroll의 WebKit 기준 실패는 계획 §5에, visual은 Linux 컨테이너·CI 몫으로 §4에 있다). Docker·kind·k6도 돌리지 않았다.

**구현(2026-12-06, `opencode-cifix-web-code-impl`, `deepseek-v4.1-flash`)**: 계획 §2.1의 두 설정만 적용했다. `playwright.scanner-enroll.config.mjs`의 최상위 `use`에 `serviceWorkers: 'block'`을 더했고, `package.json`의 `test`에서 `console-commands/*.test.mjs`를 빼고 `test:console-commands`로 옮겼다. 시험 파일·워크플로·제품 코드는 바꾸지 않았다.

- `cd tools/web-checks && corepack pnpm exec node --test lib/cifix-web-code.test.mjs` → 시험 2, 통과 2, 실패 0.
- `cd tools/web-checks && corepack pnpm test` → 시험 165, 통과 165, 실패 0. stage-demo 2건이 기본 `test`에서 빠져 기준선 167건에서 2건 줄었다.
- `cd tools/web-checks && corepack pnpm run test:console-commands` → 시험 2, 통과 2, 실패 0. 처음에는 `services/ops-svc/dist/modules/compliance/authority-extraction-wiring.js`가 없어 2건이 실패했고, 뿌리에서 `corepack pnpm exec turbo run build --filter=@peaket/ops-svc`(6개 작업 모두 캐시 적중)를 돌린 뒤 통과했다.
- `cd tools/web-checks && corepack pnpm exec playwright test -c playwright.scanner-enroll.config.mjs` → 9/9(Chromium·WebKit·Firefox 각 3). `apps/scanner/dist`가 없어 `cd tools/web-checks && PEAKET_BUILDS=prod node seed-css/build.mjs scanner`로 운영 빌드를 먼저 만들었다(설정 머리말·계획 §4).
- 돌리지 않은 것: visual Playwright(Linux 컨테이너·CI 몫), Docker·kind·k6.

## 7. 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | opencode-cifix-web-code-plan | deepseek-v4.1-flash | 2026-12-06T19:55+09:00 | 2026-12-06T20:05+09:00 |
| test | opencode-cifix-web-code-test | deepseek-v4.1-flash | 2026-12-06T20:30+09:00 | 2026-12-06T20:45+09:00 |
| review | opencode-cifix-web-code-review | deepseek-v4.1-flash | 2026-12-06T20:50+09:00 | 2026-12-06T21:00+09:00 |
| impl | opencode-cifix-web-code-impl | deepseek-v4.1-flash | 2026-12-06T20:51:00+09:00 | 2026-12-06T20:56:00+09:00 |

## 8. 리뷰

**시험 리뷰(2026-12-06T20:52+09:00, `opencode-cifix-web-code-review`, `Review-Of: test`)**: 시험 커밋 `82209b1f4`를 읽고 기준 트리에서 가드 2건이 계획대로 실패하는 것을 확인했다. `CIFIX-WEB-01`은 `use` 블록만 잘라 `serviceWorkers: 'block'`을 보고, `CIFIX-WEB-02`는 `package.json`의 `test`·`test:console-commands`를 직접 본다. 두 단언 모두 고친 설정이 없으면 실패하고, 주석·다른 위치의 문자열로는 통과하지 않는다. 기준 트리 `node --test lib/cifix-web-code.test.mjs`는 0/2, `pnpm test`는 167건 중 163 통과·4 실패(새 가드 2 + 기존 stage-demo 2)다. 시험 파일·계획만 바뀌었고 제품 코드·설정 대상 파일·워크플로는 그대로다. **판정: 지적 0건, 시험 고정.** 구현 담당이 `playwright.scanner-enroll.config.mjs`의 `serviceWorkers: 'block'`과 `package.json`의 `test`/`test:console-commands` 분리를 적용한다.

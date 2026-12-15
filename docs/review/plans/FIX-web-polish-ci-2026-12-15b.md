# 작업 계획: FIX-web-polish-ci-2026-12-15b — 첫 고침 뒤 CI에 남은 CodeQL 경보와 시각 기준선 차이를 고친다

- **묶음**: FIX-web-polish-ci-2026-12-15b(Web CI 두 번째 고침, 시험·도구·화면 부품. 시험만 묶음이 아니므로 `Batch-Kind` 없음). 정본(`docs/frontend.md`)은 바꾸지 않는다.
- **차례**: 계획 → 시험 → 리뷰 → 구현 → 기록.
- **바탕**: `origin/develop` `d8108b013`(첫 고침 기록 커밋, develop에 푸시됨). 실행 49491664136(커밋 `d8108b013`)에서 `web / visual`·`security-scan / codeql`·`ci-summary`가 빨개졌다.

## 1. 무엇이 실패했나

develop 실행 49491664136에서 남은 갈래는 둘이고, `ci-summary`는 그 요약이다.

1. **`security-scan / codeql`**(잡 152,359,801,617): 막는 경보 하나 `js/biased-cryptographic-random`(심각도 7.5). `apps/web/src/_pages/shuffle-proof/ui/ShuffleDemo.tsx:30`의 `Math.floor(v / BLOCK)`(열 59~68)을 "Using division and rounding the result on a cryptographically secure random number produces biased results"로 잡았다. 이전 구현은 `% 90_000_000`을 바로 썼고, 첫 고침이 거절 표본 추출로 바꾸며 나눗셈과 `Math.floor`를 썼다. 코드는 실제로 편향이 없지만 CodeQL의 `js/biased-cryptographic-random` 조회는 나눗셈+반올림을 거절 표본과 관계없이 경보로 보고, `%` 쪽만 비교 검사를 편향 확인으로 인정한다(CodeQL `BadRandomness.ql`). 그래서 경보가 새 줄로 옮겨 왔을 뿐 사라지지 않았다.
2. **`web / visual`**(잡 152,359,801,011): 24개 실패. 모두 `FE-T40 ds cmp-019-dialog` 이야기 여섯(`open`·`with-icon`·`alert`·`alert-guard`·`danger-fan`·`danger-ops`) × 라이트·다크 × Chromium·WebKit이다. 픽셀 차이는 약 2%(예: `open light` 8113픽셀, 0.02)이고, 실패 그림을 비교하면 대화상자 흰 상자가 6px씩 위아래로 커져 높이가 166px에서 178px(+12px)이 됐고, 빨간 버튼 높이가 40px에서 44px(+4px)이 됐다. 이는 WEB-polish가 일부러 더한 공용 `ds.css` 규칙 `.dialog-actions { margin-top: 8px }`와 `.dialog-actions > .btn { min-width: 88px; min-height: 44px }`에 따른 결과다. 기준 그림은 BAS-180(`9d5e4ca96`) 때 만든 그대로였고, 첫 실행 49466801342에서는 `canon.test.mjs` 기대값이 먼저 실패해 시각 비교까지 가지 못했으며, 이번 첫 고침이 `openStory`의 포탈 대기와 호스트 기대값을 고치자 비로소 비교가 돌아 차이가 드러났다.
3. **`ci-summary`**: 위 두 잡의 요약이라 따로 고치지 않는다.

## 2. 고치는 법

### 2.1 CodeQL 경보 — 나눗셈·반올림 대신 비교로 거른 뒤 `%`

- 파일: `apps/web/src/_pages/shuffle-proof/ui/ShuffleDemo.tsx`(`newRound`)
- 고치는 법: `const RANGE = 90_000_000;`와 `const LIMIT = 0x100000000 - (0x100000000 % RANGE);`(= 47×90,000,000 = 4,230,000,000)를 두고, 32비트 난수 `value`가 `LIMIT` 이상이면 다시 뽑는 `while (value >= LIMIT)` 뒤에 `10_000_000 + (value % RANGE)`를 돌려준다. `packages/shuffle`의 `shuffleWith`와 `apps/forensics`의 `nextInt`가 쓰는 같은 꼴이고, 결과 범위 10,000,000~99,999,999와 각 값이 정확히 47번씩 나오는 고른 분포는 그대로다. `Math.floor`와 나눗셈, `crypto` 값에 대한 반올림을 없앤다.
- 바꾸지 않는 것: 난수원 `crypto.getRandomValues(new Uint32Array(1))`, 체험 범위·문구, `draw`/`recomputeOrder` 계산. `Math.random`으로 바꾸거나 CodeQL 예외·무시 목록으로 경보를 덮지 않는다. `%`를 쓰되 난수 값을 `LIMIT`과 비교하는 거절 조건을 반드시 함께 둔다.

### 2.2 시각 기준선 — 바뀐 대화상자 이야기 24장을 판 고정 컨테이너에서 다시 찍는다

- 파일: `tools/web-checks/visual/__screenshots__/chromium/ds-cmp-019-dialog--{open,with-icon,alert,alert-guard,danger-fan,danger-ops}-{light,dark}.png`와 같은 이름의 `webkit/` 12장(합계 24장).
- 고치는 법: `tools/storybook`에 현재 Storybook 정적 빌드가 있는지 확인하고, `apps/web/queue-room/dist`를 빌드한 뒤 `tools/web-checks`에서 `node lib/docker.mjs visual --update-snapshots`를 돌려 CI와 같은 이미지(`mcr.microsoft.com/playwright:v1.64.1-noble@sha256:2f05…`)의 리눅스 브라우저로 기준 그림을 다시 만든다. 실행 뒤 `git diff --stat`으로 바뀐 파일이 위 24장뿐인지 확인하고, 실제 그림이 의도한 대화상자 여백·버튼 높이와 맞는지 눈으로 본다.
- 바꾸지 않는 것: `packages/ds/src/styles/ds.css`의 의도한 스타일, `toHaveScreenshot` 문턱 0.1%, 다른 이야기의 기준 그림. 기준 그림을 손으로 편집하지 않는다. `WEB-polish`의 공용 CSS 규칙을 되돌리지 않는다.

### 2.3 시험 몫

- 새 제품 논리는 없다. 시험 몫은 2.2의 시각 기준 그림 24장을 고정 컨테이너에서 다시 찍어 시험 자산을 맞추는 일이다.
- CodeQL 경보는 로컬에서 전체 CodeQL 분석을 돌릴 수 없으므로 `security-scan / codeql` 게이트와 소스 검토(나눗셈·`Math.floor` 없음, `while (value >= LIMIT)` 뒤 `%`)로 확인한다. 기존 시각 회귀 시험이 바뀐 기준 그림으로 모든 이야기를 다시 견준다.

## 3. 지켜야 할 약속

- `newRound`: 결과는 항상 10,000,000~99,999,999, `crypto.getRandomValues`만 사용, 난수 값에 나눗셈·`Math.floor` 없음, `LIMIT` 미만만 받아 `% RANGE`로 고른 분포.
- visual: 바뀐 기준 그림은 대화상자 이야기 24장뿐이고, CI와 같은 리눅스 컨테이너에서 생성한다. 다른 345장·시험 문턱·ds 스타일은 그대로다.
- `codeql`: 막는 경보 0. 예외·무시 목록으로 덮지 않는다.

## 4. 하지 않는 것

- 시험을 느슨하게(문턱 올리기·이야기 건너뛰기·기준 그림 수동 편집) 만들지 않는다.
- 제품 동작·범위·정본·계약을 바꾸지 않는다. `ds.css`의 의도한 대화상자 스타일을 되돌리지 않는다.
- 첫 고침의 다른 변경(셔플 시험 제한 시간, `demo-search` 분기, `WebFooter`, `openStory`, `canon`, `css-baseline`)을 다시 건드리지 않는다.

## 5. 남는 위험

- **visual**: 컨테이너에서 다시 찍은 기준 그림이 CI의 실제 그림과 같은지 push 뒤 `web / visual` 재실행으로 확인한다. 글꼴·판이 같은 이미지라 같아야 한다.
- **CodeQL**: 로컬 전체 분석은 못 하므로 push 뒤 CI 결과가 최종 확인이다. `%`를 쓰더라도 거절 비교가 빠지면 같은 경보가 날 수 있으니 `while (value >= LIMIT)`를 지킨다.

## 실패 확인

- CI: develop 실행 49491664136(커밋 `d8108b013`), 실패 잡:
  - `security-scan / codeql`(152,359,801,617): 경보 #49 `js/biased-cryptographic-random`, `apps/web/src/_pages/shuffle-proof/ui/ShuffleDemo.tsx:30:59-68`, 메시지 "Using division and rounding the result on a cryptographically secure random number produces biased results."
  - `web / visual`(152,359,801,011): 24 failed — `cmp-019-dialog--open`·`with-icon`·`alert`·`alert-guard`·`danger-fan`·`danger-ops`의 light·dark × chromium·webkit. `cmp-019-dialog--sheet`·`interactive`·`initial-focus` 등 나머지 이야기는 통과.
  - `ci-summary`(152,369,621,466): 위 두 실패의 요약.
- 로컬(계획 확인): 아티팩트 `visual-diff`의 실제·기대 그림을 비교해 대화상자 상자 높이 166→178px, 빨간 버튼 40→44px를 확인했고, `ds.css`의 새 `.dialog-actions` 여백 8px·버튼 최소 높이 44px와 맞다. CodeQL 경보는 API `code-scanning/alerts/49`의 위치·메시지와 CodeQL `BadRandomness.ql` 규칙(나눗셈+반올림 경보, `%`는 비교가 있을 때만 통과)을 확인했다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | web-ci2-plan | deepseek-v4.1-flash | 2026-12-15T17:15+09:00 | 2026-12-15T17:22+09:00 |
| test | web-ci2-test | deepseek-v4.1-flash | 2026-12-15T17:22+09:00 | 2026-12-15T17:35+09:00 |
| review | web-ci2-review | deepseek-v4.1-flash | 2026-12-15T17:35+09:00 | 2026-12-15T17:40+09:00 |
| impl | web-ci2-impl | deepseek-v4.1-flash | 2026-12-15T17:40+09:00 | 2026-12-15T17:55+09:00 |

## 리뷰

시험 커밋 `936412b44`와 계획을 CI 실행 49491664136의 실패 기록·아티팩트에 대조했다.

- **시각 기준선 24장**: `git diff --stat cc5fc85a9..936412b44`로 바뀐 파일이 `cmp-019-dialog` 여섯 이야기(`open`·`with-icon`·`alert`·`alert-guard`·`danger-fan`·`danger-ops`) × light·dark × `chromium`·`webkit` 24장뿐임을 확인했다. `sheet`·`interactive`·`initial-focus`와 다른 이야기 기준선은 바뀌지 않았다. 고정 컨테이너에서 `node lib/docker.mjs visual --update-snapshots`가 372개 중 356개 통과·16개 건너뜀으로 끝났고, 새 `open-light` 그림은 실행 49491664136의 실제 그림(아티팩트 `visual-diff`)과 픽셀 차이 0으로 같다. 수동 편집이 아니라 컨테이너가 만든 그림이다.
- **고치는 법**: 계획 2.1의 `while (value >= LIMIT)` 뒤 `value % RANGE`는 CodeQL `BadRandomness.ql`의 `%` 분기(난수 값이 비교 연산에 흘러들면 편향 검사로 인정)와 `packages/shuffle`·`apps/forensics`의 기존 고른 난수 패턴에 맞는다. `Math.floor`·나눗셈을 없애고 예외·무시로 덮지 않는다.
- **남는 위험**: 전체 CodeQL 분석은 로컬에서 돌리지 못하므로 push 뒤 CI `security-scan / codeql`이 최종 확인이다. 시각은 같은 고정 이미지에서 다시 찍었으므로 push 뒤 `web / visual` 재실행이 최종 확인이다.
- **판정**: 막는 지적 없음. 구현 담당이 2.1의 `newRound`를 고치면 된다.

# CIFIX-reflow-a11y-2026-12-06 계획 — 관제 하단 탭바 초점 가림과 reflow 시험 오탐

- **무엇**: CI `web / reflow`의 37건 실패 가운데 ① 관제 휴대폰 하단 탭바가 Tab 초점을 덮는 실제 접근성 결함, ② 고정·sticky 띠의 글을 겹침으로 세는 시험 오탐, ③ 파트너 `/events/<id>`·`/events/new`를 소비자 공연 상세로 오인하는 시험 오탐을 고친다.
- **등급·종류**: B등급 코드 묶음. 계획 → 시험 → 시험 리뷰 → 구현 → 기록 순서다. 제품 코드는 `packages/ds`의 CSS 한 규칙, 나머지는 `tools/web-checks/reflow` 시험 수정이다.
- **원천**: `CIFIX-web-2026-12-06` 묶음의 진단(가지 `fix/CIFIX-web-2026-12-06`, 계획 커밋 `dd6332f80`), CI PR #95 `web / reflow`(2026-12-06), `docs/frontend.md` §5.11·§5.17, `docs/design/d5-screen-blueprint.md` §5.2.

## 1. 정본 근거

| 무엇 | 정본 | 이 계획이 쓰는 부분 |
| --- | --- | --- |
| 초점 가림 | `docs/frontend.md` §5.11 '초점이 가려지지 않게', WCAG 2.4.11 | 고정 띠의 스크롤 여백이 띠 높이 이상 |
| 재배치·겹침 | `docs/frontend.md` §5.17, FE-T31·FE-T18 | 글자 겹침은 고정 띠 글과 분리해 판정 |
| 셸 구조 | `docs/adr/0384-console-theme-independent-of-width-phone-grid.md` | `.cs-tabbar`는 휴대폰 하단 고정 띠 |
| 시험 | `tools/web-checks/reflow/keyboard.spec.mjs`·`reflow.spec.mjs` | 초점 가림·겹침 측정 |

## 2. 범위

### 2.1 하는 것

- `packages/ds/src/styles/kit.css`에 `html:has(.cs-tabbar) { scroll-padding-bottom: 57px; }`를 더한다. 탭바 높이(56px + 1px 테두리)만큼 브라우저 초점 스크롤 여백을 준다.
- `tools/web-checks/reflow/reflow.spec.mjs`의 `measureTextRects`가 `position: fixed·sticky`인 조상 안의 글을 겹침 후보에서 뺀다. 고정 띠 글의 겹침은 초점 가림 시험이 따로 본다.
- `tools/web-checks/reflow/keyboard.spec.mjs`의 `DETAIL` 정규식을 `p.app === 'web'`인 소비자 공연 상세에만 적용한다. 파트너 `/events/<id>`·`/events/new`는 섹션 바로가기 띠를 요구하지 않는다. 그 결과 파트너 `/events/0190f3a1-…0401`·`/events/new`·`/events/evt-lumen-2026`의 320 하단 띠 자리 시험('보이는 높이 320px에서 흐름에 둔 하단 띠는 main의 끝, 바닥글 앞에 있다') 3건은 생성되지 않는다. 파트너 화면은 소비자 공연 상세가 아니고 소비자 예매 하단 띠가 없다.

### 2.2 빼는 것과 까닭

- **`/cs/approvals` 768 2열**: GAT-340 배치 결정(H-6)이 필요하다. 이 묶음은 2열 여부를 판정하지 않는다.
- **FE-T43 웹 푸시 90초 미발견**: 제품 회귀인지 시험 흔들림인지 진단이 더 필요하다(H-7).
- **나머지 reflow 실패**: 이 묶음은 위 셋만 다룬다. 전체 845건은 로컬에서 돌리지 않고 대상 시험만 돌린다.

## 3. 시험 목록

| 시험 | 단언 |
| --- | --- |
| `FE-T18 console ko /cs/* 320: Tab으로 옮긴 초점이 고정 머리·하단 바에 다 가려지지 않는다` | 하단 탭바가 있는 관제 화면에서 Tab 초점이 탭바에 완전히 덮이지 않는다 |
| `FE-T31 console ko /cancellations/* 640: 글자가 겹치지 않는다` | 고정 띠 글을 뺀 본문 글 상자끼리 1px 넘게 포개지지 않는다 |
| `FE-T18 partner ko /events/* 기본 폭: …` | 파트너 `/events/<id>`·`/events/new`는 섹션 바로가기 띠를 요구하지 않는다 |

기존 시험 이름과 `REFLOW_PAGES`는 바꾸지 않는다. 다만 생성되는 시험 집합에서는 파트너 320 하단 띠 자리 시험 3건(파트너 `/events/<id>` 3화면)이 빠진다(소비자 상세 전용 시험이다). 시험 수정은 위 오탐을 없애는 데만 쓴다.

## 4. 실행·게이트

```bash
cd tools/web-checks
corepack pnpm install --frozen-lockfile
# 운영 빌드가 없으면: PEAKET_BUILDS=prod node seed-css/build.mjs
corepack pnpm exec playwright test -c playwright.reflow.config.mjs --project=chromium-320 --grep "console"
corepack pnpm exec playwright test -c playwright.reflow.config.mjs --project=chromium-640 --grep "console"
corepack pnpm exec playwright test -c playwright.reflow.config.mjs --project=chromium-default --grep "partner"
```

- 시험 담당은 기준 트리에서 관제 320 초점 가림이 실패하고, 파트너 DETAIL 오탐이 실패하는 것을 확인한다. 시험 수정 뒤 파트너·640 오탐은 통과하고 관제 320은 CSS 전까지 실패해야 한다.
- 구현 담당은 CSS를 더한 뒤 같은 대상 시험이 통과하는지 확인한다.
- `python -I -X utf8 tools/doc-check/check_all.py` 오류 0, `node tools/ci/roles-check.mjs` 통과.
- Docker·kind·k6는 쓰지 않는다.

## 5. 실패 시나리오·엣지

- **`:has` 미지원**: Playwright 1.64의 Chromium·Firefox·WebKit은 `:has`를 지원한다. 지원하지 않는 브라우저가 생기면 콘솔 셸 루트에 클래스를 달아 같은 규칙을 적용한다.
- **탭바 높이 변동**: 56px + 1px 테두리 고정. 글자 확대·배지로 높이가 커지면 시험이 잡는다.
- **고정 띠 글 제외가 진짜 겹침을 숨긴다**: 고정 띠 글의 겹침은 초점 가림·스크롤 여백 시험이 본다. 본문 글끼리의 겹침은 그대로 잰다.
- **파트너 DETAIL 제외가 소비자 상세를 놓친다**: `app === 'web'`과 경로 정규식을 함께 본다.

## 6. 완료의 정의

- 대상 관제 320·640과 파트너 기본 폭 시험이 통과한다. 구현 뒤 관제 320 10/10, 관제 640 10/10을 확인했다(§8 '구현 확인'). 파트너 기본 폭 46/46은 시험 수정 때 확인했고, 제품 코드 변경이 콘솔 CSS 한 규칙뿐이라 같은 빌드로 다시 돌리지 않았다.
- `tools/web-checks`의 reflow 규칙 단위 시험(`node --test "reflow/*.test.mjs"` 19/19)과 doc-check·roles-check가 통과한다.
- `/cs/approvals` 2열과 FE-T43은 후속으로 남긴다.

## 7. 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | opencode-cifix-reflow-plan | deepseek-v4.1-flash | 2026-12-06T21:10+09:00 | 2026-12-06T21:20+09:00 |
| test | opencode-cifix-reflow-test | deepseek-v4.1-flash | 2026-12-06T21:13+09:00 | 2026-12-06T21:27+09:00 |
| review | opencode-cifix-reflow-review | deepseek-v4.1-flash | 2026-12-06T21:50+09:00 | 2026-12-06T21:58+09:00 |
| impl | opencode-cifix-reflow-impl | deepseek-v4.1-flash | 2026-12-06T22:00+09:00 | 2026-12-06T22:15+09:00 |

## 8. 실패 확인

2026-12-06 21:14~21:27 KST, 이 워크트리(`bugfix/CIFIX-reflow-a11y-2026-12-06`, 머리 `540d39a89` + 이 시험 수정)에서 쟀다. 운영 빌드는 `PEAKET_BUILDS=prod node seed-css/build.mjs web partner console`로 새로 만들었다. 기준선(수정 전 시험)은 `git show HEAD:tools/web-checks/reflow/*.spec.mjs`를 임시 파일로 두고 같은 설정으로 돌린 뒤 지웠다.

| 실행 | 시험 파일 | 결과 |
| --- | --- | --- |
| 기준선 640 관제 | `reflow.spec.mjs`(HEAD) | 10건 중 6 실패: `/dashboard`·`/cs/inbox`·`/cancellations/<id>`의 `640:`·`640 글자 간격:` 겹침. 고정 하단 탭바(`nav.cs-tabbar`) 글을 본문 글과 포갬으로 셌다 |
| 기준선 기본 폭 파트너 | `keyboard.spec.mjs`(HEAD), `--grep "고정 띠의 스크롤 여백"` | 32건 중 3 실패: `/events/0190f3a1-…0401`·`/events/new`·`/events/evt-lumen-2026`이 섹션 바로가기 띠를 요구했다 |
| 수정 320 관제 | `keyboard.spec.mjs` | 10건 중 3 실패·7 통과: `/dashboard`·`/cs/approvals`·`/cancellations/<id>`의 Tab 초점이 `nav.cs-tabbar`(top 199, 높이 57)에 완전히 덮였다. 예: `button.btn.btn-outline`(top 216, 높이 40) |
| 수정 640 관제 | `reflow.spec.mjs` | 10건 모두 통과(26.3초) |
| 수정 기본 폭 파트너 | `keyboard.spec.mjs` | 46건 모두 통과(1.3분) |
| 수정 320 파트너(생성 집합) | `keyboard.spec.mjs` | 320 하단 띠 자리 시험은 `chromium-320`에서 소비자 웹 ko·en 2건만 생성된다(`--list`로 확인). 파트너 `/events/0190f3a1-…0401`·`/events/new`·`/events/evt-lumen-2026` 3건은 소비자 상세가 아니라 생성되지 않는다 |

명령(모두 `tools/web-checks`에서):

```bash
corepack pnpm install --frozen-lockfile
PEAKET_BUILDS=prod node seed-css/build.mjs web partner console
corepack pnpm exec playwright test -c playwright.reflow.config.mjs --project=chromium-320 --grep "console"
corepack pnpm exec playwright test -c playwright.reflow.config.mjs --project=chromium-640 --grep "console"
corepack pnpm exec playwright test -c playwright.reflow.config.mjs --project=chromium-default --grep "partner"
```

- 결론: 640 겹침과 파트너 DETAIL는 시험 오탐이었다(수정 뒤 통과). 관제 320 초점 가림은 시험 수정으로 사라지지 않았다. 실제 결함이고, 구현 담당의 `scroll-padding-bottom: 57px`가 고칠 몫이다.
- `node --test "reflow/*.test.mjs"` 19건 통과(reflow 규칙 단위 시험).

### 구현 확인(2026-12-06 22:00~22:15 KST)

- 바꾼 것: `packages/ds/src/styles/kit.css`의 `.cs-tabbar` 앞에 `html:has(.cs-tabbar) { scroll-padding-bottom: 57px; }`와 까닭 주석을 더했다. 탭바 높이(56px + 1px 테두리)만큼 초점 스크롤 여백을 주고, `:has`로 탭바를 그리는 화면에만 적용한다. `.cs-tabbar` 자체와 다른 스타일은 바꾸지 않았다.
- 운영 콘솔 빌드를 다시 만들어 새 규칙이 `apps/console-host/dist/assets/main.3a21cdea.css`에 들어간 것을 확인했다. 웹·파트너 빌드는 그대로 썼다(제품 코드 변경이 콘솔 CSS 한 규칙뿐).
- 명령(PowerShell, `tools/web-checks`에서):

```powershell
$env:PEAKET_BUILDS='prod'; node seed-css/build.mjs console
corepack pnpm exec playwright test -c playwright.reflow.config.mjs --project=chromium-320 --grep "console"
corepack pnpm exec playwright test -c playwright.reflow.config.mjs --project=chromium-640 --grep "console"
node --test "reflow/*.test.mjs"
```

| 실행 | 결과 |
| --- | --- |
| 관제 320 `keyboard.spec.mjs`·`reflow.spec.mjs` | 10건 모두 통과(28.8초). 첫 실행에서 `/dashboard`의 첫 `page.goto`가 90초를 넘겨 재시도로 통과(1 flaky)해 한 번 더 돌려 10/10을 확인했다 |
| 관제 640 `reflow.spec.mjs` | 10건 모두 통과(21.6초) |
| `node --test "reflow/*.test.mjs"` | 19건 모두 통과(0.2초) |

- 결론: 관제 320의 초점 가림 3건이 `scroll-padding-bottom: 57px`로 해결됐다. 640·파트너 수정은 그대로 통과한다.

## 9. 리뷰

### 시험 리뷰(2026-12-06)

- 본 것: `aa2f039cd`의 `reflow.spec.mjs`·`keyboard.spec.mjs` 바뀐 부분과 `fe77a3592`의 계획 §2.1·§3·§8 보완. `chromium-320 --grep "320: 보이는 높이 320px" --list`로 320 하단 띠 자리 시험이 소비자 웹 ko·en 2건만 생성되고 파트너 3건은 생성되지 않음을 확인했다.
- RV-01 닫힘: 파트너 `/events/0190f3a1-…0401`·`/events/new`·`/events/evt-lumen-2026`의 320 하단 띠 자리 시험 3건이 생성되지 않는 사실과 까닭(파트너 화면은 소비자 공연 상세가 아니고 소비자 예매 하단 띠가 없다)을 §2.1·§3·§8에 적었다. 시험 이름·`REFLOW_PAGES`는 그대로이고 시험 파일·제품 코드는 바뀌지 않았다. 조용히 사라진 시험은 없다.
- 확인했으나 문제 없음: `inBand`는 `position: fixed·sticky` 조상 안의 글만 빼고 본문 글·초점 가림 시험은 그대로 둔다. `isConsumerDetail`은 `p.app === 'web'`으로 좁혀 소비자 웹 상세만 위 띠를 요구한다. 관제 320은 3건 실패(모두 `nav.cs-tabbar`)로 남아 실제 결함을 숨기지 않는다. 640 관제 10/10, 파트너 기본 폭 46/46, `node --test "reflow/*.test.mjs"` 19/19, doc-check 오류 0.
- 판정: 통과, 시험 고정(`aa2f039cd` + 문서 보완 `fe77a3592`).

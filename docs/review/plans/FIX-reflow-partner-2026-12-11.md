# 작업 계획: FIX-reflow-partner-2026-12-11 — 파트너 마법사 하단 막대가 Tab 초점을 가리지 않게 한다

- **묶음**: FIX-reflow-partner-2026-12-11(B등급 CI 고침·접근성). develop CI `48786215642`(`09b92d2c9`, 2026-12-11)의 `web / reflow`에서 firefox-default 한 건이 파트너 마법사 하단 막대에 Tab 초점이 완전히 덮여 실패했다. 제품 쪽 스크롤 여백과 시험 쪽 띠 고르기 조건을 함께 고친다.
- **바탕**: `D:/ticketpass-fix-reflow`, 가지 `fix/reflow-partner-2026-12-11`, 기준 `origin/develop` `09b92d2c9`(2026-12-11T21:44+09:00, fetch 완료). 이 문서만 계획 커밋에서 바꾼다.
- **정본**: `docs/frontend.md` §5.11('초점이 가려지지 않게', 여백은 띠가 지금 그려진 실제 높이)·§5.17(화면 매트릭스와 FE-T18 자동 몫), `docs/architecture.md` §8.6(묶음 절차·역할), `docs/review/plans/CIFIX-web-2026-12-07.md` 3절 E·4절(파트너 마법사 띠 여백은 새 묶음), WCAG 2.4.11(초점 가림).
- **말 풀이**: **고정 띠**는 화면 위·아래에 붙어 스크롤해도 따라오는 막대다. **`scroll-padding`** 은 브라우저가 초점·앵커를 화면으로 끌어올 때 남겨 두는 여백이다. **`:has()`** 는 '이 요소를 품은 부모'를 고르는 CSS 선택자다. **ResizeObserver**는 요소 크기가 바뀔 때 다시 재는 브라우저 기능이다. **FE-T18**은 키보드 Tab 초점이 고정 머리·하단 바에 가리지 않는지 보는 시험이다.
- **종류**: B CI 고침(계획 → 시험 → 시험 리뷰 → 구현 → 기록). 구현 리뷰·검증은 하지 않는다. 구현 파일은 `packages/ds/src/lib/sticky-inset.ts`·`packages/ds/package.json`·`apps/partner/src/_pages/event-wizard/ui/`(WizardChrome·LiveWizard·parts/ActionBarBase)이고, 시험 파일은 `tools/web-checks/reflow/rules.mjs`·`rules.test.mjs`·`keyboard.spec.mjs`다.

## 1. 목표

1. 파트너 공연 마법사(`/events/new`·`/events/[id]/edit`·`/events/[id]/sale-review`)의 하단 실행 막대가 Tab으로 옮긴 초점을 가리지 않게 한다. 막대는 `card row sticky bottom-3`(화면 끝에서 12px 띄움, 높이 66px)이고, 문서의 `scroll-padding-bottom`을 **그려진 높이+띄운 값=78px**로 잰다.
2. ds `useStickyInset`이 띠가 화면 끝에서 띄운 값(computed `bottom`/`top`)도 여백에 더하게 한다. 관제 탭바(`bottom: 0`)는 값이 그대로다.
3. FE-T18 '스크롤 여백' 시험이 `bottom: 0px` 띠만 고르던 조건을 넓혀, 화면 끝에서 **24px 안쪽에 띄운 띠**도 재고 **여백 ≥ 높이+띄운 값**으로 판정한다. 지금 파트너 마법사가 유일한 대상이다.
4. 고친 뒤 `web / reflow`의 firefox-default가 초록인지 다음 CI로 확인한다. 기록 **R-1025**를 남긴다(R-1024까지 있다).

## 2. 비목표

- 마법사 하단 막대의 모양·위치·문구를 바꾸지 않는다(`bottom-3`과 66px를 그대로 둔다).
- 소비자 웹의 `useStickyInset`(`apps/web/src/shared/lib/sticky-inset.ts`)과 `--pk-sticky-*` 변수를 바꾸지 않는다. 웹은 이미 잰 값을 CSS 변수로 넘긴다.
- 소비자 웹·관제의 띠 높이·여백 값을 바꾸지 않는다. ds 훅의 덧셈은 띄운 값이 0인 띠에 0을 더한다.
- `bottom: 0`이 아닌 **모든** 고정 요소를 띠로 넓히지 않는다. 옆 패널·떠 있는 도움말·토스트처럼 화면 끝에서 24px 넘게 떨어진 요소는 띠가 아니다.
- R-946 E가 말한 '시험의 띠 고르기 조건'을 여기서 닫되, 띠 판정의 다른 조건(폭 절반 이상·조작 요소 포함·위아래 끝)은 그대로 둔다.
- 기능 행·`docs/BUILD_ORDER.md`·릴리스 범위·정본 화면 설계를 바꾸지 않는다. 이 묶음은 CI 빨강과 접근성 결함 하나를 닫는다.

## 3. 근거와 기준선

### 3.1 CI `48786215642`의 실패는 한 건이다

- `web / reflow`는 901 통과·19 건너뜀·**1 실패**로 21분 31초에 끝났다. 실패는 `keyboard.spec.mjs:109`의 `FE-T18 partner ko /events/evt-lumen-2026/sale-review 기본 폭`이고 firefox-default에서 재시도 2회 모두 같은 메시지로 실패했다.
- 판정 메시지는 `고정 요소에 다 가려진 초점`이다. 초점 요소는 `input#n-wc-ok.cb`(휠체어석 확인 체크박스, 878×652.88, 22×22)이고, 덮은 요소는 `div.card.row`(272×642, 976×66)다. 642 ≤ 652.88이고 652.88+22 ≤ 708이라 **완전히** 덮였다.
- 같은 실행의 `node / node`는 50분 45초에, `kind`는 52분 8초에 통과했다. `web / reflow` 말고는 코드가 아닌 실패가 없다.

### 3.2 원인은 두 가지다

- **제품**: 파트너 마법사 하단 막대에는 스크롤 여백이 없었다. `bottom: 12px`라 FE-T18의 기존 띠 고르기(`top`/`bottom`이 `0px`인 것만)에 걸리지도 않았다. R-946(2026-12-07)이 '파트너 마법사 하단 띠 여백(새 결함 후보)'으로 범위 밖에 남긴 자리다.
- **브라우저**: Firefox는 화면이 늦게 그린 띠에 `:has()` 스크롤 여백을 다시 계산하지 않는다(R-946 C). 그래서 `html:has(...) { scroll-padding-bottom }` 방식이 아니라, 요소의 그려진 높이를 재어 `html`의 CSSOM에 넣는 ds `useStickyInset`이 정본이다. Chromium은 같은 화면에서 통과했지만, 이는 Firefox가 초점을 화면 아래 끝까지 밀어 넣은 뒤 막대를 다시 계산하지 않은 차이다.

### 3.3 기준선

- 고치기 전 로컬 재현: firefox-default에서 같은 시험이 실패하고, 마법사 세 화면 모두에서 같은 하단 막대가 보인다. 고친 뒤 `scrollPaddingBottom`은 `78px`(66 + 12)이다.
- ds 훅은 관제 `ConsoleShell`만 쓴다. 관제 탭바는 `bottom: 0`이라 덧셈이 0이다. `packages/ds` 시험 75/75, 파트너 시험 415/415가 기준선이다.

## 4. 고치는 법

### 4.1 제품

- `packages/ds/src/lib/sticky-inset.ts`: `measure`에서 그 쪽 computed `bottom`(또는 `top`)을 읽어 0보다 큰 값이면 높이에 더하고 올림한다. `auto`는 `NaN`이라 0으로 센다.
- `packages/ds/package.json`: `./sticky-inset` 내보내기를 더해 파트너가 `@peaket/ds/sticky-inset`으로 쓴다.
- `apps/partner/.../parts/ActionBarBase.tsx`(새 클라이언트 부품): `useStickyInset('bottom')`을 달아 막대의 그려진 높이를 `html`에 넘긴다. 마법사 틀(`WizardChrome.tsx`)은 서버 부품이라 훅을 쓸 수 없어 이 조각만 클라이언트로 나눈다. `ActionBar`의 여섯 반환 가지가 모두 이 부품을 쓴다.
- `apps/partner/.../live/LiveWizard.tsx`: 이미 클라이언트라 막대에 같은 ref를 직접 단다.

### 4.2 시험

- `tools/web-checks/reflow/rules.mjs`: `stickyInsetFindings`가 띠마다 `offset`(화면 끝에서 띄운 값)을 받아 `높이+offset`을 필요 여백으로 본다. 남는 높이도 같은 합으로 센다. `offset`이 0이면 결과 모양은 지금과 같다.
- `tools/web-checks/reflow/keyboard.spec.mjs`: `measureBands`가 `top`/`bottom`이 `0px`인 것만 고르지 않고, **24px 안쪽에 띄운** 띠도 고른다. 띠에 `offset`을 실어 보낸다.
- `tools/web-checks/reflow/rules.test.mjs`: 띄운 띠(높이 66·offset 12)에서 여백 78은 통과, 77은 결함, 결함 항목에 `offset`이 실리는지 고정한다.

## 5. 시험과 판정

- **T1(단위)**: `node --test reflow/rules.test.mjs` — 새 경우를 포함해 통과.
- **T2(브라우저)**: firefox-default·chromium-default에서 마법사 세 화면의 `FE-T18 ... 기본 폭` 두 시험(초점 가림·띠 여백) 12/12. 고치기 전 firefox-default 한 건이 빨강이어야 한다.
- **T3(이웃)**: 파트너 시험 415/415, ds 시험 75/75, 두 앱 typecheck, 뿌리 lint.
- **T4(최종)**: 다음 CI `web / reflow`가 초록. 이것이 최종 증거다.

## 6. 남는 것

- FE-T18 '띠 고르기'는 24px 안쪽 띠까지 넓혔지만, 소비자 웹 `bottom-bar`처럼 0px 띠는 그대로다. 24px를 넘게 띄운 막대가 생기면 그때 상수를 다시 본다.
- Firefox에서 초점이 **부분만** 가려지는 경우(띠와 12px 겹침)는 `obscuredFocusFindings`가 '완전히 덮임'만 찾으므로 통과한다. 이 묶음은 여백을 높이+띄운 값으로 잡아 부분 겹침도 없앤다.
- 실제 운영 빌드의 마법사 밖 위저드(LiveWizard)는 이 화면 매트릭스에 없어 keyboard 시험 대상이 아니다. ref는 달았지만 증거는 typecheck·수동 확인까지다.

## 7. 검증 명령

```bash
# 파트너 운영 빌드(로컬 검증용, CI와 같은 prod)
cd tools/web-checks && PEAKET_BUILDS=prod node seed-css/build.mjs partner
# 파트너 서버를 4102에 띄운 뒤(외부 서버 모드)
PEAKET_WEB_CHECKS_SERVERS=external pnpm exec playwright test -c playwright.reflow.config.mjs \
  --project=firefox-default --project=chromium-default \
  -g "FE-T18 partner ko /events/(new|evt-lumen-2026/edit|evt-lumen-2026/sale-review) 기본 폭"
node --test reflow/rules.test.mjs
cd apps/partner && node --test        # 415
cd packages/ds && node --test         # 75
```

## 실패 확인

- CI `48786215642`의 `web / reflow`(21분 31초): 901 통과·19 건너뜀·**1 실패**. 실패는 firefox-default의 `FE-T18 partner ko /events/evt-lumen-2026/sale-review 기본 폭`이고 재시도 2회 모두 같은 메시지였다.
- 판정 `고정 요소에 다 가려진 초점`: `input#n-wc-ok.cb`(top 652.88, height 22)가 `div.card.row`(top 642, height 66, bottom 708)에 **완전히** 덮였다.
- 같은 실행에서 `node / node` 50분 45초·`kind` 52분 8초는 통과했다. 코드가 아닌 실패는 이미지 `publish`(Sigstore Rekor 장애)뿐이다.
- 로컬 재현: firefox-default에서 같은 시험 실패, 고친 빌드에서 12/12. `LiveWizard` ref 없이 빌드하면 `/events/new`가 firefox·chromium 모두 빨강이었다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_d9a6aa71affeQFEqlqKCKslj6S | deepseek-v4.1-flash | 2026-12-11T23:50:32+09:00 | 2026-12-11T23:50:32+09:00 |
| test | ses_d9a69d546ffeGOyU5pGYMjMiX4 | deepseek-v4.1-flash | 2026-12-11T23:51:49+09:00 | 2026-12-11T23:51:49+09:00 |
| review | ses_d9a68da01ffehvnC827X3R2QhL | deepseek-v4.1-flash | 2026-12-11T23:52:45+09:00 | 2026-12-11T23:52:45+09:00 |
| impl | ses_d9a6799e6ffe6nLWPg82pWRcK5 | deepseek-v4.1-flash | 2026-12-11T23:54:07+09:00 | 2026-12-11T23:54:07+09:00 |

## 리뷰

- **RV-01(고침·고정)**: `keyboard.spec.mjs`의 `measureBands`가 `page.evaluate` 안에서 모듈 상수 `BAND_GAP`을 그대로 참조해 브라우저 쪽에서 `ReferenceError`가 났다(T2가 빨강). `page.evaluate((bandGap) => …, BAND_GAP)`으로 인자를 넘겨 고쳤고, 같은 화면에서 다시 12/12를 확인했다. 이 결함은 시험 쪽 실수이며 제품과 무관하다.
- **RV-02(근거)**: `LiveWizard`의 ref를 넣기 전 빌드에서 `/events/new`의 T2가 firefox·chromium 모두 빨강이었다. 새 조건(띠 여백 ≥ 높이+offset)이 실제로 여백 없는 막대를 잡는다는 증거다. ref를 넣은 빌드에서는 12/12다.
- **RV-03(범위)**: `BAND_GAP=24`는 화면 끝에서 24px 안쪽에 띄운 막대만 띠로 넓힌다. 옆 패널(`top`이 24px 밖)·소비자 웹 배너 점(`bottom-3`이지만 폭이 화면 절반 미만)은 기존 폭·위치 조건에서 걸러진다. 파트너에서 24px 안쪽 하단 막대는 마법사 실행 막대 하나뿐임을 소스로 확인했다.
- **RV-04(범위 밖)**: 부분 가림(띠와 12px 겹침)은 `obscuredFocusFindings`가 완전 가림만 보므로 keyboard 시험은 통과시킨다. 이 묶음은 제품 여백을 높이+띄운 값으로 잡아 부분 겹침도 없애지만, 시험 판정 자체를 부분 가림까지 넓히는 일은 다음 몫으로 남긴다.
- **RV-05(통과)**: 구현 뒤 마법사 세 화면 keyboard·insets firefox·chromium 12/12, `reflow/rules.test.mjs`와 `partner-pages.test.mjs` 19/19, 파트너 `node --test` 415/415, ds 75/75, typecheck·lint 통과를 확인했다. 시험을 고정한다.

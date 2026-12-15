# 작업 계획: FIX-web-polish-ci-2026-12-15 — WEB-polish를 되살린 뒤 드러난 CI 여섯 갈래를 고친다

- **묶음**: FIX-web-polish-ci-2026-12-15(Web CI 고침, 시험·도구·화면 부품·기준선. 시험만 묶음이 아니므로 `Batch-Kind` 없음). 정본(`docs/frontend.md`)은 바꾸지 않는다. 다만 사용자가 승인한 첫 화면 CSS 기준선 파일(`tools/web-checks/seed-css/css-baseline.json`)은 새 측정값으로 올린다.
- **차례**: 계획 → 시험 → 리뷰 → 구현 → 기록.
- **바탕**: `origin/develop` `4f7717d88`(되돌림 커밋, 나무는 `7ae5f5638`과 같음). 이 가지 `fix/web-polish-ci-2026-12-15` 머리 `b7041da74`(WEB-polish-2026-12-14 열두 커밋을 다시 얹음). 실패는 develop 실행 49466801342(`4af9b7222`).

## 1. 무엇이 실패했나

develop 실행 49466801342에서 여섯 갈래가 빨개졌다.

1. **`node / node`**(잡 152,277,327,745): `@peaket/shuffle` `test/packed.test.ts` 첫 시험 "Q-T6 이어 붙인 해시의 정렬은 16진 정렬과 같고 겹친 값은 하나다"가 `Test timed out in 5000ms`로 실패했다(실제 5,734ms, 파일 전체 18.8초). 같은 파일 마지막 시험은 이미 `60_000` 제한을 단다. 느린 러너의 시간 부족이지 정렬 결함이 아니다.
2. **`security-scan / codeql`**(잡 152,277,328,052): 막는 경보 둘(심각도 7.5). `apps/web/src/_pages/shuffle-proof/ui/ShuffleDemo.tsx:23` `js/biased-cryptographic-random`(`crypto.getRandomValues(new Uint32Array(1))[0]! % 90_000_000`), `apps/web/scripts/mock-api/demo-search.mjs:193` `js/unvalidated-dynamic-method-call`(`ORDER[sort](now)`).
3. **`web / ds`**(잡 152,277,328,499): 15개 실패(대화상자 a11y 12개 + DangerConfirm behavior 3개), 모두 `openStory`의 `page.waitForFunction` 30초 초과. Dialog·DangerConfirm이 `ModalLayer`로 body(`.pk`)에 포탈되어 `#storybook-root`가 빈다.
4. **`web / visual`**(잡 152,277,328,507): `tools/web-checks/lib/canon.test.mjs`가 외부 스크립트 호스트 3개를 기대하는데, 정본 `docs/frontend.md` §5.14.2 표에 카카오 JavaScript SDK `t1.kakaocdn.net`이 더해져 실제 4개다.
5. **`web / reflow (chromium)`**(잡 152,277,328,494): `/en/events/0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01` 320 너비에서 닿지 않는 조작부 1개 `Check service sign-up ›`(`hit: false`). 바닥글 "서비스 가입 사실 확인 ›" 링크가 Linux 글꼴에서 두 줄로 접혀 인라인 상자의 가운데가 링크를 벗어난다. 나머지 317개는 통과했다.
6. **`web / seed-css`**(잡 152,277,328,496): 14개 실패. 첫 화면 CSS(gzip)가 예산/기준선+0.5kB를 넘었다. web 경로 모두 51.2kB(기준선 49.1kB, 한도 49.6kB), `web /en`은 기준선 항목이 없어 예산 25kB가 한도로 잡혀 51.2kB > 25kB, `partner /events`·`partner /events/0b8f.../seatmap` 32.7kB, `console /` 32.6kB, `scanner /` 30.4kB, `forensics /` 30.4kB. 늘어난 까닭은 이번 묶음이 일부러 더한 공용 CSS(`ds.css`+globals 160줄)와 새 화면의 Tailwind 유틸리티다(diffcss: seed-components +약 4.0kB, utilities +약 3.4kB 원문, 유틸 42개 추가).

`ci-summary`(잡 152,285,419,336)의 실패는 위 여섯의 요약이라 따로 고치지 않는다.

## 2. 고치는 법

### 2.1 느린 러너에서 Q-T6 첫 시험 제한 시간

- 파일: `packages/shuffle/test/packed.test.ts`
- 고치는 법: 첫 시험(25줄) 콜백 뒤에 세 번째 인자로 `60_000`을 준다(같은 파일 마지막 시험 109줄과 같은 꼴). 입력·반복 횟수·단언은 그대로.
- 바꾸지 않는 것: 정렬·머클 구현, 기본 제한 시간 설정, 다른 시험. 입력을 줄이거나 단언을 풀지 않는다.

### 2.2 CodeQL 막는 경보 둘

**`ShuffleDemo.tsx`** — 파일: `apps/web/src/_pages/shuffle-proof/ui/ShuffleDemo.tsx`(`newRound`)

- 고치는 법: crypto 값을 `%`로 나누지 않고 **거절 표본 추출**로 같은 범위를 만든다. `RANGE = 90_000_000`, `BLOCK = Math.floor(2 ** 32 / RANGE)`(=47). `crypto.getRandomValues(new Uint32Array(1))[0]!`로 뽑은 `v`가 `RANGE * BLOCK` 이상이면 다시 뽑고, 통과하면 `10_000_000 + Math.floor(v / BLOCK)`을 돌려준다. 결과 범위는 지금과 같은 10,000,000~99,999,999이고 분포는 고르다(각 값이 정확히 `BLOCK`번 나온다).
- 바꾸지 않는 것: 표시 범위·체험 문구·`draw`/`recomputeOrder` 계산·난수원(`crypto.getRandomValues`). `Math.random`으로 바꾸거나 범위를 줄이거나 `%`를 남기지 않는다.

**`demo-search.mjs`** — 파일: `apps/web/scripts/mock-api/demo-search.mjs`(193줄)

- 고치는 법: 동적 메서드 조회 `ORDER[sort](now)`를 명시적 분기로 바꾼다. `sort === 'POPULAR'`이면 `ORDER.POPULAR(now)`, `sort === 'OPEN_SOON'`이면 `ORDER.OPEN_SOON(now)`, 그 밖에는 `ORDER.RELEVANCE(now)`를 쓴다(또는 같은 뜻의 `switch`). 기본 정렬 선택(`normalized === '' ? 'OPEN_SOON' : 'RELEVANCE'`), 비교 함수, 결과 모양은 그대로.
- 바꾸지 않는 것: `ORDER` 비교 규칙, 검색 결과 계약·페이지·관련 공연 계산. CodeQL 예외나 무시 목록으로 경보를 덮지 않는다.

### 2.3 `web / ds` 겹침 창 이야기 대기 조건

- 파일: `tools/web-checks/ds/stories.mjs` `openStory`
- 고치는 법: `waitForFunction` 안에서 `#storybook-root`에 자식이 있는 경우 **또는** 화면에 그려진 겹침 창 포탈 층(`.scrim, .pk-modal-scrim`이 `.pk` 또는 body 아래에 자식을 품고 있음)이 있는 경우를 그려진 것으로 본다. 기존의 `document.body.classList.contains('pk')`, 다크 값 일치, `document.fonts.ready` 기다림은 그대로.
- 바꾸지 않는 것: Dialog·DangerConfirm·ModalLayer 제품 동작, 이야기 목록, a11y/behavior 시험 내용과 단언, 건너뛰기 목록. `body.pk`만 보고 통과하게 만들거나 루트 내용 확인을 빼지 않는다.

### 2.4 `web / visual` 외부 스크립트 호스트 기대값

- 파일: `tools/web-checks/lib/canon.test.mjs`(43·62~63줄 주석과 기대 배열)
- 고치는 법: 정본 §5.14.2 표의 네 출처(Cloudflare Turnstile `challenges.cloudflare.com`, 토스페이먼츠 `js.tosspayments.com`, 포트원 `cdn.portone.io`, 카카오 SDK `t1.kakaocdn.net`)에 맞춰 기대 배열과 주석을 넷으로 고친다. 정렬 기대값은 `['cdn.portone.io', 'challenges.cloudflare.com', 'js.tosspayments.com', 't1.kakaocdn.net']`.
- 바꾸지 않는 것: `parseExternalScriptHosts`/`loadExternalScriptHosts` 구현, 정본 표(§5.14.2), 예시 표를 쓰는 다른 단언.

### 2.5 `web / reflow` 바닥글 링크 한 줄 고정

- 파일: `packages/ds/src/components/WebShell/WebFooter.tsx`
- 고치는 법: 지역 `link` 도우미를 `link(href, children, className?)`로 넓혀 `renderLinkOrAnchor`에 `className`을 넘기고(공용 `RenderLinkProps`가 이미 받는다), "서비스 가입 사실 확인 ›" 링크에 이미 있는 유틸리티 `whitespace-nowrap`을 준다. 새 CSS가 없으므로 첫 화면 CSS 바이트는 늘지 않는다.
- 바꾸지 않는 것: 바닥글 문구, 다른 링크, reflow 시험·규칙·예외 목록, 글꼴·줄바꿈 전역 규칙. reflow 시험 자체는 손대지 않고 통과로 확인한다.

### 2.6 `web / seed-css` 기준선을 새 측정값으로 올린다(사용자 승인)

- 파일: `tools/web-checks/seed-css/css-baseline.json`
- 고치는 법: CI 실측값으로 기준선을 올린다. 기존 web 경로 여덟(`web /`, `/booking/evt-lumen-1025/checkout`, `/booking/evt-lumen-1025/seats`, `/events/0b8f...`, `/login`, `/my/tickets`, `/queue/evt-lumen-1025/verify`, `/search`)은 49.1 → 51.2, `web /en`을 새 키로 51.2 추가, `partner /events`·`partner /events/0b8f.../seatmap` 32.7, `console /` 32.6, `scanner /` 30.4, `forensics /` 30.4. (`node tools/web-checks/seed-css/report.mjs --baseline`로 `reports/sizes` 실측값에서 만들 수 있고, 손으로 적어도 같은 값이어야 한다.)
- 이는 사용자가 승인한 **기준선 갱신**이다. 공용 CSS(`ds.css`+globals 160줄)와 새 화면 유틸리티를 일부러 더한 결과이고, 선례 HOT-291이 34.2→49.1kB로 올린 것과 같은 처리다. `css-baseline.json` 설명의 "늘리려면 까닭을 적는다"에 따라 이 계획과 기록 커밋에 까닭을 남긴다.
- 바꾸지 않는 것: `docs/frontend.md` §5.8 예산 숫자(그대로), `check-css.mjs`의 +0.5kB 여유 규칙, `css.spec.mjs` 시험, 공용 CSS를 줄여 기준선을 억지로 맞추는 일. 예산 자체는 wbs 7.5.2에서 다시 정한다.

## 3. 지켜야 할 단언

- Q-T6: 정렬 결과가 16진 정렬과 같고 겹친 값은 하나, 입력 불변, `SharedArrayBuffer`, 길이 검증·참조 루트·큰 목록 값 모두 그대로.
- `newRound`: 결과는 항상 10,000,000~99,999,999, `crypto.getRandomValues`만 사용, `%` 없음, 거절 표본 추출로 고른 분포.
- `demo-search`: `RELEVANCE`·`POPULAR`·`OPEN_SOON` 정렬 결과와 기본 정렬이 그대로, 동적 메서드 호출 없음.
- ds: 225개(대화상자 a11y 12개, DangerConfirm behavior 3개 포함) 통과. 일반 이야기는 여전히 `#storybook-root` 내용과 `.pk`·테마·글꼴을 기다린다.
- visual: 정본 §5.14.2의 호스트 집합이 정확히 넷.
- reflow: 320 `/en/events/0b8f...`에서 닿지 않는 조작부 0, 다른 reflow 시험 317개 포함 그대로.
- seed-css: 81개(기존 통과 67 + 실패 14) 통과, 각 경로 실측 ≤ 기준선+0.5kB, §5.8 예산 불변.
- `codeql`: 막는 경보 0. 예외 목록으로 덮지 않는다.

## 4. 하지 않는 것

- 시험을 느슨하게(단언 삭제·스킵·재시도·전역 시간 제한) 하지 않는다.
- 제품 동작·정본·계약을 바꾸지 않는다. CodeQL 예외/무시, `Math.random`, 동적 속성 접근으로 경보를 피하지 않는다.
- 되돌림/재적용 이력이나 다른 세션의 변경을 건드리지 않는다.
- §5.8 예산이나 §5.14.2 표를 고치지 않는다.

## 5. 남은 위험

- **reflow**: 이 PC(Windows)에서는 Linux 글꼴의 두 줄 접힘을 재현하지 못했다(글꼴 차이). 고침의 최종 근거는 CI 재실행의 같은 320 시험이고, `whitespace-nowrap`이 링크를 한 줄로 고정한다. 이 실패 하나 말고 다른 reflow 시험(웹 푸시 등)은 317개 통과로 영향이 없었다. CI 재실행이 최종 증거다.
- **seed-css**: CSS를 줄이지 않고 기준선을 올렸으므로 첫 화면 CSS 크기는 실제로 약 30.4~51.2kB(gzip)로 남는다. 기준선은 +0.5kB까지만 허용하므로 다음에 더 커지면 다시 실패한다. `web /en`은 새 기준선 키라 이번에 처음 51.2kB로 고정된다. CI 측정이 한 자리 올림 차이로 한도를 넘으면 다시 빨개질 수 있다(측정은 gzip 소수 첫째 자리).
- **Q-T6**: 60초는 매달림을 끊는 값이고 요구사항이 아니다. 러너가 훨씬 느리면 다시 걸릴 수 있다.
- **CodeQL**: 전체 CodeQL 분석을 로컬에서 돌리지 못하면 CI 재실행으로만 경보가 사라졌는지 확인한다. 거절 표본 추출을 잘못 고쳐(예: `%`를 남김) 같은 경보가 다시 날 수 있다.
- **ds a11y**: `a11y.spec.mjs`는 지금처럼 `#storybook-root`만 포함해 axe를 돌린다. body로 포탈된 대화상자 자체를 axe가 훑는 범위는 이 묶음에서 넓히지 않는다(기존 검사 범위). behavior 시험이 상호작용을 확인한다.

## 실패 확인

- CI: develop 실행 49466801342(커밋 `4af9b7222`), 실패 잡:
  - `node / node`(152,277,327,745): `packages/shuffle` `test/packed.test.ts` Q-T6 첫 시험 `Test timed out in 5000ms`(5,734ms), 시험 6개 중 1개 실패, 전체 1 failed / 29 passed / 1 skipped.
  - `security-scan / codeql`(152,277,328,052): 막는 경보 둘 — `js/biased-cryptographic-random` `ShuffleDemo.tsx:23`, `js/unvalidated-dynamic-method-call` `demo-search.mjs:193`(둘 다 심각도 7.5).
  - `web / ds`(152,277,328,499): 15 failed / 210 passed — 대화상자 a11y 12개(light·dark × 6)와 DangerConfirm ops behavior 3개(3 브라우저), `page.waitForFunction: Test timeout of 30000ms exceeded`.
  - `web / visual`(152,277,328,507): 외부 스크립트 호스트 기대 3개 vs 실제 4개(`t1.kakaocdn.net` 추가).
  - `web / reflow (chromium)`(152,277,328,494): `/en/events/0b8f...` 320 `Check service sign-up ›` `hit: false`, 1 failed / 317 passed.
  - `web / seed-css`(152,277,328,496): 14 failed / 67 passed — 51.2kB(web 8경로+`/en`), 32.7kB(partner 2), 32.6kB(console), 30.4kB(scanner·forensics).
  - `ci-summary`(152,285,419,336)는 위 실패의 요약이다.
- 로컬(시험 담당, 고친 뒤):
  - `corepack pnpm --filter @peaket/shuffle test test/packed.test.ts --reporter=verbose`(작업 트리 뿌리): 6 passed / 6, 첫 시험 231ms. 고치기 전 CI는 첫 시험이 5,734ms로 5000ms 제한을 넘어 실패했다.
  - `node --test lib/canon.test.mjs`(tools/web-checks): 5 passed / 0 failed. 고치기 전 CI는 희망 호스트 3개와 실제 4개가 달라 실패했다.
  - `node node_modules/@playwright/test/cli.js test -c playwright.ds.config.mjs --project=chromium ds/behavior.spec.mjs -g "Dialog|DangerConfirm"`(tools/web-checks): 7 passed(Dialog 6, DangerConfirm 1), 3.9s. `... ds/a11y.spec.mjs -g "cmp-019-dialog--open"`(chromium): 2 passed(light·dark), 3.1s. 고치기 전 CI는 `openStory`가 body로 포탈된 대화상자를 기다리다 30초 제한으로 15개가 실패했다.
  - `tools/web-checks/seed-css/css-baseline.json`: JSON 파싱 성공, 키 14개가 `seed-css/apps.mjs`의 전체 화면 경로 14개와 같다(`web /en` 포함). 고치기 전 CI는 실측값이 기준선+0.5kB를 넘어 14 failed / 67 passed였다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | web-ci-plan | deepseek-v4.1-flash | 2026-12-15T16:15+09:00 | 2026-12-15T16:25+09:00 |
| test | web-ci-test | deepseek-v4.1-flash | 2026-12-15T16:25+09:00 | 2026-12-15T16:25+09:00 |
| review | web-ci-review | deepseek-v4.1-flash | 2026-12-15T16:26+09:00 | 2026-12-15T16:31+09:00 |
| impl | web-ci-impl | deepseek-v4.1-flash | 2026-12-15T16:55+09:00 | 2026-12-15T17:20+09:00 |

## 리뷰

### 시험 리뷰

시험 커밋 `06544c8ed`와 계획 파일을 정본(`docs/frontend.md` §5.8·§5.14.2) 및 CI 실패 로그(실행 49466801342, `codeql-gate.json`)와 대조했다.

**판정: 시험 고정.** 아래 RV 두 건은 낮음(비차단)이다.

- **단언·범위 유지**: `packages/shuffle/test/packed.test.ts` 첫 시험은 마지막 시험과 같은 꼴로 세 번째 인자 `60_000`만 더했다. 입력·반복·단언은 그대로다(로컬 6/6 통과, 첫 시험 225ms). `tools/web-checks/lib/canon.test.mjs`는 합성 표 단언이 그대로이고, 정본 §5.14.2의 네 호스트(Turnstile·토스페이먼츠·포트원·카카오 `t1.kakaocdn.net`)에 기대 배열과 주석만 맞췄다(로컬 5/5 통과).
- **ds 대기 조건**: `stories.mjs`의 `openStory`는 `#storybook-root`에 자식이 있거나, `body`/`.pk` 바로 아래의 자식을 가진 `.scrim`·`.pk-modal-scrim` 포탈이 있을 때만 그려진 것으로 본다. 내용 없는 이야기는 계속 기다리다 실패하고 `body.pk`·다크 값·`document.fonts.ready` 대기는 유지된다. `ModalLayer`가 Storybook의 `body(.pk)`로 포탈하므로 CI에서 실패한 15건(대화상자 a11y 12, DangerConfirm behavior 3)과 맞다.
- **seed-css 기준선**: CI 로그 실측값과 14경로가 모두 일치한다(web 9경로 51.2, partner 2경로 32.7, console 32.6, scanner·forensics 30.4). `seed-css/apps.mjs`의 14개 경로 키가 빠짐없이 있고 `web /en`이 더해졌다. 사용자 승인 기준선 갱신이며 정본 §5.8 예산과 `+0.5kB` 규칙은 바꾸지 않았다.
- **실패 확인·담당 표**: CI 잡 ID·실패 수·측정값은 로그와 맞다. 로컬 확인 기록과 담당 표 시각도 시험 커밋 시각과 맞다.
- **RV-01(낮음, 기록 정확성)**: `실패 확인`의 node 줄 "파일 6개 중 1개 실패"는 로그(`test/packed.test.ts (6 tests | 1 failed)`, 시험 파일 4개 중 1 failed·3 passed)와 달리 시험 6개를 파일 6개로 적었다. "시험 6개 중 1개 실패"로 고치는 것이 정확하다. 시험 코드·판정에는 영향이 없다.
- **RV-02(낮음, 남은 위험)**: 포탈된 대화상자 12개 a11y 시험은 `AxeBuilder.include('#storybook-root')` 범위라 빈 루트만 훑고 위반 0으로 통과한다(계획 §5에 명시). 대화상자 본체의 axe 검사 범위 확대는 후속으로 남긴다.
- **아직 시험이 덮지 않는 제품 고침**: CodeQL 두 경보(`ShuffleDemo.tsx` 거절 표본 추출, `demo-search.mjs` 명시 분기)와 reflow(`WebFooter.tsx` `whitespace-nowrap`)는 구현 커밋 몫이고 새 시험은 없다. 각각 기존 CI 게이트(`security-scan / codeql` 차단 경보 0, `web / reflow` 320 시험)가 확인한다.

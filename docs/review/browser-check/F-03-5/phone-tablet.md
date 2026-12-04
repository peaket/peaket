# 브라우저 확인: F-03-5-close OPS-420 공지 화면 휴대폰·태블릿 배치(실제 자료)

- 날짜: 2026-12-04(KST 오전)
- 무대·빌드·계정: [actual-server.md](actual-server.md)와 같다(core 켜기 무대, 기준 커밋 `0bd33b1fe` 위 구현 작업 트리, 콘솔 운영 빌드 `PEAKET_OPS_API_ORIGIN=http://localhost:4280`, Docker 자리 `docker`).
- 시험: `tools/web-checks/console-commands/notices-actual.spec.mjs`의 `F-03-5 T17 ⑥`. 폭 360·768·1024·1440 × 탭 셋(대기실 공지 템플릿·파트너 긴급 공지·홈 구성)마다 홈 구성 격자 열 수, 360의 범위 밖 안내 카드(`[data-phone-scope]` 1개와 d5 §3.9 글)·편집 단추 0, 문서 너비 ≤ 창 너비, CSP·Trusted Types 위반 0을 본다. 홈 구성 탭에서 폭마다 갈무리를 남긴다.
- 엔진: Chromium 156.0.8078.4(Playwright 1.64.1, operator 문맥), Firefox는 이 PC에 설치한 정식 Firefox(`PEAKET_FIREFOX=system`, WebDriver BiDi로 조종, 시험 안에서 operator로 실제 로그인).
- 결과: **Chromium 통과(고친 뒤), Firefox 막힘 하나**. 화면 결함 하나를 찾아 고쳤다(§2). Firefox는 360 홈 구성 탭에서 CSP 위반 1건으로 멈췄다(§3).

## 1. 실행

```bash
# tools/web-checks (첫 실행은 T17 전체, 고친 뒤에는 ⑥만)
PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=wave-console-F-03-5-impl PEAKET_FIREFOX=system corepack pnpm run console-notices-actual
PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=wave-console-F-03-5-impl PEAKET_FIREFOX=system corepack pnpm run console-notices-actual -g "T17 ⑥"
```

## 2. 찾아 고친 결함: 360px 템플릿 탭의 가로 스크롤

- 첫 실행: Chromium 360px 템플릿 탭 문서 너비 413 > 창 360(실패). 가짜 API 시험(T16)은 템플릿 행이 짧아 드러나지 않았다.
- 까닭: 템플릿 표(`TemplateTable`)는 휴대폰 폭에서 표 틀(`.table-wrap`, 셸이 `overflow-x: auto`로 바꾼다) 안에서 가로로 밀리는데, 다섯째 머리글의 화면 낭독기 전용 글 '작업'(`.sr-only`, `position: absolute`)이 틀을 기준 상자로 삼지 못해 틀 밖 오른쪽(417px)에 놓여 문서 폭을 늘렸다(무대에서 `position: absolute`이고 창 밖에 있는 요소를 찾아 확인).
- 고침: `apps/console-host/src/pages/notices/ui/connected/TemplateTable.tsx`의 표 틀에 `position: relative`를 주었다. 낭독 글·표 모양은 그대로다. 같은 무대에서 다시 재니 360px 세 탭 모두 문서 너비 360이었다.

## 3. 고친 뒤 결과(⑥만 다시 실행, 32.3s)

| 엔진 | 폭 | 홈 구성 열 | 360 안내 카드·편집 단추 0 | 문서 너비 ≤ 창 | CSP·Trusted Types 위반 |
| --- | --- | --- | --- | --- | --- |
| Chromium | 360 | 1 | 세 탭 모두 맞음 | 세 탭 360 | 0 |
| Chromium | 768 | 2 | — | 맞음 | 0 |
| Chromium | 1024 | 3 | — | 맞음 | 0 |
| Chromium | 1440 | 3 | — | 맞음 | 0 |
| Firefox(정식, BiDi) | 360 | 1(갈무리) | 세 탭 모두 맞음 | 세 탭 360 | 템플릿·파트너 탭 0, **홈 구성 탭 1건**: `style-src-elem` inline(enforce, sample 없음) → 여기서 멈춤 |
| Firefox | 768·1024·1440 | 보지 못함 | — | — | — |

- Firefox 위반은 홈 구성 탭, 곧 시험이 처음으로 갈무리(`page.screenshot`)를 찍는 탭에서만 났다. Chromium의 같은 화면은 0이다. Playwright 갈무리가 글자 커서를 숨기려고 넣는 `<style>`이 BiDi로 조종하는 정식 Firefox에서는 CSP를 비껴가지 못해 막힌 것으로 보인다(확정하지 않았다). 화면 코드의 인라인 스타일 요소라면 Chromium에서도 났어야 한다. 시험 쪽 확인이 필요하다(감독에게 알림).

## 4. 갈무리

- `docs/review/browser-check/F-03-5/t17-6-chromium-360.png`(36KB) — 360 홈 구성 1열, 범위 밖 안내 카드, 게시 중 배너
- `docs/review/browser-check/F-03-5/t17-6-chromium-768.png`(59KB) — 768 2열
- `docs/review/browser-check/F-03-5/t17-6-chromium-1024.png`(77KB) — 1024 3열
- `docs/review/browser-check/F-03-5/t17-6-chromium-1440.png`(96KB) — 1440 3열
- `docs/review/browser-check/F-03-5/t17-6-firefox-360.png`(34KB) — Firefox 360 홈 구성(위반이 난 화면)

## 5. 남은 한계

- Firefox 768·1024·1440은 §3의 위반에서 멈춰 보지 못했다.
- 사람 눈 확인(계획 §9 '사람 눈 확인', 내장 브라우저·연결된 Chrome)은 하지 않았다. 폭 확인은 위 자동 갈무리로 대신한다.
- 휴대폰 승인자 화면·실제 기기(iOS Safari·Android Chrome)는 이 묶음 밖이다.

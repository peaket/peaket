# 브라우저 확인: F-03-5-close OPS-420 공지 화면 휴대폰·태블릿 배치(실제 자료)

- 날짜: 2026-12-04(KST). 1차 10~11시, 2차 12시 50분대, 3차 14시 38분
- 무대·빌드·계정: [actual-server.md](actual-server.md)와 같다(core 켜기 무대, 2차는 `ffa89981d` 위 2차 구현 작업 트리, 콘솔 운영 빌드 `PEAKET_OPS_API_ORIGIN=http://localhost:4280`, Docker 자리 `docker`).
- 시험: `tools/web-checks/console-commands/notices-actual.spec.mjs`의 `F-03-5 T17 ⑥`. 폭 360·768·1024·1440 × 탭 셋(대기실 공지 템플릿·파트너 긴급 공지·홈 구성)마다 홈 구성 격자 열 수, 360의 범위 밖 안내 카드(`[data-phone-scope]` 1개와 d5 §3.9 글)·편집 단추 0, 문서 너비 ≤ 창 너비, CSP·Trusted Types 위반 0을 본다. 위반을 센 뒤 홈 구성 탭에서 폭마다 갈무리를 남긴다(2차 시험).
- 엔진: Chromium 156.0.8078.4(Playwright 1.64.1, operator 문맥), Firefox 160.0(이 PC에 설치한 정식 Firefox, `PEAKET_FIREFOX=system`, WebDriver BiDi로 조종, 시험 안에서 operator로 실제 로그인).
- 결과(2차·3차): **통과**(2차 38.6s, 3차 25.3s). 두 엔진 모두 네 폭 × 세 탭에서 기준을 지켰다. 1차에 찾은 360px 가로 넘침은 고쳤다(§2).

## 1. 실행

```bash
# tools/web-checks (T17 전체 안에서 ⑥이 돈다)
PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=wave-console-F-03-5-impl PEAKET_FIREFOX=system corepack pnpm run console-notices-actual
```

## 2. 1차에 찾아 고친 결함: 360px 템플릿 탭의 가로 스크롤

- 1차: Chromium 360px 템플릿 탭 문서 너비 413 > 창 360(실패). 가짜 API 시험(T16)은 템플릿 행이 짧아 드러나지 않았다.
- 까닭: 템플릿 표(`TemplateTable`)는 휴대폰 폭에서 표 틀(`.table-wrap`, 셸이 `overflow-x: auto`로 바꾼다) 안에서 가로로 밀리는데, 다섯째 머리글의 화면 낭독기 전용 글 '작업'(`.sr-only`, `position: absolute`)이 틀을 기준 상자로 삼지 못해 틀 밖 오른쪽(417px)에 놓여 문서 폭을 늘렸다(무대에서 `position: absolute`이고 창 밖에 있는 요소를 찾아 확인).
- 고침: `apps/console-host/src/pages/notices/ui/connected/TemplateTable.tsx`의 표 틀에 `position: relative`를 주었다. 낭독 글·표 모양은 그대로다.
- 1차의 Firefox 위반 1건(360 홈 구성 탭, `style-src-elem` inline)은 Playwright가 BiDi 갈무리 전에 넣는 `<style>`이었다. 2차 시험은 위반을 센 뒤에 갈무리를 찍어 화면 것만 센다.

## 3. 2차 결과

| 엔진 | 폭 | 홈 구성 열 | 360 안내 카드·편집 단추 0 | 문서 너비 ≤ 창 | CSP·Trusted Types 위반 |
| --- | --- | --- | --- | --- | --- |
| Chromium | 360 | 1 | 세 탭 모두 맞음 | 세 탭 맞음 | 0 |
| Chromium | 768 | 2 | — | 맞음 | 0 |
| Chromium | 1024 | 3 | — | 맞음 | 0 |
| Chromium | 1440 | 3 | — | 맞음 | 0 |
| Firefox 160.0 | 360 | 1 | 세 탭 모두 맞음 | 세 탭 맞음 | 0 |
| Firefox 160.0 | 768 | 2 | — | 맞음 | 0 |
| Firefox 160.0 | 1024 | 3 | — | 맞음 | 0 |
| Firefox 160.0 | 1440 | 3 | — | 맞음 | 0 |

## 4. 갈무리(3차, 홈 구성 탭)

- `docs/review/browser-check/F-03-5/t17-6-chromium-360.png`(36KB)·`-768.png`(59KB)·`-1024.png`(77KB)·`-1440.png`(96KB)
- `docs/review/browser-check/F-03-5/t17-6-firefox-360.png`(34KB)·`-768.png`(58KB)·`-1024.png`(75KB)·`-1440.png`(100KB)

## 5. 남은 한계

- 사람 눈 확인(계획 §9 '사람 눈 확인', 내장 브라우저·연결된 Chrome)은 하지 않았다. 폭 확인은 위 자동 갈무리로 대신한다.
- 실제 기기(iOS Safari·Android Chrome)와 WebKit은 이 묶음 밖이다.

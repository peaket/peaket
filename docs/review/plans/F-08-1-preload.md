# F-08-1-preload 슬라이스 계획: 좌석맵 랩에 제품과 같은 미리 받기 단계를 넣는다

- **상위 기능**: F-08-1(LCH-200, 경로별 번들 예산·좌석맵 랩·web-vitals p75, 판정 FE-T10).
- **이 슬라이스**: `docs/BUILD_ORDER.md` F-08-1 줄 꼬리의 남은 몫 **T1 — "랩에 제품과 같은 미리 받기 단계 넣기"** 만 한다. T2(그 조건의 공식 20회)와 다른 PC 측정은 이 슬라이스 밖이다.
- **기준**: 작업 폴더 `D:/ticketpass/.claude/worktrees/lane-f08-1-preload`, 가지 `feature/f081-preload`, `origin/develop` `9113c7a06`(2026-12-11 트레인 푸시분).
- **정본**: `docs/frontend.md` §5.1 '차례와 입장'(대기 중 미리 받기)·§5.2 '대기실 통과 뒤 1초 안에 그리는 순서' 단계 1·§5.8 '판정은 둘로 나눈다'·§5.9 '낮은 우선순위 미리 받기'·§5.17 FE-T10, §2.5 캐시 표, `docs/devops.md` §6.6(대기실 경량 페이지의 `/_q/seat-preload.json`), ADR-0446(2026-12-08 소유자 결정), ADR-0216(대기실 좌석 자원 미리 받기), ADR-0063(좌석맵 파일 `immutable`). 측정 보고 `docs/review/measurements/F-08-1.md` §6, 앞선 도구 고침 `docs/review/plans/F-08-1-net.md`.
- **경계**: 이 슬라이스는 **측정 무대(랩)를 제품과 같은 캐시 상태에서 재게 만드는 것**이지 제품(`apps/web`, `packages/seatmap`, queue-room)을 바꾸는 것이 아니다. 정본의 FE-T10 한도·§5.8 예산 값·판정 조건도 바꾸지 않는다. Docker·kind·k6·공식 20회(T2)·측정 창은 쓰지 않는다(데모가 Docker 잠금을 쥐고 있다).
- **쉬운 말**: 제품은 대기실에서 차례가 60초쯤 남으면 좌석맵 파일과 좌석 화면의 첫 자바스크립트·CSS를 미리 받아 브라우저 캐시에 둔다. 그래서 좌석 화면으로 넘어갈 때 그 파일들은 다시 받지 않는다. 그런데 랩은 매번 빈 캐시로 좌석 화면을 열어, 실제 사용자보다 느린 상태를 재고 있었다. 이 슬라이스는 랩에도 "대기실에서 미리 받기"를 넣고, 정말 캐시에서 왔는지 전송 기록으로 확인한다. 미리 받는 범위는 제품과 같게 하고, 제품이 미리 받지 않는 것(Worker·좌석맵 패키지·스냅샷·좌석 화면 HTML)은 랩도 받지 않는다.

## 1. 실패하는 행동(지금 랩과 제품의 차이)

1. **랩은 빈 캐시에서 시작한다**: `tools/web-checks/seats/lab.spec.mjs`의 `one()`은 회차마다 새 브라우저 문맥을 만들고 바로 좌석 화면(`/`)으로 이동한다(`lab.spec.mjs:72-84`). HTTP 캐시에 좌석맵 파일·첫 화면 자산이 없다. 제품은 대기실에서 차례 전에 미리 받아 둔 상태로 넘어간다(`apps/web/queue-room/src/live/preload.ts`의 `preloadSeat`, 대기 상태 파일의 `etaSec <= 60`·리더 탭 조건은 `controller.ts:127`·`:699-701`).
2. **랩 서버가 모든 응답을 캐시하지 않는다**: `tools/web-checks/seats/server.mjs`의 `send()`·`deliver()`가 `cache-control: no-store`를 단다(`server.mjs:79`·`:86`). 제품은 좌석맵 파일과 해시 이름 자산을 오래 캐시하고(`docs/frontend.md` §2.5 캐시 표, ADR-0063), 좌석 화면 HTML만 `private, no-store`다. 그래서 지금 랩에서 미리 받기를 흉내 내도 두 번째 요청이 캐시에서 오지 않는다.
3. **좌석 화면 자산 목록이 없다**: 제품은 `/_q/seat-preload.json`(v1, 공통 런타임과 좌석 경로 첫 화면 JS·CSS)을 받아 그 파일만 미리 받는다(`apps/web/scripts/seat-preload.mjs`, `docs/frontend.md` §5.1, `docs/devops.md` §6.6). 랩에는 목록도, 목록을 만드는 규칙도 없다.
4. **랩 페이지는 좌석맵 패키지를 진입 묶음에 정적으로 담는다**: `tools/web-checks/seats/page/main.ts:5`가 `createSeatMap`을 맨 위에서 가져온다. 제품은 `await import('@peaket/seatmap')`로 늦게 싣고(`apps/web/src/_pages/seats/ui/SeatsLive.tsx:275`), 그 묶음은 `seat-preload.json`에 들어가지 않는다. 지금 랩에서 진입 JS를 데우면 제품이 미리 받지 않는 좌석맵 패키지까지 데우게 되어 제품보다 낙관적이다.
5. **전송 기록이 캐시 출처를 가르지 못한다**: `transferOf`·`invalidReason`은 압축 인코딩만 본다(`lab-judge.mjs:38-45`·`:63-78`). 데운 자원을 잰 구간에서 다시 받아도 알 수 없고, 반대로 미리 받기가 실패해 빈 캐시로 잰 회차도 통과할 수 있다.
6. **결과 파일에 캐시 조건이 없다**: `worker.json`·`summary.json`·`report.md`에는 `profile`·`network`만 있고 `cache`(미리 받음/빈 캐시)가 없다. T2가 어느 조건의 결과인지 파일만 보고 알 수 없다.
7. **기존 시험이 `no-store`를 굳혔다**: `seats/net-transfer.test.mjs:203`이 좌석맵 파일·JS·HTML 모두 `cache-control: no-store`를 단언한다. T1이 캐시 헤더를 제품과 맞추면 이 단언을 새 계약으로 고쳐야 한다.
8. **2026-12-08 공식 20회는 빈 캐시 값이다**: Worker 첫 그림 p75 1,525ms는 `docs/review/measurements/F-08-1.md` §6에 있고, ADR-0446 결정 2가 '최악의 경우' 참고로만 남겼다. T1은 이 값을 대체하지 않는다. T2가 미리 받은 캐시 조건으로 다시 잰다.

| 단계 | 제품 | 지금 랩 | 이 슬라이스 뒤 |
| --- | --- | --- | --- |
| 좌석맵 파일 | 대기 중 `fetch(priority:'low', credentials:'omit')`로 HTTP 캐시 | 빈 캐시, 좌석 화면에서 처음 받음 | 잰 구간 밖에서 같은 요청으로 데움 |
| 좌석 화면 첫 JS·CSS | `/_q/seat-preload.json` 목록을 받아 `same-origin`·`low`로 데움 | 목록 없음, 진입 JS가 페이지 안에 정적 포함 | 빌드한 `index.html`에서 첫 화면 JS·CSS 목록을 만들어 데움 |
| 좌석맵 패키지 | 늦게 싣는 묶음, 목록에 없음 | 진입 JS에 포함 | `await import`로 떼어 내 데우지 않음 |
| Worker 스크립트 | 늦게 싣는 묶음, 목록에 없음 | 별도 파일, 데우지 않음 | 그대로 데우지 않음 |
| 스냅샷 | 좌석 화면에서 처음 받음, `no-store` | 그대로 | 그대로 |
| 좌석 화면 HTML | 요청마다 셸, `private, no-store` | `no-store` | 그대로(데우지 않음) |
| 캐시 헤더 | 해시 자산·좌석맵 `immutable`, 목록 `no-cache` | 모두 `no-store` | 제품과 같은 헤더 |
| 보고 | — | `profile`·`network`만 | `cache`·미리 받기 결과·공식 여부 |

## 2. 감독에게

1. **고른 제품 미리 받기 단계는 대기실의 `preloadSeat` 하나다.** 대기실 리더 탭이 예상 대기 60초 [가정] 안에 (a) 이 회차의 좌석맵 파일을 `priority:'low'`·`credentials:'omit'`로, (b) `/_q/seat-preload.json` 목록을 `cache:'no-cache'`·`same-origin`으로, (c) 목록에 든 첫 화면 JS·CSS를 `same-origin`·`low`로 받는다(`preload.ts:32-40`, `docs/frontend.md` §5.1). 좌석 화면으로 넘어가는 순간부터가 잰 구간이고, 그때 이 파일들은 HTTP 캐시에서 온다.
2. **왜 같은 상태인가**: 랩도 같은 출처의 같은 좌석맵 경로·같은 목록 모양·같은 fetch 옵션으로, 잰 구간 **밖**에서 데운다. 데우는 범위는 제품이 미리 받는 것과 같게 하고(좌석맵 파일 + 첫 화면 JS·CSS), 제품이 미리 받지 않는 것(Worker·좌석맵 패키지·스냅샷·좌석 화면 HTML)은 데우지 않는다. 잰 구간의 시작점과 망 흉내·CPU 4배·20회 p75 조건은 ADR-0446 결정 4대로 바꾸지 않는다. 데운 자원이 잰 구간에서 서버에 다시 닿으면 그 회차는 무효다(전송 기록으로 확인).
3. **T2에 남는 것**: 미리 받은 캐시 조건의 공식 20회(Worker, 필요하면 Canvas 비교)를 측정 창 보류(R-955)가 풀린 뒤 돌려 `docs/review/measurements/F-08-1.md`와 성능 장부에 남기고, 다른 PC 한 대의 배수를 적는다. T1은 그 값을 만들지 않는다. T1의 계획·시험·구현은 Docker·측정 창을 열지 않는 로컬 도구 고침이라 지금 한다(감독 지시). 1회 확인도 공식 측정 창이 아니며 '도구가 도는지'만 본다.
4. **주장하면 안 되는 것**: ① T1이 FE-T10 통과를 증명하지 않는다. ② 1회 warm 확인은 공식 20회가 아니다. ③ 랩은 제품이 아니다 — 진입 묶음/목록을 Vite 빌드에서 만들고, TLS `preconnect`·실제 CDN 압축 수준·여러 방문에 걸친 캐시를 흉내 내지 않는다. ④ 2026-12-08의 1,525ms는 빈 캐시 참고값이고 공식 조건이 아니다. ⑤ 이 슬라이스는 Docker·kind·T2·측정 창을 돌리지 않았다. ⑥ T1 뒤 페이지가 좌석맵 패키지를 늦게 싣도록 바뀌므로, 새 cold 실행 값을 옛 1,525ms와 숫자로 직접 빼거나 견주지 않는다(도구 조건이 달라졌다).
5. **정한 것(추천 적용)**: ① 미리 받기 단계는 잰 구간 밖, 회차마다 새 문맥에서 한 번. ② 캐시 확인은 서버 전송 기록(캐시 적중이면 서버에 닿지 않는다)으로 한다. ③ `PEAKET_LAB_CACHE` 기본값은 `warm`(공식 조건), `cold`는 빈 캐시 참고. ④ 빈 캐시 참고 실행은 그대로 돌 수 있게 남긴다. ⑤ 미달 판정이 나도 두 모드와 보고서를 끝까지 남긴다(판정은 결과 파일이 한다).
6. **열린 질문**: ① 좌석맵 패키지를 `await import`로 떼어 낸 뒤에도 S-T21 화면 시험이 그대로 도는지(구현 담당이 `pnpm run seats`로 확인). ② 미리 받기 직후 캐시 쓰기가 끝나기 전에 이동하는 경합이 있는지(두 애니메이션 프레임으로 기다리고, 그래도 다시 받으면 무효). ③ T2에서 Canvas를 다시 잴지(공식은 Worker, Canvas는 비교). ④ 다른 PC 측정 조건.

## 3. 정본 자리와 이 슬라이스가 쓰는 법

| 자리 | 무엇 | 이 슬라이스가 쓰는 법 |
| --- | --- | --- |
| `docs/frontend.md` §5.1 '차례와 입장' | 미리 받는 시점(60초 [가정])·리더 탭·받는 범위·fetch 옵션 | 랩의 미리 받기 단계가 이 동작을 그대로 흉내 낸다. 제품은 바꾸지 않는다 |
| `docs/frontend.md` §5.2 단계 1 | 통과 뒤 첫 그림 전에 좌석맵 파일·자산이 HTTP 캐시에 있다 | 잰 구간의 첫 그림은 캐시 적중 상태에서 잰다 |
| `docs/frontend.md` §5.8 '판정은 둘로 나눈다' | 중급 모바일·20회·p75·망 흉내·CPU 4배 | 바꾸지 않는다. 미리 받기만 잰 구간 밖에 더한다 |
| `docs/frontend.md` §5.9 '낮은 우선순위 미리 받기' | `priority:'low'` | 랩의 layout·asset 요청에 같은 값을 준다 |
| `docs/frontend.md` §5.17 FE-T10 | 첫 그림 p75 ≤ 1,000ms 등 | 바꾸지 않는다. T2가 이 조건으로 판정한다 |
| `docs/frontend.md` §2.5 캐시 표 | `/_next/static/*`·`/_q/assets/*`는 `public, max-age=31536000, immutable`, 좌석 화면은 `private, no-store` | 랩 서버가 같은 뜻의 헤더를 준다. 단언 값은 이 표에서 읽는다 |
| `docs/devops.md` §6.6 | `/_q/seat-preload.json`은 `Cache-Control: no-cache` | 랩 목록 응답에 같은 헤더를 준다 |
| ADR-0446 결정 1~4 | 공식 조건은 미리 받은 캐시, 빈 캐시는 참고, 데우는 범위는 제품과 같게, 잰 구간·조건은 그대로 | 이 슬라이스의 설계 근거다. 결정 5의 T1만 한다 |
| ADR-0216 결정 2~5 | 대기실이 좌석 자원을 미리 받는 규칙 | 랩이 같은 범위를 데운다 |
| ADR-0211 | 공연 상세 사전 검증 뒤 대기실로 보내는 진입 흐름 | 이 슬라이스는 바꾸지 않는다. 좌석 자원 미리 받기는 그 뒤 대기실 단계다 |
| ADR-0063 | 좌석맵 파일은 판이 이름에 들어 `immutable` | 랩 좌석맵 응답을 `immutable`로 한다 |
| `apps/web/queue-room/src/live/preload.ts` | `preloadSeat`의 실제 fetch 옵션·경로 검사 | 랩이 같은 옵션을 쓴다. 제품은 바꾸지 않는다 |
| `apps/web/scripts/seat-preload.mjs` | 목록은 매니페스트의 공통 런타임+좌석 경로 첫 JS·CSS, 늦게 싣는 묶음 제외 | 랩은 빌드한 `index.html`의 첫 화면 JS·CSS로 같은 선택 규칙을 만든다 |

- 새 ASVS 추적 행은 없다. 제품·API·DB·권한 표면을 바꾸지 않는다. 랩 목록 파서는 제품과 같은 출처·`..` 금지 규칙을 지키고, 랩 서버는 `fileIndex`의 열쇠로만 파일을 찾는다(ASVS 1.2.2의 취지를 랩 도구에 그대로 적용). 운영 확인 표도 제품 변경이 없어 더하지 않는다.

## 4. 제품 미리 받기 단계: 고른 것과 버린 것

### 4.1 고른 것: 대기실 `preloadSeat`

- 호출 자리: `apps/web/queue-room/src/live/controller.ts:699-701`. 조건은 `layout`이 있고, 이전에 데운 경로와 다르고, `serving < 내 순번`이고, 대기 상태이고, `etaSec <= 60`이고, 이 탭이 리더이고, 탭이 보이는 때다.
- 요청: `preloadSeat`(`preload.ts:32-40`)가 (a) 좌석맵 경로를 `priority:'low'`·`credentials:'omit'`로, (b) `/_q/seat-preload.json`을 `priority:'low'`·`credentials:'same-origin'`·`cache:'no-cache'`로, (c) 목록의 `/_next/static/` 아래 `.js`·`.css`를 `priority:'low'`·`credentials:'same-origin'`으로 받는다. 실패는 삼킨다(좌석 화면이 어차피 받는다).
- 목록: `apps/web/scripts/seat-preload.mjs`가 Next 매니페스트에서 공통 런타임(`rootMainFiles`)과 좌석 경로의 첫 화면 JS·CSS(`entryJSFiles`·`entryCSSFiles`)만 담는다. 늦게 싣는 좌석맵 패키지·서명기·Worker는 매니페스트에 이름이 없어 담기지 않는다(주석 2줄).
- 잰 구간: 좌석 화면으로 넘어가는 순간부터. 미리 받기는 그 전에 끝나 있고, 그 시간은 재지 않는다(ADR-0446 결정 4).

### 4.2 왜 이것이 사용자가 보는 상태인가

- 같은 경로·같은 출처·같은 fetch 옵션(우선순위·자격 증명·캐시 모드)을 쓴다. 랩이 임의로 더 많이 데우거나 더 높은 우선순위로 받지 않는다.
- 미리 받는 범위를 제품보다 넓히지 않는다. 제품이 미리 받지 않는 Worker·좌석맵 패키지·스냅샷·HTML은 랩도 데우지 않는다. 그래서 랩이 제품보다 낙관적인 캐시 상태를 만들지 않는다.
- 잰 구간에는 망 흉내를 그대로 켠다. 캐시에 없는 Worker·스냅샷·HTML은 느린 회선에서 실제로 받는다.
- 데운 자원이 잰 구간에서 서버에 다시 닿으면 무효로 센다. '데웠다고 적었지만 실제로는 빈 캐시'인 회차가 조용히 통과하지 않는다.

### 4.3 버린 것

| 후보 | 버린 까닭 |
| --- | --- |
| Next 라우트 prefetch(`<Link prefetch>`) | 좌석 화면은 요청마다 셸이고 `private, no-store`다. 대기실→좌석은 전체 이동이라 라우트 prefetch가 좌석 화면 HTML·자산을 캐시에 두지 않는다. 제품도 이 길을 쓰지 않는다 |
| 그림 preload(ADR-0199) | 좌석맵 첫 그림은 Canvas 도형·좌석이고 포스터·배너 그림이 첫 그림 경로에 없다. 이 랩의 첫 그림과 무관하다 |
| API preload(스냅샷) | 스냅샷은 `no-store`이고 좌석 화면이 처음 받는 값이다. 미리 받으면 제품과 다른 상태가 된다 |
| 서비스 워커 캐시 | 지갑 SW 범위는 `/my/tickets`만이라 대기실·좌석 경로를 가로채지 않는다(`docs/devops.md` §6.6). 좌석 자원은 HTTP 캐시에 있다 |
| `<link rel="prefetch">` | 제품은 Safari 호환 때문에 `fetch`를 쓴다(`preload.ts:2`). 랩도 `fetch`로 맞춘다 |
| `<link rel="preconnect">` | 제품은 대기실·상세 셸에서 queue·queue-files 출처에 preconnect를 둔다(`docs/frontend.md` §5.9). 랩은 같은 출처 HTTP라 TLS 왕복이 없다. 이 몫은 랩이 흉내 내지 않으며, 랩 값이 제품보다 약간 보수적(느림)임을 보고에 적는다 |

## 5. 랩에 넣는 변화(작은 고침)

### 5.1 미리 받기 창(잰 구간 밖)

- 회차마다 새 문맥을 만들고, CPU 4배·망 흉내를 건 뒤, 빈 페이지 `/__seats/warm`으로 이동한다. 이 페이지는 같은 출처의 작은 HTML이고 스크립트가 없다.
- 랩 시험이 그 페이지 문맥에서 `page.evaluate`로 제품 `preloadSeat`와 같은 요청을 한 번에 보낸다: 좌석맵 파일(omit·low) + 목록(no-cache·same-origin·low) → 목록의 자산(same-origin·low). 모든 응답의 본문을 다 읽은 뒤(캐시에 들어간 뒤) 두 애니메이션 프레임을 기다린다. 고정 밀리초 대기는 쓰지 않는다.
- 그 뒤에 좌석 화면으로 이동한다. 첫 그림 시각은 좌석 화면의 `performance.timeOrigin`부터 센다(지금과 같다).
- 미리 받기 요청과 잰 구간 사이에 서버 전송 기록의 길이를 재 두고, 앞뒤 창을 나눈다. 미리 받기 창의 기록은 `run.warm`으로, 잰 구간의 기록은 지금처럼 `run.transfer`로 남긴다.

### 5.2 목록과 선택 규칙

- 랩 서버가 뜰 때 빌드한 `index.html`을 읽어 첫 화면 JS·CSS 경로를 뽑는다. 규칙: 같은 출처의 `/`로 시작하는 경로, `..` 없음, `.js`·`.css`만, 문서 차례, 중복은 한 번. `<script src>`·`<link rel="modulepreload">`·`<link rel="stylesheet">`를 본다. 첫 화면 스크립트가 하나도 없으면 서버가 뜨지 않고 실패한다(빈 목록으로 조용히 빈 캐시를 재지 않는다).
- `GET /_q/seat-preload.json`은 `{v:1, assets:[…]}`를 `Cache-Control: no-cache`로 준다. 경로 접두사는 랩 빌드라 `/assets/`이고, 제품의 `/_next/static/`과 뜻이 같다. 목록 자체는 잰 구간에서 다시 받지 않는다(좌석 화면은 목록을 부르지 않는다).
- Worker 스크립트·좌석맵 패키지 청크·HTML은 목록에 넣지 않는다. Worker는 `new Worker(...)`로, 좌석맵 패키지는 `await import(...)`로 늦게 싣는다.

### 5.3 캐시 헤더

- 좌석맵 파일과 해시 이름 자산(`/assets/*`)은 `docs/frontend.md` §2.5 캐시 표의 값(해시 자산·좌석맵 `immutable`)을 준다. 좌석 화면 HTML은 `private, no-store`, `/_q/seat-preload.json`은 `no-cache`, 스냅샷·제어·404는 `no-store`다.
- 압축은 F-08-1-net 그대로 미리 한 번만 하고, `vary: accept-encoding`·`content-encoding`·`content-length`도 그대로다. 캐시 헤더만 더한다.
- `immutable`이므로 브라우저는 잰 구간에서 재검증하지 않고 캐시에서 바로 쓴다. 서버는 조건부 요청(304)을 새로 구현하지 않는다. 재검증이 일어나면 서버에 닿아 전송 기록에 남고, 그 회차는 무효다.

### 5.4 좌석맵 패키지를 늦게 싣기

- `seats/page/main.ts`의 `createSeatMap` 정적 가져오기를 `await import(...)`로 바꾼다. 페이지는 진입 JS를 실행한 뒤 좌석맵 패키지 청크를 받고, 그다음 Worker를 시작한다. 제품 `SeatsLive.tsx:275`와 같은 차례다.
- 이 변경으로 진입 JS(첫 화면 자산)와 좌석맵 패키지(늦게 싣는 묶음)가 빌드에서 갈라진다. 목록은 진입 JS·CSS만 담고, 잰 구간의 전송 기록에는 좌석맵 패키지 청크와 Worker 스크립트가 남는다. 갈라지지 않으면(롤업이 한 묶음으로 인라인하면) 구현 담당이 랩 빌드 설정에 랩 전용 `manualChunks`를 더해 가른다. 그래도 안 갈라지면 멈추고 보고한다(제품보다 낙관적인 랩을 만들지 않는다).
- S-T21 화면 시험은 같은 페이지를 쓰므로 `pnpm run seats`로 회귀를 확인한다. `window.__seats`는 첫 그림 전에 준비되고, 시험은 `ready`를 기다리므로 차례가 달라져도 동작해야 한다.

### 5.5 잰 구간과 캐시 출처 확인

- 미리 받기 창의 기록에서 (a) 목록 응답, (b) 좌석맵 파일, (c) 목록의 자산이 모두 보여야 한다. 하나라도 없으면 `warm.complete = false`이고 그 회차는 무효다. 브라우저가 받은 목록이 서버가 낸 `preload`와 다르면(순서·개수·열쇠) `listOk:false`로 무효다.
- 망 흉내를 켠 회차에서 미리 받은 좌석맵 파일이 `identity`(압축 없음)로 오면 무효다(운영은 CDN이 br·gzip으로 보낸다).
- 잰 구간의 기록에 좌석맵 파일이 있으면 '데운 좌석맵 파일을 망에서 다시 받았다'로 무효다. 잰 구간의 자산 기록 가운데 미리 받은 목록의 열쇠가 있으면 '데운 자산을 망에서 다시 받았다'로 무효다. Worker·좌석맵 패키지 청크·HTML은 목록에 없으므로 다시 받아도 유효하다.
- 미리 받기를 3회 연속 실패하면 멈춘다(서버·목록·캐시 설정을 고친다). 무효를 통과로 세지 않는다.

### 5.6 빈 캐시 참고 모드

- `PEAKET_LAB_CACHE=warm`(기본)은 위 미리 받기 단계를 돈다. `PEAKET_LAB_CACHE=cold`는 지금처럼 바로 좌석 화면을 열고 미리 받기 단계를 건너뛴다. 모르는 값은 시작할 때 실패한다.
- `cold` 결과는 `cache:'cold'`, `official:false`로 남기고 보고서에 '빈 캐시(최악의 경우 참고, FE-T10 판정 아님)'라고 쓴다. 2026-12-08의 1,525ms는 이 참고값의 옛 실행으로 남는다.
- `official`은 조건만 뜻한다(`cache==='warm'` 그리고 망 흉내 켬). 회차 수가 20 미만이면 지금처럼 `provisional`로 따로 표시한다. T2는 `official && !provisional`인 값만 쓴다.

### 5.7 보고

- `worker.json`·`canvas.json`에 `cache`·`official`·`network`·`warm`·`refetchedWarm`을 남긴다.
- `summary.json`에 `cache`·`official`·`preload`(모드별 미리 받기 요약)·`transfer`를 남긴다.
- `report.md`의 조건 줄 아래에 '캐시 조건: 대기 중 미리 받은 캐시 / 빈 캐시(참고)'와 '미리 받기: 좌석맵 br·자산 n/m·목록 n'을 쓴다. 미달 판정이어도 파일을 다 쓴 뒤에 시험이 끝난다.

## 6. 인터페이스

### 6.1 `tools/web-checks/seats/preload.mjs`(새, 순수 함수)

| 이름 | 모양 | 규칙 |
| --- | --- | --- |
| `PRELOAD_LIST_URL` | `'/_q/seat-preload.json'` | 제품과 같은 경로 |
| `WARM_PAGE_URL` | `'/__seats/warm'` | 랩 서버가 내는 빈 페이지 |
| `seatPreloadAssets` | `(html: string) => string[]` | §5.2의 선택 규칙. 첫 화면 스크립트가 없으면 throw. 같은 출처·`..` 없음·`.js`/`.css`만 |

### 6.2 `tools/web-checks/seats/lab-judge.mjs`(더함)

| 이름 | 모양 | 규칙 |
| --- | --- | --- |
| `warmOf` | `(entries, assets, {network, listOk}) => {complete, reason?, list, layout, assets:{expected, fetched, missing}}` | §5.5. `entries`는 미리 받기 창의 전송 줄, `assets`는 서버가 낸 목록. 목록·좌석맵·자산이 모두 있고 망 흉내에서 좌석맵이 br/gzip이면 complete |
| `refetchOf` | `(entries, warmedKeys) => string[]` | 잰 구간의 `kind:'asset'` 줄 가운데 `warmedKeys`에 든 열쇠. 좌석맵은 따로 `transfer.layout`로 본다 |
| `preloadSummary` | `(runs) => {cache, official, layout, list, assets}` | 모드의 회차들에서 캐시 조건·미리 받기 결과를 모은다. 섞인 조건은 throw |
| `invalidReason`(바꿈) | 지금과 같음 | 기존 규칙 **뒤에** §5.5의 캐시 규칙을 더한다. `cache`가 없거나 `cold`면 지금과 같은 결과(옛 기록 호환) |
| `summarizeMode`(바꿈) | 지금과 같음 | `summary.cache`·`summary.official`을 더한다. 회차 조건이 섞이면 throw. 판정식은 바꾸지 않는다 |

### 6.3 `tools/web-checks/seats/server.mjs`(바꿈)

| 이름·칸 | 규칙 |
| --- | --- |
| `startSeatsServer` | `dist`의 `index.html`에서 목록을 만들어 둔다. 목록이 비면 throw. `/_q/seat-preload.json`·`/__seats/warm` 경로를 더한다 |
| `/__seats/log`의 `preload` | 서버가 만든 목록(배열). 낡은 서버에는 이 칸이 없어 랩이 큰 소리로 실패한다 |
| `transfers` | 목록 응답은 `kind:'list'` 한 줄. `transferOf`·`transferSummary`는 모르는 kind를 버리므로 기존 집계는 그대로다 |
| `cache-control` | §5.3. `kind`·열쇠에 따라 좌석맵·`/assets/*`는 `immutable`, HTML은 `private, no-store`, 목록은 `no-cache`, 나머지는 `no-store` |
| 제어 응답 | `/__seats/*`·스냅샷·404는 지금처럼 전송 줄을 남기지 않는다. `/__seats/warm`도 남기지 않는다 |

### 6.4 `tools/web-checks/seats/lab.spec.mjs`(바꿈)

- `CACHE`·`PROFILE`·`one()`의 미리 받기 창과 `warm`/`refetchOf`, `run.cache`, 결과 파일 칸.
- 미리 받기 구간은 `// F081P warm` 표시로 시작해 `F081P ⑦`의 정적 확인이 그 구간만 읽게 한다.
- `F081-11` Worker 시험의 단언을 '실패 아님'에서 '모름 아님'으로 바꾼다. 미달이어도 Canvas·보고서를 끝까지 남기기 위해서다(2026-12-08에 Worker 미달로 Canvas가 돌지 못한 일을 되풀이하지 않는다). 판정은 `summary.json`·`report.md`가 한다.
- `F081-12` 보고서에 §5.7의 줄과 `summary.json` 칸을 더한다.

## 7. 시험 목록(`F081P ①`~`⑨`, 브라우저 확인 `⑩`·`⑪`)

시험 이름에 `F081P`와 세부 번호를 단다. `FE-T10`은 측정 항목이라 시험 이름에 넣지 않는다(장부가 자동 시험으로 잘못 올리지 않게). 새 파일은 `tools/web-checks/seats/preload-lab.test.mjs` 하나이고, `package.json`의 `test` 글롭(`seats/*.test.mjs`)이 이미 집는다. 기존 `net-transfer.test.mjs`의 F081-16 ①은 새 캐시 계약으로 고친다(§8). ③은 목록을 부르지 않아 전송 줄 수가 그대로다.

1. `F081P ① 미리 받기 목록은 빌드한 index.html의 첫 화면 JS·CSS만 담고 바깥 주소·상위 경로·다른 형식은 버린다`
   - `seatPreloadAssets`: script src·modulepreload·stylesheet를 문서 차례대로, 중복은 한 번. 같은 출처의 `/`로 시작하고 `..`이 없고 `.js`·`.css`인 것만 남긴다. `https://…`, `//…`, `/assets/../x.js`, `.json`은 버린다. 남은 첫 화면 스크립트가 없으면 throw. 단언 값은 픽스처 HTML(정본 값 아님)과 §5.2 규칙.
2. `F081P ② 랩 서버는 목록을 no-cache로, 좌석맵·해시 자산을 immutable로 주고 HTML·스냅샷·제어는 캐시하지 않는다`
   - `startSeatsServer`에 임시 `dist`(index.html·`assets/index-x.js`·`assets/index-x.css`·`assets/worker-y.js`·`icon.png`)와 작은 좌석맵 본문을 준다. `/v1/…/seatmap-layouts/1.json`·`/assets/index-x.js`는 `docs/frontend.md` §2.5의 immutable 값, `/index.html`은 `private, no-store`, `/_q/seat-preload.json`은 `docs/devops.md` §6.6의 `no-cache`와 `{v:1, assets:[…]}`(worker 없음), `/__seats/warm`은 `no-store`, 스냅샷·`/__seats/log`는 `no-store`. `/__seats/log`의 `preload`가 목록과 같다.
3. `F081P ③ 회차의 미리 받기 기록은 목록·좌석맵·자산을 모두 세고 모자라면 무효다`
   - `warmOf`: 목록+좌석맵 br+자산 둘 → complete. 목록 없음·좌석맵 없음·자산 하나 빠짐·`listOk:false` → complete=false와 까닭. 망 흉내에서 좌석맵 identity → complete=false(압축 없이 왔다). 망 흉내를 끄면 identity도 complete.
4. `F081P ④ 데운 좌석맵·자산을 잰 구간에서 다시 받으면 무효이고 Worker·늦게 싣는 묶음은 다시 받아도 된다`
   - `refetchOf`: 잰 구간의 자산 줄 가운데 데운 열쇠만 낸다. `invalidReason`: 유효한 warm 회차에 `transfer.layout`을 br로 넣으면 '데운 좌석맵 파일을 망에서 다시 받았다', `refetchedWarm`에 데운 자산을 넣으면 그 까닭, Worker 열쇠는 무시. `cache:'cold'`·`cache` 없음은 지금과 같은 결과.
5. `F081P ⑤ 캐시 조건을 모르거나 미리 받기 기록이 없는 warm 회차는 통과로 세지 않는다`
   - `cache:'lukewarm'` → 무효, `cache:'warm'`인데 `warm` 없음 → 무효, `warm.complete:false` → 무효. `cache:'cold'`인데 `warm`이 없어도 기존 규칙만 본다. 0건·`null`을 통과로 세지 않는다.
6. `F081P ⑥ 보고 요약은 캐시 조건·미리 받기 결과·공식 여부를 남긴다`
   - `preloadSummary`: 망 흉내를 켠 warm 회차 둘 → `cache:'warm'`, `official:true`, 좌석맵 인코딩·목록·자산 수. cold 회차 → `cache:'cold'`, `official:false`. 섞인 조건은 throw.
   - 정적 확인: `lab.spec.mjs`가 `run.cache`·`run.warm`·`refetchOf`를 회차 기록에 넣고, `summary.json`에 `cache`·`official`·`preload`를, `report.md`에 '캐시 조건'·'미리 받기' 줄을 쓴다.
7. `F081P ⑦ 랩은 미리 받기를 잰 구간 밖에서 제품과 같은 요청으로 한다`
   - 정적 확인(`lab.spec.mjs`의 `// F081P warm` 구간): `/__seats/warm`으로 먼저 이동하고, 좌석맵 `fetch`에 `priority:'low'`·`credentials:'omit'`, 목록 `fetch`에 `priority:'low'`·`credentials:'same-origin'`·`cache:'no-cache'`, 자산 `fetch`에 `priority:'low'`·`credentials:'same-origin'`이 있다. 미리 받기 창 뒤에 `page.goto(path)`가 있고, `firstPaintMs`는 좌석 페이지의 `navStart`부터 센다.
8. `F081P ⑧ 좌석맵 패키지는 늦게 싣고 미리 받기 목록에 넣지 않는다`
   - 정적 확인(`seats/page/main.ts`): `createSeatMap`을 맨 위에서 가져오지 않고 `await import(...)`로 가져온다. `new Worker(...)`는 남는다. `seatPreloadAssets`는 픽스처의 첫 화면 스크립트·스타일시트만 담고, 그 밖의 청크를 이름으로 더하지 않는다.
   - 브라우저 확인 `⑩`에서 실제 빌드의 미리 받기 목록에 worker·좌석맵 청크가 없고, 잰 구간의 전송 기록에는 미리 받은 목록에 없는 `.js`(좌석맵 청크·Worker)가 있으며, 데운 자산은 없다.
9. `F081P ⑨ 미달 판정도 두 모드와 보고서를 끝까지 남긴다`
   - `judgeMode`가 `fail`을 내는 회차 묶음에서도 `summary`·`verdict`가 있고 `unknown`이 아니다. 정적 확인: `lab.spec.mjs`의 Worker 단언이 `not.toBe('unknown')`이고, `fail`을 `unknown`으로 바꾸지 않는다. `F081-12`는 `not unknown`이면 파일을 쓴다.
10. `F081P ⑩ 미리 받은 캐시 1회 확인(브라우저, Docker 없음)`
    - `tools/web-checks`에서 `PEAKET_LAB_REPS=1 PEAKET_LAB_CACHE=warm PEAKET_LAB_NETWORK=1 pnpm run seatmap-lab`.
    - 통과 조건: `worker.json`·`canvas.json`의 `cache:'warm'`, `official:true`, `warm.complete:true`, 잰 구간 `transfer.layout:null`, `refetchedWarm:[]`, `firstPaintMs>0`, vitals `status:'ready'`, 두 모드 파일·`summary.json`·`report.md`가 있다. 판정이 `fail`이어도 이 확인은 통과한다(값은 T2 몫). `warm.complete:false`나 `refetchedWarm`이 비지 않으면 실패다.
11. `F081P ⑪ 빈 캐시 참고 1회 확인(브라우저, Docker 없음)`
    - `PEAKET_LAB_REPS=1 PEAKET_LAB_CACHE=cold PEAKET_LAB_NETWORK=1 pnpm run seatmap-lab`.
    - 통과 조건: `cache:'cold'`, `official:false`, `warm:null`, 잰 구간 `transfer.layout`이 있다(좌석맵 파일을 실제로 받았다), 보고서에 '빈 캐시(최악의 경우 참고, FE-T10 판정 아님)'가 있다. 판정이 `fail`이어도 이 확인은 통과한다. 이 실행은 warm 실행 뒤에 하지 않는다(뒤에 하면 `report.md`가 cold로 덮인다. 게이트 순서는 §10).

## 8. 손댈 파일

| 파일 | 역할 | 무엇 |
| --- | --- | --- |
| `docs/review/plans/F-08-1-preload.md` | 계획 | 이 파일 |
| `tools/web-checks/seats/preload-lab.test.mjs`(새) | 시험 | `F081P ①`~`⑨` |
| `tools/web-checks/seats/preload.mjs`(새) | 구현 | 목록 선택 순수 함수·상수 |
| `tools/web-checks/seats/lab-judge.mjs` | 구현 | `warmOf`·`refetchOf`·`preloadSummary`·캐시 무효 규칙·`summary.cache/official` |
| `tools/web-checks/seats/server.mjs` | 구현 | 목록·warm 페이지·캐시 헤더·`preload` 로그·`kind:'list'` 전송 줄 |
| `tools/web-checks/seats/lab.spec.mjs` | 시험(고침) | 미리 받기 창·캐시 기록·보고·미달에도 끝까지. 이름이 `*.spec.*`이라 `tools/ci/roles-check.mjs`가 시험 파일로 본다. 시험 고침 커밋(`F081P-LABSPEC-1`)이 맡고 구현은 건드리지 않는다 |
| `tools/web-checks/seats/page/main.ts` | 구현 | 좌석맵 패키지 `await import`(진입 JS와 분리) |
| `tools/web-checks/seats/net-transfer.test.mjs` | 시험(기존 고침) | F081-16 ①의 `cache-control` 단언을 §5.3의 새 계약으로. ③의 전송 줄 수는 목록을 부르지 않으므로 그대로 |
| `tools/web-checks/seats/vite.config.mjs` | 구현 | `base`를 `'/'`로 바꿔 미리 받기 목록 규칙(같은 출처 `/`로 시작)과 맞춘다. 동적 가져오기는 롤업이 `src-*.js`로 갈랐고 진입 `index-*.js`만 목록에 들어간다(`manualChunks` 불필요) |
| `tools/web-checks/seats/lab-judge.test.mjs` | 시험(기존, 필요할 때만) | `summarizeMode`의 새 칸 때문에 기존 단언이 깨지면 최소한만 고친다. 새 캐시 시험은 `preload-lab.test.mjs`에 둔다 |

- 제품 코드(`apps/`, `packages/seatmap/src`, queue-room)는 바꾸지 않는다. `seats/page/main.ts`는 검사 하네스다.
- 새 패키지 의존성은 더하지 않는다. `@playwright/test`·Node 표준 라이브러리만 쓴다.
- 시험 담당은 `preload.mjs`를 만들지 않는다(구현 담당 몫). 시험 파일은 새 모듈이 없어도 읽히고 각 시험이 '함수가 없다'로 실패하게 `await import`와 `typeof`를 쓴다(F-08-1-net의 `net-transfer.test.mjs` 방식).

## 9. 실패 확인

시험 담당이 시험 커밋 뒤 채운다. 제품 코드는 아직 바꾸지 않는다. `skip`·`only`·`retry`·고정 대기는 쓰지 않는다.

| 명령(`tools/web-checks`) | 기대 | 한 줄 까닭 |
| --- | --- | --- |
| `node --test seats/preload-lab.test.mjs` | 시험 9, 실패 9, 통과 0 | `preload.mjs`·새 `lab-judge` 함수가 아직 없다(`typeof` 단언에서 실패). 파일 읽기·문법 오류로 죽지 않는다 |
| `node --test seats/net-transfer.test.mjs` | F081-16 ①이 실패, 나머지 통과 | 서버가 아직 `no-store`를 주는데 시험이 `immutable`을 단언한다 |
| `node --test seats/lab-judge.test.mjs seats/configs.test.mjs` | 전부 통과 | 기존 판정·설정은 바꾸지 않는다(`cache` 없음 = cold) |
| `pnpm test` | 새 파일·F081-16 ①만 실패 | 나머지 web-checks 단위 시험은 기준선 그대로 |

- 실제 명령·시험 수·실패 수·까닭 한 줄은 시험 커밋 본문과 이 절에 적는다. 브라우저 확인 `⑩`·`⑪`은 구현 전 트리에는 미리 받기 단계가 없어 `⑩`이 성립하지 않는다. 구현 뒤에 돌린다(시험 파일이 아니다).

**실행 결과(2026-12-11 19:48~20:00 KST, 시험 담당 `ses_d9b4fc266ffecxOSvmdBSw9uGL`, 구현 전 기준 트리 `215e029e7` + 이 시험 커밋, Docker·kind·k6 없음)**

| 명령(`tools/web-checks`) | 결과 | 까닭 한 줄 |
| --- | --- | --- |
| `node --test seats/preload-lab.test.mjs` | 시험 9, 통과 0, 실패 9 | 새 모듈·함수·규칙이 아직 없다: ① `preload.mjs` 없음, ② 서버가 아직 모두 `no-store`, ③④⑥ `warmOf`·`refetchOf`·`preloadSummary` 없음, ⑤ `invalidReason`이 `cache:'lukewarm'`을 통과시킴, ⑦ `lab.spec.mjs`에 `// F081P warm` 창이 없음, ⑧ `page/main.ts`가 `createSeatMap`을 맨 위에서 정적으로 가져옴, ⑨ `lab.spec.mjs`의 Worker 단언이 아직 `not.toBe('fail')` |
| `node --test seats/net-transfer.test.mjs` | 시험 9, 통과 8, 실패 1 | F081-16 ①만 실패: 서버가 좌석맵 파일·해시 자산에 아직 `no-store`를 주는데 시험이 §5.3의 `immutable`을 단언한다. F081-15 ①②·F081-16 ②~④·F081-17 ①~③은 통과 |
| `node --test seats/lab-judge.test.mjs seats/configs.test.mjs` | 시험 9, 통과 9, 실패 0 | 기존 판정·설정은 그대로다(`cache` 없음 = cold 호환). 새 캐시 시험은 `preload-lab.test.mjs`에만 둔다 |
| `node --test seats/net-transfer.test.mjs seats/lab-judge.test.mjs seats/configs.test.mjs` | 시험 18, 통과 17, 실패 1 | 위 F081-16 ① 하나뿐이다 |
| `pnpm test`(web-checks 전체) | 시험 195, 통과 185, 실패 10 | 새 파일 9개 + F081-16 ①. 나머지 web-checks 단위 시험은 기준선 그대로다(루트 `node_modules`를 설치한 뒤라 `[ASVS v5.0.0-15.1.2]` 환경 실패는 없다) |
| `node --check seats/preload-lab.test.mjs`·`node --check seats/net-transfer.test.mjs` | 통과 | 문법 오류 없음. 실패는 파일 없음·단언 불일치 때문이고, 모듈 연결 오류로 죽지 않는다 |

- `F081P ⑩`·`⑪`은 **미실행**이다. 구현 전 트리에는 `PEAKET_LAB_CACHE`·미리 받기 창·`cache`/`warm` 기록이 없어 `⑩`의 통과 조건(`cache:'warm'`, `warm.complete:true`, `transfer.layout:null`, `refetchedWarm:[]`)을 만들 수 없다. 로컬 Playwright Chromium은 있으나(ms-playwright `chromium-1248`), 계획 §9·§10대로 이 두 1회 확인은 구현 뒤 구현 담당이 돌린다. 돌리지 않은 실행을 돌렸다고 적지 않는다.
- 브라우저 확인 `⑩`·`⑪`의 값은 1회 확인이며 FE-T10 판정이 아니다. T2(공식 20회)는 측정 창 보류(R-955) 뒤 별도 갈래다.

**실행 결과(2026-12-11 20:35 KST, 시험 고침 트리 = 시험 리뷰 `3cd08ca7d` + `lab.spec.mjs`만 옮긴 이 커밋, Docker·kind·k6 없음)**

| 명령(`tools/web-checks`) | 결과 | 까닭 한 줄 |
| --- | --- | --- |
| `node --test seats/preload-lab.test.mjs` | 시험 9, 통과 2, 실패 7 | 랩 원문(`lab.spec.mjs`)을 시험 쪽으로 옮겨 ⑦(`// F081P warm` 창)·⑨(Worker `not.toBe('unknown')`)가 초록불이 됐다. 남은 빨강은 모두 구현 몫이다: ① `preload.mjs` 없음, ② 서버가 아직 `no-store`, ③④⑥ `warmOf`·`refetchOf`·`preloadSummary` 없음, ⑤ `invalidReason`이 모르는 캐시를 통과시킴, ⑧ `createSeatMap` 정적 가져오기 |
| `node --test seats/net-transfer.test.mjs seats/lab-judge.test.mjs seats/configs.test.mjs` | 시험 18, 통과 17, 실패 1 | F081-16 ①(좌석맵 파일 캐시 머리글: 실제 `no-store`, 기대 `public, max-age=31536000, immutable`) 하나뿐이다. 구현이 §5.3의 머리글을 넣으면 초록불이 된다 |

- ⑦·⑨가 구현 전에 초록불인 것은 정상이다. 이 두 시험은 고정 시험(`preload-lab.test.mjs`)이 **랩 원문**을 읽어 미리 받기 창·보고 꼴을 확인하므로, 그 원문을 시험 쪽 고침 커밋이 넣었기 때문이다. 나머지 ①~⑥·⑧은 구현이 맞춰야 한다(§15 `### 시험 고침`).

**실행 결과(2026-12-11 20:45~21:00 KST, 구현 담당 `ses_d9b2fe36bffebLHBPB7vLi0nwb`, 시험 고정 `2cc1612dd` 위, Docker·kind·k6 없음)**

| 명령(`tools/web-checks`) | 결과 | 까닭 한 줄 |
| --- | --- | --- |
| `node --test seats/preload-lab.test.mjs` | 시험 9, 통과 9, 실패 0 | `preload.mjs`·새 판정 함수·서버 캐시 계약·`page/main.ts` 동적 가져오기가 고정 시험 기대대로 맞았다. `lab.spec.mjs`는 시험 쪽 판을 그대로 썼다 |
| `node --test seats/net-transfer.test.mjs seats/lab-judge.test.mjs seats/configs.test.mjs` | 시험 18, 통과 18, 실패 0 | F081-16 ①이 새 캐시 계약으로 통과하고, 기존 판정·설정은 그대로다 |
| `pnpm test`(web-checks 전체) | 시험 195, 통과 195, 실패 0, 건너뜀 0 | 새 9개를 더한 전체가 초록불이다 |
| `node --check seats/preload.mjs`·`server.mjs`·`lab-judge.mjs`·`lab.spec.mjs` | 통과 | 문법 오류 없음 |
| `pnpm run seats`(S-T21·S-T31 ⑥, Chromium) | 3/3 통과(42.8초) | 동적 가져오기 뒤에도 좌석 화면이 같은 동작을 한다 |

- 구현은 `backup/f081p-impl-024b2320`에서 `preload.mjs`(새)·`server.mjs`·`lab-judge.mjs`·`page/main.ts`·`vite.config.mjs` 다섯 파일만 다시 적용했다. `lab.spec.mjs`는 HEAD 판(`a6cf77cc…`)을 쓴다.
- 브라우저 1회 확인 `⑩`·`⑪`은 구현 뒤 돌렸다. 결과는 §15 `### 구현`과 `## 구현`에 적었다. 둘 다 1회 값이며 공식 20회(T2)가 아니다.

## 10. 게이트

`tools/web-checks`에서 `pnpm install --frozen-lockfile`을 먼저 한다(이 작업 공간은 뿌리와 잠금 파일이 다르다).

| 명령 | 무엇 |
| --- | --- |
| `node --test seats/preload-lab.test.mjs` | `F081P ①`~`⑨` |
| `node --test seats/net-transfer.test.mjs seats/lab-judge.test.mjs seats/configs.test.mjs` | 전송·판정·설정 회귀 |
| `pnpm test` | web-checks 단위 시험 전체(기존 수 + 새 9) |
| `node --check seats/preload.mjs` / `node --check seats/server.mjs` / `node --check seats/lab.spec.mjs` | 문법(파일마다 하나씩) |
| `PEAKET_LAB_REPS=1 PEAKET_LAB_CACHE=cold PEAKET_LAB_NETWORK=1 pnpm run seatmap-lab` | 빈 캐시 참고 경로. 먼저 돌려 `report.md`를 cold로 두었다가 아래 warm이 덮는다 |
| `PEAKET_LAB_REPS=1 PEAKET_LAB_CACHE=warm PEAKET_LAB_NETWORK=1 pnpm run seatmap-lab` | 미리 받은 캐시 경로. 마지막 결과 파일이 warm이 된다 |
| `pnpm run seats` | S-T21·S-T31 ⑥ 화면 회귀(동적 가져오기 뒤에도 같은 동작) |
| 루트에서 `pnpm exec eslint tools/web-checks/seats/preload.mjs tools/web-checks/seats/preload-lab.test.mjs tools/web-checks/seats/server.mjs tools/web-checks/seats/lab.spec.mjs tools/web-checks/seats/lab-judge.mjs tools/web-checks/seats/page/main.ts` | 린트 |
| 루트에서 `python tools/doc-check/check_all.py` | 문서 점검(이 계획·기록) |
| 루트에서 `node tools/ci/roles-check.mjs --base origin/develop --head feature/f081-preload` | 역할·차례·꼬리말(감독이 합치기 전에) |

- Docker·kind·k6·T2·공식 20회·측정 창은 돌리지 않는다. `seatmap-lab`의 두 1회 실행은 4131 포트가, `pnpm run seats`는 4130 포트가 빈 것을 확인하고 돌린다. 낡은 서버가 4131에 남아 있으면 `preload` 칸이 없어 랩이 큰 소리로 실패한다(조용히 빈 캐시를 재지 않는다).
- 1회 실행의 값은 `잠정`이고 FE-T10 판정으로 부르지 않는다. 게이트는 '도구가 도는지·캐시에서 오는지·파일을 남기는지'만 본다.

## 11. 크기와 차례(B), 기록 R, 다음 트레인

- **크기 어림**: 계획 0.25일, 시험 0.3일, 시험 리뷰 0.2일, 구현 0.5일, 게이트·1회 확인 0.25일. 합 1.5일 [가정]. T2는 별도(측정 창).
- **차례(B등급, ADR-0372)**:
  1. 계획(이 커밋).
  2. 시험: `preload-lab.test.mjs`(새)와 `net-transfer.test.mjs`의 F081-16 ① 고침. 기준 트리에서 실패를 본다.
  3. 시험 리뷰: 시험·계획·정본·지시서만 보고 판정 기준과 단언을 대조한다. B등급은 구현 뒤 코드 리뷰를 하지 않는다.
  4. 시험 고정: 지적 반영(`Fix-By: test`·`Finding:`) 뒤 고친 곳만 다시 본다.
  5. 구현: 고정된 시험이 통과할 때까지. 시험 파일은 고치지 않는다. `## 시험 결과`를 이 파일에 적는다.
  6. 게이트 §10.
- **커밋 꼬리말**: 역할마다 `Role: plan|test|review|impl|record`·`Agent-Session`·`Agent-Model`·`Batch: F-08-1-preload`. 리뷰 반영은 `Fix-By: test`와 `Finding:`을 더한다. 계획 커밋 제목은 `docs(plan): F-08-1-preload — 측정 랩의 미리 받기 단계를 계획한다 (F-08-1, FE-T10)`.
- **기록 R**: 기록 담당이 기록 직전에 `node tools/ci/records.mjs --next-r`로 번호를 읽는다(계획 작성 시점 **R-1023**, 2026-12-11 `9113c7a06`). 기록 커밋 본문에 `정합 점검: | R-NNNN | … |` 행을 쓰고, 이어서 `node tools/ci/records.mjs`로 `docs/review/consistency-review.md`·`docs/00-summary.md` §4를 맞춘다. `docs/PROGRESS.md` 진행 로그 한 줄, `docs/BUILD_ORDER.md` F-08-1 줄 꼬리에 T1 완료·T2 남음을 한 줄, `docs/lanes/lane4.md` 한 줄, 이 계획의 결과 절을 같은 기록 커밋에 넣는다.
- **다음 트레인**: 이 갈래는 푸시·합치기하지 않는다. 감독이 기록 뒤 다음 트레인에 모아 `develop`으로 올린다(기준 트레인 커밋 `9113c7a06`). T2는 측정 창 보류(R-955)가 풀린 뒤 별도 갈래에서 한다.
- **하지 않는 것**: T2 20회, Docker·kind, 측정 창, 성능 장부 기록, 다른 PC, 제품 코드·정본 값 변경, `docs/review/measurements/F-08-1.md` 수정.

## 12. 완료의 정의

1. 이 계획이 있고, `F081P ①`~`⑨` 시험과 `⑩`·`⑪` 브라우저 확인 방법이 있다.
2. 시험 담당이 기준 트리에서 `F081P` 9개와 F081-16 ①의 실패를 봤고, 시험 리뷰가 고정했다.
3. 랩이 회차마다 (a) 제품과 같은 목록·좌석맵·자산 요청으로 미리 받고, (b) 잰 구간은 좌석 화면 이동부터 시작하며, (c) 데운 자원을 다시 받으면 무효로 세고, (d) Worker·좌석맵 패키지·스냅샷·HTML은 데우지 않는다.
4. 결과 파일에 `cache`·`official`·`warm`이 있고, `cold` 참고 실행이 그대로 돌아간다. 1회 확인에서 warm은 캐시 적중(`transfer.layout:null`, `refetchedWarm:[]`), cold는 좌석맵 파일 전송이 있다.
5. §10 게이트가 통과하고, `roles-check`가 통과하며, 기록 R이 `--next-r`로 확인한 번호와 맞는다.
6. 푸시하지 않았고, 다른 갈래의 미완 변경을 건드리지 않았다. T2·Docker·kind·측정 창을 돌리지 않았다.

## 13. 리스크와 열린 질문

| 위험 | 어떻게 드러나나 | 어떻게 다루나 |
| --- | --- | --- |
| 랩만의 차이(진입 묶음 vs Next 첫 화면) | `F081P ⑧`·`⑩`에서 미리 받은 목록에 좌석맵 패키지가 없고, 잰 구간에 그 청크가 보인다 | 동적 가져오기로 가른다. 안 갈라지면 `manualChunks`(랩 전용) 또는 멈추고 보고 |
| 캐시 쓰기 경합(데웠는데 다시 받음) | `⑩`의 `refetchedWarm`·`transfer.layout` | 두 애니메이션 프레임으로 기다리고, 그래도 나면 무효로 세고 멈춘다. 고정 대기를 늘리지 않는다 |
| 캐시가 대표적이지 않음(첫 방문·여러 방문) | `cache:'warm'`은 회차마다 새 문맥+미리 받기다. 실제 사용자의 두 번째 방문 캐시와 다르다 | 보고에 '첫 방문 뒤 대기실에서 데운 상태'라고 적는다. 여러 방문 캐시는 이 랩이 아니다 |
| 낡은 서버 재사용 | `preload` 칸 없음·목록 404 | 랩이 시작할 때 throw. 조용한 빈 캐시 금지 |
| TLS preconnect 미모델 | 랩은 같은 출처 HTTP | 제품보다 약간 보수적(느림)이라고 보고에 적는다. 첫 그림 한도를 바꾸지 않는다 |
| CDN 압축 수준 차이 | 랩 br 품질 11·gzip 6, 제품 CDN 값 모름 | `docs/review/plans/F-08-1-net.md` §8 그대로. 보고에 전송 줄을 남긴다 |
| 시험 페이지 변경이 S-T21을 깨뜨림 | `pnpm run seats` 실패 | 동적 가져오기 차례를 고치고, 페이지 준비 신호를 `ready`로 유지한다. S-T21 시험은 고치지 않는다 |
| 1회 값 오해 | `provisional:true` | 보고·기록에 '1회 확인, 공식 아님'을 적는다. T2 전에는 FE-T10 통과로 쓰지 않는다 |

- **열린 질문**: ① Vite 빌드가 좌석맵 패키지를 실제로 분리하는지(구현 뒤 `dist`를 보고 확인). ② 미리 받기 창에서 `priority:'low'`가 Playwright Chromium에서 받아들여지는지(무시해도 요청은 간다). ③ T2에서 Canvas를 다시 잴지(공식은 Worker). ④ 다른 PC 배수.

## 14. 하지 않는 것

- T2 공식 20회, 공식 판정, 성능 장부 기록, 다른 PC 측정.
- Docker·kind·k6, 측정 창(R-955) 재개.
- 제품 코드(`apps/web`, `packages/seatmap`, queue-room)·정본 값·FE-T10 한도·§5.8 예산 변경.
- 이미지 preload(ADR-0199)·라우트 prefetch·서비스 워커·API preload 추가.
- `docs/review/measurements/F-08-1.md`의 2026-12-08 값을 고치거나 새 값으로 바꾸기.
- S-T21·S-T31 ⑥ 시험의 뜻 바꾸기(페이지 회귀만 확인).

## 15. 리뷰

### 시험 리뷰

- **리뷰 담당**: `opencode-f081p-review`(`ses_d9b3de52dffeqkUSi1blXfe3G2`, deepseek-v4.1-flash), 2026-12-11. 대상: 시험 커밋 `d4d33d74a`의 `tools/web-checks/seats/preload-lab.test.mjs`(새, 시험 9개)와 `tools/web-checks/seats/net-transfer.test.mjs`의 F081-16 ① 고침. 계획 §5~§8·§15와 정본(`docs/frontend.md` §2.5 캐시 표·§5.1·§5.2·§5.9·§5.17 FE-T10, `docs/devops.md` §6.6, ADR-0446·ADR-0216·ADR-0063), 제품 `apps/web/queue-room/src/live/preload.ts`·`apps/web/scripts/seat-preload.mjs`를 대조했다. Docker·kind·k6·브라우저는 쓰지 않았다.

- **판정: 조건부 통과(높음 0·중간 0·낮음 5) — 시험 동작은 고정하고 구현을 시작할 수 있다.** `F081P ①`~`⑨`가 모두 의도한 까닭으로 실패하고, 단언 값은 정본에서 왔으며, 거짓 통과·skip·only·retry·고정 대기·바깥 네트워크가 없다. 낮음 다섯은 시험 기대를 바꾸지 않는 기록 누락(TR-01)·구현 꼴(TR-02~04)·정적 확인의 한계(TR-05)다. TR-01은 시험 고정 때 계획 §15에 한 줄 보태는 것으로 닫고, 구현은 지금 시작할 수 있다.

- **직접 실행한 결과(2026-12-11, `tools/web-checks`, Node 24.18.0, Docker·kind·k6 없음)**:
  - `node --test seats/preload-lab.test.mjs` → **시험 9, 통과 0, 실패 9**. 첫 단언: ① `seats/preload.mjs에 PRELOAD_LIST_URL이 없다`, ② `.../seatmap-layouts/1.json: docs/frontend.md §2.5의 immutable 값`(실제 `no-store`), ③ `lab-judge.mjs에 warmOf가 없다`, ④ `refetchOf가 없다`, ⑤ `/캐시/` 불일치(`cache:'lukewarm'`을 통과시킴), ⑥ `preloadSummary가 없다`, ⑦ `one()에 '// F081P warm' 표시가 없다`, ⑧ `createSeatMap을 맨 위에서 정적으로 가져온다`, ⑨ `lab.spec.mjs가 Worker 판정에 '실패 아님'을 단언한다`. 문법·모듈 연결 오류로 죽지 않았다.
  - `node --test seats/net-transfer.test.mjs seats/lab-judge.test.mjs seats/configs.test.mjs` → **시험 18, 통과 17, 실패 1**. 실패는 F081-16 ① 하나: 좌석맵 파일의 `cache-control` 실제 `no-store`, 기대 `public, max-age=31536000, immutable`.
  - `node --test "seats/*.test.mjs"` → 시험 27, 통과 17, 실패 10(새 9 + F081-16 ①). `pnpm test`(web-checks 전체) → **시험 195, 통과 185, 실패 10, 건너뜀 0** — 계획 §9의 기록과 같다.
  - 뿌리 ESLint(시험·`lab.spec.mjs`·`lab-judge.mjs`·`server.mjs`·`page/main.ts`) → **오류 0**(경고 1: `page/main.ts`는 뿌리 설정 범위 밖). `python tools/doc-check/check_all.py` → **오류 0, 경고 23, 통과**. `git diff --check` → 깨끗함.

- **①~⑨의 실패 까닭과 구현 훅**

| 시험 | 기준 트리 첫 실패 | 구현이 맞출 것(계획 §5) |
| --- | --- | --- |
| ① | `preload.mjs`가 없어 `PRELOAD_LIST_URL`이 `undefined` | §5.2 선택 규칙(문서 차례·중복 한 번·같은 출처 `/`·`..` 없음·`.js`/`.css`만), 첫 스크립트 없으면 throw |
| ② | 좌석맵 응답이 `no-store` | §5.3 캐시 헤더, `/_q/seat-preload.json` `{v:1,assets}`, `/__seats/warm`, log `preload`, `kind:'list'`, warm 무기록 |
| ③ | `warmOf` 없음 | 목록·좌석맵·자산 완전성, `listOk:false`·빈 기록 → 무효, 망 흉내 identity → 무효 |
| ④ | `refetchOf` 없음 | 데운 자산만(같은 열쇠 한 번), warm `invalidReason`의 재전송·미리 받기 규칙, cold/옛 기록 호환 |
| ⑤ | `cache:'lukewarm'`을 통과시킴 | 모르는 캐시·warm 기록 없음/불완전 무효, 0건·null unknown |
| ⑥ | `preloadSummary` 없음 | `cache`·`official`·`layout`·`list`·`assets`, `summarizeMode` 칸, `lab.spec.mjs` 회차 기록·결과 파일·보고서 |
| ⑦ | `one()`에 `// F081P warm` 없음 | warm 페이지 → 제품과 같은 fetch 옵션 → `page.goto(path)`, `arrayBuffer`, `navStart`, CACHE 기본 warm |
| ⑧ | `createSeatMap` 정적 import | `await import('...seatmap/src/index')`, `new Worker` 유지, 목록에 Worker·좌석맵 청크 없음 |
| ⑨ | `not.toBe('fail')` | 결과 파일을 쓴 뒤 `not.toBe('unknown')`, fail이어도 보고서·요약 남김 |

- **계획 구현으로 시험을 고치지 않고 통과하는가: 그렇다.** 위 구현 훅을 채우면 ①~⑨가 통과한다. ⑩·⑪은 시험이 아니라 구현 뒤 1회 확인이다. ④의 `invalidReason`은 warm 회차에서 기존 `network` 전송 규칙(`transfer.layout` 필수)을 건너뛰고 `warm` 기록으로 압축을 봐야 정상 warm 회차가 무효로 나오지 않는다(§15에 적힌 대로). cold·`cache` 없음은 기존 규칙 그대로다.

- **동적 불러오기·`typeof` 가드는 정당하다.** `loadPreload()`는 `preload.mjs`가 없을 때만 `null`을 돌려주고, 각 시험이 첫 단언으로 상수·함수의 존재를 확인한다. 숨은 skip이나 단언 약화가 아니고, F-08-1-net의 `net-transfer.test.mjs`가 받은 방식과 같다. 다만 `preload.mjs`가 잘못된 의존을 가져올 때의 `ERR_MODULE_NOT_FOUND` 메시지에도 `preload.mjs`가 들어가 `null`로 삼켜질 수 있어 '함수 없음'으로 보일 수 있다. 그래도 초록불은 아니므로 거짓 통과는 아니고, 구현은 `preload.mjs`를 의존 없는 순수 함수로 둔다(계획 §6.1·§8).

- **F081-16 ①의 새 캐시 계약은 제품 헤더와 맞는다.** 좌석맵 파일 `public, max-age=31536000, immutable`은 `docs/api/openapi.yaml:5316`과 `apps/web/scripts/mock-api.mjs:795`가 같은 값을 쓰고, 해시 자산은 `docs/frontend.md` §2.5(325행)의 `/_next/static/*`·`/_q/assets/*` 값이며, 좌석 화면 HTML `private, no-store`는 같은 표 305행, 목록 `no-cache`는 `docs/devops.md` §6.6(577행)이다. 랩의 `/assets/*`는 제품 `/_next/static/*`의 대역이고 `/index.html`은 좌석 화면 HTML의 대역이다. F081-16 ①은 좌석맵·JS·HTML만 보고, 목록·CSS·Worker는 `F081P ②`가 본다. 두 시험이 합쳐 계약을 덮는다.

- **안티패턴 점검**: skip·only·retry·고정 대기(`waitForTimeout`·`setTimeout`)가 없고, 바깥 네트워크를 부르지 않는다(127.0.0.1 빈 포트 0, `finally`에서 서버·임시 폴더 정리). 0건·null은 `unknown`/무효로 막고, `deepEqual`·정확한 문자열 단언을 쓴다. 서버 시험은 실제 포트를 잠깐 열지만 F-08-1-net의 `server.mjs` 시험과 같은 경계이고, 헤더를 날 바이트로 보려면 필요하다. `// real-time` 예외 표기는 없으나 이 저장소의 선례를 따랐고, 바깥 의존이 없어 불안정 위험은 낮다.

- **⑩·⑪은 정직하게 미실행이다.** 계획 §9의 실행 결과가 `F081P ⑩`·`⑪`을 미실행으로 적고, 그 까닭(구현 전 트리에는 `PEAKET_LAB_CACHE`·미리 받기 창·`cache`/`warm` 기록이 없어 ⑩의 통과 조건을 만들 수 없다)과 사후 조건(⑩: `cache:'warm'`·`official:true`·`warm.complete:true`·`transfer.layout:null`·`refetchedWarm:[]`·`firstPaintMs>0`·`vitals.status:'ready'`·두 모드 파일·`summary.json`·`report.md`; ⑪: `cache:'cold'`·`official:false`·`warm:null`·`transfer.layout` 있음·보고서의 빈 캐시 문구)이 수치로 적혀 있다. 게이트 §10은 cold를 먼저, warm을 마지막에 돌려 `report.md`가 warm으로 남는다 — ⑪의 'warm 뒤에 하지 않는다'와 같다. 구현 뒤 이 순서를 지킨다.

- **조건(구현이 지킬 것, 시험 기대는 바꾸지 않는다)**

| 번호 | 정도 | 지적 | 길 |
| --- | --- | --- | --- |
| F081P-TR-01 | 낮음 | `refetchOf`가 같은 열쇠를 한 번만 내는 것과 `warmOf`/`refetchOf`가 `null`·비배열을 빈 기록으로 보는 것이 시험 ③④에만 있고 계획 §15·시험 머리에 없다. 계획 §6.2를 글자대로 읽어 중복을 내거나 `null`에서 던지는 구현은 맞아도 실패한다(거짓 통과 아님). | 시험 고정 때 §15 '시험 이의'에 한 줄로 적고, 구현은 그 꼴을 따른다. |
| F081P-TR-02 | 낮음 | ⑦은 `one()`의 `// F081P warm` 구간 안에 세 `fetch`가 **글자로** 있어야 한다. 도우미 함수로 빼거나 옵션을 공유 변수로 묶으면 맞는 구현도 실패한다. | 구현은 세 fetch와 리터럴 옵션을 그 구간에 인라인으로 둔다. 실제 실행은 ⑩이 본다. |
| F081P-TR-03 | 낮음 | ⑧이 동적 가져오기 지정자를 `seatmap/src/index`(작은/큰따옴표)로 고정한다. `@peaket/seatmap`은 `tools/web-checks`에 연결되어 있지 않아 빌드도 안 되므로 현실적으로 이 경로가 맞지만, 백틱·별칭은 실패한다. | 구현은 지금의 상대 경로를 그대로 `await import('../../../../packages/seatmap/src/index')`로 옮긴다. |
| F081P-TR-04 | 낮음 | ⑥·⑨의 정적 확인이 `one()`·`summary` 변수 이름, `expect(summary.n`, `${name}.json`을 쓰는 `writeFileSync(new URL(...))` 꼴, F081-11/12 시험 이름에 묶여 있다. 회차 변수나 쓰기 꼴을 바꾸면 맞는 구현도 실패한다. | 구현은 그 이름·차례를 유지하고, 결과 파일을 쓴 뒤에 단언한다. |
| F081P-TR-05 | 낮음(한계) | ⑦·⑧은 정적 확인이라 fetch의 실제 실행과 Vite의 청크 분리를 보지 않는다. ⑩이 그 몫을 맡는다. | ⑩의 통과 조건을 구현 뒤 그대로 돌린다. 실패하면 시험을 고치지 말고 멈춘다. |

- **구현 참고(시험 결함 아님)**: ②의 두 번째 `startSeatsServer`(첫 화면 스크립트 없는 `index.html`)가 반환 전에 실패해야 서버가 새지 않는다. 목록을 `listen` 전에 만들고, 목록이 비면 그 전에 throw한다. 목록은 정적 자산 지도·압축 대상(`packs`)에 넣지 않는다. 기존 F081-16 ②가 `compressions = 2×4`와 `encoded` 키 넷을 고정한다.

- **구현 시작 여부: 시작할 수 있다.** 시험 기대를 바꾸는 지적이 없고, TR-01은 계획 §15의 기록 한 줄, TR-02~05는 구현이 지킬 꼴이다. 구현 담당은 시험 파일을 고치지 않고, 시험이 정본과 어긋나 보이면 `### 시험 이의`에 적고 멈춘다. ⑩·⑪은 구현 뒤 계획 §10 순서(cold → warm)로 돌린다.

### 시험 고침(F081P-LABSPEC-1)

- **무엇이 어긋났나**: 구현 커밋 `024b23202`가 `tools/web-checks/seats/lab.spec.mjs`를 바꿔 역할 검사가 `[시험 파일] … 구현 커밋이 시험 파일 …를 바꿨다`로 막았다. 이 파일은 Playwright 랩 원문(하네스)이지만 이름이 `*.spec.*`이라 `tools/ci/roles-check.mjs`의 `isTestPath`가 시험 파일로 본다. 계획 §8이 이 파일을 구현 몫으로 적은 것이 틀렸다(선례 `dca9c5d71`, F-08-t1).
- **어떻게 풀었나**: 가지를 마지막 시험 리뷰 `3cd08ca7d`로 되돌리고, 구현 커밋은 `backup/f081p-impl-024b2320`에 보존했다. 그 커밋의 `lab.spec.mjs` 변경(+67/−10줄)만 이 고침 커밋(`Role: review-fix`, `Fix-By: test`, `Finding: F081P-LABSPEC-1`)으로 옮겼다. 내용은 그대로다: `PEAKET_LAB_CACHE`(기본 warm, cold는 빈 캐시 참고), `// F081P warm` 창의 세 fetch와 두 애니메이션 프레임, 회차 기록 `cache`/`warm`/`refetchedWarm`, 결과 파일·`summary.json`·`report.md`의 캐시·미리 받기·공식 조건 줄, Worker 단언 `not.toBe('unknown')`. §8의 '손댈 파일' 표에서도 이 파일을 `시험(고침)`으로 바로잡았다.
- **옮긴 뒤 기준선**: `seats/preload-lab.test.mjs` → 시험 9, 통과 2(⑦·⑨), 실패 7(①②③④⑤⑥⑧). ⑦·⑨는 랩 원문이 시험 쪽에 있어 초록불이고, 나머지는 모두 구현 몫이다. `seats/net-transfer.test.mjs`+`lab-judge`+`configs` → 18개 중 17 통과, F081-16 ① 하나 실패(§9).
- **구현 담당이 지킬 것**: 다시 쌓는 구현 커밋은 `lab.spec.mjs`를 건드리지 않고 `preload.mjs`·`server.mjs`·`lab-judge.mjs`·`page/main.ts`·`vite.config.mjs`만 쓴다. 이 커밋의 `lab.spec.mjs` 판을 그대로 쓴다.
- **뒤따르는 것**: 이 커밋은 시험 파일을 바꿨으므로 `Review-Of: test` **시험 재리뷰**가 필요하다. 재리뷰가 시험을 고정한 뒤 구현을 다시 쌓고, 그다음 게이트 §10을 돌린다. 이 고침 하나로 묶음이 끝난 것은 아니다.

### 시험 재리뷰(시험 고침 c82ae81a5)

- **리뷰 담당**: `ses_d9b3de52dffeqkUSi1blXfe3G2`(deepseek-v4.1-flash, 1차 시험 리뷰와 같은 세션의 재리뷰), 2026-12-11. 대상: 시험 고침 `c82ae81a5`(`docs/review/plans/F-08-1-preload.md`·`tools/web-checks/seats/lab.spec.mjs`). `Review-Of: test`.

- **판정: 시험 고정(통과), 새 지적 0.** 1차 리뷰의 조건부 통과를 닫는다. 시험 고침이 `lab.spec.mjs`만 시험 쪽으로 옮겼고, 그 판은 구현 커밋 `024b23202`의 것과 바이트까지 같다. `F081P ⑦`·`⑨`가 초록불이 됐고, 남은 빨강은 모두 구현 몫이다. 구현은 `lab.spec.mjs`를 건드리지 않고 나머지 파일만 다시 쌓을 수 있다.

- **확인한 것**:
  - `git hash-object tools/web-checks/seats/lab.spec.mjs`와 `git rev-parse backup/f081p-impl-024b2320:tools/web-checks/seats/lab.spec.mjs`가 둘 다 `a6cf77cc72404253c825782563999ef65d5f9277` — **바이트 동일**.
  - `node --test seats/preload-lab.test.mjs` → **시험 9, 통과 2(⑦·⑨), 실패 7(①②③④⑤⑥⑧)**. 남은 첫 단언: ① `preload.mjs` 없음, ② 좌석맵 `no-store`(기대 immutable), ③④⑥ `warmOf`·`refetchOf`·`preloadSummary` 없음, ⑤ `cache:'lukewarm'` 통과, ⑧ `createSeatMap` 정적 가져오기. 모두 구현 몫이다.
  - `node --test seats/net-transfer.test.mjs seats/lab-judge.test.mjs seats/configs.test.mjs` → **18, 통과 17, 실패 1**. F081-16 ①만: 좌석맵 `cache-control` 실제 `no-store`, 기대 `public, max-age=31536000, immutable`.
  - `python tools/doc-check/check_all.py` → 오류 0, 경고 23, 통과. `git diff --check` → 깨끗함.
  - `node tools/ci/roles-check.mjs --base origin/develop --head feature/f081-preload` → 실패 둘: `[차례] … review 커밋이 없다`(이 재리뷰 커밋 전까지)와 `[구성] … impl 커밋이 없다`. **`[시험 파일]` 실패는 없다** — `lab.spec.mjs`가 시험 파일로 분류되어 시험 쪽 고침이 통과한다.
  - 커밋 파일은 계획과 `lab.spec.mjs` 둘뿐이다. 구현 파일(`preload.mjs`·`server.mjs`·`lab-judge.mjs`·`page/main.ts`·`vite.config.mjs`)은 더하지 않았고 `preload.mjs`는 아직 없다.
  - `lab.spec.mjs` 내용: `// F081P warm` 창과 세 fetch 옵션(좌석맵 `low`·`omit`, 목록 `low`·`same-origin`·`no-cache`, 자산 `low`·`same-origin`), `arrayBuffer`, 두 애니메이션 프레임, `PEAKET_LAB_CACHE`(기본 warm, cold 참고), 회차 `cache`/`warm`/`refetchedWarm`, `${name}.json`의 `cache`·`official`·`preload`, `summary.json`의 `cache`·`official`·`preload`, `report.md`의 '캐시 조건'·'미리 받기'·'공식 조건' 줄, Worker/보고서의 `not.toBe('unknown')`가 그대로 있다. `not.toBe('fail')`은 계획 §6.4대로 뺐고 판정은 `summary.json`·`report.md`가 남긴다 — 보이지 않는 약화가 아니라 계획이 정한 바꿈이다.

- **TR-01**: §15 `### 시험 이의`에 `warmOf`·`refetchOf`의 null 허용과 `refetchOf` 중복 제거를 한 줄로 적었다(한 번). 1차 리뷰의 TR-01은 닫힌다.

- **구현이 다시 쌓을 것**: `backup/f081p-impl-024b2320`에서 `preload.mjs`(새)·`server.mjs`·`lab-judge.mjs`·`page/main.ts`·`vite.config.mjs`만 가져오고, `lab.spec.mjs`는 이 커밋의 판을 그대로 쓴다. `lab.spec.mjs`를 구현 커밋에 넣으면 roles-check가 다시 `[시험 파일]`로 막는다. 게이트 §10과 ⑩·⑪은 구현 뒤에 돈다.

### 구현(재적용, 2026-12-11)

- **구현 담당**: `opencode-f081p-impl`(`ses_d9b2fe36bffebLHBPB7vLi0nwb`, deepseek-v4.1-flash), 2026-12-11 20:45~21:05 KST. 시험 고정 `2cc1612dd` 위에서 `backup/f081p-impl-024b2320`의 다섯 파일만 다시 적용했다. `lab.spec.mjs`는 HEAD 판(`a6cf77cc…`)을 그대로 쓰고 구현 커밋에 넣지 않았다.
- **게이트**: `preload-lab` 9/9, 전송·판정·설정 18/18, web-checks 전체 195/195(건너뜀 0), `pnpm run seats` 3/3(42.8초), 뿌리 lint 오류 0, doc-check 오류 0(경고 23), `git diff --check` 깨끗함. roles-check는 **통과**(묶음 1개·커밋 6개, 실패 0, `[시험 파일]` 없음). 기록 역할은 이 검사의 필수가 아니며 묶음 완성 절차 몫이다.
- **브라우저 1회 확인(공식 아님)**: cold → 3/3(13.6초), worker/canvas 모두 `cache:'cold'`·`official:false`·`warm:null`·`transfer.layout` br 15,849B(원본 1,828,609B)·`refetchedWarm:[]`·`firstPaintMs` 1,491/1,259·`vitals.status:'ready'`·판정 `fail`. warm(마지막) → 3/3(15.3초), 모두 `cache:'warm'`·`official:true`·`warm.complete:true`(목록 받음·좌석맵 br·자산 1/1)·`transfer.layout:null`·`refetchedWarm:[]`·`firstPaintMs` 1,240/987·`vitals.status:'ready'`·`summary.n:1`·판정 `fail`. 둘 다 1회 값이며 T2도 FE-T10 판정도 아니다.
- **TR-01**: `### 시험 이의`의 한 줄(null 허용·같은 열쇠 한 번)을 그대로 따랐고, 새 이의는 없다. 상세한 바뀐 것·게이트·1회 확인 값은 아래 `## 구현`에 있다.

### 시험 이의

구현 담당이 채운다. 시험이 정본·계획과 어긋나 보이면 그 항목을 멈추고 여기에 적는다. 시험 담당이 시험에서 정한 것(계획이 모양을 정하지 않은 것. 바꾸려면 여기에 적는다):

- `warmOf(...)`는 `{complete, reason?, list, layout, assets:{expected, fetched, missing}}`을 내고, `list`는 목록 전송 줄을 받았는지(boolean), `layout`은 마지막 좌석맵 인코딩 문자열(`'br'`·`'gzip'`·`'identity'`·`null`), `assets.fetched`·`missing`은 서버 목록 차례를 지킨 배열이다.
- `preloadSummary(...)`는 `{cache, official, layout:{br,gzip,identity,none}, list, assets:{expected, fetched}}`를 내고, `list`는 목록을 받은 회차 수, `assets`는 회차를 더한 수다. 섞인 캐시 조건은 `/섞/`이 드러나는 Error로, 모르는 값은 `/캐시/`가 드러나는 Error로 던진다.
- 서버 캐시 헤더 값은 `public, max-age=31536000, immutable`(좌석맵·`/assets/*`), `private, no-store`(HTML), `no-cache`(목록)로 단언했다. `docs/frontend.md` §2.5·`docs/devops.md` §6.6의 값이다.
- `warmOf`의 `reason`은 목록이면 `/목록/`, 좌석맵이면 `/좌석맵/`, 빠진 자산이면 `/자산/`, 망 흉내의 원본 인코딩이면 `/압축 없이/`가 드러나야 한다. `invalidReason`의 warm 까닭은 `/미리 받기/`, 데운 좌석맵 재전송은 `/데운 좌석맵 파일을 망에서 다시 받았다/`, 데운 자산 재전송은 `/데운 자산을 망에서 다시 받았다/`다.
- `invalidReason`은 warm 회차에서 기존 `network` 규칙(잰 구간 `transfer.layout` 필수)을 적용하지 않는다. 대신 warm 기록(`warm.complete`·`warm.layout` 인코딩)으로 압축을 본다. `cache`가 없거나 `cold`면 기존 규칙 그대로다.
- `lab.spec.mjs`의 미리 받기 창은 `// F081P warm` 표시로 시작하고, 그 안의 `fetch`가 좌석맵 `{priority:'low', credentials:'omit'}`, 목록 `{priority:'low', credentials:'same-origin', cache:'no-cache'}`, 자산 `{priority:'low', credentials:'same-origin'}`을 쓴다. 잰 구간(`page.goto(path)` 뒤)에는 `fetch(`가 없다.
- `warmOf`·`refetchOf`는 `null`·비배열 기록을 빈 기록으로 보고, `refetchOf`는 같은 열쇠를 한 번만 낸다(F081P-TR-01). 시험 ③④가 그 꼴을 고정한다.

아직 이의 없음.

## 구현

구현 담당 `opencode-f081p-impl`(`ses_d9b2fe36bffebLHBPB7vLi0nwb`, deepseek-v4.1-flash)이 시험 재리뷰 `2cc1612dd` 위에서 2026-12-11 20:45~21:05 KST에 다시 적용했다. 시험 고침 `c82ae81a5`이 `lab.spec.mjs`를 시험 쪽으로 가져갔으므로, 구현은 `backup/f081p-impl-024b2320`의 다섯 파일만 쌓았다. 고정 시험(`preload-lab.test.mjs`·`net-transfer.test.mjs`)과 `lab.spec.mjs`는 고치지 않았다. Docker·kind·k6·공식 20회(T2)·측정 창은 쓰지 않았다.

### 바뀐 것

- `seats/preload.mjs`(새): `PRELOAD_LIST_URL`·`WARM_PAGE_URL`·`seatPreloadAssets`. 빌드한 `index.html`의 `<script src>`·`modulepreload`·`stylesheet`를 문서 차례대로 모아 같은 출처 `/` 경로·`..` 없음·`.js`/`.css`만 남기고 중복은 한 번만 담는다. 첫 화면 스크립트(.js)가 하나도 없으면 던진다. 의존 없는 순수 함수·상수만 둔다.
- `seats/server.mjs`: 귀를 열기 전에 `index.html`에서 목록을 만들고, 비면 `listen` 전에 던진다(서버 누수 없음). `/_q/seat-preload.json`을 `no-cache`·`{v:1,assets}`로, `/__seats/warm`을 스크립트 없는 HTML·`no-store`·무전송 줄로 낸다. 좌석맵 파일·`/assets/*`는 `public, max-age=31536000, immutable`, 좌석 화면 HTML은 `private, no-store`, 목록은 `no-cache`, 스냅샷·제어·404는 `no-store`. `/__seats/log`에 `preload`를 더하고 목록 응답은 `kind:'list'` 한 줄을 남긴다. 목록은 `packs`·압축 횟수에 넣지 않아 F081-16 ②의 `compressions = 2×4`가 그대로다.
- `seats/lab-judge.mjs`: `warmOf`·`refetchOf`·`preloadSummary`, `invalidReason`의 캐시 규칙(warm은 기존 `network` 전송 규칙 대신 미리 받기 기록의 압축과 데운 좌석맵 재전송을 본다), `summarizeMode`의 `cache`·`official`·`preload`. `cache`가 없거나 cold면 옛 규칙 그대로다(옛 결과 파일 재판정의 뜻이 바뀌지 않는다).
- `seats/page/main.ts`: `createSeatMap`을 `await import('../../../../packages/seatmap/src/index')`로 늦게 싣는다. 정적 가져오기는 타입 `FromWorker`만 남는다. `new Worker(...)`는 그대로다.
- `seats/vite.config.mjs`: `base`를 `'./'`에서 `'/'`로 바꿨다. 랩 서버가 뿌리(`/`)에서 내므로 목록 규칙(같은 출처 `/`로 시작)과 맞춘다. 빌드에서 좌석맵 패키지는 `src-*.js`(약 139KB)로 갈라져 진입 `index-*.js`(약 4.2KB)만 목록에 들어가고, Worker `worker-*.js`(약 142.6KB)도 목록에 없다.
- `seats/lab.spec.mjs`는 바꾸지 않았다. 시험 고침 `c82ae81a5`의 판(시험 재리뷰 `2cc1612dd`가 고정, `a6cf77cc…`)을 그대로 쓴다. `// F081P warm` 창·회차 `cache`/`warm`/`refetchedWarm`·보고 줄은 그 판에 있다.

### 게이트 결과

| 명령 | 결과 |
| --- | --- |
| `node --test seats/preload-lab.test.mjs` | 시험 9, 통과 9, 실패 0 |
| `node --test seats/net-transfer.test.mjs seats/lab-judge.test.mjs seats/configs.test.mjs` | 시험 18, 통과 18, 실패 0 |
| `pnpm test`(web-checks 전체) | 시험 195, 통과 195, 실패 0, 건너뜀 0 |
| `node --check`(preload·server·lab-judge·lab.spec) | 네 파일 통과 |
| `pnpm run seats`(S-T21·S-T31 ⑥, Chromium) | 3/3 통과(42.8초) |
| 뿌리 `pnpm lint` | exit 0(오류 0) |
| 뿌리 ESLint(바뀐 파일) | 오류 0, 경고 1(`page/main.ts`는 뿌리 설정 범위 밖) |
| `python -I -X utf8 tools/doc-check/check_all.py` | 오류 0, 경고 23, 통과 |
| `git diff --check` | 깨끗함 |
| `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` | **통과**: `묶음 F-08-1-preload: 코드 커밋 6개(plan 1·test 1·impl 1·review 2·review-fix 1)` → `통과: 묶음 1개, 커밋 6개`(exit 0). `[시험 파일]` 실패 없음 |

### 브라우저 1회 확인(⑩·⑪, 공식 측정 아님)

로컬 Playwright Chromium(ms-playwright `chromium-1248`)으로 돌렸다. 순서는 게이트 §10대로 cold를 먼저, warm을 마지막에 돌려 마지막 결과 파일이 warm으로 남는다.

- **⑪ cold**: `PEAKET_LAB_CACHE=cold PEAKET_LAB_REPS=1 PEAKET_LAB_NETWORK=1 pnpm run seatmap-lab` → 3/3 통과(13.6초). `worker.json`·`canvas.json` 모두 `cache:'cold'`, `official:false`, `warm:null`, 잰 구간 `transfer.layout` 있음(br 15,849B/원본 1,828,609B), `refetchedWarm:[]`, `firstPaintMs` 1,491/1,259, `vitals.status:'ready'`, `summary.n:1`, 판정 `fail`(1회 값). `report.md`의 '캐시 조건: 빈 캐시(최악의 경우 참고, FE-T10 판정 아님)'를 확인했다.
- **⑩ warm**: `PEAKET_LAB_CACHE=warm PEAKET_LAB_REPS=1 PEAKET_LAB_NETWORK=1 pnpm run seatmap-lab` → 3/3 통과(15.3초). `worker.json`·`canvas.json` 모두 `cache:'warm'`, `official:true`, `warm.complete:true`(목록 받음·좌석맵 br·자산 1/1), `transfer.layout:null`, `refetchedWarm:[]`, `firstPaintMs` 1,240/987, `vitals.status:'ready'`, `summary.n:1`, 판정 `fail`(1회 값). 잰 구간 전송은 worker 3줄·canvas 2줄 모두 br이고 목록에 없는 HTML·좌석맵 청크·Worker 스크립트다(데운 진입 JS는 다시 받지 않았다). `summary.json`은 `cache:'warm'`·`official:true`·미리 받기 자산 1/1·목록 1회, `report.md`는 '캐시 조건: 대기 중 미리 받은 캐시'·'미리 받기: … 자산 1/1'·'공식 조건: 그렇다'를 남겼다. 네 파일(`worker.json`·`canvas.json`·`summary.json`·`report.md`)이 있다.
- 두 실행 모두 판정이 `fail`이지만 1회 확인은 '도구가 도는지·캐시에서 오는지·파일을 남기는지'만 본다(계획 §10). FE-T10 통과도 T2도 아니다. 1회 값을 2026-12-08의 1,525ms와 숫자로 견주지 않는다(도구 조건이 달라졌다).

## 16. 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_d9b630994ffeSA10b8N8bRoRlG | deepseek-v4.1-flash | 2026-12-11T19:20+09:00 | 2026-12-11T19:50+09:00 |
| test | ses_d9b4fc266ffecxOSvmdBSw9uGL | deepseek-v4.1-flash | 2026-12-11T19:30+09:00 | 2026-12-11T19:55+09:00 |
| review | ses_d9b3de52dffeqkUSi1blXfe3G2 | deepseek-v4.1-flash | 2026-12-11T20:00+09:00 | 2026-12-11T20:15+09:00 |
| test | ses_d9b1f2862ffeORZ2UNsRBv8EJ1 | deepseek-v4.1-flash | 2026-12-11T20:33+09:00 | 2026-12-11T20:45+09:00 |
| review | ses_d9b3de52dffeqkUSi1blXfe3G2 | deepseek-v4.1-flash | 2026-12-11T20:37+09:00 | 2026-12-11T20:50+09:00 |
| impl | ses_d9b2fe36bffebLHBPB7vLi0nwb | deepseek-v4.1-flash | 2026-12-11T20:45+09:00 | 2026-12-11T21:05+09:00 |

- 계획·시험·시험 리뷰·구현·기록만 한다. B등급이라 구현 뒤 코드 리뷰는 하지 않는다(ADR-0372). 기록 R·`BUILD_ORDER`·장부·다음 트레인은 기록 담당·감독 몫이다.
- 마지막 `test` 줄은 시험 고침(`Role: review-fix`, `Fix-By: test`, `Finding: F081P-LABSPEC-1`) 세션이다. 담당 표에는 acting 역할인 `test`로 적는다(`tools/ci/roles-check.mjs`의 `TABLE_ROLES`가 `review-fix` 줄을 받지 않는다). `lab.spec.mjs`를 구현 커밋에서 시험 쪽으로 옮겼고, 시험 재리뷰가 시험을 고정했다(§15 `### 시험 고침`·`### 시험 재리뷰`).

## 기록

- **R-1023(2026-12-11, 기록 담당 세션 `ses_d9b0d9f1bffe0cscwxBxnm0d1h`)**: 계획 `215e029e7`·시험 `d4d33d74a`·시험 리뷰 `3cd08ca7d`(조건부)·시험 고침 `c82ae81a5`(`Fix-By: test`, `Finding: F081P-LABSPEC-1`)·시험 재리뷰 `2cc1612dd`(고정)·구현 `a7cdda6c`. 기록 직전 `node tools/ci/records.mjs --next-r`가 **R-1023**을 골랐다(계획 §11의 예상과 같다).
- **T1의 바뀐 것**: `tools/web-checks/seats` 랩이 제품 `preloadSeat`와 같은 순서로 (a) 좌석맵 파일을 `priority:'low'`·`credentials:'omit'`, (b) `/_q/seat-preload.json` 목록을 `priority:'low'`·`credentials:'same-origin'`·`cache:'no-cache'`, (c) 목록이 가리키는 첫 화면 JS·CSS를 `priority:'low'`·`credentials:'same-origin'`으로 데운다. 서버는 좌석맵·`/assets/*`에 `public, max-age=31536000, immutable`, HTML에 `private, no-store`, 목록에 `no-cache`를 주고, `lab-judge.mjs`는 `warmOf`·`refetchOf`·`preloadSummary`와 `cache`·`official`·`preload` 기록을 낸다. 결과 파일 `cache`/`official`/`preload`, `report.md`의 캐시 조건·미리 받기·공식 조건 줄, `PEAKET_LAB_CACHE=warm`(기본)/`cold`, 좌석맵 패키지 `await import`, `vite.config.mjs` `base:'/'`가 들어갔다. 제품 코드·정본 값·`docs/review/measurements/F-08-1.md`는 바꾸지 않았다.
- **F081P-LABSPEC-1**: `lab.spec.mjs`가 `*.spec.*`라 `roles-check`가 시험 파일로 보는데 계획 §8이 구현 몫으로 적어 구현 커밋이 막혔다. 구현을 `backup/f081p-impl-024b2320`에 보존하고 그 파일 변경만 시험 고침 `c82ae81a5`(`Role: review-fix`, `Fix-By: test`)로 옮겼으며, 시험 재리뷰 `2cc1612dd`가 바이트 동일(`a6cf77cc…`)을 확인하고 시험을 고정했다.
- **시험**: `preload-lab` 9/9, `net-transfer`+`lab-judge`+`configs` 18/18, web-checks 전체 195/195(건너뜀 0), `pnpm run seats` 3/3, 뿌리 lint·doc-check 오류 0, `git diff --check` 깨끗함, `roles-check` 통과.
- **⑩ warm·⑪ cold 1회 확인(공식 아님)**: 게이트 §10대로 cold를 먼저, warm을 마지막에 돌렸다. ⑪ cold는 `cache:'cold'`·`official:false`·`warm:null`·잰 구간 좌석맵 br 15,849/1,828,609B·첫 그림 1,491/1,259ms, ⑩ warm은 `cache:'warm'`·`official:true`·`warm.complete:true`(목록·좌석맵 br·자산 1/1)·`transfer.layout:null`·`refetchedWarm:[]`·첫 그림 1,240/987ms였고, 둘 다 1회라 판정은 `fail`이다. **T2도 FE-T10 판정도 아니며, 2026-12-08의 1,525ms와 숫자로 견주지 않는다.**
- **게이트(기록 커밋 뒤)**: `python -I -X utf8 tools/doc-check/check_all.py` 오류 0, `node tools/ci/records.mjs --check` "기록 표가 맞다", `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` 통과, `git diff --check` 출력 없음.
- **바꾼 기록 파일**: `docs/PROGRESS.md`(R-1023을 진행 로그 맨 위에, 가장 아래 R-1020은 `docs/progress-archive.md` §6.19로 옮겨 40,960바이트 이하 유지), `docs/BUILD_ORDER.md` F-08-1 비고, `docs/lanes/lane4.md` 후속 줄, 이 계획 파일, `docs/review/consistency-review.md`·`docs/00-summary.md`(`records.mjs`가 채움). F-08-1 행 상태는 `일부 완료` 그대로다.
- **남은 것·넘김**: **T2(미리 받은 캐시 조건 공식 20회)는 측정 창 보류 R-955가 풀린 뒤 별도 갈래 몫**이다. 이 기록은 T2·FE-T10 통과를 주장하지 않는다. 푸시하지 않았고 다른 갈래의 미완 변경을 건드리지 않았다.

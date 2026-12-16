# 작업 계획: SEATMAP-preload-2026-12-17 — 좌석 화면의 늦은 묶음을 대기 중에 미리 받는다

- **묶음**: `SEATMAP-preload-2026-12-17`(F-08-1, LCH-200, FE-T10, SCR-008, SCR-010, NFR-012). B등급 코드 묶음이고 시험 먼저다(계획 → 시험 → 시험 리뷰 → 구현).
- **왜**: 2026-12-16 공식 20회에서 첫 그림 p75가 1,313.5ms로 한도 1,000ms를 넘었다(`docs/review/measurements/F-08-1.md` §8). 좌석맵 본체와 Worker를 입장 뒤에야 받기 때문이다.
- **정본**: `docs/frontend.md` §5.1 '차례와 입장'의 `/_q/seat-preload.json` 줄, ADR-0475, ADR-0216, 소유자 결정 D16-11. 보안 추적은 `docs/security/asvs/seat-hold.md` v5.0.0-1.2.2(경로 검사)를 그대로 쓴다. 받는 쪽 규칙은 바뀌지 않는다.

## 사실(2026-12-16 운영 빌드에서 확인)

- 첫 화면 JS 안에 늦은 묶음마다 `Promise.all(["static/chunks/….js", …].map(…)).then(() => …)` 꼴로 파일 이름이 적혀 있다. Worker는 `("static/chunks/turbopack-worker-….js", ["static/chunks/….js", …])` 꼴이다.
- 묶음이 내보내는 이름(`openPurchaseSession`·`createBooking`·`browserApiClient`·`createBehaviorTracker`·`createSeatMap`)은 줄인 뒤에도 파일에 남는다.
- 첫 그림까지의 차례(`apps/web/src/_pages/seats/ui/SeatsLive.tsx`): 구매 세션 열기 → 예매 흐름·API 클라이언트·행동 요약 → 좌석맵 본체 → Worker → 스냅샷. 좌석 목록·자동 배정 양식·회차 요약은 기다리지 않는다.

## 설계

1. **제품 목록**(`apps/web/scripts/seat-preload.mjs`)
   - 순수 함수 `latePreloadFrom(sources)`를 둔다. 입력은 첫 화면 JS와 늦은 파일의 내용을 읽는 것이고, 출력은 더할 파일 경로다. 시험 담당이 정확한 모양을 정해 '실패 확인'에 적는다.
   - 다섯 이름마다 그 이름을 내보내는 늦은 묶음을 첫 화면 JS에서 찾아 묶음의 파일을 모두 더한다. 이름마다 묶음이 정확히 하나여야 한다. 없거나 여럿이면 어느 이름인지 적고 던진다.
   - 좌석맵 Worker의 진입 파일과 그것이 받는 파일을 더한다. 첫 화면 JS에 Worker가 정확히 하나가 아니면 던진다.
   - 차례는 지금 목록 뒤에 늦은 묶음이고, 겹치면 한 번만 담는다. 경로 검사는 지금 규칙(`ASSET`, `..` 거절)을 그대로 거친다.
2. **받는 쪽**(`apps/web/queue-room/src/live/preload.ts`)은 바꾸지 않는다.
3. **측정 랩**(`tools/web-checks/seats/`): 미리 받기 목록에 좌석맵 패키지의 늦은 청크와 Worker 스크립트를 더한다. 랩은 Vite 빌드라 이름을 Vite 빌드 결과에서 얻는다. 제품과 다른 점(랩에는 구매 세션·예매 흐름이 없다)을 주석과 계획에 적는다. `lab-judge.mjs`의 '다시 받으면 무효' 규칙이 늦은 파일에도 걸려야 한다.
4. **CI에서 지키기**: 운영 빌드의 좌석 화면 데모(`tools/web-checks/budgets/`가 이미 띄운다)에서, 첫 그림까지 받은 좌석맵 본체·Worker·Worker가 받은 파일이 모두 `seat-preload.json`에 있는지 본다.

## 시험

1. `apps/web/scripts/seat-preload.test.mjs`: 다섯 이름과 Worker를 모두 담음, 필요 없는 묶음(좌석 목록·자동 배정 양식·회차 요약)을 담지 않음, 이름을 못 찾음·여럿 찾음·Worker가 없음·둘임이면 던짐, 겹친 파일은 한 번, `static` 밖 경로와 `..`은 뺌, 결과를 대기실 `preloadAssets`가 모두 받음, 있던 시험은 그대로 통과.
2. `tools/web-checks/seats/`의 단위 시험: 랩 목록에 늦은 청크와 Worker가 들어가고, 찾지 못하면 던지며, 잰 구간에 다시 받으면 무효다.
3. 설계 4의 브라우저 검사 하나(`budgets/`의 spec). 목록에서 하나라도 빠지면 실패한다.

## 구현 뒤 확인

1. 운영 빌드를 만들어 목록의 파일 수와 늘어난 크기(gzip)를 적는다.
2. 실제 브라우저에서 목록의 파일을 먼저 받은 뒤 좌석 화면 데모를 열어, 목록에 든 파일이 다시 전송되지 않는지 본다(전송량 0 또는 캐시 적중).
3. 랩을 짧게(3회) 돌려 앞뒤를 견준다. 공식값이 아니라 '참고'로만 적는다.

## 하지 않는 것

- 첫 JS 예산·FE-T10 한도·측정 조건(ADR-0446)은 바꾸지 않는다.
- 공식 20회 측정은 하지 않는다. 측정 창(2026-12-21 뒤)에서 한다. 그 전까지 FE-T10을 통과로 적지 않는다.
- 스냅샷과 좌석 화면 HTML은 사람마다 달라 미리 받지 않는다.

## 남은 위험

1. 빌드 도구가 파일 이름을 적는 꼴이 바뀌면 빌드가 멈춘다(일부러 그렇게 한다).
2. 대기 중 받는 양이 한 사람에 약 89kB(gzip) 늘어 CDN 전송이 는다.
3. 미리 받아도 첫 그림이 1초 안에 들지 못할 수 있다. 그때는 측정 결과로 다음 조치를 정한다.

4. 첫 HTML이 싣는 작은 JS 둘(3,630바이트·220바이트)은 빌드의 경로 목록에 없어 미리 받지 않는다. 큰 쪽은 Next.js 화면 틀이라 입장 뒤 왕복 한 번이 남을 수 있다(재지 않은 추정, 리뷰 RV-01). 측정 랩은 Vite 화면이라 이 몫을 재지 못한다.

## 리뷰 지적의 처리

- RV-01(중간): 위 '남은 위험' 4로 올린다. ADR-0475의 범위(늦은 묶음) 밖이라 이번에 고치지 않고 `docs/lanes/lane2-cleanup.md`에 남긴다. 공식 20회 전에 목록에 더할지 정한다.
- RV-02(낮음): 구현에서 `worker` 프로젝트에 보안 맥락 설정을 준다.
- RV-03(낮음): 구현은 목록에 `v`·`assets` 두 칸만 낸다.
- RV-04(낮음): 구현의 `lateSeatAssets`도 제품처럼 정확히 하나가 아니면 던진다.

## 실패 확인

시험 담당이 2026-12-17에 구현 없이 돌렸다. 새 이름을 파일 첫머리에서 바로 가져오지 않아, 없는 함수 때문에 파일 전체가 죽지 않고 그 시험만 실패한다.

| 명령(저장소 뿌리 기준) | 고치기 전 | 새 시험 넣은 뒤(구현 없음) | 실패 까닭 |
| --- | --- | --- | --- |
| `apps/web`에서 `node --test scripts/seat-preload.test.mjs` | 4 통과 | 18 가운데 3 통과·15 실패 | `latePreloadFrom`이 없다(12), 목록이 `lateFiles`를 담지 않는다(1), 빌드가 쓴 목록에 늦은 묶음이 없다(1), 못 찾아도 던지지 않는다(1) |
| `apps/web`에서 `node --test "scripts/**/*.test.mjs" "queue-room/test/*.test.mjs"` | 재지 않음 | 239 가운데 224 통과·15 실패 | 위 열다섯뿐이다 |
| `tools/web-checks`에서 `pnpm test`(좌석 시험 29개 포함) | 좌석 시험 27 통과 | 266 가운데 263 통과·3 실패 | F081P ⑫ `lateSeatAssets`가 없다, ② 서버 목록에 늦은 파일이 없다, ⑬ 늦은 파일을 다시 받아도 무효로 잡지 못한다 |
| `tools/web-checks`에서 F081-18(아래 '브라우저 검사') | 없음 | 1 실패 | 지금 목록(12개)만 허락하면 늦은 묶음이 막혀 30초 안에 Worker가 만들어지지 않는다 |

시간 초과로 실패한 단위 시험은 없다. F081-18의 30초 초과는 CPU 때문이 아니다. 같은 PC에서 목록만 바꾸면 약 2초에 통과한다.

### 구현 담당이 만들 것

1. `apps/web/scripts/seat-preload.mjs`
   - `latePreloadFrom({ entryFiles, read })` → `string[]`. `entryFiles`는 첫 화면 JS 경로(`rootMainFiles`와 좌석 경로의 `entryJSFiles`, `static/chunks/….js` 꼴)이고 `read(path)`는 그 경로 꼴로 파일 내용을 글로 돌려주는 동기 함수다. 결과도 같은 꼴이고 차례와 겹침은 정하지 않는다.
   - 이름의 묶음이 0개이거나 둘 이상이면 그 이름(`createSeatMap` 등)을, Worker가 0개이거나 둘이면 `Worker`라는 글자를 넣어 던진다.
   - `seatPreloadFrom({ rootMainFiles, entryJSFiles, entryCSSFiles, lateFiles })`: `lateFiles`는 없어도 된다(기본 빈 배열). 지금 목록 뒤에 붙이고 같은 경로 검사와 겹침 제거를 거친다.
   - `writeSeatPreload({ distDir })`: 위 둘을 이어 쓴다. 던지면 `seat-preload.json`을 쓰지 않는다.
2. `tools/web-checks/seats/preload.mjs`
   - `lateSeatAssets({ entryFiles, read })` → `string[]`. 경로는 `/assets/….js` 꼴이다. 첫 화면 JS가 늦게 부르는 묶음 가운데 `createSeatMap`을 내보내는 것과 Worker 스크립트를 낸다. 못 찾으면 `createSeatMap` 또는 `Worker`를 넣어 던진다.
   - `seatPreloadAssets(html)`은 그대로 둔다(첫 화면 태그만).
3. `tools/web-checks/seats/server.mjs`: 목록과 `/__seats/log`의 `preload`를 첫 화면 자산, 늦은 파일 차례로 낸다. 겹치면 한 번이고, 못 찾으면 귀를 열기 전에 던진다.
4. `lab-judge.mjs`는 목록에 든 파일을 모두 보므로 고치지 않아도 ⑬이 통과한다(임시 구현으로 확인).
5. 낡은 설명을 고친다: `seat-preload.mjs` 머리의 '담지 못한다', `seats/preload.mjs` 머리와 `seats/page/main.ts` 머리의 '제품이 미리 받지 않는다'.
6. `tools/web-checks/lib/docker.mjs`의 `budgets`: 컨테이너에 `apps/web/.next/seat-preload.json`을 읽기 전용으로 붙인다. 없으면 컨테이너에서 F081-18이 '파일 없음'으로 실패한다. CI는 이 길을 쓰지 않아 영향이 없다.

### 실제 빌드에서 확인한 꼴(찾는 규칙이 기대도 되는 것)

- 이름을 내보내는 꼴이 하나가 아니다. 값(`"createSeatMap",0,function…`), 읽는 함수(`"ApiError",()=>n.a`), 쉼표로 이은 한 글줄(`"PurchaseKeyError,I,clearPurchaseSessions,g,openPurchaseSession,x,…"`)이 섞여 있다. `openPurchaseSession`은 셋째 꼴이라 `"이름",0,`만 찾으면 빌드가 멈춘다.
- 이름을 쓰기만 하는 파일도 있다(`{openPurchaseSession:f}=await …`, `y.browserApiClient()`). 글자가 들어 있는지만 보면 안 된다.
- `browserApiClient` 묶음은 공통 셸 파일에 적혀 있고 나머지 넷은 좌석 경로 파일에 적혀 있다. 회차 요약 묶음은 API 클라이언트와 파일 하나를 함께 쓰므로 묶음째 빼면 안 된다.
- 랩 빌드(Vite 8.3.7)는 ``import(`./src-….js`)``(상대 주소), ``new Worker(new URL(`/assets/worker-….js`,``+import.meta.url)`` 꼴이고 묶음 끝에 `export{Pl as createSeatMap}`이 있다. Worker는 파일 하나다.
- 고정 자료는 이름·변수·모듈 번호가 다른 두 벌이라 어느 한 빌드의 글자에 기댄 구현은 떨어진다.

### 임시 구현으로 본 결과(저장소 밖 사본)

계획대로 만든 구현은 제품 18개와 좌석 29개를 모두 통과했다. 틀린 구현은 모두 잡혔다.

| 틀린 구현 | 실패한 시험 수 |
| --- | --- |
| 제품: 이름 하나(`createBehaviorTracker`)를 빠뜨림 | 7 |
| 제품: 이름을 못 찾아도 넘어감 / Worker를 못 찾아도 넘어감 | 5 / 3 |
| 제품: 늦은 묶음을 모두 담음 | 7 |
| 제품: Worker 진입 파일만 담음 / 묶음에서 파일 하나만 담음 | 3 / 5 |
| 제품: 겹친 파일을 두 번 담음 / 늦은 파일을 앞에 둠 | 4 / 4 |
| 제품: 쓰기만 하는 묶음도 셈 / 값 꼴만 찾음 | 4 / 14 |
| 제품: 늦은 파일에 경로 검사를 안 함 / 함수만 만들고 빌드에 안 이음 | 1 / 1 |
| 랩: 안 고침 | 3(⑫·②·⑬) |
| 랩: Worker를 빠뜨림 / 청크를 빠뜨림 | 3 / 3 |
| 랩: 못 찾아도 넘어감 / 함수만 만들고 서버에 안 이음 | 2 / 2 |
| 랩: 좌석맵이 아닌 묶음도 담음 / 겹쳐 담음 | 1 / 1 |

### 실제 빌드의 목록(2026-12-16 운영 빌드에 임시 구현을 돌림)

파일 12개 → 24개, 파일마다 gzip한 크기의 합은 229,326바이트 → 320,577바이트다(91,251바이트, 약 89KiB 늘어남).

| 늦은 파일 | gzip 바이트 |
| --- | --- |
| 구매 세션 열기 `3wsc7ftagyq8a.js` | 2,881 |
| 예매 흐름 `0kiahxw6g9pi2.js` | 6,121 |
| 예매 흐름·API 클라이언트가 함께 쓰는 `3zqom-8xn2w_e.js`, `3z0sbwzr_oph0.js` | 10,244, 14,092 |
| API 클라이언트 `1knkz6lrbjqdb.js` | 4,198 |
| 행동 요약 `2k0m9vwtyjksp.js` | 786 |
| 좌석맵 본체 `0mf4u4rapf1nt.js` | 1,095 |
| 좌석맵 본체·Worker가 함께 쓰는 `430gmcz-5hqxs.js`, `323fhdc1r6fpv.js` | 32,840, 16,986 |
| Worker `turbopack-worker-3u9zil6-2a08n.js`, `2kp_vua0s0l3-.js`, `turbopack-29mhcjraq95f7.js` | 601, 1,199, 208 |

Worker가 받는 공통 런타임(`turbopack-32g9idqqcaa90.js`)은 이미 첫 화면 목록에 있어 늘지 않는다. 랩 빌드에서는 `src-….js`(42,922바이트)와 `worker-….js`(42,733바이트)가 는다.

### 브라우저 검사(`tools/web-checks/budgets/seat-preload-worker.spec.mjs`, F081-18)

- 보는 법: 첫 HTML에도 목록에도 없는 JS를 모두 막고 좌석 화면 데모를 연다. Worker가 떠서 좌석맵 파일을 달라고 하면 그때까지 필요한 파일이 목록에 다 있는 것이다. Worker와 딸린 파일은 이름으로도 보고, 목록의 JS 가운데 첫 그림까지 쓰지 않는 것이 없는지도 본다.
- 도는 곳: 파일 이름이 `worker.spec.mjs`로 끝나 `playwright.budgets.config.mjs`의 `worker` 프로젝트가 그대로 집는다. CI는 `ci-web.yml`의 `budgets` 잡(`pnpm run budgets`)이다. 설정은 고치지 않아도 된다.
- 이 PC에서 돌렸다. `.next`를 건드리지 않으려고 사본 빌드로 서버(4101)와 가짜 API(4010)만 띄웠고, 끝나고 둘 다 끄고 사본을 지웠다. 임시 구현의 목록으로 8번 되풀이해 모두 통과(한 번에 약 2초), 있던 F081-14도 통과했다.
- 목록에서 하나씩 빼 보았다. 지금 목록(늦은 묶음 없음)·구매 세션·행동 요약·함께 쓰는 파일·Worker 진입 파일·Worker가 받는 파일을 빼면 모두 실패했고, 좌석 목록과 자동 배정 양식을 더해도, 목록 파일이 없어도 실패했다.

### 계획과 다른 점

1. '있던 시험은 그대로 통과'에서 벗어난 시험이 여섯이다. 정본이 바뀌어 고정 자료나 단언을 고쳤다.
   - 제품의 `… seat-preload.json을 쓴다`: 첫 화면 파일이 실제로 없는 폴더를 썼다. 이제 빌드가 그 파일을 읽으므로 파일을 만들고 늦은 묶음까지 단언한다.
   - F081P ②: 'Worker는 목록에 없다'를 '늦은 파일이 첫 화면 자산 뒤에 있다'로 바꿨다.
   - F081P ④: 이름과 단언의 'Worker·늦게 싣는 묶음은 다시 받아도 된다'를 '다시 받으면 무효'로 바꿨다.
   - F081P ③·⑥: 데운 자산이 둘에서 넷으로 늘어 수를 고쳤다.
   - F081P ⑧: 이름을 '첫 화면 태그에서 만든 목록에는 들어가지 않는다'로 좁혔다. 본문 단언은 같다.
2. `net-transfer.test.mjs`(F081-16)의 임시 빌드에도 늦은 파일 하나와 그 주소를 더했다. 없으면 서버가 뜨지 않는다. 압축 대상 수가 하나 늘었다.
3. 첫 HTML이 싣지만 지금 목록에도 없는 JS가 셋 있다: 바깥 레이아웃과 오류 화면의 작은 파일 `2l3ziso69gnpj.js`(3,630바이트)·`28-0-oz7449m8.js`(220바이트), 옛 브라우저용 `0cz1d0mv5g_q7.js`. 늦은 묶음이 아니라 이 묶음의 범위 밖이다. 앞의 둘은 입장한 뒤 망에서 받으므로 측정 때 참고한다.
4. 컴파일 직후(`runAfterProductionCompile`)에 늦은 파일이 모두 디스크에 있는지는 끝난 빌드로 알 수 없다. 구현 담당이 운영 빌드로 확인한다.

## 리뷰

### 시험 리뷰

- **일시·세션**: 2026-12-17T07:44+09:00, `seatmap-preload-review`(모델 `claude-opus-5-5`). 대상은 시험 커밋 `e0a65970a`와 계획 커밋 `7277be2ed`다.
- **판정: 시험 고정.** 높음 0·중간 1·낮음 3이고, 시험을 고쳐야 넘어가는 지적은 없다. RV-01·RV-02는 구현·기록 담당이 다룬다.

확인한 것:

1. **정본과 화면**: `SeatsLive.tsx` 236행(구매 세션), 255행(예매 흐름·API 클라이언트·행동 요약), 325행(좌석맵 본체), 368행(Worker)가 좌석맵 있는 공연의 첫 그림까지 기다리는 늦은 묶음 전부다. 회차 요약은 `void headLoad`라 기다리지 않고(좌석맵이 없는 자동 배정 공연만 기다린다), 좌석 목록과 자동 배정 양식은 따로 부른다. 좌석맵 패키지·API 클라이언트 원본에는 더 늦게 부르는 자리가 없다. ADR-0475 결정 1·2와 맞다.
2. **실패 까닭**: 직접 돌렸다. 제품 18 가운데 15 실패, `apps/web` 시험 239 가운데 15 실패, `tools/web-checks` 266 가운데 3 실패로 '실패 확인' 표와 같다. 까닭은 모두 '함수가 없다' 또는 '목록에 늦은 파일이 없다'이고 건너뛴 시험은 0이다.
3. **통과할 수 있는가**: 리뷰 담당이 시험 담당의 구현을 보지 않고 저장소 밖 사본에 따로 구현했다. 제품 18개가 모두 통과했다. 랩은 `preload-lab`·`net-transfer` 20개 가운데 19개가 통과했고, 나머지 하나(F081-16 ④)는 사본에 Playwright가 없어 돌지 못했다. 같은 구현을 2026-12-16 운영 빌드에 돌린 결과도 늦은 파일 12개·91,251바이트로 계획의 표와 같다.
4. **틀린 구현**: 제품 쪽 일곱을 넣어 여섯이 잡혔다(Worker 둘을 넘어감, 이름 겹침을 넘어감, Worker 시작 파일 빠뜨림, 첫 화면 JS를 일부만 읽음, 쓰기만 하는 파일도 셈, 던지기 전에 목록을 씀). 안 잡힌 하나는 `latePreloadFrom`이 같은 파일을 두 번 내는 것인데, `seatPreloadFrom`이 겹침을 없애므로 틀린 목록이 되지 않는다.
5. **고정 자료**: 운영 빌드의 실제 글자와 견줬다. 늦은 묶음(`Promise.all([…].map(…)).then(…)`, 20곳)·Worker(`.f("…turbopack-worker-….js",[…])`, 1곳)·내보내기 꼴(값, 쉼표로 이은 글줄)·Worker 시작 파일(`otherChunks`)·공통 런타임이 겹치는 것이 모두 맞다.
6. **F081-18**: `playwright test --list`로 `worker` 프로젝트에만 한 번 잡히는 것을 봤다. CI `budgets` 잡은 운영 빌드를 만든 작업 폴더에서 `pnpm run budgets`를 돌리므로 목록 파일이 있고 주소도 127.0.0.1이다. 파일 없음·Worker 없음은 건너뛰지 않고 실패한다. 고정 대기는 없고 조건으로 기다린다. 좌석맵 파일을 못 받으면 화면은 `failed`로 멈추고 다시 시도하지 않아(`errorPhase`) Worker 수 `toBe(1)`이 흔들릴 길이 없다. 브라우저로는 다시 돌리지 않았다.
7. **고친 시험 여섯과 `net-transfer`**: 정본이 바뀐 만큼만 고쳤다. ④는 늦은 파일마다 무효를 보므로 전보다 세다. 느슨해진 곳은 RV-03 하나다.

| 번호 | 심각도 | 자리 | 내용 | 고칠 쪽 |
| --- | --- | --- | --- | --- |
| RV-01 | 중간 | 이 계획 '계획과 다른 점' 3, `tools/web-checks/budgets/seat-preload-worker.spec.mjs:25` | 목록에 없는 `2l3ziso69gnpj.js`를 '참고'로만 적었지만, 빌드의 좌석 경로 매니페스트를 보면 이 파일에 Next.js의 화면 틀(`layout-router`·`client-page`)이 있다. 화면을 살리는 데 필요한 파일이라 첫 그림까지의 차례 전체가 이 파일을 기다릴 것으로 본다(브라우저로 재지는 않았다). 크기는 작아도 입장 뒤 왕복 한 번이 남는다. F081-18은 첫 HTML이 싣는 파일을 허락하므로 이것을 잡지 못한다. ADR-0475는 늦은 묶음만 정했으므로 이 묶음의 시험은 그대로 둔다. '남은 위험'에 올리고, 공식 20회 측정 전에 목록에 더할지 후속 묶음으로 정한다 | plan |
| RV-02 | 낮음 | 이 계획 '구현 담당이 만들 것' 6, `tools/web-checks/playwright.budgets.config.mjs:34` | 로컬 컨테이너(`node lib/docker.mjs budgets`)는 `.next/seat-preload.json`을 붙여도 F081-18이 통과하지 못할 것으로 본다. 주소가 `http://host.docker.internal`이라 보안 맥락이 아니고, 구매 세션이 쓰는 `crypto.subtle`이 없어 Worker까지 가지 못한다. 있던 F081-14도 같은 까닭으로 걸린다. 파일을 붙일 때 `worker` 프로젝트에도 `search-quality`처럼 `use: secureWebOrigin`을 준다. CI에는 영향이 없다 | impl |
| RV-03 | 낮음 | `apps/web/scripts/seat-preload.test.mjs:272`, `tools/web-checks/seats/preload-lab.test.mjs:253` | 전에는 목록 파일 전체를 `{ v: 1, assets }`와 견줬는데 이제 두 칸만 꺼내 본다. 다른 칸이 끼어도 모른다. 받는 쪽이 다른 칸을 무시하고 제품의 두 칸은 그대로 보므로 막지 않는다. 구현은 두 칸만 낸다 | impl |
| RV-04 | 낮음 | `tools/web-checks/seats/preload-lab.test.mjs:129` | 랩의 `lateSeatAssets`는 못 찾을 때만 시험한다. Worker나 좌석맵 청크가 둘인 경우, 이름을 쓰기만 하는 청크를 세는 경우는 통과한다(틀린 구현 셋으로 확인). 랩에는 지금 하나씩뿐이고 계획도 '찾지 못하면'만 요구하므로 막지 않는다. 구현은 제품처럼 정확히 하나가 아니면 던진다 | impl |

## 시험 결과

2026-12-17, 구현 담당(`seatmap-preload-impl`). 커밋 `76dc78b90` 위에 이 커밋의 고침을 얹은 작업 폴더에서, 이 PC(Windows 11, Node 24)로 쟀다.

**한 일**: '구현 담당이 만들 것' 여섯을 그대로 만들었다. 시험은 고치지 않았고 시험에 대한 이의도 없다. RV-02(`worker` 프로젝트에 보안 맥락)·RV-03(목록은 두 칸)·RV-04(랩도 정확히 하나)를 함께 넣었다. 타입 선언 `seat-preload.d.mts`도 맞췄다. 컨테이너 실행은 목록 파일이 없으면 Docker가 그 이름의 빈 폴더를 만들므로, 다른 검사처럼 먼저 멈추고 빌드 명령을 알린다.

**검사**

| 명령 | 결과 |
| --- | --- |
| `apps/web`에서 `node --test scripts/seat-preload.test.mjs` | 18 통과 |
| `apps/web`에서 `pnpm test` | 1,614 통과, 건너뜀 0 |
| `tools/web-checks`에서 `pnpm test` | 266 통과, 건너뜀 0 |
| 고친 파일의 `pnpm exec eslint` | 오류 0. `seat-preload.d.mts`와 `seats/page/main.ts`는 맞는 ESLint 설정이 없어 검사 대상이 아니다 |
| `PEAKET_BUILDS=prod node seed-css/build.mjs web` | 통과(5분 46초) |
| `PEAKET_BUILDS=poc node seed-css/build.mjs web` | 통과. CI 층 검사가 쓰는 빌드에서도 목록이 24개로 만들어진다(산출 폴더는 지웠다) |
| `playwright test -c playwright.budgets.config.mjs --project=worker --repeat-each=3` | F081-18과 F081-14 각 3번 모두 통과. Worker 56.2kB / 60kB |
| 같은 설정 `--project=js --project=worker -g "web \|web:\|월렛\|결제\|좌석"` | 28 통과 |
| `python -X utf8 tools/doc-check/check_all.py` | 오류 0, 경고 20(이 계획에서 나온 것 없음) |

브라우저 검사는 `PEAKET_WEB_CHECKS_SERVERS=external`로, 새 빌드의 웹 서버(4101)를 따로 띄워 돌렸다. 가짜 API의 기본 포트 4010은 다른 작업이 쓰고 있어 4910에 띄웠다.

**새 운영 빌드의 목록**

- 컴파일 직후(`runAfterProductionCompile`, 정적 화면을 만들기 전)에 목록을 쓰는 순간 파일 24개가 모두 디스크에 있었다. 빌드에 저장소 밖 기록 스크립트를 끼워 그 순간의 파일을 확인했다. '계획과 다른 점' 4의 남은 확인이 이것으로 끝났다.
- 파일은 12개에서 24개로, 파일마다 gzip한 크기의 합은 229,326바이트에서 320,577바이트로 91,251바이트 늘었다. 늦은 파일 열둘의 이름과 크기는 위 '실제 빌드의 목록' 표와 같고, 앞 12개는 전 목록과 차례까지 같다.
- 첫 JS는 잰 주소 11개 모두 앞뒤가 같다. 좌석 화면은 182.9kB / 200kB다. 앞 값은 고치기 전 빌드(2026-12-16)로 같은 날 쟀다.

**다시 전송되는지**: 일회용 스크립트로 빈 페이지에서 제품 `preloadSeat`와 같은 요청(`priority: low`, `credentials: same-origin`)으로 목록을 먼저 받고, 같은 브라우저 문맥에서 좌석 화면 데모를 Worker가 좌석맵 파일을 달라고 할 때까지 열었다. 앞단 서버의 기록과 브라우저의 `transferSize`(페이지와 Worker 안)를 함께 셌다. 조건마다 3번 했고 세 번 모두 같았다.

| 먼저 받은 것 | 좌석 화면을 열 때 서버에 다시 닿은 목록 파일 | 전송 바이트 | `transferSize`가 0보다 큰 목록 파일(페이지 / Worker 안) |
| --- | --- | --- | --- |
| 없음 | 24개 | 321,443 | 22 / 2 |
| 전 목록(12개) | 12개 | 91,628 | 10 / 2 |
| 새 목록(24개) | **0개** | **0** | **0 / 0** |

- 새 목록의 24개는 좌석 화면이 모두 썼다.
- 이 서버에는 좌석맵 파일이 없어 그림까지는 가지 않는다. 대기실 화면에서 넘어온 흐름 전체가 아니라 같은 요청을 흉내 낸 것이다.
- 목록에 없어 새로 받은 JS는 10개다. 첫 HTML이 싣는 작은 파일 둘(`2l3ziso69gnpj.js`·`28-0-oz7449m8.js`, '남은 위험' 4)과 첫 그림이 기다리지 않는 늦은 묶음의 파일 여덟이다.

**랩 앞뒤(참고, 공식값 아님)**: `PEAKET_LAB_CACHE=warm PEAKET_LAB_REPS=3 PEAKET_LAB_NETWORK=1 pnpm run seatmap-lab`. 앞은 `origin/develop`의 랩 서버와 목록 코드를 저장소 밖 사본으로 띄웠고, 화면 빌드와 판정 코드는 앞뒤가 같다. 앞·뒤·앞·뒤 차례로 모드마다 3회씩 두 번 돌렸다. 24회 모두 유효했다.

| 실행 | Worker 첫 그림(ms, 작은 값부터) | Canvas 첫 그림(ms, 작은 값부터) | 호스트 CPU 중앙값 / 최대 |
| --- | --- | --- | --- |
| 앞 1 | 1,419.7 / 1,542.8 / 1,807.2 | 2,182.3 / 2,330.7 / 2,545.0 | 67.4% / 83.7% |
| 뒤 1 | 667.6 / 773.1 / 1,123.1 | 880.7 / 890.5 / 1,995.2 | 35.8% / 73.7% |
| 앞 2 | 1,525.9 / 1,766.1 / 2,824.4 | 1,223.4 / 1,242.4 / 1,361.4 | 46.7% / 97.4% |
| 뒤 2 | 737.6 / 1,125.3 / 1,245.8 | 1,479.5 / 1,944.9 / 1,947.3 | 54.7% / 73.6% |

- 잰 구간에 망에서 받은 자산은 Worker가 75,357바이트(3개)에서 357바이트(좌석 화면 HTML 하나)로, Canvas가 38,010바이트(2개)에서 357바이트로 줄었다. 데운 파일을 다시 받은 회차는 0이다.
- Worker는 뒤 6회가 모두 앞 6회보다 빨랐다. 다만 이 PC는 다른 작업으로 바빴고(2026-12-16 공식 실행의 CPU 중앙값은 7.2%) 회차가 적다. 줄어든 시간을 값으로 믿지 않는다. 뒤 6회 가운데 3회는 한도 1,000ms를 넘었다. Canvas는 두 번째 짝에서 오히려 느려 흔들림이 더 크다.
- **FE-T10은 통과가 아니다.** 네 실행 모두 랩 판정은 `fail`이고 회차도 모자란다. 공식 20회는 측정 창에서 잰다. 장부(`docs/perf-ledger`)에는 남기지 않았다.

**못 본 것**

- 컨테이너 실행(`node lib/docker.mjs budgets`): 돌리지 않았다. 목록 파일 붙이기와 RV-02의 보안 맥락 설정이 실제로 통하는지는 못 봤다. CI는 이 길을 쓰지 않는다.
- CI와 리눅스의 빌드·검사: 올린 뒤 처음 나온다.
- 실제 대기실에서 차례가 되어 입장하는 흐름과 CDN의 캐시 머리글, Chromium 밖의 브라우저.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | seatmap-preload-plan | claude-opus-5-5 | 2026-12-17T06:48+09:00 | 2026-12-17T07:48+09:00 |
| test | seatmap-preload-test | claude-opus-5-5 | 2026-12-17T06:52+09:00 | 2026-12-17T07:33+09:00 |
| review | seatmap-preload-review | claude-opus-5-5 | 2026-12-17T07:34+09:00 | 2026-12-17T07:44+09:00 |
| impl | seatmap-preload-impl | claude-opus-5-5 | 2026-12-17T07:48+09:00 | 2026-12-17T08:22+09:00 |

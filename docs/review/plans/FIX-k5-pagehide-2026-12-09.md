# 작업 계획: FIX-k5-pagehide-2026-12-09 — K5 텔레메트리 브라우저 시험이 실제 pagehide keepalive를 잡게 고친다

- **무엇**: F-01-12-kind(R-986)가 합쳐진 뒤 `V-T56 ⑤ K5`(`tools/local/e2e/telemetry-browser.e2e.mjs`)만 실패한다. 원인은 제품이 아니라 시험이 `page.route('**/_t/rum')`로 `pagehide` 때 나가는 keepalive fetch를 가로채려 한 설계다. 같은 화면에서 `pagehide`를 직접 디스패치하면 본문 전달·gw-fan 204·Prometheus 증가가 모두 확인됐으므로 앱·게이트웨이·수집기 경로는 정상이다. 이 묶음은 그 시험만 고친다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/fix-k5-pagehide`, 가지 `fix/k5-pagehide-2026-12-09`, 기준 `origin/develop` `40a6bdbfc`(F-01-12-kind 시험 `affb1bc1b` 포함).
- **묶음 ID와 종류**: `FIX-k5-pagehide-2026-12-09`. B급 **시험만 묶음**(`Batch-Kind: test-only`)이다. 계획 → 시험 → 시험 리뷰 → 기록(R-988)이고 **구현 커밋은 없다**. 제품 코드·배포 값·게이트웨이·생성 파일은 바꾸지 않는다. `Batch-Grade`·`Batch-Order`는 달지 않는다.
- **정본**: `docs/verification.md` V-T56 ⑤, `docs/features/search.md` §11, `docs/observability.md` §11(수집 경로·keepalive·sendBeacon), `docs/frontend.md` §5.16(브라우저 지표 묶음), ADR-0271 결정 20(검색어 미전송), ADR-0439(수집기), ADR-0076(수집 경로).
- **말 풀이**: 'keepalive'는 화면이 사라진 뒤에도 브라우저가 요청을 끝까지 보내라고 붙이는 표시다. 'pagehide'는 화면을 떠날 때 나는 사건이다. 'route'는 Playwright가 브라우저 요청을 가로채는 장치다. 'edge 대역'은 CloudFront 대신 시험 안에서 띄우는 작은 HTTP 앞단(받은 요청을 실제 gw-fan에 넘기는 서버)이다.

## 계획

### 1. 목표

K5를 "검색 화면(실제 운영 빌드) → 실제 pagehide가 보낸 `/_t/rum` → 로컬 edge 대역(CloudFront 몫) → 실제 gw-fan → 실제 수집기 → Prometheus"로 끝까지 보는 신뢰할 수 있는 로컬 시험으로 만든다.

- 제품의 pagehide keepalive 동작(`packages/telemetry/src/lite.ts`의 `sendBatch`: `fetch(..., { keepalive: true, credentials: 'omit', referrerPolicy: 'no-referrer' })`)은 바꾸지 않는다.
- 검색어 미전송 단언(`SEARCH_TERM`과 `?q=`가 본문에 없음)은 그대로 두고, 이번에는 **브라우저가 실제로 보낸 원문 바이트를 받은 자리**에서 확인한다. 약화하지 않는다.
- K5는 로컬 전용을 유지한다. CI kind 잡에 넣지 않고(D-3), `timeout-minutes: 90`도 그대로 둔다.

### 2. 지금 실패하는 까닭(관측된 증거)

- F-01-12-kind `## 시험 결과`(2026-12-09): K5는 `until('검색 품질 /_t/rum 전달')`에서 120초 뒤 실패했고 `forwarded`는 0이었다. 최소 재현에서 같은 화면에 `page.route`를 걸어도 라우트 콜백은 `routed []`, 로컬 서버에는 `/_t/rum`이 1번 닿았다.
- 같은 화면에서 `page.evaluate`로 `pagehide`를 직접 디스패치하면 `forwarded` 1, gw-fan 204, 본문 counters, Prometheus 증가가 모두 잡혔다. 즉 **앱이 보내는 본문과 게이트웨이·수집기 경로는 정상**이고, 실패는 "브라우저가 진짜로 화면을 떠날 때 보낸 요청"을 Playwright가 보지 못하는 데서 온다.
- 까닭: `pagehide`/`visibilitychange`에서 보내는 `fetch(keepalive: true)`는 문서가 사라지는 경계에서 브라우저(문서 밖 네트워크 층)가 마저 보낸다. Playwright의 `page.route`는 문서 쪽 요청 가로채기 층에 붙어 있어, 이 요청은 라우트 콜백을 지나지 않고 실제 서버로 간다. 제품이 옳아도 route 기반 시험은 구조적으로 실패한다.
- 기존 시험의 나머지 부분(웹 운영 빌드, 검색 API 고정 응답, CloudFront 대역 머리, gw-fan 204, Prometheus 정확 증가, 검색어 없음)은 옳고 유지한다.

### 3. 고르는 고침

| 안 | 무엇 | 판정 | 까닭 |
| --- | --- | --- | --- |
| **(a) 실제 요청을 로컬 edge 대역이 받고, 그 본문을 gw-fan에 넘긴다** | 시험 안에 페이지 출처가 될 작은 HTTP 앞단을 띄우고, `POST /_t/rum`만 받아 원문 바이트를 기록한 뒤 실제 gw-fan에 전달한다. 나머지 요청은 웹 운영 서버로 그대로 넘긴다 | **채택** | pagehide keepalive를 가로채지 않는다. 실제 브라우저가 실제 pagehide에서 보낸 바이트를 네트워크 수신자에서 본다. 브라우저·제품 변경 0. 요청이 오지 않으면 ②에서 정확히 실패해 거짓 통과가 없다 |
| (b) 60초 주기 flush나 실제 상호작용을 pagehide 전에 일으킨다 | 결과를 본 뒤 60초를 기다리거나 결과 클릭 등을 한다 | 버림 | `search-quality.ts`의 `add()`는 마지막 보냄에서 60초가 지나야 보낸다. `resultsShown` 직후에는 0초라 보내지 않고, 결과 클릭도 보내기를 강제하지 않는다. 60초 고정 대기(금지)나 가짜 시계 주입이 필요하고, pagehide 경로를 보지 않는다 |
| (c) `page.on('request')`/CDP/서비스 워커로 본문을 잡는다 | Playwright 요청 사건·DevTools 프로토콜·서비스 워커로 가로챈다 | 버림 | `page.on('request')`는 route와 같은 브라우저 쪽 가로채기 층에서 온다. 같은 이유로 못 볼 수 있고, pagehide 뒤에는 `postDataBuffer()`가 비어 있을 수 있다. CDP는 브라우저 판·타이밍에 기대고, 서비스 워커는 페이지 환경을 바꾸며 unload 경계에서 이벤트 전달이 보장되지 않는다. 결정적이지 않다 |
| (d) `page.evaluate`로 pagehide를 직접 디스패치 | 살아 있는 페이지에 pagehide 사건을 인위로 보낸다 | 버림(최소 재현에만 씀) | 리스너·전송 코드는 보지만 "브라우저가 진짜 떠날 때 보내는가"라는 이번 실패의 바로 그 지점을 건너뛴다. 통과해도 거짓 확신을 준다 |

**결정: (a).** 시험만 고치고 제품은 고치지 않는다. 제품 결함이 새로 증명되면 이 묶음을 멈추고 감독에게 보고한다(지금 증거로는 결함 없음).

### 4. 채택한 설계(a): 시험 안 edge 대역

1. 지금처럼 웹 운영 빌드를 `serverCommand(WEB, 'prod')`로 띄운다(포트 4101). 서버가 그리는 홈·검색은 기존 고정 API 서버(`PEAKET_API_ORIGIN`)가 답한다.
2. 시험 파일 안에서 **edge 대역** HTTP 서버를 `127.0.0.1:0`(임시 포트)에 띄운다. 브라우저가 보는 페이지 출처는 이 edge 대역이 된다.
   - `POST /_t/rum`(경로가 정확히 `/_t/rum`이고 쿼리 없음)만 받는다. 본문을 `Buffer`로 끝까지 모아 **원문 바이트**를 기록하고, `content-type`·`content-length`(있으면)·`url`을 함께 기록한다.
   - 기존 `forwardRum(c, body, contentType)`를 그대로 불러 CloudFront 대역 머리(`x-peaket-origin-verify`, `x-peaket-app: web`, `x-forwarded-for`)를 붙여 실제 gw-fan에 넘긴다. 응답(보통 204·빈 본문)을 기록하고 브라우저에는 **gw-fan이 준 상태**와 빈 본문을 돌려준다. 204가 아니면 ④가 실패한다.
   - `/_t/rum`이 아닌 요청은 웹 운영 서버로 그대로 넘긴다. 메서드·경로·머리(hop-by-hop 머리 제외)·본문을 파이프하고, 응답 상태·머리·본문 바이트를 그대로 돌려준다. Next가 절대 주소(`http://127.0.0.1:4101/...`)로 리다이렉트하면 그 `Location`만 edge 출처로 바꾼다(이 흐름에서는 상대 주소라 실제로는 거의 쓰이지 않는다).
   - 대역 처리에서 오류가 나면 502와 기록을 남겨 시험이 까닭을 보이게 한다. 조용히 삼키지 않는다.
3. 검색 API 고정 응답(`page.route('**/v1/search*')`)은 그대로 둔다. 이 요청은 unload keepalive가 아니라 화면이 결과를 그릴 때 보내는 보통 fetch라서 route가 정상으로 잡는다.
4. `page.goto(edgeBase + '/search?q=...')`로 검색 화면을 열고, 결과 제목을 기다린다. 그 뒤 `page.goto(edgeBase + '/')`로 **진짜 전체 이동**을 해 pagehide를 일으킨다. pagehide를 인위로 디스패치하지 않고, fetch를 바꿔치기하지 않고, 브라우저 실행 인자도 바꾸지 않는다.
5. `until('검색 품질 /_t/rum 전달', ...)`로 edge 기록을 기다린다. 고정 대기가 아니라 조건 재확인이다. 기록이 오면 지금과 같은 단언을 한다.
6. 끝나면 브라우저·edge 대역(남은 연결 포함)·웹 서버·고정 API 서버를 모두 닫는다. 웹 서버는 지금처럼 Windows에서 `taskkill /t /f`로 자식까지 정리한다.

모양(설명용, 그대로 커밋하는 코드가 아니다):

```js
const edge = createServer((req, res) => {
  if (req.method === 'POST' && req.url === '/_t/rum') {
    // 본문을 Buffer로 모아 기록 → forwardRum(c, body, contentType) → upstream 기록 → 204
    return;
  }
  // 나머지: http.request(웹 운영 서버)로 메서드·경로·머리·본문·응답을 그대로 넘김
});
```

**왜 결정적인가**

- 페이지 출처가 edge 대역이므로 같은 출처 `POST /_t/rum`이 갈 곳은 edge 대역 하나뿐이다. Playwright가 그 요청을 보든 못 보든, 브라우저는 실제 네트워크로 edge에 보낸다.
- edge는 요청을 받은 뒤에야 기록을 남긴다. 요청이 없으면 ②가 실패하고, 있으면 ②~⑥이 실제 값으로 판정된다. 가로채기 누락으로 인한 거짓 실패가 없다.
- 기다림은 `until`(조건 재확인, 최대 120초)이고 `waitForTimeout`·`networkidle`을 쓰지 않는다.
- 검색 API 고정 응답은 보통 fetch라 그대로 route로 준비한다. 실제 지표 경로(gw-fan·수집기·Prometheus)는 바꾸지 않는다.

### 5. 시험 계획(`K5-FIX ①`~`⑥`)

시험 이름은 `V-T56 ⑤ K5 웹 검색 화면이 보낸 사건이 지표로 보인다`를 그대로 둔다. 장부·`trace-check`가 그 이름으로 `V-T56 ⑤`를 찾기 때문이다. 새 단계 ID는 시험 파일의 단언 블록 주석과 아래 표에만 쓴다(별도 `test()` 이름을 늘리지 않는다).

| 시험 ID | 무엇을 단언하는가 | 관측점 | 실패하면 무엇을 알 수 있나 |
| --- | --- | --- | --- |
| `K5-FIX ①` | 검색 화면이 edge 대역 뒤 운영 빌드에서 결과 1개를 그린다. `page.goto` 응답 200, `검색 결과 1개` 제목 보임 | 브라우저 화면 | edge의 통과 프록시가 HTML·JS·RSC를 깨뜨렸는지 먼저 가른다 |
| `K5-FIX ②` | `page.goto('/')`의 실제 pagehide가 `POST /_t/rum`을 보냈다. edge 기록이 있고 `url === '/_t/rum'`(쿼리 없음), 본문 바이트 > 0, `content-length`가 있으면 받은 바이트 수와 같다 | edge 대역 수신 기록 | 이번 실패의 핵심. 요청이 안 오면 앱이 안 보낸 것인지(제품) 프록시가 막은 것인지 ①과 함께 가른다 |
| `K5-FIX ③` | 본문이 계약 `RumSample` 판 2 모양이다. JSON으로 풀리고 `app === 'web'`, `route === '/search'`, `counters`에 `search_results_shown_total`이 있고 합이 1 이상 | edge가 받은 원문 바이트 | 본문이 계약과 다르거나 검색 품질 counters가 빠졌는지 |
| `K5-FIX ④` | edge가 CloudFront 머리를 붙여 실제 gw-fan에 넘겼고 `204`·빈 본문을 받았다. `content-type`이 `application/json`으로 시작 | `forwardRum` 응답 기록 | 게이트웨이가 거절했는지(403/413/415 등) |
| `K5-FIX ⑤` | Prometheus `sum(search_results_shown_total{app="web",route="/search"})`가 본문 counters 합만큼 **정확히** 늘었다(증가 전/후 차이 == 합, 합 ≥ 1) | Prometheus API 프록시 | 수집기·라벨·Prometheus 경로가 끊겼는지 |
| `K5-FIX ⑥` | 본문에 `SEARCH_TERM`이 없고 `?q=`가 없다. edge가 받은 URL은 정확히 `/_t/rum`이고 쿼리가 없다 | edge가 받은 원문 바이트·URL | 검색어·쿼리 문자열이 새는지(프라이버시, 기존 단언 유지) |

- 기존 단언(본문이 비지 않음, `postData`와 바이트 수, gw-fan 204·빈 본문, `content-type`, `app`·`route`, counters 합, Prometheus 정확 증가, `searchFlushes.length === 1`, 검색어 없음)은 **빼지 않는다**. `page.route('**/_t/rum')`만 없애고 수신 지점을 edge로 옮긴다.
- `skip`·`only`·`todo`·`retry`·`waitForTimeout`·`networkidle`·`as any`·`as unknown as`를 쓰지 않는다. `until`의 `sleep`은 조건 재확인 간격이다.
- `pagehide`를 `page.evaluate`로 직접 디스패치하지 않는다. 실제 `page.goto` 이동만 쓴다.
- 브라우저가 보낸 본문에는 검색어가 없어야 하므로, 실패 문구에도 검색어를 찍지 않는다(현재 단언과 같다).

### 6. 바뀔 파일

| 파일 | 역할 | 내용 |
| --- | --- | --- |
| `tools/local/e2e/telemetry-browser.e2e.mjs` | test | edge 대역 추가, `page.route('**/_t/rum')` 삭제, 페이지 출처를 edge로, `K5-FIX ①`~`⑥` 단언 블록과 주석, 머리 주석의 실행 명령·"로컬 전용, CI 잡 없음" 유지, 정리(cleanup) 추가 |
| `docs/review/plans/FIX-k5-pagehide-2026-12-09.md` | plan·test·review·record | 이 계획, 실패 확인·시험 리뷰·담당 표·기록 |

- `tools/local/README.md`는 고치지 않는다. K5 명령(`node --test --test-timeout=900000 tools/local/e2e/telemetry-browser.e2e.mjs`)과 "로컬 전용" 설명이 이미 맞다.
- `packages/telemetry`, `apps/web`, `services/telemetry-ingest`, `deploy/`, `.github/workflows/ci-kind.yml`은 고치지 않는다. S4(`tools/local/observability.test.mjs`)가 CI에 K5가 없는 것을 계속 단언한다.
- 새 시험 보조 모듈을 만들지 않고 edge 대역을 시험 파일 안에 둔다. 병합 열차에서 코드 diff를 이 파일 하나로 줄이기 위해서다.
- 생성 파일(`deploy/gateways/*.routes.yaml`, `docs/review/ledger/*`, 디자인 토큰, 로컬 대시보드)과 잠금 파일은 건드리지 않는다.

### 7. 실행 전제와 정확한 명령

전제: Windows PC, Docker Desktop 실행 중(`docker info`), Node 24, pnpm 12, 저장소 뿌리에서 `corepack pnpm install --frozen-lockfile` 완료. Docker 잠금은 `bash D:/ticketpass-locks/lock.sh take docker fix-k5-pagehide`로 잡고 끝나면 놓는다. `pause`가 있으면 kind 단계를 하지 않고 "미실행(측정 창)"으로 적는다.

```powershell
# 저장소 뿌리, Docker·Node 전제
corepack pnpm install --frozen-lockfile
pnpm --filter @peaket/web... build

# Playwright(브라우저 포함)는 tools/web-checks 작업 공간의 것을 쓴다
pnpm --dir tools/web-checks install --frozen-lockfile
pnpm --dir tools/web-checks exec playwright install chromium

# 다른 세션과 겹치지 않게 클러스터 이름·시작 포트를 따로 준다(값은 예시)
$env:PEAKET_CLUSTER = 'fix-k5-pagehide'
$env:PEAKET_GATEWAY_BASE_PORT = '18741'
node tools/local/cluster.mjs gateways        # 클러스터가 없으면 포트 매핑을 건 채로 만든다
node tools/local/cluster.mjs observability   # 수집기를 긁을 Prometheus
node tools/local/cluster.mjs telemetry-ingest  # 수집기 배포, gw-fan 라우트를 실제 수집기로 되돌림

# K5(이 묶음의 게이트)
node --test --test-timeout=900000 tools/local/e2e/telemetry-browser.e2e.mjs

# 정리
node tools/local/cluster.mjs down
bash D:/ticketpass-locks/lock.sh drop docker fix-k5-pagehide
```

- K5는 로컬 전용이다. CI 잡·`ci-kind.yml` 단계를 더하지 않고, 잡 시간 한도도 그대로다.
- 웹 운영 빌드(`apps/web/.next/BUILD_ID`)가 없으면 시험이 먼저 멈추고 빌드 명령을 알린다(지금과 같다).
- `gateways`는 kind 클러스터를 만들 때 포트 매핑을 정한다. 이미 매핑 없는 클러스터가 있으면 `down` 뒤 `up`으로 다시 만든다(README §게이트웨이).
- Docker 엔진이 없거나 kind를 띄울 수 없으면 K5는 "미실행"으로 남기고, 시험 코드 리뷰와 정적 게이트만 하고 초록이라고 하지 않는다.

### 8. 기준 실패와 고친 뒤 통과 증거

**고치기 전(기준)**

- `node --test --test-timeout=900000 tools/local/e2e/telemetry-browser.e2e.mjs` → 실패. `until('검색 품질 /_t/rum 전달')`가 120초에 끝나고 `forwarded`가 비어 있다. F-01-12-kind `## 시험 결과`(2026-12-09)에 같은 결과와 최소 재현(`routed []`, 서버 hit 1)이 기록돼 있다.
- 이 계획 역할은 kind·웹 운영 빌드·Playwright 전제가 있어 K5를 다시 돌리지 않았다. 시험 담당이 고치기 전에 같은 명령으로 재현해 실제 출력을 `## 실패 확인`에 적는다.

**고친 뒤(시험 담당이 남길 증거)**

| 증거 | 기대 |
| --- | --- |
| K5 명령 | `1개 중 1 통과·0 실패`(실패 0), 걸린 시간 기록 |
| `K5-FIX ②` | edge가 받은 검색 품질 `POST /_t/rum` 1건, 본문 바이트 > 0 |
| `K5-FIX ③` | `app="web"`, `route="/search"`, `search_results_shown_total` counters 합 ≥ 1 |
| `K5-FIX ④` | gw-fan 응답 204·빈 본문, `content-type: application/json...` |
| `K5-FIX ⑤` | Prometheus 증가 전 값·후 값·차이를 적고, 차이 == counters 합 |
| `K5-FIX ⑥` | 본문에 검색어·`?q=` 없음, URL이 정확히 `/_t/rum` |
| 정적 동반 | `node --check` 0, `pnpm exec eslint tools/local/e2e/telemetry-browser.e2e.mjs` 0, `node --test tools/local/observability.test.mjs` 13/13, `python -X utf8 tools/doc-check/check_all.py` 오류 0(경고는 기준값), `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` 통과 |

- K5가 실패하면 edge 기록·gw-fan 응답·Prometheus 값을 `## 실패 확인`에 그대로 적고, 단언을 약화하지 않는다. edge가 요청을 못 받으면 증거와 어긋나므로 시험을 더 고치지 말고 계획으로 돌아와 감독에게 알린다.
- `K5-FIX ⑤`의 Prometheus 값은 검색어를 찍지 않는다. 쿼리와 숫자만 적는다.

### 9. B 묶음 절차(시험만)

1. **계획**(이 커밋): 이 파일만. `Batch-Kind: test-only` 꼬리말.
2. **시험**: `tools/local/e2e/telemetry-browser.e2e.mjs`만 고치고, 고치기 전/뒤 결과를 이 파일 `## 실패 확인`에 적는다. 커밋 꼬리말 `Role: test`.
3. **시험 리뷰**: 계획·시험 diff·정본 V-T56 ⑤·검색 §11·observability §11을 대조하고 `## 리뷰` 아래 `### 시험 리뷰`를 채운다. 판정이 "시험 고정"이면 다음으로, 결함이면 `review-fix`(Fix-By: test)로 시험을 다시 고친다.
4. **기록**: R-988. `docs/PROGRESS.md`와 `docs/lanes/lane6-cleanup.md`의 K5-01 줄에 "K5 시험 고침·통과"를 남기고, 이 계획 파일의 `## 기록과 다음`을 채운다.

- **구현 커밋은 없다.** 제품 결함이 증명되지 않았기 때문이다. `roles-check`는 plan 커밋의 `Batch-Kind: test-only`를 읽어 이 묶음을 '시험만'으로 분류하고, 필요한 역할을 `plan < test < review`로 본다. `impl`은 요구하지 않는다. `Batch-Kind`를 빼면 '코드' 묶음으로 분류돼 `impl` 커밋이 없다고 실패하므로 반드시 단다.
- `Batch-Grade`·`Batch-Order`는 시험만 묶음에서 달 수 없다(달면 roles-check가 실패한다).
- 계획 커밋 직후 roles-check는 `test`·`review`가 아직 없다고 말한다. 이는 정상이고, 시험·리뷰 커밋이 쌓이면 통과한다.

### 10. 병합 열차 메모

- 이 가지는 3묶음 병합 열차의 **첫 번째**다. 기준은 `origin/develop` `40a6bdbfc`이고, 합치기 전에 최신 `origin/develop`으로 rebase한다.
- 이 가지의 코드 diff는 `tools/local/e2e/telemetry-browser.e2e.mjs` **하나**로 유지한다. 계획·리뷰·기록 커밋은 이 묶음 계획 파일과 `docs/PROGRESS.md`·`docs/lanes/lane6-cleanup.md`만 고친다.
- `tools/local/README.md`, `packages/`, `apps/`, `services/`, `deploy/`, `.github/`, 잠금 파일, 생성 파일은 건드리지 않는다. 다른 열차 가지와 겹칠 공용 파일을 만들지 않는다.
- 같은 파일을 다른 열차 가지가 먼저 고쳤으면 강제로 덮지 말고 멈춰 감독에게 알린다(병합 열차 충돌).
- 계획 역할은 합치기·푸시를 하지 않는다. 열차 합치기는 감독 몫이다.

### 11. 열린 질문과 감독에게

1. **(a) 채택 확인**: K5를 "실제 pagehide → 로컬 edge 대역 → 실제 gw-fan"으로 바꾸는 설계를 승인해 달라. 제품 변경은 없다. (d)의 인위 pagehide는 더 약한 시험이라 추천하지 않는다.
2. **T2 브라우저 확인**: K5가 통과하면 같은 경로(검색 화면→`/_t/rum`→Prometheus)를 실제 Chromium으로 한 번 본 것이 된다. 이것을 lane6 T2의 증거로 쓸지, T2를 따로 남길지는 감독이 정한다. 이 묶음은 K5 시험 자체를 게이트로 본다.
3. **무대가 없을 때**: Docker/kind를 띄울 수 없으면 K5를 "미실행"으로 두고 시험 코드만 리뷰한다. 초록이라고 하지 않는다.
4. **프록시가 앱을 깨뜨릴 때**: CSP·호스트·리다이렉트 때문에 edge 대역이 운영 빌드를 그대로 통과시키지 못하면, 제품을 고치지 말고 시험 프록시를 고친다. 그래도 안 되면 계획으로 돌아와 감독에게 알린다. 인위 pagehide로 몰래 바꾸지 않는다.

## 실패 확인

시험 담당(2026-12-09)이 고치기 전에 같은 명령으로 재현해 실제 출력을 이 표에 채운다. 아래는 F-01-12-kind가 남긴 기준 결과다.

| 시험 | 명령(저장소 뿌리) | 기준 결과 | 까닭 |
| --- | --- | --- | --- |
| `V-T56 ⑤ K5` | `node --test --test-timeout=900000 tools/local/e2e/telemetry-browser.e2e.mjs` | **실패**. `until('검색 품질 /_t/rum 전달')` 120초, `forwarded` 0 | `page.route('**/_t/rum')`가 실제 pagehide keepalive fetch를 보지 못한다. 최소 재현: route 콜백 `routed []`, 같은 화면을 띄운 로컬 서버에 `/_t/rum` 1회. 앱·gw-fan·수집기 경로는 정상(F-01-12-kind `## 시험 결과`, 2026-12-09) |
| K5 정적 동반 | `node --check tools/local/e2e/telemetry-browser.e2e.mjs`, `pnpm exec eslint tools/local/e2e/telemetry-browser.e2e.mjs`, `node --test tools/local/observability.test.mjs` | **통과**(2026-12-09 계획 단계): `node --check` 0, eslint 0, observability 13/13 | 시험 파일만 바꾸므로 이 셋은 기준값이다. S4는 `ci-kind.yml`에 K5가 없는 것을 본다 |

- **이 계획 역할이 돌린 것**: 문서 점검(`python -X utf8 tools/doc-check/check_all.py`) 오류 0·경고 26, `node --check`·eslint 0, `node --test tools/local/observability.test.mjs` 13/13, 계획 커밋 뒤 `roles-check`(test·review가 아직 없다는 정상 출력 확인). K5·kind·웹 빌드·Playwright는 전제가 무거워 돌리지 않았고, 시험 담당이 고치기 전/뒤에 돌린다.
- **시험 담당 재현(2026-12-09, 고치기 전 HEAD 파일)**: 같은 폴더에 둔 고치기 전 파일 사본으로 `node --test --test-timeout=900000 …`을 돌려 **실패**(`1개 중 0 통과·1 실패`, 테스트 시간 145,620ms)를 확인했다. 실패 지점은 예상대로 `Error: 기다림 한도: 검색 품질 /_t/rum 전달`(`until` 120초)이고 `forwarded`는 비어 있었다. 무대는 아래 `## 시험 결과`와 같은 kind 무대다. 원인은 계획 §2와 같다: Playwright `page.route('**/_t/rum')`가 실제 pagehide keepalive fetch를 보지 못한다. 검색어는 적지 않는다.
- **고친 뒤**: K5 `1개 중 1 통과·0 실패`, edge 수신 1건(186바이트), gw-fan 204·빈 본문, Prometheus 0 → 1(차이 +1 == counters 합 1), 검색어·`?q=` 없음. 자세한 값은 아래 `## 시험 결과`에 적는다. 검색어는 적지 않는다.

## 시험 결과

시험 담당(2026-12-09, 세션 `ses_da4f65fe8ffeN9uei2R9oLilBu`, 모델 deepseek-v4.1-flash)이 아래 무대에서 돌린 결과다.

- **무대**: Windows, Node v24.18.0, pnpm 12.16.0, Docker 29.8.1. kind 클러스터 `fix-k5-pagehide`(게이트웨이 포트 18741~18745), `gateways → observability → telemetry-ingest`, 웹 운영 빌드(`apps/web/.next/BUILD_ID`), `tools/web-checks`의 Playwright Chromium. Docker 잠금 `fix-k5-pagehide-2026-12-09`.
- **명령**: `node --test --test-timeout=900000 tools/local/e2e/telemetry-browser.e2e.mjs`
- **결과**: `1개 중 1 통과·0 실패`, 테스트 시간 12,451ms, 프로세스 13,028ms. (고치기 전 같은 무대: `0 통과·1 실패`, 145,620ms — 위 `## 실패 확인`)

| 단계 | 확인한 값 |
| --- | --- |
| `K5-FIX ①` | `page.goto('/search?q=…')` 응답 200, 결과 제목 `검색 결과 1개` 보임, edge 오류 0 |
| `K5-FIX ②` | 실제 pagehide가 보낸 `POST /_t/rum` 1건을 edge가 수신. `url="/_t/rum"`(쿼리 없음), 본문 186바이트 > 0, `content-length`가 있으면 받은 바이트와 같다는 단언 통과 |
| `K5-FIX ③` | 본문이 `RumSample` 판 2: `schemaVersion=2`, `app="web"`, `route="/search"`, `counters`에 `search_results_shown_total`(`zero:"false"`) 합 1 ≥ 1 |
| `K5-FIX ④` | `forwardRum`이 CloudFront 머리로 실제 gw-fan에 전달, 응답 204·빈 본문, `content-type` `application/json` |
| `K5-FIX ⑤` | Prometheus `sum(search_results_shown_total{app="web",route="/search"})` 0 → 1, 차이 +1 == counters 합 1 |
| `K5-FIX ⑥` | 본문 바이트에 검색어·`?q=` 없음, edge가 받은 URL 정확히 `/_t/rum` |

- 검색 품질 묶음은 1번만 갔다(`searchFlushes.length === 1`). `page.route('**/_t/rum')`는 없고 실제 `page.goto('/')` 이동만 썼으며, `pagehide`를 인위로 디스패치하지 않았다. `waitForTimeout`·`networkidle`·`skip`·`only`·`retry`·`as any`·`as unknown as`도 쓰지 않았다.
- **정적 동반**: `node --check` 0, `pnpm exec eslint tools/local/e2e/telemetry-browser.e2e.mjs` 0, `node --test tools/local/observability.test.mjs` 13/13(S4는 CI kind에 K5가 없는 것을 계속 단언), `python -X utf8 tools/doc-check/check_all.py` 오류 0·경고 26, `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`는 이 묶음을 시험만(`Batch-Kind: test-only`)으로 읽어 `impl`을 요구하지 않았다(남은 역할 review).
- **정리**: 브라우저·edge 대역(남은 연결 포함)·웹 운영 서버(taskkill `/t /f`)·고정 API 서버를 모두 닫았다. kind 클러스터는 `down`으로 내렸고 Docker 잠금은 놓았다.

## 리뷰

### 계획 자체 점검

- 원인은 F-01-12-kind `## 시험 결과`(2026-12-09)의 최소 재현과 `packages/telemetry/src/lite.ts` 196~210행(`sendBatch`의 keepalive), `apps/web/src/widgets/app-shell/model/search-quality-client.ts` 15~18행(pagehide·visibilitychange에서 flush)으로 맞춰 봤다. 앱이 보내는 본문은 정상이고, 실패는 Playwright route가 unload keepalive를 보지 못하는 데서 온다.
- 설계 (a)는 페이지 출처를 시험 안 edge 대역으로 바꾸는 것 하나이고, 제품·게이트웨이·수집기·CI는 바꾸지 않는다. K5의 확인 내용(검색어 없는 search counters → gw-fan → Prometheus)은 그대로다.
- `page.route('**/_t/rum')`만 없애고, 검색 API 고정 응답 route는 남긴다. 기존 단언은 빼지 않는다. `skip`·`only`·`retry`·고정 대기·`as any`를 쓰지 않는다.
- 바뀌는 코드 파일은 `tools/local/e2e/telemetry-browser.e2e.mjs` 하나다. 병합 열차 첫 가지로 diff를 좁게 유지한다.
- 남은 위험: edge 대역이 Next의 HTML·RSC·정적 자산을 그대로 통과시키는지, CSP·호스트·리다이렉트가 걸리지 않는지. ①이 먼저 그것을 가르고, 걸리면 시험 프록시를 고친다(제품 변경 아님).

### 시험 리뷰

**판정: 시험 고정**(고정 대상 커밋 `d70436ad0`, 지적 0). 시험 diff `fa5b5903d..d70436ad0`, 이 계획 전체, 정본 `docs/verification.md` V-T56 ⑤, `docs/features/search.md` §11, `docs/observability.md` §11, ADR-0271 결정 20, 제품 쪽 `packages/telemetry/src/lite.ts`의 `sendBatch`·`apps/web/src/widgets/app-shell/model/search-quality.ts`의 판 2 표본과 flush를 대조했다.

| 확인(계획 §5·리뷰 기준 (i)~(vii)) | 결과 | 근거 |
| --- | --- | --- |
| `/_t/rum`에 `page.route`가 없고 실제 pagehide를 그대로 쓴다 | 예 | 시험 파일의 `page.route`는 `**/v1/search*` 하나뿐(251행, 검색 결과를 그리게 하는 준비). `page.evaluate`의 인위 pagehide·fetch 대체·브라우저 인자 변경은 없다. 270행 `page.goto('/search?q=…')` → 276행 `page.goto('/')` 전체 이동만 쓴다 |
| edge가 원문 바이트를 받아 기존 `forwardRum`으로 gw-fan에 넘긴다 | 예 | `startEdge`가 135행에서 `POST /_t/rum`만 갈라 `for await`로 `Buffer`를 모아 `record`(url·body·contentType·contentLength)를 남기고, 144행에서 바뀌지 않은 `forwardRum`(81~112행)을 부른다. 다른 요청은 153~179행에서 메서드·머리·본문·응답을 웹 운영 서버로 넘긴다 |
| `K5-FIX ①`이 계획과 같다 | 예 | 270~272행: `page.goto` 응답 200, `검색 결과 1개` 제목 보임. 실패 문구에 edge 오류를 함께 낸다 |
| `K5-FIX ②`가 계획과 같다 | 예 | 279~285행: edge 기록에서 검색 품질 묶음을 기다려 `url === '/_t/rum'`, 본문 바이트 > 0, `content-length`가 있으면 받은 바이트 수와 같다. 전달 실패(`record.error`)는 시간 초과가 아니라 그 까닭으로 실패한다 |
| `K5-FIX ③`이 계획과 같다 | 예 | 302~313행: JSON으로 풀려 `schemaVersion === 2`, `app === 'web'`, `route === '/search'`, `counters`가 배열이고 `search_results_shown_total`이 있으며 합 ≥ 1 |
| `K5-FIX ④`가 계획과 같다 | 예 | 287~291행: `forwardRum`이 실제 gw-fan에 넘겨 `204`·빈 본문, `content-type`이 `application/json`으로 시작 |
| `K5-FIX ⑤`가 계획과 같다 | 예 | 275행에서 이동 전 `before`를 읽고, 315~318행에서 `until`(조건 재확인) 뒤 증가분 == 본문 counters 합을 단언한다. 정본 V-T56 ⑤의 '1 이상'보다 강한 '정확히'다 |
| `K5-FIX ⑥`과 기존 단언이 약해지지 않았다 | 예 | 297~300행이 edge가 받은 원문 `Buffer`에 `SEARCH_TERM`·`?q=`가 없는지 보고 URL이 정확히 `/_t/rum`인지 본다. 294~295행 `searchFlushes.length === 1`, ④의 204·빈 본문·content-type, ③의 app·route·counters 합도 남았다 |
| 제품·CI·생성 파일 diff가 0 | 예 | `git diff --name-only fa5b5903d..d70436ad0` → 이 계획 파일과 `tools/local/e2e/telemetry-browser.e2e.mjs` 둘뿐. `packages/`·`apps/`·`services/`·`deploy/`·`.github/`·잠금 파일 변경 없음 |
| `skip`·`only`·`retry`·고정 대기·`as any`가 없다 | 예 | grep 결과 `page.route('**/v1/search*')` 말고 금지어 0. 기다림은 `until`(500ms 재확인)과 `waitFor`(30초 한도)뿐이고 `waitForTimeout`·`networkidle`이 없다 |
| 두 서버와 브라우저를 닫는다 | 예 | 321~329행 `page.close` → `browser.close` → `edge.close`(남은 연결 destroy 뒤 close) → 웹 서버 `taskkill /t /f` → 고정 API `close`. 정상·단언 실패 경로 모두 `finally`다 |

- **기존 `postData` 바이트 단언**: 계획 §5는 이 단언을 "빼지 않는다"고 적었지만, 수신 지점을 edge로 옮기면 Playwright의 `postData`가 존재하지 않는다. 시험은 대신 받은 바이트 자체를 기록하고 `content-length` == 받은 바이트(283~285행)를 본다. 원문을 문자열로 풀었다 다시 인코딩하는 단계 자체가 없어져 같은 결함(재인코딩)이 생길 자리가 없으므로 약화가 아니다. 계획 문장과 다르지만 설계 (a)의 필연이다.
- **'실제 pagehide'의 범위**: 시험은 인위 디스패치 없이 전체 이동만 한다. 브라우저가 pagehide와 visibilitychange(hidden) 가운데 어느 리스너로 flush하든 `search-quality-client.ts` 15~18행이 같은 `flush()`를 부르고, 계획 §2도 둘을 같은 unload 경로로 본다. 실패의 핵심은 "Playwright route가 문서 밖 keepalive를 보지 못한다"였고, 이 시험은 네트워크 수신자에서 받으므로 그 지점을 건너뛰지 않는다.
- **URL 정확 단언의 성격**: edge 135행이 정확히 `POST /_t/rum`만 기록하므로 `flush.url === '/_t/rum'`은 구성상 참이다. 다만 쿼리가 붙은 요청은 기록되지 않고 웹 서버로 가 404가 되어 `until`이 시간 초과로 실패하므로 거짓 통과 경로는 없다.
- **한 번만 보냄**: `search-quality.ts` 60행이 보내기 전에 `counts.clear()`를 하므로 pagehide 뒤 두 번째 flush는 빈 묶음이다. `searchFlushes.length === 1`은 안정적이고, 홈으로 이동한 뒤의 pagehide도 검색 품질 묶음을 다시 보내지 않는다.
- **정리 미세**: `startEdge`가 `try` 앞(239행)이라 edge 시작 자체가 실패하면 웹·API 서버 정리가 `finally`에 닿지 않는다. `listen(0)` 실패는 사실상 없고 이 묶음 판정을 바꾸지 않아 고치지 않는다(다음에 이 파일을 만질 때 `try` 안으로 옮기면 좋다).

**돌린 명령**(이 리뷰, 작업 폴더 `D:/ticketpass/.claude/worktrees/fix-k5-pagehide`)

| 명령 | 결과 |
| --- | --- |
| `node --check tools/local/e2e/telemetry-browser.e2e.mjs` | 0 |
| `corepack pnpm exec eslint tools/local/e2e/telemetry-browser.e2e.mjs` | 0 (`pnpm.ps1` 실행 정책 때문에 `corepack pnpm`으로 돌렸다) |
| `node --test tools/local/observability.test.mjs` | 13개 중 13 통과·0 실패(2.5초). S4가 CI kind에 K5가 없음을 계속 단언 |
| `python -X utf8 tools/doc-check/check_all.py` | 오류 0, 경고 26(계획의 기준값과 같다) |
| `node tools/ci/roles-check.mjs --base origin/develop --head HEAD`(리뷰 커밋 전) | 실패 2건: `[차례]`·`[구성]` review 커밋 없음. `시험만 커밋 2개(plan 1·test 1·impl 0)`으로 읽어 impl은 요구하지 않았다(정상) |
| `git diff --name-only fa5b5903d..d70436ad0`·`git log --oneline origin/develop..HEAD` | 계획·시험 두 파일, plan·test 두 커밋. 계획 커밋 꼬리말 `Batch-Kind: test-only`, `Batch-Grade`·`Batch-Order` 없음 |

- **K5 실행**: 무대(kind `gateways → observability → telemetry-ingest`)가 이미 내려가 있어(현재 kubectl 문맥이 클러스터 없이 `localhost:8080`을 가리킨다) 이 리뷰에서 K5를 다시 돌리지 않았다. 위 표의 런타임 값은 시험 담당의 `## 시험 결과`(고치기 전 145,620ms 실패 → 고친 뒤 12,451ms 통과, edge 186바이트·gw-fan 204·Prometheus 0→1)를 인용한 것이고, 내가 새로 돌려 확인한 값이 아니다. 정적 동반은 내가 직접 돌려 위 표대로 확인했다.
- 계획 §11-2(T2 브라우저 확인 증거로 쓸지)와 §11-3·4는 감독 몫이며, 이 판정은 K5 시험 자체만 본다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_da5058ec1ffe6qzb1X216glU6Q | deepseek-v4.1-flash | 2026-12-09T22:20+09:00 | 2026-12-09T22:40+09:00 |
| test | ses_da4f65fe8ffeN9uei2R9oLilBu | deepseek-v4.1-flash | 2026-12-09T22:40+09:00 | 2026-12-09T23:03+09:00 |
| review | ses_da4df6f1affediZgc4rRxJOgNW | deepseek-v4.1-flash | 2026-12-09T23:10+09:00 | 2026-12-09T23:24+09:00 |

- 시험만 묶음이라 구현 담당은 없다. `test`·`review` 담당은 시작할 때 자기 줄을 더한다. 기록(`record`)은 표에 넣지 않는다(규칙).

## 기록

- 기록 담당(2026-12-09, `ses_da4d3dcacffe6H1FjsX5xcUVno`, deepseek-v4.1-flash). `docs/PROGRESS.md` R-988, 이 계획 파일 `## 기록`, `docs/lanes/lane6-cleanup.md`의 K5-01 줄을 고쳤다. 코드·시험·생성 파일은 고치지 않았다.
- 묶음 차례: 계획 `fa5b5903d` → 시험 `d70436ad0`(`tools/local/e2e/telemetry-browser.e2e.mjs` 한 파일) → 시험 리뷰 `0f104e21e`(지적 0·시험 고정) → 기록(이 커밋). **구현 커밋은 없다** — 제품 결함이 증명되지 않았고, 실패는 Playwright `page.route`가 실제 pagehide keepalive fetch를 보지 못한 시험 설계 결함이었다.
- 무엇을 고쳤나: `page.route('**/_t/rum')`를 없애고, 시험 안 edge 대역(`127.0.0.1:0`)을 페이지 출처로 세워 `POST /_t/rum` 원문 바이트를 받아 기존 `forwardRum`(CloudFront 머리)으로 실제 gw-fan에 넘긴다. 검색 API 고정 응답 route만 남기고, 실제 `page.goto('/')` 전체 이동으로 pagehide를 일으킨다(인위 디스패치·fetch 대체·브라우저 인자 변경 없음).
- 결과(시험 담당 `## 시험 결과` 인용): `K5-FIX ①`~`⑥` 통과 — 화면 200·결과 1개, 원문 186바이트·`url="/_t/rum"`(쿼리 없음), `schemaVersion=2`·`app="web"`·`route="/search"`·counters 합 1, gw-fan 204·빈 본문·`application/json`, Prometheus 0→1(차이 +1 == counters 합), 검색어·`?q=` 없음. 고치기 전 같은 무대 145,620ms 실패 → 고친 뒤 12,451ms 통과(1/1).
- 게이트(2026-12-09, 작업 폴더 `D:/ticketpass/.claude/worktrees/fix-k5-pagehide`): `node --check`·`eslint` 0, `node --test tools/local/observability.test.mjs` 13/13(CI kind에 K5가 없음을 계속 단언), `python -I -X utf8 tools/doc-check/check_all.py` 오류 0·경고 26, `node tools/ci/roles-check.mjs --base origin/develop --head HEAD` 통과(시험만: plan 1·test 1·review 1·record 1, `impl` 요구 없음), `git diff --check` 0.
- 기록 파일: `docs/PROGRESS.md`가 40,960바이트 상한에 가까워 가장 오래된 진행 로그 R-984·R-985를 `docs/progress-archive.md` 끝으로 옮겼다(옮긴 뒤 39,781바이트). `node tools/ci/records.mjs --check`는 R-988의 `docs/review/consistency-review.md` 표 행과 `docs/00-summary.md` §4 줄을 요구한다(합친 뒤 전체 감독 몫, 예상된 상태 — 이 커밋에서 고치지 않았다).
- 남은 것(이 기록으로 닫지 않는다): **T2 브라우저 확인은 lane6에 따로 남는다**(K5 통과를 T2 증거로 쓸지는 감독 몫, 계획 §11-2). **K5 CI 잡은 만들지 않았다**(`ci-kind.yml` 그대로, S4가 계속 단언) — CI kind 원격 1회(잡 시간)·`mesh-netpol` 대역 확인·T4/소유자(CloudFront 화면 배포 넷·WAF·Sentry 전달·`PEAKET_KIND_IN_CI`·운영 Prometheus Operator)·합친 뒤 develop K5 재확인이 남는다. F-01-12는 `일부 완료` 그대로이고 BUILD_ORDER·release-scope는 고치지 않았다.

## 기록과 다음

- **시험 담당**: `tools/local/e2e/telemetry-browser.e2e.mjs`만 4절대로 고치고, 고치기 전/뒤 K5 결과를 `## 실패 확인`에 적는다. 커밋 꼬리말에 `Role: test`, `Batch: FIX-k5-pagehide-2026-12-09`, 실제 세션·모델을 단다.
- **시험 리뷰 담당**: `## 리뷰` 아래 `### 시험 리뷰`를 채운다. 결함이면 `review-fix`(Fix-By: test)로 시험을 다시 고치고 다시 리뷰받는다.
- **기록(R-988)**: `docs/PROGRESS.md` R-988과 `docs/lanes/lane6-cleanup.md`의 K5-01 줄에 "K5 시험 고침(edge 대역)·통과"를 남긴다. F-01-12 계획 파일·장부·생성 파일은 고치지 않는다(K5 이름과 `V-T56 ⑤` 매핑이 그대로라 장부 갱신이 필요 없다).
- **합친 뒤**: `develop`에서 K5를 한 번 더 돌려 같은 결과를 확인한다. T2·CI kind 원격 1회·mesh 대역 확인·T4/소유자는 이 묶음이 닫지 않고 lane6에 남긴다.

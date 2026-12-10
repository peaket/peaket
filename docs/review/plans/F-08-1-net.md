# F-08-1-net 슬라이스 계획: 좌석맵 랩 서버가 압축해서 보내게 한다(측정 도구 고침)

- **상위 기능**: F-08-1(LCH-200, 경로별 번들 예산·좌석맵 랩·web-vitals p75, 판정 FE-T10)
- **이 슬라이스**: `docs/BUILD_ORDER.md` F-08-1 줄 꼬리의 남은 몫 "T2 — 망 흉내(왕복 150ms·1.6Mbps) 공식 20회 Worker·Canvas"를 **잴 수 있게 만드는 준비**만 한다. 공식 20회 측정 자체는 이 슬라이스 뒤에 측정 창 갈래가 돌린다.
- **기준**: 이 작업 트리 `claude/lane-measure-f78c2f`, 커밋 `c0e2baea9`(2026-12-08).
- **정본**: `docs/frontend.md` §5.8 '성능 예산 표'의 좌석 화면 행·'판정은 둘로 나눈다'(중급 모바일 프로필)·'좌석맵 INP 시나리오', §5.17 FE-T10 줄, §5.2 '좌석맵 파일 크기'(열 단위 파일과 PoC 압축 크기), §4.4.2 '좌석 스냅샷 이진 형식'의 '전송할 때의 압축은 HTTP `Content-Encoding`(br·gzip)에 맡긴다', §5.9 표의 '낮은 우선순위 미리 받기'. 압축 전송을 흉내 낸 앞선 도구는 `tools/web-checks/seatmap/RESULT.md` '받기'·'다시 잰 값'과 `tools/web-checks/lib/serve.mjs`(미리 압축한 `.br` 짝)이다. 이 슬라이스의 앞 계획·보고는 `docs/review/plans/F-08-1.md` §2 5·§6.1·§6.3·§6.4와 `docs/review/measurements/F-08-1.md` §2·§4다.
- **경계**: 이 슬라이스는 **측정 무대(랩 서버)가 운영처럼 압축해서 보내게 하는 것**이지 제품을 바꾸는 것이 아니다. `@peaket/seatmap`·`apps/web`·좌석 화면 코드와 정본의 예산 값(첫 그림·INP·긴 작업·메시지 p95·Worker 크기)은 그대로 둔다.

쉬운 말: 브라우저는 "나는 이런 압축을 풀 수 있다"를 `Accept-Encoding` 머리글로 알리고, 서버는 고른 압축을 `Content-Encoding` 머리글로 알린다. brotli(`br`)와 gzip은 웹에서 널리 쓰는 두 압축 방식이고, brotli가 보통 더 작게 줄인다. CDN(사용자 가까이에서 파일을 대신 내주는 전송망)은 이 압축을 해 준다. 그런데 랩 서버는 압축하지 않아, 느린 휴대폰 회선을 흉내 내면 운영보다 십수 배 많은 바이트를 받게 된다.

## 1. 실패하는 행동

2026-12-08 07:06~07:12 KST에 `PEAKET_LAB_NETWORK=1 pnpm run seatmap-lab`(작업 폴더 `tools/web-checks`)을 돌렸다.

1. **Worker 첫 그림이 20회 모두 11초대**: 11,501~12,160ms(p75 11,866ms)로 FE-T10의 첫 그림 한도(§5.17 FE-T10 줄)를 크게 넘어 `F081-11 좌석맵 랩 Worker`가 실패했고, 직렬 실행이라 Canvas 모드는 돌지 않았다. 같은 날 망 흉내를 끈 20회는 Worker 첫 그림 p75 557ms로 통과했다.
2. **원인은 압축 없는 전송**: 랩 서버 `tools/web-checks/seats/server.mjs`는 모든 응답을 원본 그대로 보낸다(`send()`가 `content-type`·`cache-control`만 단다). 첫 그림 전에 받는 바이트는 다음과 같다(측정 창 갈래가 같은 날 잰 값).

   | 파일 | 원본 | brotli(품질 11) | gzip |
   | --- | --- | --- | --- |
   | `seats/gen/layout.json`(5만 석 좌석맵 파일) | 1,828,609B | 15,849B | 141,794B |
   | `seats/dist/assets/index-*.js` | 141,683B | 38,560B | — |
   | `seats/dist/assets/worker-*.js` | 142,647B | 37,342B | — |

   1.6Mbps(초당 200KB)에서 원본 약 2.1MB는 약 10.6초이고, 여기에 왕복 150ms가 요청마다 붙어 11초대가 된다.
3. **앞선 보고의 짐작이 틀렸다**: `docs/review/measurements/F-08-1.md` §2와 `tools/web-checks/seats/lab.spec.mjs` 머리 주석은 "Worker의 fetch에는 페이지 세션의 망 흉내가 걸리지 않을 수 있다"고 적었다. 이번 실행에서 Worker가 받는 좌석맵 파일까지 느려졌으므로 **Worker의 받기에도 망 흉내가 걸린다**.
4. **그래서 이 조건의 값은 무효다**: 운영은 CDN이 압축해 보내고(§4.4.2 '전송할 때의 압축', §5.2 '좌석맵 파일 크기'의 PoC brotli 크기, `seatmap/RESULT.md` '받기'), 랩만 압축 없이 보낸다. 지금 무대로 망 흉내 20회를 다시 돌려도 회선 시간만 재게 되어 FE-T10 판정에 쓸 수 없다.
5. **조용히 낡은 서버를 다시 쓸 위험**: `playwright.seatmap-lab.config.mjs`는 CI가 아니면 `reuseExistingServer`로 이미 떠 있는 서버를 다시 쓴다. 고친 뒤에도 고치기 전 서버가 4131 포트에 남아 있으면 압축 없이 재고도 그 사실이 결과에 남지 않는다.

## 2. 정확한 기대 규칙

### 2.1 압축은 측정 도구에서만 한다

- 압축은 랩 서버(`tools/web-checks/seats/server.mjs`)와 그 도우미(`tools/web-checks/lib/serve.mjs`)에서만 한다. 제품 코드(`packages/seatmap`, `apps/web`, 시험 페이지 `seats/page/`)와 정본 예산 값은 바꾸지 않는다. 시험 페이지의 빌드 결과(`seats/dist/`)도 바이트 하나 바꾸지 않는다.
- 같은 서버를 쓰는 S-T21 화면 시험(`playwright.seats.config.mjs`)도 압축된 응답을 받게 된다. 브라우저가 스스로 풀므로 화면 동작은 같아야 한다.

### 2.2 무엇을 어떤 압축으로 보내나

- **고르는 규칙**(`pickEncoding`): 요청의 `Accept-Encoding`에 `br`이 있고 품질 값(`q`)이 0보다 크면 `br`, 아니면 `gzip`이 그렇게 있으면 `gzip`, 둘 다 아니면 원본이다. 이름은 대소문자를 가리지 않고 앞뒤 빈칸을 무시한다. `q=0`은 "받지 않는다"는 뜻이다. `*`(q>0)은 목록에 없는 모든 방식을 받는다는 뜻이라, `br`이 `q=0`으로 따로 막혀 있지 않으면 `br`, 막혀 있으면 `gzip`을 고른다. 머리글이 없거나 비었거나 `identity`뿐이면 원본이다.
- **압축 대상**: ① 좌석맵 파일 응답(`GET /v1/events/{id}/seatmap-layouts/{n}.json`), ② 빌드한 정적 자원 가운데 글 형식(`.html`·`.js`·`.css`·`.json`·`.svg`). 그림(`.png`·`.ico`)과 모르는 형식은 압축하지 않는다(이미 압축된 형식이라 이득이 없다).
- **압축하지 않는 것**: 좌석 스냅샷(`GET …/seatmap-snapshot`)은 요청마다 구역 판 번호로 새로 만드는 본문이라 미리 압축할 수 없고, 5만 석 전체가 수 KB(§4.4.2)라 회선 몫이 작다. 이 슬라이스에서는 원본 그대로 둔다(§8에 남긴다). `/__seats/*` 제어 응답, `/v1/` 404 응답, 좌석 스트림(WebSocket)도 그대로다.
- **압축 수준**: brotli 품질 11, gzip 수준 6(Node `zlib` 기본)으로 한다. `seatmap/RESULT.md`의 PoC가 쓴 값과 같다. CDN이 실제로 쓰는 수준은 모른다(§8).

### 2.3 서버 시작 때 한 번만 압축한다

- 서버가 귀를 열기(listen) **전에**, 좌석맵 파일 본문과 압축 대상 정적 자원마다 원본·br·gzip 세 벌을 만들어 메모리에 둔다. 요청을 받을 때는 고른 벌을 그대로 보낼 뿐 다시 압축하지 않는다. 압축 비용이 회차의 첫 그림에 섞이지 않게 하기 위해서다.
- 서버는 그동안 한 압축 횟수(`compressions`)와 파일별 세 벌의 바이트(`encoded`)를 `GET /__seats/log`에 싣는다. 서버가 뜬 직후에 이미 `compressions = 2 × (압축 대상 수)`이고, 요청을 몇 번 받아도 늘지 않아야 한다. `/__seats/reset`은 이 둘을 비우지 않는다.
- 시작이 몇 초 길어진다(1.8MB brotli 품질 11). Playwright `webServer.timeout` 60초 안이어야 하며, 구현 담당이 실제 시작 시간을 시험 결과에 적는다.

### 2.4 응답 머리글

- 압축 대상 응답에는 늘 `vary: accept-encoding`을 단다(원본을 보낼 때도. 캐시가 다른 손님의 압축본을 섞어 주지 않게 하는 표준 표시다).
- 압축해 보낼 때만 `content-encoding: br` 또는 `content-encoding: gzip`을 단다. 원본이면 `content-encoding`을 달지 않는다.
- `content-type`은 원래 파일의 형식 그대로(좌석맵 파일은 `application/json; charset=utf-8`), `cache-control: no-store`도 그대로다. `content-length`는 실제로 보낸(압축 뒤) 바이트 수다.
- 보낸 본문을 그 인코딩으로 풀면 원본과 바이트까지 같아야 한다.

### 2.5 기존 제어·기록은 그대로다

- `/__seats/log`의 기존 칸(`now`·`layoutRequests`·`snapshots`·`stream`)과 뜻은 바뀌지 않는다. `layoutRequests`는 인코딩과 상관없이 좌석맵 파일 요청마다 하나씩 는다.
- `/__seats/reset`·`/__seats/delta`·`/__seats/interval`·`/__seats/close`와 그 오류 응답(400), `/v1/` 404 문제 응답, 스냅샷 응답(`application/octet-stream`), WebSocket 업그레이드 처리는 그대로다.
- 정적 파일은 지금처럼 서버가 뜰 때 훑은 지도의 열쇠로만 찾는다(경로 주입 방지, `lib/serve.mjs` `fileIndex`·`keyOfUrl`). 압축 벌도 그 열쇠로만 찾는다.
- 명령줄로 띄우는 법(`node seats/server.mjs --port <번호> [--host …]`)과 두 Playwright 설정의 `webServer.command`는 바꾸지 않는다.

### 2.6 전송 기록과 무효 판정(추천 적용, 2026-12-08)

- 서버는 좌석맵 파일·정적 자원 응답마다 전송 기록 한 줄 `{ at, kind: 'layout' | 'asset', key, encoding: 'br' | 'gzip' | 'identity', bytes, rawBytes }`를 `/__seats/log`의 새 칸 `transfers`에 쌓는다(`bytes`는 보낸 바이트, `rawBytes`는 원본 바이트). `/__seats/reset`은 `transfers`도 비운다.
- 랩(`seats/lab.spec.mjs`)은 회차를 시작하기 전에 `transfers` 길이를 읽고, 회차가 끝나면 그 뒤에 쌓인 줄만 잘라 `transferOf`로 회차 기록 `run.transfer`를 만든다. 회차 기록에는 `run.network`(망 흉내 켬 여부)도 넣는다. 회차 사이에 `/__seats/reset`을 새로 부르지 않는다(지금 랩 동작을 바꾸지 않는다).
- **무효 규칙**(`invalidReason`에 더한다): `run.network === true`인 회차에서 ① `run.transfer`가 없거나 좌석맵 파일 전송이 없으면 '전송 기록이 없다', ② 좌석맵 파일이 `identity`로 왔으면 '망 흉내에서 좌석맵 파일이 압축 없이 왔다'로 무효다. `gzip`은 유효다(운영의 일부 손님과 같은 조건이라 비관적이지만 실제적이다). 망 흉내를 끈 회차는 전송을 기록만 하고 판정에 쓰지 않는다. 그래서 기존 회차 기록(`network` 없음)의 판정은 바뀌지 않는다.
- ①은 §1의 5(낡은 서버 다시 쓰기)도 막는다. 고치기 전 서버는 `transfers`를 내지 않으므로 망 흉내 회차가 모두 무효가 되고, 조용한 통과 대신 '유효 0회'가 드러난다.
- **보고**: `summary.json`에 모드마다 `transfer`(좌석맵 파일 인코딩별 회차 수, 좌석맵 파일 최대 보낸 바이트와 원본 바이트, 정적 자원 최대 보낸 바이트 합과 원본 합)를 싣고, `report.md`의 조건 줄 아래에 한 줄 '전송 압축: …'을 적는다. 요약은 순수 함수 `transferSummary`가 만든다.
- 고른 까닭: 압축 여부가 결과 파일에 남지 않으면 이번 같은 무효 측정을 결과만 보고 가를 수 없다. 판정 함수에 넣어야 보고서·장부가 같은 규칙으로 무효를 센다.

## 3. 인터페이스와 키

### 3.1 순수 함수

`tools/web-checks/lib/serve.mjs`에 더한다(지금 있는 `acceptsBrotli`·`serveStatic`의 동작은 바꾸지 않는다).

| 이름 | 모양 | 규칙 |
| --- | --- | --- |
| `pickEncoding` | `(acceptEncoding: string \| string[] \| undefined) => 'br' \| 'gzip' \| null` | §2.2 '고르는 규칙'. 배열이면 쉼표로 이어 한 값으로 본다 |
| `precompress` | `(body: Buffer \| string) => { identity: Buffer, br: Buffer, gzip: Buffer }` | brotli 품질 11, gzip 수준 6. 각 벌을 풀면 `identity`와 같다 |
| `COMPRESSIBLE` | `ReadonlySet<string>` | 압축 대상 확장자 `.html`·`.js`·`.css`·`.json`·`.svg` |

`tools/web-checks/seats/lab-judge.mjs`에 더하고 바꾼다.

| 이름 | 모양 | 규칙 |
| --- | --- | --- |
| `transferOf` | `(entries: TransferEntry[]) => { layout: { encoding, bytes, rawBytes } \| null, assets: { count, bytes, rawBytes, encodings: { br, gzip, identity } } }` | 회차 하나의 전송 줄을 모은다. 좌석맵 파일이 여러 번이면 마지막 줄을 쓴다. 정적 자원은 합한다. 모르는 `kind`·깨진 줄은 버린다 |
| `transferSummary` | `(runs: object[]) => { layout: { encodings: { br, gzip, identity, none }, maxBytes, maxRawBytes }, assets: { maxBytes, maxRawBytes } }` | 모드 하나의 회차들에서 §2.6 '보고' 칸을 낸다. `transfer`가 없는 회차는 `none`으로 센다 |
| `invalidReason`(바꿈) | 지금과 같음 | §2.6 '무효 규칙'을 기존 규칙 **뒤에** 더한다. `run.network !== true`면 지금과 같은 결과 |

### 3.2 서버 모듈

`tools/web-checks/seats/server.mjs`는 지금 불러오기만 해도 명령줄을 읽고, 준비(`prepare()`, `dist`가 없으면 Vite 빌드)를 하고, 4130 포트에 귀를 연다. 시험이 서버를 불러 쓸 수 있게 다음처럼 나눈다(`lib/serve.mjs`와 같은 꼴).

| 이름 | 모양 | 규칙 |
| --- | --- | --- |
| `startSeatsServer` | `({ port, host = '127.0.0.1', dist, layoutBody, now = Date.now }) => Promise<http.Server>` | `dist`(정적 자원 폴더)를 훑고 §2.3대로 미리 압축한 뒤 귀를 연다. `port: 0`이면 빈 포트. 준비·빌드는 하지 않는다 |
| 명령줄 진입 | `process.argv[1]`이 이 파일일 때만 | 지금처럼 `--port`·`--host`를 읽고 `prepare()` → `layoutFile(GEN)` 읽기 → `startSeatsServer` → 지금과 같은 시작 줄 출력 |

- 바뀌는 파일: `tools/web-checks/lib/serve.mjs`(순수 함수 더함), `tools/web-checks/seats/server.mjs`(나눔·압축·전송 기록), `tools/web-checks/seats/lab-judge.mjs`(전송 요약·무효 규칙), `tools/web-checks/seats/lab.spec.mjs`(회차 전송 기록 잇기, `summary.json`·`report.md` 한 줄, 머리 주석의 틀린 짐작 고침). 새 모듈은 없다.
- `/__seats/log` 새 칸: `transfers`(배열, reset이 비움), `encoded`(`{ [열쇠]: { identity, br, gzip } }` 바이트, 좌석맵 파일 열쇠는 `layout`), `compressions`(정수). 기존 칸은 그대로다.
- 환경 값 `PEAKET_LAB_NETWORK`·`PEAKET_LAB_REPS`, 포트 4130·4131, 보고 자리 `reports/seats-lab/`는 그대로다. 새 의존성은 없다(Node `zlib`만).

## 4. 시험

새 파일 `tools/web-checks/seats/net-transfer.test.mjs` 하나에 아홉 개를 둔다. `tools/web-checks/package.json`의 `test` 스크립트가 `"seats/*.test.mjs"`로 이미 집으므로 스크립트는 바꾸지 않는다. 실행은 `tools/web-checks` 폴더에서 `node --test seats/net-transfer.test.mjs`(전체는 `pnpm test`)다. Docker·브라우저·네트워크 밖 호출 없이 이 PC의 `127.0.0.1` 빈 포트만 쓴다. 기존 시험(`seats/lab-judge.test.mjs`의 F081-09~10c·13, `seats/configs.test.mjs`, `lib/serve.test.mjs`)은 고치지 않는다.

**불러오기 규칙**(실패 확인을 깨끗하게 하려고): 새 함수는 이름으로 가져오지 않고 `import * as serve from '../lib/serve.mjs'`, `import * as judge from './lab-judge.mjs'`처럼 모듈 통째로 가져와 시험 안에서 `typeof … === 'function'`을 먼저 본다. 서버 모듈은 F081-16 ④의 정적 확인을 통과한 뒤에만 `await import('./server.mjs')`로 부른다. 지금 서버 모듈을 그냥 불러오면 4130 포트를 잡고 프로세스가 끝나지 않기 때문이다. 시험 값은 실제 5만 석 파일이 아니라 시험 안에서 만든 작은 JSON·JS 글과 임시 폴더(`mkdtemp`)를 쓰고, 날 바이트와 머리글은 `node:http`의 `request`로 본다(`fetch`는 압축을 스스로 풀어 버린다, `lib/serve.test.mjs`와 같은 방법).

1. `F081-15 ① Accept-Encoding에 맞춰 br을 먼저, 없으면 gzip을, 둘 다 없으면 원본을 고른다`
   - `gzip, deflate, br, zstd` → br, `gzip` → gzip, `br;q=0, gzip` → gzip, `GZIP ` → gzip, `gzip;q=0` → null, `identity` → null, 없음·빈 글 → null, `*` → br, `br;q=0, *` → gzip, 배열 `['gzip', 'br']` → br.
2. `F081-15 ② 미리 압축한 세 벌은 풀면 원본과 같고 br은 품질 11, gzip은 수준 6이다`
   - `precompress`의 `br`이 `brotliCompressSync(원본, 품질 11)`과, `gzip`이 `gzipSync(원본, 수준 6)`과 바이트까지 같고, 둘을 풀면 `identity`와 같다. `COMPRESSIBLE`이 §2.2의 다섯 확장자이고 `.png`는 없다.
3. `F081-16 ① 랩 서버는 좌석맵 파일과 글 형식 정적 자원을 Accept-Encoding대로 압축해 content-encoding·vary·content-length를 단다`
   - 임시 `dist`(`index.html`, `assets/index-x.js`, `assets/worker-y.js`, `icon.png`)와 작은 `layoutBody`로 `startSeatsServer({ port: 0 })`. 좌석맵 파일·JS·HTML을 `br`·`gzip`·머리글 없음 세 가지로 받아 `content-encoding`, `vary`에 `accept-encoding`, `content-length` = 받은 바이트, `content-type`·`cache-control: no-store` 유지, 풀면 원본과 같음을 본다. `icon.png`는 `br`을 청해도 `content-encoding`이 없다.
4. `F081-16 ② 압축은 서버가 귀를 열기 전에 한 번만 하고 요청마다 다시 하지 않는다`
   - 서버가 뜬 직후 첫 요청으로 `/__seats/log`를 읽으면 `compressions`가 `2 × (압축 대상 수)`이고 `encoded`에 `layout`과 압축 대상 자원 열쇠가 모두 있다. 좌석맵 파일·자원을 인코딩을 바꿔 여섯 번 받은 뒤에도 `compressions`가 같다.
5. `F081-16 ③ 제어·스냅샷·layoutRequests 기록은 그대로이고 전송 기록은 reset이 비운다`
   - 좌석맵 파일을 br·원본으로 두 번 받으면 `layoutRequests`가 2이고 `transfers`에 `kind: 'layout'` 두 줄(`encoding`·`bytes`·`rawBytes`가 실제와 같음). `/__seats/reset` 뒤 `layoutRequests`·`snapshots`·`transfers`가 비고 `compressions`는 그대로다. 스냅샷은 br을 청해도 `application/octet-stream`이고 `content-encoding`이 없다. `/__seats/interval?ms=x` → 400, `/v1/none` → 404 문제 응답.
6. `F081-16 ④ 서버 모듈은 불러오기만으로 준비·귀 열기를 하지 않고, 명령줄로 띄울 때만 한다`
   - 정적 확인: `seats/server.mjs`가 `startSeatsServer`를 내보내고, `prepare()`·`listen`·`parseArgs`가 명령줄 진입 조건(`process.argv[1]` 대조) 안에만 있고, `server.on('upgrade'`가 남아 있다. `playwright.seats.config.mjs`·`playwright.seatmap-lab.config.mjs`의 `webServer.command`가 여전히 `node seats/server.mjs --port`다. 이 확인을 통과한 뒤에만 동적 불러오기를 하고, 불러온 모듈이 `startSeatsServer` 함수를 내보내는지 본다.
7. `F081-17 ① 회차의 전송 줄에서 좌석맵 파일 인코딩·보낸 바이트와 정적 자원 합을 낸다`
   - `transferOf`: 좌석맵 파일 한 줄 + 자원 세 줄(br 둘·identity 하나) → `layout`과 `assets.count`·`bytes`·`rawBytes`·`encodings`. 좌석맵 파일이 두 번이면 마지막 줄. 깨진 줄·모르는 `kind`는 버림. 빈 배열이면 `layout: null`.
8. `F081-17 ② 망 흉내를 켠 회차에서 좌석맵 파일이 압축 없이 왔거나 전송 기록이 없으면 무효다`
   - 유효한 회차 기록(기존 `lab-judge.test.mjs` 꼴)에 `network: true`와 `transfer`를 바꿔 넣는다: br·gzip → `null`(유효), identity → '압축 없이' 까닭, `transfer` 없음·`layout: null` → '전송 기록이 없다'. 같은 기록에 `network: false`나 `network` 없음이면 identity·없음이어도 `null`. `summarizeMode`가 그 무효를 까닭과 함께 센다.
9. `F081-17 ③ 보고 요약은 모드마다 좌석맵 파일 인코딩별 회차 수와 최대 바이트를 남기고, 랩이 그것을 결과 파일에 싣는다`
   - `transferSummary`: br 둘·gzip 하나·`transfer` 없음 하나 → `encodings { br: 2, gzip: 1, identity: 0, none: 1 }`, 최대 바이트·원본 바이트. 정적 확인: `seats/lab.spec.mjs`가 `transferOf`·`transferSummary`를 부르고, 회차 기록에 `network`·`transfer`를 넣고, `summary.json`에 `transfer`를, `report.md`에 '전송 압축' 줄을 쓴다. 머리 주석에 "걸리지 않을 수 있" 문구가 남지 않는다.

## 실패 확인

- 기준 트리(이 계획 커밋)에는 `pickEncoding`·`precompress`·`COMPRESSIBLE`·`startSeatsServer`·`transferOf`·`transferSummary`와 §2.6 무효 규칙이 없다. 그래서 `tools/web-checks`에서 `node --test seats/net-transfer.test.mjs`는 **9개 모두 실패**해야 한다.
  - F081-15 ①②·F081-17 ①③: 함수가 없어서(`typeof`가 `function`이 아님).
  - F081-16 ①~④: ④의 정적 확인(내보내기·명령줄 진입 조건 없음)에서 막히고, ①~③은 `startSeatsServer`가 없어서 실패한다. 기준 서버 모듈을 실제로 불러오지 않으므로 시험이 멈추거나 4130 포트를 잡지 않는다.
  - F081-17 ②: `network: true`·identity 회차를 지금 `invalidReason`이 `null`(유효)로 내서 실패한다.
- 실패가 문법 오류·파일 없음·이름 가져오기 실패(모듈 연결 오류) 때문이면 실패로 세지 않는다. 새 시험 파일이 읽히고, 새 함수·규칙이 없어서 실패하는 것을 본다.
- 기존 `node --test lib/serve.test.mjs seats/lab-judge.test.mjs seats/configs.test.mjs`는 기준 트리에서 **14/14 통과**다(계획 담당이 2026-12-08 07:19 확인). 시험 커밋 뒤에도 그대로여야 한다.
- 실제 명령·시험 수·실패 수·까닭 한 줄은 시험 커밋 본문과 최종 보고에 남긴다. 이 계획 파일은 시험 커밋에서 이 절만 고친다.
- 실행 결과: `tools/web-checks`에서 `node --test seats/net-transfer.test.mjs` → 시험 9개, 실패 9개(통과 0, 2026-12-08 07:39 첫 시험 커밋, 시험 리뷰 TR-01·02·03·05·06 고친 뒤 07:45 다시 돌려 같음, 08:53 시험 담당이 `seats/lab.spec.mjs` 회차 기록(망 흉내·전송)을 고친 뒤에도 같음 — 그 lab.spec으로 F081-17 ③의 정적 확인 부분만 따로 돌리면 통과한다). 까닭: F081-15 ①②는 `pickEncoding`·`precompress` 없음, F081-16 ①~④는 정적 확인의 '`startSeatsServer`를 내보내지 않는다'(서버 모듈은 불러오지 않아 멈춤·4130 포트 잡기 없음), F081-17 ①③은 `transferOf`·`transferSummary` 없음, F081-17 ②는 `network: true`·identity 회차를 `invalidReason`이 유효로 내 '압축 없이' 까닭이 없음. 문법·모듈 연결 오류는 없다. 기존 `node --test lib/serve.test.mjs seats/lab-judge.test.mjs seats/configs.test.mjs`는 14/14 통과.

## 리뷰

### 시험 리뷰

- 리뷰 담당: `claude-lane-measure-f081net-test-review`(2026-12-08). 대상: 시험 커밋 `f690f7763`의 `tools/web-checks/seats/net-transfer.test.mjs`를 이 계획 §2~§4와 정본(`docs/frontend.md` §4.4.2·§5.2·§5.8·§5.17 FE-T10)에 대조했다.
- **결론: 높음 0·중간 2·낮음 4. 시험을 고정하지 않는다.** 중간 둘(F081NET-TR-01·02)을 시험 담당이 고친 뒤 다시 리뷰한다.
- 직접 돌린 결과(2026-12-08 07:41, `tools/web-checks`): `node --test seats/net-transfer.test.mjs` → 시험 9, 실패 9, 통과 0. 까닭은 시험 커밋 본문·'실패 확인' 결과 줄과 같다(`pickEncoding`·`precompress`·`transferOf`·`transferSummary` 없음, F081-16 ①~④는 정적 확인의 'startSeatsServer를 내보내지 않는다', F081-17 ②는 `/압축 없이/`가 맞지 않음). 문법·모듈 연결 오류는 없고, 서버 모듈을 불러오지 않아 멈춤·4130 포트 잡기도 없었다. `node --test lib/serve.test.mjs seats/lab-judge.test.mjs seats/configs.test.mjs` → 14/14 통과.
- 확인한 것: 시험 이름 아홉 개가 §4의 이름과 글자까지 같다. §4의 단언(고르는 규칙 11가지, 품질 11·수준 6 바이트 일치, 세 벌 풀기, `COMPRESSIBLE` 다섯, 머리글 다섯, png 무압축, `compressions = 2 × 4`·`encoded` 바이트·요청 여섯 번 뒤 그대로, `layoutRequests`·`transfers`·reset·400·404·스냅샷, 정적 확인, `transferOf`·`invalidReason`·`summarizeMode`·`transferSummary` 값)이 빠짐없이 있다. 단언 값의 출처는 계획 §1 표(1,828,609·15,849·141,794·38,560·141,683·37,342·142,647)와 §2.2 압축 수준이고, 기대 바이트는 시험 안에서 `zlib`으로 따로 만들어 견준다(구현 상수를 가져오지 않는다). 고정 대기·고정 포트(빈 포트 0만)·내부 로직 가짜·타입 탈출·skip·`.only`가 없고, 서버·임시 폴더는 `finally`에서 닫는다. 빈 결과는 길이·`deepEqual`로 막혀 통과로 새지 않는다.

| 번호 | 정도 | 지적 | 고칠 길(제안) |
| --- | --- | --- | --- |
| F081NET-TR-01 | 중간 | §2.6은 "좌석맵 파일·**정적 자원** 응답마다 전송 기록 한 줄"을 요구하는데, 서버 시험(F081-16 ①~③)은 `kind: 'layout'` 줄만 본다. ③은 자원을 받지 않은 채 `asset` 줄이 0개임만 본다. 그래서 정적 자원 줄을 전혀 남기지 않는 서버도 아홉 개를 모두 통과하고, 그때 `transferOf`의 `assets`와 `summary.json`의 `transfer.assets`가 늘 0으로 조용히 틀린다(TA-C01, 계획 §2 규칙이 시험에 없음). | ③(또는 ①)에서 자원 하나(예 `/assets/index-x.js`를 br, `/index.html`을 원본)를 받고 `kind: 'asset'` 줄의 `key`(지도 열쇠)·`encoding`·`bytes`(받은 바이트)·`rawBytes`(원본 바이트)를 정확히 단언한다. png를 받으면 `encoding: 'identity'` 줄이 남는지도 함께 정한다(§2.6 '정적 자원 응답마다'). |
| F081NET-TR-02 | 중간 | F081-17 ③의 `lab.spec.mjs` 정적 확인이 `network`·`transfer`를 **회차 기록**에 넣었는지 가르지 못한다. `transfer` 정규식은 파일 어디든 한 번이면 되므로 `summary.json`의 `transfer:`만으로 '회차 기록에 transfer 칸' 단언이 통과하고, `network`는 2곳 이상만 보므로 `${name}.json`의 머리 객체에 `network: NETWORK`를 더하기만 해도 통과한다. 이 경우 회차마다 `run.network`가 없어 `invalidReason`이 망 흉내 회차를 '끈 회차'로 보고, 압축 없이 잰 회차(§1의 4·5, 낡은 서버 다시 쓰기)가 **조용히 유효**가 된다. 판정 함수는 맞는데 부르는 쪽 연결이 빠지는 길이다. | 정적 확인 범위를 회차를 만드는 구간으로 좁힌다. 예: `async function one(`부터 `test('F081-12` 앞까지를 잘라 그 안에 `network`·`transfer` 칸(또는 `r.network =`·`r.transfer =`)과 `transferOf(`가 있는지 보고, `summary.json` 쪽 `transfer`·`transferSummary(`는 F081-12 구간에서 따로 본다. |
| F081NET-TR-03 | 낮음 | F081-16 ③이 `transfers` 전체 길이를 보지 않는다. 스냅샷·`/v1/none`·`/__seats/*` 응답에 전송 줄을 남기는 서버(§2.2·§2.6은 좌석맵 파일·정적 자원만)도 통과한다. | reset 전 `before.transfers.length === 2`(좌석맵 파일 두 줄뿐)를 더한다. |
| F081NET-TR-04 | 낮음 | F081-16 ④ 정적 확인이 모양을 좁게 잡는다: 진입 조건은 0열 한 줄 `if (… process.argv[1] …)`여야 하고(`const isMain = …; if (isMain)` 꼴은 실패), 업그레이드는 변수 이름 `server`·작은따옴표 `'upgrade'`여야 한다. 거짓 통과는 아니고 맞는 구현이 실패하는 쪽이다. | 고치지 않아도 된다. 구현 담당은 이 꼴에 맞춘다(계획 §3.2 '명령줄 진입'과 모순되지 않음). |
| F081NET-TR-05 | 낮음 | ④는 정적 확인만 하고 불러온 뒤 4130 포트가 비어 있는지는 보지 않는다. 0열 `await main()`처럼 들여 쓴 함수 안에서 `prepare()`·`listen`을 부르는 꼴은 정적 확인을 지나 동적 불러오기에서 포트를 잡고, 시험에 시간 한도가 없어 멈춘다(거짓 통과가 아니라 멈춤). | 서버를 부르는 시험(F081-16 ①~④)에 `{ timeout: 30_000 }`을 주거나, 맨 위 문장에서 정의되지 않은 함수 호출을 막는 확인을 더한다. |
| F081NET-TR-06 | 낮음 | `transferSummary`가 `transfer: { layout: null }` 회차를 무엇으로 세는지(§3.1은 '`transfer`가 없는 회차는 `none`'뿐) 시험에 없다. `invalidReason`은 이 회차를 '전송 기록이 없다'로 보므로 `none`으로 세는 편이 맞아 보인다. | F081-17 ③ 입력에 `layout: null` 회차를 하나 더해 `none`으로 센다고 단언한다. |

- **다시 리뷰(2adec2b88): 높음 0·중간 0·낮음 2(TR-04 그대로, 새 TR-07), 시험 고정.** 시험 담당의 고침 커밋 `2adec2b88`이 TR-01·02·03·05·06을 반영했다.
  - TR-01: F081-16 ③이 정적 자원 셋(`index-x.js` br, `index.html` 원본, `icon.png` br 청함)을 받고 `kind: 'asset'` 줄의 `encoding`·`bytes`(받은 바이트)·`rawBytes`(원본)와 `key`(지도 열쇠 `/assets/index-x.js`·`/index.html`·`/icon.png`)를 정확히 단언한다. 자원 줄을 남기지 않는 서버는 이제 실패한다. 닫힘.
  - TR-02: 회차 기록 확인 범위를 `one()` 본문(0열 `async function one(`부터 0열 `}`까지)과 `runs.push(…)` 문으로 좁혔고, `transferOf`는 `one()`부터 F081-12 앞까지에서 찾는다. 리뷰 담당이 같은 정규식을 따로 돌려 확인했다: 지금 `lab.spec.mjs` → `network`·`transfer` 둘 다 없음, `${name}.json` 머리 객체에만 `network: NETWORK`·`transfer`를 넣은 변형 → 둘 다 없음(실패), `one()`의 반환 객체에 넣은 변형 → 둘 다 있음(통과). 지적한 거짓 통과 길이 막혔다. 닫힘.
  - TR-03: reset 전 `transfers`가 정확히 다섯 줄(좌석맵 둘·자원 셋)이고 순서·칸을 `deepEqual`로 보며, 스냅샷·`/v1/none` 404·400·`/__seats/*` 뒤에도 reset 이후 `transfers`가 빈 배열이다. 닫힘.
  - TR-05: 서버를 부르는 F081-16 ①~④에 `{ timeout: 30_000 }`(node:test의 `test(name, options, fn)` 꼴). 닫힘. TR-06: `layout: null` 회차를 더해 `none: 2`로 센다. 닫힘. TR-04는 리뷰대로 그대로 둔다.
  - 새 낮음 **F081NET-TR-07**: TR-02의 범위가 `one()`과 `runs.push(…)`뿐이라, 반복문에서 `r.network = NETWORK; r.transfer = transferOf(…); runs.push(r);`처럼 push 앞 대입으로 넣는 맞는 구현은 실패한다(거짓 통과가 아니라 맞는 구현이 실패하는 쪽). 구현 담당은 `one()`의 반환 객체나 `runs.push({ … })` 안에 두 칸을 넣는다(계획 §2.6과 모순되지 않음).
  - 새 거짓 통과·안티패턴 없음: 고정 대기·고정 포트·내부 로직 가짜·skip이 없고, 자원 요청 순서는 차례로 `await`한 요청이라 결정적이다.
  - 직접 돌린 결과(2026-12-08 07:47, `tools/web-checks`, 기준 구현 트리): `node --test seats/net-transfer.test.mjs` → 시험 9, 실패 9, 통과 0. 까닭은 그대로 새 함수·규칙 없음(`pickEncoding`·`precompress`·`transferOf`·`transferSummary` 없음, F081-16 ①~④는 'startSeatsServer를 내보내지 않는다', F081-17 ②는 `/압축 없이/` 불일치)이고 문법·모듈 연결 오류는 없다. `node --test lib/serve.test.mjs seats/lab-judge.test.mjs seats/configs.test.mjs` → 14/14 통과.
- **다시 리뷰(04892ff5a): 높음 0·중간 0·낮음 1(새 TR-08), 시험 고정.** 시험 담당이 넣은 `tools/web-checks/seats/lab.spec.mjs` 변경만 계획 §2.6·§3.2와 고정 시험 F081-17 ③에 대조했다.
  - 회차 기록: `one()`이 시작 때 `/__seats/log`의 `transfers` 길이를 재 두고, 반환 객체에 `network: NETWORK`와 `transfer: transferOf(그 뒤 줄)`을 넣는다(TR-07 꼴). 망 흉내 회차마다 `run.network === true`와 `run.transfer`가 실리고, `judgeMode` → `summarizeMode`가 회차 객체를 펼쳐 `invalidReason`에 넘기므로 §2.6 무효 규칙이 실제로 돈다. 회차 사이 `/__seats/reset`은 새로 부르지 않는다(§2.6). 낡은 서버는 `transfers`가 없어 빈 배열 → `layout: null` → 망 흉내 회차가 '전송 기록이 없다'로 무효가 되어 §1의 5(낡은 서버 다시 쓰기)가 조용히 통과하지 않는다. 서버를 못 읽으면 `fetch`가 던져 회차가 실패로 끝난다(조용한 통과 아님).
  - 전송 창: 회차마다 새 브라우저 문맥(빈 캐시)이고 응답은 `no-store`라 회차 안 좌석맵 파일·자원 줄이 그 회차 몫이다. 기록 읽기(`/__seats/log`)는 Node `fetch`로 하므로 망 흉내가 걸리지 않고 전송 줄도 남기지 않는다(F081-16 ③이 고정). 설정이 `workers: 1`·직렬이라 회차 창이 겹치지 않는다.
  - 보고: F081-12가 모드마다 `transferSummary(runs)`를 `summary.json`의 `transfer: { worker, canvas }`에 싣고, `report.md`의 망 흉내 줄 바로 아래에 '전송 압축' 한 줄을 쓴다(§2.6 '보고'). 머리 주석의 틀린 짐작을 2026-12-08 실행대로 고쳤다.
  - 새 낮음 **F081NET-TR-08**: '전송 압축' 줄의 `bytes()`는 `null`만 '-'로 바꾸므로, 구현의 `transferSummary`가 기록 없는 모드에서 `maxBytes`를 `undefined`로 내면 F081-12가 `toLocaleString`에서 던진다(시끄러운 실패라 거짓 통과는 아님). 구현 담당은 `maxBytes`·`maxRawBytes`를 숫자나 `null`로 낸다.
  - 안티패턴: 이 커밋이 새로 더한 고정 대기·고정 포트·가짜·skip은 없다(기존 `waitForTimeout`은 이 커밋 범위 밖). `lab.spec.mjs`는 `pnpm test`의 단위 시험이 불러오지 않고(F081-17 ③과 `configs.test.mjs`는 글로만 읽는다), 구현 전 트리에서 `transferOf`·`transferSummary` 이름 가져오기 때문에 `pnpm run seatmap-lab`이 못 뜨는 것은 구현 커밋이 풀 TDD 순서의 상태다.
  - 직접 돌린 결과(2026-12-08 08:55, `tools/web-checks`): `node --check seats/lab.spec.mjs` 통과. `node --test seats/net-transfer.test.mjs` → 시험 9, 실패 9, 통과 0, 까닭은 모두 새 함수·규칙 없음(앞 리뷰와 같은 아홉 메시지). F081-17 ③의 정적 확인 부분을 새 `lab.spec.mjs`에 따로 돌려 모두 통과했다. `node --test lib/serve.test.mjs seats/lab-judge.test.mjs seats/configs.test.mjs` → 14/14 통과.

## 시험 결과

구현 담당(`claude-lane-measure-f081net-impl`)이 시험 고정 커밋 `122edd2ef` 위에서 2026-12-08 08:57~09:00 KST에 돌렸다. 작업 폴더는 `tools/web-checks`다(eslint만 저장소 뿌리).

| 명령 | 결과 |
| --- | --- |
| `node --test seats/net-transfer.test.mjs` | 시험 9, 통과 9, 실패 0 |
| `pnpm test`(이 작업 공간 전체 단위 시험) | 시험 186, 통과 186, 실패 0 |
| `pnpm run seats`(S-T21·S-T31 ⑥ 화면 시험, Chromium) | 3/3 통과(57.3초). 압축된 응답을 브라우저가 풀어 화면 동작은 같다. 4130 포트는 비어 있어 새 서버로 돌았다 |
| `pnpm exec eslint tools/web-checks/lib/serve.mjs tools/web-checks/seats/server.mjs tools/web-checks/seats/lab-judge.mjs tools/web-checks/seats/lab.spec.mjs` | 오류·경고 없음 |

- 망 흉내 공식 20회(`pnpm run seatmap-lab`)는 이 슬라이스에서 돌리지 않았다(§7).
- **랩 서버 시작 시간**: `node seats/server.mjs --port 4139`를 명령줄로 띄워, 첫 응답이 올 때까지 잰 값이다. 준비(`dist`가 있어 빌드는 건너뜀)와 미리 압축을 포함한다. 08:58에 세 번 띄워 3.9·4.1·4.2초였다. 앞서 08:50쯤 PC가 바쁠 때는 5.7·6.6·9.5초였다. 둘 다 Playwright `webServer.timeout` 60초 안이다.
  - 가장 큰 몫은 5만 석 좌석맵 파일(1,828,609B)의 미리 압축이다. 이것만 따로 재면 2.0~2.3초(바쁠 때 4.3~5.3초)이고, 대부분 brotli 품질 11에 든다.
- **뜬 직후 `/__seats/log`**: `compressions` = 8이다(압축 대상 넷 × 2). `encoded`는 다음과 같다.

  | 열쇠 | 원본 | br | gzip |
  | --- | --- | --- | --- |
  | `layout`(좌석맵 파일) | 1,828,609B | 15,849B | 142,008B |
  | `/assets/index-*.js` | 141,683B | 38,560B | 43,998B |
  | `/assets/worker-*.js` | 142,647B | 37,342B | 42,742B |
  | `/index.html` | 744B | 370B | 547B |

  - br 값은 §1 표와 같다.
  - 좌석맵 파일 gzip은 §1 표(141,794B)와 214B 다르다. §1 값을 잰 도구의 gzip 설정 차이로 보이며, 시험 단언(시험 안에서 수준 6으로 따로 만든 값과 비교)은 통과한다.
- **F081NET-TR-08 반영**: `transferSummary`의 최대 바이트 넷(`layout.maxBytes`·`maxRawBytes`, `assets.maxBytes`·`maxRawBytes`)은 숫자거나 `null`이다. 처음 값을 `null`로 두고 유한한 숫자만 받는다. 빈 배열이나 `layout: null` 회차뿐이면 `null`이라 F081-12 '전송 압축' 줄이 '-'로 쓴다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-lane-measure-f081net-plan | claude-opus-5-5 | 2026-12-08T07:15+09:00 | 2026-12-08T07:30+09:00 |
| test | claude-lane-measure-f081net-test | claude-opus-5-5 | 2026-12-08T07:34+09:00 | 2026-12-08T07:42+09:00 |
| review | claude-lane-measure-f081net-test-review | claude-opus-5-5 | 2026-12-08T07:41+09:00 | 2026-12-08T08:58+09:00 |
| impl | claude-lane-measure-f081net-impl | claude-opus-5-5 | 2026-12-08T08:41+09:00 | 2026-12-08T09:02+09:00 |

- 계획·시험·시험 리뷰·구현만 한다. 망 흉내 공식 20회 측정, 측정 보고 갱신, `docs/BUILD_ORDER.md`·장부·기록 갱신은 이 슬라이스에서 하지 않는다(측정 창 갈래·감독 몫).
- 구현 담당은 끝에 `tools/web-checks`에서 `pnpm test`(전체 단위 시험)와, 같은 서버를 쓰는 화면 시험 회귀로 `pnpm run seats`(S-T21)를 한 번 돌려 결과를 적는다. 랩 서버 시작 시간도 적는다.

## 7. 하지 않는 것

- 제품 코드(`packages/seatmap`, `apps/web`, 시험 페이지 `seats/page/`)와 정본 값(§5.8 좌석 화면 행, §5.17 FE-T10 한도) 변경.
- 망 흉내를 켠 공식 20회 Worker·Canvas 측정과 `docs/review/measurements/F-08-1.md` 고침(틀린 짐작 '걸리지 않을 수 있다' 바로잡기 포함). 측정 창 갈래가 이 슬라이스 뒤에 돌리고 고친다.
- 좌석 스냅샷 압축(§2.2), 요청마다 압축하는 서버, 압축 수준을 바꿔 가며 재기.
- 시험용 5만 석 배치(`seats/layout.mjs`)를 바꾸는 일(§8).
- '대기 중 미리 받기'를 흉내 내는 HTTP 캐시 길(§8).
- `lib/serve.mjs`의 `serveStatic`·`acceptsBrotli` 동작 변경(다른 검사가 쓴다), 새 의존성, 새 ADR·정본 문서.

## 8. 막는 것과 열린 질문

- **압축해도 1초 안일지는 모른다**: br로 받으면 첫 그림 전 바이트는 약 92KB(위 표 세 파일 합)로 1.6Mbps에서 약 0.46초다. 그런데 문서 → 스크립트 → Worker 스크립트 → 좌석맵 파일 → 스냅샷이 차례로 이어져 왕복 150ms가 여러 번 붙는다. 어림으로는 1초 언저리다 [가정, F-08-1-net 계획]. 넘으면 그것은 측정 무대가 아니라 **'통과 뒤 첫 그림'을 어디서부터 재느냐**의 문제다. §5.8 좌석 화면 행은 '통과 뒤 첫 그림'이고 §5.9는 좌석 자원을 대기 중에 미리 받게 하는데, 랩은 빈 캐시에서 처음 여는 시점부터 잰다. 미리 받기를 흉내 낼지(데워 둔 HTTP 캐시, `seatmap/RESULT.md`의 PoC 방법)는 측정 규칙 결정이라 이 슬라이스가 정하지 않는다. 공식 20회 결과를 보고 측정 창 갈래가 소유자에게 묻는다.
- **시험용 배치가 PoC보다 잘 줄어든다**: 랩의 5만 석 배치는 brotli 15,849B인데, `seatmap/RESULT.md`는 흔들림 없는 반듯한 격자가 brotli 15KB까지 줄어 실제보다 낙관적이라 흔들림을 넣은 83KB를 기준으로 삼았다. 차이 약 67KB는 1.6Mbps에서 약 0.34초다. 배치를 바꾸면 S-T21 무대도 바뀌므로 이 슬라이스에서는 그대로 두고, 공식 측정 보고에 이 낙관을 적게 한다. 배치에 흔들림을 넣을지는 측정 창 갈래가 정한다.
- **CDN의 실제 압축 수준**: 운영 CDN이 brotli를 어느 수준으로 하는지, 좌석맵 파일을 미리 압축해 올릴지(§5.2·seat-hold ADR-0063의 판 이름 캐시)는 정본에 값이 없다. 이 슬라이스는 PoC와 같은 품질 11·수준 6을 쓰고, 다르면 보고서의 '전송 압축' 줄로 드러나게 한다.
- **브라우저가 br을 청하지 않는 경우**: `seatmap/RESULT.md`에서 Chromium은 `http://127.0.0.1`에 br을 청했다. 만약 gzip만 오면 좌석맵 파일만 141,794B(약 0.7초)라 결과가 크게 나빠진다. gzip은 §2.6에서 유효로 세되 보고서에 회차 수가 남으므로, 공식 측정에서 br이 아닌 회차가 나오면 측정 창 갈래가 까닭을 적는다.
- **좌석 스냅샷 원본 전송**: 5만 석 전체 스냅샷은 수 KB라 1.6Mbps에서 수십 ms 안쪽이다. 정본(§4.4.2)은 전송 압축을 `Content-Encoding`에 맡기므로 랩이 약간 비관적이다. 이 차이가 판정을 가를 만큼 크면 그때 요청마다 압축하는 길을 따로 계획한다.

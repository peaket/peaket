# 계획: F-08 측정 창 재개(2026-12-11) — R-955 조건에서 F-08-1 T2·F-05-9 T2·F-04-8 S4·kind 행·F-08-5를 다시 연다

- **묶음**: `F-08-measurements`(계획·측정 문서만, 구간 `SEG-040`). 이 파일은 그 차례·조건·명령·판정·산출물을 미리 못박는 계획이고, 규범이 아니다. 정본과 다르면 정본이 이긴다. 2026-12-11 문서 묶음으로 계획·첫 측정·문서를 한 파일에 담았다.
- **가지·폴더**: 가지 `measure/f08-window-2026-12-11`, 작업 폴더 `D:/ticketpass/.claude/worktrees/lane-measure-f08`, 기준 커밋 `b3407e07e`(2026-12-10 `develop`). 계획 커밋 `b20a5d3ea`, T1 기록 `ba38c0299`. 이 가지에 쌓고 푸시하지 않는다.
- **소유자 결정**: A-7 "측정 창 재개"(2026-12-10 소유자 결정, 감독 전달). 소유자는 `lane4-demo`·ticketing·코드 갈래를 멈추고 R-955의 조건에서 측정 창을 다시 열기로 했다. R-955의 다시 시작 조건 셋은 `docs/progress-archive.md` R-955, 정본 결정 둘은 [ADR-0446](../../adr/0446-seatmap-lab-warm-cache-and-o-t40-accept-miss.md)에 있다.
- **상태(2026-12-11 07:24 KST)**: 02:00~02:50에 창을 열고 진입·kind 무대·도구 점검을 했고, T1 넷이 `ba38c0299`에 들어온 뒤 **06:36~07:24에 첫 공식 측정 두 건**을 했다. **F-08-1 T2는 Worker 20/20 유효·FE-T10 통과**, **F-05-9 T2는 O-T40 (a) 3회 유효·미달(150ms)·(b)(c) 통과**다. F-04-8 S4·kind 행·F-08-5 40시간은 아직 하지 않았다. 40시간은 소유자의 밤 일정(12-16~19)으로 남긴다.
- **상태(2026-12-11 11:42 KST, 두 번째 문서 묶음)**: R-1013의 도구 두 고침 위에서 **08:25~08:58 F-04-8 10회 시작 드릴 clean**(20/20), **09:02~10:16 30분 S4 r1·r2 모두 무효**, **10:59~11:35 F-05-9 O-T40 3회 재측정 3/3 유효·미달(150ms)**·`queueReports` 61·61·61(모두 pending 0)을 했다. F-05-9의 `missing-instrumentation` 차단은 닫았고, F-04-8은 유효한 S4가 없어 `invalid`다. kind 행(F-08-4·8·2·9·10)과 F-08-5 40시간(12-16~19)은 그대로 `pending`이고 T4/소유자 몫이다. 상세는 §14·`F-08.json`.
- **쉬운 말**:
  - **T1**은 "측정 도구를 정본 조건대로 고치는 일"이고, **T2**는 "고친 도구로 실제 값을 재는 일"이다.
  - **F-08-1 T2**는 좌석 화면을 20번 열어 '대기실을 통과한 뒤 첫 그림'·조작 반응(INP)·긴 작업을 재는 일이다. 판정 조건은 대기 중 미리 받은 캐시다(ADR-0446).
  - **F-05-9 T2**는 스캐너에 2초마다 QR을 대며 온라인·오프라인을 오갈 때 판정이 150ms 안에 끝나는지 3회 재는 일이다. 유효한 미달은 '미달(받아들임)'으로 적는다(ADR-0446).
  - **F-04-8 S4**는 인기 회차 하나에 좌석·주문이 몰릴 때 관제 표가 5초 [가정] 안에 따라오는지 30분 재는 일이다.
  - **kind 행**은 이 PC의 kind 클러스터에 v1 합본·데모 무대를 올려 재는 측정이다. **F-08-5**는 서비스 다섯을 하나씩 6시간씩 오래 켜 두고 메모리·파일 핸들·DB 연결이 새는지 보는 장시간 시험이다(약 40시간 40분).

## 1. 목표와 비목표

### 1.1 목표

1. R-955의 차례대로 측정 창을 다시 열고, 항목마다 **실제 실행·유효/무효·판정·증거 경로**를 남긴다.
2. 공식 측정 전에 막는 T1 고침 셋을 정확한 수용 기준과 함께 다른 묶음에 넘긴다(§3.1).
3. 이 창의 모든 실행을 `docs/review/measurements/F-08.json` 한 파일에 같은 꼴로 남긴다(§7).
4. 40시간 장시간 시험을 **거짓 없이** 4a·4b·4c 세 밤으로 나눠 잰다(§3.6·§5). 오늘은 시작하지 않는다.
5. 끝나면 Docker 잠금·kind·컨테이너를 모두 정리하고, 호스트가 깨끗한 상태로 돌아왔는지 다시 잰다.

### 1.2 비목표

- 이 묶음에서 코드·시험 도구(`tools/`·`apps/`·`services/`·`loadtest/`)를 고치지 않는다. T1 고침은 별도 코드 묶음(계획 → 시험 → 구현 → 리뷰)이다.
- 정본 값(첫 그림 1초·INP 200ms·O-T40 150ms·밀림 5초·NFR-027 기울기 1% 등)을 바꾸지 않는다.
- 측정하지 않은 값을 채우거나, 40시간을 짧은 실행으로 대신하거나, 무효 실행을 통과로 바꾸지 않는다.
- v1 100만·30,000건/초·K1/K2/K7의 새 수치를 이 창에서 주장하지 않는다. 기존 값은 문서 인용만 한다.
- `develop`·`release/1.0.0`·`main`에 합치거나 푸시하지 않는다. 이 가지는 측정 창 전용이다.

## 2. 창 열기 전 확인(2026-12-11 02:00~02:50 KST)

### 2.1 R-955의 다시 시작 조건 셋

| 조건 | 확인한 것 | 결과 |
| --- | --- | --- |
| ① `lane4-demo` kind 멈춤 | `docker ps -a`에 `lane4-demo-*` 컨테이너 없음, 도구 캐시의 `kind.exe get clusters`가 "No kind clusters found", Docker 컨테이너 전부 `Exited` | **충족** |
| ② `ticketing-*` 컨테이너 멈춤 | `docker ps` 실행 중 컨테이너 0개. `ticketing-lab-db-1`·`sharp_poitras` 등은 `Exited (255)` | **충족** |
| ③ 코드 갈래 셋이 끝났거나 쉼 | `D:/ticketpass-locks/docker`·`docker-2` 모두 비어 있고 `pause` 파일 없음. `docker-queue` 대기줄 비어 있음. 실행 중 Node는 이 세션의 것 둘뿐이고 k6·kind·Docker 시험 프로세스 없음 | **충족(이 창 기준)** |

- 이 PC에는 다른 작업 폴더와 미완 가지가 여럿 있지만, **Docker를 쓰는 프로세스와 컨테이너가 없다**는 것만 창의 조건으로 본다. 다른 세션이 문서만 고치는 것은 이 창을 막지 않는다.
- `docker ps -a`의 옛 컨테이너(`writingel-*`·`relay-*` 등)는 오래전에 끝난 것이고 이 창에서 건드리지 않았다. 이름에 `ticketing-*`가 없는 것도 확인했다.

### 2.2 자원·잠금

| 것 | 값(2026-12-11 02:00~02:47 KST) | 판정 |
| --- | --- | --- |
| Docker | 29.8.1, CPU 32, 메모리 24GiB | 창 조건(24GiB) 충족 |
| 호스트 CPU | 창 열기 전 5초 표본 12개, 중앙값 9.2%·p95 12.2%·최대 12.2% | 유휴 |
| 호스트 RAM | 가용 19.3GB(전체 31.7GB), Docker 몫 24GiB | 충분 |
| 디스크 | D: 67.9GB, C: 152.6GB 여유 | F-08-5 기준 30GB 충족 |
| Docker 잠금 | `docker`·`docker-2` 비어 있음, `pause` 없음, 대기줄 없음 | 잡을 수 있음 |
| kind·kubectl·helm | `node tools/local/tools.mjs kind kubectl helm`이 SHA 표와 맞는 실행 파일 셋을 냈다(kind v0.33.0·kubectl v1.35.8·helm v3.22.1) | 준비됨 |
| 필요한 이미지 | `peaket/bundle:local`·`peaket/pg-simulator:local`·`nginxinc/nginx-unprivileged:1.29.3-alpine`·`grafana/k6:1.4.2` 등이 이 PC Docker에 있음 | 준비됨 |

### 2.3 오늘 실제로 돈 것(공식 판정 아님)

| 때(KST) | 무엇 | 결과 | 증거 |
| --- | --- | --- | --- |
| 02:04~02:06 | `PEAKET_CLUSTER=lane-measure-f08 node tools/local/cluster.mjs up` → `observability` | kind 클러스터·Strimzi Kafka·PostgreSQL·관측 최소가 준비됨 | `.cache/cluster-up.log`·`.cache/cluster-obs.log` |
| 02:07~02:22 | `... cluster.mjs v1 --redis-tls on --replicas 3 --cpus 1 --memory-mi 2048` | v1 무대 준비됨(합본 3복제·릴레이·PostgreSQL·Valkey·Kafka 9토픽·마이그레이션·nginx 캐시). 첫 시도는 PATH에 `openssl`이 없어 실패했고, Git `usr/bin`을 PATH에 더한 두 번째 시도가 통과 | `.cache/cluster-v1.log`(첫 실패)·`.cache/cluster-v1-r2.log`·`.cache/v1-pods.log`(12개 파드 1/1 Running) |
| 02:27~02:29 | `v1 queue --users 500 --entry-rate 100 --admit-per-second 10 --warm 10 --main 20 --generators 1` | **유효(도구 점검)** — dropped 0, status 12,001건 p99 6.5ms, admission 200건 p99 56.2ms, 실패 0 | `.cache/peaket-f08-preflight/k1-500-smoke/` |
| 02:30~02:32 | `v1 queue --users 1000 --entry-rate 500 --admit-per-second 28 --generators 1` | **무효(도구 점검)** — dropped 648, VU 최대 154에서 반복 시작 실패 | `.cache/peaket-f08-preflight/k1-1k-smoke/` |
| 02:32~02:34 | 같은 실행 `--generators 3` | **무효(도구 점검)** — dropped 706, VU 최대 461에서도 반복 시작 실패 | `.cache/peaket-f08-preflight/k1-1k-smoke-g3/` |
| 02:33~02:35 | `v1 seat-hold --users 500 --rate 200 --mode hot --hot-count 1 --keep --warm 10 --main 20` | **유효(도구 점검)** — hold 4,001건 p99 17.5ms, dropped 0, 실패 0 | `.cache/peaket-f08-preflight/k2-smoke/` |
| 02:35~02:36 | `v1 payment --users 1000 --rate 20 --warm 10 --main 20` | **무효(도구 점검)** — dropped 1, 시나리오 오류 1. 결제 경로 자체는 503 0건으로 지나갔다 | `.cache/peaket-f08-preflight/k7-smoke/` |
| 02:37~02:38 | `v1-down` → `cluster.mjs down` → `lock.sh drop docker lane-measure-f08` | 컨테이너 0·kind 클러스터 0·잠금 빔 | 위 로그·`docker ps`·`kind get clusters` |

- 이 실행들은 **공식 판정이 아니다.** 3회 반복·A/A·정본 창 길이를 채우지 않았고, 성능 장부에 넣지 않았다. "무대와 도구가 이 PC에서 실제로 돈다"는 것과 "K1 1,000명은 발생기 VU 상한을 먼저 풀어야 한다"는 것을 보인 점검이다.
- K1 1,000명 점검에서 `dropped`가 난 것은 **측정 대상 문제가 아니라 발생기 설정 문제**다. 계획 F-08-8 §2 4의 `⌈최고 도착률 ÷ 800⌉`만으로는 이 시나리오의 VU가 모자랐다. 공식 K1 전에 계획 F-08-8 §6.1의 `calibrate`로 발생기 세기와 VU 여유를 다시 정한다(코드 고침이 아니라 측정 준비다).
- K7 점검의 dropped 1·시나리오 오류 1은 §6.4의 무효 규칙대로 **무효**다. 공식 K7 ①·② 전에 발생기 사전 점검을 한 번 더 한다.

### 2.4 하네스 단위 시험(오늘 통과)

| 명령 | 결과 |
| --- | --- |
| `node --test loadtest/test/f048-hot.test.mjs loadtest/test/f085-soak.test.mjs loadtest/test/f086-gameday.test.mjs loadtest/test/f0812-gameday-local.test.mjs loadtest/test/f0813-recovery.test.mjs` | **58/58 통과** |
| `tools/web-checks`에서 `node --test scanner-k10/k10-lib.test.mjs scanner-k10/k10-schedule.test.mjs scanner-k10/k10-contract.test.mjs seats/lab-judge.test.mjs seats/net-transfer.test.mjs seats/configs.test.mjs` | **66/66 통과** |
| `tools/web-checks`에서 `pnpm test`(전체) | **186/186 통과**. 처음에는 이 작업 공간만 따로 설치해 `static/assets.test.mjs`의 `@peaket/ds` 확인이 1건 실패했고, 저장소 뿌리에서 `pnpm install --frozen-lockfile`을 한 뒤 다시 돌려 통과했다 |

### 2.5 창을 열 때 트리에 없던 T1(지금은 들어옴)

- **2026-12-11 06:30 기준**: T1 넷이 `ba38c0299`(F-08-t1 R-1012)에 들어와 §3.1 ①~④의 측정 도구 고침이 이 가지에 있다. 아래 표는 **창을 열었을 때(02:50)의 상태**를 그대로 남긴 기록이다. F-04-8 S4는 T1 ③의 10회 드릴을 실제로 돌린 기록이 없어 여전히 시작하지 않는다(§13.4).

| 항목 | 트리에 없던 것 | 확인한 증거 |
| --- | --- | --- |
| F-08-1 T2 | 랩의 '대기 중 미리 받기' 단계와 캐시 헤더. `seats/lab.spec.mjs`는 회차마다 새 문맥(빈 캐시)을 만들고, 랩 서버는 모든 응답에 `cache-control: no-store`를 단다 | `tools/web-checks/seats/lab.spec.mjs`(새 문맥)·`seats/server.mjs`(`no-store`)·ADR-0446 결정 3·4 |
| F-05-9 T2 | 대역 API의 `PUT /v1/scanner/queue-reports/{eventId}`(F-05-12) 처리. 지금 경로는 shift·readiness·package·changes·flags·scans뿐이라 큐 비움 보고가 예상 밖 경로로 샌다 | `tools/web-checks/scanner-k10/fixture.mjs` 297~362행, `docs/api/openapi.yaml` 7019행, R-954 |
| F-04-8 S4 | 간헐 세그폴트(종료 코드 139) 원인. 2026-12-08에 세 번째로 났고 원인을 찾지 못했다. 호스트 포화도 함께 막아야 한다 | `docs/review/measurements/F-04-8.md` §10·§11, 계획 `F-04-8-hot.md` §7 '하지 않는 것' |
| F-08-5 | 6시간 purchase 창의 45분 토큰 만료·30초 다시 잡기(limit_hit 75.5%)·발생기 4GiB OOM을 넘는 창 설계. queue 4a의 `phase:main` 요청 0 집계도 다시 봐야 한다 | `docs/review/measurements/F-08-5-soak.md` §2·§4·§6 |
| kind 공통 | 없음. 오늘 v1 무대가 올라왔으므로 kind 행 자체는 잴 수 있다. 다만 F-08-8 K1 1,000명처럼 발생기 VU 상한은 공식 실행 전에 보정한다 | §2.3의 K1 1,000명 무효 |

- **까닭**: 측정 담당은 측정 도구를 고치지 않는다(이 묶음은 문서만). T1 없이 공식 T2를 돌리면 조건이 틀린 값이 나오고, 그 값을 판정에 쓰면 거짓이 된다. 그래서 오늘은 T1을 확인하고, 그 고침을 코드 묶음에 넘기는 데서 멈췄다.

## 3. 차례와 의존

### 3.1 먼저: T1 고침 넷(다른 코드 묶음)

- **상태(2026-12-11 06:30)**: 넷이 `ba38c0299`에 들어왔다. ①·②는 이 문서의 공식 T2(§13)에 썼고, ③은 10회 드릴을 실행할 CLI가 없어 S4를 시작하지 않았으며, ④는 40시간 밤 일정 전이다. 아래는 넘길 때 정한 수용 기준이다.

#### ① F-08-1-t1 — 랩에 대기 중 미리 받기 단계

- **바꿀 곳**: `tools/web-checks/seats/lab.spec.mjs`, `seats/server.mjs`, `seats/lab-judge.mjs`, `seats/net-transfer.test.mjs`(또는 새 시험). 제품 코드·정본 값은 바꾸지 않는다.
- **동작**:
  1. **회차마다 새 문맥을 만든 뒤, 그 문맥의 잰 구간 밖**에서 제품이 미리 받는 자원만 데운다: ① 좌석맵 파일(`/v1/events/{id}/seatmap-layouts/{n}.json`), ② `/_q/seat-preload.json`의 `assets` 가운데 `/_next/static/` 아래 `.js`·`.css`. 좌석 화면 HTML·스냅샷·Worker 스크립트·목록에 없는 늦게 싣는 묶음은 데우지 않는다(ADR-0446 결정 3).
  2. 랩 서버는 그 자원에 제품과 같은 캐시 헤더를 준다. 지금처럼 모두 `no-store`면 브라우저가 캐시에 두지 못하므로, 데우는 자원만 `cache-control`을 제품 값으로 바꾼다(ADR-0446 결정 4).
  3. 회차마다 데운 자원이 캐시에서 왔는지 따로 남긴다. 지금 무효 규칙은 '망 흉내 회차에 좌석맵 파일 전송이 없으면 무효'인데, 캐시에서 왔으면 전송이 없는 것이 정상이다. 그래서 규칙을 **'캐시에서 왔다고 기록된 회차는 전송이 없어도 유효, 캐시 기록도 전송도 없으면 무효, 데운 자원을 망에서 다시 받으면 무효'**로 나눈다.
  4. 빈 캐시 값은 '최악의 경우' 참고로만 적고, 공식 판정에 쓰지 않는다(결정 2).
- **시험**: 빈 캐시 회차는 지금처럼 전송 기록이 남고, 데운 회차는 캐시 기록이 있으면 좌석맵 파일 전송이 없어도 유효하며, 캐시 기록 없이 전송도 없으면 무효이고, 데운 자원을 망에서 다시 받으면 무효다. 데우지 않은 Worker 스크립트는 여전히 망에서 받는 것을 단위 시험으로 고정한다. 기준 트리에서 실패를 먼저 본다.
- **수용 기준**: 위 동작 + 20회 공식 실행에서 `summary.json`의 `network: true`·`transfer`·캐시 기록이 회차마다 있고, 데운 자원 재수신이 0회다. `F081-15~17` 기존 시험이 그대로 통과한다.

#### ② F-05-9-t2-t1 — 대역 API에 큐 비움 보고 길

- **바꿀 곳**: `tools/web-checks/scanner-k10/fixture.mjs`, `k10-measure.spec.mjs`, 필요하면 `k10-lib.mjs`. 제품 코드는 바꾸지 않는다.
- **동작**: `PUT /v1/scanner/queue-reports/{eventId}`를 받아 `pendingUploads`를 기록하고 `204`를 돌려준다. 경로·메서드·본문은 `docs/api/openapi.yaml` 7019행(F-05-12) 그대로다. 예상 밖 경로 목록에 이 경로를 넣지 않는다.
- **시험**: ① 큐 비움 보고가 `204`로 지나가고 보고 수가 기록된다, ② 다른 메서드·잘못된 본문은 415·400으로 거절된다, ③ O-T40 3회 점검에서 예상 밖 경로가 0건이다.
- **수용 기준**: §4.2의 3회 중 예상 밖 경로 0건, `queueReports` 기록이 실행 JSON에 남는다.

#### ③ F-04-8-segv — 세그폴트 원인 찾기와 멈춤 규칙

- **바꿀 곳**: `loadtest/analytics/*`, 필요하면 `loadtest/run.mjs`의 시작 경로. 제품·정본 값은 바꾸지 않는다.
- **동작**:
  1. 실패한 시작 순서(스모크 → hot)를 10회 반복해 재현률을 잰다. 실행마다 `--report-on-fatalerror`·Windows WER 덤프·`k6`·Kafka 관리 클라이언트 호출 시각을 남긴다.
  2. 발생기와 집계기(샘플러)를 다른 프로세스로 나눌 수 있는지 확인한다. 세그폴트가 발생기 쪽이면 집계기와 분리해도 측정이 성립하는지 본다.
  3. 원인을 못 찾으면 **공식 S4는 하지 않는다.** 재시도로 덮지 않고, '이 PC에서 무효(도구 결함)'로 적고 다음 창으로 넘긴다.
- **수용 기준**: 10회 연속 시작 실패 0, 또는 원인·회피책이 문서화되고 30분 S4가 호스트 CPU p95 80% 미만에서 유효하게 끝난다.

#### ④ F-08-5-soak-t1 — 6시간 창이 유효하게 서는 도구

- **바꿀 곳**: `loadtest/runner/args.mjs`·`loadtest/run.mjs`·`loadtest/scenarios/v1-soak.js`·`loadtest/soak/*`. 제품 코드는 바꾸지 않는다.
- **동작**:
  1. **purchase 6시간**: 45분 입장 토큰 만료와 `q:adm` 재입장 차단을 피하도록 5,000명 묶음(코호트)을 10개로 나눠 36분마다 바꾼다. 같은 좌석을 30초 안에 다시 잡아 409가 쌓이지 않도록 넓은 좌석 풀에서 고르거나 해제 뒤 대기 규칙을 지킨다. 발생기 메모리는 1GiB 이상으로 올린다(2026-11-28 4GiB OOM의 재발 방지).
  2. **queue 6시간**: 본구간 `http_reqs{phase:main}`가 0으로 집계되던 원인을 고치고, 10분 사전 점검에서 main 요청이 0이 아닌 것을 확인한다. 진입은 5,000명·10초만, 본구간은 상태 조회·입장이다.
  3. **공통**: `dropped_iterations` 1건이면 무효, 발생기 CPU 80%·메모리 90% 초과면 무효, 표본 간격 2분 초과면 무효. 표본·재시작·p99 두 창을 실행 JSON에 남긴다.
  4. **누수 판**: `loadtest/soak/db-conn-leak.patch`가 그대로 도는지, 시작 FD가 600 미만인지 사전 점검에서 확인한다. 600 이상이면 `판정 못 함` 규칙을 그대로 쓴다.
- **수용 기준**: 10분 사전 점검에서 다섯 대상이 모두 표본·main 요청·dropped 0을 내고, 6시간 창을 실제로 시작할 수 있다. 6시간을 채운 실행만 NFR-027 후보가 된다.

### 3.2 F-08-1 T2(좌석맵 랩, 공식 20회)

- **선행**: §3.1 ①.
- **명령**: `tools/web-checks`에서 `PEAKET_LAB_NETWORK=1 pnpm run seatmap-lab`. 필요하면 `PEAKET_LAB_REPS=20`을 명시한다. 서버 시작 시간(압축 포함)을 기록한다.
- **조건**: 412×823·배율 2.625·CPU 4배·왕복 150ms·1.6Mbps·20회·p75(최근접 순위). 회차마다 새 문맥(빈 캐시)이지만, 잰 구간 전에 데운 자원은 캐시에 있다.
- **판정**: Worker가 제품 길이다. FE-T10 첫 그림 p75 ≤1,000ms·INP ≤200ms·LCP ≤2,500ms·CLS ≤0.1·조작 경로 긴 작업 0·메시지 p95 ≤2ms. Canvas는 비교용 메인 스레드 길이고 제품 판정이 아니다.
- **무효**: 데운 자원 재수신·캐시 기록 없이 좌석맵 전송도 없음·`status≠ready`·좌석 수 50,000 아님·호스트 CPU p95 80% 초과·다른 무거운 프로세스. 무효 회차는 빼고 수와 까닭을 적는다.
- **증거**: 도구 폴더의 랩 보고 폴더(실행 때 생기는 `summary.json`·`worker.json`·`canvas.json`·`report.md`), `docs/perf-ledger/runs/<실행 ID>/`, `docs/review/measurements/F-08-1.md` 새 절.

### 3.3 F-05-9 T2(O-T40 3회)

- **선행**: §3.1 ②.
- **준비**: `pnpm --filter @peaket/scanner build`로 운영 빌드를 만들고, `tools/web-checks`에서 K10 설정을 쓴다.
- **명령**: `K10_MEASURE=1 K10_RUN_ID=<ID> K10_RUN_TOKEN=<토큰> pnpm exec playwright test -c playwright.scanner-k10.config.mjs --grep "O-T40"`. O-T40 (a) 3회와 (b)·(c)를 포함한다. O-T41은 제품·도구가 바뀌지 않았으면 2026-11-27 통과(상대 100.02%)를 문서 인용으로 둔다.
- **조건**: 2초 고정 일정(페이지 시계)·300건+예열 10건·온라인→오프라인 전환·실제 제품 판정 Worker 안 가짜 디코더. 호스트 CPU 80% 미만·브라우저 외 부하 없음.
- **판정**: (a) 3회 모두 유효해야 한다. 150ms를 넘으면 **미달(받아들임)**으로 적고 통과로 쓰지 않는다(ADR-0446 결정 7). 2초 간격 무효는 받아들이지 않고 다시 잰다. (b) 응답 유실·(c) 변경분 중단은 통과해야 한다. O-T41은 제품·도구가 바뀌지 않았으면 2026-11-27 통과(상대 100.02%)를 문서 인용으로 둔다.
- **증거**: `reports/scanner-k10.junit.xml`·`.cache/k10/<실행 ID>/` 사본, `docs/perf-ledger/runs/<실행 ID>/`, `docs/review/measurements/F-05-9-k10.md` 새 절.

### 3.4 F-04-8 S4(ST-T17 인기 회차 30분)

- **선행**: §3.1 ③ + 호스트 격리.
- **명령**: `node loadtest/analytics/run.mjs hot --hot-rate 4500 --duration 1800 --background-events 11 --partitions 12 --workers 2 --out .cache/f048/<실행 ID>`.
- **조건**: 다른 kind·컨테이너·Docker 시험 없음. 호스트 CPU p95 80% 미만(넘으면 무효). ClickHouse·Kafka가 같은 PC 시계를 쓰고 차이 20ms 이하.
- **판정**: ST-T17의 핫 파티션 밀림 5초 [가정]·신선도 NFR-009·누락률·정확성. 하네스 조건 확인(파티션별·회차별 건수)이 맞아야 유효하다. 세그폴트·발생기 실패·조건 불일치는 무효다.
- **멈춤**: 세그폴트 2회 연속이면 공식 실행을 멈추고 §3.1 ③으로 돌아간다. 호스트 CPU p95 80% 초과도 같은 실행을 무효로 하고, 다른 부하를 끄고 한 번만 다시 잰다.
- **증거**: `.cache/f048/<실행 ID>/`의 `run.json`·`manifest.json`·`verify.json`·`host_cpu.jsonl`·`report.md`, `docs/review/measurements/F-04-8.md` 새 절.

### 3.5 kind 행

- **공통 무대**: `PEAKET_CLUSTER=lane-measure-f08`로 하나의 클러스터를 쓴다. `cluster.mjs up` → `observability` → 필요한 무대(`v1` 또는 `demo.mjs up`) → `prometheus`(포트 9090). 끝나면 `v1-down`/`demo.mjs down` → `cluster.mjs down` → 잠금 놓기.
- **차례(가치·시간·의존 순)**:
  1. **F-08-4**(약 4시간): Q-T1·Q-T23. v1 복제 3·CPU 1·메모리 2048MiB. 명령·셀·판정은 계획 `F-08-4.md` §6·§10 그대로. 10만 순번 표본·1만 부하·(조건부) 10만 부하.
  2. **F-08-8**(약 5~6시간): K1·K2·K7 After. A/A 두 쌍 → K2 3회+흩음 1회 → K1 1천·1만·10만 → K7 ① 3회 → K7 ② 3회(회마다 새 클러스터). 불변식 `--invariants`를 모든 실행에 붙인다. K1 발생기는 계획 F-08-8 §6.1의 `calibrate` 결과를 쓴다.
  3. **F-08-2**(약 7시간): MSR-020 진입 서버 비례. `v1 entry-steps`와 `--services queue-svc` 무대. F-08-8과 클러스터를 공유하지 않고 새로 올린다.
  4. **F-08-9**(약 6~8시간): V-T27·V-T28·P-T1·SR-T13. `v1 relay-fault`·`payment-fault`·`search`. 장애 주입 전에 불변식·재시작 규칙을 확인한다.
  5. **F-08-10**(약 8~10시간): V-T18 (가) 합본·(나) 역할별. (다) 10개 서비스는 이 무대에 없어 `미측정`. 진입 100·120%는 F-08-2의 유효 도착률을 인용한다.
  6. **F-08-12/13**(각 약 21·18시간): Game Day 로컬 14종·복구 6종+연습 3종. 데모 무대(`demo.mjs up`·`seed`·`kyverno`)가 필요하다. 창이 모자라면 다음 창으로 넘긴다.
  7. **F-08-6**(약 20시간+): Game Day 33종 전체. F-08-12/13과 같은 데모 무대를 쓰되, 먼저 12/13의 14종·6종이 끝난 뒤에 한다.
- **우선**: 이 창에서는 1·2·3을 먼저 끝내고, 4~7은 시간이 남으면 한다. **"kind 행 완료"라고 한 번에 적지 않는다.** 항목마다 실행·판정·증거를 따로 남긴다.
- **정리**: 각 항목 사이에 파드를 되돌리고, 다음 항목 전에 호스트 CPU를 1분 재어 p95 80% 미만인지 확인한다. 넘으면 10분 쉰다.

### 3.6 F-08-5 장시간(약 40시간 40분)

- **선행**: §3.1 ④. 40시간은 **세 밤**으로 나눈다. 밤 사이 낮에는 그 실행 정리·검토만 하고 새 측정을 시작하지 않는다.
- **4a(약 13시간 40분)**: queue-svc 6시간 → purchase-svc 6시간. 예열 30분·본구간 6시간·정리 15분씩.
- **4b(약 13시간 30분)**: payment-svc 6시간 → realtime-gw 6시간.
- **4c(약 13시간 30분)**: Outbox 릴레이 6시간 → DB 연결 누수 판 6시간.
- **보고(약 2시간)**: 표 채우기·장부·게이트.
- **명령 예(4a queue)**: `node loadtest/run.mjs v1 soak --phase 4a --target queue-svc --rate 500 --duration-min 360 --warmup-min 30 --out .cache/peaket-f085/<날짜>-queue-4a`.
- **명령 예(4a purchase)**: 같은 꼴로 `--target purchase-svc --rate 1000`, 발생기 메모리 1GiB 이상, 코호트 회전 적용.
- **판정**: NFR-027 여섯 지표 기울기·재시작 0·p99 두 창·오류 상한, V-T10 누수 판/고친 판 대조. 표본 330개·간격 2분·`dropped` 0을 채우지 못하면 무효다.
- **감시**: 실행은 백그라운드로 띄우고 30분마다 `dropped`·발생기 자원·표본 수·파드 재시작을 확인한다. 창이 끝나면 잠금을 놓고 `F-08.json`에 실행 ID·판정을 적는다.
- **오늘 하지 않는 것**: 40시간을 짧게 대신하거나, 4a만 돌리고 NFR-027 통과로 적지 않는다. 오늘은 T1 요구사항과 일정만 남긴다.

## 4. 시나리오·명령·수용 기준 요약

| 항목 | 실행 | 반복 | 유효 조건 | 판정 | 어림 |
| --- | --- | --- | --- | --- | --- |
| F-08-1 T2 | `PEAKET_LAB_NETWORK=1 pnpm run seatmap-lab`(도구 폴더) | 모드마다 20회 | 데운 자원 재수신 0·캐시 기록과 전송 기록 있음·호스트 CPU p95 <80% | Worker FE-T10. Canvas는 참고 | 15~30분 |
| F-05-9 T2 | `K10_MEASURE=1 ... pnpm exec playwright test -c playwright.scanner-k10.config.mjs --grep "O-T40"` | O-T40 (a) 3회 | 2초 고정 일정·예상 밖 경로 0·호스트 CPU <80% | 150ms 미달은 미달(받아들임) | 40~60분 |
| F-04-8 S4 | `node loadtest/analytics/run.mjs hot ... --duration 1800` | 1회(무효면 1회 더) | 조건 확인 맞음·호스트 CPU p95 <80%·세그폴트 0 | ST-T17·NFR-009 | 1~2시간(준비 포함) |
| F-08-4 | `node loadtest/run.mjs v1 ordering --cell <hybrid·fifo·prequeue> --users 100000 --out <폴더>` | 3회/셀 | 10만 표본 99%·dropped 0·호스트 여유 | Q-T1·Q-T23 | 약 4시간 |
| F-08-8 | `v1 queue`·`v1 seat-hold`·`v1 payment` + `--invariants` | 3회/조건 | dropped 0·발생기 자원·불변식 | Q-T2·S-T1·P-T1 | 약 5~6시간 |
| F-08-2 | `v1 entry-steps` | 단계별 | 유효 도착률·발생기 자원 | V-T2·V-T4·V-T5·V-T17 | 약 7시간 |
| F-08-9 | `v1 relay-fault`·`payment-fault`·`search` | 3회/조건 | 주입 성공·불변식·재시작 | V-T27·V-T28·P-T1·SR-T13 | 약 6~8시간 |
| F-08-10 | `v1 compare --config <bundle·by-role> --entry <100·120>` | 3회 | 유효 도착률·dropped 0 | V-T18(부분) | 약 8~10시간 |
| F-08-12 | `v1 gameday-local --window 3a·3b·3c` + 실제 장애 주입 | 14종 | 시나리오별 무대·증거 | docs/observability §12 | 약 21시간 |
| F-08-13 | `v1 gameday-recovery --window 3d~3f` + 복구 연습 3종 | 6종+3종 | 복구·정확성·증거 | OPS-480·490 | 약 18시간 |
| F-08-6 | `v1 gameday --window 4d~4g` | 33종 | 33종 목록·K8 | MSR-060·070 | 약 20시간+ |
| F-08-5 | `v1 soak --phase 4a·4b·4c` | 5대상+누수 | 6시간·표본 330·dropped 0 | NFR-027·V-T10 | 약 40시간 40분 |

- **공통 무효**: 호스트 CPU p95 80% 초과, 다른 무거운 Docker·kind·브라우저 작업, 잠금 없음, 발생기 `dropped` 1건 이상, 시계 차이 20ms 초과(F-04-8), 표본 부족, 실행 중 코드·설정 변경. 무효는 다시 재되, 같은 조건으로 한 번만 더 하고 그래도 무효면 무효로 적는다.

## 5. 일정(2026-12-11~12-17, KST)

| 날 | 낮/밤 | 무엇 | 어림 | 잠금 |
| --- | --- | --- | --- | --- |
| 12-11(금) | 02:00~02:50 | 창 열기·진입 점검·kind 무대 점검·정리 | 50분 | `docker`(잡음·놓음) |
| 12-11(금) | 06:36~07:24 | T1 확인 → **F-08-1 T2 20회·F-05-9 T2 O-T40 3회**(§13, 앞당겨 함) | 48분 | `docker`(잡음·놓음) |
| 12-11~12-12 | 코드 묶음 | T1 넷(§3.1) 계획·시험·구현·리뷰. 측정 담당은 대기 | 1~2일 | 없음(코드 갈래 몫) |
| 12-12(토) | 오전 | T1 고침 확인 → F-08-1 T2 20회 | 1시간 | `docker` |
| 12-12(토) | 오후 | F-05-9 T2 O-T40 3회 + (b)(c) | 1시간 | `docker` |
| 12-13(일) | 오전 | F-04-8 S4 30분(준비·정리 포함) | 2시간 | `docker` |
| 12-13(일) | 오후 | kind 무대 올리기 + F-08-4 | 5시간 | `docker` |
| 12-14(월) | 종일 | F-08-8 K1·K2·K7 | 6시간 | `docker` |
| 12-15(화) | 종일 | F-08-2 MSR-020 | 7시간 | `docker` |
| 12-16(수) | 낮 | F-08-9(가능하면) | 6~8시간 | `docker` |
| 12-16(수) 밤~12-17(목) 아침 | 밤 1 | F-08-5 4a(queue+purchase) | 13시간 40분 | `docker`(밤샘) |
| 12-17(목) 밤~12-18(금) 아침 | 밤 2 | F-08-5 4b(payment+realtime-gw) | 13시간 30분 | `docker`(밤샘) |
| 12-18(금) 밤~12-19(토) 아침 | 밤 3 | F-08-5 4c(Outbox+누수) | 13시간 30분 | `docker`(밤샘) |
| 12-19(토) | 낮 | F-08-5 보고·장부·게이트 | 2시간 | 없음 |

- T1 넷이 12-11 06:30에 들어와 F-08-1 T2·F-05-9 T2를 같은 날 06:36~07:24에 앞당겨 했다(§13). 12-12 오전·오후 줄은 F-04-8 S4·kind 앞 항목으로 쓴다. T1이 늦어지는 경우의 대비(우선순위 F-08-4 → F-08-8 → F-08-2)는 그대로 남긴다.
- F-08-12/13/6은 위 표에 넣지 않았다. 21·18·20시간이라 이 창(약 5일)에 넣으면 F-08-5와 겹친다. **다음 창**으로 넘기고, 이 창에서는 F-08-4·8·2·9·10까지를 목표로 한다. 소유자가 원하면 12-16 낮을 F-08-12 3a로 바꾸고 F-08-9를 다음 창으로 넘긴다.
- 매일 끝에 `docker ps`·`kind get clusters`·잠금 상태·호스트 CPU p95를 기록한다. 하나라도 남아 있으면 다음 항목을 시작하지 않는다.

## 6. 판정·게이트

### 6.1 항목별 완료의 정의

- **F-08-1 T2**: Worker 20회 유효, FE-T10 판정(통과/미달), 전송 압축·캐시 기록·데운 자원 재수신 0, 측정 보고 새 절, 성능 장부 실행 폴더, `F-08.json` 항목.
- **F-05-9 T2**: O-T40 (a) 3회 유효, (b)·(c) 통과, 미달이면 '미달(받아들임)', 측정 보고 새 절, 성능 장부 실행 폴더, `F-08.json` 항목.
- **F-04-8 S4**: 유효 1회 이상, ST-T17·NFR-009 판정(통과/미달/무효), 측정 보고 새 절, `F-08.json` 항목.
- **kind 행**: 각 기능의 측정 보고 파일(`F-08-4-ordering.md`·`F-08-8-after.md`·`F-08-2-msr020.md` 등, 예정 파일은 그 기능 계획이 정한 이름)과 장부 실행 폴더, `F-08.json` 항목.
- **F-08-5**: NFR-027 다섯 대상·V-T10 판정, `F-08-5-soak.md` 표 채움, 성능 장부, `F-08.json` 항목.
- **2026-12-11 상태**: F-08-1 T2는 위 조건을 채웠다(Worker 20/20 유효·통과, 캐시 20/20·재수신 0, 보고 새 절, 장부 `2026-12-11-f081-lab-net-r1`, `F-08.json` measured). F-05-9 T2는 O-T40 (a) 3회 유효·미달(받아들임), (b)(c) 통과, 보고 새 절, 장부 `2026-12-11-f059-k10-r4`, `F-08.json` measured다. 다만 `queueReports`가 실행 JSON에 없는 T1 수용 기준 미충족이 남았다. **두 번째 문서 묶음(11:42)에서 이 미충족을 닫았다**: O-T40 3회 재측정 r6가 3/3 유효(장부 `2026-12-11-f059-k10-r6`)이고 `queueReportsCount` 61·61·61·pending 0이며, 150ms 미달(받아들임)은 그대로다. **F-04-8 S4는 드릴 clean(20/20) 뒤 30분 S4 r1·r2가 모두 invalid**라 유효 실행이 아직 없다(장부 `...-f048-s4-r1`·`r2`, `F-08.json` invalid). kind 행과 F-08-5는 아직이다.

### 6.2 창 전체 게이트

1. `python tools/doc-check/check_all.py` 오류 0(경고는 기존 수).
2. `node tools/ci/records.mjs --check`(문서 크기·기록 규칙).
3. `node tools/ci/roles-check.mjs`(커밋 꼬리말·역할).
4. 각 공식 실행의 `docs/perf-ledger/runs/<실행 ID>/`가 실제로 있고, `F-08.json`의 실행 ID와 같다.
5. `node tools/ci/ledger.mjs --batch F-08-1 --require`·`--batch F-05-9`·`--batch F-04-8`·`--batch F-08-5`의 결과를 적는다. 측정 전 빈칸은 측정 뒤 `docs/review/ledger-notes.md`로 닫는다.
6. Docker·kind·컨테이너·잠금이 모두 정리됐고, 호스트 CPU p95가 80% 미만으로 돌아왔다.

## 7. 산출물 `docs/review/measurements/F-08.json`

- 이 창의 실행을 한 파일에 모은다. 스키마는 다음을 지킨다.
  - `batch`: `F-08-measurements`.
  - `window`: `{id, openedAt, base, branch, ownerDecision, status}`.
  - `entryChecks`: R-955 조건 셋·자원·도구·하네스 시험 결과.
  - `preflightRuns`: 오늘의 도구 점검 실행(공식 아님). 항목마다 `id`·`at`·`command`·`result`·`valid`·`evidence`.
  - `items`: 항목마다 `{id, feature, status, blockedBy, command, reps, verdict, evidence, notes}`. `status`는 `pending`·`blocked`·`running`·`measured`·`invalid`·`not-run`·`next-window` 가운데 하나.
  - `runs`: 공식 실행마다 `{id, item, at, endedAt, command, host, output, result, valid, verdict, evidence}`. `verdict`는 `pass`·`fail`·`invalid`다.
  - `soak`: 4a·4b·4c의 `{phase, target, status, runId, startedAt, endedAt, verdict, evidence}`.
  - `cleanup`: `{at, containers, kindClusters, lock, hostCpuP95}`.
- **2026-12-11 06:36~07:24 값**: F-08-1 T2와 F-05-9 T2를 `items`에서 `measured`로 바꾸고 `runs`에 명령·시각·호스트·산출물·정확한 값을 적었다. F-04-8 S4는 `blocked`(10회 드릴 실행 경로 없음), kind 행과 F-08-5 40시간은 `pending`이다. 40시간 항목은 절대 `measured`로 쓰지 않는다.
- 새 실행이 끝나면 항목을 `measured`/`invalid`로 바꾸고 증거 경로를 더한다. 같은 파일을 손으로 고치지 않고, 실행 JSON에서 옮겨 적은 뒤 `python -m json.tool`로 문법을 확인한다.

## 8. 사용자 PC 규칙(측정 창 동안)

- **한 대의 PC**: 이 창은 이 PC의 로컬 kind·Playwright·k6로만 잰다. AWS·다른 PC·실기기는 쓰지 않는다(T4·다른 창).
- **소유자 동의·감독**: 40시간 밤샘은 소유자가 PC를 켜 두고 잠들지 않게 설정해야 한다. 감독이 창을 열고, 소유자가 급히 PC를 써야 하면 창을 멈춘다.
- **잠들지 않게**: Windows 전원 설정에서 화면 끄기·절전·최대 절전을 모두 끄고, 덮개를 닫아도 잠들지 않게 한다. 전원은 연결한다. Windows Update의 자동 재시작을 창 동안 미룬다.
- **다른 작업 금지**: `lane4-demo`·`ticketing-*`·다른 Docker 시험·이미지 빌드·kind 클러스터를 창 동안 띄우지 않는다. Chrome은 F-08-1 랩용 외에 닫는다. 바이러스 검사·대용량 다운로드도 피한다.
- **Docker Desktop**: 메모리 24GiB·CPU 32를 유지한다. Docker Desktop이 재시작되면 kind 무대가 끊기므로, 재시작이 필요하면 실행을 멈추고 감독에게 알린다.
- **디스크**: 최소 30GB 여유를 유지한다. 40시간 실행은 수 GB를 쓴다. 15GB를 넘길 것 같으면 세기를 낮추고 `데이터 한도로 낮춤(50% 아님)`을 적는다(계획 F-08-5 §6.1).
- **온도·소음**: 노트북이 뜨거워지거나 팬이 계속 최대면 10분 쉰다. 열로 CPU가 느려지면 그 실행은 무효다.
- **중단·재개**: 정전·Docker 재시작·세션 종료로 실행이 끊기면 그 실행은 무효다. 이어 붙이지 말고 새 실행 ID로 다시 잰다. 40시간 중 밤 1이 무효면 밤 2를 미루고 원인을 먼저 고친다.
- **가지·잠금**: 작업 폴더는 이 가지(`measure/f08-window-2026-12-11`)만 쓴다. Docker는 `docker` 한 자리(`docker-all` 금지)를 잡고, 슬롯 이름은 `lane-measure-f08`로 한다. 끝나면 반드시 놓는다.

## 9. 멈춤·재개 규칙

- **멈춤**: 호스트 CPU p95 80% 초과가 10분 이어짐, Docker Desktop 재시작, kind 무대가 15분 안에 준비되지 않음, 같은 무효가 3회 연속, 40시간 실행의 표본이 30분 넘게 끊김.
- **재개**: 원인을 적고, 호스트를 10분 재운 뒤 1회만 다시 잰다. 그래도 무효면 `무효`로 적고 다음 항목으로 간다. 무효를 통과로 바꾸지 않는다.
- **T1이 늦어질 때**: F-08-1·F-05-9·F-04-8을 기다리지 않고 kind 행을 먼저 시작할 수 있다. 이때도 kind 행의 순서(F-08-4 → F-08-8 → F-08-2)를 지킨다. F-08-1·F-05-9·F-04-8은 T1이 끝난 뒤 별도 짧은 창에서 한다. **2026-12-11 06:30에 T1 넷이 들어와** F-08-1·F-05-9는 같은 날 06:36~07:24에 했다(§13). F-04-8은 ③ 드릴 실행 경로가 없어 남았다.

## 10. 하지 않는 것·주장하지 않는 것

- T1 없이 F-08-1 T2·F-05-9 T2·F-04-8 S4를 공식으로 재지 않는다. T1 넷은 2026-12-11 06:30에 들어왔다. F-04-8 S4는 ③의 10회 드릴 기록이 없어 아직 시작하지 않았다.
- 40시간을 6시간 이하로 줄여 NFR-027·V-T10을 통과로 적지 않는다.
- v1 100만·30,000건/초·K1/K2/K7의 새 수치를 이 창에서 주장하지 않는다. 기존 값은 문서 인용만 한다.
- F-08-12/13/6이 이 창에서 끝나지 않으면 'kind 행 전체 완료'라고 쓰지 않는다. 항목별 상태를 그대로 적는다.
- 측정 중 코드·설정·정본 값을 바꾸지 않는다. 바꿔야 하면 멈추고 감독에게 묻고, `F-08.json`의 `notes`에 때와 까닭을 적는다.

## 감독에게

1. **차례**: R-955 차례는 ① T1 넷(F-08-1 미리 받기, F-05-9 큐 비움 보고, F-04-8 세그폴트, F-08-5 6시간 창 도구) → ② F-08-1 T2 → ③ F-05-9 T2 → ④ F-04-8 S4 → ⑤ kind(F-08-4 → F-08-8 → F-08-2 → F-08-9 → F-08-10) → ⑥ F-08-5 40시간 → ⑦ F-08-12/13/6(다음 창)이다. 2026-12-11 06:30에 ①이 들어와 ② F-08-1 T2(통과)·③ F-05-9 T2(유효·미달)를 했다. ④ F-04-8 S4는 ③ 드릴 실행 경로가 없어 blocked, ⑤ kind·⑥ 40시간은 아직이다.
2. **T1 상태**: T1 넷은 `ba38c0299`(R-1012)에 들어왔다. ① F-08-1-t1·② F-05-9-t2-t1은 T2에 썼고, ③ F-04-8-segv는 드릴 실행 경로가 없어 S4를 시작하지 않았으며, ④ F-08-5-soak-t1은 40시간 밤 전이다. 이 계획의 §3.1이 수용 기준이다.
3. **40시간**: F-08-5는 4a 13시간 40분·4b 13시간 30분·4c 13시간 30분·보고 2시간으로 **약 40시간 40분**이다. 사흘 밤이 필요하고, 그동안 PC를 켜 두어야 한다. WBS 1.50일과 맞지 않는 것은 계획 F-08-5가 이미 적었다. 오늘은 시작하지 않았다.
4. **사용자 PC**: 이 창은 소유자 PC 한 대에서만 돈다. 절전·화면 끄기·자동 재시작을 끄고, `lane4-demo`·`ticketing-*`·다른 Docker·kind·이미지 빌드를 창 동안 멈춰 달라. 40시간 밤에는 PC를 다른 용도로 쓰지 않는 편이 좋다. 자세한 것은 §8.
5. **kind 행의 범위**: F-08-12/13/6은 각 21·18·20시간이라 이 창(약 5일)에 F-08-5와 함께 넣을 수 없다. 이 창은 **F-08-4·8·2·9·10까지**를 목표로 하고, 12/13/6은 다음 창으로 넘긴다. 소유자가 원하면 12-16 낮을 F-08-12 3a로 바꾸고 F-08-9를 다음 창으로 넘긴다.
6. **2026-12-11 한 것**: 02:00~02:50 진입·kind 무대·도구 점검, 06:36~07:24 첫 공식 측정(F-08-1 T2 20회·F-05-9 T2 O-T40 3회), 08:25~11:35 두 번째 측정(10회 드릴·30분 S4 2회·O-T40 3회 재측정). F-08-1 Worker 통과, F-05-9 유효·미달(150ms)·(b)(c) 통과·`queueReports` 61·61·61(차단 닫힘), 드릴 clean 20/20, S4 r1·r2 무효. 정리 완료(컨테이너 0·kind 0·잠금 빔). 상세 값은 §13·§14·`F-08.json`의 `runs`·`drills`·`items`에 있다.
7. **정할 것**: (가) F-04-8 10회 드릴을 실행할 도구 경로를 만들지(지금은 함수만 있다), (나) F-08-12/13/6을 다음 창으로 미룰지, (다) 40시간 밤을 12-16부터 시작할지. 추천은 (가) 별도 T1 보완, (나) 미룸, (다) kind 앞 항목이 끝난 뒤다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | ses_d9f2250ddffdbOTjRBLsXmhJlJ | deepseek-v4.1-flash | 2026-12-11T02:00+09:00 | 2026-12-11T02:53+09:00 |
| doc | ses_d9e1e6a5fffeKkfm3seNiFtYl7 | deepseek-v4.1-flash | 2026-12-11T06:30+09:00 | 2026-12-11T07:45+09:00 |
| review | ses_d9de82701ffeWe5d0ExLEBQl9D | deepseek-v4.1-flash | 2026-12-11T07:37+09:00 | 2026-12-11T07:47+09:00 |
| doc | ses_d9dbda525ffeR3Xrbfv63If7B6 | deepseek-v4.1-flash | 2026-12-11T08:17+09:00 | 2026-12-11T11:45+09:00 |
| review | ses_d9cf87892ffejEDPIAnPY39o7e | deepseek-v4.1-flash | 2026-12-11T12:00+09:00 | 2026-12-11T12:12+09:00 |

- `plan`은 계획 커밋 `b20a5d3ea`를 썼다. 첫 `doc`은 T1 확인 뒤 첫 공식 측정(F-08-1 T2·F-05-9 T2)과 첫 문서 묶음을 맡았다. `review`는 그 묶음의 값·판정·증거를 대조했다. 두 번째 `doc`(2026-12-11 08:17~11:45)은 R-1013 도구 위에서 F-04-8 10회 드릴·30분 S4 2회·F-05-9 O-T40 3회 재측정을 하고 이 절을 썼다. 두 번째 `review`(12:00~12:12)가 이어서 이 묶음을 봤다. 기록(record) 역할은 이 표에 넣지 않는다.

## 12. 창 열기 점검의 정확한 기록(02:00~02:50)

- **환경**: Docker 29.8.1, CPU 32논리, Docker 메모리 24GiB. 창 열기 전 호스트 CPU 12표본(5초 간격) 중앙값 9.2%·p95 12.2%·최대 12.2%. 가용 RAM 19.3GB. 디스크 D 67.9GB·C 152.6GB. 정리 뒤(02:46:36~02:47:36) 다시 잰 12표본은 중앙값 6.2%·p95 7.9%·최대 7.9%, 가용 RAM 22.0GB였다.
- **잠금**: `docker`·`docker-2` 비어 있음, `pause` 없음, `docker-queue` 빈 값. 02:04 `take docker lane-measure-f08` → 02:38 `drop` 완료.
- **kind**: `PEAKET_CLUSTER=lane-measure-f08`로 `up`(02:04) → `observability`(02:06) → `v1`(02:22) 준비. v1 파드 12개 1/1 Running. `v1-down`(02:37) → `down`(02:38) → 컨테이너 0·클러스터 0.
- **K1 500 점검**: `v1 queue --users 500 --entry-rate 100 --admit-per-second 10 --warm 10 --main 20 --generators 1`. dropped 0, VU 최대 102, status 12,001건 p99 6.5ms, admission 200건 p99 56.2ms, 실패 0. 판정: **유효(도구 점검, 공식 아님)**.
- **K1 1,000 점검**: `--users 1000 --entry-rate 500 --admit-per-second 28 --generators 1`은 dropped 648·VU 154, `--generators 3`은 dropped 706·VU 461. 둘 다 **무효(발생기 VU 상한)**. 공식 K1 전에 `calibrate`와 VU 여유를 정한다.
- **K2 점검**: `v1 seat-hold --users 500 --rate 200 --mode hot --hot-count 1 --keep --warm 10 --main 20`. hold 4,001건 p99 17.5ms, dropped 0, 실패 0. 판정: **유효(도구 점검, 공식 아님)**.
- **K7 점검**: `v1 payment --users 1000 --rate 20 --warm 10 --main 20`. dropped 1·시나리오 오류 1, payment p99 992.9ms·payment_status p99 3,169.5ms, 503 0. 판정: **무효(도구 점검)**.
- **하네스 시험**: loadtest 58/58, web-checks 측정 하네스 66/66, `tools/web-checks` 전체 `pnpm test` 186/186. 전체는 저장소 뿌리에서 `pnpm install --frozen-lockfile`을 한 뒤 다시 돌린 값이다.
- **T1 확인**: `tools/web-checks/seats/lab.spec.mjs`는 회차마다 새 문맥(빈 캐시), `seats/server.mjs`는 `cache-control: no-store`; `scanner-k10/fixture.mjs`의 경로 목록에 `queue-reports` 없음; F-04-8 세그폴트는 2026-12-08 세 번째 발생·원인 미확인. 그래서 이때 공식 T2는 0건이었다.

## 13. 2026-12-11 첫 공식 측정(06:36~07:24 KST)

- **환경**: Docker 29.8.1, CPU i9-14900HX 24코어·32논리, RAM 31.7GB. 시작 전 가용 19.6GB, 끝 뒤 15.9GB. 디스크 D 67.4GB·C 156.5GB. `docker` 잠금(`lane-measure-f08`)을 06:36:49에 잡았고 07:23경 놓았다. 실행 중 컨테이너 0·kind 클러스터 0.
- **정리 뒤 호스트 CPU**: 07:23:13~07:23:39 5표본 중앙값 1.0%·p95 5.2%·최대 5.2%.
- **공식 실행 둘**

  | 항목 | 실행 ID | 때(KST) | 명령(작업 폴더) | 결과 | 판정 | 증거 |
  | --- | --- | --- | --- | --- | --- | --- |
  | F-08-1 T2 | `2026-12-11-f081-lab-net-r1` | 07:18:54~07:21:18 | `PEAKET_LAB_REPS=20 PEAKET_LAB_NETWORK=1 pnpm run seatmap-lab`(`tools/web-checks`) | 3 시험 통과, Worker·Canvas 각 20/20 유효 | Worker **통과** | `docs/perf-ledger/runs/2026-12-11-f081-lab-net-r1/` |
  | F-05-9 T2 | `2026-12-11-f059-k10-r4` | 06:40:19~07:17:01 | `K10_MEASURE=1 K10_RUN_ID=2026-12-11-f08-t2-ot40 K10_RUN_TOKEN=<32hex> pnpm exec playwright test -c playwright.scanner-k10.config.mjs --grep "O-T40"`(`tools/web-checks`) | 6 통과·1 실패(요약), O-T40 (a) 3회 유효 | **미달(받아들임)** | `docs/perf-ledger/runs/2026-12-11-f059-k10-r4/` |

### 13.1 F-08-1 T2 — 참고값(캐시 조건, FE-T10 판정 아님)

> **가지 쪽 랩으로 잰 참고값, develop 랩으로 다시 재야 함**(2026-12-14 통합, 감독 결정). 가지 랩(`seats/warm.mjs`)은 develop에 들이지 않았고 develop 랩은 F-08-1-preload(`seats/preload.mjs`, R-1023)다. 이 문서의 상태 줄·§13 표·§13.1·리뷰 절이 F-08-1 T2를 '통과'로 적은 곳은 가지에서 적은 기록이며 공식 통과가 아니다. F-08-1 T2는 develop 랩으로 다시 잰다.

- **1차 확인 실행(공식 아님)**: 06:37:32~06:39:57, Worker 20/20 유효·통과(첫 그림 p50 828.6·p75 834.9·p95 843.6ms), Canvas 20/20 유효(메시지 p95 최대 2.6ms). 호스트 CPU 표본이 없어 공식 판정에 쓰지 않았다.
- **2차 공식 실행**: 07:18:54~07:21:18, 호스트 CPU 5초 표본 27개 중앙값 4.3%·p95 7.2%·최대 8.1%.

  | 모드 | 유효/무효 | 판정 | 첫 그림 p50/p75/p95(ms) | INP p50/p95(ms) | LCP p50/p95(ms) | CLS | 긴 작업 | 메시지 p95 p50/p95/최대(ms) |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | Worker | 20/0 | **통과** | 817.3 / 822.6 / 839.9 | 16 / 16 | 192 / 216 | 0 | 0 | 0 / 0.2 / 0.5 |
  | Canvas(비교용) | 20/0 | 실패(비교용) | 504.4 / 513.2 / 530.2 | 24 / 24 | 196 / 212 | 0 | 0 | 1.9 / 2.3 / 5.6 |

- **캐시·전송**: 두 모드 20/20 회차가 캐시에서 왔다(적중 20·미스 0·재수신 0). 좌석맵 파일 서버 전송 0, 정적 자원 최대 br 37,710B(원본 143,397B). 데운 자원 재수신 0으로 공식 조건을 지켰다.
- **판정**: Worker는 FE-T10 첫 그림 p75 822.6ms(≤1,000)·INP 16ms(≤200)·LCP 200ms(≤2,500)·CLS 0·긴 작업 0·메시지 p95 최대 0.5ms(≤2)로 통과다. Canvas는 비교용이며 제품 판정이 아니다.
- **증거**: `tools/web-checks/reports/seats-lab/{summary.json,worker.json,canvas.json,report.md}`, `.cache/f08-window-2026-12-11/f081-t2-lab-run2.log`, `cpu-f081-run2.csv`, 장부 `2026-12-11-f081-lab-net-r1`, 보고 `docs/review/measurements/F-08-1.md` §7.

### 13.2 F-05-9 T2 — O-T40 3회 유효·미달(150ms), (b)(c) 통과

- **준비**: `pnpm --filter @peaket/scanner build`(06:40:12~06:40:14) 성공.
- **실행**: `tools/web-checks`에서 위 명령. 결과 6 통과·1 실패(요약 판정), 종료 코드 1. 실패는 (a) 3회가 150ms를 넘긴 데서 났고, (b)·(c)·고정 일정 맛보기는 통과했다.

  | 회차 | 유효 | 결과 없음/오류 | 평소 p95(ms) | 전환 최대(ms) | 멈춘 시간 합(ms) | 복구 전 큐 | 올린 기록 | 간격 중앙/최대/초과(ms) | 호스트 CPU |
  | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
  | r1 | true | 28/28 | 9,865.8 | 9,979.6 | 1,877,380 | 140(<151) | 315/340 | 1,998.9/2,015.2/0 | 2.38% |
  | r2 | true | 30/30 | 9,827.6 | 9,984.9 | 1,878,908 | 140(<151) | 315/340 | 1,998.7/2,014.1/0 | 2.35% |
  | r3 | true | 29/29 | 9,867.1 | 9,991.9 | 1,879,436 | 140(<151) | 315/340 | 1,999.2/2,014.7/0 | 2.42% |

- **무효 아님**: 세 회 모두 `valid: true`, `invalidReasons: []`, `unknownPaths: 0`. 2초 고정 일정·오프라인 151칸·판정 Worker 1개·decode/judge 315건이 확인됐다. 즉 하네스 문제가 아니라 제품 판정면이 2초 동안 머무는 동안 줄이 쌓여 복구 뒤 약 10초가 걸린 것이다.
- **판정**: **미달(받아들임)**. ADR-0446 결정 7에 따라 유효한 150ms 미달을 통과로 쓰지 않는다. (b) 업로드 응답 유실 뒤 같은 ID 재전송·(c) 변경분 중단 뒤 다음 동기화는 통과다.
- **`queueReports` 기록 없음(T1 수용 기준 미충족)**: 대역 API는 `PUT /v1/scanner/queue-reports/{eventId}`를 204로 받고 예상 밖 경로는 0건이지만, `k10-measure.spec.mjs`가 `api.queueReports`를 실행 JSON에 싣지 않아 보고 건수를 수치로 적지 못한다. 다음 T1/도구 정리에서 실행 JSON에 싣게 고친다.
- **증거**: `.cache/k10/2026-12-11-f08-t2-ot40/`, `tools/web-checks/reports/scanner-k10.junit.xml`, `.cache/f08-window-2026-12-11/f059-t2-ot40.log`, 장부 `2026-12-11-f059-k10-r4`, 보고 `docs/review/measurements/F-05-9-k10.md`의 2026-12-11 절.

### 13.3 하지 않은 것과 막는 것

- **F-04-8 S4**: 하지 않았다. T1 ③ `loadtest/analytics/crash.mjs`는 `classifyStartupExit`·`startupDrillPlan`·`summarizeStartupDrill` 같은 순수 함수만 내고, 10회×(스모크→hot) 드릴을 실행하는 CLI가 `loadtest/analytics/run.mjs`에 없다. 계획 §3.1 ③의 수용 기준(10회 연속 시작 실패 0 또는 원인·회피책 문서화)을 채우지 못해 공식 S4를 시작하지 않았다. `blocked`로 둔다.
- **kind 행(F-08-4·8·2·9·10)**: 하지 않았다. `pending`이다. 이번 문서 묶음은 브라우저·k6 실행 두 건만 했다.
- **F-08-5 40시간(4a~4c)**: 시작하지 않았다. 소유자의 밤 일정(12-16~19)으로 넘긴다. 10분 사전 점검도 하지 않았다(kind v1 무대 + 다섯 대상 × 10분이 필요해 이 묶음 시간 밖이다). `pending`이다.
- **T4/소유자**: 실제 관리형 기기·공연장 망·AWS·다른 PC는 이 창 밖이다.

### 13.4 게이트(이 문서 묶음 커밋 전)

- `python -I -X utf8 tools/doc-check/check_all.py` 오류 0, `node tools/ci/records.mjs --check` 0, `node tools/ci/roles-check.mjs --base b3407e07e --head HEAD` 결과는 커밋 본문과 최종 보고에 적는다. 이 문서 묶음은 `review` 커밋이 아직 없어 `[구성] 문서 묶음에 review 커밋이 없다`가 남는 것이 정상이었다(이 리뷰 커밋이 닫았다).

## 14. 2026-12-11 두 번째 측정(08:25~11:35 KST, 두 번째 문서 묶음)

- **무엇**: R-1013(F-08-tooling)이 넣은 드릴 CLI·`queueReports` 계측 위에서 ① F-04-8 10회 시작 드릴, ② 드릴이 깨끗할 때만 30분 S4(무효면 1회 더), ③ F-05-9 O-T40 3회 재측정을 했다. Docker 잠금 `docker`(`lane-measure-f08`)을 08:2x에 잡아 11:42에 놓았다.
- **F-04-8 드릴 — clean**: `node loadtest/analytics/drill.mjs --reps 10 --out .cache/f048/segv-drill-2026-12-11`(08:25:01~08:58:27, 33분 26초). `hostGate` p95 **8.8%**(12표본), 20/20 `ok`(스모크·hot 각 10회, 모두 `run.json` status/verdict pass), 세그폴트 0·시간 초과 0·시작 실패 0, `retries: 0`, `summary.verdict: clean`·`officialAllowed: true`, 종료 코드 0. `admin-calls.ndjson` 7,766줄, `crash/` 0개. 2026-12-08의 시작 세그폴트는 이 창에서 재현되지 않았다.
- **F-04-8 S4 — r1·r2 모두 무효**: 계획 §3.4 명령으로 09:02~09:34 r1, 09:39~10:16 r2를 쟀다. 둘 다 입력 17,010,000건·발생기 실패 0·누락률 0%다.
  - r1: 핫 밀림 p95 3,856.7ms·신선도 p95 3,685ms·호스트 CPU p95 39.7%·ClickHouse p95 139.3%였으나, 인기 회차 조건 불일치(파티션 오프셋 미세 차이 21사유)·drain 창 29·30 신선도 18,432/20,440ms·브론즈 주문 정확성 차이(-3,596건, -47,048,000원)로 **invalid**.
  - r2: 인기 회차 조건은 정확히 맞았고(`hotCondition.valid: true`) 핫 밀림 p95 **381,878.8ms**, 관제 신선도 p95 5,434ms(1분 창 9개 위반), 관제 잔여 밀림 290,420건(따라잡기 실패), 관제 판매 좌석 차이 -288,420으로 **invalid**. 호스트 CPU p95 55.9%·ClickHouse p95 199.3%.
  - **판정**: 유효한 ST-T17 실행이 없다. 통과·미달을 주장하지 않는다. 세 번째는 하지 않았다(계획은 무효 1회 뒤 1회 더까지). 상세는 `F-04-8.md` §12·`F-08.json`의 runs·drills.
- **F-05-9 O-T40 재측정 — 3/3 유효·미달(받아들임)**: 먼저 `2026-12-11-f08-t2-ot40-rerun`(10:19~10:56, 장부 r5)을 쟀고 r1이 읽은 QR 2건을 판정 요청에 세우지 못해 하네스 무효(2/3 유효)였다. 계획 §4.3 4에 따라 `...-rerun2`(10:59~11:35, 장부 r6)를 한 번 더 쟀다.
  - r6: (a) 3회 모두 `valid: true`·`invalidReasons: []`·`unknownPaths: 0`, `queueReportsCount` **61·61·61**(pendingUploads 모두 0), 평소 p95 9,830.5·9,882.8·9,847.1ms, 전환 최대 9,988.0·9,991.0·9,989.9ms, 복구 전 큐 140, 올린 기록 316/340, 간격 중앙값 1,998.6~1,999.5ms·초과 0.
  - **판정**: 150ms **미달(받아들임)**. ADR-0446 결정 7대로 통과로 쓰지 않는다. (b)·(c) 통과. T1 `queueReports` 계측 차단은 닫혔다. 상세는 `F-05-9-k10.md`의 2026-12-11 두 번째 절·`F-08.json`의 runs.
- **도구 실행 관찰**: 첫 드릴 시도는 이 에이전트 실행기의 150초 시간 상한으로 중단돼 부분 산출물을 지우고 같은 명령을 다시 띄웠다. 최종 드릴은 위 clean 기록이고, 중단된 부분 실행은 측정 기록에 쓰지 않았다.
- **정리(11:42:51)**: 컨테이너 0·kind 클러스터 0·`docker`/`docker-2` 잠금 빔. 호스트 CPU 5초×12표본 p95 **29.9%**(중앙값 3.6%), 가용 RAM 13.5GB, D 65.3GB·C 152.5GB. `F-08.json`의 `cleanup`에 적었다.
- **게이트**: `python -I -X utf8 tools/doc-check/check_all.py` 오류 0(경고 19), `node tools/ci/records.mjs --check` 0, `node tools/ci/roles-check.mjs --base b3407e07e --head HEAD` **통과**(`묶음 F-08-measurements: 문서 커밋 4개(plan 1·test 0·impl 0·review 1·review-fix 0·verify 0·record 0·doc 2)`). 이 절은 두 번째 `doc` 커밋이며, `review` 역할이 이어서 이 묶음을 다시 본다(두 번째 리뷰).

## 리뷰

- **상태**: 리뷰 완료(2026-12-11 07:37~07:47 KST, review 역할). 이 문서 묶음(계획·첫 측정·문서)을 **통과(차단 지적 없음)**로 본다. 이 묶음은 제품·시험·도구 코드를 바꾸지 않았다. 값·판정·증거 경로를 실행 JSON·장부와 대조했고, 이 묶음의 판정을 막지 않는 낮은 지적 셋은 아래에 남겼다.
- **검증한 것**:
  1. **F-08-1 T2**: 장부 `2026-12-11-f081-lab-net-r1`의 `worker.json`·`canvas.json`·`summary.json`에서 다시 계산한 값이 `F-08.json`·`F-08-1.md` §7·계획 §13.1과 같다. Worker 첫 그림 p50/p75/p95 **817.3/822.6/839.9ms**(최대 842.3), INP 16/16ms, LCP 192/216ms, CLS 0, 긴 작업 0, 메시지 p95 p50/p95/최대 0/0.2/0.5ms, 캐시 20/20·미스 0·재수신 0, 좌석맵 전송 0, 정적 자원 최대 br 37,710B(원본 143,397B), 20회 모두 `status: ready`·50,000석. 호스트 CPU는 07:19:04~07:21:18 5초 표본 **27개** 중앙값 4.3%·p95 7.2%·최대 8.1%로 80% 문을 넘지 않았다. 1차 확인 실행(06:37~06:39, 828.6/834.9/843.6ms)은 `official: false`로 공식 판정에 섞지 않았다. 장부 사본은 `.cache`의 2차 실행 원본과 바이트가 같고 `SHA256SUMS` 7개도 맞는다. Canvas는 20/20 유효지만 메시지 p95 최대 5.6ms로 실패이며, 계획대로 비교용이고 제품 판정이 아니다.
  2. **F-05-9 T2**: O-T40 (a) r1~r3의 실행 JSON이 모두 `valid: true`·`invalidReasons: []`·`unknownPaths: 0`이고, 요약의 판정은 셋 다 `pass: false`다. 평소 p95 **9,865.8/9,827.6/9,867.1ms**, 전환 최대 **9,979.6/9,984.9/9,991.9ms**, 복구 전 큐 140, 올린 기록 315/340, 간격 중앙값 1,998.9/1,998.7/1,999.2ms·초과 0. **150ms를 넘은 유효한 미달을 통과로 쓰지 않았고**, ADR-0446 결정 7대로 `미달(받아들임)`으로 적었다. (b) 업로드 응답 유실·(c) 변경분 중단도 통과다.
  3. **`queueReports` 구분**: 대역 API는 `PUT /v1/scanner/queue-reports/{eventId}`를 204로 받고 `unknownPaths`는 0이다. 그러나 원본 O-T40 실행 JSON에는 `queueReports` 칸이 없고(`k10-measure.spec.mjs`가 `api.queueReports`를 싣지 않는다), 보고 건수를 수치로 확인할 수 없다. 이 둘을 섞지 않고 **경로 처리 통과·계측 누락(T1 수용 기준 미충족)**으로 나눠 blocker에 적은 것이 맞다.
  4. **F-04-8 S4·F-08-5**: `loadtest/analytics/run.mjs`는 `classifyStartupExit`·`fatalNodeFlags`만 쓰고 `startupDrillPlan`을 실행하는 CLI가 없다. 10회 드릴 기록 없이 S4를 시작하지 않고 `blocked`로 둔 것은 계획 §3.1 ③·§10과 맞다. F-08-5 40시간(4a~4c)은 소유자 밤 일정(12-16~19)으로 `pending`이고 10분 사전 점검도 하지 않았으며, 40시간을 짧게 줄여 통과로 적은 곳이 없다. kind 행(F-08-4·8·2·9·10)도 `pending`이다.
  5. **이름·참조·정리**: 옛 이름 `F-08-measurements-window-2026-12-11.md`를 가리키는 추적 파일이 없고, `F-08.json`의 `window.plan`·`F-08-t1-2026-12-11.md`·`docs/lanes/lane6-cleanup.md`가 새 이름을 가리킨다. `## 담당 표`에는 plan `ses_d9f2250ddffdbOTjRBLsXmhJlJ`·doc `ses_d9e1e6a5fffeKkfm3seNiFtYl7`·review `ses_d9de82701ffeWe5d0ExLEBQl9D` 줄이 있고 record 줄은 없다. 정리는 `F-08.json`의 `cleanup`(07:23, 컨테이너 0·kind 0·잠금 빔·CPU p95 5.2%)과 계획 §13에 남았고, 리뷰 때 다시 확인해도 컨테이너 0·kind 클러스터 0·잠금 빔이었다.
- **남긴 지적(낮음, 이 묶음의 판정을 막지 않음)**:
  1. O-T40의 `offlineScans`는 151칸이지만 `offlineVerdictsBeforeReconnect`는 132·131·131이다. 판정 함수가 내는 실패 사유 `큐 140 < 오프라인 판정 151`은 '칸 수'와의 비교이고, 무효 규칙은 '다시 연결 전 판정 화면'과 견주어 `140 >= 132/131`로 통과한다. 계획 §13.2가 151을 '칸'으로 적은 것은 맞지만, 장부 `README.md`의 "오프라인 151건 가운데 140건만 판정"은 132·131과 섞여 오해를 부를 수 있다. 다음 record·doc에서 '칸 151·판정 화면 132·131·131·큐 140'으로 풀어 적기를 권한다.
  2. 호스트 CPU 표본 27개는 실행 전체(07:18:54~07:21:18)가 아니라 **07:19:04~07:21:18** 구간 값이다. 값은 맞고 `infra.txt`에 구간이 적혀 있으나, 계획 §13.1·`F-08-1.md`의 "실행 구간" 문구는 이 구간을 밝히면 더 정확하다.
  3. `F-08.json`의 `items.F-08-1-T2.command`에 `PEAKET_LAB_REPS=20`이 빠져 있고(실행 `runs.command`에는 있다), `items.F-05-9-T2.verdict`는 `fail (미달·받아들임)`이라는 설명 문자열이다(실행 `runs`의 `verdict`는 `fail`). 다음 record에서 스키마 값을 `fail`로 맞추고 설명은 `notes`로 옮기는 편이 좋다.
- **게이트**: 리뷰 전 `python -I -X utf8 tools/doc-check/check_all.py` 오류 0(경고 19), `node tools/ci/records.mjs --check` 0, `node tools/ci/roles-check.mjs --base b3407e07e --head 9bf3382bf`는 `[구성] review 커밋 없음` 하나였다. 이 리뷰 커밋 뒤 같은 명령이 두 묶음 모두 통과하는 것을 확인했다. 계획 §13.4의 "review 커밋이 아직 없다"는 이 커밋 전 상태다.
- **남은 몫**: F-04-8 10회 드릴 CLI, `queueReports` 계측, kind 행, F-08-5 40시간 40분이다. 이 값들은 이 묶음에서 측정하지 않았고, 통과로 적지 않았다.
- **두 번째 리뷰(2026-12-11 12:00~12:12 KST, review 역할, 커밋 `8a585ddcf`를 본다)**: 두 번째 문서 묶음(S4 드릴·30분 S4 2회·O-T40 재측정·`queueReports` 계측)을 **통과(차단 지적 없음)**로 본다. 이 묶음은 제품·시험·도구 코드를 바꾸지 않았고 문서·장부만 더했다. 값·판정·증거를 실행 JSON·장부·`SHA256SUMS`와 대조했고, 아래 낮은 지적 넷은 이 묶음의 판정을 막지 않는다.
- **두 번째 묶음에서 검증한 것**:
  1. **F-04-8 10회 드릴**: `.cache/f048/segv-drill-2026-12-11/drill.json`과 `drill-runs.ndjson` 20줄이 모두 `code 0`·`runStatus/runVerdict pass`이고, `summary.verdict: clean`·`officialAllowed: true`, `segv/failed/timeouts/retries 0`이다. `hostGate.p95 8.8%`(12표본), `admin-calls.ndjson` 7,766줄, `crash/` 0개, 콘솔 로그도 `clean`으로 끝났다. 계획 §14·`F-04-8.md` §12·`F-08.json`의 `drills`와 같다.
  2. **F-04-8 S4 r1**: `verify.json`의 `reasons`가 인기 회차 조건 불일치(`hotCondition.reasons` 21개)·drain 창 29/30 신선도 18,432/20,440ms·브론즈 주문 -3,596·금액 -47,048,000원이고, 핫 밀림 p95 3,856.7ms·신선도 p95 3,685ms·호스트 CPU p95 39.7%·ClickHouse 139.3%다. `verdict: invalid`다.
  3. **F-04-8 S4 r2**: `hotCondition.valid: true`(조건 일치)인데 핫 밀림 p95 381,878.8ms·관제 신선도 p95 5,434ms(1분 창 9개 위반)·관제 잔여 밀림 290,420건·관제 판매 좌석 -288,420이다. 호스트 CPU p95 55.9%·ClickHouse 199.3%. `verdict: invalid`이고, 통과·미달로 바꾼 곳이 없다. **유효한 `ST-T17`이 없다는 판정이 정직하다.**
  4. **F-05-9 O-T40 r6**: (a) 3회 모두 `valid: true`·`invalidReasons: []`·`unknownPaths: 0`이고, `queueReportsCount` 61·61·61·마지막 pending 0, 평소 p95 9,830.5/9,882.8/9,847.1ms, 전환 최대 9,988.0/9,991.0/9,989.9ms, 올린 기록 316/340, 간격 중앙값 1,998.6~1,999.5ms·초과 0이다. 판정은 **150ms 미달(받아들임)**이며 통과로 쓰지 않았다. `missing-instrumentation` 차단은 닫혔고, r5(r1 하네스 무효, 316/314·2/3 유효)를 지우지 않고 r6를 한 번 더 잰 것도 계획 §4의 재측정 규칙과 맞다.
  5. **장부·정리**: 네 장부 폴더(r1·r2·r5·r6)가 있고 `SHA256SUMS` 9·9·12·12개가 모두 맞는다. r1·r2 사본은 `.cache` 원본과 바이트가 같고, k10 사본은 `scans[].ticketId`·`uploadedIds`만 `ticket-N`으로 바꾼 사본이며 수치·판정은 원본과 같다. 리뷰 시점 다시 확인한 정리 상태는 **실행 중 컨테이너 0·kind 클러스터 0·`docker`/`docker-2` 잠금 없음**이다(`docker ps -a`의 옛 `ticketing-*` 등은 이 창 전부터 있던 것이고 §2.1대로 건드리지 않았다).
- **남긴 지적(낮음, 이 묶음의 판정을 막지 않음)**:
  1. `계획 §4.3 4`라는 참조가 계획 `F-08-measurements.md`에 없다(§14, `F-05-9-k10.md` 두 번째 절, r5·r6 README). 재측정 규칙은 이 계획 §4 '공통 무효' 또는 §9 '재개'다. 다음 doc에서 참조를 고치기를 권한다.
  2. `F-08.json`의 `blockers` 가운데 F-08-5의 `evidence`가 아직 §13.3을 가리킨다. 40시간 pending의 최신 서술은 §14이므로 §14(또는 §13.3·§14)로 고치는 편이 좋다.
  3. k10 장부 README가 폴더를 '원자료'라고 부르지만, 게시 사본은 티켓 ID를 `ticket-N`으로 바꾼 사본이다. `SHA256SUMS`는 그 사본을 검증한다. 원자료와 사본의 차이(식별자만 바꿈)를 README에 한 줄 적으면 오해가 없다.
  4. 계획 §14의 "종료 코드 0"은 `drill.json`에 칸으로 남지 않는다(회차별 `code 0`·콘솔 `clean`으로 확인). 값은 맞지만, 다음에는 `drill.json`에 종료 코드를 남기면 더 단단하다.
- **게이트(두 번째 리뷰)**: `python -I -X utf8 tools/doc-check/check_all.py` 오류 0(경고 19), `node tools/ci/records.mjs --check` 0, `node tools/ci/roles-check.mjs --base b3407e07e --head HEAD` **통과**(커밋 전 27개, 이 리뷰 커밋을 더한 뒤 28개: `F-08-measurements` 문서 5개 + `F-08-t1`·`F-08-tooling`). 이 리뷰 커밋이 `## 리뷰`와 `## 담당 표`를 더해 두 번째 리뷰를 남긴다.
- **남은 몫(두 번째 리뷰 기준)**: 유효한 F-04-8 S4(다음 창에서 도구·무대를 조정해 다시 잼), kind 행(F-08-4·8·2·9·10), F-08-5 40시간(12-16~19), T4/소유자다. O-T40 150ms 미달의 원인(제품 판정면 2초 유지·줄 처리)은 별도 제품 묶음 몫이다. 이 묶음은 S4 통과·O-T40 150ms 통과·`ST-T17` 통과를 주장하지 않는다.

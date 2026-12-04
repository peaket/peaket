# 브라우저 확인: F-03-7-demo 데모 모드 ops-svc 무대의 접속기록 자기 점검(시연) 성공 흐름

- 날짜: 2026-12-04~05(KST)
- 계획: `docs/review/plans/F-03-7-demo.md` §3·§5·§6·§8, 감독 결정 D-1~D-4. 시험은 고정된 것(시험 `49104d673`, 시험 리뷰 `fbf9cadf7`)을 그대로 돌렸다.
- 무대: `tools/web-checks/console-commands/stage.mjs`를 core 켜기(`PEAKET_CONSOLE_STAGE_CORE=1`)와 데모 켜기(`PEAKET_CONSOLE_STAGE_DEMO=1`, 새 `stage-demo.mjs`)로 띄웠다. PostgreSQL 18·Valkey 8.1 컨테이너에 데모 덧붙임의 Kafka(`apache/kafka:3.9.2`)·데모 전용 Valkey 컨테이너를 더했다(Docker 자리 `docker`, 잠금 태그 `wave-console-F-03-7-demo-impl`, 컨테이너 이름 `gate-f034-*`). identity-svc·core-svc·bundle 넷은 `PEAKET_ENV=local`, **ops-svc만 `PEAKET_ENV=demo`**(명시 평문 Kafka `PEAKET_KAFKA_AUTH=plaintext`, ADR-0425)로 실제 `dist/main.js`를 띄웠다.
- 빌드: 서비스는 `pnpm exec turbo run build --filter=@peaket/core-svc --filter=@peaket/ops-svc --filter=@peaket/identity-svc --filter=@peaket/bundle`(플랫폼 포함 14개). 콘솔은 **데모 빌드** `PEAKET_CONSOLE_DEMO=1 PEAKET_OPS_API_ORIGIN=http://localhost:4280`. 끝나고 운영 빌드(`PEAKET_CONSOLE_DEMO` 없이)로 되돌린 뒤 회귀를 돌렸다.
- 엔진: Chromium·Firefox(Playwright 1.64.1의 판, `PEAKET_FIREFOX` 없이). 메모리 여유는 시작 전 약 7.0GiB(`Win32_OperatingSystem` FreePhysicalMemory)라 두 엔진을 한 번에 돌렸다.
- 계정: 무대가 만든 `commander`·`operator`·`viewer`(commander는 한 명). 비밀번호·TOTP 시드·패스키 개인키는 이 문서에 싣지 않는다.
- 결과: **①② 통과(Chromium·Firefox), ③ 실패(두 엔진, 시험 선택자 결함 — 시험 이의 TI-01)**. 4 통과·2 실패. ③의 실패는 서버·화면 동작이 아니라 시험 도우미 `badge`가 이상 건 줄의 배지 묶음 `<span class="row">`까지 잡아 생긴 엄격 모드 위반이다(§4). 선택자만 `span.badge`로 좁힌 일회용 사본으로 같은 무대를 다시 돌리면 6/6 통과했다(저장소에 남기지 않음, 통과로 세지 않는다).

## 1. 무대 실행

```bash
# 저장소 뿌리
pnpm exec turbo run build --filter=@peaket/core-svc --filter=@peaket/ops-svc --filter=@peaket/identity-svc --filter=@peaket/bundle
PEAKET_CONSOLE_DEMO=1 PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build

# tools/web-checks — 데모 무대(설정이 PEAKET_CONSOLE_STAGE_CORE=1·PEAKET_CONSOLE_STAGE_DEMO=1을 얹는다)
PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=wave-console-F-03-7-demo-impl pnpm run console-demo

# 운영 빌드로 되돌린 뒤 회귀
PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build
PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=wave-console-F-03-7-demo-impl pnpm run console-commands
PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=wave-console-F-03-7-demo-impl pnpm run console-close -- --grep "T2-13"
```

- `console-demo` 한 번: 6개 가운데 4 통과·2 실패, 3.2분(무대 시작 포함). 데모 Kafka와 토픽 다섯(`control.settings`·`control.sessions-terminated`·`ops.command-events`·`support.cases-requested`·`audit.data-accessed`)이 먼저 섰고, ops-svc가 `PEAKET_ENV=demo`로 제어 토픽 둘을 다 읽어 `/ready` 200이 된 뒤 '무대 준비 완료'였다. 무대 시작부터 준비까지 1분 남짓이다.
- 회귀 `console-commands`(core·데모 끔): **5/5 통과**(4.3분). 플래그를 끈 무대가 그대로다.
- 회귀 `console-close`: `pnpm run … -- --grep`의 `--grep`이 Playwright에 닿지 않아 설정 전체가 돌았다. **24 통과·4 건너뜀**(Chromium 14/14, Firefox 10 통과·4 건너뜀은 패스키 가상 인증기가 Chromium만이라 앞 묶음과 같다), 5.6분. 그 안의 **T2-13(운영 설정 본인 이상 건 종결 막힘)은 Chromium·Firefox 모두 통과**다. core를 켠 운영 설정 무대에 데모 값이 섞이지 않는다.
- Docker 잠금은 23:46:22에 잡고 00:03:55에 놓았다. Playwright가 Windows에서 무대를 강제로 끝내 정리 처리기가 돌지 않아, 실행마다 남은 `gate-f034-*` 컨테이너(데모 Kafka·데모 Valkey 포함)를 손으로 `docker rm -f -v`했다. 다음 실행의 시작 지우기(`removeStaleContainers`)도 같은 접두사로 지운다. 끝에 남은 `gate-f034-*`는 없다.

## 2. 데모 ops-svc 시작 값

무대가 ops-svc에 더한 이름만 적는다(값은 실행마다 만들고 적지 않는다). 계획 §3 표에서 더 나온 값은 없다.

| 이름 | 무대가 준 것 |
| --- | --- |
| `PEAKET_ENV` | `demo`(데모 판정과 감사 기록의 데모 표시가 이 값 하나로 갈린다) |
| `NODE_ENV` | `development`(무대 프로세스 값을 덮는다) |
| `PEAKET_KAFKA_BROKERS`·`PEAKET_KAFKA_AUTH` | 무대 Kafka 주소, `plaintext` |
| `PEAKET_REAUTH_REDIS_URL`·`PEAKET_TENANT_REDIS_URL` | 데모 전용 Valkey(받는 쪽 넷의 Valkey와 나누지 않음) |
| `PEAKET_PARTNER_DATABASE_URL` | ops DB 로그인 사용자 `ops_partner_login`(그룹 역할 `ops_partner`, 특권·표 소유자 아님 — ops-svc 시작 검사 통과) |
| `PEAKET_POD`·`HOSTNAME` | `gate-f037-ops-demo` |
| `PEAKET_CORE_HTTP_URL`·`PEAKET_CORE_GRPC_URL`·`PEAKET_INTERNAL_TOKEN` | core 켜기가 주는 값 그대로 |
| 그 밖(`PEAKET_INTERNAL_GRPC_TOKEN`·`PEAKET_LOG_PSEUDONYM_KEY`·제어 gRPC 받는 쪽 넷·`PEAKET_IDENTITY_JWKS_URL`) | 지금 무대 값 그대로 |

## 3. 픽스처 방법

서비스 코드에 시험용 분기를 넣지 않았다. 본인이 대상인 이상 건은 생성 REST가 없어(하루 탐지 작업이 만든다) 시험이 무대 PostgreSQL `ops` DB의 `access_review`·`access_finding`에 `psql`로 넣었다. 대상이 commander 본인인 건과 남인 건(대조) 둘이고, 엔진마다 다른 규칙으로 유일 색인을 나눈다. 효과는 `access_finding.self_review_demo`·`closed_by`와 `audit_chain.record_json`(`ACCESS_FINDING_RESOLVED`)으로 읽었다. 서버 API를 가로채지 않았다.

## 4. 누른 흐름과 엔진별 결과

| 시험 | 누른 것 | Chromium | Firefox |
| --- | --- | --- | --- |
| T2-15 ① 본인 이상 건 종결 200 | 무대 `demo = { enabled: true, ready: true, opsEnv: 'demo' }`·core 준비 확인 → commander 로그인 → 점검 상세 머리 '데모 환경', 본인 카드 '본인'·데모 안내 글·[자기 점검(시연)으로 종결] 켜짐 → 사유를 적고 누름 → 종결 POST 한 번, 200, 응답 `selfReviewDemo: true`, DB `self_review_demo = true`·`closed_by` = commander | 통과 | 통과 |
| T2-15 ② 남는 기록 | 문서를 다시 열어도 본인 카드에 '종결'·'자기 점검(시연)', 감사 `ACCESS_FINDING_RESOLVED` 정확히 1건에 `payload.selfReviewDemo = true`·`payload.demo = true` | 통과 | 통과 |
| T2-15 ③ 대조(남이 대상) | 남의 카드에서 '열림' 배지를 찾는 첫 단언에서 엄격 모드 위반(아래)으로 멈춤 | **실패** | **실패** |

- **③ 실패의 까닭(시험 이의 TI-01, Fix-By: test)**: 시험 도우미 `badge(scope, text)`(`self-review-demo.spec.mjs` 41행)는 글이 정확히 `text`인 **모든 `span`**을 찾는다. 이상 건 줄의 배지는 묶음 `<span class="row">` 안에 있고(`AccessReviewPanel.tsx` 123~128행), 남이 대상인 열린 건은 묶음 안에 '열림' 배지 하나뿐이라 묶음의 글도 정확히 '열림'이다. 그래서 묶음과 배지 두 요소가 잡혀 `toBeVisible`이 엄격 모드 위반으로 실패한다. 본인 카드는 묶음 글이 '열림본인'이라 겹치지 않아 ①은 통과했다. 종결 뒤의 '종결' 배지도 사후조치 배지가 없으면 같은 꼴로 겹칠 수 있다.
- **덧확인(저장소에 남기지 않음, 통과로 세지 않음)**: `badge`를 `span.badge`로만 바꾸고 갈무리 자리를 작업 폴더 밖으로 돌린 일회용 사본을 같은 설정으로 돌렸다 → **Chromium 3/3·Firefox 3/3 통과**(2.2분). ③의 본뜻(남의 건은 본인 배지·시연 단추 없음, 보통 종결 200·`selfReviewDemo: false`, DB `self_review_demo = false`, '자기 점검(시연)' 배지 없음, 본인 건 배지는 그대로, 감사 `selfReviewDemo: false`·`demo: true`, 콘솔 오류 0)은 실제 서버에서 그대로 선다. 사본과 그 결과 폴더는 지웠다.
- 콘솔 오류: 통과한 시험은 모두 오류 0 단언을 지났다.
- 시험 리뷰 TR-01(상세를 고른 직후 콘솔이 한 번 더 그려져 선택이 풀리는 현상)은 이번 실행에서 시험이 `onReview`로 감싸 지났다. 제품 쪽은 이 묶음 밖이다.

### 갈무리

- `scr032-access-self-demo-before-chromium.png`·`-firefox.png`: 종결 전 데모 배지·본인 카드 안내 글·[자기 점검(시연)으로 종결]
- `scr032-access-self-demo-chromium.png`·`-firefox.png`: 종결 뒤 본인 줄의 '종결'·'자기 점검(시연)'

## 5. 남은 것(통과로 적지 않는다)

- **T2-15 ③**: 시험 이의 TI-01을 시험 담당이 고친 뒤 다시 돌려야 한다(위 덧확인은 증거일 뿐 통과가 아니다). → 닫힘: 고친 시험으로 시험 3차 실행(00:46)과 아래 구현 결과 2차가 6/6 통과를 보았다.
- **설치한 Firefox(BiDi)의 ① 실패**: 아래 구현 결과 2차. `PEAKET_FIREFOX=system`에서는 사유 칸 입력이 화면 상태에 들어가지 않아 ①이 실패한다(세 번 같음). Playwright 판 Firefox로는 통과한다.
- **점검 보고 요약**(C-T60 통과 기준의 한 몫): 만들거나 보여 주는 길이 제품에 없다(감독 결정 D-3, T1, 맡을 행 없음).
- **로컬 kind 데모 오버레이**: ops-svc를 `PEAKET_ENV=local`로 띄워(BAT-087) 이 흐름을 보일 수 없다(감독 결정 D-2 참고, 정리 목록 후보).
- **FE-T21·데모 막대**: 운영 묶음에 데모 빌드 값이 섞이지 않게 막는 검사는 BAT-375 몫이다.
- 데모 모드는 ops-svc 하나뿐이라 다른 서비스 감사 기록의 데모 표시는 보지 않았다.

## 시험·검사

- 플랫폼: `pnpm --filter @peaket/platform test` 77 파일·895 통과(ST-T14 ④ 포함), typecheck·build 통과.
- 무대 코드: `node --check`(stage.mjs·stage-demo.mjs) 통과, `pnpm exec eslint`(바뀐 경로) 통과.
- 문서·장부: `python -I -X utf8 tools/doc-check/check_all.py` 오류 0, `node tools/ci/ledger.mjs --batch F-03-7 --require` 통과.

## 구현 결과 2차(2026-12-05 01:29~01:48, 구현 담당 `claude-console-F-03-7-demo-impl`, 기준 `9e3d2eed7` + 이 차례 고침)

- Docker 잠금 `wave-console-F-03-7-demo-impl`(01:29 잡음 → 01:45 놓음, 01:45 다시 잡음 → 01:48 놓음). 시작 때 여유 메모리 약 6.5GiB(5분 간격으로 6GiB 넘기를 기다림, 01:09 3.9GiB → 01:29 6.5GiB).
- **kind D-T54 ②(평문 Kafka 입장 거부)**: 전용 클러스터 `wc-kyv`를 `deploy/local/kind.yaml`로 클러스터만 만들고 `PEAKET_CLUSTER=wc-kyv node tools/local/cluster.mjs kyverno --env demo`(데모 정책 넷 Audit)를 올린 뒤 `PEAKET_CLUSTER=wc-kyv node --test --test-timeout=900000 --test-name-pattern=D-T54 tools/local/e2e/kyverno.e2e.mjs` → **1 통과·실패 0**(37초). 데모 정책 단언, (라) 데모 파드 입장, (가) 본 컨테이너 평문 거부, (나) 초기 컨테이너 평문 거부, (다) `msk-iam`·변수 없음·env 칸 없는 초기 컨테이너 입장 모두 지났다. 클러스터를 지웠다. `lane4-demo`는 건드리지 않았다.
- **T2-15(무대)**: 서비스 빌드(turbo 14 작업, 모두 캐시) → 데모 콘솔 빌드 → `pnpm run console-demo`.
  - `PEAKET_FIREFOX=system`(설치한 Firefox 160을 BiDi로 띄움)으로 세 번 돌렸다: Chromium ①②③ 통과(두 번), **Firefox ①이 세 번 모두 같은 자리에서 실패**하고 ②③은 serial이라 돌지 않았다(두 엔진 3 통과·1 실패·2 안 돎, Firefox만 1 실패·2 안 돎). 실패 꼴: 사유 칸 `fill` 뒤 [자기 점검(시연)으로 종결]을 눌렀으나 화면이 '확인한 사유(소명)를 적어 주세요'를 띄우고 종결 POST가 나가지 않아 `waitForResponse` 30초 한도를 넘었다(trace: fill과 click이 한 번씩, 다시 그리기·선택 풀림 없음). 사유 칸은 React 상태로 다루는 입력이다(`AccessReviewPanel.tsx` 81·137행). BiDi로 몬 Firefox에서 `fill`이 그 상태를 바꾸지 못한 것으로 보인다(까닭은 가리지 않음).
  - 같은 무대·같은 빌드에서 `PEAKET_FIREFOX` 없이(Playwright 판 Firefox, 구현 결과 1차와 같은 방식) 돌리면 **6 통과(Chromium ①②③·Firefox ①②③), 실패 0**(1.8분). 그래서 실패는 이 차례의 고침(정책·문서·무대 설명 글)과 상관없고, 엔진을 띄우는 방식에 매여 있다. 기준 `7d4261c38` 이후 콘솔·서비스·시험 코드는 바뀌지 않았다(바뀐 것은 정책 시험·계획뿐).
  - 이 묶음 그림 넷(`scr032-access-self-demo-{before-,}{chromium,firefox}.png`)을 무대가 다시 찍었다(마지막 6/6 실행). 앞 묶음 그림은 바뀌지 않았다.
- **무대 정리 확인**: 실행마다 끝난 뒤 `gate-f034-pg-<pid>`·`gate-f034-redis-<pid>`·`gate-f034-kafka-demo-<pid>`·`gate-f034-redis-demo-<pid>` 넷이 남았다(Windows에서 Playwright가 무대를 강제로 끝냄, 시험 담당이 본 것과 같다). 다음 무대 시작은 같은 접두사로 넷을 모두 지우고 새로 띄웠다(데모 컨테이너도 덮는다, 실행 1의 `-106244` 넷이 실행 2 시작 때 사라짐). README '데모 무대' 컨테이너 줄을 사실대로 고쳤고 끝에 손으로 `docker rm -f -v`로 지웠다. 콘솔은 운영 빌드로 되돌렸다(끝 코드 0).

# 브라우저 확인: F-03-7-close 법정 조치 쓰기·명령 7 모의·한 글자 단축키(실제 무대, core 켬)

- 날짜: 2026-12-04(KST)
- 계획: `docs/review/plans/F-03-7-close.md` §4·§5·§7. 시험은 고정된 것(커밋 `2a93fa163`, 시험 리뷰 `1bf3fc3ad`)을 그대로 돌렸다.
- 무대: `tools/web-checks/console-commands/stage.mjs`의 실제 프로세스 무대. PostgreSQL 18·Valkey 8.1 컨테이너(Docker 자리 `docker`, 잠금 태그 `wave-console-F-03-7-impl`, 컨테이너 이름 `gate-f034-*`), identity-svc·ops-svc·core-svc 실제 `dist/main.js`, bundle의 queue·admission·purchase·payment. 콘솔은 운영 빌드를 미리보기 서버로 서빙했다(`http://localhost:4280`, 무대 제어 `http://localhost:4281`). WebKit만 같은 무대를 HTTPS로 띄웠다.
- 빌드: 저장소 뿌리에서 `pnpm exec turbo run build --filter=@peaket/core-svc --filter=@peaket/ops-svc --filter=@peaket/identity-svc --filter=@peaket/bundle`, 콘솔은 `PEAKET_OPS_API_ORIGIN=http://localhost:4280`(WebKit은 `https://localhost:4280`)으로 운영 빌드. `PEAKET_CONSOLE_DEMO`는 주지 않았다(운영 빌드, 데모 값 꺼짐).
- 엔진: Chromium 156.0.8078.4, Firefox 157.0(Playwright 판), WebKit 27.2. Playwright 1.64.1.
- 계정: 무대가 만든 `commander`·`operator`·`viewer`. 비밀번호·TOTP 시드·패스키 개인키는 이 문서에 싣지 않는다.
- 결과: Chromium·Firefox는 **통과**(Chromium 14/14, Firefox 10 통과·4 건너뜀). WebKit은 시험 이의를 고친 시험(`2c9c16155`)으로 다시 돌려 **9/9 통과**(1·2차는 8/9·7/9, 실패는 모두 끝의 콘솔 오류 단언이었다, 아래 §3). 실제 무대에서 처음 드러난 제품 결함은 없었다. 계획이 미리 찾은 결함 둘(본인 승인 403 글, 데모 값 고정)은 이번 구현으로 고쳤고 T2-12·T28·T29가 확인했다.

## 1. 무대 실행

```bash
# 저장소 뿌리
pnpm exec turbo run build --filter=@peaket/core-svc --filter=@peaket/ops-svc --filter=@peaket/identity-svc --filter=@peaket/bundle
PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build

# tools/web-checks — core 켠 무대(설정이 PEAKET_CONSOLE_STAGE_CORE=1을 얹는다)
PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=wave-console-F-03-7-impl pnpm run console-close

# Firefox만 Playwright 판으로 다시(첫 실행은 PEAKET_FIREFOX=system이었다, §3 '첫 실행의 Firefox 실패')
PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=wave-console-F-03-7-impl pnpm exec playwright test -c playwright.console-close.config.mjs --project=firefox

# 회귀 — core 끈 무대를 손으로 띄워 두고 두 설정이 재사용
PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=wave-console-F-03-7-impl node console-commands/stage.mjs
pnpm run console-commands
pnpm run console-audit

# WebKit — 저장소 뿌리에서 PEAKET_OPS_API_ORIGIN=https://localhost:4280으로 다시 빌드한 뒤(README 'HTTPS 무대', PFX는 이 작업 폴더 .cache/peaket-tools)
PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=wave-console-F-03-7-impl PEAKET_CONSOLE_COMMANDS_HTTPS=1 pnpm run console-webkit
```

- 첫 `console-close`(Chromium·Firefox 한 번에): 22 통과·1 실패·4 건너뜀·1 실행 안 됨(7.4분). 실패와 실행 안 됨은 Firefox T2-8·T2-9이고 까닭은 §3. Docker 잠금은 16:04:58~16:37:55에 잡았고, 끝난 뒤 무대 컨테이너(`gate-f034-*`)를 `docker rm -f -v`로 지웠다(Playwright가 Windows에서 무대를 끝내면 무대의 정리가 돌지 않아 손으로 지웠다).

- core 켠 무대의 준비 시간: 무대 시작부터 '무대 준비 완료'까지 약 75초(core DB·마이그레이션·역할 로그인·core-svc 포함). `webServer.timeout` 600초 안이다.
- 무대 코드(`stage.mjs`)는 이번에 바꾸지 않았다. 앞 묶음 F-03-5-close가 이미 core를 켜면 ops-svc에 `PEAKET_CORE_HTTP_URL`·`PEAKET_CORE_GRPC_URL`과 core-svc와 같은 `PEAKET_INTERNAL_TOKEN`을 준다(`opsEnvOf`, `POST /stage/ops/restart`도 같은 함수). 계획 §4.2의 '이미 있으면 README만 고친다'에 해당한다.

## 2. 픽스처 방법

서비스 코드에 시험용 분기를 넣지 않았다. 픽스처는 시험 파일 안에서만 만들고, 무대 DB는 실행마다 버려진다.

| 시험 | 픽스처 | 방법 |
| --- | --- | --- |
| T2-8·T2-9 | core 후기 한 건과 그 후기를 가리키는 통보 | 후기는 생성 REST가 팬 관람 자격을 요구해 무대에서 만들 수 없어 `core` DB `review`에 `psql`로(마이그레이션 스키마대로, `VISIBLE`) 넣었다. 통보는 operator 실제 `POST /v1/ops/compliance/notices`. 효과는 core `review.status`·`takedown_action(reason, restored_at)`으로 읽었다 |
| T2-10~T2-12 | 자료 요청서 | operator(T2-10)·commander(T2-12)의 실제 `POST /v1/ops/compliance/data-requests`(점검표 넷 참, 신고기관 자료) |
| T2-13 | 접속기록 본인 이상 건 | 생성 REST가 없어 `ops` DB `access_review`·`access_finding`에 `psql`로. 대상 계정이 commander 본인인 건 하나와 남이 대상인 건 하나(양성 대조). 엔진마다 다른 규칙으로 유일 색인을 나눈다 |
| T2-14 | 승인된 공지 템플릿 | operator 실제 `POST /v1/ops/notice-templates` 뒤 commander가 공지 관리 화면에서 패스키 재인증(act `APPROVAL`)으로 승인 |
| FE-T18 ⑦ | 리플레이 사건 둘 | commander의 실제 명령 1과 체크포인트 REST |

## 3. 누른 흐름과 엔진별 결과

`console-close`(core 켬, HTTP):

| 시험 | 누른 것 | Chromium | Firefox |
| --- | --- | --- | --- |
| T2-8 통보 노출 차단 | operator가 통보 상세에서 사유를 적고 [노출 차단] → 200, 배지 '노출 차단', 통보 `TAKEN_DOWN`, core 후기 `HIDDEN`·가림 기록 `NOTICE` | 통과 | 통과(아래 '첫 실행의 Firefox 실패') |
| T2-9 통보 철회로 복원 | 같은 통보에 [통보 철회로 복원하기] → 200, 배지 '철회', 통보 `WITHDRAWN`, core 후기 `VISIBLE`·`restored_at` 채워짐 | 통과 | 통과 |
| T2-10 추출 요청 | operator가 '예매 내역'만 골라 [추출 요청] → `AUTHORITY_DATA` 재인증(비밀번호·TOTP·패스키) → 202, 토큰 머리는 그 요청 하나에만, '승인 대기 남은 시간', 서버 `PENDING_APPROVAL`·`requesterRole operator`, 행 수 칸 없음 | 통과 | 건너뜀(패스키 가상 인증기는 Chromium만) |
| T2-11 commander 승인 | 다른 계정(commander)이 [승인] → 재인증 → 200, 배지 '승인됨', 서버 `APPROVED`·결정 한 줄, [제출 기록] 막힘과 까닭 | 통과 | 건너뜀(같은 까닭) |
| T2-12 본인 승인 막힘 글 | commander가 직접 요청한 건을 같은 계정으로 [승인] → 재인증 → 서버 403 `data-request-self-approval`, 화면 '요청한 분은 승인할 수 없습니다…', 서버 원문 없음, '승인 대기' 그대로 | 통과 | 건너뜀(같은 까닭) |
| T2-13 본인 이상 건 종결 막힘 | commander가 본인 이상 건을 열면 '본인' 배지·이유 글·[이상 건 종결] 막힘, 남이 대상인 건은 켜짐, 종결 요청 0, 직접 보내면 403 `access-finding-self-resolution`, DB 그대로, '자기 점검(시연)' 없음 | 통과 | 통과 |
| T2-14 명령 7 dry-run | 승인 템플릿을 고르면 `POST /v1/ops/command-dry-runs` 200(`version 1`·`approvalMode ONE`), '1인 실행입니다' 미리보기, 문제 글 0, 명령 접수 POST 0 | 통과 | 건너뜀(템플릿 승인에 패스키 재인증) |
| FE-T18 2.1.4 ①~⑦ | 처음 꺼짐, `/me` 스위치로 켜고 저장·새로 읽어도 켜짐, Esc 초점 되돌림, 입력 칸·선택 상자·편집 영역(글 상자·`contenteditable`) 초점에서 동작 0, 다시 끔, 리플레이 Space는 플레이어 초점에서만 | 7/7 통과 | 7/7 통과 |

- 합계: Chromium 14/14 통과. Firefox 10 통과·4 건너뜀(Playwright 판 Firefox로 다시 돌린 결과, 1.9분).
- 콘솔 오류: 모든 시험이 오류 0을 단언하고 통과했다(시험이 일부러 낸 403·재인증 다시 하기의 자원 실패 보고만 경로·상태로 뺀다).
- **첫 실행의 Firefox 실패(시험 도구, 제품 결함 아님)**: 첫 `console-close`는 `PEAKET_FIREFOX=system`(설치한 정식 Firefox 160.0, WebDriver BiDi)으로 돌렸고 Firefox T2-8이 두 번 모두 실패했다(통보 차단 POST가 나가지 않아 30초 기다림 끝, 화면 문제 글 '사유는 1~2,000자입니다', T2-9는 serial이라 건너뜀). 까닭: BiDi 조종의 `fill`이 글 상자 값을 요소의 `value` 속성으로 바로 넣어, React가 값 변화를 놓치고 `onChange`를 부르지 않는다. 화면 상태의 사유가 빈 채로 [노출 차단]이 눌렸다. 이 PC에서 같은 글을 두 판에 넣는 일회용 탐침으로 확인했다: Playwright 판 Firefox 157.0은 React식 값 추적이 변화를 보고, 정식 Firefox(BiDi)는 보지 못했다. 이 PC의 Playwright 판 Firefox는 지금 뜨므로 `PEAKET_FIREFOX` 없이 Firefox 프로젝트를 다시 돌려 위 표의 결과를 얻었다. 사람이 글자를 치는 실제 입력과는 상관없다(같은 BiDi 실행에서 키 입력으로 넣는 FE-T18 ③·⑤는 통과).

`console-webkit`(HTTPS 무대, core 끔):

| 시험 | 1차(16:28) | 2차(16:33) | 3차(16:52, 시험 `2c9c16155`) |
| --- | --- | --- | --- |
| F-03-7 T4-1·T4-2 `webkit-https` | 통과·통과 | 통과·통과 | 통과·통과 |
| FE-T18 2.1.4 ① 처음 꺼짐 | 통과 | 통과 | 통과 |
| FE-T18 2.1.4 ② `/me`로 켬·저장·Esc 초점 | **실패**(콘솔 오류 단언) | **실패**(같은 까닭) | 통과 |
| FE-T18 2.1.4 ③ 입력 칸 | 통과 | 통과 | 통과 |
| FE-T18 2.1.4 ④ 선택 상자 | 통과 | **실패**(같은 까닭) | 통과 |
| FE-T18 2.1.4 ⑤ 편집 영역 | 통과 | 통과 | 통과 |
| FE-T18 2.1.4 ⑥ 다시 끔 | 통과 | 통과 | 통과 |
| FE-T18 2.1.4 ⑦ 리플레이 Space | 통과 | 통과 | 통과 |

- 합계: 1차 8/9, 2차 7/9, **3차 9/9**(각 3.9분·3.6분·3.5분, HTTPS 무대 core 끔). 알려진 `style-src-attr` 보고는 시험이 따로 셌다(매번 7건·3건, 스타일은 적용됨).
- 3차는 시험 담당이 아래 이의를 받아 고친 `keyboard.spec.mjs`(이동 전에 새 문서의 경보 목록 요청이 끝나기를 기다린다, 오류 거르기는 더하지 않음)로 돌렸다. 같은 잠금 안에서 바뀐 도우미가 쓰이는 Chromium·Firefox(Playwright 판 157)도 `console-close`의 FE-T18만 다시 돌려 **14/14 통과**(Chromium 7·Firefox 7, 2.0분, core 켠 HTTP 무대).
- **시험 이의(WebKit, 제품 결함 아님)**: 실패한 ②·④는 모두 시험 끝의 `expectNoConsoleErrors`(`keyboard.spec.mjs:184`·`:220`)에서 났고, 그 앞의 단축키 동작 단언(대화상자 수, 켜짐·꺼짐 글, 저장 뒤 스위치, Esc 뒤 초점)은 모두 지났다. 잡힌 오류는 하나뿐이다: `pageerror: … /v1/ops/alerts due to access control checks.`. 흔적(trace)으로 보면, 화면을 열 때마다 콘솔이 부르는 경보 목록 요청(`GET /v1/ops/alerts`, `shared/api/live/connection.ts` `resyncAlerts`)이 끝나기 전에 시험이 `page.reload()`·`page.goto()`로 옮기면 WebKit이 그 요청을 '취소'(`Load request cancelled`)하고 'Fetch API cannot load … due to access control checks.'를 오류로 남긴다. Playwright는 WebKit의 이 오류 기록을 `pageerror`로 넘긴다. 콘솔 코드는 그 실패를 `try/catch`로 받아 삼키고(화면에 아무것도 보이지 않는다), Chromium·Firefox는 같은 흐름에서 오류를 남기지 않는다. 그래서 시험 쪽에서 WebKit의 '시험이 옮겨 가며 취소한 요청' 보고를 `style-src-attr`처럼 따로 세거나, 옮기기 전에 그 화면의 첫 요청이 끝나기를 기다려야 한다(Fix-By: test). 시험 파일은 고치지 않았다. → 시험 담당이 고쳤고(`2c9c16155`, 리뷰 고정) 3차에서 통과했다.

회귀(core 끈 무대, HTTP):

| 명령 | 결과 |
| --- | --- |
| `console-commands`(Chromium) | 5/5 통과(3.5분) |
| `console-audit`(Chromium·Firefox) | 10/10 통과(47초) |
| `console-webkit`의 기존 `webkit-https` 둘 | 두 번 모두 2/2 통과(위 표) |

### 민감도(시험 리뷰 TR-01)

- T2-8·T2-9는 처음 실제 무대에서 통과했다(기준 트리에서도 무대가 이미 내부 토큰을 넘겨 통과했을 것이다. 기준 트리 무대 실행은 Docker 멈춤으로 하지 못했다).
- core를 끈 무대(같은 운영 빌드, `PEAKET_CONSOLE_STAGE_CORE` 없음)에서 operator로 실제 로그인해 통보를 만들고 차단을 부르면 **503 `compliance-core-unavailable`**이었다(일회용 탐침, 저장소에 남기지 않음). 같은 무대에서 T2-8을 돌리면 첫 단언 '`core를 켠 무대가 아니다 — PEAKET_CONSOLE_STAGE_CORE=1`'로 실패한다. 이 503은 T2-8의 `res.status() === 200`과 core DB 단언(`HIDDEN`, 가림 기록)이 막는 경로다.

## 4. 화면 결함과 최소 수정

1. **요청자 본인 승인 403의 화면 글**(C-T59 ②, 계획 §2 ②): 서버가 403 `data-request-self-approval`로 막을 때 화면이 일반 글 '이 작업을 할 권한이 없습니다'를 보였다. `pages/compliance/model/compliance.ts`의 `complianceProblemMessage`가 그 문제 종류에 미리 막힘 까닭과 같은 글('요청한 분은 승인할 수 없습니다. 다른 commander가 승인합니다')을 내게 했다(두 자리가 한 상수를 쓴다). 서버 `title`·`detail`은 싣지 않는다. T28·T2-12가 확인했다.
2. **법정 조치 화면의 데모 값 고정**(C-T60 화면 몫, 계획 §2 ②'): `ConnectedPage.tsx`의 `const demo = false`를 데모 빌드 값 읽기 `isDemoBuild()`(새 `shared/lib/demo-build.ts`)로 바꿨다. webpack `DefinePlugin`에 `__CONSOLE_DEMO__`를 더했고 `PEAKET_CONSOLE_DEMO`가 정확히 `'1'`일 때만 참이다(`global.d.ts` 선언). 운영 빌드와 데모 빌드를 한 번씩 만들어 견줬다: 바뀐 덩어리는 `main`(덩어리 이름표)과 법정 조치 화면 덩어리(`scr-032`) 둘뿐이고, 법정 조치 덩어리의 데모 값이 데모 빌드는 `!0`(참), 운영 빌드는 `!1`(거짓)으로 묶였다. T29 ①~④가 확인했다.

실제 무대로 새로 드러난 제품 결함은 없다. 서비스 쪽 결함도 찾지 못했다.

## 5. 남은 것(실패·미확인을 통과로 적지 않는다)

- **데모 무대 자기 점검 성공 흐름**(계획 §10 1): `PEAKET_ENV=demo` ops-svc에서 본인 종결 200과 '자기 점검(시연)' 표시는 하지 않았다. 이번 무대는 운영 설정이라 T2-13이 막힘만 본다. 화면 쪽 데모 빌드 값(T1)은 끝났다.
- **자료 추출 원천**(계획 §10 2): `AuthorityExtractor`·`AuthorityDataCounter`가 닫힌 기본값이라 승인 뒤 '승인됨'에 머문다. EXTRACTED·제출 파일·제출 기록, C-T59 ⑤ 끝·⑥은 확인하지 않았다.
- **데모 빌드 값의 운영 차단**(BAT-375·FE-T21): 운영 묶음 검사가 데모 값이 켜진 묶음을 막는 것은 하지 않았다. 이번에는 값이 없으면 꺼짐(T29 ①·③)과 두 빌드 비교까지다.
- **본인 승인 미리 막기의 계약 빈칸**(계획 §10 4): 자료 요청 상세에 요청자 본인 여부 칸이 없어 본인은 재인증까지 한 뒤 서버 403으로 막힌다. 이번에는 그 글만 바로잡았다.
- **조치 결과서 문서**: 무대에 파일 저장소가 없어 차단·철회 뒤 결과서는 만들어지지 않는다(확인하지 않음).
- **정식 Firefox(BiDi) 조종의 `fill`**: React 글 상자에 값을 넣지 못한다(위 §3). 이 PC에서 Playwright 판 Firefox가 다시 뜨므로 `PEAKET_FIREFOX=system`은 필요할 때만 쓰고, 그때는 글 입력 시험의 실패를 이 까닭으로 먼저 가른다.
- 관제 CSP `style-src-attr` 보고(WebKit), `/me` 패스키 줄, 화면 낭독기(NVDA·VoiceOver, 사람 몫), CloudFront HTTPS(미실행 T4)는 이번 범위 밖이다.

## 스크린샷

시험이 오류를 센 뒤에 찍은 것만 둔다.

| 파일 | 화면 |
| --- | --- |
| `scr032-compliance-takedown-chromium.png`·`-firefox.png` | 노출 차단 뒤 통보 상세 |
| `scr032-compliance-withdrawn-chromium.png`·`-firefox.png` | 철회 복원 뒤 통보 상세 |
| `scr032-compliance-extraction-chromium.png` | 추출 요청 뒤 '승인 대기' |
| `scr032-compliance-self-approval-chromium.png` | 본인 승인 403 글 |
| `scr032-access-self-chromium.png`·`-firefox.png` | 본인 이상 건 막힘 |
| `scr030-command7-dry-run-chromium.png` | 명령 7 dry-run 미리보기 |
| `fe-t18-shortcuts-chromium.png`·`-firefox.png`·`-webkit.png` | 단축키 안내(켜짐). 3차 실행(시험 `2c9c16155`)이 찍었다 |

## 시험·검사

- 콘솔: `pnpm --filter @peaket/console-host typecheck` 통과, `pnpm --filter @peaket/console-host test` 678/678 통과(T28 둘·T29 넷 포함), `pnpm exec eslint`(바뀐 경로) 통과.
- 빌드: 운영 빌드(`PEAKET_CONSOLE_DEMO` 없음)·데모 빌드(`PEAKET_CONSOLE_DEMO=1`) 모두 성공.
- 문서: `python -I -X utf8 tools/doc-check/check_all.py` 오류 0.

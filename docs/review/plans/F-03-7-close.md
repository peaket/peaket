# 작업 계획: F-03-7-close — 관제 콘솔 법정 조치·명령 7·한 글자 단축키의 남은 T2 몫을 실제 무대에서 닫기

- **무엇**: `docs/BUILD_ORDER.md` 기능 표 F-03-7 행(71행)과 단계 줄 OPS-390·OPS-400(716·717행) 꼬리 '목표 안 남은 것(ADR-0418)'의 T2 몫을 끝내는 작업 목록이다. 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다. 정본 값은 옮겨 적지 않고 자리만 가리킨다.
- **쉬운 말**: 관제 콘솔의 법정 조치 화면(SCR-032)과 명령 화면(SCR-030)은 화면 코드가 이미 있다. 그런데 실제 서버들을 띄운 시험 환경(아래 '무대')에 core-svc가 없어서 게시물 노출 차단·철회는 늘 503이었고, 수사기관 자료 추출·승인은 패스키 재확인(재인증: 위험한 일 직전에 비밀번호·인증 앱 코드·패스키로 한 번 더 확인하는 것)이 필요해 눌러 보지 못했다. 명령 7(대기실 공지)은 서버 조립 결함으로 늘 거절됐고(앞 묶음 F-03-5-close가 고친다), 한 글자 단축키(`?`)는 모델 시험뿐이었다. 이 묶음은 core-svc를 켠 무대(앞 묶음이 붙이는 켜기 값)를 쓰고, 이 네 가지를 실제 서버와 실제 브라우저(Chromium·Firefox·WebKit)로 끝까지 눌러 보는 시험을 먼저 쓴 뒤, 시험을 통과하도록 무대와 제품을 고친다.
- **바탕**: 작업 폴더 `D:/ticketpass/.claude/worktrees/wave-console-f45696`(가지 `claude/wave-console-f45696`), 출발 develop `886d14415`. 같은 갈래의 앞 묶음 F-03-5-close(OPS-410 명령 7 `bannerTemplates` 조립 결함 고침과 공지 화면 T17)를 develop에 합친 뒤 시작한다. 시험 담당은 그 합친 커밋을 기준 트리로 쓴다.
- **묶음 ID와 차례**: 묶음 ID `F-03-7-close`. 코드 묶음이고 시험 먼저다(ADR-0372: 계획 → 시험 → 시험 리뷰 → 리뷰 반영 → 구현 → 기록, `Batch-Order` 꼬리말 없음). 기능 등급은 B라 구현 뒤 리뷰는 없다.
- **정본**: `docs/features/control-tower.md` §3(명령 7)·§9(통보 차단·철회, 자료 추출·제출 승인, 접속기록 점검)·C-T22·C-T24·C-T59·C-T60, ADR-0162(자료 추출 commander 승인·데모 자기 점검), `docs/design/d4` #21(한 글자 단축키), `docs/frontend.md` FE-T18 행, `docs/design/d5-screen-blueprint.md` SCR-030·031·032, `docs/security/asvs/control-tower.md` v5.0.0-3.3.4·8.2.2, ADR-0418 결정 3(T2·D·T4 판별).

## 감독에게

- **[확인] 시작 조건(감독 결정 2026-12-04)**: F-03-5-close가 develop에 합쳐진 뒤 시험 담당이 시작한다. 그 묶음이 `tools/web-checks/console-commands/stage.mjs`에 Docker 자리 환경 값 `PEAKET_STAGE_DOCKER_SLOT`·`PEAKET_STAGE_DOCKER_OWNER`와 core 켜기 `PEAKET_CONSOLE_STAGE_CORE=1`을 넣는다.

1. **F-03-5-close와 겹치는 파일(먼저 합친 쪽을 따른다)**: 그 묶음 계획 `docs/review/plans/F-03-5-close.md`(계획 커밋 `97913db66`, 감독 결정 `38ede3934`)의 이름에 맞췄다. 이 묶음 구현 담당은 F-03-5-close가 합쳐진 트리에서 시작하고, 그 묶음이 이미 한 일은 다시 하지 않는다. 합쳐진 코드가 그 계획과 다르면 합쳐진 코드가 이긴다.
   - `tools/web-checks/console-commands/stage.mjs`: F-03-5-close 계획 §4.5가 무대 확장을 정했다. ① Docker 자리를 환경 값 `PEAKET_STAGE_DOCKER_SLOT`·`PEAKET_STAGE_DOCKER_OWNER`로 바꾸고(이번 갈래는 `docker`·`wave-console`), ② `PEAKET_CONSOLE_STAGE_CORE=1`이면 core DB·core-svc를 띄우고 ops-svc에 `PEAKET_CORE_GRPC_URL`·`PEAKET_CORE_HTTP_URL`을 주며, ③ `/stage/status`에 `core: { enabled, ready }`를 더한다. 이 묶음은 그 켜기 값을 그대로 쓴다. 다만 그 계획은 내부 토큰 `PEAKET_INTERNAL_TOKEN`을 core-svc에 준다고만 적었다. ops-svc의 통보 클라이언트는 같은 이름의 환경 값을 머리 `x-peaket-internal-token`에 실어 보내므로(`services/ops-svc/src/main.ts:134·387`, core 쪽은 틀리면 401), **core를 켰을 때 ops-svc에도 같은 값이 들어가는지**를 이 묶음이 맡는다(§4.2). F-03-5-close가 core-svc를 무대에 붙이지 못하고 끝나면(그 계획 '감독에게' 9의 kind 대안) 이 묶음이 같은 이름으로 붙인다.
   - Docker 자리: 위 ①이 합쳐지기 전에는 `stage.mjs:37-38·147-152`가 `docker-2`·`gate-F-03-4`를 요구해 **시험 담당이 무대를 띄울 수 없다**(실패 확인부터 막힌다). F-03-5-close가 합쳐진 뒤 시작해야 하는 까닭이다.
   - 명령 7 접수: F-03-5-close의 T17 ②가 같은 무대에서 콘솔로 명령 7을 접수해 카드 '적용 확인'과 대기열 공지 칸(`queueNotice.banner`·`bannerCmd`)까지 본다. 그래서 이 묶음은 접수 시험을 다시 만들지 않고, 그 시험이 보지 않는 **dry-run 미리보기**만 더한다(T2-14). 명령 7 '접수'의 증거는 F-03-5 T17 ②를 가리킨다.
   - `tools/web-checks/console-commands/README.md`, `tools/web-checks/package.json`(scripts 줄 추가), `tools/web-checks/playwright.console-*.config.mjs`: 서로 다른 줄을 더하는 정도라 합치기 충돌만 조심한다.
   - `services/ops-svc/src/app.module.ts`: **이 묶음은 고치지 않는다.** 통보 차단·철회에 필요한 core 클라이언트는 `services/ops-svc/src/main.ts:384-390`이 `PEAKET_CORE_HTTP_URL`만 있으면 이미 넘기고, 재인증 검증기는 `app.module.ts:548-550`이 이미 잇는다. 명령 7 조립은 F-03-5-close 몫이다.
2. **데모 자기 점검(ADR-0162 결정 2, C-T60) — 감독 결정 2026-12-04**: D(면접 데모)로 옮기지 않는다. ADR-0418 결정 3으로 보면 막는 것은 콘솔의 데모 값 고정(T1)이고, 로컬 kind에는 Kafka·Redis가 있어 `PEAKET_ENV=demo` 무대도 T2로 할 수 있다는 판단이다. 이 묶음은 아래와 같이 한다.
   - (가) **T2-13**: 운영 설정(`PEAKET_ENV=local` 무대)에서 본인 이상 건 종결이 화면·서버 모두 막히는 것을 실제 무대로 본다.
   - (나) **T1 콘솔 데모 판정 배선을 이 묶음에 넣는다**: `apps/console-host/src/pages/compliance/ui/ConnectedPage.tsx:76`의 `const demo = false`를 데모 빌드 값 읽기로 바꾼다. 원천은 BAT-375(C-T47 ② 데모 막대)가 쓸 데모 빌드 값과 같은 값이고, 그 값이 아직 없어 이 묶음이 이름(`PEAKET_CONSOLE_DEMO=1` → 빌드 정의 `__CONSOLE_DEMO__`)을 처음 정한다. BAT-375는 같은 값을 쓴다(§4.4, 시험 T29). **어림 0.25일이라 넣는다**: 빌드 정의 한 줄·전역 선언 한 줄·읽기 함수 하나·화면 한 줄 교체와 단위 시험 넷뿐이고, 서버·계약·무대는 바뀌지 않는다(같은 꼴의 빌드 값 읽기가 `apps/console-host/src/shared/lib/links.ts:19`에 이미 있다).
   - (다) **데모 무대에서 자기 점검 성공 흐름(T2)은 이 묶음에서 하지 않는다**: 데모 모드 ops-svc가 본인 종결을 200으로 받고 화면·점검 요약에 '자기 점검(시연)'이 보이는 흐름은 남은 몫이다(§10). 감독이 OPS-400 꼬리 '목표 안 남은 것'의 (T1)·(T2)로 기록한다. 그때 필요한 서버 쪽 사실: 본인 종결은 데모 모드에서만 받고(`services/ops-svc/src/modules/compliance/application/access-reviews.ts:60-61`), 데모 모드는 `PEAKET_ENV=demo`뿐이며(`app.module.ts:292-294`, devops §4.3 '데모 환경 표시와 같은 설정값'), 그 ops-svc는 Kafka(`consumers/config.ts:7·18`)·재인증 jti Redis(`reauth-wiring.ts:5-12`)·테넌트 Redis(`main.ts:197`)가 있어야 뜬다. 지금 로컬 kind 데모 값은 ops-svc를 `PEAKET_ENV: local`로 띄운다(`deploy/envs/local/demo/ops-svc.yaml:13`).
   - 데모 빌드 값이 운영 묶음에 들어가지 않게 막는 운영 묶음 검사(FE-T21)는 데모 막대와 함께 BAT-375·FE-T21 몫이다. 이 묶음은 값이 없으면 꺼짐(기본 꺼짐)까지만 본다(T29 ①·③).
3. **자료 추출 원천 — 감독 결정 2026-12-04(추천대로)**: 이 묶음은 패스키 재인증 추출 요청과 commander 승인까지 한다(T2-10·T2-11). 승인 뒤 시스템이 자료를 뽑는 원천(`AuthorityExtractor`)과 뽑힐 행 수를 세는 원천(`AuthorityDataCounter`)은 닫힌 기본값뿐이고(`services/ops-svc/src/modules/compliance/adapters/defaults.ts:23-35`, `compliance.module.ts:87-88`, `main.ts`가 넘기지 않음), 그래서 승인 뒤 상태가 '승인됨(APPROVED)'에 머물고 '제출 파일 만듦(EXTRACTED)'·제출 기록(`application/data-requests.ts:323`)으로 가지 않는다. C-T59 ⑤의 끝(EXTRACTED와 범위 밖 행 0건)·⑥(다른 SHA-256이면 422)은 **'목표 안 남은 것(T1), 맡을 행 없음 — 감독 정리 목록'**으로 남긴다(§10). T2-11은 승인 뒤 제출 기록 단추가 까닭 글과 함께 막혀 있는지만 본다.
4. **계약 빈칸 하나(이 묶음은 계약을 고치지 않는다)**: 화면 모델은 자료 요청 상세의 `requestedBySelf`로 요청자 본인의 승인 단추를 미리 막는데(`apps/console-host/src/pages/compliance/model/compliance.ts:283·293-297`), 서버 상세 보기(`services/ops-svc/src/modules/compliance/application/compliance-views.ts:43-76`)와 openapi에 그 칸이 없어 늘 거짓이다. 지금은 본인이 [승인]을 누르면 재인증까지 한 뒤 서버가 403 `data-request-self-approval`로 막고, 화면은 '이 작업을 할 권한이 없습니다'라는 일반 글만 보인다(`compliance.ts:385`). 이 묶음은 그 403을 정본 뜻대로 '요청한 분은 승인할 수 없습니다…' 글로 바꾸는 데까지 한다(T28·T2-12). 미리 막으려면 openapi `DataRequest` 상세에 본인 여부 칸을 더하는 계약 고침이 필요하다. 감독 결정(2026-12-04)대로 계약은 고치지 않고 남은 위험(§10)에 적는다.
5. **마이그레이션 의존**: 무대는 develop에 있는 core-svc·ops-svc·identity-svc 마이그레이션을 그대로 돌린다. 다른 갈래가 진행 중인 core-svc(알림 갈래)·ops-svc(CS 갈래) 마이그레이션이 합쳐져 무대가 서지 않으면, 이 묶음은 고치지 않고 감독에게 알린다.
6. **회귀 위험**: core를 켠 무대에서는 ops-svc가 `PEAKET_CORE_HTTP_URL`을 가져 통보 경로 말고도 명령 12 결제사 지정·SCALE_CHANGE 실행·온세일 로그 표본 작업이 core를 부르게 바뀐다(`main.ts:150·163-167·281·412`). 기존 `console-commands`·`console-audit`은 core를 끈 기본 무대로 돌아 영향이 없다. 그래도 구현 게이트는 무대 코드를 바꾼 뒤 기존 시험 `console-commands` 5/5, `console-audit` 10/10, `console-webkit` 2/2를 다시 돌린다(§7).
7. **엔진 나눔**: 패스키 가상 인증기(브라우저가 패스키 장치를 흉내 내는 기능, CDP WebAuthn)는 Chromium만 된다. 그래서 자료 추출·승인(T2-10~T2-12)과 명령 7 dry-run(T2-14, 공지 템플릿 승인에 패스키 재인증이 필요)은 Chromium만, 통보 차단·철회와 접속기록 본인 막힘(T2-8·T2-9·T2-13)은 Chromium·Firefox, 단축키(FE-T18)는 세 엔진이다. WebKit은 HTTP 무대에서 `__Host-` 쿠키를 저장하지 못하므로 HTTPS 무대(`console-commands/README.md` 'HTTPS 무대')로만 돈다.
8. **하지 않음(소유자 결정 대기·다른 갈래)**: 관제 CSP `style-src-attr` 보고를 없앨지(WebKit 시험은 `webkit-https.spec.mjs`와 같은 방식으로 그 보고만 따로 센다), `/me` 패스키 줄, 화면 낭독기(NVDA·VoiceOver, 사람 몫), CloudFront HTTPS(미실행 T4), ops-svc·core-svc DB 마이그레이션 작성. 조치 결과서 문서는 무대에 파일 저장소가 없어 만들어지지 않는다(ops-svc DB 조립의 닫힌 저장소, `compliance.module.ts:85`). 차단·철회는 그 실패와 상관없이 끝난다(`application/compliance-notices.ts:241·292`가 부르는 `takedown-reports.ts:61` `afterAction`이 실패를 삼킨다). 결과서 확인은 이 묶음에서 하지 않는다.
9. **'검증' 절(감독 결정 2026-12-04)**: 빈 자리 대신 '(검증 담당이 채운다. 검증 커밋이 없으면 이 절은 이 줄로 둔다)' 한 줄을 둔다. 역할 확인(`tools/ci/roles-check.mjs`)의 빈 절 실패를 막는다.

## 계획

### 1. 범위와 비목표

**한다(T2는 이 PC의 Docker 무대와 Playwright, T1은 콘솔 단위 시험)**

1. **통보 차단·철회 성공 흐름**: core-svc를 켠 무대(F-03-5-close가 붙이는 켜기 값을 쓰고, ops-svc 쪽 내부 토큰은 이 묶음이 맞춘다)에서 SCR-032 통보 상세에서 [노출 차단] → [통보 철회로 복원하기]를 실제 ops-svc·core-svc로 끝까지 누른다. core 쪽 효과(후기가 숨겨졌다가 다시 보임)까지 core DB로 확인한다.
2. **자료 추출 요청과 commander 승인(AUTHORITY_DATA 재인증)**: operator가 최소 범위를 골라 추출을 요청하고(재인증, act `AUTHORITY_DATA`, 패스키 포함), 요청자가 아닌 commander가 재인증해 승인한다. 요청자 본인 승인은 서버가 403으로 막고 화면이 그 까닭을 우리 글로 보인다. 같은 무대에서 접속기록 이상 건의 본인 종결이 운영 설정에서 막히는 것도 본다(OPS-400 '데모 자기 점검'의 T2 절반).
3. **명령 7 dry-run**: F-03-5-close 고침 뒤, 승인된 공지 템플릿으로 명령 7을 dry-run(실행 전 영향 미리보기)했을 때 422 없이 결과가 그 자리에 보이는지 본다. 접수·받는 쪽 ack(적용 확인)·대기열 Redis 공지 값은 F-03-5 T17 ②가 같은 무대에서 본다('감독에게' 1).
4. **FE-T18 한 글자 단축키 키보드 시나리오**: 처음 꺼짐, `/me` 스위치로 켜고 끄기, 입력 칸·선택 상자·편집 영역에 초점이 있으면 동작 0, 감사 리플레이 Space는 플레이어 초점에서만(d4 #21)을 Chromium·Firefox(HTTP 무대)·WebKit(HTTPS 무대)로 본다.
5. **T1 콘솔 데모 판정 배선**: 법정 조치 화면의 데모 값을 고정 `false`에서 데모 빌드 값(`PEAKET_CONSOLE_DEMO=1` → `__CONSOLE_DEMO__`, BAT-375 데모 막대와 같은 값)으로 바꾼다. 기본은 꺼짐이다('감독에게' 2 (나)).
6. 각 몫에서 실제 무대로 드러나는 제품 결함은 고친다. 지금 코드로 확인한 결함은 둘이다(본인 승인 403의 화면 글 §2 ②, 데모 값 고정 §2 ②').

**하지 않는다**

- 데모 무대(`PEAKET_ENV=demo` ops-svc)에서 자기 점검 성공 흐름(본인 종결 200·'자기 점검(시연)'): '감독에게' 2 (다), 남은 몫(§10). 운영 묶음에서 데모 빌드 값을 막는 검사(FE-T21): BAT-375 몫.
- 자료 추출 원천(EXTRACTED·제출 파일·제출 기록 성공): '감독에게' 3, 남은 몫(§10).
- 계약(`docs/api/**`)과 생성물, 서비스 DB 마이그레이션, `services/ops-svc/src/app.module.ts`.
- CSP `style-src-attr`, `/me` 패스키 줄, 화면 낭독기, CloudFront HTTPS: '감독에게' 8.
- 성능 측정. 무대의 다른 기능(홈 피드 등)은 F-03-5-close 몫이다.

### 2. 현재 상태(2026-12-04, `886d14415`에서 직접 확인)

| 몫 | 지금 막힌 까닭(코드 줄) | 제품 코드 | 고칠 곳 |
| --- | --- | --- | --- |
| ① 통보 차단·철회 | 무대가 ops-svc에 `PEAKET_CORE_HTTP_URL`·`PEAKET_INTERNAL_TOKEN`을 주지 않는다(`tools/web-checks/console-commands/stage.mjs:391-412`). 그러면 `services/ops-svc/src/main.ts:128·384-390`이 법정 조치 core 클라이언트를 넘기지 않고, 모듈이 닫힌 대역을 쓴다(`modules/compliance/compliance.module.ts:82`). 차단·철회가 core를 부르다 실패해 503 `compliance-core-unavailable`이다(`application/compliance-notices.ts:73·206-209·257-260`). 무대에 core-svc 프로세스와 core DB도 없다(`stage.mjs:804` DB 넷뿐) | 동작한다. 화면 호출 `apps/console-host/src/pages/compliance/ui/ConnectedPage.tsx:451-485`, core 내부 경로 `services/core-svc/src/modules/review/inbound/internal-notice.controller.ts:75·94`(내부 토큰이 틀리면 401), 후기 숨김·복원 `services/core-svc/src/modules/review/adapters/db/drizzle-review-store.ts:471-494` | 무대만(구현). F-03-5-close가 core 켜기(`PEAKET_CONSOLE_STAGE_CORE=1`)를 더한 뒤에는 ops-svc 쪽 내부 토큰만 남을 수 있다('감독에게' 1). core-svc 시작 조건(그 묶음이 못 붙였을 때): DB 주소 다섯과 그 역할 로그인(`services/core-svc/src/main.ts:118-131`, 로그인 만드는 법 `services/core-svc/test-int/roles.ts`), identity gRPC(`main.ts:135`), 이미지·좌석맵 gRPC 주소·이미지 출처·폴더(`main.ts:153-166`, 닿지 않는 주소로도 뜬다 — `test-int/startup-db-role.int.test.ts:66-81`과 같은 꼴) |
| ② 자료 추출·승인 | 무대 문제는 없다. 재인증 검증기는 무대가 주는 `PEAKET_IDENTITY_JWKS_URL`(`stage.mjs:397`)로 `main.ts:199-219` → `app.module.ts:548-550`까지 이어진다. identity는 ops 재인증 act에 `AUTHORITY_DATA`를 받는다(`services/identity-svc/src/modules/admin/inbound/admin-passkey.controller.ts:65`). 눌러 보지 않은 까닭은 패스키(Chromium 가상 인증기)를 쓰는 시험이 없었기 때문이다 | 동작할 것으로 본다: 화면 `features/admin-reauth/api.ts:173-190`(AUTHORITY_DATA, 패스키 요소 없는 토큰은 버림), `pages/compliance/ui/ConnectedPage.tsx:258-265·673-690`, 서버 `inbound/compliance-data-request.controller.ts:78-101`, `application/data-requests.ts:218-285·365-370`(패스키 요소·요청자 ≠ 승인자 `:269`). **결함 하나**: 요청자 본인의 승인은 서버가 403 `data-request-self-approval`로 막는데(`data-requests.ts:89·269`), 화면은 `compliance.ts:385`의 일반 글 '이 작업을 할 권한이 없습니다'만 보인다. 정본(control-tower §9, 앞 계획 T8)은 '요청한 분은 승인할 수 없습니다'다. 서버 빈칸: 추출 원천 없음('감독에게' 3) | 제품(구현): `complianceProblemMessage`에 그 문제 종류의 글을 더한다 |
| ②' 접속기록 본인 종결(운영 설정) | 무대 문제 없음. 서버는 운영 설정에서 본인 종결을 403 `access-finding-self-resolution`으로 막는다(`access-reviews.ts:25·60-61`). 화면은 내 계정 ID와 이상 건 대상 계정을 견줘 '본인' 배지와 막힘 글을 그린다(`pages/compliance/ui/connected/AccessReviewPanel.tsx:110-130`). 실제 무대로 본 적은 없다 | 운영 설정 막힘은 동작할 것으로 본다. **결함**: 화면의 데모 값이 `const demo = false`로 고정이라(`pages/compliance/ui/ConnectedPage.tsx:76`) 데모 빌드에서도 본인 이상 건의 '자기 점검(시연)' 자리가 늘 닫힌다(T1) | 제품(구현): 데모 빌드 값 읽기(§4.4). 데모 무대 성공 흐름은 '감독에게' 2 (다) |
| ③ 명령 7 | 접수 조립이 승인 템플릿 찾기(`bannerTemplates`)를 넘기지 않아 늘 '승인 템플릿 없음' 422다(`services/ops-svc/src/modules/commands/application/create-command.ts:69-70·98`, `commands.module.ts:136`). F-03-5-close가 고친다 | 화면은 승인 템플릿 목록을 골라 0.5초 뒤 dry-run을 부른다(`pages/commands/ui/connected/MoreCommands.tsx:79·131·205`, dry-run 경로 `POST /v1/ops/command-dry-runs`). 접수 뒤 효과(대기열 Redis `q:{event:<회차>}:notice`, `stage.mjs:654`)는 F-03-5 T17 ②가 본다 | F-03-5-close가 합쳐진 뒤 이 묶음은 dry-run 시험만. 그래도 실패하면 결함으로 보고 고칠 곳을 적는다 |
| ④ FE-T18 단축키 | 브라우저 시험이 없다. 앞 계획 F-03-7 T26은 모델·원본 글 시험뿐이고, WebKit 설정은 `webkit-https.spec.mjs`만 돈다(`tools/web-checks/playwright.console-webkit.config.mjs` `testMatch`) | 동작할 것으로 본다: `?` 처리 `apps/console-host/src/app/layout/ConsoleLayout.tsx:118-131`(입력·선택·글 상자·편집 영역이면 무시), 저장 키 `peaket.console.ui`·기본 꺼짐(`shared/lib/theme.ts:10·23·28`), `/me` 스위치 `#me-keys`(`pages/login/ui/board-d.tsx:950`, 실제 `/me`도 같은 보드를 쓴다 `ConnectedMe.tsx:74-78`), 안내 대화상자(`app/layout/ShortcutsDialog.tsx:7-9`), 리플레이 Space(`pages/audit/ui/connected/ReplayPlayer.tsx:43-47`). 콘솔 실제 화면에는 `contenteditable` 요소가 없다 | 없음(실패하면 결함으로 고친다) |
| 무대 자리 | `stage.mjs:37-38·147-152`가 `docker-2` 자리와 owner `gate-F-03-4`를 요구한다 | — | F-03-5-close(환경 값 `PEAKET_STAGE_DOCKER_SLOT`·`PEAKET_STAGE_DOCKER_OWNER`), '감독에게' 1 |

### 3. 바뀔 파일

| 파일 | 바꿈 | 역할 |
| --- | --- | --- |
| `tools/web-checks/console-commands/compliance-actions.spec.mjs`(새) | T2-8~T2-13(통보 차단·철회, 자료 추출·승인, 본인 승인 글, 접속기록 본인 막힘) | 시험 |
| `tools/web-checks/console-commands/command7.spec.mjs`(새) | T2-14(명령 7 dry-run) | 시험 |
| `tools/web-checks/console-commands/keyboard.spec.mjs`(새) | FE-T18 2.1.4 ①~⑦ | 시험 |
| `tools/web-checks/playwright.console-close.config.mjs`(새) | 세 spec, Chromium·Firefox, HTTP 무대(§4.3) | 시험 |
| `tools/web-checks/playwright.console-webkit.config.mjs` | `testMatch`에 `keyboard.spec.mjs`를 더한다 | 시험 |
| `tools/web-checks/package.json` | scripts에 `console-close` 한 줄(잠금 파일은 바뀌지 않는다) | 시험 |
| `apps/console-host/src/pages/compliance/model/compliance-close.test.mjs`(새) | T28(본인 승인 403 글) | 시험 |
| `apps/console-host/src/shared/lib/demo-build.test.mjs`(새) | T29 ①~④(데모 빌드 값) | 시험 |
| `tools/web-checks/console-commands/stage.mjs` | core를 켰을 때 ops-svc에 core-svc와 같은 `PEAKET_INTERNAL_TOKEN`(다시 띄울 때도). F-03-5-close가 core 켜기를 못 붙였으면 같은 이름으로 core DB·마이그레이션·역할 로그인·core-svc 프로세스·`/stage/status`의 `core` 칸·정리까지(§4.2) | 구현 |
| `tools/web-checks/console-commands/stage-client.mjs` | 바꿀 필요가 없을 것으로 본다(시험은 `stageStatus()`만 쓴다). 바꾸면 까닭을 보고 | 구현(필요할 때만) |
| `tools/web-checks/console-commands/README.md` | core-svc 무대, 새 명령 `console-close`, WebKit에서 도는 시험, 실행 차례 | 구현 |
| `apps/console-host/src/pages/compliance/model/compliance.ts` | `complianceProblemMessage`: 403 `data-request-self-approval` 글 | 구현 |
| `apps/console-host/webpack.config.mjs` | `DefinePlugin`에 `__CONSOLE_DEMO__`(`PEAKET_CONSOLE_DEMO`가 정확히 `'1'`일 때만 참) | 구현 |
| `apps/console-host/src/app/global.d.ts` | `declare const __CONSOLE_DEMO__: boolean;`(설명 한 줄) | 구현 |
| `apps/console-host/src/shared/lib/demo-build.ts`(새) | `isDemoBuild()`(§4.4) | 구현 |
| `apps/console-host/src/pages/compliance/ui/ConnectedPage.tsx` | `:76` `const demo = false` → `isDemoBuild()` | 구현 |
| `apps/README.md` | 콘솔 빌드 값 자리(89~90행 근처)에 `PEAKET_CONSOLE_DEMO=1`(데모 빌드만, 운영 빌드는 넣지 않는다) 한 줄 | 구현 |
| 제품 결함이 새로 드러나면: `ConsoleLayout.tsx`·`theme.ts`·`ReplayPlayer.tsx`·`AccessReviewPanel.tsx`·`DataRequestPanel.tsx`·`NoticePanel.tsx` 등 | 시험이 가리킨 결함만 | 구현 |
| `docs/review/browser-check/F-03-7/actual-server-close.md`(새, 예정)와 스크린샷 | 결과 기록(§8) | 구현(게이트를 돌린 뒤) |
| 이 계획 파일 | '실패 확인'(시험), '리뷰'(시험 리뷰), '시험 결과'(구현), 담당 표 자기 줄 | 각 역할 |
| **고치지 않음** | `services/**`(ops-svc `app.module.ts` 포함), `docs/api/**`·생성물, 마이그레이션, 기존 spec 다섯(`commands`·`audit-compliance`·`browser-check`·`webkit-https`·`notices`), F-03-7·F-03-4의 기존 단위 시험 | — |

- 시험·구현 경계: roles-check는 구현 커밋이 시험 파일(이름이 `*.test.*`·`*.spec.*`이거나 `test/`·`test-int/`·`e2e/` 폴더 아래)을 바꾸면 실패한다. 그래서 spec·단위 시험은 시험 담당이 쓰고, 무대 하네스(`stage.mjs`·`stage-client.mjs`·`README.md`)와 제품 코드는 구현 담당이 고친다. Playwright 설정 파일과 `package.json` scripts는 시험 파일이 아니지만 '어떤 시험을 어느 엔진으로 돌리나'를 정하는 시험 쪽 장치라 시험 담당이 만든다. 구현 담당은 그 셋을 고치지 않는다(고칠 일이 생기면 '시험 이의'로 올린다).

### 4. 공개 인터페이스(시험이 기댈 이름)

#### 4.1 무대가 시험에 주는 것(`node console-commands/stage.mjs`)

- 포트는 그대로다: 미리보기 4280, 무대 제어 4281. HTTPS 무대는 지금처럼 `PEAKET_CONSOLE_COMMANDS_HTTPS=1`과 PFX·공개 인증서 환경 값이다(README 'HTTPS 무대').
- 환경 값(F-03-5-close가 만드는 이름): `PEAKET_STAGE_DOCKER_SLOT=docker`·`PEAKET_STAGE_DOCKER_OWNER=wave-console`(이번 갈래의 Docker 잠금), `PEAKET_CONSOLE_STAGE_CORE=1`(core DB·core-svc를 켠다). 이 묶음은 새 환경 값을 만들지 않는다.
- `GET /stage/status`: 기존 칸(`ready`·`eventId`·`previewUrl`·`stageUrl`·`https`·`accounts`·`ports`·`postgres`·`logs`)과 F-03-5-close의 **`core: { enabled: boolean, ready: boolean }`**. core가 필요한 시험(T2-8·T2-9)은 시작에서 `enabled`·`ready`가 둘 다 참인지 먼저 보고, 아니면 까닭 글('core를 켠 무대가 아니다 — PEAKET_CONSOLE_STAGE_CORE=1')로 실패한다(이미 떠 있던 core 없는 무대를 재사용한 경우를 가려낸다).
- PostgreSQL 컨테이너(`postgres.containerId`, 슈퍼유저 `postgres`) 안 DB 이름: `identity`·`ops`·`purchase`·`payment`(지금)와 core를 켰을 때의 **`core`**(core-svc 마이그레이션까지 끝난 상태). 다른 이름으로 합쳐지면 그 이름을 따른다. 시험은 지금 `audit-compliance.spec.mjs`처럼 `docker exec <containerId> psql -U postgres -d <DB> -tAc …`로 픽스처를 넣고 효과를 읽는다.
- 계정은 지금 셋 그대로다(`commander`·`operator`·`viewer`, 비밀번호·TOTP·패스키, `status.accounts.<key>.id`·`.passkey`). 새 계정은 만들지 않는다(요청자 ≠ 승인자는 operator → commander로 맞춘다).
- `GET /stage/login?account=&next=`는 그대로다.
- 무대 안 배선(시험이 직접 기대지는 않지만 T2-8·T2-9가 통과하는 조건): core를 켜면 ops-svc와 core-svc에 같은 `PEAKET_INTERNAL_TOKEN`이 들어가고, ops-svc에 `PEAKET_CORE_HTTP_URL=http://127.0.0.1:<core 앱 포트>`가 들어간다.
- 이 묶음은 새 `/stage/*` 경로를 만들지 않는다. core 후기 픽스처·확인은 시험이 psql로 한다(후기 생성 REST는 팬 관람 자격이 필요해 무대에서 만들 수 없다. 기존 접속기록 픽스처와 같은 까닭).

#### 4.2 무대 고침(구현 안내)

- **F-03-5-close가 core 켜기를 합친 경우(기본)**: core를 켰을 때 `opsEnvOf`가 core-svc와 같은 `PEAKET_INTERNAL_TOKEN`을 ops-svc에 주는지 보고, 없으면 더한다(`POST /stage/ops/restart`로 다시 띄울 때도 같은 값). 이미 있으면 무대 코드는 바꾸지 않고 README만 고친다.
- **F-03-5-close가 core 켜기를 못 붙인 경우**: 그 계획 §4.5의 이름(`PEAKET_CONSOLE_STAGE_CORE=1`, `core: { enabled, ready }`)으로 아래를 한다.
- 차례: PostgreSQL·Valkey → DB 만들기(`core` 더함) → 마이그레이션(`services/core-svc/scripts/migrate.mjs`, `PEAKET_DATABASE_URL`·`PEAKET_MIGRATION_DATABASE_URL`에 슈퍼유저 주소) → 역할 로그인 다섯(`core_app_login`→`core_app`, `core_partner_login`→`core_partner`, `core_ops_login`→`core_ops`, `core_search_login`→`core_search`, `core_notify_login`→`core_notify`; `CREATE USER … PASSWORD … NOBYPASSRLS NOSUPERUSER; GRANT …`, `services/core-svc/test-int/roles.ts`와 같은 꼴, 비밀번호는 무대가 실행마다 만든다) → identity 다음, ops-svc 앞에 core-svc(`dist/main.js`, `--import @peaket/platform/telemetry/register`) → `/ready` 확인 → ops-svc.
- core-svc 환경: `PEAKET_ENV=local`, `PORT`, `PEAKET_MANAGEMENT_PORT`, DB 주소 다섯(`PEAKET_DATABASE_URL`·`PEAKET_PARTNER_DATABASE_URL`·`PEAKET_OPS_DATABASE_URL`·`PEAKET_SEARCH_DATABASE_URL`·`PEAKET_NOTIFY_DATABASE_URL`, 위 로그인), `PEAKET_IDENTITY_GRPC_URL`(무대 identity gRPC), `PEAKET_IMAGE_GRPC_URL`·`PEAKET_SEATMAP_GRPC_URL`·`PEAKET_IMAGE_BASE_URL`(닿지 않는 `127.0.0.1:1`, 이 시험은 부르지 않는다), `PEAKET_IMAGE_STORE_DIR`·`PEAKET_PUBLIC_FILE_DIR`(무대 임시 폴더), `PEAKET_INTERNAL_TOKEN`·`PEAKET_INTERNAL_GRPC_TOKEN`(ops-svc와 같은 값), `PEAKET_LOG_PSEUDONYM_KEY`, gRPC 포트가 필요하면 빈 포트. 그 밖에 시작이 요구하는 값은 시작 실패 글을 보고 더하고, 더한 것을 README에 적는다.
- ops-svc 환경에 `PEAKET_CORE_HTTP_URL`·`PEAKET_INTERNAL_TOKEN`을 더한다(`opsEnvOf`, `POST /stage/ops/restart`로 다시 띄울 때도 같은 값).
- `assertBuild`에 `services/core-svc/dist/main.js`, `shutdown`에 core-svc 멈추기를 더한다. 비밀(로그인 비밀번호·내부 토큰)은 로그·`/stage/status`에 싣지 않는다.
- core를 켠 무대의 준비 시간이 Playwright `webServer.timeout`(지금 420초) 안인지 보고한다.

#### 4.3 Playwright 설정과 명령(시험 담당이 만든다)

- `tools/web-checks/playwright.console-close.config.mjs`: `testDir: './console-commands'`, `testMatch: /(compliance-actions|command7|keyboard)\.spec\.mjs$/`, 프로젝트 `chromium`(`devices['Desktop Chrome']`)·`firefox`(`devices['Desktop Firefox']`), `workers: 1`, `fullyParallel: false`, `webServer`는 `playwright.console-audit.config.mjs`와 같은 무대(HTTP, `http://127.0.0.1:4281/health`, `reuseExistingServer: !process.env.CI`, `timeout` 420초 이상)에 `env: { PEAKET_CONSOLE_STAGE_CORE: '1' }`을 더한다(Docker 자리 환경 값은 부르는 셸에서 물려받는다), 보고 `reports/console-close.junit.xml`.
- `tools/web-checks/package.json` scripts: `"console-close": "playwright test -c playwright.console-close.config.mjs"`.
- `playwright.console-webkit.config.mjs`: `testMatch: /(webkit-https|keyboard)\.spec\.mjs$/`. 다른 칸은 그대로다(단축키 시험은 core가 필요 없어 core를 켜지 않는다).
- Chromium만 되는 시험은 `test.skip(browserName !== 'chromium', '패스키 가상 인증기(CDP WebAuthn)는 Chromium만')`으로 건너뛰고 그 사실을 이름이 아니라 건너뜀 까닭으로 남긴다.
- 실행: `tools/web-checks`에서 `PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=wave-console pnpm run console-close`(HTTP 빌드), HTTPS 빌드로 다시 만든 뒤 같은 두 값으로 `pnpm run console-webkit`.

#### 4.4 시험이 기대는 화면 이름(지금 제품에 있는 것, 이 묶음이 바꾸지 않는다)

- 공용 도우미: `console-commands/accounts.mjs`의 `signIn`·`installPasskey`·`freshCode`, `console-commands/ui.mjs`의 `reauthenticate`(재인증 대화상자 `section[aria-labelledby="reauth-h"]`)·`openCommands`·`postJson`·`getJson`, `stage-client.mjs`의 `stageStatus`.
- 법정 조치(`/compliance?tab=requests|access-reviews`): 목록 `section[aria-labelledby="comp-list-h"]`, 상세 `section[aria-labelledby="comp-detail-h"]`.
  - 통보: 글 상자 '집행 사유(노출 차단·철회 복원에 필요)', 단추 '노출 차단'·'통보 철회로 복원하기', 상태 배지 '처리 중'·'노출 차단'·'철회'.
  - 자료 요청: 항목 묶음 `fieldset[aria-label="추출할 자료 항목"]`, 글 상자 '이 범위가 꼭 필요한 이유(사유)', 단추 '추출 요청'·'승인'·'거부', 상태 글 '승인 대기'·'승인됨', 제출 기록 단추의 막힘 까닭 '제출 파일이 만들어진 뒤에만 제출을 기록할 수 있습니다'.
  - 접속기록: 이상 건 카드의 배지 '본인', 글 '본인 접속기록은 다른 commander가 점검하고 종결합니다.', 단추 '이상 건 종결'.
- 명령(`/commands?event=<회차>`): '그 밖의 명령' 구역의 명령 선택 상자와 명령 7 템플릿 선택 상자(`MoreCommands.tsx:79·205`), 그 구역의 dry-run 결과 자리와 접수 문제 글(`role="alert"`).
- 단축키: `/me`의 스위치 `#me-keys`(`role="switch"`), 대화상자 `role="dialog"` 이름 '단축키 안내'와 글 '지금 켜져 있습니다'·'지금 꺼져 있습니다', 계정 메뉴 항목 '단축키 안내', 브라우저 저장소 키 `peaket.console.ui`, 감사 리플레이 `section[aria-labelledby="replay-h"]`(`tabindex=0`)와 그 안 단추 '재생'·'일시정지'. 입력 칸은 `/commands` 목록 `input[aria-label="검색"]`, 선택 상자는 '그 밖의 명령'의 명령 선택 상자, 편집 영역은 명령 사유 `#cmd-form-reason`(글 상자).
- **구현이 새로 만드는 데모 빌드 값(T1)**:
  - 빌드 환경 값 `PEAKET_CONSOLE_DEMO`: 정확히 `'1'`일 때만 데모 빌드다. 없거나 다른 값(`0`·`true`·빈 값)이면 꺼짐. webpack `DefinePlugin` 정의 이름은 `__CONSOLE_DEMO__`(불 값)이다. BAT-375의 데모 막대가 같은 값을 쓴다.
  - `apps/console-host/src/shared/lib/demo-build.ts`: `export function isDemoBuild(): boolean`. 정의가 없으면(단위 시험·다른 빌드) `false`이고, 값이 불 `true`일 때만 `true`다(`'1'` 같은 글자·숫자는 `false`). 시험은 `globalThis.__CONSOLE_DEMO__`를 넣고 빼서 본다(`accounts-api.test.mjs:10-12`의 빌드 값 넣기와 같은 꼴).
  - 법정 조치 화면(`ConnectedPage`)은 데모 값을 이 함수 하나에서만 받는다. 서버 판정은 그대로(데모 모드 ops-svc만 본인 종결을 받는다)라, 화면 값과 서버 값이 어긋나도 막는 쪽이 이긴다.
- **구현이 새로 만드는 글**: `complianceProblemMessage({ status: 403, type: 'data-request-self-approval' })` → `'요청한 분은 승인할 수 없습니다. 다른 commander가 승인합니다'`(같은 모델의 미리 막힘 까닭 `compliance.ts:296-297`과 같은 글). 서버 `title`·`detail`은 싣지 않는다. 다른 403·`reauth-required`·503 글은 그대로다.

#### 4.5 픽스처(시험 쪽, 기존 꼴을 따른다)

- 명령 원장·체크포인트·통보·자료 요청: 실제 REST(`audit-compliance.spec.mjs:100-165`와 같은 꼴). 통보의 `reviewIds`는 아래 core 후기 ID 하나를 넣는다.
- core 후기 한 건: `core` DB의 `review` 표에 슈퍼유저로 넣는다. 칸은 core 마이그레이션 스키마(`services/core-svc/src/modules/review/adapters/db/schema.ts:9-46`)를 따른다: `status='VISIBLE'`, 별점 1~5, 본문은 실행마다 다른 글, `content_fingerprint`는 아무 64자 16진 값, `author_display='***'`, 회차·계정·주문 ID는 새 UUID. 효과는 `review.status`와 `takedown_action(notice_id, review_id, reason, restored_at)`으로 읽는다.
- 접속기록 본인 이상 건: `ops` DB `access_review`·`access_finding`에 `audit-compliance.spec.mjs:166-184`와 같은 꼴로 넣되 `subject_account_id`를 `status.accounts.commander.id`로 한다.
- 명령 7 승인 템플릿: operator가 `POST /v1/ops/notice-templates`(`templateId`는 `^[a-z][a-z0-9-]{2,39}$`, 실행마다 다른 값)로 만들고 commander가 공지 관리 화면(SCR-068)에서 재인증(act `APPROVAL`, 패스키)해 승인한다. F-03-5-close의 T17 ①(`console-commands/notices-actual.spec.mjs`, 계획 기준 이름)이 같은 흐름을 누르므로 그 화면 절차를 따른다(시험 파일끼리 가져오지 않고, 필요한 도우미는 이 묶음 spec 안에 둔다). 준비가 끝났다는 증거는 `GET /v1/ops/notice-templates?status=APPROVED`에 그 템플릿이 있는 것이다.

### 5. 판정 항목별 시험

- 시험 이름은 `F-03-7 T2-<n>`(무대 시험, 앞 계획의 T2-1~T2-7 뒤 번호) 또는 `F-03-7 T28`(단위 시험)로 시작하고, 이어 판정 ID와 세부 번호를 단다. 단축키 시험은 `FE-T18 2.1.4 ①…`로 시작한다(다른 FE-T18 시험 이름과 겹치지 않게 성공 기준 번호를 넣는다).
- 고정 대기 금지(`.claude/skills/peaket-test-antipatterns/SKILL.md`). '아무 일도 없다'를 보는 단언은 같은 시나리오의 양성 대조와 짝을 짓는다(예: 켠 상태에서 같은 키로 대화상자가 열리는 것을 본 뒤, 입력 칸 초점에서는 0). 키를 누른 뒤 0을 볼 때는 고정 시간 대신 화면이 다음 그림을 그린 뒤(`requestAnimationFrame` 두 번을 `page.evaluate`로 기다림)를 기준으로 한다.
- 모든 무대 시험은 콘솔 오류 0을 본다(WebKit은 알려진 `style-src-attr` 보고 한 종류만 따로 센다, `webkit-https.spec.mjs:30-43`과 같은 방식).
- '처음 기대'는 F-03-5-close를 합친 기준 트리에서 시험 담당이 볼 결과의 예상이다. 실제 결과는 '실패 확인'에 적는다.

| 시험 이름 머리 | 판정(정본) | 파일 | 엔진 | Docker | 처음 기대 |
| --- | --- | --- | --- | --- | --- |
| `F-03-7 T2-8 FR-033·C-T22 ① 통보 노출 차단` | operator가 통보 상세에서 사유를 적고 [노출 차단]을 누르면 `POST …/notices/{id}/takedown`이 200이고 상태 배지가 '노출 차단'이 된다. 다시 읽은 통보가 `TAKEN_DOWN`이고, core DB에서 그 후기가 `HIDDEN`, `takedown_action` 행(`reason='NOTICE'`, `restored_at` 없음)이 생긴다. 503 글이 보이지 않는다 | `compliance-actions.spec.mjs` | Chromium·Firefox | 필요 | 실패할 것: core를 켜도 ops-svc에 내부 토큰이 없으면 core가 401 → ops 503 `compliance-core-unavailable`. F-03-5-close가 토큰까지 넘겼다면 통과할 수 있다(그때는 '실패 확인'에 적고 core를 끈 무대의 503으로 민감도를 보인다) |
| `F-03-7 T2-9 FR-033·C-T22 ② 통보 철회로 복원` | 같은 통보에서 사유를 적고 [통보 철회로 복원하기]를 누르면 `…/withdrawal`이 200이고 배지가 '철회'다. 통보는 `WITHDRAWN`, core 후기는 `HIDDEN`이 아니고 `takedown_action.restored_at`이 채워진다 | 같은 파일 | Chromium·Firefox | 필요 | 실패(T2-8이 먼저 실패) |
| `F-03-7 T2-10 C-T59 ⑤ operator 추출 요청(AUTHORITY_DATA 재인증)` | operator가 요청서 항목 가운데 일부를 고르고 사유를 적어 [추출 요청] → 재인증(비밀번호·TOTP·패스키)하면 `…/extraction-requests`가 202이고 그 요청 하나에만 `X-Reauth-Token` 머리가 실린다. 상세가 '승인 대기'와 남은 시간을 보이고, 서버 상세가 `PENDING_APPROVAL`·`extraction.requesterRole='operator'`·고른 항목이다. 행 수 원천이 없어 `rowCounts`가 없고 화면은 0을 그리지 않는다 | 같은 파일 | Chromium(건너뜀: Firefox) | 필요 | 통과할 수 있다(제품·무대가 이미 됨, 첫 실제 확인) |
| `F-03-7 T2-11 C-T59 ⑤ commander 승인(AUTHORITY_DATA 재인증)` | 요청자가 아닌 commander가 [승인] → 재인증하면 `…/approvals`가 200이고 상세가 '승인됨', 서버 상세가 `APPROVED`이며 `decisions`에 commander의 승인 한 줄이 있다. 제출 기록 단추는 막혀 있고 까닭 글이 보인다(추출 원천 없음, '감독에게' 3) | 같은 파일 | Chromium(건너뜀: Firefox) | 필요 | 통과할 수 있다 |
| `F-03-7 T2-12 C-T59 ② 요청자 본인 승인 막힘 글` | commander가 다른 요청서에 직접 추출을 요청(재인증)한 뒤 같은 계정으로 [승인] → 재인증하면 서버가 403 `data-request-self-approval`이고, 화면이 '요청한 분은 승인할 수 없습니다'를 보이며 상태는 '승인 대기' 그대로다. 서버 원문(`title`)은 화면에 없다 | 같은 파일 | Chromium(건너뜀: Firefox) | 필요 | 실패(일반 글 '이 작업을 할 권한이 없습니다') |
| `F-03-7 T2-13 C-T60·C-T24 본인 이상 건 종결 막힘(운영 설정)` | commander가 자기 계정이 대상인 이상 건을 열면 '본인' 배지와 '본인 접속기록은 다른 commander가 점검하고 종결합니다.'가 보이고 종결 단추로 요청이 0건이다. 같은 계정으로 `POST …/access-findings/{id}/resolution`을 직접 보내면 403 `access-finding-self-resolution`이고 '자기 점검(시연)' 배지는 없다 | 같은 파일 | Chromium·Firefox | 필요 | 통과할 수 있다 |
| `F-03-7 T2-14 FR-030·POL-021 명령 7 dry-run` | 승인 템플릿이 있을 때 '그 밖의 명령'에서 명령 7과 그 템플릿을 고르고 사유를 적으면 `POST /v1/ops/command-dry-runs`가 200이고 dry-run 결과가 그 자리에 보인다. 422 `invalid-command` 글이 없다 | `command7.spec.mjs` | Chromium(건너뜀: Firefox) | 필요 | F-03-5-close가 합쳐졌으면 통과할 수 있다. 아니면 실패(422) |
| `FE-T18 2.1.4 ① 처음 꺼짐` | 브라우저 저장소가 빈 새 문맥에서 `/dashboard` 본문에 초점을 두고 `?`를 누르면 '단축키 안내' 대화상자가 0개다. 양성 대조: 계정 메뉴 '단축키 안내'로 열면 '지금 꺼져 있습니다'가 보인다 | `keyboard.spec.mjs` | 세 엔진 | 필요 | 통과할 수 있다 |
| `FE-T18 2.1.4 ② /me 스위치로 켬` | `/me`의 `#me-keys`를 켜면 켜진 상태(`aria-checked` 또는 `checked`)가 되고 `peaket.console.ui`에 저장된다. 다른 화면으로 옮겨 본문 초점에서 `?`를 누르면 대화상자가 열리고 '지금 켜져 있습니다'가 보이며, Esc로 닫으면 초점이 대화상자 밖 원래 자리로 돌아온다 | 같은 파일 | 세 엔진 | 필요 | 통과할 수 있다 |
| `FE-T18 2.1.4 ③ 입력 칸 초점` | 켠 상태에서 `/commands` 검색 칸에 초점을 두고 `?`를 누르면 대화상자가 0개이고 칸 값에 `?`가 들어간다 | 같은 파일 | 세 엔진 | 필요 | 통과할 수 있다 |
| `FE-T18 2.1.4 ④ 선택 상자 초점` | 켠 상태에서 '그 밖의 명령' 선택 상자에 초점을 두고 `?`를 누르면 대화상자가 0개다 | 같은 파일 | 세 엔진 | 필요 | 통과할 수 있다 |
| `FE-T18 2.1.4 ⑤ 편집 영역 초점` | 켠 상태에서 명령 사유 글 상자(`#cmd-form-reason`)에 초점을 두고 `?`를 누르면 대화상자가 0개이고 글에 `?`가 들어간다. 콘솔 실제 화면에 없는 `contenteditable` 요소는 DOM API(`createElement`·`contentEditable`, `innerHTML` 금지)로 본문에 하나 붙여 같은 결과를 본다 | 같은 파일 | 세 엔진 | 필요 | 통과할 수 있다 |
| `FE-T18 2.1.4 ⑥ 다시 끔` | `/me`에서 스위치를 끄면 본문 초점의 `?`에 대화상자가 0개다(② 양성 대조와 짝) | 같은 파일 | 세 엔진 | 필요 | 통과할 수 있다 |
| `FE-T18 2.1.4 ⑦ 리플레이 Space는 플레이어 초점에서만` | 스위치를 끈 채 `/audit` 리플레이(사건이 있게 명령 1·체크포인트 픽스처)에 초점을 두고 Space를 누르면 '일시정지' 단추가 보이고(재생), 다시 누르면 '재생'이다. 플레이어 밖(본문)에 초점을 두고 Space를 누르면 재생 상태가 바뀌지 않는다 | 같은 파일 | 세 엔진 | 필요 | 통과할 수 있다 |
| `F-03-7 T28 C-T59 ② 본인 승인 403 글` | `complianceProblemMessage({ status: 403, type: 'data-request-self-approval', detail: '<서버 원문>' })`가 §4.4의 글이고 서버 원문을 싣지 않는다. 다른 403·`reauth-required`·503 글은 바뀌지 않는다 | `apps/console-host/src/pages/compliance/model/compliance-close.test.mjs`(`node --test`) | — | 불필요 | 실패 |
| `F-03-7 T29 ① C-T60 데모 빌드 값이 없으면 꺼짐` | `__CONSOLE_DEMO__` 정의가 없을 때 `isDemoBuild()`가 `false`이고, `'1'`·`'true'`·`1`처럼 불 `true`가 아닌 값도 `false`다 | `apps/console-host/src/shared/lib/demo-build.test.mjs`(`node --test`) | — | 불필요 | 실패(파일 없음) |
| `F-03-7 T29 ② C-T60 데모 빌드 값이 켜지면 참` | `globalThis.__CONSOLE_DEMO__ = true`이면 `isDemoBuild()`가 `true`다 | 같은 파일 | — | 불필요 | 실패(파일 없음) |
| `F-03-7 T29 ③ C-T60 webpack 정의는 PEAKET_CONSOLE_DEMO=1일 때만 참` | 운영 빌드 설정(`webpack.config.mjs` 기본 내보내기를 `mode: 'production'`으로 부름)의 `DefinePlugin` 정의 `__CONSOLE_DEMO__`가 `PEAKET_CONSOLE_DEMO=1`일 때만 참이고, 없거나 `0`·`true`이면 거짓이다(운영 빌드 기본은 꺼짐). 설정을 부르기 어렵다면 원본 글로 같은 규칙을 본다(까닭을 '실패 확인'에 적는다) | 같은 파일 | — | 불필요 | 실패(정의 없음) |
| `F-03-7 T29 ④ C-T60 법정 조치 화면은 데모 값을 빌드 값에서 받는다` | `pages/compliance/ui/ConnectedPage.tsx`에 데모 값 고정(`const demo = false`)이 없고 `isDemoBuild`를 가져와 그 값을 접속기록 패널의 `demo`로 넘긴다(원본 글 시험, 앞 계획 T19·T27과 같은 꼴). 데모 켬·끔에 따른 패널 그림은 기존 T10(모델)·T10-2가 본다 | 같은 파일 | — | 불필요 | 실패(고정 값) |

- 명령 7 접수·ack·대기열 공지 값은 F-03-5 T17 ②가 같은 무대에서 본다. 이 묶음은 같은 시험을 다시 만들지 않는다('감독에게' 1).
- 처음부터 통과할 수 있는 시험(T2-10·T2-11·T2-13·FE-T18, F-03-5-close 뒤의 T2-14, 경우에 따라 T2-8·T2-9)은 '제품은 됐는데 실제 무대로 본 적이 없던 몫'의 T2 증거다. 시험 담당은 이 시험들이 무언가를 실제로 본다는 것을 보인다: 단언이 서버 응답·DB 값·화면 글 가운데 하나 이상을 직접 읽고, 음성 단언은 양성 대조와 짝이다. 어느 시험이 처음부터 통과했는지는 '실패 확인'에 적는다.
- 장부: F-03-7 장부 범위(C-T7 ③, C-T8, C-T31 ③)는 바뀌지 않는다. 새 시험 이름의 C-T22·C-T59·C-T60·FE-T18은 그 판정의 증거를 더할 뿐이다.

### 6. 정할 것과 추천

1. **시험·구현 경계(추천 적용)**: §3 끝. spec·단위 시험·Playwright 설정·scripts는 시험, 무대 하네스·README·제품은 구현. 제품 결함이 하나도 없어도 무대 고침은 구현 커밋이다.
2. **core-svc 켜기(추천 적용)**: F-03-5-close의 선택 켜기(`PEAKET_CONSOLE_STAGE_CORE=1`)를 그대로 쓰고, 이 묶음의 새 설정(`console-close`)만 켠다. 기존 `console-commands`·`console-audit`·`console-webkit`은 core 없는 기본 무대 그대로라 회귀 위험이 작다('감독에게' 6). 무대를 둘로 나누지 않고 같은 `stage.mjs`의 켜기 값 하나로 가른다.
3. **core 후기 픽스처를 SQL로(추천 적용)**: 후기 생성 REST는 팬 계정·관람 자격(ticket-svc)이 필요해 이 무대에서 만들 수 없다. 접속기록 픽스처와 같이 마이그레이션 스키마대로 SQL로 넣고, 효과도 core DB로 읽는다. 서비스 코드에 시험용 분기를 넣지 않는다.
4. **데모 자기 점검(감독 결정 2026-12-04, ADR 필요 없음)**: '감독에게' 2. (가) T2-13 운영 설정 막힘, (나) T1 데모 빌드 값 배선(T29, 어림 0.25일이라 이 묶음), (다) 데모 무대 성공 흐름은 남은 몫(§10). 데모 빌드 값을 서버 응답 칸으로 받는 다른 안은 계약 고침이 필요해 쓰지 않는다. 서버 데모 판정은 지금처럼 `PEAKET_ENV=demo` 하나다(따로 켜는 값을 만들지 않는다 — devops §4.3 '같은 설정값').
5. **자료 추출 원천(감독 결정 2026-12-04)**: '감독에게' 3. 이 묶음은 승인까지(T2-11), 원천은 남은 몫(§10).
6. **본인 승인 막힘(감독 결정 2026-12-04)**: 계약을 고치지 않고 403 문제 종류를 우리 글로 바꾼다(T28·T2-12). 미리 막는 칸은 남은 위험(§10).
7. **명령 7(추천 적용)**: dry-run만 이 묶음이 보고 접수는 F-03-5 T17 ②를 증거로 쓴다. 템플릿 승인에 패스키 재인증이 필요해 Chromium만. 명령 7 dry-run·접수 자체는 재인증이 없지만(`services/ops-svc/src/modules/commands/domain/command.ts:159·202-216`), Firefox 문맥에서 승인 템플릿을 만들 길이 없다.
8. **편집 영역(추천 적용)**: d4 #21의 '편집 영역'은 콘솔 실제 화면의 글 상자(`textarea`)로 보고, 실제 화면에 없는 `contenteditable`은 DOM API로 붙인 요소로 처리 코드의 거름만 본다(⑤).
9. **스크린샷**: 시험이 `docs/review/browser-check/F-03-7/`에 남긴다(기존 spec과 같은 `SHOT_DIR`). 이름: `scr032-compliance-takedown-<엔진>.png`, `scr032-compliance-withdrawn-<엔진>.png`, `scr032-compliance-extraction-chromium.png`, `scr032-compliance-self-approval-chromium.png`, `scr032-access-self-<엔진>.png`, `scr030-command7-dry-run-chromium.png`, `fe-t18-shortcuts-<엔진>.png`.

### 7. 게이트(구현 담당이 돌린다, 저장소 뿌리 기준)

1. 빌드: `pnpm exec turbo run build --filter=@peaket/core-svc --filter=@peaket/ops-svc --filter=@peaket/identity-svc --filter=@peaket/bundle`(막히면 패키지별 `tsc -b`, 공통 규칙 'Docker'), 콘솔 `PEAKET_OPS_API_ORIGIN=http://localhost:4280 pnpm --filter @peaket/console-host build`.
2. 콘솔: `pnpm --filter @peaket/console-host typecheck`, `pnpm --filter @peaket/console-host test`(`node --test` 전체, 실패 0), `pnpm exec eslint apps/console-host/src/pages/compliance apps/console-host/src/shared/lib/demo-build.ts apps/console-host/webpack.config.mjs`. 운영 빌드 결과에 데모 값이 꺼져 있는지(`PEAKET_CONSOLE_DEMO` 없이 만든 `dist`에서 `isDemoBuild`가 거짓으로 묶였는지)는 T29 ③과 무대 시험 T2-13(본인 종결 막힘)으로 본다.
3. 무대 시험(`tools/web-checks`, Docker 잠금 안에서 한 번에 하나, 끝나면 컨테이너·볼륨을 지우고 잠금을 푼다):
   - 회귀: `pnpm run console-commands`(5/5), `pnpm run console-audit`(10/10).
   - 새 시험: `pnpm run console-close`(core 켬. Chromium 전부, Firefox는 T2-8·T2-9·T2-13·FE-T18 일곱 통과, 나머지는 건너뜀).
   - WebKit: `PEAKET_OPS_API_ORIGIN=https://localhost:4280`으로 콘솔을 다시 빌드한 뒤 `pnpm run console-webkit`(기존 2개 + FE-T18 일곱). HTTP 무대로 돌아갈 때 다시 빌드한다.
   - 모든 무대 명령은 `PEAKET_STAGE_DOCKER_SLOT=docker PEAKET_STAGE_DOCKER_OWNER=wave-console`로 돈다. 앞 명령의 무대가 떠 있으면(`reuseExistingServer`) core 켜기가 다른 무대를 재사용하지 않게 무대를 내리고 다음 명령을 부른다.
4. 바꾼 mjs: `pnpm exec eslint tools/web-checks/console-commands/stage.mjs`(그리고 바꿨다면 `stage-client.mjs`).
5. 문서·장부: `python -I -X utf8 tools/doc-check/check_all.py`(오류 0), `node tools/ci/ledger.mjs --batch F-03-7 --require`(통과 그대로).
6. 계약·서비스 코드를 바꾸지 않으므로 `gen:check`·서비스 통합 시험은 돌리지 않는다. `services/**`를 바꾸게 되면 그 서비스의 typecheck·test와 닿는 통합 시험을 더하고 까닭을 적는다.

### 8. 브라우저 확인과 결과 문서

- 결과 문서: `docs/review/browser-check/F-03-7/actual-server-close.md`(새, 예정). 꼴은 같은 폴더 `actual-server-data.md`를 따른다: 1 무대 실행(빌드·명령·Docker 자리), 2 픽스처 방법(core 후기 SQL, 접속기록 본인 건, 공지 템플릿 승인), 3 누른 흐름과 엔진별 결과(시험 이름별 통과·건너뜀), 4 화면 결함과 최소 수정, 5 남은 것(§10의 데모 무대 성공 흐름·추출 원천·계약 빈칸, CSP `style-src-attr`, CloudFront, 화면 낭독기 — 실패·미확인을 통과로 적지 않는다), 스크린샷, 시험·검사.
- 사람이 연결된 Chrome으로 다시 눌러 보는 확인(`peaket-browser-check` 스킬)은 이 묶음의 게이트가 아니다. 감독이 원하면 무대 자동 로그인(`/stage/login`)으로 한다(비밀번호·TOTP를 대화에 옮기지 않는다).

### 9. 차례

1. 감독: F-03-5-close가 develop에 합쳐졌는지, Docker 자리 환경 값·core 켜기가 들어갔는지 본다('감독에게' 1).
2. 시험 담당: §5 시험과 §4.3 설정을 쓰고, 기준 트리에서 `console-close`·`console-webkit`(키보드)·T28을 돌려 '실패 확인'을 채운다. Docker 잠금은 공통 규칙대로 잡고 푼다.
3. 시험 리뷰(새 세션) → 지적이 있으면 시험 담당이 `Fix-By: test`로 고치고 리뷰가 확인 → 시험 고정.
4. 구현 담당: §4.2 무대, §4.4 글·데모 빌드 값, 드러난 결함 고침 → §7 게이트 → §8 결과 문서 → '시험 결과' 절.
5. 감독: 기록 커밋(BUILD_ORDER OPS-390·OPS-400 꼬리와 F-03-7 행. §10의 남은 몫을 OPS-400 꼬리 '목표 안 남은 것'(T1)·(T2)와 감독 정리 목록에 옮긴다).

### 10. 남은 몫과 남은 위험(이 묶음이 하지 않는 것, 감독 결정 2026-12-04)

1. **남은 몫(T2) — 데모 무대 자기 점검 성공 흐름**: `PEAKET_ENV=demo` ops-svc를 띄운 무대(로컬 kind의 Kafka·Redis)에서 commander가 본인 이상 건을 종결하면 200이고 종결 기록·SCR-032 이상 건 줄·점검 보고 요약에 '자기 점검(시연)'이 보인다(C-T60 데모 쪽). 화면 쪽 T1(데모 빌드 값)은 이 묶음이 끝낸다. 감독이 OPS-400 꼬리 '목표 안 남은 것'(T2)로 기록한다.
2. **남은 몫(T1, 맡을 행 없음 — 감독 정리 목록) — 자료 추출 원천**: `AuthorityExtractor`·`AuthorityDataCounter`의 실제 원천과 그 배선. 생기면 C-T59 ⑤ 끝(EXTRACTED, 범위 밖 행 0건)·⑥(다른 SHA-256 422)과 추출 요청 때 행 수 표시를 본다.
3. **남은 몫(BAT-375·FE-T21) — 데모 빌드 값의 운영 차단**: 운영 묶음 검사가 데모 막대와 함께 데모 빌드 값이 켜진 묶음을 막는다. 이 묶음이 정한 이름(`PEAKET_CONSOLE_DEMO`·`__CONSOLE_DEMO__`)을 쓴다.
4. **남은 위험 — 본인 승인 미리 막기의 계약 빈칸**: 자료 요청 상세에 요청자 본인 여부 칸이 없어 화면 모델의 `requestedBySelf`(`compliance.ts:283`)가 늘 거짓이다. 본인 [승인]은 재인증까지 한 뒤 서버 403으로 막히고, 이 묶음이 그 글만 바로잡는다. 미리 막으려면 openapi 고침이 필요하다.
5. **남은 위험 — 조치 결과서 문서**: 무대에 파일 저장소가 없어 통보 차단·철회 뒤 결과서가 만들어지지 않는다('감독에게' 8).

## 실패 확인

- **기준 트리**: `ffa89981d`(가지 `claude/wave-console-f45696`, F-03-5-close 시험 고정까지). F-03-5-close 구현 2차는 같은 폴더에서 아직 진행 중이고 develop에 합쳐지기 전이다. 이 트리의 무대는 이미 core 켜기(`PEAKET_CONSOLE_STAGE_CORE=1`)와 Docker 자리 환경 값을 갖고, core를 켜면 ops-svc에 `PEAKET_CORE_HTTP_URL`과 core-svc와 같은 `PEAKET_INTERNAL_TOKEN`을 준다(`tools/web-checks/console-commands/stage.mjs:444`).
- **단위 시험(B 등급 필수, 실행함)**: `apps/console-host`에서 `node --test src/pages/compliance/model/compliance-close.test.mjs src/shared/lib/demo-build.test.mjs` → 6개 가운데 실패 5, 통과 1.
  - `F-03-7 T28 C-T59 ② ①` 실패(계획의 까닭): 본인 승인 403이 일반 글로 바뀐다. `+ '이 작업을 할 권한이 없습니다'` / `- '요청한 분은 승인할 수 없습니다. 다른 commander가 승인합니다'`.
  - `F-03-7 T28 C-T59 ② ②` 처음부터 통과: 다른 403·재인증 만료 403·503이 본인 승인 글이 아니고 서버 detail을 싣지 않으며 각자 뜻(권한·다시 인증·다시 시도)을 지키는지 보는 회귀 지킴이다. 함수가 실제로 낸 글을 읽는다. 구현이 403 전체를 새 글로 바꾸면 실패한다.
  - `F-03-7 T29 ①`·`②` 실패(계획의 까닭, 없는 모듈): `ERR_MODULE_NOT_FOUND … src/shared/lib/demo-build.ts`.
  - `F-03-7 T29 ③` 실패(계획의 까닭, 정의 없음): webpack 운영 설정을 실제로 불러 호스트 DefinePlugin을 읽었고 `PEAKET_CONSOLE_DEMO="1"에서 __CONSOLE_DEMO__ 정의가 없다`.
  - `F-03-7 T29 ④` 실패(계획의 까닭, 고정 값): `데모 값을 고정했다(const demo = false)`.
  - 민감도 덧확인: T29 ①②를 이 폴더 밖 임시 폴더에서 맞는 구현(`=== true`)과 틀린 구현(`Boolean(값)`)에 돌렸다. 맞는 구현은 둘 다 통과하고, 틀린 구현은 ①이 실패했다(글자 `'1'`을 데모로 읽음). 저장소에는 아무것도 남기지 않았다.
- **무대 시험(T2-8~T2-14, FE-T18): 미실행(Docker 멈춤)**. Docker 잠금은 잡지 못했다: 11:35 `lock.sh take docker wave-console-F-03-7-test` 줄 5번째, 11:39 다시 take 줄 5번째. 그 뒤 감독 알림(Docker 엔진 응답 없음, 무대 실패 확인 하지 않음)으로 11:41 줄에서 빠졌다. `drop`은 '남의 잠금'으로 답했고(잡은 적이 없어 줄에만 있었음), `lock.sh who docker`의 줄 목록에 이 태그가 없는 것을 확인했다. 띄운 컨테이너·볼륨은 없다. WebKit(HTTPS 무대)은 계획대로 돌리지 않았다.
- **문법·목록(실행함)**: `node --check`로 새 spec 셋·`playwright.console-close.config.mjs`·`playwright.console-webkit.config.mjs` 모두 통과, `package.json` 읽기 통과. `tools/web-checks`에서 `playwright test -c playwright.console-close.config.mjs --list` → 28개(Chromium 14·Firefox 14, 세 파일), `-c playwright.console-webkit.config.mjs --list` → 9개(keyboard 7 + 기존 webkit-https 2). 기존 설정 목록 수는 그대로다(`console-commands` 5, `console-audit` 10, `console-notices-actual` 7, `console-browser-check` 5).
- **무대 시험의 예상(실행 전 코드 읽기, 실제 결과가 아니다)**: T2-12는 실패할 것이다. 까닭은 T28 ①과 같다. 화면 문제 글이 '이 작업을 할 권한이 없습니다'라서 '요청한 분은 승인할 수 없습니다'를 찾지 못한다. T2-8·T2-9는 무대가 이미 내부 토큰을 넘기므로 처음부터 통과할 수 있다. 그렇다면 계획 §5대로 core를 끈 무대의 민감도를 보여야 한다. 다만 이 spec은 core가 꺼진 무대에서 첫 줄 `status.core` 단언에서 멈춘다(503 화면까지 가지 않는다). 구현 게이트가 무대를 돌릴 때 '처음부터 통과'인지와 민감도를 어떻게 보였는지 적어야 한다. T2-10·T2-11·T2-13·T2-14·FE-T18 ①~⑦은 첫 실제 확인이라 통과할 수 있다. 각 시험이 실제로 읽는 것은 다음과 같다.
  - T2-8·T2-9: 차단·철회 응답 상태, 다시 읽은 통보 `status`, core DB `review.status`, `takedown_action(reason, restored_at)`, 상세 상태 배지, 문제 글(`role=alert`) 0.
  - T2-10: 추출 요청 202, X-Reauth-Token이 실린 요청 목록(그 요청 하나), 서버 상세 `status`·`extraction.dataItems`·`requesterRole`·`reason`, `rowCounts` 없음, 화면 '승인 대기 남은 시간', operator의 [승인] 막힘.
  - T2-11: 승인 200과 토큰 요청 목록, 서버 `APPROVED`·`decisions`(commander 한 줄), [제출 기록] 막힘·까닭(title).
  - T2-13: '본인' 배지·이유 글·[이상 건 종결] 막힘. 같은 점검의 남이 대상인 이상 건 단추는 켜져 있다(양성 대조). 그 화면의 `/resolution` 요청 0. 직접 보낸 403의 문제 종류, DB `closed_at`·`self_review_demo`.
  - T2-14: dry-run 200, 보낸 본문(`LOBBY_BANNER`·회차·템플릿), 응답 `version 1`·`approvalMode ONE`, 미리보기 글, 문제 글 0, 명령 접수 POST 0.
  - FE-T18: 키를 누른 뒤 대화상자 수(두 번 그린 뒤 0). 같은 화면의 본문 초점 양성 대조(열림·'지금 켜져 있습니다'). 입력 값의 `?`. 저장 키 유무와 새로 읽은 뒤 스위치 상태. Esc 뒤 초점 자리. 리플레이 단추 글과 위치 글(경과 < 전체, 본문 Space 뒤 같은 위치).
- **계획과 다른 점**
  1. 차례: 파일 전체를 serial로 묶지 않았다. 같은 통보·같은 요청을 이어 쓰는 T2-8 → T2-9와 T2-10 → T2-11만 `describe.serial`이다. T2-12·T2-13은 따로 돈다. 계획대로 T2-12가 실패해도 다른 시험의 결과가 남게 하려는 것이다.
  2. Firefox 프로젝트는 `devices['Desktop Firefox']` 대신 `lib/firefox.mjs`의 `firefoxUse()`를 쓴다. 기본 값은 같고, 이 PC처럼 Playwright Firefox가 뜨지 않으면 `PEAKET_FIREFOX=system`을 쓸 수 있다. 시험 시간 한도는 360초, `webServer.timeout`은 600초다(재인증을 두세 번 거치는 시험이 있고, core 무대는 `console-notices-actual`과 같은 상한을 쓴다).
  3. T2-11의 제출 기록 막힘 까닭은 단추의 `title`(툴팁)으로 본다. 화면에 따로 글 줄이 없다.
  4. T2-13은 엔진마다 다른 규칙(`MANUAL_REVIEW`·`OUT_OF_SCOPE`)으로 넣는다. 유일 색인 `(review_id, rule, subject_account_id)`가 두 엔진의 본인 건과 부딪히지 않게 하려는 것이다. 카드는 기존 T2-4처럼 `div.card-flat` 틀로 찾고 대상 계정·규칙 이름으로 좁힌다. 같은 점검에 남이 대상인 이상 건을 하나 더 넣어 양성 대조로 쓴다. '종결 단추로 요청 0'은 단추가 `disabled`라 누를 수 없어, '막힘 + 그 화면에서 `/resolution` 요청 0'으로 본다. 세션 `adminAccountId`가 무대 계정 ID와 같은지도 먼저 본다.
  5. T2-12는 서버 `title`과 `detail`(있으면) 모두 화면에 없는지 본다. 콘솔 오류 0에서는 시험이 일부러 낸 403(T2-12 승인, T2-13 종결)과 재인증 다시 하기(`/v1/ops/auth/reauthentications` 401·429)가 남기는 'Failed to load resource' 보고만 경로·상태로 뺀다. 시험마다 시작할 때 그 페이지의 보고를 비운다(로그인 화면 보고는 제외). 갈무리는 오류를 센 뒤에 찍는다.
  6. keyboard는 commander 계정으로 돈다. ⑦의 명령 1·체크포인트 픽스처를 commander가 만들기 때문이다. 로그인은 HTTP면 `signIn`, HTTPS(WebKit)면 `/stage/login`이다. `ui.mjs`의 `openCommands`는 주소가 HTTP로 고정이라 쓰지 않고, `status.previewUrl`로 같은 확인(카탈로그·목록 보임)을 한다.
  7. ①의 '새 문맥'은 로그인 쿠키만 옮긴 새 문맥(`storageState.origins: []`)이다. 시작에서 `peaket.console.ui` 값이 없는 것을 단언한다. ②의 '저장된다'는 저장 값 형식(정본 아님)을 읽지 않는다. 대신 키가 생겼는지와 문서를 새로 읽어도 스위치가 켜져 있는지로 본다. '원래 자리로 돌아온다'는 문서 본문(body)으로는 가를 수 없다. 그래서 본문 초점의 열림·닫힘을 본 뒤, 입력 칸이 아닌 조작 요소(계정 메뉴 단추)에서 연 대화상자를 Esc로 닫으면 그 단추로 초점이 돌아오는지 본다. ③~⑥은 각자 /me 스위치로 출발 상태를 만든다(시험 순서에 기대지 않음).
  8. ⑦은 명령 1을 beforeAll에서, 체크포인트를 ⑦에서 만들어 사건 사이를 벌린다. '처음으로' 뒤 Space로 재생하고 다시 Space로 멈춘다. 자연 끝과 가르려고 위치 글이 '경과 < 전체'인지 본다(사건 간격 1초 이상을 전제로 단언). 본문 초점의 Space 뒤에도 단추 글과 위치가 같은지 본다.
  9. T28은 서버 `title`도 넣어 싣지 않는지 본다. ②는 기존 글을 코드 상수 그대로 옮기지 않고 뜻(권한·다시 인증·다시 시도)과 '본인 승인 글이 아님'으로 본다. T29 ③은 webpack 설정을 실제로 부른다. 원격 판 값은 `PEAKET_REMOTE_SHA`로 고정해 git을 부르지 않고, 환경 값은 되돌린다. 꺼짐일 때도 `__CONSOLE_DEMO__` 정의가 있어야 한다(거짓). `'1'` 밖에 빈 값·`yes`도 꺼짐으로 본다.
  10. (시험 이의 반영, 2026-12-04 감독 결정) HTTPS WebKit 무대에서 FE-T18 ②·④가 끝의 콘솔 오류 0 단언에서만 실패했다. 콘솔 셸은 문서를 열 때마다 경보 목록(`GET /v1/ops/alerts`)을 한 번 부른다. 그 요청이 끝나기 전에 시험이 `goto`·`reload`로 옮기면 WebKit이 취소된 요청을 'Fetch API cannot load … due to access control checks.'로 남겼다. 그래서 `keyboard.spec.mjs`의 모든 이동(①~⑦, beforeAll의 HTTPS 자동 로그인)을 `navigateSettled`로 바꿨다. 이 도우미는 이동 전에 `requestfinished`(그 경보 목록 요청) 기다림을 걸고, 이동 뒤 그 요청이 끝날 때까지 기다린다. 고정 대기는 없다. 오류 기록은 거르지 않는다(진짜 CORS 오류를 가리지 않게). 단언은 바꾸지 않았다.

## 리뷰

### 시험 리뷰(2026-12-04, claude-console-F-03-7-test-review)

**판정: 통과 → 시험 고정.** 고정 전에 고칠 높음·보안·통과 기준 결함이 없다. 코드 읽기와 `node --check`만 했다(새 spec 셋, `playwright.console-close.config.mjs`, 단위 시험 둘 모두 문법 통과). Docker가 멈춰 무대 시험은 돌리지 않았다.

- 시험이 기대는 화면 이름을 제품 코드에서 확인했다: 이상 건 규칙 `MANUAL_REVIEW`·`OUT_OF_SCOPE`·`INV_CASE_VOLUME`의 화면 글과 시험의 `SELF_RULE`, `DryRunPanel`의 '1인 실행입니다'·'칸을 모두 채우면…'·'실행 전 모의 결과', 승인 템플릿 선택 상자 option 값 `templateId`, `#cmd-form-reason`, 검색 칸 `aria-label="검색"`, 제출 기록 막힘 까닭 `compliance.ts:308`, 세션 `adminAccountId`와 `self_review_demo` 열.
- 틀린 구현을 잡는다: 처음부터 켜짐(①), 입력·선택·편집 영역 초점에서도 동작(③④⑤, 같은 화면 본문 초점 양성 대조와 짝), 본문 Space도 재생 전환(⑦), 데모 값 `Boolean(값)`(T29 ①), 본인 승인 글이 모든 403에 보임(T28 ②), 서버 `title`·`detail` 노출(T28 ①·T2-12), 운영에서 본인 종결 허용(T2-13 직접 403과 DB 값).
- 고정 대기가 없다(키 뒤 0 확인은 `requestAnimationFrame` 두 번 뒤, 나머지는 `expect` 재시도·`poll`). 서버 API를 `page.route`로 가로채지 않고, DB 픽스처와 효과(core `review.status`·`takedown_action`, ops `access_finding`)는 psql로 넣고 읽는다.
- T2-8·T2-9 민감도: 시험 쪽 고침 불필요. 내부 토큰이 없거나 core가 꺼지면 ops-svc 503으로 `res.status()===200`과 core DB 단언(HIDDEN, `restored_at`)이 실패하므로 맞는 구현에서만 통과한다. `status.core` 단언은 core 없는 재사용 무대를 가려내는 전제 확인이다. 'core 끈 무대 503'은 구현 게이트가 '시험 결과'에 한 줄로 보인다.
- '계획과 다른 점' 1~9는 정본과 맞다(serial 두 쌍, `firefoxUse()`, 제출 단추 막힘 까닭을 `title`로, 엔진마다 다른 규칙은 유일 색인 충돌 회피, 콘솔 오류에서 뺀 401·429·403은 경로·상태로 좁힘, keyboard를 commander로 돌려도 d4 #21은 역할 제한 없음, 초점 되돌림은 `Overlay`가 연 시점 `activeElement`와 맞음, ⑦ 위치 글, T29 ③은 webpack 설정을 실제로 읽음).

| ID | 심각도 | 자리(파일:줄) | 지적 | Fix-By |
| --- | --- | --- | --- | --- |
| TR-01 | 참고 | `compliance-actions.spec.mjs:180`·`:210`, 계획 §5 | T2-8·T2-9가 처음부터 통과해도 된다. core 끈 무대 503 민감도는 구현 게이트가 '시험 결과'에 한 줄로 적는다 | 없음(구현 기록) |
| TR-02 | 낮음 | `keyboard.spec.mjs:283`·`:296-327` | ⑦ 이름은 '스위치와 상관없이'인데 끈 상태만 본다. 틀린 구현은 이미 잡혀 통과 기준이 아니다 | 없음(선택) |
| TR-03 | 낮음 | `keyboard.spec.mjs:308-309` | ⑦만 단독(`--grep`)으로 돌리면 사건 간격이 짧아 실패 글로 멈춘다. 실패 글이 까닭을 정확히 말해 오탐은 아니다 | 없음 |
| TR-04 | 참고 | `compliance-actions.spec.mjs:283-287`·`:357-359` | 재인증 토큰 머리 '그 요청 하나에만'은 응답 직후까지의 요청만 본다. ASVS 3.3.4 핵심은 잡는다 | 없음 |
| TR-05 | 참고 | `demo-build.test.mjs:80-91`(T29 ④) | 원본 글 정규식 시험이라 `demo={…}`의 다른 쓰임에 약하다. 앞 계획 T19·T27과 같은 합의된 꼴이고 화면 그림은 기존 T10·T10-2가 본다 | 없음 |
| TR-06 | 참고 | `DataRequestPanel`·`compliance.ts:308` | 제출 기록 막힘 까닭이 단추 `title`에만 있어 화면 낭독·터치에 약하다. 제품 접근성 후속 후보이고 이 묶음의 시험 결함은 아니다 | 없음 |

시작 2026-12-04T11:53+09:00, 끝 2026-12-04T11:57+09:00.

### 시험 이의 반영 리뷰(2026-12-04, claude-console-F-03-7-test-review)

**판정: 통과.** 대상은 `keyboard.spec.mjs` 이동 감쌈(이의 반영 커밋). 고칠 높음·보안·통과 기준 결함이 없다. 코드와 diff만 읽었다(무대 실행 없음).

- 고정 대기·경합: 고정 대기가 없다. `waitForEvent('requestfinished', { predicate: isAlertsList })`를 이동 전에 걸어 이동 중에 끝난 요청도 놓치지 않는다. 이 파일의 모든 이동이 도우미를 거쳐 다음 이동 때 앞 문서의 경보 요청은 늘 끝나 있다. 요청이 안 나가면 30초 뒤 시끄럽게 실패한다. 이동 자체가 실패하면 남은 기다림을 삼켜 처리 안 된 거부가 새지 않는다.
- 단언 강도: 바뀐 것은 이동 줄뿐이다. 콘솔 오류 0 단언, `?` 동작·초점·저장·Space 단언, WebKit CSP 보고를 정확한 글로 따로 세는 기존 방식이 그대로다.
- 진짜 오류 가림: 오류를 거르지 않고 이동 쪽에서 기다리므로 진짜 CORS·CSP 오류는 그대로 보인다.
- Chromium·Firefox 부작용: 없다. HTTPS 자동 로그인도 `waitForURL` 뒤에 /dashboard 셸의 경보 요청을 기다려 순서가 맞다.

| ID | 심각도 | 자리 | 지적 | Fix-By |
| --- | --- | --- | --- | --- |
| TR-07 | 낮음 | `keyboard.spec.mjs` ⑥ `/audit`→`/me`, ② `/me`→`/audit` 이동 | 경보 목록 말고 그 화면의 다른 데이터 요청은 기다리지 않는다. 관측된 실패가 경보 목록뿐이라 지금은 통과 기준이 아니다. 같은 WebKit 오류가 다른 요청에서 재발하면 그 응답을 더 기다린다 | 없음(재발 시 test) |
| TR-08 | 참고 | `navigateSettled` | `requestfinished`만 기다려 경보 요청이 `requestfailed`면 30초 타임아웃으로 실패한다. 의도한 시끄러운 실패다 | 없음 |
| TR-09 | 참고 | 계획 '계획과 다른 점' 10 | 기록이 정확하다 | 없음 |

시작 2026-12-04T16:45+09:00, 끝 2026-12-04T16:47+09:00.

## 시험 결과

구현 2026-12-04, `claude-console-F-03-7-impl`. 결과 문서는 `docs/review/browser-check/F-03-7/actual-server-close.md`다.

- **바꾼 파일**: `apps/console-host/src/pages/compliance/model/compliance.ts`(`complianceProblemMessage`의 403 `data-request-self-approval` 글, 미리 막힘 까닭과 한 상수), `apps/console-host/webpack.config.mjs`(`DefinePlugin` `__CONSOLE_DEMO__` = `PEAKET_CONSOLE_DEMO === '1'`), `apps/console-host/src/app/global.d.ts`(선언), `apps/console-host/src/shared/lib/demo-build.ts`(새, `isDemoBuild()`), `apps/console-host/src/pages/compliance/ui/ConnectedPage.tsx`(`const demo = isDemoBuild()`), `apps/README.md`(데모 빌드 한 줄), `tools/web-checks/console-commands/README.md`(새 절 '법정 조치 쓰기·명령 7 모의·한 글자 단축키', 실행 차례, WebKit 줄), 결과 문서와 시험이 찍은 갈무리 11장. **`stage.mjs`는 바꾸지 않았다**: F-03-5-close가 이미 core를 켜면 ops-svc에 core-svc와 같은 `PEAKET_INTERNAL_TOKEN`과 `PEAKET_CORE_HTTP_URL`을 준다(`opsEnvOf`, 다시 띄우기도 같은 함수, §4.2 첫 갈래). `stage-client.mjs`도 그대로다. 서비스·계약·마이그레이션은 바꾸지 않았다.
- **게이트 1(Docker 없이)**: `pnpm --filter @peaket/console-host typecheck` 통과. `pnpm --filter @peaket/console-host test`(`--test-concurrency=2`) 678/678 통과(T28 둘·T29 넷 포함). `pnpm exec eslint apps/console-host/src/pages/compliance apps/console-host/src/shared/lib/demo-build.ts apps/console-host/webpack.config.mjs apps/console-host/src/app/global.d.ts` 통과. 운영 빌드(`PEAKET_CONSOLE_DEMO` 없음)·데모 빌드(`=1`) 모두 성공: 바뀐 덩어리는 `main`·`scr-032` 둘뿐이고 법정 조치 덩어리의 데모 값이 데모 `!0`·운영 `!1`로 묶였다. 서비스 빌드 `turbo run build`(core·ops·identity·bundle) 14/14. `python -I -X utf8 tools/doc-check/check_all.py` 오류 0. `node tools/ci/ledger.mjs --batch F-03-7 --require` 통과.
- **게이트 2(Docker, 잠금 `wave-console-F-03-7-impl` 16:04:58~16:37:55)**:
  - `console-close`(core 켬, HTTP): Chromium **14/14 통과**(T2-8~T2-14, FE-T18 ①~⑦). Firefox는 첫 실행(`PEAKET_FIREFOX=system`, 정식 Firefox 160 BiDi)에서 T2-8이 두 번 실패했다(T2-9 실행 안 됨). 까닭은 시험 도구다: BiDi의 `fill`이 글 상자 값을 `value` 속성으로 바로 넣어 React `onChange`가 불리지 않아 사유가 빈 채 [노출 차단]이 눌렸다(화면 글 '사유는 1~2,000자입니다', POST 없음). 일회용 탐침으로 두 판을 견줘 확인했고, 이 PC의 Playwright 판 Firefox 157이 다시 떠서 그것으로 Firefox 프로젝트를 다시 돌려 **10 통과·4 건너뜀**(T2-10~T2-12·T2-14는 패스키 가상 인증기 때문에 건너뜀). 제품 결함 아님.
  - core 켠 무대 준비: 시작부터 '무대 준비 완료'까지 약 75초(`webServer.timeout` 600초 안).
  - TR-01 민감도: core 끈 무대에서 operator로 실제 로그인해 통보를 만들고 차단을 부르면 503 `compliance-core-unavailable`(일회용 탐침, 저장소에 남기지 않음). 같은 무대에서 T2-8은 첫 단언 'core를 켠 무대가 아니다 — PEAKET_CONSOLE_STAGE_CORE=1'로 실패했다.
  - 회귀(core 끔, HTTP): `console-commands` 5/5, `console-audit` 10/10(Chromium·Firefox).
  - `console-webkit`(HTTPS, core 끔) 두 번: 1차 8/9, 2차 7/9. `webkit-https` 둘과 FE-T18 ①③⑤⑥⑦은 두 번 모두 통과. **FE-T18 ②(두 번)·④(2차)가 실패**했고 모두 시험 끝의 콘솔 오류 0 단언(`keyboard.spec.mjs:184`·`:220`)이다. 단축키 동작 단언은 모두 지났다. 잡힌 것은 WebKit이 시험의 `reload`·`goto`로 취소된 경보 목록 요청(`GET /v1/ops/alerts`)을 'Fetch API cannot load … due to access control checks.'로 남긴 기록 하나(Playwright가 `pageerror`로 넘김)다. 콘솔은 그 실패를 `try/catch`로 삼키고 화면에 아무것도 보이지 않는다. **시험 이의**(Fix-By: test): WebKit의 '이동으로 취소된 요청' 보고를 `style-src-attr`처럼 따로 세거나, 옮기기 전에 첫 요청이 끝나기를 기다린다. 그래서 FE-T18의 WebKit 줄은 아직 통과로 적지 않는다.
- **2차 실행(시험 이의 반영 뒤, 시험 `2c9c16155`, 잠금 `wave-console-F-03-7-impl` 16:49:27~16:55:59)**: `console-close`의 FE-T18만(`--grep FE-T18`, core 켠 HTTP 무대) Chromium 7/7·Firefox(Playwright 판 157) 7/7 **14/14 통과**(2.0분). HTTPS로 다시 빌드한 뒤 `console-webkit` **9/9 통과**(FE-T18 ①~⑦ 일곱, `webkit-https` 둘, 3.5분, 알려진 `style-src-attr` 보고 7·3건은 시험이 따로 셈). 실패 없음(제품 결함·시험 이의·환경 실패 모두 0). 끝난 뒤 무대 컨테이너를 `docker rm -f -v`로 지웠고 콘솔 dist는 HTTP 빌드로 되돌렸다. FE-T18의 WebKit 줄은 이제 통과다.
- **드러난 제품 결함**: 새로 없다. 계획이 미리 찾은 둘(본인 승인 403 글, 데모 값 고정)을 고쳤다. 서비스 쪽 결함도 찾지 못했다.
- **알릴 것**: 회귀 실행(`console-audit`·`webkit-https`)이 앞 묶음 결과 문서의 갈무리 10장(`scr031-audit-*`, `scr032-compliance-{requests,incidents,access-reviews}-*`)을 새로 찍어 바꿨다. 이 묶음의 결과가 아니므로 커밋에 넣지 않는 것을 권한다.

## 검증

- (검증 담당이 채운다. 검증 커밋이 없으면 이 절은 이 줄로 둔다)

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-console-F-03-7-plan | claude-opus-5-5 | 2026-12-04T07:42+09:00 | 2026-12-04T08:16+09:00 |
| test | claude-console-F-03-7-test | claude-opus-5-5 | 2026-12-04T11:20+09:00 | 2026-12-04T11:52+09:00 |
| review | claude-console-F-03-7-test-review | claude-sonnet-5-5 | 2026-12-04T11:53+09:00 | 2026-12-04T16:47+09:00 |
| impl | claude-console-F-03-7-impl | claude-opus-5-5 | 2026-12-04T15:24+09:00 | 2026-12-04T17:00+09:00 |

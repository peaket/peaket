# CLEANUP-web-2026-12-24: 웹·파트너·알림·배포와 도구 정리

- **무엇**: 팬 웹, 파트너 화면, 알림, 배포와 도구 네 분야의 완성 장부 빈칸과 정리 목록을 훑고, 찾은 결함을 고친 기록이다.
- **가지**: `night4/web`(작업 폴더 `D:/ticketpass/.claude/worktrees/n4-web`). 함께 맡은 묶음 `HOT-391-sri-scope`(스크립트 무결성 범위, ADR-0547)도 여기 적는다.

## ① 장부 항목별 결과

완성 장부 도구가 공용 부품을 가리킨 행의 시험을 다른 곳의 시험으로 잘못 세고 있어 먼저 고쳤다(`tools/ci/ledger.mjs`). 그래서 '시험만 있고 ID가 어긋난' 행이 저장소 전체에서 953에서 775로 줄었다.

| 장부 | 시작 빈칸 | 지금 빈칸 | 시작 ID만 | 지금 ID만 |
| --- | --- | --- | --- | --- |
| notify | 33 | 24 | 124 | 23 |
| frontend | 14 | 8 | 41 | 31 |
| devops | 8 | 6 | 0 | 0 |
| verification | 30 | 15 | 4 | 5 |
| verification-tools | 0 | 0 | 7 | 1 |
| requirements | 8 | 4 | 0 | 0 |

빈칸은 93에서 57로, ID만은 176에서 60으로 줄었다. ID만의 큰 몫은 도구를 고쳐서 줄었고, 나머지는 시험을 쓰거나 이름을 단 것이다. 남은 빈칸 57은 아래와 같다.

- 구현이 없다: N-T1 ①~③, N-T2, N-T6, N-T7(대량 발송 몫), N-T9 ①~④, N-T10, N-T16 ①~⑤, FE-T23
- 측정·실제 환경이 필요하다: V-T8·10·12·14·15·29·33 ①~⑤·42, FE-T20, D-T20·21·24·31, notify 12.x(실제 인증서와 메시)
- 넓은 규칙이라 시험 하나로 닫지 않았다: NFR-014, NFR-018, POL-024, POL-040, D-T13, D-T15
- 아직 시험을 쓰지 못했다: N-T31, FE-T2(모든 전이), FE-T16, V-T32 ②③, V-T36(없앰으로 적을 것), notify 4.1.2·4.2.1, frontend 3.1.1·3.5.7·3.7.5·4.1.2

장부 파일(`docs/review/ledger/`)은 고치지 않았다. 감독이 `node tools/ci/ledger.mjs`로 다시 만들어야 `ledger --check`가 통과한다.

## ② 찾아 고친 결함

운영에서 막히는 것과 권한·개인정보가 먼저다. 돈 계산이 틀린 결함은 이 분야에서 찾지 못했다.

1. **운영 배포 값의 서비스 주소가 풀리지 않았다**. 다른 네임스페이스의 서비스를 짧은 이름으로 적은 곳이 열둘이었다(core·ops·payment·purchase·queue). 운영에서는 내부 호출이 모두 실패한다. 온전한 이름으로 바꾸고, 메시 생성기가 주소의 네임스페이스와 부르는 쪽 허용 목록까지 본다.
2. **web·partner 배포 단위가 뜨지 않는 시작 명령이었다**. 이미지에 없는 `dist/main.js`를 띄웠다. 이미지의 CMD와 같게 고치고 읽기 전용 루트에서 쓰는 자리를 열었다.
3. **알림이 두 번 가거나 안 가는 길**
   - 메일·문자 대행사가 시간 안에 답하지 않으면 '실패'로 보고 다시 보내 두 번 갈 수 있었다. 이제 '결과 모름'으로 두고 돈·보안·법정 통지만 한 번 더 보낸다.
   - 웹 푸시는 거절(400·413)도 다시 보냈고 429의 기다릴 시간을 무시했다.
   - 같은 사건이 두 번 와도 웹훅이 한 번만 간다(사건 키).
   - 밤 시간 판정이 바퀴 시작 시각만 봐서, 길어진 바퀴는 밤에 광고를 보낼 수 있었다.
   - 끝내 못 보낸 알림과 웹훅을 아무도 알 수 없었다. 지표와 SEV3 경보 둘을 더했다.
4. **스팸 신고가 와도 구독이 남았다**. 이제 그 구독을 지운다.
5. **내부 주소로 웹훅·푸시를 보내게 할 수 있던 길**. 사설·NAT64·6to4·문서용 주소를 한 목록으로 막고, 등록할 때도 이름을 풀어 본다.
6. **화면이 실패를 다른 말로 보이던 곳**: 대기실이 게이트웨이의 403(종류 없음)을 '다른 곳에서 이미 입장'으로 끝냈다. 이제 다시 시도한다.
7. **로그아웃하지 않고 떠난 브라우저에 지난 순번·재개 정보가 남았다**. 화면을 열 때 만료된 것을 지운다(FE-T13).
8. **HTML에 실린 우리 스크립트 태그 일부에 무결성 값이 없었다**(HOT-391). 빌드가 만든 HTML 215개 가운데 19개에 빠진 태그가 있었다(검색 화면은 16개 중 8개). 앞 서버가 채운다.
9. **동결 게이트의 빈틈**: 큰 온세일 창에서도 클러스터 애드온·정책·프로젝트만 바꾼 PR은 건너뛰었다.
10. 앱 서버의 계측 모듈을 읽지 못하면 까닭 없이 서버가 계속 떴다. 이제 끝낸다.
11. 공유 캐시가 무효화 시각을 읽지 못하면 '무효화한 적 없음'으로 답했다. 이제 지금 무효화된 것으로 답한다.
12. 라우트 생성기가 어느 게이트웨이에도 속하지 않는 계약 경로를 조용히 지나쳤다. 이제 멈춘다. 생성 파일 다섯의 계약 지문도 openapi보다 낡아 있어 다시 만들었다(첫머리 한 줄만 바뀜).
13. 공유 캐시가 붙기는 되는데 명령이 계속 거절되면 요청마다 연결을 새로 맺었다. 이제 간격을 늘린다.
14. **8일 뒤(2027-01-01)부터 깨질 통합 시험**: core-svc 선예매 명단 사본 시험이 절대 날짜를 썼다. 지금부터 7일 뒤로 바꿨다. 3월에 깨질 상품 시험도 같이 고쳤다.
15. 작은 것: 정산 지급·파트너 요청 키의 대체값이 `Math.random`이던 것(그 함수가 없는 옛 브라우저에서만 쓰였다), 입장 키 메일의 끝 문장, 예매 확정 문안의 `$&` 해석, 월렛 갱신 보류가 일본어·중국어 주소에서 안 되던 것, 자동완성 선택률 셈, 시험 ID 대조가 `W7-WIR-01`을 `WIR-01`로 세던 것, 느슨한 비교와 겹친 키를 막는 린트.

## HOT-391-sri-scope

- 결정과 남는 위험은 [ADR-0547](../../adr/0547-html-script-integrity-and-runtime-chunk-scope.md)에 있다.
- 결정문은 'CSP가 다른 출처를 막는다'를 전제로 한다. 캐시 화면은 그렇다. **요청 화면(추가 검증·결제)은 `'strict-dynamic'`이라, 이미 실행된 스크립트가 넣는 다른 출처 스크립트는 막지 않는다.** CSP를 느슨하게 한 것은 아니고 전부터 그랬다. 막으려면 출처 목록만 적은 CSP를 하나 더 붙이면 된다(⑤).
- 시험은 일부러 틀리게 한 세 경우(무결성 값을 뺀 태그, 다른 경로의 조각, 표에 없는 조각)를 잡고, 바이트를 바꾼 덩어리를 브라우저가 실행하지 않는 것을 본다.
- OPEN[51]을 지울 때 적을 한 줄: `OPEN[51] 닫음(2026-12-24, 소유자 결정 (가), ADR-0547): HTML에 실린 같은 출처 스크립트는 모두 integrity를 달고(앞 서버가 채움), 실행 중 넣는 조각은 같은 빌드의 /_next/static/만 된다. 우리 서버·CDN 자체의 변조는 실행 중 조각에서 잡지 못한다.`

## ③ 정리 목록 판정

내 분야로 가른 줄은 402개다. 60줄은 목록에 이미 닫힘 표시가 있어 다시 보지 않았다. 아래는 판정한 줄이다.

| 파일 | 줄 | 앞 60자 | 판정 | 근거 |
| --- | --- | --- | --- | --- |
| lane1-cleanup | 54 | 0.2.0 출시: 계약 깨짐 예외 승인 라벨 `breaking-approved`(docs/api/breaki | 안 고침 | infra에 라벨 정의가 없다. GitHub 저장소 설정이라 소유자 계정이 필요 |
| lane1-cleanup | 117 | PRF-202: 로컬 관측 스택에 kube-state-metrics가 없어 `kube_pod_status_r | 안 고침 | 로컬 관측 스택에 kube-state-metrics가 없다. 새 이미지 내려받기가 필요 |
| lane1-cleanup | 119 | PRF-202: Lease 실패가 로그로 드러나지 않는다(`packages/platform/src/lease | 안 고침 | lease.ts가 실패를 여전히 삼킨다. packages/platform이라 따로 정한다 |
| lane1-cleanup | 125 | CI 흔들림(214103ad, 실행 42707868451): 대기실 FE-T3 WebKit "T=0 두 호출 | 안 고침 | 흔들림 기록이다. 다시 날 때 볼 자료이고 지금 고칠 코드를 가리키지 않는다 |
| lane1-cleanup | 126 | CI 흔들림(c9ddbb9c, 실행 42697021230): 월렛 Lighthouse LCP 7,302ms가 | 안 고침 | 흔들림 기록이다. 다시 날 때 볼 자료이고 지금 고칠 코드를 가리키지 않는다 |
| lane1-cleanup | 153 | BAT-055(R-665, RV-06): partner-api CORS의 `X-Requested-With`와 | 안 고침 | 노출·허용 머리 목록 전체 대조는 남음 |
| lane1-cleanup | 154 | BAT-055(R-665, RV-10): gw-fan에 `www`의 `/_t/*` 라우트가 없고, 게이트웨이 | 이미 고쳐짐 | gw-fan.yaml 72~88행이 x-peaket-app을 x-peaket-origin-app으로 옮겨 승격한다 |
| lane1-cleanup | 155 | BAT-055(R-665, RV-15): `Vary: Origin`을 CloudFront 뒤 넷의 모든 응답 | 안 고침 | gw-fan.yaml 116·227행 그대로. CDN 적중률은 배포 뒤에 잰다 |
| lane1-cleanup | 158 | BAT-055(R-665, RV-22): web·partner `instrumentation.ts`의 `ca | 고침 | apps/web·partner/instrumentation.ts, instrumentation.test.mjs RV-22 |
| lane1-cleanup | 163 | BAT-055(R-665, RV-28): partner-api CORS `allowHeaders`에 결제사  | 안 고침 | gw-partner.yaml 365행부터 웹훅 서명 머리가 남아 있다 |
| lane1-cleanup | 164 | BAT-055(R-665, RV-30): 추적 경계의 경로 쿼리 떼기가 앞 글자가 시작·빈칸·따옴표·`(`일 | 고침 | packages/platform/src/trace-boundary.ts. 상대 경로와 다른 scheme은 그대로 |
| lane1-cleanup | 165 | BAT-055(R-665): web `POST /demo/pg-simulator/authenticate`는  | 안 고침 | 출처 확인이 없는 그대로. local·ci·demo의 흉내 결제에만 열린다 |
| lane1-cleanup | 168 | BAT-055(R-665, W7-SEC-05): 운영 정의가 프록시 이미지를 적지 않아 컨트롤러 기본값(태그 | 안 고침 | 다이제스트를 원격 등록소에서 조회해야 함(배포 단계) |
| lane1-cleanup | 169 | BAT-055(R-665, W7-SEC-06): 원본 확인 값 Secret이 `optional: true`라 | 결정 필요 | 00-common.yaml의 optional: true 여섯. 닫으면 Secret이 빠질 때 프록시가 뜨지 않는다 |
| lane1-cleanup | 171 | BAT-055(R-665, W7-CON-04): 프록시 Deployment가 게이트웨이마다 복제 1이고 HP | 안 고침 | 게이트웨이 복제 1, HPA·PDB 없음 그대로. 값은 배포 단계(HOT-450) 측정이 필요 |
| lane1-cleanup | 174 | BAT-055(R-665, W7-CON-07): 요청 중의 Lua 실행 오류는 Envoy가 오류 수만 세고  | 안 고침 | Lua 실행 오류를 보는 경보가 없다. 열림으로 둘지 정해야 한다 |
| lane1-cleanup | 175 | BAT-055(R-665, W7-CON-08): `cluster.mjs gateways`가 컨트롤러가 받지  | 안 고침 | 실패로 바꾸면 정상인 False 조건까지 걸릴 수 있어 kind에서 확인해야 한다 |
| lane1-cleanup | 176 | BAT-055(R-665, W7-CON-09): identity test-int '한 계정에 동시에 온 시도 | 안 고침 | 흔들림 기록이다. 다시 날 때 볼 자료이고 지금 고칠 코드를 가리키지 않는다 |
| lane1-cleanup | 181 | BAT-055(R-665, W7-COR-09): boot 단계 주석이 'partner(next start)' | 고침 | ci-web.yml 주석 |
| lane1-cleanup | 183 | BAT-055(R-665, W7-WIR-07): Lua가 교차 출처 필터보다 앞에서 직접 답해 `typ` 4 | 이미 고쳐짐 | 00-common.yaml direct_headers가 Access-Control-Allow-Origin을 단다 |
| lane1-cleanup | 184 | BAT-055(R-665, W7-WIR-08): 게이트웨이 Problem 본문은 BAT-060(HOT-410 | 고침 | queue-room/src/live/controller.ts, controller.test.mjs |
| lane1-cleanup | 185 | BAT-055(R-665, W7-WIR-10): 소비자 웹의 후기 운영자 조치가 `ops-api`를 쿠키와  | 안 고침 | 운영에서 켜는 호출자가 없다. 관제 콘솔로 옮길지 정해야 한다 |
| lane1-cleanup | 189 | BAT-055(R-665): platform O-T37 스캐너 가드 시험이 한 번 흔들렸다(다시 돌려 통과) | 안 고침 | 흔들림 기록이다. 다시 날 때 볼 자료이고 지금 고칠 코드를 가리키지 않는다 |
| lane1-cleanup | 191 | BAT-060(R-666, RV-06): 라우트 생성기가 다섯 API 호스트와 손으로 두는 호스트(`www` | 고침 | tools/ci/gateway-routes.mjs hostProblems, 시험 BAT-060 RV-06 |
| lane1-cleanup | 192 | BAT-060(R-666, RV-08): 운영에도 쓰는 컨트롤러 설정이 레이트 리밋 서비스·`shutdown | 안 고침 | 다이제스트를 원격 등록소에서 조회해야 함(배포 단계) |
| lane1-cleanup | 193 | BAT-060(R-666, RV-09): 경로별 시간 상한으로 게이트웨이가 만드는 504(와 502)가 Pr | 안 고침 | 00-common.yaml에 502·504 본문 바꾸기가 없다 |
| lane1-cleanup | 206 | BAT-060(R-666): `ledger.mjs --batch <묶음> --require`가 '다른 단계' | 안 고침 | ledger.mjs 29행이 다른 단계도 실패로 센다. --allow-unverified와의 관계를 정해야 한다 |
| lane1-cleanup | 208 | W8-L1-ci-fix2(R-668, 계획 6의 1): 뿌리 ESLint에 `no-dupe-keys`(객체의 | 고침 | eslint.config.mjs STRICT_CODE(no-dupe-keys, eqeqeq) |
| lane1-cleanup | 213 | W8-L1-ci-fix3(R-669, RV-4): `ci-kind.yml` 실패 때 단계의 `docker p | 안 고침 | ci-kind.yml 246·303행 그대로 |
| lane1-cleanup | 232 | W8-L1-ci-fix4(R-670, CI 흔들림): develop CI 실행 43907749815 1차에서 | 안 고침 | 흔들림 기록이다. 다시 날 때 볼 자료이고 지금 고칠 코드를 가리키지 않는다 |
| lane1-cleanup | 237 | W9-ci-route(R-677) 리뷰 낮음: docs/infra.md §4.1 게이트웨이 표(86행)의 g | 고침 | docs/infra.md 게이트웨이 표 |
| lane1-cleanup | 246 | W10-guards(R-682) RV-04 낮음: 확장자 목록에 `.jsx`가 없어 역할 확인의 시험 파일  | 안 고침 | 확장자 목록에 .jsx가 없다(지금 .jsx 파일도 없다) |
| lane1-cleanup | 260 | HOT-420(BAT-061 구현 메모): Envoy Gateway v1.10의 `envoyServiceAc | 안 고침 | envoyServiceAccount를 적지 않은 그대로. 메시 배포 때 정한다 |
| lane1-cleanup | 267 | HOT-400(BAT-057 §13-1): realtime-gw의 입장 토큰 묶음이 아직 정적(`PEAKET | 안 고침 | realtime-gw config.ts 74행이 아직 정적 묶음. 좌석 갈래 몫 |
| lane1-cleanup | 334 | F-09-3(RV093-14 낮음): 생성 파일 머리글 `generated by ...`를 단언하는 시험이  | 이미 고쳐짐 | data-platform.test.mjs 34행 GENERATED_HEADER |
| lane1-cleanup | 342 | F-09-4(2026-11-27 리뷰, RV094-19): D-T30 ③이 `mskRole`가 비어 있지 않 | 이미 고쳐짐 | platform-security.test.mjs 784행이 빈 mskRole을 본다. 그룹 와일드카드는 보지 않음 |
| lane1-cleanup | 356 | F-09-11(RV0911-22, 낮음): `OPS-440 ⑦`이 경보의 `interval`·`summary | 이미 고쳐짐 | f0911-canary.test.mjs 463행이 dashboard_url을 본다. interval·summary는 보지 않음 |
| lane1-cleanup | 378 | F-10-1(IR-03, 구현 리뷰 중간): `PEAKET_WEB_INTERNAL_URL`이 어느 배포 값에 | 결정 필요 | 메시 허용 표(ADR-0285 결정 9)에 core-svc → web 짝이 없다. ⑤-6 |
| lane1-cleanup | 395 | F-10-2(2026-11-26 구현 리뷰 낮음 IR-11): `deploy/workloads/image-w | 이미 고쳐짐 | image-worker values.yaml 39행 로컬 moto 5000 허용 |
| lane1-cleanup | 404 | 2026-12-04 F-04-9 게이트에서 본 남의 실패: `tools/web-checks` `corepac | 이미 고쳐짐 | budgets/routes.mjs 58행 |
| lane1-cleanup | 408 | CIFIX 2.8 곁가지: `packages/platform/bench/vt41/samples.mjs:48` | 이미 고쳐짐 | samples.mjs에 file:/// 판정이 없다 |
| lane2-cleanup | 8 | HOT-220: 좌석 층이 Layer 하나라 고르기만 바뀌어도 모든 구역 좌석을 다시 그리고, 좌석 끌기 중 | 안 고침 | 크기·속도 예산이라 측정 창(LCH-200)에서 다시 잰 뒤 정한다 |
| lane2-cleanup | 18 | HOT-300: 홈 첫 JS가 데이터 잇기로 170.8kB → 174.6kB(예산 170kB)가 됐다(기준선 | 안 고침 | 크기·속도 예산이라 측정 창(LCH-200)에서 다시 잰 뒤 정한다 |
| lane2-cleanup | 19 | HOT-291: 공연 상세 첫 JS가 BAS-220 뒤 186.5kB → 196.7kB로 늘었다(HOT-31 | 안 고침 | 크기·속도 예산이라 측정 창(LCH-200)에서 다시 잰 뒤 정한다 |
| lane2-cleanup | 26 | HOT-312: 검색 필터의 라디오를 화살표 키로 옮기면 키마다 주소가 바뀌고 검색이 일어난다(장르·예매 상 | 안 고침 | 라디오 변경마다 바로 검색하는 것이 그대로. 화면 동작 결정이 필요 |
| lane2-cleanup | 28 | HOT-321: 개발 서버(`next dev`, Turbopack)에서 로그인 경로 파일(`app/(requ | 이미 고쳐짐 | next.config.ts CONTRACTS_DIST가 빌드한 dist를 읽는다 |
| lane2-cleanup | 29 | HOT-321: 셸 머리의 로그아웃이 실제 `POST /logout` 폼이 되어, identity가 실패하면 | 결정 필요 | 로그아웃 실패 때 503 글자 화면을 정본(identity §2)이 정했다. 화면 안내로 바꾸려면 정본을 고친다 |
| lane2-cleanup | 30 | HOT-321: 홈 Lighthouse LCP 가운데 값이 6.16~6.25초로 한도 5,953ms(기준선  | 안 고침 | 크기·속도 예산이라 측정 창(LCH-200)에서 다시 잰 뒤 정한다 |
| lane2-cleanup | 33 | HOT-340 ①: 대기실 JS가 데이터 잇기로 20.2kB(gzip)가 됐다(정본 한도 50KB, 목표 1 | 안 고침 | 크기·속도 예산이라 측정 창(LCH-200)에서 다시 잰 뒤 정한다 |
| lane2-cleanup | 36 | HOT-342 ①: 공연 상세 첫 JS는 예산 검사(js.spec)로 201.4kB였다(사전 사람 확인 공급 | 안 고침 | 크기·속도 예산이라 측정 창(LCH-200)에서 다시 잰 뒤 정한다 |
| lane2-cleanup | 38 | HOT-343: 대기실 JS가 희망 조건·차례 알림으로 27.3kB(gzip)가 됐다(정본 한도 50KB,  | 안 고침 | 크기·속도 예산이라 측정 창(LCH-200)에서 다시 잰 뒤 정한다 |
| lane2-cleanup | 43 | HOT-291: 소비자 웹 첫 화면 CSS가 Pretendard 동적 서브셋의 `@font-face` 92개 | 안 고침 | 크기·속도 예산이라 측정 창(LCH-200)에서 다시 잰 뒤 정한다 |
| lane2-cleanup | 47 | FE-T35(R-378): CI의 Playwright Firefox에서 다크 흉내가 화면에 닿지 않아 Fir | 안 고침 | theme.spec.mjs 66행 건너뛰기 그대로. Firefox 확인이 필요 |
| lane2-cleanup | 52 | HOT-190: 올리기 422 ALT_INVALID를 늘 "대체 텍스트를 적어 주세요"로 보인다. 서버는 N | 안 고침 | ALT_INVALID 문구 하나 그대로 |
| lane2-cleanup | 72 | HOT-250: 창 안의 조건 없는 거부 규칙(판매 휴지 시간 등)이 단계 요약에서 명단 없는 PRESALE | 결정 필요 | salePhases가 명단 없는 거부 창도 PRESALE로 만든다(phases.ts 66행). 정본 ADR-0261 결정 3을 먼저 정해야 한다 |
| lane2-cleanup | 74 | BAT-040 R-659 리뷰 R040-3 중간: 명단 밖 알림이 켜져 ⑦이 "이 회차의 선예매 대상이 아닙 | 결정 필요 | 두 문장 가운데 무엇을 보일지 정본에 없다 |
| lane2-cleanup | 80 | BAT-170 R-660 리뷰 R170-4 낮음: 'use cache' 처리기의 `get`은 태그 시각을 못 | 고침 | use-cache-handler.mjs getExpiration, cache-store.test.mjs R170-4 |
| lane2-cleanup | 81 | BAT-170 R-660 리뷰 R170-5 낮음: 월렛 워커 `activate`가 늘 `clients.cla | 안 고침 | 첫 설치 때도 clients.claim을 부르는 것이 그대로다. 실제 브라우저로 첫 설치를 봐야 한다 |
| lane2-cleanup | 84 | BAT-170 R-660 동시 실행 다시 보기 W7L2-K12 중간(K2 미완·장애 몫, 웨이브 8 첫 계획 | 고침 | cache-store.mjs, 시험 W7L2-K12. 성한 샤드 연결도 함께 닫히는 부분은 그대로 |
| lane2-cleanup | 88 | BAT-170 R-660 잇기 다시 보기 W7L2-W9 낮음: `[ASVS v5.0.0-13.4.1]` 시험 | 안 고침 | ci-web에 ASVS 리포트 단계가 없다 |
| lane2-cleanup | 109 | BAT-165 R-663 정확성 W7L2-C2·잇기 W7L2-W3 중간: 브라우저에서 거른 후보(peek)를 | 고침 | suggestion-source.ts, 시험 W7L2-C2 |
| lane2-cleanup | 111 | BAT-170 R-663 정확성 W7L2-C10 낮음: 월렛 갱신 보류 화면 판정이 로케일 접두 `/en`만 | 고침 | update-hold.ts가 en·ja·zh 접두를 뗀다 |
| lane2-cleanup | 122 | BAT-165 R-663 흔들림 후보: core-svc `test/internal-notify.test.ts | 안 고침 | 흔들림 기록이다. 다시 날 때 볼 자료이고 지금 고칠 코드를 가리키지 않는다 |
| lane2-cleanup | 148 | BAT-171 R-696 리뷰 R171-4 낮음: 보이는 높이 320px 경계 값이 `@custom-vari | 안 고침 | globals.css 14·47행 두 곳 그대로 |
| lane2-cleanup | 150 | BAT-171 R-696 리뷰 R171-6 낮음: 재배치 시험의 화면 전용 숨김 거르기 `screenOnly | 안 고침 | screenOnly가 두 벌로 줄었으나 남음 |
| lane2-cleanup | 154 | BAT-171 R-696 브라우저 확인 실패(기존 결함, 접근성, 다음 화면 묶음에서 먼저): 본문 바로가기 | 이미 고쳐짐 | WebShell이 SkipLink(.pk-skip-link)를 쓴다 |
| lane2-cleanup | 162 | BAT-174 R-699 월렛 LCP 기준선: 이 묶음은 Lighthouse 판정을 다섯 번 가운데 값으로  | 안 고침 | 크기·속도 예산이라 측정 창(LCH-200)에서 다시 잰 뒤 정한다 |
| lane2-cleanup | 175 | W12-ci-web R-737 검증 남은 위험: 로컬에서 `apps/web/tsconfig.tsbuildin | 안 고침 | 로컬 빌드 찌꺼기 메모다. 고칠 코드가 없다 |
| lane2-cleanup | 184 | BAT-350 R-740 BAT-350 계획 12: ticket-svc 통합 시험이 `ci-node.yml` | 이미 고쳐짐 | ci-node.yml 156행 |
| lane2-cleanup | 191 | W12-dt50 R-746 RV-02 낮음: `packages/platform/test-int/tenant- | 안 고침 | 주석 두 곳 그대로(동작과 무관) |
| lane2-cleanup | 235 | F-05-3 화면 입구(동결 뒤 몫): SCR-042 [[ 우선 구매하기 ]] → queue-room `pr | 안 고침 | apps/web에 priorityGrantId를 싣는 코드가 없다. 서버만 되고 [우선 구매하기] 화면 입구가 없다 |
| lane2-cleanup | 245 | F-02-3 구현 리뷰 IR-05(중간): 승격 게이트의 운영 변경 범위가 `deploy/envs/prod/ | 고침 | freeze-gate.mjs ADDON, 시험 D-T2 ③ |
| lane2-cleanup | 251 | F-02-3 구현 리뷰 IR-11(낮음): 계획 §8의 `freeze_guard_skipped` 이벤트를 내 | 이미 고쳐짐 | guard.ts 108·124행, freeze-gate.mjs 24·305행 |
| lane2-cleanup | 253 | F-02-3 구현 리뷰 IR-13(낮음): `ARGOCD_PROJECTS`가 `deploy/projects/ | 고침 | f023-calendar.test.ts가 appprojects.yaml과 견준다 |
| lane2-cleanup | 254 | F-02-3 구현 리뷰 IR-14(낮음): 되돌리기 판정이 다이제스트 글자만 보고 `image.reposit | 이미 고쳐짐 | freeze-gate.mjs가 image.repository를 견준다(시험 IR-02 ④) |
| lane2-cleanup | 255 | F-02-3 구현 리뷰 IR-15(낮음): `FreezeCalendarStale`의 `runbook_url` | 이미 고쳐짐 | rb-28 앵커가 deploy에 남아 있지 않다 |
| lane2-cleanup | 258 | F-02-4 구현 리뷰 IR-07(중간, 그 밖): `tools/local/access-log-jobs.mj | 안 고침 | access-log-jobs.mjs의 fetch 두 곳에 시간 한도가 없다(관제 갈래와 겹침) |
| lane3-cleanup | 5 | BOT-055 브라우저 확인: 좌석 화면을 열 때마다 CSP 위반 `script-src eval`이 1건 생 | 이미 고쳐짐 | zod-jitless.ts |
| lane3-cleanup | 13 | BAT-200(BOT-090): 소셜 로그인 제공자 주소(`PEAKET_OIDC_*_ISSUER`)가 운영에 | 이미 고쳐짐 | page-headers.ts socialAuthOrigins가 틀린 꼴을 뺀다 |
| lane3-cleanup | 17 | BAT-202(BAS-011): Trivy 0.76.2(보안 수정판)는 게시 2주 규칙 때문에 0.76.1로 | 안 고침 | Trivy 0.76.1 그대로. 새 이미지 내려받기가 필요 |
| lane3-cleanup | 33 | BOT-047 브라우저 확인: 공연 상세의 콘솔 오류 한 줄. CSP의 `frame-src 'none' ht | 이미 고쳐짐 | security-headers.mjs 162~165행이 출처를 더할 때 'none'을 뺀다 |
| lane3-cleanup | 36 | BAT-205: 실제 Schema Registry 컨테이너로 등록·BACKWARD_TRANSITIVE를 확인 | 안 고침 | 실제 등록소와 클러스터가 필요(배포 단계) |
| lane3-cleanup | 52 | W8-ci-fix(W4): 언젠가 날짜가 지나 터질 고정 날짜 test-int 넷 — core-svc `ca | 고침 | queue-sale-eligibility-copy(2027-01-01에 깨질 것)와 shop-notify. catalog은 이미 날짜와 상관없게 되어 있다. seat-hold-ledger(2031)는 구매 갈래 몫이라 그대로 |
| lane3-cleanup | 55 | W8-audit2a(다시 보기 N2): 이전 판 행 고치기 정비 일(`review-purge-legacy`) | 안 고침 | maintenance.ts 그대로. packages/platform이라 따로 정한다 |
| lane3-cleanup | 83 | BAT-416(R-689) 검증 낮음: `tools/ci/trace-check.mjs`의 ID 정규식이 `W | 고침 | trace-check.mjs 정규식과 시험 |
| lane3-cleanup | 114 | F-05-1 RV-04 중간: 입장 키 알림 메일이 notify §4.7 끝 문장('내 티켓에서 확인하세요' | 고침 | fan-notification-worker.ts, internal-notify-ticket.http.test.ts |
| lane3-cleanup | 123 | F-06-7 데모 무대: 합본 Service가 queue gRPC 50052를 열지 않아 데모 값에 queu | 안 고침 | 데모 ops-svc 값에 queue gRPC 주소가 아직 없다 |
| lane3-cleanup | 153 | F-05-8 IR-11 중간: 계획 §6의 GAT-260 화면 시험 `apps/web/src/_pages/l | 이미 고쳐짐 | likes/model/live.test.mjs가 있다 |
| lane3-cleanup | 160 | F-05-10 IR-14 낮음: 서비스 워커 캐시 이름이 고정이고 activate에서 옛 캐시를 지우지 않는 | 이미 고쳐짐 | scanner.conf 12행에 wasm-unsafe-eval이 있다. 서비스 워커 캐시 이름 부분은 보지 않음 |
| lane4-cleanup | 9 | BAT-052(R-690) 입장 토큰 확인 규칙이 `packages/platform` `verifyAdmis | 안 고침 | purchase-svc가 verifyAdmissionToken을 쓰지 않는다. 구매 갈래 몫 |
| lane4-cleanup | 22 | BAT-075(R-704) 리뷰 정리 목록(원문은 계획 `docs/review/plans/BAT-075.md | 안 고침 | RV-02만 봄: onStopWork를 넘기는 서비스가 아직 없다 |
| lane4-cleanup | 29 | W12-ci-sec(R-733) 리뷰 RV-01 중간(`docs/infra.md` 데모 HTTPS 문장이 모 | 안 고침 | runner.mjs 201행 ignoreHTTPSErrors 그대로 |
| lane4-cleanup | 32 | W12-tools(R-736) 리뷰 RV-01 중간(`tools/local/demo-auth.mjs` `wr | 고침 | demo-auth.mjs writeSecretJson(새 파일 0600 뒤 이름 바꾸기). 줄 안의 다른 지적은 보지 않음 |
| lane4-cleanup | 34 | W12-mesh(R-738) 리뷰 RV-01 중간·보안 성격(기존): payment-svc `settleme | 이미 고쳐짐 | settlements.ts approveBatch가 approvals.verify로 ops 승인을 확인한다 |
| lane4-cleanup | 37 | 감독 넘김(2026-11-22): ops-svc·ticket-svc `test:integration`을 도는 | 이미 고쳐짐 | ci-node.yml 156·196행. 흔들림 부분은 보지 않음 |
| lane5-cleanup | 19 | 흔들린 시험(묶음과 무관, 따로 다시 돌리면 통과): core-svc `test/fill-search-gua | 안 고침 | 흔들림 기록이다. 다시 날 때 볼 자료이고 지금 고칠 코드를 가리키지 않는다 |
| lane5-cleanup | 33 | 시험: E-02 ops-svc 통합 시험이 CI `ci-node.yml` 통합 잡에 없다(TA-V15). 검 | 이미 고쳐짐 | ci-node.yml 196행. 놓친 통합 표본은 보지 않음 |
| lane5-cleanup | 61 | 흔들림 후보(부하 중 단위·통합 시간 초과, 단독 통과): payment `settlement-busines | 안 고침 | 흔들림 기록이다. 다시 날 때 볼 자료이고 지금 고칠 코드를 가리키지 않는다 |
| lane5-cleanup | 62 | 작업 폴더의 `apps/web/.next/types` 옛 빌드 산출물이 typecheck를 한 번 깨뜨렸다( | 안 고침 | 로컬 빌드 찌꺼기 메모다. 고칠 코드가 없다 |
| lane5-cleanup | 78 | 흔들림 후보: core `fill-search-guard`·`internal-notify(-ticket)`· | 안 고침 | 흔들림 기록이다. 다시 날 때 볼 자료이고 지금 고칠 코드를 가리키지 않는다 |
| lane5-cleanup | 117 | IR-01(중간): 소비자 웹 POL-037 고지가 `apps/web/src/_pages/booking-re | 이미 고쳐짐 | 실제 화면은 broker-notice.ts 한 원천. 미리보기 BookingResultPreview만 글을 따로 적는다 |
| lane5-cleanup | 118 | IR-02(중간): `apps/partner/src/_pages/sale-policy/ui/LiveSaleP | 이미 고쳐짐 | 그 화면이 바뀌어 pickRule 버튼이 없다 |
| lane5-cleanup | 119 | IR-03(낮음): `apps/partner/src/shared/lib/seller-notice.ts:17` | 안 고침 | productSellerNotice는 아직 시험만 쓴다 |
| lane5-cleanup | 120 | IR-04(낮음): `apps/partner/src/shared/lib/seller-notice.ts:37` | 안 고침 | seller-notice.ts 37행이 요약 문구 그대로. 법정 고지 문구라 원문 여부를 정해야 한다 |
| lane6-cleanup | 14 | F-04-12 IR-07 잔여(낮음): 응답 `notifiedHolderCount`가 알림에 실패한 받은 사 | 안 고침 | investigations.ts 1014·1044행이 받을 사람 수를 그대로 센다. 관제 갈래 몫 |
| lane6-cleanup | 173 | 2026-12-11 F-06-1-D4(R-1016) 끝: 예약 안내(월렛 안내)의 알림함 행을 적재 트랜잭션 | 이미 고쳐짐 | 목록이 끝났다고 적은 기록 줄이다 |
| lane6-cleanup | 194 | 2026-12-15 FIX-app-role-grants(높음, **구현·검사 R-1070**, 2026-12 | 이미 고쳐짐 | 목록에 구현·검사 R-1070으로 적혀 있다. 실제 PostgreSQL 실행은 보지 않음 |

아직 판정하지 않은 줄은 ⑦에 번호로 적었다.

## ④ ledger-notes에 적을 행

| 항목 | 상태 | 등급 | 정할 곳 | 근거·사유 |
| --- | --- | --- | --- | --- |
| N-T1 ①~③ | 미검증 | | 새 묶음 | 오픈 알림 대량 발송이 구현되지 않았다(⑤-1) |
| N-T6 | 미검증 | | 새 묶음 | 위와 같다 |
| N-T9 ①~④ | 미검증 | | 새 묶음 | 취소표 알림 대량 발송이 구현되지 않았다 |
| N-T10 | 미검증 | | 새 묶음 | 위와 같다 |
| N-T16 ①~⑤ | 미검증 | | 새 묶음 | 부정 예매 알림 길(SetFraudAppealView 받는 쪽)이 구현되지 않았다(⑤-2) |
| V-T33 ①~⑤ | 측정 | | 구간 측정 | ADR-0176, 성능 장부 2026-11-01-vt33 |
| V-T41 ①~③ | 측정 | | 구간 측정 | ADR-0176 결정 4 |
| V-T30 ① | 측정 | | 구간 측정 | 부하 시험이 필요하다 |
| V-T36 | 없앰 | | | notify N-T로 옮겼다 |
| D-T21·D-T24·V-T42·V-T8 | 미검증 | | 배포 단계 | 실제 GitHub·AWS가 필요하다 |
| D-T20 | 미검증 | | 배포 단계 | 실제 클러스터의 롤링 배포가 필요하다 |
| FE-T20 | 측정 | | 구간 측정 | 스캐너 판정 p95 |

`D-T21·D-T24·V-T42·V-T8`은 네 줄로 나눠 적어야 한다.

## ⑤ 소유자 결정

1. **오픈 알림·취소표 알림이 실제로는 가지 않는다.** 신청은 받고 화면은 '신청됨'으로 보이는데, 때가 됐을 때 보내는 코드와 표(`notification_broadcast`)가 없다. (가) 출시 전에 새 묶음으로 만든다(DB 표 추가 필요) (나) 만들 때까지 신청 버튼을 숨긴다. **추천: (가), 그 전에 화면을 열게 되면 (나).**
2. **부정 예매 소명·조치 알림이 가지 않는다.** ops-svc는 로그만 남기고(`LoggingFraudNotifier`), 팬이 소명 요청을 보는 `GET /v1/fraud-appeal-requests`를 처리하는 서비스가 없다. 표가 취소되거나 이용이 제한돼도 본인이 통지를 받지 못한다. (가) 새 묶음으로 만든다 (나) 그 전까지 조치 실행을 막는다. **추천: (가), 만들 때까지는 (나).**
3. **요청 화면의 스크립트 출처를 한 겹 더 막을지.** (가) 출처 목록만 적은 CSP를 하나 더 붙인다 (나) 지금대로 둔다. 보안을 조이는 쪽이지만 결제사 SDK가 부르는 출처를 실제 결제창으로 확인해야 한다. **추천: (가)를 결제사 시험 키로 확인한 뒤.**
4. **게이트웨이 원본 확인 Secret이 빠져도 조용히 뜬다**(L1:169). (가) 운영에서는 뜨지 않게 한다 (나) 지표로 알린다. **추천: (가).**
5. **파트너 웹훅 사건을 만드는 쪽이 없다.** 내부 입구만 있다. 1번과 같은 묶음에서 다루기를 추천한다.
6. **홈 캐시 무효화가 운영에서 꺼져 있다**(L1:378). core-svc가 부를 웹 주소가 배포 값에 없고, 메시 허용 표(ADR-0285 결정 9)에도 core-svc → web 짝이 없다. 배너와 공지를 고쳐도 웹 캐시가 만료될 때까지 옛 홈이 보인다. (가) 표에 `core-svc → web REST`를 한 짝 더하고 주소를 넣는다 (나) 만료에 맡긴다. **추천: (가).** 넣어 보고 메시 시험이 표 밖이라고 막는 것을 확인한 뒤 되돌려 두었다. 허용 규칙을 넓히는 일이라 결정이 필요하다.
7. ADR 초안: ADR-0285 결정 5의 주소 꼴 `<워크로드>-grpc:<포트>`는 같은 네임스페이스에서만 풀린다. '다른 네임스페이스는 `<워크로드>-grpc.<네임스페이스>.svc.cluster.local:<포트>`로 적는다'를 보충하기를 제안한다.

내가 정해서 넣은 것 하나: 로그인 수단 변경·계정 합침·약한 재인증 양도 알림을 '결과를 모르면 한 번 더 보낸다'에 넣었다(docs/planning/04의 '보안 알림', d5 §9.1.1). 드물게 두 통이 갈 수 있다.

## ⑥ 통합 시험(Docker)

알림 묶음의 통합 시험은 아래처럼 모두 돌렸다. 아직 돌리지 않은 것은 이름만 바꾼 둘이다: `services/ops-rt/test-int/ops-rt.int.test.ts`, `services/invariant-checker/test-int/invariants.int.test.ts`.

**실제로 돌린 것과 결과**(2026-12-24, 이 PC)

- 묶음 끝에 패키지 전체를 한 번씩 돌렸다: 소비자 웹(대기실 포함) 1,940개, 파트너 1,813개, 관제 콘솔 912개가 모두 통과했다. core-svc는 2,069개 가운데 2,068개 통과, 1개 실패였다. 실패는 이번에 쓴 시험의 결함이다. 정상 요청 기록은 10건에 1건만 남는데 늘 남는다고 보아, 운이 좋을 때만 통과했다. 모두 남기게 고친 뒤 그 파일 14개를 네 번 돌려 모두 통과했다. 고친 뒤 core-svc 전체를 다시 돌리지는 않았다.
- core-svc·web·partner·console-host·platform 타입 검사 통과.
- Playwright Chromium `csp/web.spec.mjs` 42개 통과. 처음에는 2개가 실패했고, 둘 다 화면이 바뀐 뒤 따라가지 못한 시험이었다. WebKit·Firefox는 돌리지 않았다.
- 배포·도구: 메시·배포 값 137개, 게이트웨이·라우트·GitOps·대조 210개, 장부·경보 52개, 데모·워크플로·린트 규칙 295개, 동결 게이트 26개, 동결 달력 13개, 데모 비밀(POSIX 권한 시험 셋은 Windows라 건너뜀) 통과. `pnpm lint` 통과. 문서 점검 오류 0.
- 그 밖: 검사기 26개, 결제사 흉내 33개, 티켓 도메인 6개, platform 추적·계측 54개와 타입 검사 통과.
- Docker 통합: 경보 규칙(promtool) 12개 통과. core-svc 8파일 84개 가운데 83개 통과, 1개 실패(새로 쓴 웹훅 임대 시험의 준비 자료에 판매자 행이 없었다). 고친 뒤 그 파일과 남은 여덟 파일을 함께 돌려 124개가 모두 통과했다.


## 공용·정본 파일 고친 것

- `packages/platform`: `src/trace-boundary.ts`의 정규식 한 줄(추적 글자에서 `=`·`:`·쉼표 뒤 경로의 쿼리도 지운다, RV-30)과 그 시험 파일 하나.
- `packages/contracts`·`docs/api`·`CLAUDE.md`: 고치지 않았다.
- `docs/architecture.md`: §11 목록에 ADR-0547 한 줄.
- 정본: `docs/frontend.md` §5.14.2, `docs/security/asvs/frontend.md` 3.6.1, `docs/features/notify.md` §11(지표 이름 둘), `docs/infra.md` §4.1(게이트웨이 표 한 칸, 생성기가 멈추는 경우 하나).

## ⑦ 남은 것

- 정리 목록에서 판정하지 않은 줄(번호):

- lane1: 16, 49, 139, 140, 141, 142, 143, 144, 145, 146, 147, 148, 149, 150, 151, 152, 156, 157, 160, 161, 162, 166, 167, 170, 172, 173, 177, 178, 179, 180, 186, 187, 188, 190, 194, 195, 196, 197, 198, 199, 200, 202, 203, 204, 205, 209, 210, 211, 214, 215, 216, 217, 218, 219, 220, 221, 222, 223, 224, 225, 226, 227, 228, 229, 230, 231, 235, 243, 244, 245, 261, 275, 288, 295, 310, 311, 312, 313, 314, 315, 321, 327, 328, 329, 331, 332, 333, 336, 338, 339, 340, 343, 344, 345, 346, 347, 348, 349, 351, 353, 357, 403, 405, 406, 407, 409, 410, 414, 425, 449, 473, 480, 482
- lane2: 11, 14, 16, 17, 21, 23, 25, 31, 32, 39, 40, 42, 44, 45, 51, 53, 54, 55, 56, 57, 60, 73, 83, 89, 113, 125, 126, 127, 128, 129, 130, 131, 147, 151, 170, 171, 172, 173, 174, 190, 202, 248, 252, 256, 259, 260, 261, 262, 276, 307, 313, 327, 328, 330, 340, 361, 365, 366, 369, 375, 405, 406, 407, 409, 416, 431, 432, 441, 448, 458, 467, 468, 472, 476, 482, 486, 490, 491, 492, 493, 532, 544, 554, 561, 572, 587, 589
- lane3: 10, 11, 12, 14, 16, 23, 31, 32, 53, 78, 82, 109, 137
- lane4: 5, 23, 26, 27, 28, 30, 33, 40, 71, 72
- lane5: 27, 41, 72
- lane6: 20, 28, 70, 72, 77, 83, 95, 156, 166

- 미구현이라 닫지 못한 규칙: ⑤-1·2·5, 관제 콘솔의 유휴 58분 경고(FE-T23, 관제 갈래 몫), 승격 PR의 이미지 취약점 기한 확인(D-T13), 알림 발송 단위의 바깥 나가기 규칙(V-T34 ⑤)과 웹훅 발송 배포 단위.
- 광고 발송기를 만들 때 `notify_ad_sent_quiet_hours_total` 경보(SEV2)를 함께 더해야 한다.
- ⑤-6을 (가)로 정하면 core-svc와 web의 Secret에 같은 `PEAKET_INTERNAL_TOKEN`도 넣어야 한다.
- 1월과 2월 날짜를 박아 둔 통합 시험이 더 있다(core-svc `rls`·`ops-event`·`sale-eligibility`·`partner-inbox` 등). 시스템 시계를 쓰면 그날부터 깨진다. 하나씩 보지 못했다.
- 스크립트 무결성 채우기의 지연은 재지 않았다. Chromium으로만 봤다.

# CLEANUP-web-2026-12-24: 웹·파트너·알림·배포와 도구 정리

- **무엇**: 팬 웹, 파트너 화면, 알림, 배포와 도구 네 분야의 완성 장부 빈칸과 정리 목록을 훑고, 찾은 결함을 고친 기록이다.
- **가지**: `night4/web`(작업 폴더 `D:/ticketpass/.claude/worktrees/n4-web`). 함께 맡은 묶음 `HOT-391-sri-scope`(스크립트 무결성 범위, ADR-0547)도 여기 적는다.

## ① 장부 항목별 결과

완성 장부 도구가 공용 부품을 가리킨 행의 시험을 다른 곳의 시험으로 잘못 세고 있어 먼저 고쳤다(`tools/ci/ledger.mjs`). 그래서 '시험만 있고 ID가 어긋난' 행이 저장소 전체에서 953에서 775로 줄었다.

| 장부 | 시작 빈칸 | 지금 빈칸 | 시작 ID만 | 지금 ID만 |
| --- | --- | --- | --- | --- |
| notify | 33 | 24 | 124 | 27 |
| frontend | 14 | 7 | 41 | 27 |
| devops | 8 | 6 | 0 | 0 |
| verification | 30 | 15 | 4 | 5 |
| verification-tools | 0 | 0 | 7 | 1 |
| requirements | 8 | 4 | 0 | 0 |

빈칸은 93에서 56으로, ID만은 176에서 60으로 줄었다. ID만의 큰 몫은 도구를 고쳐서 줄었고, 나머지는 시험을 쓰거나 이름을 단 것이다.

**표본 확인**: 도구를 고쳐서 저장소 전체에서 221행이 'ID만'에서 '자동 시험'으로 바뀌었다. 무작위로 30행을 골라 시험을 읽었다.

- **셋이 틀렸다(10%)**. 모두 알림 표다. 15.1.3은 좌석맵 편집 시험이, 8.1.1은 홈 캐시 시험이, 14.3.3은 파트너 로그인 시험이 대신하고 있었다. 둘은 기준의 절반만 본다(notify 16.3.1은 대행사 서명 성공 기록, offline-gate 7.4.3은 스캐너 세션 종료를 보지 않는다).
- 알림 표가 화면 앱의 모든 시험을 세던 것이 까닭이다. 알림 시험 파일만 세게 좁혔고, 16행이 'ID만'으로 돌아갔다. 그 가운데 시험이 정말 있는 것은 새로 쓰거나 ID를 달아 다시 닫았다. 그래서 ID만의 합계는 그대로 60이다.
- 표본 밖의 191행은 읽지 않았다.

**ID만 60행 가운데**

- 문서를 보라는 기준(암호 목록, 로그 목록, 키 관리 정책 등)은 자동 시험으로 닫을 일이 아니다. ledger-notes에 '사람 확인'으로 적기를 추천한다: notify 8.1.1·11.1.1·11.1.2·13.1.1·13.1.4·14.1.1·15.1.1·15.1.3·16.1.1, frontend 11.1.2·16.1.1.
- 배포가 한 번에 정하는 기준(notify 4.1.2·4.2.1·12.1.2·12.2.1·12.2.2·12.3.3·12.3.4·13.2.2·13.3.1·13.3.2·13.4.3)은 `night4/ops`와 `night4/gate`가 이미 시험에 ID를 달았다. 겹치지 않게 여기서는 달지 않았다. 세 갈래를 합치면 닫힐 것으로 보이지만 합친 나무에서 돌려 보지는 않았다.

남은 빈칸 56은 아래와 같다.

- 구현이 없다: N-T1 ①~③, N-T2, N-T6, N-T7(대량 발송 몫), N-T9 ①~④, N-T10, N-T16 ①~⑤, FE-T23
- 측정·실제 환경이 필요하다: V-T8·10·12·14·15·29·33 ①~⑤·42, FE-T20, D-T20·21·24·31, notify 12.x(실제 인증서와 메시)
- 넓은 규칙이라 시험 하나로 닫지 않았다: NFR-014, NFR-018, POL-024, POL-040, D-T13, D-T15
- 아직 시험을 쓰지 못했다: N-T31, FE-T2(모든 전이), FE-T16, V-T32 ②③, V-T36(없앰으로 적을 것), notify 12.1.3, frontend 3.1.1·3.5.7·4.1.2

**`tools/ci/ledger.mjs`를 고친 세 갈래를 맞추는 법**: `night4/web`, `night4/ops`, `night4/money`가 같은 곳을 고쳐 충돌한다. 셋을 합친 파일을 미리 만들어 시험 39개가 통과하는 것을 봤다. 관제·분석·포렌식·고객 지원 83행이 더 닫히고 되돌아간 행은 없다.

- 합친 파일: `C:/Users/ghwnd/AppData/Local/Temp/claude/s/798185520756/scratchpad/n4web/merge/ledger.mjs`와 같은 폴더의 `ledger.test.mjs`. 세 갈래를 합친 뒤 이 둘로 덮으면 된다. 임시 폴더이므로 오늘 합치지 않으면 아래 규칙으로 다시 만든다.
- `ASVS_FEATURE_FILES`는 두 갈래의 항목(notify, analytics, support)을 모두 둔다. 꼴은 '문서 → 정규식 하나'로 같다.
- 공용 부품은 web의 `sharedRefs`와 ops의 `deferredArea`를 합집합으로 쓴다. 돈 갈래의 `Object.hasOwn(NAME_ALIAS, …)`은 web의 `DOC_ALIAS` 조회 뒤에 넣는다.
- 시험은 두 갈래의 줄을 모두 남긴다. notify가 '빈 목록' 보기였던 줄 하나만 바꾼다. 합친 뒤에는 기본 영역이 빈 기능이 없다.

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
14. **해가 바뀌면 깨질 통합 시험**: ⑥의 '날짜' 절에 적었다.
15. 작은 것: 정산 지급·파트너 요청 키의 대체값이 `Math.random`이던 것(그 함수가 없는 옛 브라우저에서만 쓰였다), 입장 키 메일의 끝 문장, 예매 확정 문안의 `$&` 해석, 월렛 갱신 보류가 일본어·중국어 주소에서 안 되던 것, 자동완성 선택률 셈, 시험 ID 대조가 `W7-WIR-01`을 `WIR-01`로 세던 것, 느슨한 비교와 겹친 키를 막는 린트.

16. **운영에서 서비스 여덟이 시작하지 못하거나 다른 서비스를 부르지 못했다**. 시작 파일이 요구하는 값이 배포 값에 없었다(core·identity·ops·payment·purchase·queue·ticket·trust). 안쪽 주소와 토큰 발급자를 채웠다. purchase-svc는 gRPC 포트를 열지 않았다.
    - 이제 `deploy/workloads/test/start-env.test.mjs`가 서비스 원본에서 '없으면 멈추는 값'을 뽑아 배포 값과 견준다. 비밀·환경마다 다른 값·아직 못 채우는 값은 `deploy/workloads/start-env.yaml`에 까닭과 함께 적는다.
    - 같은 꼴을 보는 정적 시험의 범위: 주소의 네임스페이스·포트·부르는 쪽 허용(메시 생성기), 시작 명령과 이미지 CMD(web·partner), 시작에 필요한 값(위), 게이트웨이 프록시 설정 두 벌, 핫패스 목록 두 벌, 메시가 허용한 core gRPC 서비스가 업무 포트에 실리는지.
17. **예매 제한과 부정 예매 소명 요청이 운영에서는 팬 화면에 닿지 않았다**. ops-svc는 core의 업무 gRPC 포트로 부르는데, 받는 서비스 둘은 배포 값에 없는 전용 포트에만 열렸다. 업무 포트에 실었다.
18. 알림함 커서의 시각이 범위를 넘으면 500이던 것을 400으로 바꿨다.
19. 여러 값을 받는 조회 조건을 화면이 `a=1&a=2`로 보내 서버가 400으로 거절했다. 계약(쉼표)대로 보낸다(`packages/api-client/src/client.ts`).
20. 파트너의 회차 취소 요청이 다른 회차에도 앞 회차의 멱등 키를 다시 썼다. 회차마다 새로 만든다. 100명이 넘는 현장 스태프 명단은 잘려 보였다. 끝까지 읽는다.
21. 승격 게이트와 롤아웃 자동 중단의 핫패스 목록이 달랐다. 맞췄다.

## HOT-391-sri-scope

- 결정과 남는 위험은 [ADR-0547](../../adr/0547-html-script-integrity-and-runtime-chunk-scope.md)에 있다.
- 결정문은 'CSP가 다른 출처를 막는다'를 전제로 한다. 캐시 화면은 그렇다. **요청 화면(추가 검증·결제)은 `'strict-dynamic'`이라, 이미 실행된 스크립트가 넣는 다른 출처 스크립트는 막지 않는다.** CSP를 느슨하게 한 것은 아니고 전부터 그랬다. 막으려면 출처 목록만 적은 CSP를 하나 더 붙이면 된다(⑤).
- 시험은 일부러 틀리게 한 세 경우(무결성 값을 뺀 태그, 다른 경로의 조각, 표에 없는 조각)를 잡고, 바이트를 바꾼 덩어리를 브라우저가 실행하지 않는 것을 본다.
- OPEN[51]을 지울 때 적을 한 줄: `OPEN[51] 닫음(2026-12-24, 소유자 결정 (가), ADR-0547): HTML에 실린 같은 출처 스크립트는 모두 integrity를 달고(앞 서버가 채움), 실행 중 넣는 조각은 같은 빌드의 /_next/static/만 된다. 우리 서버·CDN 자체의 변조는 실행 중 조각에서 잡지 못한다.`

## ③ 정리 목록 판정

내 분야로 가른 줄은 402개다. 60줄은 목록에 이미 닫힘 표시가 있어 다시 보지 않았고, 나머지 342줄을 모두 판정했다: 안 고침 225, 이미 고쳐짐 78, 고침 27, 결정 필요 12.

'안 고침'은 문제가 남아 있거나 이번에 확인하지 못한 줄이다. 까닭 칸에 kind·실제 AWS·브라우저 측정이 필요한지, 다른 갈래 몫인지 적었다. 시험과 도구의 빈틈이 대부분이다.

| 파일 | 줄 | 앞 60자 | 판정 | 근거 |
| --- | --- | --- | --- | --- |
| lane1-cleanup | 16 | F-09-6-t2 구현 리뷰 IR-01(낮음): DAST 미끼 점검에서 High 0건일 때와 docker 시 | 안 고침 | 미끼 점검의 오류 글 문제 |
| lane1-cleanup | 49 | PRF-150 ①: 진행성 검사(seat_live 17초 등)는 주 1회 전수 검사에서만 돌아, 명세를 고친 | 안 고침 | 진행성 검사는 주 1회 전수에서만 돈다 |
| lane1-cleanup | 54 | 0.2.0 출시: 계약 깨짐 예외 승인 라벨 `breaking-approved`(docs/api/breaki | 안 고침 | infra에 라벨 정의가 없다. GitHub 저장소 설정이라 소유자 계정이 필요 |
| lane1-cleanup | 117 | PRF-202: 로컬 관측 스택에 kube-state-metrics가 없어 `kube_pod_status_r | 안 고침 | 로컬 관측 스택에 kube-state-metrics가 없다. 새 이미지 내려받기가 필요 |
| lane1-cleanup | 119 | PRF-202: Lease 실패가 로그로 드러나지 않는다(`packages/platform/src/lease | 안 고침 | lease.ts가 실패를 여전히 삼킨다. packages/platform이라 따로 정한다 |
| lane1-cleanup | 125 | CI 흔들림(214103ad, 실행 42707868451): 대기실 FE-T3 WebKit "T=0 두 호출 | 안 고침 | 흔들림 기록이다. 다시 날 때 볼 자료이고 지금 고칠 코드를 가리키지 않는다 |
| lane1-cleanup | 126 | CI 흔들림(c9ddbb9c, 실행 42697021230): 월렛 Lighthouse LCP 7,302ms가 | 안 고침 | 흔들림 기록이다. 다시 날 때 볼 자료이고 지금 고칠 코드를 가리키지 않는다 |
| lane1-cleanup | 139 | W7-L1-roles-check(R-643, RV-04): 구현 커밋이 시험 설정 파일(`services/* | 안 고침 | 지난 절차(시험·구현·검증 역할)의 검사다. 새 절차(ADR-0523, build·qa)는 roles-check의 다른 갈래로 보아 이 빈틈이 걸리지 않는다. 옛 묶음을 다시 열 때만 필요하다 |
| lane1-cleanup | 140 | W7-L1-roles-check(R-643, RV-06): 같은 Finding의 `Fix-By: test`  | 안 고침 | 지난 절차(시험·구현·검증 역할)의 검사다. 새 절차(ADR-0523, build·qa)는 roles-check의 다른 갈래로 보아 이 빈틈이 걸리지 않는다. 옛 묶음을 다시 열 때만 필요하다 |
| lane1-cleanup | 141 | W7-L1-roles-check(R-643): 바꾼 파일이 없는 `Fix-By: impl` 커밋(빈 커밋)이 | 안 고침 | 지난 절차(시험·구현·검증 역할)의 검사다. 새 절차(ADR-0523, build·qa)는 roles-check의 다른 갈래로 보아 이 빈틈이 걸리지 않는다. 옛 묶음을 다시 열 때만 필요하다 |
| lane1-cleanup | 142 | W7-L1-roles-testonly(R-653, RV-02): `tools/web-checks/`의 시각  | 안 고침 | 지난 절차(시험·구현·검증 역할)의 검사다. 새 절차(ADR-0523, build·qa)는 roles-check의 다른 갈래로 보아 이 빈틈이 걸리지 않는다. 옛 묶음을 다시 열 때만 필요하다 |
| lane1-cleanup | 143 | W7-L1-roles-testonly(R-653, RV-03): 코드 묶음에서 마지막 verify 뒤에 `t | 안 고침 | 지난 절차(시험·구현·검증 역할)의 검사다. 새 절차(ADR-0523, build·qa)는 roles-check의 다른 갈래로 보아 이 빈틈이 걸리지 않는다. 옛 묶음을 다시 열 때만 필요하다 |
| lane1-cleanup | 144 | W7-L1-roles-testonly(R-653, RV-04): '절을 바꿨다'는 글이 다르기만 하면 되어, | 안 고침 | 지난 절차(시험·구현·검증 역할)의 검사다. 새 절차(ADR-0523, build·qa)는 roles-check의 다른 갈래로 보아 이 빈틈이 걸리지 않는다. 옛 묶음을 다시 열 때만 필요하다 |
| lane1-cleanup | 145 | W7-L1-roles-testonly(R-653, M-09): 종류를 가를 때 doc을 `Batch-Kind | 안 고침 | 지난 절차(시험·구현·검증 역할)의 검사다. 새 절차(ADR-0523, build·qa)는 roles-check의 다른 갈래로 보아 이 빈틈이 걸리지 않는다. 옛 묶음을 다시 열 때만 필요하다 |
| lane1-cleanup | 146 | W7-L1-roles-testonly(R-653): RC-71('절 비교는 그 커밋의 첫 부모와 한다')의  | 안 고침 | 지난 절차(시험·구현·검증 역할)의 검사다. 새 절차(ADR-0523, build·qa)는 roles-check의 다른 갈래로 보아 이 빈틈이 걸리지 않는다. 옛 묶음을 다시 열 때만 필요하다 |
| lane1-cleanup | 147 | W8-L1-roles-implfirst(R-662, M-29): 밝히는 때를 가장 이른 `Batch-Orde | 안 고침 | 지난 절차(시험·구현·검증 역할)의 검사다. 새 절차(ADR-0523, build·qa)는 roles-check의 다른 갈래로 보아 이 빈틈이 걸리지 않는다. 옛 묶음을 다시 열 때만 필요하다 |
| lane1-cleanup | 148 | W8-L1-roles-implfirst(R-662, M-30): 정방향 시험 쪽 커밋이 막힌 경로를 첫 하나 | 안 고침 | 지난 절차(시험·구현·검증 역할)의 검사다. 새 절차(ADR-0523, build·qa)는 roles-check의 다른 갈래로 보아 이 빈틈이 걸리지 않는다. 옛 묶음을 다시 열 때만 필요하다 |
| lane1-cleanup | 149 | W8-L1-roles-implfirst(R-662, RV-01): 시험만·문서 묶음의 plan 커밋에 틀린  | 안 고침 | 지난 절차(시험·구현·검증 역할)의 검사다. 새 절차(ADR-0523, build·qa)는 roles-check의 다른 갈래로 보아 이 빈틈이 걸리지 않는다. 옛 묶음을 다시 열 때만 필요하다 |
| lane1-cleanup | 150 | W8-L1-roles-implfirst(R-662, RV-02): ⑤의 시험 파일 정의 `isTestPath | 안 고침 | 지난 절차(시험·구현·검증 역할)의 검사다. 새 절차(ADR-0523, build·qa)는 roles-check의 다른 갈래로 보아 이 빈틈이 걸리지 않는다. 옛 묶음을 다시 열 때만 필요하다 |
| lane1-cleanup | 151 | W8-L1-roles-implfirst(R-662): 다른 묶음 리뷰의 지적을 받아 이 묶음에서 고치는 리뷰 | 안 고침 | 지난 절차(시험·구현·검증 역할)의 검사다. 새 절차(ADR-0523, build·qa)는 roles-check의 다른 갈래로 보아 이 빈틈이 걸리지 않는다. 옛 묶음을 다시 열 때만 필요하다 |
| lane1-cleanup | 152 | W8-L1-roles-implfirst(R-662): 정방향 묶음 계획 파일의 '시험 결과' 절(구현 위에서 | 안 고침 | 지난 절차(시험·구현·검증 역할)의 검사다. 새 절차(ADR-0523, build·qa)는 roles-check의 다른 갈래로 보아 이 빈틈이 걸리지 않는다. 옛 묶음을 다시 열 때만 필요하다 |
| lane1-cleanup | 153 | BAT-055(R-665, RV-06): partner-api CORS의 `X-Requested-With`와 | 안 고침 | 노출·허용 머리 목록 전체 대조는 남음 |
| lane1-cleanup | 154 | BAT-055(R-665, RV-10): gw-fan에 `www`의 `/_t/*` 라우트가 없고, 게이트웨이 | 이미 고쳐짐 | gw-fan.yaml 72~88행이 x-peaket-app을 x-peaket-origin-app으로 옮겨 승격한다 |
| lane1-cleanup | 155 | BAT-055(R-665, RV-15): `Vary: Origin`을 CloudFront 뒤 넷의 모든 응답 | 안 고침 | gw-fan.yaml 116·227행 그대로. CDN 적중률은 배포 뒤에 잰다 |
| lane1-cleanup | 156 | BAT-055(R-665, RV-20): 리스너에는 들어왔지만 `Host`가 어느 라우트 호스트와도 맞지 않 | 안 고침 | kind에서만 확인할 수 있다 |
| lane1-cleanup | 157 | BAT-055(R-665, RV-21): gw-fan 구매 경로가 core-svc 쪽 정규식보다 앞서는 까닭 | 안 고침 | 라우트 앞뒤가 정렬 규칙에 기댄 그대로. 생성기는 겹치는 경로를 막는다 |
| lane1-cleanup | 158 | BAT-055(R-665, RV-22): web·partner `instrumentation.ts`의 `ca | 고침 | apps/web·partner/instrumentation.ts, instrumentation.test.mjs RV-22 |
| lane1-cleanup | 160 | BAT-055(R-665, RV-24): `exitAfterStartupFailure`가 '서버 안인가'를  | 안 고침 | Next.js 내부 환경 값에 기대는 그대로다. 판을 올릴 때 boot 시험이 본다 |
| lane1-cleanup | 161 | BAT-055(R-665, RV-26): VF-02 정적 시험이 '쿠키 인증 쓰기 라우트'를 jwt가 쿠키를 | 이미 고쳐짐 | admin-auth.test.mjs 92~100행이 파트너·관제 로그인과 갱신 라우트를 본다. 팬 토큰 갱신은 보지 않음 |
| lane1-cleanup | 162 | BAT-055(R-665, RV-27): gw-queue 프록시 설정(`peaket-proxy-queue`) | 고침 | deploy/gateways/test/proxy-parity.test.mjs |
| lane1-cleanup | 163 | BAT-055(R-665, RV-28): partner-api CORS `allowHeaders`에 결제사  | 안 고침 | gw-partner.yaml 365행부터 웹훅 서명 머리가 남아 있다 |
| lane1-cleanup | 164 | BAT-055(R-665, RV-30): 추적 경계의 경로 쿼리 떼기가 앞 글자가 시작·빈칸·따옴표·`(`일 | 고침 | packages/platform/src/trace-boundary.ts. 상대 경로와 다른 scheme은 그대로 |
| lane1-cleanup | 165 | BAT-055(R-665): web `POST /demo/pg-simulator/authenticate`는  | 안 고침 | 출처 확인이 없는 그대로. local·ci·demo의 흉내 결제에만 열린다 |
| lane1-cleanup | 166 | BAT-055(R-665, U04b): 브라우저 추적 값이 틀린 꼴이면 `traceparent`로 물러나는  | 안 고침 | 꼴이 틀린 브라우저 추적 값의 사례가 없다 |
| lane1-cleanup | 167 | BAT-055(R-665, U15): Envoy Gateway 설치 주소에 판 칸이 든다는 단위 단언이 없다 | 안 고침 | kind 설치의 해시 대조가 막는다 |
| lane1-cleanup | 168 | BAT-055(R-665, W7-SEC-05): 운영 정의가 프록시 이미지를 적지 않아 컨트롤러 기본값(태그 | 안 고침 | 다이제스트를 원격 등록소에서 조회해야 함(배포 단계) |
| lane1-cleanup | 169 | BAT-055(R-665, W7-SEC-06): 원본 확인 값 Secret이 `optional: true`라 | 결정 필요 | 00-common.yaml의 optional: true 여섯. 닫으면 Secret이 빠질 때 프록시가 뜨지 않는다 |
| lane1-cleanup | 170 | BAT-055(R-665, W7-CON-03): 원본 확인 두 값이 프록시 환경 값이라 Secret을 바꿔도 | 안 고침 | 원본 확인 값을 바꾸는 차례가 정본에 없다. 배포 단계에서 적는다 |
| lane1-cleanup | 171 | BAT-055(R-665, W7-CON-04): 프록시 Deployment가 게이트웨이마다 복제 1이고 HP | 안 고침 | 게이트웨이 복제 1, HPA·PDB 없음 그대로. 값은 배포 단계(HOT-450) 측정이 필요 |
| lane1-cleanup | 172 | BAT-055(R-665, W7-CON-05): 검색 IP 한도가 IPv6를 주소(/128)마다 세어 주소를 | 안 고침 | gw-fan.yaml 528·535행이 IP마다 센다. 측정 기록이 있어야 값을 정한다 |
| lane1-cleanup | 173 | BAT-055(R-665, W7-CON-06): identity-svc가 멈췄을 때 게이트웨이의 공개키 묶음 | 안 고침 | 공개키 다시 읽기 동작은 kind에서 봐야 한다 |
| lane1-cleanup | 174 | BAT-055(R-665, W7-CON-07): 요청 중의 Lua 실행 오류는 Envoy가 오류 수만 세고  | 안 고침 | Lua 실행 오류를 보는 경보가 없다. 열림으로 둘지 정해야 한다 |
| lane1-cleanup | 175 | BAT-055(R-665, W7-CON-08): `cluster.mjs gateways`가 컨트롤러가 받지  | 안 고침 | 실패로 바꾸면 정상인 False 조건까지 걸릴 수 있어 kind에서 확인해야 한다 |
| lane1-cleanup | 176 | BAT-055(R-665, W7-CON-09): identity test-int '한 계정에 동시에 온 시도 | 안 고침 | 흔들림 기록이다. 다시 날 때 볼 자료이고 지금 고칠 코드를 가리키지 않는다 |
| lane1-cleanup | 177 | BAT-055(R-665, W7-COR-03): Envoy가 span을 게이트웨이 수집기 Service로 바 | 안 고침 | 실제 수집기에서 확인해야 한다 |
| lane1-cleanup | 178 | BAT-055(R-665, W7-COR-05): 정적 시험이 요청의 라우트를 고르는 규칙(Exact > Pa | 안 고침 | gateways.test.mjs 170행의 우선순위가 그대로다. 권한 갈래가 이 파일을 고치고 있다 |
| lane1-cleanup | 179 | BAT-055(R-665, W7-COR-07): `web` 범위 규칙의 platform 모듈 목록에 `dea | 안 고침 | changes.mjs의 손 목록 그대로 |
| lane1-cleanup | 180 | BAT-055(R-665, W7-COR-08): 정본은 출처 확인 필터가 'Origin이 없으면 403'이라 | 안 고침 | Envoy의 실제 동작을 kind에서 봐야 한다 |
| lane1-cleanup | 181 | BAT-055(R-665, W7-COR-09): boot 단계 주석이 'partner(next start)' | 고침 | ci-web.yml 주석 |
| lane1-cleanup | 183 | BAT-055(R-665, W7-WIR-07): Lua가 교차 출처 필터보다 앞에서 직접 답해 `typ` 4 | 이미 고쳐짐 | 00-common.yaml direct_headers가 Access-Control-Allow-Origin을 단다 |
| lane1-cleanup | 184 | BAT-055(R-665, W7-WIR-08): 게이트웨이 Problem 본문은 BAT-060(HOT-410 | 고침 | queue-room/src/live/controller.ts, controller.test.mjs |
| lane1-cleanup | 185 | BAT-055(R-665, W7-WIR-10): 소비자 웹의 후기 운영자 조치가 `ops-api`를 쿠키와  | 안 고침 | 운영에서 켜는 호출자가 없다. 관제 콘솔로 옮길지 정해야 한다 |
| lane1-cleanup | 186 | BAT-055(R-665, W7-WIR-11): 화면 코드에 `traceparent`를 싣는 브라우저 계측이 | 안 고침 | telemetry/full.ts가 traceparent를 만들지만 화면이 싣지 않는다 |
| lane1-cleanup | 187 | BAT-055(R-665): 검증이 제안한 시험 둘을 더한다. ① Lua `direct_headers`와 ` | 이미 고쳐짐 | gateways.test.mjs 670·929행이 응답 머리를 본다. 따옴표 쿠키 시험은 보지 않음 |
| lane1-cleanup | 188 | BAT-055(R-665, W7-L1-roles-check R-643에서 넘어옴): kind 클러스터 이름을 | 안 고침 | PEAKET_CLUSTER를 쓰는 시험은 데모 무대에만 있다 |
| lane1-cleanup | 189 | BAT-055(R-665): platform O-T37 스캐너 가드 시험이 한 번 흔들렸다(다시 돌려 통과) | 안 고침 | 흔들림 기록이다. 다시 날 때 볼 자료이고 지금 고칠 코드를 가리키지 않는다 |
| lane1-cleanup | 190 | BAT-055(R-665): queue-admission §2 순서도는 로비 참가(`POST /lobby-p | 이미 고쳐짐 | queue-admission.md 52·143행이 대기열 진입과 입장 확정에서 확인한다고 적는다 |
| lane1-cleanup | 191 | BAT-060(R-666, RV-06): 라우트 생성기가 다섯 API 호스트와 손으로 두는 호스트(`www` | 고침 | tools/ci/gateway-routes.mjs hostProblems, 시험 BAT-060 RV-06 |
| lane1-cleanup | 192 | BAT-060(R-666, RV-08): 운영에도 쓰는 컨트롤러 설정이 레이트 리밋 서비스·`shutdown | 안 고침 | 다이제스트를 원격 등록소에서 조회해야 함(배포 단계) |
| lane1-cleanup | 193 | BAT-060(R-666, RV-09): 경로별 시간 상한으로 게이트웨이가 만드는 504(와 502)가 Pr | 안 고침 | 00-common.yaml에 502·504 본문 바꾸기가 없다 |
| lane1-cleanup | 194 | BAT-060(R-666, RV-10): 429 `Retry-After`를 요청 머리 `X-User-Id`가 | 이미 고쳐짐 | gw-queue.yaml 143·224·244행이 Retry-After를 상황별로 단다 |
| lane1-cleanup | 195 | BAT-060(R-666, RV-11): 한 경로를 메서드로 나눈 곳(`/v1/orders`, 후기 두 경로 | 안 고침 | 겹친 OPTIONS의 CORS가 같은지 보는 시험이 없다 |
| lane1-cleanup | 196 | BAT-060(R-666, RV-12): `/v1/tickets/{ticketId}/addons`(POST· | 안 고침 | architecture.md에 addons를 맡을 서비스가 없다 |
| lane1-cleanup | 197 | BAT-060(R-666, RV-17): 묶은 정규식(`peaket.io/match: merged`)의 갈래 | 안 고침 | mergeMatches에 길이 상한이 없다 |
| lane1-cleanup | 198 | BAT-060(R-666, RV-18): Lua가 내는 `/internal/` 404에 `X-Trace-Id | 안 고침 | 00-common.yaml 1102행이 404를 일부러 뺐다고 적는다. kind에서 봐야 한다 |
| lane1-cleanup | 199 | BAT-060(R-666, S12·D20): TRACE 라우트의 '원천 앞부분마다의 정규식'은 동작을 바꾸지 | 안 고침 | 동작을 바꾸지 않는 줄이다 |
| lane1-cleanup | 200 | BAT-060(R-666, D15): kind의 로컬 덧씌우기가 모든 백엔드를 대역 하나로 바꿔 백엔드 차이 | 안 고침 | kind 덧씌우기의 한계다. 정적 백엔드 대조가 지킨다 |
| lane1-cleanup | 202 | BAT-060(R-666): 다음 Docker 차례에 다시 볼 것 둘: D17(VF-D17로 상태를 먼저 단 | 안 고침 | kind 실행이 필요하다 |
| lane1-cleanup | 203 | BAT-060(R-666, RV-16): roles-check가 재현 시험이 이미 있는 시험인 지적(RV-0 | 안 고침 | 지난 절차(시험·구현·검증 역할)의 검사다. 새 절차(ADR-0523, build·qa)는 roles-check의 다른 갈래로 보아 이 빈틈이 걸리지 않는다. 옛 묶음을 다시 열 때만 필요하다 |
| lane1-cleanup | 204 | BAT-060(R-666, RV-16): roles-check가 다른 묶음 리뷰에서 넘어온 지적(BAT-05 | 안 고침 | 지난 절차(시험·구현·검증 역할)의 검사다. 새 절차(ADR-0523, build·qa)는 roles-check의 다른 갈래로 보아 이 빈틈이 걸리지 않는다. 옛 묶음을 다시 열 때만 필요하다 |
| lane1-cleanup | 205 | BAT-060(R-666): roles-check의 `[구성]` 검사가 review·verify 커밋이 웨이 | 안 고침 | 지난 절차(시험·구현·검증 역할)의 검사다. 새 절차(ADR-0523, build·qa)는 roles-check의 다른 갈래로 보아 이 빈틈이 걸리지 않는다. 옛 묶음을 다시 열 때만 필요하다 |
| lane1-cleanup | 206 | BAT-060(R-666): `ledger.mjs --batch <묶음> --require`가 '다른 단계' | 안 고침 | ledger.mjs 29행이 다른 단계도 실패로 센다. --allow-unverified와의 관계를 정해야 한다 |
| lane1-cleanup | 208 | W8-L1-ci-fix2(R-668, 계획 6의 1): 뿌리 ESLint에 `no-dupe-keys`(객체의 | 고침 | eslint.config.mjs STRICT_CODE(no-dupe-keys, eqeqeq) |
| lane1-cleanup | 209 | W8-L1-ci-fix2(R-668, RV-3·계획 6의 2): `loadtest` 범위 규칙이 `loadt | 안 고침 | changes.mjs가 도구 이름을 손으로 적는 그대로 |
| lane1-cleanup | 210 | W8-L1-ci-fix2(R-668, 계획 6의 3): 의존성을 설치하지 않고 도는 다른 잡(`docs-ch | 안 고침 | 훑어보기 과제다. 하지 않았다 |
| lane1-cleanup | 211 | W8-L1-ci-fix2(R-668, 계획 6의 4): `deploy/gateways/*.yaml`을 읽는  | 안 고침 | 훑어보기 과제다. 이번에 넣은 proxy-parity 시험은 생성 파일까지 읽는다 |
| lane1-cleanup | 213 | W8-L1-ci-fix3(R-669, RV-4): `ci-kind.yml` 실패 때 단계의 `docker p | 안 고침 | ci-kind.yml 246·303행 그대로 |
| lane1-cleanup | 214 | W8-L1-ci-fix3(R-669, RV-5): 포트 전달을 까닭으로 든 주석과 관용이 남았다. V-T31 | 안 고침 | kind 클러스터에서 확인해야 한다. 로컬·CI 시험 도구의 빈틈이고 제품에는 닿지 않는다 |
| lane1-cleanup | 215 | W8-L1-ci-fix3(R-669, RV-6): 이제 `cluster.mjs`가 만드는 모든 클러스터(게이 | 안 고침 | cluster.mjs에 포트가 이미 쓰인다는 안내가 없다 |
| lane1-cleanup | 216 | W8-L1-ci-fix3(R-669, RV-7·계획 6의 2): `ci-kind.yml`의 e2e 넷이 한  | 이미 고쳐짐 | ci-kind.yml 48·50·54·57행이 단계를 나눴다 |
| lane1-cleanup | 217 | W8-L1-ci-fix3(R-669, V-18·V-19): `cluster.mjs`의 잇는 곳 둘을 단위 시 | 안 고침 | kind 클러스터에서 확인해야 한다. 로컬·CI 시험 도구의 빈틈이고 제품에는 닿지 않는다 |
| lane1-cleanup | 218 | W8-L1-ci-fix3(R-669, 검증 '그 밖에 본 것'): 노드 포트에 받는 것이 없을 때(M-14· | 안 고침 | kind 클러스터에서 확인해야 한다. 로컬·CI 시험 도구의 빈틈이고 제품에는 닿지 않는다 |
| lane1-cleanup | 219 | W8-L1-ci-fix3(R-669, 검증 '마지막 검증'): CF3-08은 `cluster.mjs` `ga | 안 고침 | kind 클러스터에서 확인해야 한다. 로컬·CI 시험 도구의 빈틈이고 제품에는 닿지 않는다 |
| lane1-cleanup | 220 | W8-L1-ci-fix3(R-669, 계획 6의 1): v0 입구(`v0-forward`)와 v0 e2e도  | 안 고침 | kind 클러스터에서 확인해야 한다. 로컬·CI 시험 도구의 빈틈이고 제품에는 닿지 않는다 |
| lane1-cleanup | 221 | W8-L1-ci-fix4(R-670, RV-1): CF4-04가 덩어리가 실제로 부르는 해시 붙은 이름(`@ | 안 고침 | 운영 빌드 산출물 시험의 빈틈이다. 운영 빌드를 바꿔 가며 확인해야 한다 |
| lane1-cleanup | 222 | W8-L1-ci-fix4(R-670, RV-2·검증 X-08): CF4-02는 한 방향만 본다. ⓐ plat | 안 고침 | 운영 빌드 산출물 시험의 빈틈이다. 운영 빌드를 바꿔 가며 확인해야 한다 |
| lane1-cleanup | 223 | W8-L1-ci-fix4(R-670, RV-3): docs/frontend.md §5.18 '앱 서버 실행' | 안 고침 | 문서 표현의 확실함 문제 |
| lane1-cleanup | 224 | W8-L1-ci-fix4(R-670, RV-4): 계획 파일 '시험 이의' 계획 담당 판정 1이 `.mjs` | 안 고침 | 지난 계획 파일의 개수 오기다. 판정은 같다 |
| lane1-cleanup | 225 | W8-L1-ci-fix4(R-670, 검증 M-02): web 직접 의존성 없이 배열에만 여섯을 넣어도 이  | 안 고침 | 운영 빌드 산출물 시험의 빈틈이다. 운영 빌드를 바꿔 가며 확인해야 한다 |
| lane1-cleanup | 226 | W8-L1-ci-fix4(R-670, 검증 M-11·M-13): 시작 확인(R-2)이 standalone ` | 안 고침 | 운영 빌드 산출물 시험의 빈틈이다. 운영 빌드를 바꿔 가며 확인해야 한다 |
| lane1-cleanup | 227 | W8-L1-ci-fix4(R-670, 검증 보탬 관찰 1): 첫 JS(R-1)는 여섯 가운데 하나만 다시 묶 | 안 고침 | 운영 빌드 산출물 시험의 빈틈이다. 운영 빌드를 바꿔 가며 확인해야 한다 |
| lane1-cleanup | 228 | W8-L1-ci-fix4(R-670, 계획 6의 1): 고친 뒤에도 첫 JS가 한도에 0.1kB 붙어 있다( | 안 고침 | 크기 예산이라 측정 창(LCH-200)에서 다시 잰 뒤 정한다 |
| lane1-cleanup | 229 | W8-L1-ci-fix4(R-670, 계획 6의 2): 파트너 앱도 `serverExternalPackage | 안 고침 | partner next.config.ts 25행 그대로. 의존 선언을 더해야 해서 잠금 파일이 바뀐다 |
| lane1-cleanup | 230 | W8-L1-ci-fix4(R-670, 계획 6의 3): `serverExternalPackages`에 적은  | 안 고침 | 운영 빌드 산출물 시험의 빈틈이다. 운영 빌드를 바꿔 가며 확인해야 한다 |
| lane1-cleanup | 231 | W8-L1-ci-fix4(R-670, 계획 7): web/budgets Lighthouse 단계에서 stan | 안 고침 | 운영 빌드 산출물 시험의 빈틈이다. 운영 빌드를 바꿔 가며 확인해야 한다 |
| lane1-cleanup | 232 | W8-L1-ci-fix4(R-670, CI 흔들림): develop CI 실행 43907749815 1차에서 | 안 고침 | 흔들림 기록이다. 다시 날 때 볼 자료이고 지금 고칠 코드를 가리키지 않는다 |
| lane1-cleanup | 235 | W9-fix2(R-678) §9 다시 보기 N2 낮음: 합본 유예 시험(chart G2)과 자식 대기 시험( | 안 고침 | chart.test.mjs 536행이 자식 수를 손으로 적는다 |
| lane1-cleanup | 237 | W9-ci-route(R-677) 리뷰 낮음: docs/infra.md §4.1 게이트웨이 표(86행)의 g | 고침 | docs/infra.md 게이트웨이 표 |
| lane1-cleanup | 243 | W10-guards(R-682) RV-01 중간: 기록 크기가 1로 끝나는 길은 `records.mjs -- | 안 고침 | CI가 records.mjs --check를 돌리지 않는 그대로다. 기록 파일은 감독 몫이라 켜면 갈래 커밋이 빨개진다 |
| lane1-cleanup | 244 | W10-guards(R-682) RV-02 중간: `promisify(execFile)`를 변수에 담은 꼴, | 안 고침 | 목록에 적힌 대로 저장소에 그런 호출이 없다 |
| lane1-cleanup | 245 | W10-guards(R-682) RV-03·VF-X20·VF-X22 낮음: 호출 괄호 안 어디든 통과하는 ` | 안 고침 | 검사 도구의 빈틈 그대로 |
| lane1-cleanup | 246 | W10-guards(R-682) RV-04 낮음: 확장자 목록에 `.jsx`가 없어 역할 확인의 시험 파일  | 안 고침 | 확장자 목록에 .jsx가 없다(지금 .jsx 파일도 없다) |
| lane1-cleanup | 260 | HOT-420(BAT-061 구현 메모): Envoy Gateway v1.10의 `envoyServiceAc | 안 고침 | envoyServiceAccount를 적지 않은 그대로. 메시 배포 때 정한다 |
| lane1-cleanup | 261 | 게이트 교훈(BAT-010): `docs/api/openapi.yaml`을 고치는 묶음은 게이트에 `node | 이미 고쳐짐 | 절차 메모다. gateway-routes --check는 CI 시험(D-T42)이 본다 |
| lane1-cleanup | 267 | HOT-400(BAT-057 §13-1): realtime-gw의 입장 토큰 묶음이 아직 정적(`PEAKET | 안 고침 | realtime-gw config.ts 74행이 아직 정적 묶음. 좌석 갈래 몫 |
| lane1-cleanup | 275 | 시험(BAT-057 구현): 이 PC에서 `node --test "tools/ci/*.test.mjs"` 전 | 안 고침 | 이번에도 tools/ci 전체를 한 번에 돌리지 않았다. 시간 문제라 코드 판정이 아니다 |
| lane1-cleanup | 288 | BAT-059(R-741, R059-3): ADR-0333 결정 1의 '합본은 브로커 주소를 지운다'가 코드 | 안 고침 | service-worker.ts 27행이 홀드 모드에서만 지운다. 로컬 합본만 |
| lane1-cleanup | 295 | BAT-059(R-741, R059-13): `trustedTerminatedAt`의 기준 Kafka 시각은 | 안 고침 | control.ts 52행 그대로. 같은 단위로 함께 틀리는 경우만 남는다 |
| lane1-cleanup | 310 | F-09-10(RV0910-04, 중간): 카나리 단계 시험이 정수(5.5)·엄격 증가(50,50,100 동 | 안 고침 | rollout.yaml이 int로 잘라 5.5를 5로 받는다. 나머지 둘(동률·1초 미만)은 막는다 |
| lane1-cleanup | 311 | F-09-10(RV0910-05, 중간): NodePool `peaket.io/pool` 라벨을 객체 `me | 이미 고쳐짐 | platform-addons.test.mjs 109행이 노드 라벨을 본다 |
| lane1-cleanup | 312 | F-09-10(RV0910-06, 중간): ArgoCD Application 시험이 `destination. | 이미 고쳐짐 | platform-addons.test.mjs assertApplication 38~58행 |
| lane1-cleanup | 313 | F-09-10(RV0910-07, 낮음): 정본 §3.1의 일반 풀 notify 워커·데이터 풀 원본 적재  | 이미 고쳐짐 | platform-addons.test.mjs 115행이 Spot을 켜지 않는 까닭을 적는다 |
| lane1-cleanup | 314 | F-09-10(RV0910-08, 낮음): NodePool `limits`를 ResourceQuota의 `r | 안 고침 | 노드 풀 한도의 해석 문제다. 배포 전 용량 계산 때 정한다 |
| lane1-cleanup | 315 | F-09-10(RV0910-09, 낮음): 시험 파일 머리 주석이 옛 카나리 값(10/50/100·60/12 | 이미 고쳐짐 | chart.test.mjs에 옛 값이 없다 |
| lane1-cleanup | 321 | F-09-8(RV098-06, 2026-11-26, 중간·그 밖): `fe21934d` 이후 kind 실패를 | 안 고침 | kind 실행 기록이 필요하다 |
| lane1-cleanup | 327 | F-09-3(RV093-07 중간): `F09-3-GEN-01`이 생성 파일 아홉 가운데 셋만 견준다. 나머 | 이미 고쳐짐 | data-platform.test.mjs 732행이 생성 파일 목록 전체를 견준다 |
| lane1-cleanup | 328 | F-09-3(RV093-08 중간): `topicOverrides`의 `cluster`와 생성 `topics | 이미 고쳐짐 | data-platform.test.mjs 787~789·840행 |
| lane1-cleanup | 329 | F-09-3(RV093-09 중간): `F09-3-NEG-06`이 전역 `podIdentityHasKafka | 이미 고쳐짐 | data-platform.test.mjs NEG-06이 kafka-cluster:*를 넣어 본다 |
| lane1-cleanup | 331 | F-09-3(RV093-11 중간): `maxPods` 40·12를 F-09-3 계약에 고정했다. 2.12. | 이미 고쳐짐 | data-platform.test.mjs 394행이 maxPods를 비워 둔다 |
| lane1-cleanup | 332 | F-09-3(RV093-12 중간): ROLE-02/03이 `_app_clone` 값·나머지 서비스 main | 이미 고쳐짐 | data-platform.test.mjs 579~597행이 _app_clone과 _ddl을 본다 |
| lane1-cleanup | 333 | F-09-3(RV093-13 낮음): 통합 시험 ③ 주석의 '지금 세대(second)'와 코드(`third` | 이미 고쳐짐 | secret-rotation.int.test.ts 159행 주석이 third다 |
| lane1-cleanup | 334 | F-09-3(RV093-14 낮음): 생성 파일 머리글 `generated by ...`를 단언하는 시험이  | 이미 고쳐짐 | data-platform.test.mjs 34행 GENERATED_HEADER |
| lane1-cleanup | 336 | F-09-4(2026-11-27 리뷰, RV094-13): 이 기능의 TLS 시험은 CloudFront 시청 | 이미 고쳐짐 | 목록이 2026-11-27에 고쳤다고 적었다 |
| lane1-cleanup | 338 | F-09-4(2026-11-27 리뷰, RV094-15): D-T30·D-T34가 F-09-3과 겹치는데 공 | 이미 고쳐짐 | platform-security.mjs 577행이 peaket-data.yaml을 읽는다 |
| lane1-cleanup | 339 | F-09-4(2026-11-27 리뷰, RV094-16): D-T34는 로컬에서 PgBouncer와 moto | 안 고침 | 통합 시험이 교체를 두 번만 돌린다. moto Secrets Manager 경로는 배포 단계에서 본다 |
| lane1-cleanup | 340 | F-09-4(2026-11-27 리뷰, RV094-17): `platform-security.mjs`의 끝  | 이미 고쳐짐 | 끝 코드 2 시험이 있다(1113행). 내보내기 이름 시험은 없다 |
| lane1-cleanup | 342 | F-09-4(2026-11-27 리뷰, RV094-19): D-T30 ③이 `mskRole`가 비어 있지 않 | 이미 고쳐짐 | platform-security.test.mjs 784행이 빈 mskRole을 본다. 그룹 와일드카드는 보지 않음 |
| lane1-cleanup | 343 | F-09-11(2026-11-27 시험 반영): RV0911-09·11~15·17·18·22~26은 `dep | 이미 고쳐짐 | 목록이 이력으로 남긴다고 적은 줄이다 |
| lane1-cleanup | 344 | F-09-11(RV0911-09, 중간): 기존 `service.pdb.maxUnavailable: 1` 기 | 이미 고쳐짐 | values.yaml의 pdb 두 값이 null이고 f0911-canary.test.mjs 333~351행이 minAvailable을 본다 |
| lane1-cleanup | 345 | F-09-11(RV0911-11, 중간): `count`·`interval`·`failureLimit`는 오 | 이미 고쳐짐 | f0911-canary.test.mjs 214~226·306~324행 |
| lane1-cleanup | 346 | F-09-11(RV0911-12, 중간): 판정 불가 경보의 `for: 5m` [가정]을 단언하지 않아 `0 | 이미 고쳐짐 | f0911-canary.test.mjs 209·454행이 for: 5m을 본다 |
| lane1-cleanup | 347 | F-09-11(RV0911-13, 중간): `service.rollout.analysis.enabled=tr | 이미 고쳐짐 | rollout.yaml 1행이 렌더를 멈춘다 |
| lane1-cleanup | 348 | F-09-11(RV0911-14, 중간): 100% 뒤 단계가 없다는 것만 보고 100% 단계 자체에 `an | 이미 고쳐짐 | f0911-canary.test.mjs 322행이 100% 단계에 분석이 없는지 본다 |
| lane1-cleanup | 349 | F-09-11(RV0911-15, 중간): 오류 경계값이 정확히 2배인 경우(2.0% 대 1.0%, 통과해야 | 이미 고쳐짐 | f0911-canary.test.mjs 180~201·218행이 경계 값을 본다 |
| lane1-cleanup | 351 | F-09-11(RV0911-17, 중간): admission-ctrl·그림자 값 파일을 `helm templ | 이미 고쳐짐 | f0911-canary.test.mjs 44행이 값 파일을 -f로 렌더한다 |
| lane1-cleanup | 353 | F-09-11(RV0911-19, 중간): 정본은 카나리 자동 중단 경보를 `rollout_aborted_t | 이미 고쳐짐 | F-09-11-canary-abort(R-1076)가 peaket_canary_rollout_aborted 경보를 더했다 |
| lane1-cleanup | 356 | F-09-11(RV0911-22, 낮음): `OPS-440 ⑦`이 경보의 `interval`·`summary | 이미 고쳐짐 | f0911-canary.test.mjs 463행이 dashboard_url을 본다. interval·summary는 보지 않음 |
| lane1-cleanup | 357 | F-09-11(RV0911-23, 낮음): 그림자 egress가 포트 6379·9090만 보고 목적지(`na | 이미 고쳐짐 | f0911-canary.test.mjs 426행이 나가는 곳의 목적지를 본다 |
| lane1-cleanup | 378 | F-10-1(IR-03, 구현 리뷰 중간): `PEAKET_WEB_INTERNAL_URL`이 어느 배포 값에 | 결정 필요 | 메시 허용 표(ADR-0285 결정 9)에 core-svc → web 짝이 없다. ⑤-6 |
| lane1-cleanup | 395 | F-10-2(2026-11-26 구현 리뷰 낮음 IR-11): `deploy/workloads/image-w | 이미 고쳐짐 | image-worker values.yaml 39행 로컬 moto 5000 허용 |
| lane1-cleanup | 403 | F-04-9 넘김(계획 §17.8): [파일 불러오기]·[이 시나리오 내려받기] 화면 연결과 거절 때 '아무 | 안 고침 | 포렌식 화면 연결은 관제 갈래 몫 |
| lane1-cleanup | 404 | 2026-12-04 F-04-9 게이트에서 본 남의 실패: `tools/web-checks` `corepac | 이미 고쳐짐 | budgets/routes.mjs 58행 |
| lane1-cleanup | 405 | CIFIX-2(2026-12-04 감독, 다음 CI 고침 묶음): ① tools-check 뒤 단계 기존 실 | 안 고침 | 지난 CI 실패의 기록이다. 데모 nginx 몫은 의도한 값이다 |
| lane1-cleanup | 406 | CIFIX 검증 낮음 L-1: `tools/ci/staging-infra.mjs` `escapeRegExp` | 안 고침 | 시험이 아직 없다 |
| lane1-cleanup | 407 | CIFIX 검증 낮음 L-2: `tools/ci/gitleaks.toml` 허용 범위 두 곳(결제 흉내 번호 | 안 고침 | 허용 범위를 좁히면 시험 자료를 함께 바꿔야 한다. 실제 비밀 꼴은 잡힌다 |
| lane1-cleanup | 408 | CIFIX 2.8 곁가지: `packages/platform/bench/vt41/samples.mjs:48` | 이미 고쳐짐 | samples.mjs에 file:/// 판정이 없다 |
| lane1-cleanup | 409 | CIFIX-3(2026-12-04 감독, 다음 CI 고침 묶음, CIFIX-2 계획 2.7·검증·PR #79 | 안 고침 | CI(Linux)에서만 나던 실패다. 이 PC에서 확인할 수 없다 |
| lane1-cleanup | 410 | CIFIX-2 시험 이의 1: `services/purchase-svc/test-int/relay-app.i | 결정 필요 | 릴레이의 지표 형식을 정본이 정하지 않았다 |
| lane1-cleanup | 414 | CIFIX-4(2026-12-04 감독, 다음 CI 고침 묶음, CIFIX-3 초안 PR #80 실행 472 | 이미 고쳐짐 | shop-notify.int.test.ts 122·295행. 이번에 실제로 돌려 통과했다 |
| lane1-cleanup | 425 | 고침·기록: `tools/local/e2e/kyverno-metrics.e2e.mjs`가 `metrics`가 | 이미 고쳐짐 | 목록이 고쳤다고 적은 기록 줄이다 |
| lane1-cleanup | 449 | 화면: 5xx 뒤에도 조회가 사실을 답하므로 좌석 바꾸기의 다시 보내기(ADR-0511)를 '한 번 다시 보 | 안 고침 | 좌석 갈래 몫 |
| lane1-cleanup | 473 | IR-03(낮음): 통합 시험의 `patient`(`services/purchase-svc/test-int/ | 안 고침 | 좌석 갈래가 redis.ts를 고치고 있다 |
| lane1-cleanup | 480 | IR-03(낮음): 연결 라이브러리의 `TimeoutError`가 503이 아니라 그대로 올라간다(위 FIX | 안 고침 | 좌석 갈래가 redis.ts를 고치고 있다 |
| lane1-cleanup | 482 | 낡은 시험 하나: ops-svc `test-int/ops-alerts-list.int.test.ts`의 F- | 이미 고쳐짐 | ops-alerts-list.int.test.ts 105행이 다섯 역할을 200으로 본다 |
| lane2-cleanup | 8 | HOT-220: 좌석 층이 Layer 하나라 고르기만 바뀌어도 모든 구역 좌석을 다시 그리고, 좌석 끌기 중 | 안 고침 | 크기·속도 예산이라 측정 창(LCH-200)에서 다시 잰 뒤 정한다 |
| lane2-cleanup | 11 | HOT-220: proxy matcher가 위저드·에디터 경로만이라 CSP 없는 다른 공연 탭에서 앱 안 이 | 이미 고쳐짐 | partner proxy.ts 104행이 정적 파일을 뺀 모든 경로를 본다 |
| lane2-cleanup | 14 | HOT-220: Firefox(BiDi)에서 위저드 초안 보존 시험 한 건(`rich-text.spec.mj | 안 고침 | Firefox에서만 나는 시험 실패다 |
| lane2-cleanup | 16 | HOT-185: 편집기 덩어리가 89.6kB로 예산 90KB에 붙어 있다(Lexical을 올릴 때 다시 잰다 | 안 고침 | 크기 예산이라 측정 창에서 다시 잰다 |
| lane2-cleanup | 17 | HOT-184: 위저드 화면 흐름은 일회용 Chrome 스크립트로만 눌렀다(18개 시나리오·리뷰 재현 16건 | 안 고침 | 공연 등록 화면의 브라우저 시험이 아직 없다 |
| lane2-cleanup | 18 | HOT-300: 홈 첫 JS가 데이터 잇기로 170.8kB → 174.6kB(예산 170kB)가 됐다(기준선 | 안 고침 | 크기·속도 예산이라 측정 창(LCH-200)에서 다시 잰 뒤 정한다 |
| lane2-cleanup | 19 | HOT-291: 공연 상세 첫 JS가 BAS-220 뒤 186.5kB → 196.7kB로 늘었다(HOT-31 | 안 고침 | 크기·속도 예산이라 측정 창(LCH-200)에서 다시 잰 뒤 정한다 |
| lane2-cleanup | 21 | HOT-291: 운영체제가 다크면 퍼블리싱 미리보기의 '라이트로 보기'가 라이트로 바뀌지 않는다(?theme | 안 고침 | 미리보기에서만 나는 일이다 |
| lane2-cleanup | 23 | HOT-311: 회차가 많은 공연(가짜 API 뮤지컬 52회차, 계약 상한 60)은 회차 칩(CMP-066) | 안 고침 | RoundPicker에 고르기 변형이 없다 |
| lane2-cleanup | 25 | HOT-312: 캐시 화면 HTML의 Cache-Control이 Next.js 기본값이다(`/search`  | 결정 필요 | 캐시 화면의 Cache-Control을 앱·앞 서버·CDN 가운데 어디서 달지 정해야 한다 |
| lane2-cleanup | 26 | HOT-312: 검색 필터의 라디오를 화살표 키로 옮기면 키마다 주소가 바뀌고 검색이 일어난다(장르·예매 상 | 안 고침 | 라디오 변경마다 바로 검색하는 것이 그대로. 화면 동작 결정이 필요 |
| lane2-cleanup | 28 | HOT-321: 개발 서버(`next dev`, Turbopack)에서 로그인 경로 파일(`app/(requ | 이미 고쳐짐 | next.config.ts CONTRACTS_DIST가 빌드한 dist를 읽는다 |
| lane2-cleanup | 29 | HOT-321: 셸 머리의 로그아웃이 실제 `POST /logout` 폼이 되어, identity가 실패하면 | 결정 필요 | 로그아웃 실패 때 503 글자 화면을 정본(identity §2)이 정했다. 화면 안내로 바꾸려면 정본을 고친다 |
| lane2-cleanup | 30 | HOT-321: 홈 Lighthouse LCP 가운데 값이 6.16~6.25초로 한도 5,953ms(기준선  | 안 고침 | 크기·속도 예산이라 측정 창(LCH-200)에서 다시 잰 뒤 정한다 |
| lane2-cleanup | 31 | HOT-323: 가입 화면 머리가 가입을 마치지 않은 로그인 계정에도 [로그인]을 보인다(퍼블리싱 그대로 ` | 안 고침 | SignupConsentPage.tsx 15행 그대로. 가입 화면 머리 모양을 정해야 한다 |
| lane2-cleanup | 32 | HOT-311·312·313: 가짜 API에 로비 열림·판매 종료·취소 회차와 검색·자동완성의 실패·지연 상 | 안 고침 | 가짜 API에 그 상태들이 없다 |
| lane2-cleanup | 33 | HOT-340 ①: 대기실 JS가 데이터 잇기로 20.2kB(gzip)가 됐다(정본 한도 50KB, 목표 1 | 안 고침 | 크기·속도 예산이라 측정 창(LCH-200)에서 다시 잰 뒤 정한다 |
| lane2-cleanup | 36 | HOT-342 ①: 공연 상세 첫 JS는 예산 검사(js.spec)로 201.4kB였다(사전 사람 확인 공급 | 안 고침 | 크기·속도 예산이라 측정 창(LCH-200)에서 다시 잰 뒤 정한다 |
| lane2-cleanup | 38 | HOT-343: 대기실 JS가 희망 조건·차례 알림으로 27.3kB(gzip)가 됐다(정본 한도 50KB,  | 안 고침 | 크기·속도 예산이라 측정 창(LCH-200)에서 다시 잰 뒤 정한다 |
| lane2-cleanup | 39 | HOT-343: 등급 매진 줄의 낭독 영역(`role="status"`)이 줄과 함께 새로 생겨 화면 낭독기 | 안 고침 | queue.ts의 낭독 줄 그대로. 화면 낭독기로 확인해야 한다 |
| lane2-cleanup | 40 | HOT-343: 숨긴 탭 제목의 `(N초)`는 폴링마다(숨긴 탭 5초 이상) 바뀐다. 마지막 60초는 1초마 | 안 고침 | main.ts applyTitle 그대로. 숨긴 탭의 타이머 제한을 브라우저로 봐야 한다 |
| lane2-cleanup | 42 | HOT-344: 대기실 매진 화면(신청 버튼·결과·다시 그리기)과 앞 인원 숫자 굴림의 화면 조립은 DOM  | 안 고침 | 대기실 매진 화면 조립의 DOM 시험이 없다 |
| lane2-cleanup | 43 | HOT-291: 소비자 웹 첫 화면 CSS가 Pretendard 동적 서브셋의 `@font-face` 92개 | 안 고침 | 크기·속도 예산이라 측정 창(LCH-200)에서 다시 잰 뒤 정한다 |
| lane2-cleanup | 44 | HOT-300: 캐시 화면(`/` 등)의 뒤쪽 다시 만들기가 'client rendering was requ | 안 고침 | 캐시 화면 뒤쪽 다시 만들기의 Suspense 오류. 운영 빌드로 다시 봐야 한다 |
| lane2-cleanup | 45 | HOT-353: 좌석 화면 요약이 모든 폭에서 아래 띠다. d5 §5.10의 데스크톱 오른쪽 패널(범례·선택 | 이미 고쳐짐 | SeatsLive.tsx에 목록·지도 전환이 있다(1117행). 데스크톱 오른쪽 패널은 보지 않음 |
| lane2-cleanup | 47 | FE-T35(R-378): CI의 Playwright Firefox에서 다크 흉내가 화면에 닿지 않아 Fir | 안 고침 | theme.spec.mjs 66행 건너뛰기 그대로. Firefox 확인이 필요 |
| lane2-cleanup | 51 | 성능 예산(R-374): 검사 틀의 홈은 빌드 때 원본이 없어 빈 피드이고 브라우저가 랭킹 파일을 못 받아  | 안 고침 | 성능 검사 틀의 한계다 |
| lane2-cleanup | 52 | HOT-190: 올리기 422 ALT_INVALID를 늘 "대체 텍스트를 적어 주세요"로 보인다. 서버는 N | 안 고침 | ALT_INVALID 문구 하나 그대로 |
| lane2-cleanup | 53 | HOT-190: 같은 파일이면 같은 답이 나오는 거절(413·415·409·422)에도 [다시 올리기]를 보 | 이미 고쳐짐 | ImageSlot.tsx 64행이 파일을 다시 고르게 한다 |
| lane2-cleanup | 54 | HOT-190: 이미지 줄 접근성: 오류 요약이 보내는 #w-images가 이름·역할 없는 div, 줄 오류 | 안 고침 | ImageField.tsx 접근성 이름 그대로 |
| lane2-cleanup | 55 | HOT-190: 올리는 중 [새 공연 등록]·새로고침·탭 닫기 경고가 없고 등록 직후 임시저장을 지워, 새로 | 안 고침 | 공연 등록 마법사에 떠날 때 경고가 없다 |
| lane2-cleanup | 56 | HOT-190: [다시 올리기]·올리기 결과 반영이 함수형 상태 갱신이 아니라 대기 중인 앞 줄 결과를 덮을 | 안 고침 | LiveWizard.tsx의 올리기 결과 반영을 줄 단위로 확인하지 못했다 |
| lane2-cleanup | 57 | HOT-190: ds MediaUploader의 대체 텍스트 maxLength 300은 UTF-16 단위라  | 안 고침 | MediaUploader.tsx 278·302행 그대로 |
| lane2-cleanup | 60 | HOT-190: 포스터를 바꾸면 옛 파생본을 지운 뒤 무효화하고 무효화 실패는 기록만 한다. 웹 공연 상세는 | 이미 고쳐짐 | DetailClient.tsx 158행이 그림을 받지 못하면 대체를 보인다 |
| lane2-cleanup | 72 | HOT-250: 창 안의 조건 없는 거부 규칙(판매 휴지 시간 등)이 단계 요약에서 명단 없는 PRESALE | 결정 필요 | salePhases가 명단 없는 거부 창도 PRESALE로 만든다(phases.ts 66행). 정본 ADR-0261 결정 3을 먼저 정해야 한다 |
| lane2-cleanup | 73 | HOT-250: 거절 기록(`partner_production_denied`·`sale_eligibility | 안 고침 | 거절 기록에 가명을 넣지 않는 곳이 남아 있다. 관제 갈래의 7def18f51이 역할 거절 줄에는 넣었다 |
| lane2-cleanup | 74 | BAT-040 R-659 리뷰 R040-3 중간: 명단 밖 알림이 켜져 ⑦이 "이 회차의 선예매 대상이 아닙 | 결정 필요 | 두 문장 가운데 무엇을 보일지 정본에 없다 |
| lane2-cleanup | 80 | BAT-170 R-660 리뷰 R170-4 낮음: 'use cache' 처리기의 `get`은 태그 시각을 못 | 고침 | use-cache-handler.mjs getExpiration, cache-store.test.mjs R170-4 |
| lane2-cleanup | 81 | BAT-170 R-660 리뷰 R170-5 낮음: 월렛 워커 `activate`가 늘 `clients.cla | 안 고침 | 첫 설치 때도 clients.claim을 부르는 것이 그대로다. 실제 브라우저로 첫 설치를 봐야 한다 |
| lane2-cleanup | 83 | BAT-170 R-660 리뷰 R170-7 낮음: G-6 (나)로 `tools/ci/brief.mjs`의 ` | 이미 고쳐짐 | brief.mjs 17행의 잡 표에 reflow가 있다 |
| lane2-cleanup | 84 | BAT-170 R-660 동시 실행 다시 보기 W7L2-K12 중간(K2 미완·장애 몫, 웨이브 8 첫 계획 | 고침 | cache-store.mjs, 시험 W7L2-K12. 성한 샤드 연결도 함께 닫히는 부분은 그대로 |
| lane2-cleanup | 88 | BAT-170 R-660 잇기 다시 보기 W7L2-W9 낮음: `[ASVS v5.0.0-13.4.1]` 시험 | 안 고침 | ci-web에 ASVS 리포트 단계가 없다 |
| lane2-cleanup | 89 | BAT-170 R-660 보안 다시 보기 참고: 요청 가로채기 `matcher`(apps/web/proxy. | 안 고침 | proxy.ts matcher 그대로. 지금은 그 화면이 404다 |
| lane2-cleanup | 109 | BAT-165 R-663 정확성 W7L2-C2·잇기 W7L2-W3 중간: 브라우저에서 거른 후보(peek)를 | 고침 | suggestion-source.ts, 시험 W7L2-C2 |
| lane2-cleanup | 111 | BAT-170 R-663 정확성 W7L2-C10 낮음: 월렛 갱신 보류 화면 판정이 로케일 접두 `/en`만 | 고침 | update-hold.ts가 en·ja·zh 접두를 뗀다 |
| lane2-cleanup | 113 | BAT-170 R-663 잇기 W7L2-W4 낮음: 인앱 브라우저 안내 화면이 정본의 '정적 셸 + CSR' | 안 고침 | OpenInBrowserPage.tsx 13행이 searchParams를 서버에서 읽는 그대로 |
| lane2-cleanup | 122 | BAT-165 R-663 흔들림 후보: core-svc `test/internal-notify.test.ts | 안 고침 | 흔들림 기록이다. 다시 날 때 볼 자료이고 지금 고칠 코드를 가리키지 않는다 |
| lane2-cleanup | 125 | W8-L2-ci-loadtest R-667 리뷰 RVL-3: `tools/ci/changes.mjs` 48행 | 안 고침 | 좌석 저장소만 바뀐 커밋에서 부하 도구 점검이 돌지 않는다. 범위를 넓히면 CI 시간이 는다 |
| lane2-cleanup | 126 | W8-L2-ci-loadtest R-667 리뷰 RVL-2·검증 M4: seatKeys 대조가 키 함수 23 | 안 고침 | poc-seat.test.mjs 82행부터 입력 한 벌 그대로 |
| lane2-cleanup | 127 | W8-L2-ci-loadtest R-667 리뷰 RVL-1: 계획 4절의 우선 구매 연산 목록에 `pin`( | 안 고침 | 측정 도구의 메모 |
| lane2-cleanup | 128 | W8-L2-ci-loadtest R-667 리뷰 RVL-4: docs/data.md 2520행 `s:{eve | 이미 고쳐짐 | data.md 3651행이 만료 인덱스를 설명한다 |
| lane2-cleanup | 129 | W9-fix3(R-675) 리뷰 N1 낮음: 본문 전 판정(`admitBeforeBody`)의 `device | 안 고침 | platform 요청 검사. 지금 그런 경로가 없다 |
| lane2-cleanup | 130 | W9-fix3(R-675) 리뷰 N2 낮음: 칸막이 훅의 거절은 본문이 이미 다 왔거나 없어도 늘 `Conn | 안 고침 | 측정하지 않은 비용 문제 |
| lane2-cleanup | 131 | W9-fix3(R-675) 리뷰 N4 낮음: 칸막이 경로는 신원 판정이 자리보다 앞이라, 칸막이가 찬 때에도 | 안 고침 | 측정하지 않은 비용 문제 |
| lane2-cleanup | 147 | BAT-171 감독 예외(고칠 갈래는 감독이 정함): roles-check의 시험 파일 판정(`isTestP | 안 고침 | 감독이 정할 역할 규칙이다 |
| lane2-cleanup | 148 | BAT-171 R-696 리뷰 R171-4 낮음: 보이는 높이 320px 경계 값이 `@custom-vari | 안 고침 | globals.css 14·47행 두 곳 그대로 |
| lane2-cleanup | 150 | BAT-171 R-696 리뷰 R171-6 낮음: 재배치 시험의 화면 전용 숨김 거르기 `screenOnly | 안 고침 | screenOnly가 두 벌로 줄었으나 남음 |
| lane2-cleanup | 151 | BAT-171 R-696 리뷰 R171-7 낮음: T2와 320/321 경계 시험은 창 크기가 바뀔 때만 여 | 안 고침 | reflow 시험의 빈틈 그대로 |
| lane2-cleanup | 154 | BAT-171 R-696 브라우저 확인 실패(기존 결함, 접근성, 다음 화면 묶음에서 먼저): 본문 바로가기 | 이미 고쳐짐 | WebShell이 SkipLink(.pk-skip-link)를 쓴다 |
| lane2-cleanup | 162 | BAT-174 R-699 월렛 LCP 기준선: 이 묶음은 Lighthouse 판정을 다섯 번 가운데 값으로  | 안 고침 | 크기·속도 예산이라 측정 창(LCH-200)에서 다시 잰 뒤 정한다 |
| lane2-cleanup | 170 | W12-ci-web R-737 리뷰 RV-01 중간: `web / seats` 잡은 BAT-182 뒤 처음으 | 이미 고쳐짐 | 그 뒤 CI에서 seats 잡이 여러 번 끝까지 돌았다(목록 2:174의 58회 기록) |
| lane2-cleanup | 171 | W12-ci-web R-737 리뷰 RV-02 낮음: 경로 파일 규칙(`web-boundaries.mjs`  | 안 고침 | web-boundaries.mjs가 다시 내보내는 출처를 보지 않는다 |
| lane2-cleanup | 172 | W12-ci-web R-737 리뷰 RV-03 낮음: 경로 파일이 받는 꼴 가운데 `export * from | 안 고침 | 표본이 없다 |
| lane2-cleanup | 173 | W12-ci-web R-737 리뷰 RV-04 낮음: seats 잡의 새 의존 빌드 단계(`ci-web.ym | 안 고침 | ci-web.yml의 빌드 단계 그대로 |
| lane2-cleanup | 174 | W12-ci-web R-737 `web / queue-room` 흔들림: 2026-11-16~21 끝난 58 | 안 고침 | 흔들림 기록이다 |
| lane2-cleanup | 175 | W12-ci-web R-737 검증 남은 위험: 로컬에서 `apps/web/tsconfig.tsbuildin | 안 고침 | 로컬 빌드 찌꺼기 메모다. 고칠 코드가 없다 |
| lane2-cleanup | 184 | BAT-350 R-740 BAT-350 계획 12: ticket-svc 통합 시험이 `ci-node.yml` | 이미 고쳐짐 | ci-node.yml 156행 |
| lane2-cleanup | 190 | W12-dt50 R-746 RV-01 중간: 서비스로 조립했을 때 기본 판정 마감 20ms가 가드에 닿는지  | 안 고침 | 기본 20ms가 닿는지 보는 결정적 시험이 없다 |
| lane2-cleanup | 191 | W12-dt50 R-746 RV-02 낮음: `packages/platform/test-int/tenant- | 안 고침 | 주석 두 곳 그대로(동작과 무관) |
| lane2-cleanup | 202 | W12-core-idem R-752 남은 것: RV4 openapi 주문 만들기·부가 상품 404 설명(정본 | 안 고침 | 굿즈 멱등 기록의 남은 일. 돈 갈래 몫 |
| lane2-cleanup | 235 | F-05-3 화면 입구(동결 뒤 몫): SCR-042 [[ 우선 구매하기 ]] → queue-room `pr | 안 고침 | apps/web에 priorityGrantId를 싣는 코드가 없다. 서버만 되고 [우선 구매하기] 화면 입구가 없다 |
| lane2-cleanup | 245 | F-02-3 구현 리뷰 IR-05(중간): 승격 게이트의 운영 변경 범위가 `deploy/envs/prod/ | 고침 | freeze-gate.mjs ADDON, 시험 D-T2 ③ |
| lane2-cleanup | 248 | F-02-3 구현 리뷰 IR-08(중간): 핫패스 목록이 `guard.ts`와 `freeze-gate.mjs | 고침 | freeze-gate.mjs와 guard.ts의 목록을 맞추고 시험이 견준다 |
| lane2-cleanup | 251 | F-02-3 구현 리뷰 IR-11(낮음): 계획 §8의 `freeze_guard_skipped` 이벤트를 내 | 이미 고쳐짐 | guard.ts 108·124행, freeze-gate.mjs 24·305행 |
| lane2-cleanup | 252 | F-02-3 구현 리뷰 IR-12(낮음): 세 산출물을 원자적으로 쓰지 않고 `revision`을 비교하지  | 안 고침 | 산출물 쓰기가 원자적이지 않다. 다음 실행(10분 안)이 고친다 |
| lane2-cleanup | 253 | F-02-3 구현 리뷰 IR-13(낮음): `ARGOCD_PROJECTS`가 `deploy/projects/ | 고침 | f023-calendar.test.ts가 appprojects.yaml과 견준다 |
| lane2-cleanup | 254 | F-02-3 구현 리뷰 IR-14(낮음): 되돌리기 판정이 다이제스트 글자만 보고 `image.reposit | 이미 고쳐짐 | freeze-gate.mjs가 image.repository를 견준다(시험 IR-02 ④) |
| lane2-cleanup | 255 | F-02-3 구현 리뷰 IR-15(낮음): `FreezeCalendarStale`의 `runbook_url` | 이미 고쳐짐 | rb-28 앵커가 deploy에 남아 있지 않다 |
| lane2-cleanup | 256 | F-02-3 구현 리뷰 IR-16(낮음): 계획 §7·구현 메모 §12가 새 패키지의 `services/fr | 안 고침 | freeze-calendar에 README가 없다. deploy/calendar/README.md가 설명한다 |
| lane2-cleanup | 258 | F-02-4 구현 리뷰 IR-07(중간, 그 밖): `tools/local/access-log-jobs.mj | 안 고침 | access-log-jobs.mjs의 fetch 두 곳에 시간 한도가 없다(관제 갈래와 겹침) |
| lane2-cleanup | 259 | F-02-4 구현 리뷰 IR-11(낮음, 그 밖): `tools/local/access-log-jobs.mj | 안 고침 | jobs.yaml이 없으면 멈추는 그대로(로컬 작업) |
| lane2-cleanup | 260 | F-02-4 구현 리뷰 IR-12(낮음, 그 밖): `tools/local/access-log-jobs.mj | 안 고침 | 읽기만 하고 쓰지 않는 두 값 그대로(로컬 작업) |
| lane2-cleanup | 261 | F-02-4 구현 리뷰 IR-13(낮음, 그 밖): `tools/local/access-log-jobs.mj | 이미 고쳐짐 | access-log-jobs.mjs 132·262행이 없는 파티션을 DROPPED로 다룬다 |
| lane2-cleanup | 262 | F-02-4 구현 리뷰 IR-14(낮음, 그 밖): `tools/local/access-log-jobs.mj | 안 고침 | 관제 갈래와 겹치는 로컬 작업. 길이를 자르지 않는다 |
| lane2-cleanup | 276 | F-02-7 시험 리뷰 RV027-17(중간): F-02-6 계획이 `docs/api/openapi.yaml | 이미 고쳐짐 | 두 묶음이 이미 합쳐진 뒤의 계획 메모다 |
| lane2-cleanup | 307 | RV068-13(중간, 그 밖): 계획 커밋 `eaa079320`이 로컬 develop `a565962a8` | 안 고침 | 지난 커밋 구성의 기록이다. 고칠 코드가 없다 |
| lane2-cleanup | 313 | RV068-19(낮음, 그 밖): B-09 템플릿 판 되돌림(`templateVersion` v0 → 현재  | 안 고침 | 시험이 없다 |
| lane2-cleanup | 327 | F-06-1 리뷰 RV061-12 중간(보안): `email_cipher`의 꼴(IV 12바이트·태그 16바 | 이미 고쳐짐 | 받은 계정의 이메일을 DB에 두지 않고 gRPC로 받아 메모리에만 둔다(fan-notification-worker.ts). email_cipher 칸이 없다 |
| lane2-cleanup | 328 | F-06-1 리뷰 RV061-13 낮음(시험): `RecordingSms`·`MemoryMergeNotice | 안 고침 | 시험 도우미의 꼴 문제 |
| lane2-cleanup | 330 | F-06-1 리뷰 RV061-15 낮음(그 밖): `account_merge_notice`를 "이름 잠정"이 | 안 고침 | 표 이름은 구현으로 정해졌고 시험이 같은 이름을 쓴다 |
| lane2-cleanup | 340 | OWNER-decisions-2026-12-16이 찾은 것(전부터 있던 결함, 중간): 결제 화면 미리보기  | 안 고침 | 미리보기 ?state=입력의 500. 실제 결제 화면은 이 길이 아니다 |
| lane2-cleanup | 361 | OWNER-sort-notice-2026-12-16(R-1114) 낮음: 320×568처럼 낮은 화면에서 대 | 안 고침 | 시트의 첫 초점 그대로. 화면 낭독기와 함께 봐야 한다 |
| lane2-cleanup | 365 | WEBCHECK-budgets-2026-12-16(R-1115) 낮음: `tools/web-checks/se | 안 고침 | 기준선 값을 못박은 시험이 없다 |
| lane2-cleanup | 366 | WEBCHECK-budgets-2026-12-16(R-1115) RV-04 낮음: `tools/web-che | 안 고침 | 기준선 값을 못박은 시험이 없다 |
| lane2-cleanup | 369 | FIX-vite-8.3-2026-12-17(R-1120) 낮음(전부터): `packages/platform/ | 안 고침 | 원본 전체를 훑는 시험 그대로 |
| lane2-cleanup | 375 | FE-T27-harness-2026-12-17(R-1122) 중간(전부터): 파트너 판매 현황은 탭을 숨기면 | 결정 필요 | 탭을 숨겼을 때 멈출지 5분마다 물을지 코드와 정본이 다르다 |
| lane2-cleanup | 405 | 출시 전 필수: payment-svc 배포 값이 모자라 이대로면 운영에서 시작을 거부한다. `PEAKET_I | 고침 | deploy/workloads 값과 start-env.yaml·start-env.test.mjs. 환경별 값(파드 수·웹 출처·토스 클라이언트 키)은 목록에 적었다 |
| lane2-cleanup | 406 | 출시 전 필수(기록하며 찾음): core-svc도 `PEAKET_IDENTITY_FAN_JWKS_URL`이  | 고침 | core-svc·payment-svc 배포 값 |
| lane2-cleanup | 407 | 로컬 결제 서버(`tools/local/dev-stack.mjs`의 `payment`)에 `PEAKET_OP | 안 고침 | dev-stack.mjs에 PEAKET_OPS_HTTP_URL이 없다(로컬만) |
| lane2-cleanup | 409 | 확인하지 않은 것: 실무자가 관리자 전용 쓰기를 실제로 보냈을 때의 403, 첫 화면 자바스크립트 크기의 공 | 안 고침 | 확인하지 않은 것의 기록이다 |
| lane2-cleanup | 416 | 낮음(전부터, 코드로만 봄): 팬 알림함의 커서(다음 쪽을 가리키는 값)에 JavaScript 날짜가 담지  | 고침 | notification-inbox.ts, notify-inbox-http.test.ts |
| lane2-cleanup | 431 | 굿즈와 티켓 추가 상품의 결제 시도가 누를 때마다 새 멱등 키(같은 요청이 두 번 처리되지 않게 붙이는 번호 | 안 고침 | ShopCheckoutLive.tsx 239행, TicketAddonsLive.tsx 218행 그대로. 돈 갈래 몫 |
| lane2-cleanup | 432 | 결제 결과 조회의 30초 한도 빈틈(코드로만 봄): `apps/web/src/_pages/booking-re | 결정 필요 | 결제 결과 조회의 30초를 시도마다 잴지, 자동 재시도를 끌지 정해야 한다 |
| lane2-cleanup | 441 | 팬 후기 목록은 읽지 못하면 '지금은 후기를 볼 수 없습니다'만 보이고 다시 읽는 버튼이 없다. `apps/ | 이미 고쳐짐 | ReviewModalsClient.tsx 620행에 [다시 불러오기]가 있다 |
| lane2-cleanup | 448 | 이 묶음 전부터 실패: `deploy/workloads/test/notify-sender.test.mjs`의 | 이미 고쳐짐 | deploy/workloads/test 전체가 통과한다(이번에 돌림) |
| lane2-cleanup | 458 | 이메일이 빈 판매자의 긴급 공지 메일은 다시 시도하다 미배달로 끝난다. 전체 공지 한 번에 지표 `notif | 안 고침 | 이메일이 빈 판매자도 다시 시도한다. 파트너 알림 규칙을 정해야 한다 |
| lane2-cleanup | 467 | 정해야 할 것: 파트너 로그인이 `deviceId`(브라우저 기기 식별값)를 보내지 않아, 로그인 실패를 세 | 결정 필요 | 파트너 로그인이 기기 식별값을 보낼지. 잠금 규칙이 달라진다 |
| lane2-cleanup | 468 | 로그인의 시간 잠금 안내 글 '바로 풀립니다'(`apps/partner/src/shared/lib/accou | 결정 필요 | L2:467과 함께 정한다 |
| lane2-cleanup | 472 | 시험이 없는 것(브라우저로만 봤다): 세션 쿠키가 없는 화면 데이터 요청에 401을 주는 `apps/part | 이미 고쳐짐 | apps/partner/proxy.test.mjs가 생겼다. 초점 부분은 보지 않음 |
| lane2-cleanup | 476 | `tools/web-checks/budgets`의 CIFIX-WB ⑥·⑧이 실패한다(구현 담당의 보고). 변 | 안 고침 | routes.test.mjs가 그 표를 본다. 이번에 돌리지 않았다 |
| lane2-cleanup | 482 | 공용 클라이언트 `packages/api-client/src/client.ts`의 `request`·`sen | 고침 | packages/api-client/src/client.ts, cleanup.test.ts |
| lane2-cleanup | 486 | 회차 취소는 요청 본문이 같으면 다른 회차에도 같은 멱등 키(같은 요청이 두 번 처리되지 않게 붙이는 번호) | 고침 | LiveCancellationRequest.tsx가 회차를 함께 견준다 |
| lane2-cleanup | 490 | 예산 검사(`tools/web-checks/budgets/js.spec.mjs`, Lighthouse, `s | 안 고침 | 예산 검사가 파트너 화면을 쿠키 없이 여는 그대로. 측정 창에서 고친다 |
| lane2-cleanup | 491 | 낮음(시험 도우미, RV-24): `apps/partner/src/shared/lib/render.test. | 안 고침 | 시험 도우미의 한계 그대로 |
| lane2-cleanup | 492 | `apps/README.md` '띄워 보기'에 더한다: 파트너 개발 서버도 판매 정책 규칙을 `package | 고침 | apps/README.md |
| lane2-cleanup | 493 | 낮음(시험, RV-22): `apps/partner/src/_pages/sale-policy/policy-r | 안 고침 | 시험 차례 그대로 |
| lane2-cleanup | 532 | 낮음(RV-15): `apps/partner/src/shared/lib/render.test.harness. | 안 고침 | 시험 도우미의 한계 그대로 |
| lane2-cleanup | 544 | 낮음(로컬만): `tools/local/dev-stack.mjs`는 core-svc가 준비되기를 기다리지 않 | 안 고침 | 로컬 개발 서버의 띄우는 차례(로컬만) |
| lane2-cleanup | 554 | 소유자 결정(푸시 전): 계약 깨짐 검사(`tools/ci/contract-breaking.mjs`)가 출시 | 결정 필요 | 계약 깨짐 예외 목록. 소유자가 이미 따로 정하기로 한 일이다 |
| lane2-cleanup | 561 | 현장 스태프 명단은 첫 100명만 읽는다(`apps/partner/src/_pages/field-staff/ | 고침 | LiveStaffPanel.tsx가 끝까지 읽는다 |
| lane2-cleanup | 572 | 운영 배포 전(반품 환급 경로와 함께): ADR-0539를 구현한다. 뺀 반품 배송비의 정산서 줄, 계산 뒤 | 안 고침 | ADR-0539 구현. 돈 갈래 몫이고 운영 배포 전에 필요하다 |
| lane2-cleanup | 587 | 보통: 로컬 개발 서버 묶음에 core-svc Outbox 릴레이가 없다. 파트너가 배송지나 명단을 본 기록 | 안 고침 | dev-stack에 core-svc 릴레이가 없다(로컬만) |
| lane2-cleanup | 589 | 낮음: 현장 운영의 시각 줄에 날짜가 없다. 며칠 뒤 공연인데 '입장 시작 07:47 · 지금 08:51'처 | 안 고침 | OpsPanel.tsx 109·145행에 날짜가 없다 |
| lane3-cleanup | 5 | BOT-055 브라우저 확인: 좌석 화면을 열 때마다 CSP 위반 `script-src eval`이 1건 생 | 이미 고쳐짐 | zod-jitless.ts |
| lane3-cleanup | 10 | BAT-200(BAS-010): 창 메시지 규칙이 `const w = window; w.addEventLis | 안 고침 | 규칙이 window 별칭을 잡지 못한다. 지금 그런 코드는 없다 |
| lane3-cleanup | 11 | BAT-200(BOT-090): 로컬 게이트웨이 대역이 `x-forwarded-for`를 다시 채우지 않아  | 안 고침 | local-fan-gateway.mjs가 x-forwarded-for를 다시 채우지 않는다(로컬만) |
| lane3-cleanup | 12 | BAT-200: 화면에서 queue-svc·trust-svc·identity-svc까지 띄우는 로컬 실제 스 | 안 고침 | 감독이 정할 일이다 |
| lane3-cleanup | 13 | BAT-200(BOT-090): 소셜 로그인 제공자 주소(`PEAKET_OIDC_*_ISSUER`)가 운영에 | 이미 고쳐짐 | page-headers.ts socialAuthOrigins가 틀린 꼴을 뺀다 |
| lane3-cleanup | 14 | BAT-200(BAS-010): 응답 스키마 표시가 `z.array(z.any())`·`z.object(). | 안 고침 | 안쪽 z.any를 막지 않는 그대로 |
| lane3-cleanup | 16 | BAT-200 브라우저 확인: 기각 뒤에도 셸의 닫기 링크 이름이 '…(대기는 유지됩니다)'로 남아 대기 참 | 안 고침 | 화면 글은 봇 확인 화면의 닫기 이름이다. 기각 뒤 이름을 바꿀지 정해야 한다 |
| lane3-cleanup | 17 | BAT-202(BAS-011): Trivy 0.76.2(보안 수정판)는 게시 2주 규칙 때문에 0.76.1로 | 안 고침 | Trivy 0.76.1 그대로. 새 이미지 내려받기가 필요 |
| lane3-cleanup | 23 | BAT-195(BOT-065): `RESTORE`에 바이트 인자를 넘기려고 `HotRedis` 인자 형을 t | 안 고침 | 운영 ElastiCache의 명령 허용은 배포 단계에서 본다 |
| lane3-cleanup | 31 | BOT-044 뒤처리: 본인확인 복귀·탈퇴·로그인 수단 흐름의 손으로 쓴 fetch도 `fetchOnce`( | 안 고침 | account-withdraw/flow.ts 93·126행 등이 시간 한도 없는 fetch를 쓴다 |
| lane3-cleanup | 32 | BOT-047 브라우저 확인: 만 14세 미만 가입 취소 화면의 [홈으로]가 d5 §5.5의 보조 버튼이 아 | 이미 고쳐짐 | SignupForm.tsx 215행이 PermissionDenied 부품으로 바뀌었다 |
| lane3-cleanup | 33 | BOT-047 브라우저 확인: 공연 상세의 콘솔 오류 한 줄. CSP의 `frame-src 'none' ht | 이미 고쳐짐 | security-headers.mjs 162~165행이 출처를 더할 때 'none'을 뺀다 |
| lane3-cleanup | 36 | BAT-205: 실제 Schema Registry 컨테이너로 등록·BACKWARD_TRANSITIVE를 확인 | 안 고침 | 실제 등록소와 클러스터가 필요(배포 단계) |
| lane3-cleanup | 52 | W8-ci-fix(W4): 언젠가 날짜가 지나 터질 고정 날짜 test-int 넷 — core-svc `ca | 고침 | queue-sale-eligibility-copy(2027-01-01에 깨질 것)와 shop-notify. catalog은 이미 날짜와 상관없게 되어 있다. seat-hold-ledger(2031)는 구매 갈래 몫이라 그대로 |
| lane3-cleanup | 53 | W8-ci-fix(W1·W2): `cancellation.int` 기준 '3일 전'의 까닭 주석이 없고(42 | 안 고침 | 시험 시계의 여유 문제 |
| lane3-cleanup | 55 | W8-audit2a(다시 보기 N2): 이전 판 행 고치기 정비 일(`review-purge-legacy`) | 안 고침 | maintenance.ts 그대로. packages/platform이라 따로 정한다 |
| lane3-cleanup | 78 | BAT-415-reauth(R-688) 리뷰 RN-02 낮음: 받는 수명 상한(`jwks-fan-reauth | 안 고침 | 330,000이 두 곳에 따로 적혀 있다. 권한 갈래 몫 |
| lane3-cleanup | 82 | BAT-425(R-716) 뒤 CI가 드러낸 것(2026-11-23, W12-ci-green 확인): pay | 안 고침 | 결제 갈래 몫이고 이번에 돌리지 않았다 |
| lane3-cleanup | 83 | BAT-416(R-689) 검증 낮음: `tools/ci/trace-check.mjs`의 ID 정규식이 `W | 고침 | trace-check.mjs 정규식과 시험 |
| lane3-cleanup | 109 | F-06-2 RV-15 낮음: ops-svc 시험이 `apps/console-host`·`packages/a | 이미 고쳐짐 | CLAUDE.md 큰 그림이 의존 선언 밖 가져오기를 적는다 |
| lane3-cleanup | 114 | F-05-1 RV-04 중간: 입장 키 알림 메일이 notify §4.7 끝 문장('내 티켓에서 확인하세요' | 고침 | fan-notification-worker.ts, internal-notify-ticket.http.test.ts |
| lane3-cleanup | 123 | F-06-7 데모 무대: 합본 Service가 queue gRPC 50052를 열지 않아 데모 값에 queu | 안 고침 | 데모 ops-svc 값에 queue gRPC 주소가 아직 없다 |
| lane3-cleanup | 137 | F-05-6 IR-05 중간: 계획 §5에 없는 shared platform 스캐너 세션 캐시 재확인 분기가 | 이미 고쳐짐 | scanner-auth-f055.test.ts 421행이 5초 캐시 경계를 본다 |
| lane3-cleanup | 153 | F-05-8 IR-11 중간: 계획 §6의 GAT-260 화면 시험 `apps/web/src/_pages/l | 이미 고쳐짐 | likes/model/live.test.mjs가 있다 |
| lane3-cleanup | 160 | F-05-10 IR-14 낮음: 서비스 워커 캐시 이름이 고정이고 activate에서 옛 캐시를 지우지 않는 | 이미 고쳐짐 | scanner.conf 12행에 wasm-unsafe-eval이 있다. 서비스 워커 캐시 이름 부분은 보지 않음 |
| lane4-cleanup | 5 | BAT-052(R-690) 리뷰 정리 목록(계획 `docs/review/plans/BAT-052.md` '# | 안 고침 | 원문이 다른 계획 파일의 표다. 줄마다 보지 않았다 |
| lane4-cleanup | 9 | BAT-052(R-690) 입장 토큰 확인 규칙이 `packages/platform` `verifyAdmis | 안 고침 | purchase-svc가 verifyAdmissionToken을 쓰지 않는다. 구매 갈래 몫 |
| lane4-cleanup | 22 | BAT-075(R-704) 리뷰 정리 목록(원문은 계획 `docs/review/plans/BAT-075.md | 안 고침 | RV-02만 봄: onStopWork를 넘기는 서비스가 아직 없다 |
| lane4-cleanup | 23 | BAT-075(R-704) 보안 다시 보기 SR-04 낮음: `.partial` 지울 때 경고 없음, 읽지  | 안 고침 | diagnose.ts 그대로 |
| lane4-cleanup | 26 | 감독 넘김(2026-11-19): `tools/ci/records.mjs`가 커밋 본문 `변경 요약:` 줄에 | 안 고침 | records.mjs가 R 번호 없는 요약 줄을 그대로 쓴다. 기록은 감독 몫이라 고치지 않았다 |
| lane4-cleanup | 27 | BAT-075(R-704) 넘김: 다시 시작하면 BAT-080 첫 일 — 진단 e2e 둘(`tools/loc | 이미 고쳐짐 | ci-kind.yml 57행이 diagnose e2e를 돌린다 |
| lane4-cleanup | 28 | BAT-075(R-704) 검증 고친 곳 확인: platform `query` 감싸기 동작(연결별 query | 안 고침 | query 감싸기의 단위 시험이 없다 |
| lane4-cleanup | 29 | W12-ci-sec(R-733) 리뷰 RV-01 중간(`docs/infra.md` 데모 HTTPS 문장이 모 | 안 고침 | runner.mjs 201행 ignoreHTTPSErrors 그대로 |
| lane4-cleanup | 30 | W12-ci-sec PR #45에서 본 develop 기준선 실패(이 묶음 밖): tools `DS-12`( | 안 고침 | 지난 CI 실패의 기록이다 |
| lane4-cleanup | 32 | W12-tools(R-736) 리뷰 RV-01 중간(`tools/local/demo-auth.mjs` `wr | 고침 | demo-auth.mjs writeSecretJson(새 파일 0600 뒤 이름 바꾸기). 줄 안의 다른 지적은 보지 않음 |
| lane4-cleanup | 33 | 감독 넘김(2026-11-22): CI node 잡 turbo가 첫 실패에서 멈춰 36개 작업 중 11개가  | 안 고침 | ci-node.yml에 --continue가 없다. 켜면 첫 실패 뒤에도 끝까지 돌아 CI 시간이 는다 |
| lane4-cleanup | 34 | W12-mesh(R-738) 리뷰 RV-01 중간·보안 성격(기존): payment-svc `settleme | 이미 고쳐짐 | settlements.ts approveBatch가 approvals.verify로 ops 승인을 확인한다 |
| lane4-cleanup | 37 | 감독 넘김(2026-11-22): ops-svc·ticket-svc `test:integration`을 도는 | 이미 고쳐짐 | ci-node.yml 156·196행. 흔들림 부분은 보지 않음 |
| lane4-cleanup | 40 | BAT-360(R-751) 검증 빈틈: C-T38 ②·C-T61 ⑦⑧은 구간 5(실제 캘린더·KMS·Obje | 안 고침 | 실제 캘린더·KMS·CronJob이 필요하다(배포 단계) |
| lane4-cleanup | 71 | F-08-6 리뷰 RV086-15 중간·그 밖: 계획 §2.3이 G-20을 '로컬에 없는 부품'과 함께 `판 | 안 고침 | 지난 계획 파일의 문장 정리 |
| lane4-cleanup | 72 | F-08-6 리뷰 RV086-16 낮음·그 밖: 계획 파일이 리뷰 전 34,875바이트(리뷰 뒤 약 55KB | 안 고침 | 지난 계획 파일의 문장 정리 |
| lane5-cleanup | 19 | 흔들린 시험(묶음과 무관, 따로 다시 돌리면 통과): core-svc `test/fill-search-gua | 안 고침 | 흔들림 기록이다. 다시 날 때 볼 자료이고 지금 고칠 코드를 가리키지 않는다 |
| lane5-cleanup | 27 | C-01(중간): `trade.settlements` 소비자(core notify → 파트너 웹훅 `stat | 안 고침 | statement.notified를 만드는 쪽이 없다(소유자 결정 5와 같다). 파트너 알림함은 ADR-0517로 받는다 |
| lane5-cleanup | 33 | 시험: E-02 ops-svc 통합 시험이 CI `ci-node.yml` 통합 잡에 없다(TA-V15). 검 | 이미 고쳐짐 | ci-node.yml 196행. 놓친 통합 표본은 보지 않음 |
| lane5-cleanup | 41 | 검증: `packages/platform/turbo.json` 입력 표본(S5·S6)은 상시 시험이 없어 ` | 안 고침 | turbo 입력 표본을 보는 시험이 없다 |
| lane5-cleanup | 61 | 흔들림 후보(부하 중 단위·통합 시간 초과, 단독 통과): payment `settlement-busines | 안 고침 | 흔들림 기록이다. 다시 날 때 볼 자료이고 지금 고칠 코드를 가리키지 않는다 |
| lane5-cleanup | 62 | 작업 폴더의 `apps/web/.next/types` 옛 빌드 산출물이 typecheck를 한 번 깨뜨렸다( | 안 고침 | 로컬 빌드 찌꺼기 메모다. 고칠 코드가 없다 |
| lane5-cleanup | 72 | C-11(낮음): 은행 대응표가 `packages/validation`과 `portone-platform-s | 안 고침 | 은행 표가 validation과 portone-platform-shapes.ts 두 곳에 있다. 돈 갈래 몫 |
| lane5-cleanup | 78 | 흔들림 후보: core `fill-search-guard`·`internal-notify(-ticket)`· | 안 고침 | 흔들림 기록이다. 다시 날 때 볼 자료이고 지금 고칠 코드를 가리키지 않는다 |
| lane5-cleanup | 117 | IR-01(중간): 소비자 웹 POL-037 고지가 `apps/web/src/_pages/booking-re | 이미 고쳐짐 | 실제 화면은 broker-notice.ts 한 원천. 미리보기 BookingResultPreview만 글을 따로 적는다 |
| lane5-cleanup | 118 | IR-02(중간): `apps/partner/src/_pages/sale-policy/ui/LiveSaleP | 이미 고쳐짐 | 그 화면이 바뀌어 pickRule 버튼이 없다 |
| lane5-cleanup | 119 | IR-03(낮음): `apps/partner/src/shared/lib/seller-notice.ts:17` | 안 고침 | productSellerNotice는 아직 시험만 쓴다 |
| lane5-cleanup | 120 | IR-04(낮음): `apps/partner/src/shared/lib/seller-notice.ts:37` | 안 고침 | seller-notice.ts 37행이 요약 문구 그대로. 법정 고지 문구라 원문 여부를 정해야 한다 |
| lane6-cleanup | 14 | F-04-12 IR-07 잔여(낮음): 응답 `notifiedHolderCount`가 알림에 실패한 받은 사 | 안 고침 | investigations.ts 1014·1044행이 받을 사람 수를 그대로 센다. 관제 갈래 몫 |
| lane6-cleanup | 20 | F-04-12 IR-17(낮음): ① `markAppealSubmitted`가 `appeal_requeste | 안 고침 | 관제 갈래 몫 |
| lane6-cleanup | 28 | F-04-13 IR-24(중간): 취소 마감 알림이 두 파드에서 겹쳐 두 번 가고, 기록 저장 실패 시 다음 | 안 고침 | 관제 갈래 몫. fraud-actions.ts 1253행 |
| lane6-cleanup | 70 | F-04-15 TR-15(중간): ASVS 태그가 시험 내용과 다르다. 회차 머리·후보에 8.2.1, `is | 이미 고쳐짐 | investigations.test.mjs가 8.1.2·8.2.1로 다시 달았다 |
| lane6-cleanup | 72 | F-04-15 TR-17(중간): 배선 시험이 호출 함수 이름의 존재만 본다. 실제 호출식·인자·응답 사용과 | 안 고침 | 관제 갈래 몫의 배선 시험. 이번에 보지 않은 화면이 있다 |
| lane6-cleanup | 77 | F-04-15 TR-22(낮음): `submissionOf`의 HOLDER 규칙(`OPEN`·`EXPIRED | 고침 | fraud-live.test.mjs UI-05 |
| lane6-cleanup | 83 | F-04-15 IR-17(낮음): `AppealPage`가 UUID이면서 `?state=`가 있으면 boar | 안 고침 | AppealPage.tsx 113행이 실제 경로에서 ?state=를 보지 않는다고 일부러 적는다. 계획과 다르지만 목업이 섞이지 않는 쪽이다 |
| lane6-cleanup | 95 | F-04-16 RV0416-09(중간): 시험은 `consoleForensicsHeaders()` 생성기 값 | 이미 고쳐짐 | console-host-forensics-headers.test.mjs가 데모 nginx 응답 머리를 본다 |
| lane6-cleanup | 156 | 2026-12-09 F-01-12-kind CI(원격): `ci-kind.yml`의 `cluster.mjs  | 안 고침 | CI kind 실행이 필요하다 |
| lane6-cleanup | 166 | F-01-11 후속(선택, R-1001에서 남김): `tools/ci/check-workspace-proto | 이미 고쳐짐 | check-workspace-protocol.test.mjs 130행이 dependencies를 본다 |
| lane6-cleanup | 173 | 2026-12-11 F-06-1-D4(R-1016) 끝: 예약 안내(월렛 안내)의 알림함 행을 적재 트랜잭션 | 이미 고쳐짐 | 목록이 끝났다고 적은 기록 줄이다 |
| lane6-cleanup | 194 | 2026-12-15 FIX-app-role-grants(높음, **구현·검사 R-1070**, 2026-12 | 이미 고쳐짐 | 목록에 구현·검사 R-1070으로 적혀 있다. 실제 PostgreSQL 실행은 보지 않음 |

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
2. **부정 예매 소명·조치 알림이 가지 않는다.** ops-svc는 로그만 남긴다(`LoggingFraudNotifier`). 표가 취소되거나 이용이 제한돼도 본인이 통지를 받지 못한다. 소명 화면에 뜨는 사본은 이번에 고쳤다(②-17). 앞 보고에서 '`GET /v1/fraud-appeal-requests`를 처리하는 서비스가 없다'고 한 것은 틀렸다. 처리기는 core-svc에 있었고 사본이 닿지 않았다. (가) 새 묶음으로 만든다 (나) 그 전까지 조치 실행을 막는다. **추천: (가), 만들 때까지는 (나).**
3. **요청 화면의 스크립트 출처를 한 겹 더 막을지.** (가) 출처 목록만 적은 CSP를 하나 더 붙인다 (나) 지금대로 둔다. 보안을 조이는 쪽이지만 결제사 SDK가 부르는 출처를 실제 결제창으로 확인해야 한다. **추천: (가)를 결제사 시험 키로 확인한 뒤.**
4. **게이트웨이 원본 확인 Secret이 빠져도 조용히 뜬다**(L1:169). (가) 운영에서는 뜨지 않게 한다 (나) 지표로 알린다. **추천: (가).**
5. **파트너 웹훅 사건을 만드는 쪽이 없다.** 내부 입구만 있다. 1번과 같은 묶음에서 다루기를 추천한다.
6. **홈 캐시 무효화가 운영에서 꺼져 있다**(L1:378). core-svc가 부를 웹 주소가 배포 값에 없고, 메시 허용 표(ADR-0285 결정 9)에도 core-svc → web 짝이 없다. 배너와 공지를 고쳐도 웹 캐시가 만료될 때까지 옛 홈이 보인다. (가) 표에 `core-svc → web REST`를 한 짝 더하고 주소를 넣는다 (나) 만료에 맡긴다. **추천: (가).** 넣어 보고 메시 시험이 표 밖이라고 막는 것을 확인한 뒤 되돌려 두었다. 허용 규칙을 넓히는 일이라 결정이 필요하다.
7. ADR 초안: ADR-0285 결정 5의 주소 꼴 `<워크로드>-grpc:<포트>`는 같은 네임스페이스에서만 풀린다. '다른 네임스페이스는 `<워크로드>-grpc.<네임스페이스>.svc.cluster.local:<포트>`로 적는다'를 보충하기를 제안한다.

8. **메시 허용 표에 부르는 쪽이 빠져 있다**(ADR-0285 결정 9). 코드는 부르는데 표에 없어 운영에서 막힌다. (가) 넷을 표에 더한다 (나) 부르는 길을 바꾼다. **추천: (가).**
    - `purchase-svc → identity-svc` REST, `ticket-svc → identity-svc` REST: 재인증 토큰의 공개키. 없으면 시작하지 않거나 늘 403이다.
    - `identity-svc → purchase-svc` REST: 14세 미만 가입 취소 때 주문 확인.
    - `queue-svc → ops-svc` REST: 셔플 확정값의 감사 기록.
9. **core-svc는 운영에서 아직 뜨지 않는다.** 값 셋을 채울 수 없다: 그림 처리 주소(image-worker는 ADR-0386이 뺐다), 좌석맵 가져오기 주소(배포 단위가 없다), 팬 좌석맵 파일 폴더(S3 어댑터가 없다). (가) 셋을 만든다 (나) 값이 없으면 그 기능만 끄고 뜨게 한다. **추천: (나)로 먼저 뜨게 하고 (가)를 배포 묶음에 넣는다.**
10. 정리 목록에서 나온 작은 결정은 ③의 '결정 필요' 줄에 있다.

내가 정해서 넣은 것 하나: 로그인 수단 변경·계정 합침·약한 재인증 양도 알림을 '결과를 모르면 한 번 더 보낸다'에 넣었다(docs/planning/04의 '보안 알림', d5 §9.1.1). 드물게 두 통이 갈 수 있다.

### 1번과 2번을 정하면 만들 것

**1. 오픈 알림과 취소표 알림**(정본 notify §4.2·§5·§6, 새 묶음 셋으로 나누기를 추천)

- **DB**(core, 마이그레이션 하나): `notification_broadcast`, `notification_broadcast_chunk`. 칸은 `docs/data.md`의 표 정의 그대로다. `slot_at` 부분 인덱스, (회차, 단계, 판) 유일 제약, 발송 역할의 권한, 끝난 뒤 30일 삭제를 함께 넣는다. 번호는 0097부터다.
- **core-svc `modules/notify`에 새로 만들 파일**: `domain/broadcast.ts`(창·판·조각 시각·밤 규칙), `domain/push-pace.ts`(푸시 서비스별 속도 조절), `application/broadcast-planner.ts`, `application/broadcast-worker.ts`, `adapters/db/drizzle-broadcast-store.ts`와 메모리 짝, 오픈·본인확인·취소표 문안.
- **고칠 파일**: `consumers/start.ts`(매진 풀림 사건 `trade.seats`, 예매 확정 때 신청을 BOOKED로 끝냄), `application/fan-notify.ts`(계획 뒤의 늦은 신청은 낱건으로), `maintenance-tasks.ts`(삭제), `deploy/workloads/core-notify-sender`(미리 늘리기), `deploy/platform/observability/alerts/notify.yaml`(밀림 경보). 푸시 종류 이름과 남길 시간은 `push-crypto.ts`에 이미 있다.
- **규모**: 새 파일 여덟 안팎과 시험(N-T1·2·7·9·10). N-T6(10만 건 속도)은 측정 창에서 잰다.
- **순서**: ① 표와 조각 워커(N-T7) → ② 오픈 알림 계획과 바뀜(N-T1·N-T9) → ③ 취소표 차례(N-T10). ①이 끝나야 ②와 ③을 나란히 할 수 있다.
- 파트너 웹훅 사건을 만드는 쪽(5번)은 ③과 같은 소비자를 쓰므로 그 뒤에 붙인다. 웹훅 발송 배포 단위도 그때 만든다.

**2. 부정 예매 안내**(정본 notify §4.5, 묶음 하나)

- **DB**(core, 마이그레이션 하나): `fraud_appeal_notice`. 칸은 `docs/data.md`에 있다. 이의 창이 닫히고 30일 뒤 삭제, 탈퇴 때 바로 삭제.
- **고칠 파일**: `modules/support/application/support-appeals.ts`의 `applyFraudAppealView`(지금은 Redis에만 쓴다. DB에서 앞 상태와 견주어 알림을 적은 뒤 Redis에 쓴다), `modules/support/inbound/fraud-appeal-views.grpc.ts`(알림 접수 잇기), `modules/notify/domain/fan-notify.ts`(종류 아홉과 문안), `domain/notification-inbox.ts`(알림함 종류).
- **새로 만들 파일**: 바뀐 것을 찾는 순수 함수 `modules/support/domain/fraud-notice.ts`, `modules/support/adapters/db/drizzle-fraud-appeal-notices.ts`.
- **ops-svc**: `LoggingFraudNotifier`는 팬 알림에는 필요 없어진다. 사본의 판이 바뀌면 core가 알린다. 조사관에게 가는 기한 알림(`deadlineNotice`)만 따로 남는다. 열린 요청을 10분마다 같은 판으로 다시 보내는 일이 있는지 먼저 확인한다(정본 forensic-replay §6.7.5).
- **규모**: 새 파일 셋 안팎과 시험(N-T16 ①~⑤). 1번과 겹치지 않아 나란히 할 수 있다. 1번보다 작고 돈·이용 제한의 통지라 먼저 하기를 추천한다.

## ⑥ 통합 시험(Docker)

알림 묶음의 통합 시험은 아래처럼 모두 돌렸다. 아직 돌리지 않은 것은 이름만 바꾼 둘이다: `services/ops-rt/test-int/ops-rt.int.test.ts`, `services/invariant-checker/test-int/invariants.int.test.ts`.

**실제로 돌린 것과 결과**(2026-12-24, 이 PC)

- 묶음 끝에 패키지 전체를 한 번씩 돌렸다: 소비자 웹(대기실 포함) 1,940개, 파트너 1,813개, 관제 콘솔 912개가 모두 통과했다. core-svc는 2,069개 가운데 2,068개 통과, 1개 실패였다. 실패는 이번에 쓴 시험의 결함이다. 정상 요청 기록은 10건에 1건만 남는데 늘 남는다고 보아, 운이 좋을 때만 통과했다. 모두 남기게 고친 뒤 그 파일 14개를 네 번 돌려 모두 통과했다. 고친 뒤 core-svc 전체를 다시 돌리지는 않았다.
- core-svc·web·partner·console-host·platform 타입 검사 통과.
- Playwright Chromium `csp/web.spec.mjs` 42개 통과. 처음에는 2개가 실패했고, 둘 다 화면이 바뀐 뒤 따라가지 못한 시험이었다. WebKit·Firefox는 돌리지 않았다.
- 배포·도구: 메시·배포 값 137개, 게이트웨이·라우트·GitOps·대조 210개, 장부·경보 52개, 데모·워크플로·린트 규칙 295개, 동결 게이트 26개, 동결 달력 13개, 데모 비밀(POSIX 권한 시험 셋은 Windows라 건너뜀) 통과. `pnpm lint` 통과. 문서 점검 오류 0.
- 그 밖: 검사기 26개, 결제사 흉내 33개, 티켓 도메인 6개, platform 추적·계측 54개와 타입 검사 통과.
- Docker 통합: 경보 규칙(promtool) 12개 통과. core-svc 8파일 84개 가운데 83개 통과, 1개 실패(새로 쓴 웹훅 임대 시험의 준비 자료에 판매자 행이 없었다). 고친 뒤 그 파일과 남은 여덟 파일을 함께 돌려 124개가 모두 통과했다.

**날짜**(해가 바뀌면 깨질 시험)

- 파티션(달마다 나눈 표) `notification_delivery`에 고정 날짜로 쓰면서 파티션은 '지금' 기준으로 만드는 통합 시험 다섯을 찾아 시험의 날짜로 만들게 고쳤다: `booking-confirmed`, `fan-notify`, `notify-cs-case-queue`, `notify-provider-resend`, `web-push-wiring`. **다섯의 통합 시험은 아직 다시 돌리지 않았다.** Docker 자리를 기다린다.
- 이 프로세스의 시계를 40일 앞으로 옮겨 단위 시험을 돌렸다. ops 2,509·payment 4,016·purchase 5,211개와 작은 서비스 열넷이 모두 통과했다. core·identity·ticket·queue·trust·admission·realtime과 화면 패키지 일부는 차례를 기다린다.
- 통합 시험은 고정 날짜와 '지금'을 함께 쓰는 74개를 골랐다. 옮긴 시계로는 아직 돌리지 못했다.


## 공용·정본 파일 고친 것

- `packages/platform`: `src/trace-boundary.ts`의 정규식 한 줄(추적 글자에서 `=`·`:`·쉼표 뒤 경로의 쿼리도 지운다, RV-30)과 그 시험 파일 하나.
- `packages/api-client/src/client.ts`: 여러 값 조건을 쉼표로 보낸다(②-19). 생성물은 고치지 않았다.
- `packages/contracts`·`docs/api`·`CLAUDE.md`: 고치지 않았다.
- `docs/architecture.md`: §11 목록에 ADR-0547 한 줄.
- 정본: `docs/frontend.md` §5.14.2, `docs/security/asvs/frontend.md` 3.6.1, `docs/features/notify.md` §11(지표 이름 둘), `docs/infra.md` §4.1(게이트웨이 표 한 칸, 생성기가 멈추는 경우 하나).

## ⑦ 남은 것

- 정리 목록에서 판정하지 않은 줄은 없다.
- 미구현이라 닫지 못한 규칙: ⑤-1·2·5, 관제 콘솔의 유휴 58분 경고(FE-T23, 관제 갈래 몫), 승격 PR의 이미지 취약점 기한 확인(D-T13), 알림 발송 단위의 바깥 나가기 규칙(V-T34 ⑤)과 웹훅 발송 배포 단위.
- 광고 발송기를 만들 때 `notify_ad_sent_quiet_hours_total` 경보(SEV2)를 함께 더해야 한다.
- ⑤-6을 (가)로 정하면 core-svc와 web의 Secret에 같은 `PEAKET_INTERNAL_TOKEN`도 넣어야 한다.
- 스크립트 무결성 채우기의 지연은 재지 않았다. Chromium으로만 봤다.

## ⑧ 합칠 때 부딪치는 곳

`git merge-tree`로 미리 합쳐 봤다. 나무만 만들었고 가지는 바꾸지 않았다.

| 갈래 | 부딪치는 파일 | 맞추는 법 |
| --- | --- | --- |
| `night4/ops`, `night4/money` | `tools/ci/ledger.mjs`, `ledger.test.mjs` | ①의 합친 파일 |
| `night4/gate` | `services/core-svc/test/notify-webhook.http.test.ts` | 시험 이름 끝의 ID를 둘 다 남긴다 |
| `night4/seat` | `docs/architecture.md`, `services/core-svc/test/fan-notify-http.test.ts` | ADR 목록 줄과 시험 ID를 둘 다 남긴다 |
| `night4/vendor` | `services/core-svc/test/notify-provider-adapters.test.ts`, `notify-provider-events.test.ts` | 대행사 시간 초과의 뜻이 같은지 본 뒤 둘 다 남긴다 |

라우트 생성 파일 다섯(`deploy/gateways/*.routes.yaml`)은 손으로 맞추지 말고 `node tools/ci/gateway-routes.mjs --write`로 다시 만든다.

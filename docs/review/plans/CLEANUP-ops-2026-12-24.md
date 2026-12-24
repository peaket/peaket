# CLEANUP-ops: 관제·분석·포렌식·봇 방어·고객 지원 정리 (2026-12-24)

작업 가지는 `night4/ops`, 시작점은 `201b1a15e`다. 절차는 ADR-0523을 따른다. 장부는 `node tools/ci/ledger.mjs`가 시험 이름을 읽어 만든다.

## ① 장부 항목별 결과 수

| 장부 | 시작 | 지금 | 지금의 보안 항목 | 지금의 시나리오 |
| --- | --- | --- | --- | --- |
| control-tower | 137 | 31 | 2 | 29 |
| analytics | 145 | 22 | 16 | 6 |
| forensic-replay | 98 | 4 | 2 | 2 |
| bot-defense | 22 | 5 | 1 | 4 |
| support | 79 | 6 | 6 | 0 |
| 합 | 481 | 68 | 27 | 41 |

**표본 확인 결과.** 첫 보고의 220개는 틀린 값이었다. 그때 장부 도구를 고쳐 폴더째 넓혔더니 223행이 '자동 시험'이 됐다. 권한·개인정보·감사 행을 읽어 보니 틀린 것이 1할을 넘어 223행을 모두 읽었다. 그 도구 변경이 센 증거로는 닫을 수 없는 행이 62개였다. 까닭은 셋이다.

- 같은 서비스의 다른 기능 시험이 같은 ID 태그를 달고 있었다. 예를 들어 포렌식의 '권한 문서' 행을 공지 화면 시험이 닫았다.
- 이 묶음에서 만든 훑기 시험의 태그가 과했다. 리디렉션을 보는 시험에 '나가는 대상 허용 목록'(13.2.5) 태그가 있었다. 뗐다.
- ops-svc만 보는 시험이 분석 적재기의 행까지 닫았다.

**도구를 다시 좁혔다.** 폴더를 넓히는 변경을 모두 되돌렸다. 대신 시험을 읽고 확인한 파일만 `tools/ci/ledger-reviewed.json`에 적는다. 거기 적혀 있고 그 파일에 그 ID의 태그도 있을 때만 센다. 적힌 줄이 낡으면 `tools/ci/ledger.test.mjs`가 실패한다. 다른 문서의 판정은 바뀌지 않는다.

**합칠 때.** 돈 갈래가 고친 한 줄(`Object.hasOwn`)은 글자까지 같게 넣어 부딪치지 않는다. 웹 갈래의 `ASVS_FEATURE_FILES`와 같은 이름을 쓰던 상수는 없앴다. 웹 갈래는 '공통'이라고 적은 행에 공용 코드의 시험을 세게 하므로, 합친 뒤에는 이 다섯 문서의 닫힌 수가 여기보다 커질 수 있다. `tools/ci/alert-check.test.mjs`의 전체 경보 수는 웹 갈래도 고쳤으니 합친 뒤 다시 세야 한다.

## ② 찾아 고친 결함

| 영향 | 결함 | 고침 | 커밋 |
| --- | --- | --- | --- |
| 개인정보 | 부정 예매 조사 경로가 팬과 관리 계정 ID를 원문으로 로그에 적었다 | 로그용 가명으로 바꿈 | `93dc5700c` |
| 개인정보·감사 | 자료 요청 상세(대상자 식별값)를 열어도 접속기록이 남지 않았다 | 열 때 남기고, 남길 수 없으면 503으로 닫음 | `0b459e8d6` |
| 권한·감사 | 조사 경로에서 역할이 없는 사람이 틀린 본문을 보내면 400이 나가고 거절이 기록되지 않았다 | 본문 검사 앞의 가드가 403으로 막고 기록함. 허용 역할은 그대로다 | `6ae442617` |
| 권한·감사 | 신원 서버가 답하지 않으면 조사 경로가 503이고 연구 추출 거절이 기록되지 않았다 | 정본대로 403으로 닫고 기록함 | `93dc5700c` |
| 권한·감사(공용) | 역할로 막힌 요청의 로그에 누가 시도했는지가 없었다. 모든 서비스에 해당한다 | `packages/platform/src/auth.ts`가 거절할 때 가명을 남김 | `7def18f51` |
| 법정 기한 | 보안 사고 기한 경보에 규칙만 있고 값을 내는 코드가 없어 울릴 수 없었다. 사고 등록의 SEV1도 없었다 | 지표와 경보를 냄 | `0b459e8d6` |
| 법정 기한 | 사고 통지 14일 기한을 신고 시각이 아니라 안 시각부터 셌다 | 신고를 마친 때부터 셈 | `0b459e8d6` |
| 법정 기한 | 부정 예매 취소 마감 알림과 조사 경보가 로그에만 남고 경보로 오르지 않았다 | 경보 저장소에 씀 | `93dc5700c` |
| 권리 | 소명 둘을 한 번에 인정하면 번호가 겹쳐 PostgreSQL에서 실패할 수 있었다 | 번호를 이어서 매김 | `93dc5700c` |
| 실패를 '없음'으로 | 승인 목록이 `kind`를 읽지 않아, 다른 종류가 100건을 넘으면 계약 변경 승인이 없는 것처럼 보였다 | `kind`로 거른 뒤 자름 | `bae46817e` |
| 실패를 '없음'으로 | 계약 변경 승인 카드가 읽기에 실패하면 사라졌고, CS 처리함은 이어진 승인을 못 읽은 것과 없는 것을 같게 봤다 | 까닭과 [다시 불러오기]를 보임 | `bae46817e` |
| 잘못된 목록 | CS 건·승인·명령 목록에 같은 조건을 두 번 보내면 조건이 사라져 거르지 않은 목록이 나갔다 | 400으로 거절함 | `6ae442617`, `bae46817e` |
| 개인정보 | 분석 적재기가 실으면 안 되는 개인정보 칸을 받거나 가명 키를 얻지 못해도 경보가 없었다. 지표만 세거나 로그만 남겼다. 정본은 SEV2로 정했다 | 키 실패 지표를 더하고 경보 셋을 만듦 | `024f5b5ba` |
| 개인정보 | 분석 적재기가 실으면 안 되는 개인정보 칸을 받거나 가명 키를 얻지 못해도 경보가 없었다. 지표만 세거나 로그만 남겼다. 정본은 SEV2로 정했다 | 키 실패 지표를 더하고 경보 셋을 만듦 | `024f5b5ba` |
| 암호화 | ClickHouse로 가는 배포 주소 여섯 곳이 암호화하지 않는 포트였다(8123 다섯, 법정 접속기록을 싣는 수집기의 9000 하나). ClickHouse는 메시 밖이라 메시도 암호화하지 않는다 | 모두 TLS 포트(8443, 수집기는 9440)로 바꾸고 마감 실행기는 TLS를 켰다. 평문 주소가 다시 들어오면 시험이 막는다 | 이번 |
| 오류 글 | 제어 명령을 받는 세 서비스(queue·admission·purchase)가 저장소 오류 글을 부르는 쪽에 그대로 답했다 | 일반 문구만 답하고 원래 글은 로그에 남긴다 | 이번 |
| 권한 | 명령 6의 요청자 본인이 승인하면, 결제사 배정을 못 읽는 동안 403이 아니라 503을 받았다 | 묻기 전에 403으로 막는다 | 이번 |
| 장부 | 시험 이름의 세부 번호가 틀려 보지 않은 기준이 닫힌 것으로 보였다 | 이름을 바로잡음 | `0b459e8d6` |

## ③ 정리 목록 줄별 판정

네 분야로 고른 196줄을 모두 판정했다: 이미 닫힌 줄 33, 안 고침 90, 이미 고쳐짐 53, 고침 14, 일부 고침 2, 일부 남음 1, 다른 갈래 1, 일부 닫힘 1, 결정 필요 1.
'안 고침'에는 다른 갈래의 코드, 사람이나 실제 서버로 볼 일, 고칠 것이 없는 기록 줄이 들어 있다.

| 파일:줄 | 첫 60자 | 판정 | 근거 |
| --- | --- | --- | --- |
| lane1:9 | F-09-6 구현 리뷰 IR096-09: HttpCorePromoterDirectory의 404→fals | 이미 고쳐짐 | `services/ops-svc/test/http-core-promoters.test.ts`가 있다 |
| lane1:11 | F-09-6 구현 리뷰 IR096-11: 역할 변경 멱등 #prior가 대상 계정 감사에서 찾아 호출자  | 이미 고쳐짐 | `#prior`가 부른 계정을 받아 견준다 |
| lane1:81 | PRF-161: orders-e2e의 201 시험이 조사용 가명 호출 50ms 한도에 기대어, 통합 시험 전 | 안 고침 | 다른 갈래의 코드라 이 갈래에서 고치지 않는다 |
| lane1:122 | 시범 묶음(R-438): 결제 SDK 로딩 실패 sdk_load_failed가 콘솔 기록까지다(웹에 화면 | 안 고침 | 팬 웹 코드라 웹 갈래 몫이다. 지금도 사실이다 |
| lane1:161 | BAT-055(R-665, RV-26): VF-02 정적 시험이 '쿠키 인증 쓰기 라우트'를 jwt가 쿠키를 | 안 고침 | 게이트웨이·배포·공용·돈 코드다. 그 갈래에서 본다 |
| lane1:182 | BAT-055(R-665, W7-WIR-02): 라우트를 ops-svc로 돌리는 일은 BAT-060이 하고, | 이미 고쳐짐 | 그 파일이 저장소에 없다 |
| lane1:185 | BAT-055(R-665, W7-WIR-10): 소비자 웹의 후기 운영자 조치가 ops-api를 쿠키와  | 안 고침 | 팬 웹 코드라 웹 갈래 몫이다. 지금도 사실이다 |
| lane1:232 | W8-L1-ci-fix4(R-670, CI 흔들림): develop CI 실행 43907749815 1차에서 | 안 고침 | 부하 때만 나는 시험 흔들림이다. 이번에 다시 나는지 보지 않았다 |
| lane1:237 | W9-ci-route(R-677) 리뷰 낮음: docs/infra.md §4.1 게이트웨이 표(86행)의 g | 안 고침 | 지금도 사실이다. 정본 `docs/infra.md` 표의 글이라 문서 갈래가 더한다 |
| lane1:257 | HOT-420(BAT-061 RV-06): ADR-0285 결정 5는 메시 없는 실행에도 <워크로드>-gr | 안 고침 | 게이트웨이·배포·공용·돈 코드다. 그 갈래에서 본다 |
| lane1:295 | BAT-059(R-741, R059-13): trustedTerminatedAt의 기준 Kafka 시각은 | 안 고침 | 게이트웨이·배포·공용·돈 코드다. 그 갈래에서 본다 |
| lane1:306 | BAT-215(R-776, 검증 M12): trust-svc src/main.ts의 stream-work | 이미 고쳐짐 | `services/trust-svc/test-int/main-kafka-module-prod.int.test.ts`가 있다 |
| lane1:328 | F-09-3(RV093-08 중간): topicOverrides의 cluster와 생성 topics | 이미 고쳐짐 | `tools/ci/data-platform.test.mjs`가 토픽의 정리 방식을 단언한다 |
| lane1:360 | F-11-2(2026-11-26 감독 결정 2): BOT-080 잔여 — services/ops-svc/s | 이미 고쳐짐 | `sampleView`가 두 종류 모두 null을 준다 |
| lane1:372 | IR096-09(중간): services/ops-svc/src/adapters/http-core-p | 이미 고쳐짐 | 위와 같은 시험 |
| lane1:376 | 남은 화면·BAT-045: SCR-064 관리 계정 화면, 세션 강제 종료 콘솔 표시, BAT-045 | 안 고침 | 여러 일을 묶은 줄이다. SCR-064 화면은 생겼고 AWS·야간 검사는 남았다 |
| lane1:400 | F-04-9(2026-12-04 검증 중간 VF-01): apps/forensics/scripts/load | 안 고침 | 세 단언 가운데 회차 ID는 있다. 세션 번호·계정 번호 없음은 확인하지 못했다 |
| lane1:402 | F-04-9(검증 낮음 VF-04): apps/forensics/scripts/measure-replay. | 이미 고쳐짐 | 명령줄 오류는 끝 코드 2다 |
| lane1:405 | CIFIX-2(2026-12-04 감독, 다음 CI 고침 묶음): ① tools-check 뒤 단계 기존 실 | 안 고침 | CI 여러 잡의 묶음 줄이다. CI에서 다시 봐야 한다 |
| lane1:414 | CIFIX-4(2026-12-04 감독, 다음 CI 고침 묶음, CIFIX-3 초안 PR #80 실행 472 | 안 고침 | 게이트웨이·배포·공용·돈 코드다. 그 갈래에서 본다 |
| lane1:482 | 낡은 시험 하나: ops-svc test-int/ops-alerts-list.int.test.ts의 F- | 이미 고쳐짐 | 시험은 이미 200을 기대한다. 계약 설명과 처리기 주석은 남았다(⑤) |
| lane2:5 | BAT-425 R-592 리뷰 중간: payment-svc 배상 송금 계약·가짜 어댑터는 있으나 ops-sv | 안 고침 | 다른 갈래의 코드라 이 갈래에서 고치지 않는다 |
| lane2:8 | HOT-220: 좌석 층이 Layer 하나라 고르기만 바뀌어도 모든 구역 좌석을 다시 그리고, 좌석 끌기 중 | 안 고침 | 다른 갈래의 코드라 이 갈래에서 고치지 않는다 |
| lane2:41 | HOT-343 확인 중: 웹 좌석 화면(개발 서버 3000, /booking/[eventId]/seats | 안 고침 | 다른 갈래의 코드라 이 갈래에서 고치지 않는다 |
| lane2:82 | BAT-170 R-660 리뷰 R170-6 낮음: 예외 상자를 정본 셋으로 좁혀 관제 화면 svg.char | 안 고침 | 화면 재배치 검사의 표시 자리다. 브라우저 검사와 함께 고쳐야 해 이번에 손대지 않았다 |
| lane2:109 | BAT-165 R-663 정확성 W7L2-C2·잇기 W7L2-W3 중간: 브라우저에서 거른 후보(peek)를 | 안 고침 | 다른 갈래의 코드라 이 갈래에서 고치지 않는다 |
| lane2:149 | BAT-171 R-696 리뷰 R171-5 낮음: 관제 그래프 figure data-reflow-excep | 안 고침 | 화면 재배치 검사의 표시 자리다. 브라우저 검사와 함께 고쳐야 해 이번에 손대지 않았다 |
| lane2:153 | BAT-171 R-696 검증 살아남은 표본 가운데 결함이 아닌 것(시험 더할 일 아님, 묶음): V171- | 안 고침 | 화면 재배치 검사의 표시 자리다. 브라우저 검사와 함께 고쳐야 해 이번에 손대지 않았다 |
| lane2:212 | F-03-1 R-788 RV-06 낮음: 콘솔 흐름이 4xx에도 끝없이 다시 연다 | 안 고침 | 지금도 사실이다. 간격을 두고 다시 열어 서버를 몰아치지는 않는다. 정본에 멈추는 조건이 없다 |
| lane2:216 | F-03-1 R-788 RV-10 낮음 남은 것: 0028 SECURITY DEFINER, 위젯 흐름  | 이미 고쳐짐 | 위젯 칸은 1,024자로 묶여 있다. 0028의 정의자 권한은 마이그레이션이라 손대지 않았다 |
| lane2:222 | F-03-2 R-789 미확인: build-remote.yml 실제 실행(푸시 전), 숨긴 탭 30초 화 | 안 고침 | 사람이나 실제 서버로 확인할 일이다 |
| lane2:223 | F-03-3 R-798 못 한 것: 원격 위젯 둘 머리 '자세히 보기'가 위젯 패키지의 목업 주소·noref | 안 고침 | 사람이나 실제 서버로 확인할 일이다 |
| lane2:285 | F-06-3 구현 리뷰 IR-15(중간): MINOR_CONTRACT_CANCEL의 evidenceCh | 이미 고쳐짐 | `isEvidenceChecked`가 허용 값만 받는다 |
| lane2:287 | F-06-3 구현 리뷰 IR-24(낮음): 콘솔 지급 지문 경고가 digestMatches(digest,  | 안 고침 | 견줄 지금 지문이 응답에 없다. 지급이라 돈 갈래와 정한다 |
| lane2:288 | F-06-3 구현 리뷰 IR-25(낮음): relatedOrderIds에 targetRef와 같은 주 | 안 고침 | 같은 주문 합치기는 고쳐져 있다. 남은 `canApprove`의 기한은 돈 승인 규칙이라 손대지 않았다 |
| lane2:291 | F-02-5 시험 리뷰 TR-06(중간): 적용 확인 행을 ops-svc 파드 둘이 동시에 볼 때 FOR  | 이미 고쳐짐 | `f025-apply-check.int.test.ts`의 F025-APPLY ㉓이 파드 둘을 겹쳐 본다 |
| lane2:295 | F-02-5 시험 리뷰 TR-10(낮음): core-svc 관제 조치는 not.toBe(503), 내부  | 안 고침 | 다른 갈래의 코드라 이 갈래에서 고치지 않는다 |
| lane2:356 | 관제 화면 SCR-048: design/d5 '올리기 간격 충돌' 행의 commander [간격 예외로  | 안 고침 | 지금도 단추가 없다. 요청 본문을 만드는 함수만 있고 화면이 부르지 않는다 |
| lane2:357 | core-svc 운영 배포 값: 공개키 묶음 주소 PEAKET_IDENTITY_JWKS_URL은 넣었다. | 안 고침 | 다른 갈래의 코드라 이 갈래에서 고치지 않는다 |
| lane2:436 | 관제 계약 조건 승인 apps/console-host/src/pages/cs-approvals/ui/Con | 고침 | 못 읽으면 까닭과 [다시 불러오기]를 보인다 |
| lane2:437 | 관제 CS 처리함 apps/console-host/src/pages/cs-inbox/ui/Connected | 고침 | 못 읽은 것과 없는 것을 가른다 |
| lane2:441 | 팬 후기 목록은 읽지 못하면 '지금은 후기를 볼 수 없습니다'만 보이고 다시 읽는 버튼이 없다. apps/ | 안 고침 | 후기 목록에는 [다시 불러오기]가 생겼다. 공연 상세의 후기 요약은 웹 갈래 몫이다 |
| lane2:442 | 확인하지 않은 것: 팬 후기 쓰기와 결제 결과 화면의 실제 브라우저 확인, 관제 화면에서 새로 바로 보이게  | 안 고침 | 사람이나 실제 서버로 확인할 일이다 |
| lane2:452 | 확인하지 않은 것: 총괄이 관제 화면에서 눌러 반려하기, 확정 알림, 정정·이의 기각·지급 완료 알림의 실제 | 안 고침 | 사람이나 실제 서버로 확인할 일이다 |
| lane2:460 | 관제가 답을 받지 못한 채 화면을 새로 고치면 멱등 키(같은 요청이 두 번 처리되지 않게 붙이는 번호)가 사 | 안 고침 | 지금도 사실이다. 화면 저장소에 키를 두려면 저장 규칙(ASVS 14.3.3)을 먼저 정해야 한다 |
| lane2:494 | 확인하지 않은 것: 실제 서버의 승인된 공연에 규칙 저장하기, 등록 정보 탭(다른 가지가 고치는 중), 명단 | 안 고침 | 사람이나 실제 서버로 확인할 일이다 |
| lane2:498 | 로컬에서 관제의 판매 승인은 아직 422 sale-review-pg-unavailable이다. 토스 지급 | 안 고침 | 다른 갈래의 코드라 이 갈래에서 고치지 않는다 |
| lane2:552 | 실제 로컬 서버와 브라우저에서 배송지 창, 접속기록이 ops-svc까지 가는지, 엑셀로 연 송장 양식을 본다 | 안 고침 | 사람이나 실제 서버로 확인할 일이다 |
| lane2:553 | 배포는 ops-svc가 먼저, core-svc가 나중이다. 되돌릴 때는 거꾸로다(ADR-0531). | 안 고침 | 기록 줄이다. 코드에서 고칠 것이 없다 |
| lane2:559 | 소유자 결정: 티켓을 한 장도 발권하지 않은 회차에 기기를 미리 배치하게 할지. 지금은 고를 구역이 없어 콘 | 안 고침 | 게이트웨이·배포·공용·돈 코드다. 그 갈래에서 본다 |
| lane2:587 | 보통: 로컬 개발 서버 묶음에 core-svc Outbox 릴레이가 없다. 파트너가 배송지나 명단을 본 기록 | 안 고침 | 지금도 사실이다. 로컬 개발 도구이고 전용 DB 계정이 필요하다 |
| lane3:5 | BOT-055 브라우저 확인: 좌석 화면을 열 때마다 CSP 위반 script-src eval이 1건 생 | 안 고침 | 다른 갈래의 코드라 이 갈래에서 고치지 않는다 |
| lane3:8 | BAT-200(BOT-090): 같은 회차를 취소하고 다시 줄 선 뒤 또 격리되어 이의를 보내면 앞 대기 참 | 안 고침 | 대기열·엣지 갈래의 저장 계약을 바꿔야 한다 |
| lane3:12 | BAT-200: 화면에서 queue-svc·trust-svc·identity-svc까지 띄우는 로컬 실제 스 | 안 고침 | 로컬 도구를 둘지는 감독이 정한다 |
| lane3:19 | BAT-195(BOT-065): 키 회전 이음 기간의 옮기기 왕복(옮길 키 보기·되살리기·마무리)이 요청 데 | 안 고침 | 키 회전 때만 최악 400ms다. 판정 시간은 측정으로 정한다 |
| lane3:22 | BAT-195(BOT-065): trust_block_list_hits_total이 signal 라벨 | 안 고침 | 지금도 사실이다. 지표 이름을 바꾸면 대시보드와 경보가 함께 바뀐다 |
| lane3:23 | BAT-195(BOT-065): RESTORE에 바이트 인자를 넘기려고 HotRedis 인자 형을 t | 안 고침 | 운영 ElastiCache에서 봐야 한다 |
| lane3:24 | BAT-195(BOT-065): 조사 적재 inv-ingest가 그림자 판정 기록(shadow tru | 안 고침 | 정본 `docs/streaming.md` 표에 줄이 없다. 문서 갈래 몫이다 |
| lane3:26 | HOT-012 구현 리뷰 IR-03(낮음): mode:entry 값에는 판이 없어, 부른 쪽이 포기한 켬 | 안 고침 | 대기열·엣지 갈래의 저장 계약을 바꿔야 한다 |
| lane3:33 | BOT-047 브라우저 확인: 공연 상세의 콘솔 오류 한 줄. CSP의 frame-src 'none' ht | 안 고침 | 다른 갈래의 코드라 이 갈래에서 고치지 않는다 |
| lane3:35 | BAT-203: queue-svc 전체 시험을 두 번 돌리는 가운데 GrpcTrustRisk.verify( | 안 고침 | 부하 때만 나는 시험 흔들림이다. 이번에 다시 나는지 보지 않았다 |
| lane3:61 | BAT-420(GAT-110) 다시 보기 2 N5: 파트너 넣기 정책의 WITH CHECK가 promoter | 안 고침 | DB 마이그레이션이고 돈 갈래(회차 취소) 몫이다 |
| lane3:62 | BAT-420(GAT-110) 다시 보기 2 N6: ops가 category를 버려 같은 취소 ID의 '환급 | 안 고침 | 건 분류를 남기거나 키를 바꾸려면 돈 갈래와 함께 정해야 한다 |
| lane3:93 | 2026-11-19 흔들림(전체 감독이 넘김): identity test/trust-login-risk.t | 안 고침 | 부하 때만 나는 시험 흔들림이다. 이번에 다시 나는지 보지 않았다 |
| lane3:109 | F-06-2 RV-15 낮음: ops-svc 시험이 apps/console-host·packages/a | 이미 고쳐짐 | CLAUDE.md의 의존 밖 가져오기 목록에 ops-svc 시험이 적혀 있다 |
| lane3:110 | F-06-2 검증 1: 어느 표본에도 실패하지 않은 시험 파일 cs-case-deadlines.test.t | 안 고침 | 틀린 구현을 넣어 다시 재지 않았다 |
| lane3:123 | F-06-7 데모 무대: 합본 Service가 queue gRPC 50052를 열지 않아 데모 값에 queu | 안 고침 | 지금도 사실이다. 데모 합본 Service 포트가 필요하다 |
| lane3:124 | F-06-7 TR-12 낮음: 통합 B-T28 ⑥의 trust tr:lbl 판 확인이 빠졌다(test- | 이미 고쳐짐 | 통합 시험이 `tr:lbl`을 단언한다 |
| lane3:125 | F-06-7 TR-16 낮음: ops 통합 시험이 queue·trust·identity 원본을 의존 선언 밖 | 이미 고쳐짐 | CLAUDE.md의 의존 밖 가져오기 목록에 ops-svc 시험이 적혀 있다 |
| lane4:34 | W12-mesh(R-738) 리뷰 RV-01 중간·보안 성격(기존): payment-svc settleme | 안 고침 | 게이트웨이·배포·공용·돈 코드다. 그 갈래에서 본다 |
| lane4:36 | BAT-355(R-742) 검증 빈틈: C-T49 커밋 쪽(조립에 auditMac 없이 막힌 키로 '기록 트 | 일부 남음 | 하나씩 봤다. 이미 됨: 검증 잡은 임시 키면 끝 코드 2로 멈춘다(코드). 남음: 검증 잡의 끝 코드 0·1·2 시험, 막힌 키로 커밋되는 경로에서 KMS를 부르지 않는다는 단언, 재인증의 도쿄 넘김 시험, 운영 시작 실패 시험, 동시 승인 409의 원인. 모두 시험의 빈칸이고 결함은 찾지 못했다 |
| lane4:37 | 감독 넘김(2026-11-22): ops-svc·ticket-svc test:integration을 도는 | 이미 고쳐짐 | 두 서비스의 통합 시험이 `ci-node.yml`에 있다 |
| lane4:41 | F-02-1(R-779) 리뷰 중간·낮음·검증 빈틈(계획 docs/review/plans/F-02-1.md  | 일부 고침 | 고침: RV-09의 안쪽 오류 글(받는 쪽 셋이 저장소 오류 글을 그대로 답했다). 이미 됨: RV-10(`main.ts`가 끝낼 때 닫는다), RV-14(배포 값에 제어 주소 넷이 있다), B2·B8·B16 시험. 남음: RV-05(10초 지난 명령을 이어 보내면 모두 ack해도 FAILED이고 사유가 첫 서비스 이름이다. 정본 T10과 시험 F021-VER ⑤-2가 정한 동작이라 고치지 않았다), RV-08·11·12·13·15·16, RV-09의 크기 상한 |
| lane4:43 | F-02-2(R-790) 리뷰 중간·낮음·검증 빈틈(계획 docs/review/plans/F-02-2.md  | 일부 고침 | 고침: RV-08(요청자 본인의 승인은 결제사 배정을 묻기 전에 403). 이미 됨: RV-04(F022-REL ⑦~⑪), simulatorPg의 local·ci 밖 시험(F022-REL ⑥). 남음: RV-03, RV-06(`main.ts`를 실제로 띄우는 시험), RV-07, RV-09(준비 작업 이름이 셋에서 같다), RV-10~12, 전환 뒤 실제 결제창이 어느 결제사로 가는지의 시험 |
| lane5:32 | 리뷰 낮음·중간: RV-06(주 첫 영업일 06시 한 시간 안 실패면 그 주 상품 정산서를 다시 계산하지 않 | 다른 갈래 | 네 분야 것은 RV-17뿐이다: ops-svc에 `openapi:emit`이 아직 없다(어느 서비스에도 없어 계약 깨짐 검사의 서비스 비교가 돌 대상이 없다. 모든 서비스에 걸친 일이라 따로 정해야 한다). 나머지는 정산이라 돈 갈래 몫이다 |
| lane5:33 | 시험: E-02 ops-svc 통합 시험이 CI ci-node.yml 통합 잡에 없다(TA-V15). 검 | 일부 닫힘 | ops-svc 통합 시험은 CI에 들어 있다(`ci-node.yml` 무리 c). `resolution_note` 길이 제약과 정산 묶음의 통합 시험은 payment-svc 것이라 돈 갈래 몫이다 |
| lane5:40 | 리뷰 RV-03(정보): ops settlement-dependency-unavailable·payou | 안 고침 | 지금도 사실이다. 가이드라인이 꼭 요구하지는 않고 지급 코드라 돈 갈래 몫이다 |
| lane5:61 | 흔들림 후보(부하 중 단위·통합 시간 초과, 단독 통과): payment settlement-busines | 안 고침 | 부하 때만 나는 시험 흔들림이다. 이번에 다시 나는지 보지 않았다 |
| lane5:67 | 같은 꼴 [200,409] 단언이 있는 다른 모듈(ops approval-request·payout-ap | 안 고침 | 기록 줄이다. 코드에서 고칠 것이 없다 |
| lane5:71 | C-08 [가정]: 포트원 이체 원장 balance의 뜻·콘솔 출금 withdrawalType·포트원 | 안 고침 | 다른 갈래의 코드라 이 갈래에서 고치지 않는다 |
| lane5:96 | IR-06(중간): 승인 목록 처리기가 kind를 무시하고 네 종류를 합친 뒤 limit로 자른다.  | 고침 | `kind`로 거른 뒤 자른다. 100건 넘는 같은 종류의 커서는 아직 없다 |
| lane5:130 | SCR-016 사진 업로드·관제 후기 패널의 실제 Chromium 누름은 F-08-7(웨이브 끝 브라우저 확 | 안 고침 | 사람이나 실제 서버로 확인할 일이다 |
| lane5:149 | C-01(낮음, 그 밖, TR-15): 계획 §7과 시험 커밋 98e38b669 본문이 콘솔 시험을 36 | 안 고침 | 기록 줄이다. 코드에서 고칠 것이 없다 |
| lane5:150 | 반영(2026-11-26): 지적 반영 커밋에서 콘솔 시험 수를 4로, 새 시험 합계를 38개(이전  | 안 고침 | 기록 줄이다. 코드에서 고칠 것이 없다 |
| lane5:156 | C-01(낮음, 그 밖, TR-16): 계획 §7:214의 "console-host typecheck 2건  | 안 고침 | 기록 줄이다. 코드에서 고칠 것이 없다 |
| lane5:161 | 후속 후보(구현 리뷰 IR13-04·IR13-08, 2026-11-27): 실제 판의 비밀번호·패스키 줄은  | 안 고침 | 패스키·비밀번호 변경은 뒤 기능의 몫이다 |
| lane5:208 | IR-01(낮음): services/ops-svc/test-int/payout-approval-cutove | 안 고침 | 여러 빈틈을 묶은 줄이다. 돈 부분은 돈 갈래 몫이고, 나머지는 하나씩 확인하지 못했다 |
| lane5:230 | F-06-3-notice(2026-12-16 R-1068 마침): 지급이 미뤄지면 판매자에게 이메일을 | 안 고침 | 기록 줄이다. 코드에서 고칠 것이 없다 |
| lane6:4 | F-04-9 IR-07(중간): 봇 등급 12칸 가운데 행동이 갈리는 것은 VOLUME(여러 좌석·기기 묶음 | 안 고침 | 지금도 사실이다. 데모 합성 자료의 등급 구분이다 |
| lane6:7 | F-04-9 IR-10(낮음): 시험 공백. ① FX-T1 ② 이름의 '생성기 판' 경우가 없다(판 3은 | 안 고침 | 경계 시험은 더 있다. 생성기 판 이름은 그대로다 |
| lane6:12 | F-04-12 TR-20(낮음): investigation-http.test.ts가 공유 clock을 | 이미 고쳐짐 | 시계를 `finally`에서 되돌린다 |
| lane6:14 | F-04-12 IR-07 잔여(낮음): 응답 notifiedHolderCount가 알림에 실패한 받은 사 | 안 고침 | 받은 사람 수를 알림 앞에서 적는다. 팬 알림을 만드는 일(⑤ 끝)과 함께 고친다 |
| lane6:15 | F-04-12 IR-12(중간): 후보·사건 목록 커서가 id > cursor인데 정렬은 점수·구매비· | 이미 고쳐짐 | 커서가 정렬 값과 같은 차례를 쓴다 |
| lane6:17 | F-04-12 IR-14(낮음): createCase가 putCase의 모든 오류를 409 frau | 이미 고쳐짐 | 겹침만 409로 바꾼다 |
| lane6:19 | F-04-12 IR-16(낮음): 목록 query를 생성 스키마로 검증하지 않아 eventId=not-a- | 고침 | 회차 ID·상태·정렬·개수를 검사해 400으로 답한다 |
| lane6:21 | F-04-12 IR-18(낮음): FraudClusterRunService·VerifyDailySnap | 이미 고쳐짐 | `main.ts`가 하루 검증과 계산 실행을 켠다 |
| lane6:24 | F-04-13 TR-19(낮음): services/ops-svc/test/fraud-action-http. | 이미 고쳐짐 | 시계를 `finally`에서 되돌린다 |
| lane6:26 | F-04-13 IR-21(중간): listApprovals가 awaitingMyApproval을 무시 | 고침 | `awaitingMyApproval`을 지킨다. 커서는 아직 null이다 |
| lane6:34 | F-04-13 IR-37(중간): 사본 어댑터의 lock_active·lock_expires_at· | 안 고침 | 주소가 없을 때의 동작을 따로 확인하지 못했다. 배포 값과 함께 정할 일이다 |
| lane6:39 | F-04-14 TR-19(중간): migration-0039.test.ts가 evidence_custo | 안 고침 | 제약 이름은 이미 배포한 마이그레이션의 것이라 시험이 틀리지 않는다 |
| lane6:40 | F-04-14 TR-20(중간): FX-T19 ⑦이 전역 fetch만 가로챈다. node:https | 안 고침 | 지금도 `fetch`만 막는다. 서버가 밖을 부르는 길은 SRC ⑩이 따로 막는다 |
| lane6:41 | F-04-14 TR-21(중간): moto beforeAll 재시도 루프가 CreateBucket과  | 이미 고쳐짐 | 버킷과 키 만들기가 다른 되풀이로 나뉘었다 |
| lane6:43 | F-04-14 TR-26(낮음): FX-T19 ⑥은 문의 유형이 다른 경우와 건이 없는 경우만 본다. 그 | 안 고침 | 포트가 건 종류를 돌려주지 않아 시험만으로 닫을 수 없다 |
| lane6:44 | F-04-14 TR-27(낮음): FX-T13 ②는 한 행의 필드 변조만 본다. seq 중간 누락·순 | 고침 | 경계 시험을 더했다 |
| lane6:45 | F-04-14 TR-34(낮음): FX-T13 ⑮의 basis는 2자 거절과 긴 유효값만 보고 정확히 | 고침 | 경계 시험을 더했다 |
| lane6:48 | F-04-14 IR-13(중간): decideObjections가 PRIORITY_GRANTED를  | 고침 | 번호를 이어 매긴다 |
| lane6:49 | F-04-14 IR-18(중간): 외부 게시물 등록이 eventId를 UUID로 검증하지 않고 회차 존재 | 고침 | 회차 ID가 UUID가 아니면 400이다. 회차 존재 확인은 남았다 |
| lane6:50 | F-04-14 IR-20(중간): caseView.evidenceBundleIds가 늘 빈 배열이다. F | 이미 고쳐짐 | C-T71 ⑥이 본다 |
| lane6:51 | F-04-14 IR-21(중간): COMPLAINT evidence_export.sha256을 cano | 안 고침 | 해시 대상 바이트를 정본에서 먼저 정해야 한다 |
| lane6:52 | F-04-14 IR-22(중간): verifyDue를 60초 정비마다 불러 1GB 묶음 전체를 매분 다시 | 고침 | 하루 한 번만 다시 해시한다. `EVIDENCE_VERIFY` 기록은 남았다 |
| lane6:53 | F-04-14 IR-23(중간): 목록 커서가 id > cursor인데 정렬은 createdAt DES | 이미 고쳐짐 | 커서가 정렬 차례를 따른다 |
| lane6:54 | F-04-14 IR-24(중간): 닫힌 대역 UnavailableFraudEventInfo가 null을  | 고침 | 503으로 답한다 |
| lane6:57 | F-04-14 IR-27(낮음): csvCell이 수식 삽입만 막고 쉼표·줄바꿈·큰따옴표를 인용하지 않아 | 고침 | 모든 칸을 따옴표로 감싼다 |
| lane6:60 | F-04-14 IR-32(중간): holdChange·holdEndRequest가 #updateWi | 고침 | 재생 응답에 새 관리 연속성 행이 든다 |
| lane6:64 | F-04-15 TR-09(중간): exportFilename이 화면이 peaket-complaint-< | 이미 고쳐짐 | 그 단언이 지금 시험에 있다 |
| lane6:65 | F-04-15 TR-10(중간): 사건 요약 시험이 purchaseCount·limitPerPerson | 이미 고쳐짐 | 그 단언이 지금 시험에 있다 |
| lane6:66 | F-04-15 TR-11(중간): 소명 사본 시험이 PAYER·HOLDER의 dueAtMs·state | 이미 고쳐짐 | 그 단언이 지금 시험에 있다 |
| lane6:68 | F-04-15 TR-13(중간): canRerun이 return o.rerunAllowed인 구현도  | 이미 고쳐짐 | 그 단언이 지금 시험에 있다 |
| lane6:70 | F-04-15 TR-15(중간): ASVS 태그가 시험 내용과 다르다. 회차 머리·후보에 8.2.1, is | 이미 고쳐짐 | 그 단언이 지금 시험에 있다 |
| lane6:71 | F-04-15 TR-16(중간): 관제 11·웹 3 실패가 모듈·파일 부재로 실행조차 안 된 실패다. §8. | 안 고침 | 기록 줄이다. 코드에서 고칠 것이 없다 |
| lane6:72 | F-04-15 TR-17(중간): 배선 시험이 호출 함수 이름의 존재만 본다. 실제 호출식·인자·응답 사용과 | 이미 고쳐짐 | 목업 가져오기와 저장소 사용이 없는지 본다. 화면을 그려 보지는 않는다 |
| lane6:74 | F-04-15 TR-19(중간): A등급 경계가 한쪽만이다. IP 원문 50개·사유 500/501자, 소명  | 이미 고쳐짐 | 그 단언이 지금 시험에 있다 |
| lane6:75 | F-04-15 TR-20(중간): 외부 게시물 주소 시험이 https·javascript:만 본다.  | 이미 고쳐짐 | 그 단언이 지금 시험에 있다 |
| lane6:79 | F-04-15 TR-24(낮음): validateAppealRequest가 빠진 계정·사유 범주 6개· | 이미 고쳐짐 | 그 단언이 지금 시험에 있다 |
| lane6:85 | F-04-15 IR-19(낮음): listApprovals 항목의 canApprove가 요청자에게도  | 고침 | 요청자는 승인할 수 없다고 나온다 |
| lane6:86 | F-04-15 IR-20(낮음): 스냅샷이 없는 사건의 fraudCaseSummary.snapshotHas | 안 고침 | 사건은 스냅샷이 있는 묶음에서만 만들어져 지금은 생기지 않는다 |
| lane6:90 | F-04-16 RV0416-04(중간): operating.test.mjs의 walk가 정적 상대 i | 이미 고쳐짐 | 동적 import도 따라간다 |
| lane6:91 | F-04-16 RV0416-05(중간): replayFileValidation 시험의 envelope | 이미 고쳐짐 | `replayFileValidation` 시험 셋이 돈다 |
| lane6:92 | F-04-16 RV0416-06(중간): replayProblem 시험이 403 세 가지·409·410  | 이미 고쳐짐 | 그 단언이 지금 시험에 있다 |
| lane6:93 | F-04-16 RV0416-07(중간): '200MB를 읽기 전에 본다'는 시험 이름과 달리 replayE | 이미 고쳐짐 | 그 단언이 지금 시험에 있다 |
| lane6:94 | F-04-16 RV0416-08(중간): replayHeadersIssue 시험이 200 정상·JSON· | 이미 고쳐짐 | 그 단언이 지금 시험에 있다 |
| lane6:95 | F-04-16 RV0416-09(중간): 시험은 consoleForensicsHeaders() 생성기 값 | 이미 고쳐짐 | `deploy/workloads/test/console-host-forensics-headers.test.mjs`가 머리를 본다 |
| lane6:96 | F-04-16 RV0416-10(중간): 운영 원천 키 ?case=·?export=, 빌드 변수 P | 이미 고쳐짐 | 정본 세 문서에 적혀 있다 |
| lane6:97 | F-04-16 RV0416-11(중간): isolationLabel(crossOriginIsolated) | 이미 고쳐짐 | 그 단언이 지금 시험에 있다 |
| lane6:98 | F-04-16 RV0416-12(낮음): 409 research-export-not-ready 시험 이름 | 이미 고쳐짐 | 그 단언이 지금 시험에 있다 |
| lane6:99 | F-04-16 RV0416-13(낮음): 경계 시험이 일부만 있다. ① 0바이트/6바이트 미만 replay | 안 고침 | 시간창·대상 경계는 생겼다. 여덟 가지를 모두 확인하지는 못했다 |
| lane6:100 | F-04-16 RV0416-14(낮음): 계획이 '정본 문구'라고 부르는 재생 준비·내보내기 준비 중 | 안 고침 | 상태 이름이 d5에 없다. 문서 갈래와 맞춘다 |
| lane6:101 | F-04-16 RV0416-15(낮음): operatingBadge 문자열만 보고 OperatingHe | 이미 고쳐짐 | 그 단언이 지금 시험에 있다 |
| lane6:104 | F-04-17 RV0417-03(중간): 기준선 시험이 QUEUE_ENTER·ADMIT의 queue | 이미 고쳐짐 | 그 단언이 지금 시험에 있다 |
| lane6:105 | F-04-17 RV0417-04(중간): selectionMask가 필터 없는 길이와 33행 마지막 비트 | 이미 고쳐짐 | 그 단언이 지금 시험에 있다 |
| lane6:106 | F-04-17 RV0417-05(중간): timelineSeries가 sections 필터만 본다.  | 이미 고쳐짐 | 그 단언이 지금 시험에 있다 |
| lane6:107 | F-04-17 RV0417-06(중간): 요약 표 시험이 crossfilter.summarize 결과가  | 이미 고쳐짐 | 그 단언이 지금 시험에 있다 |
| lane6:108 | F-04-17 RV0417-07(중간): 표로 보기를 전역 개수(≥3)와 첫 <table>만 본다.  | 안 고침 | 화면 원본의 글만 본다. 실제로 그려 보는 시험이 필요하다 |
| lane6:109 | F-04-17 RV0417-08(중간): 키보드·aria·배선 시험이 소스 문자열만 본다. role="sl | 안 고침 | 화면 원본의 글만 본다. 실제로 그려 보는 시험이 필요하다 |
| lane6:111 | F-04-17 RV0417-10(중간): 0행 시험이 '빈 재생 화면'(UI-10)을 보지 않는다. 0행이면 | 이미 고쳐짐 | 그 단언이 지금 시험에 있다 |
| lane6:112 | F-04-17 RV0417-11(중간): '숫자 입력 구간 = 끌어서 고른 구간' 시험이 rangeFrom | 이미 고쳐짐 | 그 단언이 지금 시험에 있다 |
| lane6:113 | F-04-17 RV0417-12(낮음): parseOffset('T-01:30')(ASCII 하이픈)을  | 이미 고쳐짐 | 그 단언이 지금 시험에 있다 |
| lane6:114 | F-04-17 RV0417-13(낮음): 3_000_001을 상수 대신 숫자로 적고 3,000,000 정 | 이미 고쳐짐 | 그 단언이 지금 시험에 있다 |
| lane6:116 | F-04-17 RV0417-15(낮음): load()가 모든 import 오류를 null로 바꿔 구현 | 이미 고쳐짐 | 그 단언이 지금 시험에 있다 |
| lane6:118 | 2026-11-27 F-04-18 재리뷰 준비(같은 freeze 가지): 시험 리뷰의 중간·낮음 RV0418 | 안 고침 | 기록 줄이다. 코드에서 고칠 것이 없다 |
| lane6:138 | F-04-15-stage IR-02(낮음): 시드의 ACTION_REQUESTED.detail에 eve | 안 고침 | 기록 줄이다. 코드에서 고칠 것이 없다 |
| lane6:139 | F-04-15-stage IR-03(낮음): 계획 §7 4의 관제 첫 JS 예산을 재지 않았다. 화면 변경은 | 안 고침 | 기록 줄이다. 코드에서 고칠 것이 없다 |
| lane6:141 | F-04-15-stage IR-05(낮음): 승인 목록이 PENDING_APPROVAL만 읽어 FAILE | 안 고침 | 기록 줄이다. 코드에서 고칠 것이 없다 |
| lane6:143 | 2026-12-10 F-04-15-cleanup(R-989) 뒤 F-04-15 남은 몫: 사람 브라우저 확인 | 안 고침 | 기록 줄이다. 코드에서 고칠 것이 없다 |
| lane6:149 | F-02-7-local T4/검증: kind에서 비상 Job·메시 정책·C-T13 p99 ≤10초를 잴지(T | 안 고침 | 사람이나 실제 서버로 확인할 일이다 |
| lane6:153 | F-02-7-local §11 소유자 몫: ops-svc 복구 뒤 앵커를 audit_chain에 넣는 모 | 결정 필요 | 앵커 기록의 새 종류를 정본에 더할지 정해야 한다 |
| lane6:156 | 2026-12-09 F-01-12-kind CI(원격): ci-kind.yml의 cluster.mjs  | 안 고침 | 사람이나 실제 서버로 확인할 일이다 |
| lane6:161 | 2026-12-10 F-02-8(R-997)로 Q-T12와 G-09의 기대 결과(리더 파드 SIGKILL 뒤 | 안 고침 | 기록 줄이다. 코드에서 고칠 것이 없다 |
| lane6:165 | 2026-12-10 FIX-train3(R-1001) 닫힘: 3차 열차 CI 48499406117의 여섯 | 안 고침 | 기록 줄이다. 코드에서 고칠 것이 없다 |
| lane6:166 | F-01-11 후속(선택, R-1001에서 남김): tools/ci/check-workspace-proto | 이미 고쳐짐 | 6:170이 닫았다고 적었고 그 시험이 dependencies를 본다 |
| lane6:170 | 2026-12-10 FIX-test-infra(R-1006) 닫힘: 위 FIXCIOW ① — tools/c | 안 고침 | 기록 줄이다. 코드에서 고칠 것이 없다 |
| lane6:184 | 2026-12-11 F-08-tooling(R-1013)로 S4 드릴 CLI(loadtest/analyti | 안 고침 | 사람이나 실제 서버로 확인할 일이다 |
| lane6:185 | 2026-12-11 F-08 측정 창 두 번째 문서 묶음(08:25~11:42): ① 10회 시작 드릴  | 안 고침 | 사람이나 실제 서버로 확인할 일이다 |

## ④ ledger-notes에 적을 행(제안)

| ID | 까닭 |
| --- | --- |
| C-T1, C-T2, C-T14, C-T48, FX-T6, A-T10, A-T14 | 측정이 필요하다(접수·전파·신선도 지연, 합성 온세일 부하) |
| C-T18 | Game Day를 돌려야 한다 |
| C-T58 ①~⑥ | 저장소에 ops-svc의 WAF·CloudFront IAM 정책이 없어 볼 대상이 없다. 정책을 쓴 뒤 닫는다 |
| C-T47 ②③⑤ | 관제 콘솔에 데모 막대가 아직 없다. 만든 뒤 닫는다 |
| A-T19 | 동결한 골드를 파일로 보관하는 기능(`archive.<표>`)이 저장소에 없다 |

## ⑤ 소유자 결정과 바꿀 곳

| 결정 | 추천 | 바꿀 곳 | 규모 |
| --- | --- | --- | --- |
| 1. 문의 답변을 CS 책임자(`cs_lead`)도 할 수 있나. 계약과 정책은 `cs_agent`만이고 코드는 둘 다 받는다 | `cs_agent`만 | `ops-cases.controller.ts`의 역할 한 줄, 시험 `inquiry-reply-http.test.ts` ④, `contract-surface.test.ts`의 예외 한 줄. 화면은 이미 `cs_agent`만이다. 둘 다 받기로 하면 거꾸로 `openapi.yaml`과 정책 표, 생성물 둘, 화면을 고친다 | 작다(세 파일) |
| 2. 조사 화면 열람을 접속기록 표에도 남길까. `docs/data.md`는 종류를 넷으로 적고 control-tower §9.2는 조사도 남기라 한다 | 종류 `FRAUD_CASE`를 더한다 | ops-svc 마이그레이션 하나(`admin_data_access`의 종류 제약), 표 정의와 저장소 둘(메모리·PostgreSQL), 조사 모듈의 열람 기록 포트 구현, `docs/data.md` 두 곳, 접속기록 점검 규칙의 원천, 통합 시험. 부르는 자리 11곳은 이미 포트를 부르고 있어 그대로다 | 중간. DB 마이그레이션이 있다 |
| 3. 자료 요청 목록에 대상자를 실을까. 목록에 최대 100건의 대상자가 실리는데 열람을 기록하지 않는다 | 목록에서 뺀다 | `data-requests.ts`의 목록 모양, `openapi.yaml` 목록 응답과 생성물 둘(칸을 빼는 일이라 계약 깨짐 검사에 걸린다), 콘솔은 상세에서만 대상자를 읽게 `DataRequestPanel.tsx`를 확인, 시험 | 중간. 계약이 바뀐다 |
| 4. 올린 법정 문서의 악성 코드 검사기로 무엇을 쓸까. 지금은 검사기가 없어 원본이 계속 '검사 대기'다 | core-svc 사진 검사와 같은 S3 태그 방식(GuardDuty 태그를 읽는다) | ops-svc에 태그를 읽는 검사기 하나, 다시 검사하는 주기 작업, `compliance.module.ts`와 `main.ts` 조립, 외부 게시물 수집본도 같은 검사기를 쓴다, 버킷의 검사 설정(infra), 로컬 모의 검사기, 시험 | 중간. 검사 비용이 든다 |

**첫 보고의 결정 5번은 틀렸다.** '부정 예매 안내가 로그만 남는다'고 적고 출시 조건으로 둘지 물었는데, ops-svc의 로그용 알림기는 문제가 아니다. 정본(notify §4.5)은 ops-svc가 팬에게 직접 보내지 않고, core-svc가 소명 사본을 받을 때 알림을 만들라고 이미 정했다. 그 부분이 core-svc에 없다. 표 `fraud_appeal_notice`와 알림 아홉 종류가 저장소의 코드에 나오지 않는다. 정할 일이 아니라 아직 만들지 않은 기능이다. 바꿀 곳은 core-svc 마이그레이션 하나, `SetFraudAppealView` 처리에서 바뀜을 찾아 알림 작업을 적는 부분, 이메일 문안 아홉, 시험이다. 규모는 크다.

문의 3년 뒤 파기도 만들지 않은 기능이다. 닫을 때 파기 시각(`purge_at`)은 적지만, 그 시각이 지난 문의를 지우는 작업이 core-svc에 없다(FR-044, support 14.2.7). 정비 역할에 문의 표를 지울 권한도 없어 마이그레이션이 필요하다.

**ClickHouse 암호화(고침).** 메시는 그 구간을 덮지 않는다. 근거는 셋이다. `docs/architecture.md`의 메시 역할 표가 ClickHouse를 메시 밖으로 적었다. `deploy/platform/mesh/namespaces.yaml`의 메시 네임스페이스에 `analytics`가 없다. ADR-0053 결정 9가 'TLS 포트만 열고 평문 포트는 끈다'고 정했다. 그래서 정본을 두고 배포 값을 고쳤다.

여기서 새로 드러난 것 둘은 ClickHouse 서버를 배포할 때 정해야 한다(서버 배포 정의가 저장소에 없다).

- 이름이 어긋난다. 분석 주소는 네임스페이스 `analytics`, 접속기록 수집기는 `clickhouse-access-log.observability`인데, `docs/devops.md` §5.2와 지표 수집 정의(`scrape-clickhouse.yaml`)는 ClickHouse를 `data`에 둔다.
- 서버 인증서를 누가 발급하는지 정본에 없다. 내부 CA로 발급하면 부르는 쪽이 그 CA를 믿게 해야 한다. 그 전에는 연결이 실패한다. 평문으로 돌아가지는 않는다.

`analytics-ingest`·`inv-ingest`·`ops-rt`의 AWS 역할이 `infra/modules/msk-iam/iam-plan.json`에 없다. 그 파일을 night4/gate가 고치고 있어 더하지 않았다. 그래서 analytics와 forensic-replay의 13.2.1은 닫지 않았다.

만들지 않은 기능 셋을 더 찾았다. ① 마감 실행기가 커버리지 대조(`coverageOf`)를 부르지 않는다. 그래서 적재에 빈 곳이 있어도 마감이 보류되지 않는다(A-T17). 대조 함수와 명령은 `analytics-ingest`에 있다. ② 기관 제공 대장을 1년·7년 뒤 지우는 작업이 없다(control-tower 14.2.7). ③ 분석의 이벤트 조합 검사(확정 주문에 결제 승인이 있는지)와 음수·범위 검사가 dbt 시험에 없다(analytics 2.2.3·1.4.2).

팬 문의 보관·삭제는 D24-12로 night4/legal이, 부정 예매 안내는 D24-20으로 night4/web이 만든다. 여기서는 건드리지 않았다.

그 밖에 알릴 것: 자료 요청 상세의 503이 계약에 없다. `listOpsAlerts` 설명 글에 'cs 403'이 남았다. C-T68 ③(만료를 요청자·승인자에게 알림)은 구현이 없다. 지표 `fraud_case_open`·`fraud_cancel_deadline_seconds`·`attack_outage_seconds`와 `EVIDENCE_VERIFY` 기록도 아직 내지 않는다.

## ⑥ 돌려야 할 통합 시험

Docker 잠금을 다른 갈래가 쥐고 있어 하나도 돌리지 않았다.

- `services/ops-svc/test-int/`: `compliance-records`, `authority-extraction*`, `authority-extract-retry`, `fraud-*`, `investigation-store`, `evidence-object-store`, `ops-alert*`, `research-*`
- `data/tests_int/test_dbt_models.py`(A-T6에 단언을 더했다), `data/tests_int/test_report_views.py`
- 이름만 고친 것: `services/core-svc/test-int/support-inquiry`, `services/inv-ingest/test-int/inv-ingest`, `services/trust-svc/test-int/main-no-key-metric`, `packages/platform/test-int/tempo-service-graph`
- `deploy/platform/observability/test/analytics-ingest.test.mjs`의 둘째 시험(promtool 이미지를 쓴다)
- 이름만 고친 것: `services/core-svc/test-int/support-inquiry`, `services/inv-ingest/test-int/inv-ingest`, `services/trust-svc/test-int/main-no-key-metric`, `packages/platform/test-int/tempo-service-graph`
- `deploy/platform/observability/test/analytics-ingest.test.mjs`의 둘째 시험(promtool 이미지를 쓴다)

## ⑦ 남은 것

- 장부 68개. 이 가운데 18개는 ④의 까닭으로 측정이나 만들지 않은 기능을 기다리고, 넷은 다른 갈래나 소유자 결정(support 8.2.1·14.2.4·14.2.7)과 제공 대장 파기를 기다린다. 나머지 시나리오는 대개 여러 서비스를 함께 띄워야 볼 수 있다.
- 화면 두 곳(계약 변경 승인 카드, CS 처리함)은 연결 코드의 글만 시험했다. 브라우저로 누르지 않았다.
- 묶인 다섯 줄은 하나씩 확인했다. 결과는 ③의 lane4:36·41·43, lane5:32·33에 있다.

공용 코드를 고친 곳: `packages/platform/src/auth.ts`, `tools/ci/ledger.mjs`와 그 시험, `tools/ci/ledger-reviewed.json`(새 파일), `tools/ci/alert-check.test.mjs`(경보 수). 다른 갈래의 시험 파일은 이름에 ID만 더했다: identity-svc, purchase-svc, admission-ctrl, trust-svc, inv-ingest, `deploy/gateways`, `deploy/policies`, `deploy/platform/mesh`.

## 돌린 검사

| 검사 | 결과 |
| --- | --- |
| ops-svc 단위 시험 전체, 타입 검사 | 2,587개 통과, 오류 없음 |
| platform 단위 시험 전체(첫 보고 때) | 1,044개 통과, 3개 실패(모두 5초 시간 초과). 그 두 파일만 다시 돌리면 17개 통과 |
| analytics-ingest, close-runner 단위 시험 전체 | 19개, 39개 통과 |
| 닿는 시험만: core-svc 31, purchase-svc 51, admission-ctrl 55, identity-svc 14, platform 44, console-host 33, 포렌식 후보 패널 5 | 모두 통과 |
| 장부 도구와 경보 규칙 검사, 배포 정의(게이트웨이·메시·정책) | 53개, 119개 통과 |
| 타입 검사: core-svc, analytics-ingest, console-host, platform | 오류 없음 |
| ESLint(고친 폴더) | 오류 0, 경고 2 |
| 문서 점검 전체 | 첫 보고 때 한 번 돌려 오류 1건(이 파일의 표 모양). 그 뒤로는 표 검사만 돌렸다 |

돌리지 않은 것: 통합 시험 전부, console-host·core-svc 전체 시험, 뿌리 `pnpm lint` 전체. 이름만 고친 `deploy/gateways/test/limits-errors.test.mjs`, `tools/ci/f027t3-iac.test.mjs`, `services/trust-svc/test/scorers.test.ts`는 문법만 확인했다.

# 완성 장부: offline-gate

`tools/ci/ledger.mjs`가 정본에서 다시 쓴다. 손으로 고치지 않는다(상태·등급·사유는 `docs/review/ledger-notes.md`). 원천: `docs/features/offline-gate.md`, `docs/security/asvs/offline-gate.md`. 전체 개수와 이 도구의 한계는 `docs/review/ledger/README.md`에 있다.

| 등급 | 자동 시험 | ID만 | 측정 | 사람 확인 | 미검증 | 다른 단계 | 없앰 | 해당 없음 | 빈칸 | 합계 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A | 0 | 0 | 0 | 0 | 2 | 0 | 0 | 0 | 0 | 2 |
| B | 325 | 3 | 2 | 2 | 1 | 5 | 0 | 19 | 0 | 357 |
| 합계 | 325 | 3 | 2 | 2 | 3 | 5 | 0 | 19 | 0 | 359 |

## docs/features/offline-gate.md

| 항목 | 세부 | 제목 | 판정 기준 앞부분 | 상태 | 등급 | 근거 |
| --- | --- | --- | --- | --- | --- | --- |
| O-T1 | — | 비행기 모드 오프라인 검표 | 네트워크가 끊긴 상태에서 판정 p95 ≤ 150ms와 정상 티켓 오거부율 < 0.1%를 달성한다. 정상 티켓 3,000장 이상을 판정해 오거부가 0건이어야… | 자동 시험 | B | 시험: loadtest/e2e/before090.e2e.mjs, loadtest/test/before090.test.mjs 외 2곳 |
| O-T2 | ① | 동일 구역 다기기 동시 스캔 | ① 오프라인 상태의 두 스캐너에서 같은 티켓을 1분 간격으로 통과시킨 뒤 두 기록이 모두 올라오면 '중복 입장' 이상 표시가 100% 생기고, 정상은 보정… | 자동 시험 | B | 시험: services/ticket-svc/test-int/scanner-gate-awareness.int.test.ts, services/ticket-svc/test/scanner-gate-awareness.tes… |
| O-T2 | ② | 동일 구역 다기기 동시 스캔 | ② 그 구역 책임자 스캐너와 파트너 콘솔에는 좌석 번호가 보인다(BUILD_ORDER F-05-12) | 자동 시험 | B | 시험: services/purchase-svc/test-int/attendee-reader.int.test.ts, services/ticket-svc/test-int/scanner-seat-label.int.test… |
| O-T3 | — | 타 게이트 구역 티켓 스캔 | 배정되지 않은 다른 게이트의 스캐너에 찍으면 바로 거절되고, 올바른 게이트 위치가 안내된다. | 자동 시험 | B | 시험: apps/scanner/test/judge.test.ts, services/ticket-svc/test-int/scanner-seat-label.int.test.ts 외 1곳 |
| O-T4 | — | 분실 스캐너를 악용한 위조 | 분실된 스캐너 안의 데이터베이스만으로 유효한 회전 QR 서명을 위조하려는 시도가 100% 거절된다(통과 0건). | 자동 시험 | B | 시험: tools/web-checks/scanner-k10/k10-measure.spec.mjs |
| O-T5 | — | 단말기 시스템 시계 ±60초 편차 | 시계 편차가 보정되어 정상 티켓이 통과된다. 보정되지 않은 기기의 비정상 요청은 안전하게 거부로 기록된다. | 자동 시험 | B | 시험: apps/scanner/test/judge.test.ts, apps/scanner/test/scan-flow.test.ts 외 2곳 |
| O-T6 | — | iOS 7일 미사용 저장소 삭제 복구 | 입장 시작 전에는 재인증 뒤 재발급이 되고, 이전 키는 폐기 목록에 오른다. 24시간 안의 두 번째 재발급은 거부되고, 입장 시작 뒤의 재발급 요청은 현장 부스… | 자동 시험 | B | 시험: services/ticket-svc/test-int/wallet-reissue-wiring.int.test.ts, services/ticket-svc/test/device-key-reauth.test.ts |
| O-T7 | — | 양도 직후 원소유자 입장 시도 | 변경분이 반영된 뒤 양도인의 QR은 '양도·취소·재발급된 티켓의 옛 QR'로 거절된다. 반영 전에 통과한 건은 입장으로 세고 '낡은 목록으로 판정' 표시가… | 자동 시험 | B | 시험: services/ticket-svc/test/scanner-revoked-key-store-contract.ts, tools/web-checks/scanner-k10/k10-measure.spec.mjs |
| O-T8 | — | 정적 스크린샷 QR 캡처본 검표 | 유효시간(±30초)이 지난 정적 캡처본 이미지는 스캐너 검표 단계에서 100% 거절된다. | 자동 시험 | B | 시험: apps/scanner/test/judge.test.ts |
| O-T9 | — | 재입장 순서 검증 | 앞선 퇴장 스캔(OUT)이 빠진 재입장 시도에는 '퇴장 기록 없음' 확인 필요가 화면에 바로 표시된다. | 자동 시험 | B | 시험: apps/scanner/test/judge.test.ts, apps/scanner/test/scan-flow.test.ts |
| O-T10 | — | 오프라인 동기화 멱등성 보장 | 같은 스캔 이벤트 배치를 2회 중복 업로드해도, 데이터베이스에는 단 1건만 정상 적재된다(멱등성: 같은 요청이 여러 번 와도 한 번 처리한 것과 결과가 같은… | 자동 시험 | B | 시험: apps/scanner/test/uploader.test.ts, services/ticket-svc/test-int/scanner-f054.int.test.ts 외 1곳 |
| O-T11 | — | 업로드 재시도 폴백 | 업로드가 실패한 뒤 일회성 Background Sync가 3번 시도하고 포기해도, 화면이 다시 켜지면 앱이 남은 큐를 바로 올린다. | 자동 시험 | B | 시험: apps/scanner/test/background-sync.test.ts, tools/web-checks/scanner-scan/scan.spec.mjs |
| O-T12 | — | 티켓 이중 양도 동시성 경합 | 같은 티켓에 2개 세션에서 동시에 양도를 요청하면, 행 잠금으로 차례로 처리되어 단 1건만 성공하고 나머지는 상태 재확인에서 409다(기술 검토 낮음-071). | 자동 시험 | B | 시험: services/ticket-svc/test-int/transfer.int.test.ts |
| O-T13 | — | 월렛 오프라인 QR 자체 갱신 | 비행기 모드에서도 월렛이 15초마다 새로 서명한 유효한 QR 코드를 계속 만든다. 화면을 2분 끈 뒤 다시 켜면 다시 보이는 순간 그 시각으로 새로 서명한… | 자동 시험 | B | 시험: apps/web/src/features/wallet-device-key/qr-v1.test.mjs |
| O-T14 | — | 스캐너 접근성 및 직관성 | 검표 판정 결과를 색상, 아이콘, 텍스트, 비프음, 햅틱 진동으로 동시에 알려 주고, 화면 낭독기(화면의 글자를 소리로 읽어 주는 프로그램)로 판정 결과를… | 자동 시험 | B | 시험: apps/scanner/test/feedback-io.test.ts, apps/scanner/test/feedback.test.ts 외 1곳 |
| O-T15 | — | 회차별 재입장 정책 동적 반영 | 재입장 허용 회차는 OUT → IN을 정상 처리하고, 불허 회차는 두 번째 IN을 거부한다. 오픈 뒤 정책 완화가 다음 변경분(60초)에 스캐너에 반영된다. | 자동 시험 | B | 시험: apps/scanner/test/package-state.test.ts, services/ticket-svc/test-int/scanner-f054.int.test.ts 외 1곳 |
| O-T16 | — | 입장 시작 후 예매 취소 건 방어 | 취소하자마자 폐기 목록에 오른다. 오프라인 스캐너가 통과시킨 건은 업로드 뒤 '취소 뒤 입장' 이상 표시가 붙고, CS 확인으로 취소가 무효로 확정된다. | 자동 시험 | B | 시험: services/ticket-svc/test-int/scanner-gate.int.test.ts, services/ticket-svc/test/scanner-gate.test.ts |
| O-T17 | — | 스캔 로그의 현장 스태프 감사 추적 | 모든 `scan_event` 레코드에 서버가 세션으로 정한 `staff_account_id`가 기록되고, 스캐너 로컬 화면과 저장소에는 관람객 개인정보가… | 자동 시험 | B | 시험: apps/scanner/test/package-store-contract.ts, services/ticket-svc/test/scanner-gate-regression.test.ts |
| O-T18 | — | 양도 수락과 스캔 동시 경합 | 입장 시작 전에 받는 사람의 수락과 보낸 사람 QR의 온라인 스캔 수신이 겹치면, 행 잠금으로 하나만 성공한다. 스캔이 먼저면 수락은 409이고, 수락이 먼저면… | 자동 시험 | B | 시험: services/ticket-svc/test-int/accept-after-scan.int.test.ts, services/ticket-svc/test/accept-after-scan.test.ts 외 1곳 |
| O-T19 | — | 돌려주기·양도 회수 키 교체 | 입장 시작 전에 돌려주기나 회수를 하면, 변경분이 반영된 뒤 받은 사람의 QR은 거부되고 결제자 기기의 새 키로 입장된다. | 자동 시험 | B | 시험: tools/web-checks/scanner-k10/k10-measure.spec.mjs |
| O-T20 | — | 스캐너 동기화 신선도 경보 | 입장 시간대에 스캐너 한 대의 네트워크를 3분 끊으면, 2분이 지난 뒤 관제에 SEV2와 현장 책임자 알림이 나온다. 그 스캐너는 오프라인 판정을 계속한다… | 자동 시험 | B | 시험: apps/scanner/test/freshness-notice.test.ts, services/ticket-svc/test/scanner-freshness-notice.test.ts 외 3곳 |
| O-T21 | ① | 해제 15분 뒤 토큰 재사용 | ① 근무 준비·목록·변경분과 책임자 기능(기기 배치·이상 표시·부스 허용)은 401(`invalid_token`)로 거부된다(서버 세션 상태 확인)… | 자동 시험 | B | 시험: packages/platform/test/scanner-auth-f055.test.ts, services/ticket-svc/test-int/scanner-f055.int.test.ts |
| O-T21 | ② | 해제 15분 뒤 토큰 재사용 | ② 같은 묶음을 토큰 없이 기기 인증만으로 다시 보내면 모두 받고, 해제 뒤 시각의 기록은 '세션 밖 기록'으로 표시된다(ADR-0051 결정 9, O-T26과… | 자동 시험 | B | 시험: services/ticket-svc/test-int/scanner-f055.int.test.ts |
| O-T21 | ③ | 해제 15분 뒤 토큰 재사용 | ③ 앱은 그 401(`invalid_token`)을 받으면 저장한 토큰을 지우고 같은 묶음을 기기 인증만으로 다시 보낸다(추천 적용 2026-10-28, 기술… | 자동 시험 | B | 시험: apps/scanner/test/client.test.ts, apps/scanner/test/uploader.test.ts 외 2곳 |
| O-T22 | — | 입장 중 소유권 동결 | 입장 시작 뒤 돌려주기·양도 수락·양도 회수 요청은 409 `ENTRY_STARTED`로 거부되고, 키가 바뀌지 않는다. | 자동 시험 | B | 시험: services/ticket-svc/test-int/entry-freeze.int.test.ts, services/ticket-svc/test/transfer-domain.test.ts |
| O-T23 | — | 입장 상태 공유 | 같은 구역의 온라인 스캐너 A가 통과시킨 티켓을 2분 [가정] 뒤 스캐너 B로 찍으면 '이미 입장한 티켓'으로 거부된다. | 자동 시험 | B | 시험: apps/scanner/test/judge.test.ts, apps/scanner/test/package-state.test.ts 외 2곳 |
| O-T24 | — | 다른 기기의 퇴장·재입장 | 재입장을 허용하는 회차에서 기기 X(퇴장 모드)로 OUT한 뒤 기기 Y(입장 모드)로 IN하면 정상이고, 이상 표시가 없다. | 자동 시험 | B | 시험: apps/scanner/test/judge.test.ts, apps/scanner/test/package-state.test.ts 외 2곳 |
| O-T25 | — | 키 미반영 | 변경분을 받지 못한 오프라인 스캐너는 입장 시작 뒤 처음 등록한 키의 QR을 '키 미반영'으로 거부하고 부스·책임자를 안내한다. | 자동 시험 | B | 시험: apps/scanner/test/judge.test.ts, apps/scanner/test/package-state.test.ts 외 2곳 |
| O-T26 | — | 해제·만료 뒤 남은 기록 | 업로드를 기다리는 기록 12건이 남은 채 해제되거나 역할 유효 끝이 지나도, 기기가 연결되면 12건이 모두 올라간다. 해제·만료 뒤 시각의 기록은 '세션 밖… | 자동 시험 | B | 시험: services/identity-svc/test/check-scanner-session.test.ts, services/ticket-svc/test-int/scanner-f054.int.test.ts |
| O-T27 | — | 기기 폐기 | SCR-053에서 폐기한 기기가 다음에 보내는 요청은 거부된다. 그 기기의 스태프 세션도 끝나고, 감사 로그에 남는다. | 자동 시험 | B | 시험: apps/console-host/test/scanner-devices-phone.test.ts |
| O-T28 | — | 부스 재발급 | 본인확인 결과가 보유 계정과 같으면 부스 코드가 나온다. 책임자가 이 코드를 찍은 뒤 10분 안에 한 BOOTH 등록만 성공한다. 결과가 다르면 409… | 자동 시험 | B | 시험: apps/web/src/features/booth-reissue/flow.test.mjs, apps/web/src/features/identity-verify/flow.test.mjs 외 9곳 |
| O-T29 | ① | 입장 기록 마감(규칙은 §7.3 'GAT-180 마감 규칙', 추천… | ① 모든 기기가 큐를 비웠으면 역할 유효 끝 뒤 첫 판단에 마감된다(이유 ALL_REPORTED). 역할 유효 끝 1ms 전에 받은 비움 보고는 세지 않고… | 자동 시험 | B | 시험: services/ticket-svc/test-int/entry-close-start.int.test.ts, services/ticket-svc/test/entry-close-store-contract.ts… |
| O-T29 | ② | 입장 기록 마감(규칙은 §7.3 'GAT-180 마감 규칙', 추천… | ② 한 대가 보고하지 않으면(또는 마지막 보고의 `pendingUploads`가 1이면) 역할 유효 끝 + 24시간 [가정] 1ms 전에는 마감되지 않고 그때… | 자동 시험 | B | 시험: services/ticket-svc/test-int/entry-close-start.int.test.ts, services/ticket-svc/test/entry-close-store-contract.ts… |
| O-T29 | ③ | 입장 기록 마감(규칙은 §7.3 'GAT-180 마감 규칙', 추천… | ③ 마감 뒤 core-svc의 `event.entry_closed_at`과 판매 설정의 `entryClosedAtMs`가 마감 시각이 되고, 입장 기록이 없는… | 자동 시험 | B | 시험: services/core-svc/test-int/entry-closed.int.test.ts, services/purchase-svc/test-int/entry-close-due-relay.int.test.t… |
| O-T29 | ④ | 입장 기록 마감(규칙은 §7.3 'GAT-180 마감 규칙', 추천… | ④ 마감 뒤에 올라온 기록은 받고 '마감 뒤 도착' 표시가 붙는다. 마감과 업로드가 동시에 겹치면 마감 행을 본 업로드의 기록에만 그 표시가 있고 마감 행보다… | 자동 시험 | B | 시험: services/ticket-svc/test-int/entry-close-start.int.test.ts, services/ticket-svc/test-int/entry-close.int.test.ts 외… |
| O-T29 | ⑤ | 입장 기록 마감(규칙은 §7.3 'GAT-180 마감 규칙', 추천… | ⑤ 큐 보고 경로는 다른 사이트의 `Origin`·`Origin` 없음이면 403, 양식·`text/plain` 본문이면 415이고 저장하지 않는다. 배치가… | 자동 시험 | B | 시험: apps/scanner/test/client.test.ts, apps/scanner/test/queue-reporter.test.ts 외 5곳 |
| O-T29 | ⑥ | 입장 기록 마감(규칙은 §7.3 'GAT-180 마감 규칙', 추천… | ⑥ core-svc 내부 입구가 503이면 마감은 ticket-svc에 남고 되살린 뒤 다시 보내 채워진다. core-svc 판매 설정을 읽지 못하면 그 회차는… | 자동 시험 | B | 시험: services/ticket-svc/test-int/entry-close-start.int.test.ts, services/ticket-svc/test-int/entry-close.int.test.ts 외… |
| O-T30 | — | 변경분 일련번호 | 같은 회차에 동시에 들어온 두 변경 트랜잭션도 `scanner_seq` 카운터 행에서 차례로 번호를 받아 번호 순서와 커밋 순서가 같고, 스캐너가 둘 다… | 자동 시험 | B | 시험: services/ticket-svc/test-int/scanner-gate.int.test.ts |
| O-T31 | — | 기기 배치 권한 | 일반 스태프가 배치를 바꾸면 403이다. 재입장을 허용하지 않는 회차에 퇴장 모드로 배치하면 422다. | 자동 시험 | B | 시험: apps/console-host/test/scanner-devices-phone.test.ts |
| O-T32 | — | 입장 기기 자동 등록(2026-12-19 ADR-0493이 티켓마다… | 데스크톱 브라우저에서 월렛을 열면 누르지 않아도 이 브라우저가 계정 입장 기기로 한 번 등록되고(`platform` desktop), 꺼낼 수 없는 키 하나가… | 자동 시험 | B | 시험: apps/web/src/features/wallet-device-key/platform.test.mjs |
| O-T33 | — | QR v1 형식 | 지원하지 않는 형식 버전은 '유효하지 않은 QR', 폐기된 keyId는 '옛 QR', 서명이 맞지 않으면 '위조 의심'으로 사유가 나뉜다. | 자동 시험 | B | 시험: apps/scanner/test/judge.test.ts, apps/scanner/test/qr-v1.test.ts |
| O-T34 | ③ | 예외 통과 | ③ 입장 기록을 마감하기 전에는 CS 건이 없고, 마감 뒤 표시마다 건 하나가 생기며, 끊겼다 이어져도 하나다 | 자동 시험 | B | 시험: services/ticket-svc/test/override-review-store-contract.ts, services/ticket-svc/test/override-review.test.ts |
| O-T34 | ④ | 예외 통과 | ④ '정상'·'부적정'을 적으면 미처리 수에서 빠진다 | 자동 시험 | B | 시험: services/ticket-svc/test/override-review-store-contract.ts |
| O-T34 | ⑤ | 예외 통과 | ⑤ 같은 결과는 다시 받고 다른 결과는 덮지 않는다 | 자동 시험 | B | 시험: services/ticket-svc/test/override-review-store-contract.ts |
| O-T34 | ⑥ | 예외 통과 | ⑥ 대조 자료에 사유·메모·책임자 차례가 있고 계정은 없다 | 자동 시험 | B | 시험: services/ticket-svc/test/override-review-store-contract.ts |
| O-T34 | ⑦ | 예외 통과 | ⑦ 결과 적기는 ops-svc만 부른다 | 자동 시험 | B | 시험: services/ticket-svc/test/gate-flag-review-grpc.test.ts |
| O-T34 | ⑧ | 예외 통과 | ⑧ 예외 통과를 한 책임자는 자기 표시를 처리하지 못하고(404), '내 예외 통과'에는 기록마다 한 줄로 검토 결과가 보인다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/gate-flag-review.int.test.ts |
| O-T34 | ⑨ | 예외 통과 | ⑨ 건의 기한은 마감 뒤 3영업일이고 결과가 건·감사 기록에 남는다 | 자동 시험 | B | 시험: services/ops-svc/test-int/abuse-handover.int.test.ts, services/ops-svc/test/override-review-cases.test.ts |
| O-T34 | ⑩ | 예외 통과 | ⑩ ticket-svc에 닿지 못하면 건은 열린 채고, 이어진 뒤 같은 결과로 끝난다 | 자동 시험 | B | 시험: services/ops-svc/test-int/abuse-handover.int.test.ts, services/ops-svc/test/override-review-cases.test.ts |
| O-T34 | ⑪ | 예외 통과 | ⑪ operator·commander·viewer는 403이다 | 자동 시험 | B | 시험: services/ops-svc/test/override-review-cases.test.ts |
| O-T34 | ⑫ | 예외 통과 | ⑫ 결과를 고르지 않으면 닫을 수 없다 | 자동 시험 | B | 시험: services/ops-svc/test/override-review-cases.test.ts |
| O-T34 | ⑬ | 예외 통과 | ⑬ 관제 화면에서 결과를 골라 닫는다 | 자동 시험 | B | 시험: apps/console-host/src/pages/cs-inbox/ui/entry-review.test.mjs |
| O-T35 | ① | 기기 인증만 요구하는 쓰기 경로(기기 승인 요청·토큰·스캔 올리기·기기… | ①는 403이다. 확인 코드가 만들어지지 않고 기록도 저장되지 않는다. | 자동 시험 | B | 시험: packages/platform/test/scanner-auth-f055.test.ts, services/identity-svc/test/scanner-authorization-http.test.ts 외 1곳 |
| O-T35 | ② | 기기 인증만 요구하는 쓰기 경로(기기 승인 요청·토큰·스캔 올리기·기기… | ②는 403이다. 확인 코드가 만들어지지 않고 기록도 저장되지 않는다. | 자동 시험 | B | 시험: packages/platform/test/scanner-auth-f055.test.ts, services/identity-svc/test/scanner-authorization-http.test.ts 외 1곳 |
| O-T35 | ③ | 기기 인증만 요구하는 쓰기 경로(기기 승인 요청·토큰·스캔 올리기·기기… | ③은 415다. | 자동 시험 | B | 시험: services/identity-svc/test/scanner-authorization-http.test.ts, services/ticket-svc/test/scanner-origin.test.ts |
| O-T35 | ④ | 기기 인증만 요구하는 쓰기 경로(기기 승인 요청·토큰·스캔 올리기·기기… | ④는 정상 처리된다 | 자동 시험 | B | 시험: services/identity-svc/test/scanner-authorization-http.test.ts |
| O-T35 | ⑤ | 기기 인증만 요구하는 쓰기 경로(기기 승인 요청·토큰·스캔 올리기·기기… | ⑤는 정상 처리된다 | 자동 시험 | B | 시험: packages/platform/test/scanner-auth-f055.test.ts, services/identity-svc/test/scanner-authorization-http.test.ts 외 2곳 |
| O-T36 | — | mTLS 선택지의 교차 출처 인증서(선택 PoC 5.4.3):… | 사전 요청은 인증서 없이 통과하고, 본 요청에는 기기 인증서가 실려 통과하며 PWA가 응답을 읽는다. 인증서 없는 본 요청은 403이다. 하나라도 안 되면… | 다른 단계 | B | wbs 5.4.3(mTLS 선택지) · 관리형 기기와 사설 인증기관이 있어야 한다. 기본안은 DPoP(O-T37)다 |
| O-T37 | ① | 기본 기기 키 DPoP(추천 적용 2026-10-28, 기술 검토… | ①은 통과하고, 브라우저의 사전 요청은 자격 증명 없이 끝난다(`credentials: 'omit'`). | 자동 시험 | B | 시험: apps/scanner/test/enrollment-link.test.ts, deploy/gateways/test/gateways.test.mjs 외 3곳 |
| O-T37 | ② | 기본 기기 키 DPoP(추천 적용 2026-10-28, 기술 검토… | ②는 401이고 기록이 저장되지 않는다. | 자동 시험 | B | 시험: packages/platform/test/scanner-auth-f055.test.ts, packages/platform/test/scanner-auth.test.ts 외 1곳 |
| O-T37 | ③ | 기본 기기 키 DPoP(추천 적용 2026-10-28, 기술 검토… | ③는 401이고 기록이 저장되지 않는다. | 자동 시험 | B | 시험: packages/platform/test/scanner-auth-f055.test.ts, packages/platform/test/scanner-auth.test.ts 외 1곳 |
| O-T37 | ④ | 기본 기기 키 DPoP(추천 적용 2026-10-28, 기술 검토… | ④는 401이고 기록이 저장되지 않는다. | 자동 시험 | B | 시험: packages/platform/test/scanner-auth-f055.test.ts, packages/platform/test/scanner-auth.test.ts 외 1곳 |
| O-T37 | ⑤ | 기본 기기 키 DPoP(추천 적용 2026-10-28, 기술 검토… | ⑤는 401이고 기록이 저장되지 않는다. | 자동 시험 | B | 시험: packages/platform/test/scanner-auth-f055.test.ts, packages/platform/test/scanner-auth.test.ts 외 1곳 |
| O-T37 | ⑥ | 기본 기기 키 DPoP(추천 적용 2026-10-28, 기술 검토… | ⑥은 403(`device-unregistered`, 미등록 기기)이고 기록이 저장되지 않는다(authz-matrix §5.2와 openapi 문제 이름에… | 자동 시험 | B | 시험: packages/platform/test/scanner-auth.test.ts, services/ticket-svc/test-int/scanner-f055.int.test.ts |
| O-T37 | ⑦ | 기본 기기 키 DPoP(추천 적용 2026-10-28, 기술 검토… | ⑦은 403(기기 폐기)이다. | 자동 시험 | B | 시험: packages/platform/test/scanner-auth.test.ts, services/ticket-svc/test-int/scanner-f055.int.test.ts |
| O-T37 | ⑧ | 기본 기기 키 DPoP(추천 적용 2026-10-28, 기술 검토… | ⑧은 같은 키로 만든 증명으로 모두 올라간다. | 자동 시험 | B | 시험: apps/scanner/test/background-sync.test.ts, apps/scanner/test/enrollment-link.test.ts 외 3곳 |
| O-T37 | ⑨ | 기본 기기 키 DPoP(추천 적용 2026-10-28, 기술 검토… | ⑨는 거절마다 지표 `scanner_auth_rejections_total`이 그 이유 이름표로 하나씩 오른다(§6.6). | 자동 시험 | B | 시험: packages/platform/test/scanner-auth-f055.test.ts, services/ticket-svc/test-int/scanner-f055.int.test.ts |
| O-T37 | ⑩ | 기본 기기 키 DPoP(추천 적용 2026-10-28, 기술 검토… | ⑩은 하나만 200이고 다른 하나는 401(`invalid_dpop_proof`, 이름표 `jti`)이며 기록은 한 묶음만 저장된다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/scanner-f055.int.test.ts |
| O-T38 | — | 목록 생성 중 커밋된 폐기(추천 적용 2026-10-28, 기술 검토… | 한 스냅샷 구현에서는 스캐너가 그 keyId를 폐기로 안다(빠짐 0건). 비교 대상에서는 빠짐이 재현된다. 같은 변경을 두 번 받아도 스캐너 상태가 같다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/scanner-gate.int.test.ts, services/ticket-svc/test/scanner-gate.test.ts |
| O-T39 | — | 스캔 큐 쓰기의 내구성(추천 적용 2026-10-28, 기술 검토… | 다시 켜면 통과 화면을 본 기록이 모두 스캔 큐에 있다(유실 0건). strict의 판정 지연 p95가 150ms 안이다. 넘으면 wbs 5.4.7에서 예산을… | 사람 확인 | B | 관리형 태블릿 준비 뒤 · 실제 기기의 전원을 끊고 기록이 남았는지 본다 |
| O-T40 | — | 온라인 → 오프라인 전환 중 판정(추천 적용 2026-10-28, 기술… | 결과가 나오지 않거나 오류인 판정이 0건이고, 전환 앞뒤 1분 판정 지연의 최댓값이 평소 p95(150ms) 안 [가정]이다(판정이 멈춘 시간 0초). 끊긴… | 측정 | B | 측정 창 3 / F-05-9 · 실측(PC, Chromium 흉내) `2026-11-27-f059-k10-r2`: 3회 330건, 결과 없음/오류 0·큐 0·오프라인 151건·다시 연결 전 큐 154건. 판정… |
| O-T41 | — | 레인 처리량(추천 적용 2026-10-28, 기술 검토 낮음-058):… | 오프라인의 분당 통과 인원 중앙값이 온라인의 90% [가정] 이상이다. 차이가 나면 판정 지연·화면 갱신·큐 쓰기 가운데 어디서 늘었는지 기록한다 | 측정 | B | 측정 창 3 / F-05-9 · 실측(PC, Chromium 흉내) `2026-11-27-f059-k10-r2`: 온라인 27.56~27.61/분·오프라인 27.59~27.60/분, 중앙값 비율 100.02%… |
| O-T42 | ① | 기기 등록 시도 제한(추천 적용 2026-10-28, 기술 검토… | ① 15대 모두 201(성공은 세지 않는다) | 자동 시험 | B | 시험: services/ticket-svc/test/scanner-shift.test.ts |
| O-T42 | ② | 기기 등록 시도 제한(추천 적용 2026-10-28, 기술 검토… | ② 11번째부터 10분 동안 429 | 자동 시험 | B | 시험: services/ticket-svc/test/scanner-shift-http.test.ts, services/ticket-svc/test/scanner-shift.test.ts |
| O-T42 | ③ | 기기 등록 시도 제한(추천 적용 2026-10-28, 기술 검토… | ③ 등록 201과 SEV3 경보 하나, 등록 경로는 닫히지 않는다 | 자동 시험 | B | 시험: services/ticket-svc/test/scanner-shift.test.ts |
| O-T42 | ④ | 기기 등록 시도 제한(추천 적용 2026-10-28, 기술 검토… | ④ 410 | 자동 시험 | B | 시험: services/ticket-svc/test/scanner-shift.test.ts |
| O-T42 | ⑤ | 기기 등록 시도 제한(추천 적용 2026-10-28, 기술 검토… | ⑤ 첫 요청은 503(`scanner-auth-unavailable`)이고 실패로 세지 않는다. 다시 등록하면 201이다. 되살린 코드의 만료 시각은 처음 발급… | 자동 시험 | B | 시험: services/ticket-svc/test-int/scanner-f055.int.test.ts, services/ticket-svc/test/enrollment-code-store-contract.ts 외… |
| O-T42 | ⑥ | 기기 등록 시도 제한(추천 적용 2026-10-28, 기술 검토… | ⑥ 하나는 201, 다른 하나는 410이고 기기에 묶인 키는 201을 받은 쪽 하나다. 진 쪽은 지금처럼 실패 1로 센다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/scanner-f055.int.test.ts |
| O-T43 | — | 잠금 걸린 티켓의 정상 입장(추천 적용 2026-10-31… | 세 티켓 모두 통과하고, 판정 사유와 지연이 잠금 없는 티켓과 같다. 회차 목록·변경분·스캐너 저장소에 잠금 칸·사건 ID가 0건이다. 입장 시작 뒤… | 다른 단계 | B | GAT-050 · ticket 목록·변경분·온라인 판정·`ENTRY_SCANNED`와 스캐너 앱 비행기 모드·저장소 몫은 services/ticket-svc/test-int/scanner-fraud-lock.int… |
| O-T44 | ① | 월렛 기기 키 서버 등록과 실패 처리(추천 적용 2026-11-21… | ① 키가 '등록됨'(`REGISTERED`)으로 저장되고 QR이 나온다. 보낸 본문의 `reason`은 `ISSUE`이고, 공개키 JWK에는 계약(openapi… | 자동 시험 | B | 시험: apps/web/src/features/wallet-device-key/register.test.mjs |
| O-T44 | ② | 월렛 기기 키 서버 등록과 실패 처리(추천 적용 2026-11-21… | ② '등록됨'으로 바꾸지 않고 QR을 보이지 않는다 | 자동 시험 | B | 시험: apps/web/src/features/wallet-device-key/register.test.mjs |
| O-T44 | ③ | 월렛 기기 키 서버 등록과 실패 처리(추천 적용 2026-11-21… | ③ 키는 이 기기에 '확인 전'(`LOCAL`)으로 남고 QR을 보이지 않는다(docs/design/d5 §5.13 '등록 확인 전') | 자동 시험 | B | 시험: apps/web/src/features/wallet-device-key/register.test.mjs |
| O-T44 | ④ | 월렛 기기 키 서버 등록과 실패 처리(추천 적용 2026-11-21… | ④ 새 키를 만들지 않고 처음과 같은 공개키로 다시 보내며, 끝나면 | 자동 시험 | B | 시험: apps/web/src/features/wallet-device-key/register.test.mjs |
| O-T44 | ⑤ | 월렛 기기 키 서버 등록과 실패 처리(추천 적용 2026-11-21… | ⑤ 키는 남고 QR을 보이지 않는다. 403이면 '다시 확인 필요'를, 401이면 로그인 화면을 보인다 | 자동 시험 | B | 시험: apps/web/src/features/wallet-device-key/register.test.mjs |
| O-T44 | ⑥ | 월렛 기기 키 서버 등록과 실패 처리(추천 적용 2026-11-21… | ⑥이 기기의 키를 지우고 등록 전 상태로 돌아간다 | 자동 시험 | B | 시험: apps/web/src/features/wallet-device-key/register.test.mjs |
| O-T44 | ⑦ | 월렛 기기 키 서버 등록과 실패 처리(추천 적용 2026-11-21… | ⑦ 서버를 부르지 않고 이 기기에만 둔 키로 QR이 나온다 | 자동 시험 | B | 시험: apps/web/src/features/wallet-device-key/register.test.mjs |
| O-T45 | ① | 같은 키 다시 등록과 스캐너 keyId 맞물림(추천 적용… | ① keyId·93바이트·base45 140자가 벡터 값과 같고 서명이 맞는다. 서명이나 시각을 한 바이트 바꾸면 틀린다 | 자동 시험 | B | 시험: apps/web/src/features/wallet-device-key/vector.test.mjs |
| O-T45 | ② | 같은 키 다시 등록과 스캐너 keyId 맞물림(추천 적용… | ② 201이고 응답 keyId가 벡터 값과 같다 | 자동 시험 | B | 시험: services/ticket-svc/test/device-keys-http.test.ts |
| O-T45 | ③ | 같은 키 다시 등록과 스캐너 keyId 맞물림(추천 적용… | ③ 다시 보낸 요청은 201·같은 keyId이고, 유효 키는 하나, 폐기는 0, 스캐너 변경분 새 기록은 0이다. 다른 계정은 404다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/device-key.int.test.ts, services/ticket-svc/test/device-keys-http.test.ts 외 1곳 |
| O-T45 | ④ | 같은 키 다시 등록과 스캐너 keyId 맞물림(추천 적용… | ④ 그 티켓의 `keys`에 벡터의 keyId·압축 공개키가 하나 있고 `revokedKeyIds`에는 없다. 그 압축 공개키로 벡터 서명이 확인된다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/device-key.int.test.ts, services/ticket-svc/test/scanner-device-keys.test.ts |
| O-T45 | ⑤ | 같은 키 다시 등록과 스캐너 keyId 맞물림(추천 적용… | ⑤ 등록한 keyId는 통과(`PASS`)이고, 다른 keyId는 `KEY_UNKNOWN`이다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/device-key.int.test.ts, services/ticket-svc/test/scanner-device-keys.test.ts |
| O-T46 | ① | 월렛 런타임 캐시 판(추천 적용 2026-11-21… | ① 두 워커의 런타임 캐시는 각자의 판을 붙인 이름 하나(docs/frontend.md §3.12 저장 표)이고, 그 판은 같은 빌드의 미리 저장 판과 같다 | 자동 시험 | B | 시험: apps/web/src/features/wallet-device-key/pwa-config.test.mjs, apps/web/src/features/wallet-device-key/sw-rules.test.m… |
| O-T46 | ② | 월렛 런타임 캐시 판(추천 적용 2026-11-21… | ② 활성화가 끝나면 지금 판이 아닌 월렛 런타임 캐시와 옛 이름 둘은 없고, 미리 저장 캐시와 이름이 다른 캐시는 남는다 | 자동 시험 | B | 시험: apps/web/src/features/wallet-device-key/sw-rules.test.mjs |
| O-T46 | ③ | 월렛 런타임 캐시 판(추천 적용 2026-11-21… | ③ 옛 판 캐시에 있던 월렛 문서 주소는 새 판 캐시에 네트워크로 다시 받아 들어 있고, 다시 받지 못한 주소는 없다. 옛 판의 응답을 옮겨 담지 않는다 | 자동 시험 | B | 시험: apps/web/src/features/wallet-device-key/sw-rules.test.mjs |
| O-T46 | ④ | 월렛 런타임 캐시 판(추천 적용 2026-11-21… | ④ 판 값이 정한 꼴을 벗어나면 워커 빌드가 멈춘다 | 자동 시험 | B | 시험: apps/web/src/features/wallet-device-key/pwa-config.test.mjs, apps/web/src/features/wallet-device-key/sw-rules.test.m… |
| O-T47 | ① | 재발급 재인증과 403 가르기(추천 적용 2026-11-23… | ① 403 `reissue-required`이고 키가 그대로다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/device-key-reissue.int.test.ts, services/ticket-svc/test/device-key-reauth.test.ts |
| O-T47 | ② | 재발급 재인증과 403 가르기(추천 적용 2026-11-23… | ② 201(기기 B keyId), 기기 A 키는 폐기되고 `scanner_change`에 `KEY_REVOKED`·`KEY_REGISTERED`가 한 줄씩 생긴다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/device-key-reissue.int.test.ts, services/ticket-svc/test/device-key-reauth.test.ts |
| O-T47 | ③ | 재발급 재인증과 403 가르기(추천 적용 2026-11-23… | ③ 403 `reissue-required`(같은 `jti`는 한 번만) | 자동 시험 | B | 시험: services/ticket-svc/test/device-key-reauth.test.ts |
| O-T47 | ④ | 재발급 재인증과 403 가르기(추천 적용 2026-11-23… | ④ 모두 403 `reissue-required`이고 키가 그대로다 | 자동 시험 | B | 시험: services/ticket-svc/test/device-key-reauth.test.ts |
| O-T47 | ⑤ | 재발급 재인증과 403 가르기(추천 적용 2026-11-23… | ⑤ 429 | 자동 시험 | B | 시험: services/ticket-svc/test-int/device-key-reissue.int.test.ts, services/ticket-svc/test/device-key-reauth.test.ts |
| O-T47 | ⑥ | 재발급 재인증과 403 가르기(추천 적용 2026-11-23… | ⑥ 셋 다 403 `reissue-at-booth`이고 키·폐기 목록·`scanner_change`가 그대로다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/device-key-reissue.int.test.ts, services/ticket-svc/test/device-key-reauth.test.ts |
| O-T47 | ⑦ | 재발급 재인증과 403 가르기(추천 적용 2026-11-23… | ⑦ 토큰 없음은 403 `reauth-required`, 맞는 토큰은 201 | 자동 시험 | B | 시험: services/ticket-svc/test-int/device-key-reissue.int.test.ts, services/ticket-svc/test/device-key-reauth.test.ts |
| O-T47 | ⑧ | 재발급 재인증과 403 가르기(추천 적용 2026-11-23… | ⑧ 503 `reauth-unavailable` | 자동 시험 | B | 시험: services/ticket-svc/test/device-key-reauth.test.ts |
| O-T48 | — | 입장 키 알림(추천 적용 2026-11-23, ADR-0363 결정… | 성공 두 건만 `device_key_notice` 행이 등록과 같은 트랜잭션에 생긴다(같은 키 다시 등록·실패는 0행). 503 동안 등록 응답은 201… | 자동 시험 | B | 시험: services/core-svc/test/internal-notify-ticket.http.test.ts, services/ticket-svc/test-int/device-key-reissue.int.test… |
| O-T49 | ① | 월렛 재발급 화면 흐름(추천 적용 2026-11-23, ADR-0363… | ① '저장소 유실, 입장 시작 전' 문구와 버튼이 보이고 QR은 없다 … 로 돌아간다(재인증 실패면 d5 §3의 실패 문구) | 자동 시험 | B | 시험: apps/web/src/features/wallet-device-key/reauth-return.test.mjs |
| O-T49 | ② | 월렛 재발급 화면 흐름(추천 적용 2026-11-23, ADR-0363… | ② 탭 저장소 `peaket.wallet.reauth`에는 티켓 ID·이유·시각만 있고(토큰 없음), 돌아오면 지워진 뒤 같은 공개키로 reason:… | 자동 시험 | B | 시험: apps/web/src/features/wallet-device-key/reauth-return.test.mjs |
| O-T49 | ③ | 월렛 재발급 화면 흐름(추천 적용 2026-11-23, ADR-0363… | ③ 요청을 보내지 않고 표시를 지운 뒤 | 자동 시험 | B | 시험: apps/web/src/features/wallet-device-key/reauth-return.test.mjs |
| O-T49 | ④ | 월렛 재발급 화면 흐름(추천 적용 2026-11-23, ADR-0363… | ④ '재발급 한도' 문구 | 자동 시험 | B | 시험: apps/web/src/features/wallet-device-key/reauth-return.test.mjs |
| O-T49 | ⑤ | 월렛 재발급 화면 흐름(추천 적용 2026-11-23, ADR-0363… | ⑤ '저장소 유실, 입장 시작 뒤' 안내 글이 보이고 키는 이 기기에 남지 않는다 | 자동 시험 | B | 시험: apps/web/src/features/wallet-device-key/reauth-return.test.mjs |
| O-T49 | ⑥ | 월렛 재발급 화면 흐름(추천 적용 2026-11-23, ADR-0363… | ⑥ `reason: ISSUE`와 토큰으로 한 번 나간다 | 자동 시험 | B | 시험: apps/web/src/features/wallet-device-key/reauth-return.test.mjs |
| O-T49 | ⑦ | 월렛 재발급 화면 흐름(추천 적용 2026-11-23, ADR-0363… | ⑦ 표시가 없어 다시 보내지 않는다 | 자동 시험 | B | 시험: apps/web/src/features/wallet-device-key/reauth-return.test.mjs |
| O-T50 | ① | 브라우저마다의 자동 등록과 영속 저장소(2026-12-19… | ① 묻지 않고 한 번 등록하고 QR이 나온다 | 자동 시험 | B | 시험: apps/web/src/features/wallet-device-key/platform.test.mjs |
| O-T50 | ② | 브라우저마다의 자동 등록과 영속 저장소(2026-12-19… | ② 키를 만들지 않고 등록 요청도 0건이며 까닭과 지원 브라우저를 알리고 주소를 복사하게 한다. 티켓은 그대로 보인다 … 와 같되 SCR-058로 가는 길을 준다 | 자동 시험 | B | 시험: apps/web/src/features/wallet-device-key/platform.test.mjs |
| O-T50 | ③ | 브라우저마다의 자동 등록과 영속 저장소(2026-12-19… | ③ `persist()`를 부르고 답을 기다리지 않고 등록을 마친다 | 자동 시험 | B | 시험: apps/web/src/features/wallet-device-key/platform.test.mjs, tools/web-checks/reflow/wallet-enroll.spec.mjs |
| O-T50 | ④ | 브라우저마다의 자동 등록과 영속 저장소(2026-12-19… | ④와 같되 SCR-058로 가는 길을 준다 | 자동 시험 | B | 시험: apps/web/src/features/wallet-device-key/platform.test.mjs |
| O-T50 | ⑤ | 브라우저마다의 자동 등록과 영속 저장소(2026-12-19… | ⑤ 같은 키와 같은 `clientDeviceId`로 확인만 하고 기기 수가 늘지 않는다 | 자동 시험 | B | 시험: apps/web/src/features/wallet-device-key/platform.test.mjs, tools/web-checks/reflow/wallet-enroll.spec.mjs |
| O-T51 | ① | 월렛 목록 서버(감독 결정 2026-11-23… | ① A가 지금 보유한 표만 최신 발권순(발권 시각 내림차순, 같으면 티켓 ID 내림차순)으로 오고 B의 표는 없다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/wallet-tickets.int.test.ts, services/ticket-svc/test/wallet-tickets-http.test.ts |
| O-T51 | ② | 월렛 목록 서버(감독 결정 2026-11-23… | ② 2·2·1장이고 겹치거나 빠진 표가 없으며 마지막 쪽에서만 `nextCursor`가 null이다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/wallet-tickets.int.test.ts, services/ticket-svc/test/wallet-tickets-http.test.ts |
| O-T51 | ③ | 월렛 목록 서버(감독 결정 2026-11-23… | ③ 뺀 것은 20장 [가정]까지, 0·101은 400, 풀리지 않는 커서는 400 `invalid-query`, B의 표 자리 커서는 A의 표만 준다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/wallet-tickets.int.test.ts, services/ticket-svc/test/wallet-tickets-http.test.ts |
| O-T51 | ④ | 월렛 목록 서버(감독 결정 2026-11-23… | ④ 두 표가 `REFUNDED`·`VOIDED`로 목록에 남는다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/wallet-tickets.int.test.ts, services/ticket-svc/test/wallet-tickets-http.test.ts |
| O-T51 | ⑤ | 월렛 목록 서버(감독 결정 2026-11-23… | ⑤ 계약 칸만 있다: 주문·좌석·계정 ID, QR 포인터 `PEAKET1:…`, 티켓 키와 그 해시가 없고, ticket 데이터에 없는 칸은 빠져 있다… | 자동 시험 | B | 시험: services/ticket-svc/test-int/wallet-tickets.int.test.ts, services/ticket-svc/test/wallet-tickets-http.test.ts |
| O-T51 | ⑥ | 월렛 목록 서버(감독 결정 2026-11-23… | ⑥ 둘 다 401이다(팬이 아닌 대상의 신원은 역할과 상관없이 401, docs/security/authz-matrix.md §5.1) | 자동 시험 | B | 시험: services/ticket-svc/test/wallet-tickets-http.test.ts |
| O-T51 | ⑦ | 월렛 목록 서버(감독 결정 2026-11-23… | ⑦ 그 표가 B의 목록에만 있다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/wallet-tickets.int.test.ts, services/ticket-svc/test/wallet-tickets-http.test.ts |
| O-T51 | ⑧ | 월렛 목록 서버(감독 결정 2026-11-23… | ⑧ 둘 다 `Cache-Control: private, no-store`이고, 기록 줄에 티켓 키·`PEAKET1:` 값이 없다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/wallet-tickets.int.test.ts, services/ticket-svc/test/wallet-tickets-http.test.ts |
| O-T52 | ① | 월렛 화면의 실제 목록(감독 결정 2026-11-23… | ① 앞 응답의 커서를 그대로 실어 `limit` 100으로 세 번 부르고, 받은 표를 모두 `peaket-wallet`에 쓴 뒤 그 값으로 그린다 | 자동 시험 | B | 시험: apps/web/src/features/wallet-sync/sync.test.mjs |
| O-T52 | ② | 월렛 화면의 실제 목록(감독 결정 2026-11-23… | ② 빈 화면 "아직 티켓이 없습니다"(docs/design/d5 §5.13) | 자동 시험 | B | 시험: apps/web/src/features/wallet-sync/sync.test.mjs, tools/web-checks/reflow/wallet-live.spec.mjs |
| O-T52 | ③ | 월렛 화면의 실제 목록(감독 결정 2026-11-23… | ③ "티켓을 불러오지 못했습니다"와 [ 다시 시도 ]가 보이고, 누르면 다시 부른다 | 자동 시험 | B | 시험: apps/web/src/features/wallet-sync/sync.test.mjs, tools/web-checks/reflow/wallet-live.spec.mjs |
| O-T52 | ④ | 월렛 화면의 실제 목록(감독 결정 2026-11-23… | ④ 저장된 표를 그대로 보이고 오프라인 배너에 마지막 동기화 시각이 있다 | 자동 시험 | B | 시험: apps/web/src/features/wallet-sync/sync.test.mjs, tools/web-checks/reflow/wallet-live.spec.mjs |
| O-T52 | ⑤ | 월렛 화면의 실제 목록(감독 결정 2026-11-23… | ⑤ 저장된 표를 그리지 않고 로그인 화면(SCR-004)으로 간다 | 자동 시험 | B | 시험: apps/web/src/features/wallet-sync/sync.test.mjs, tools/web-checks/reflow/wallet-live.spec.mjs |
| O-T52 | ⑥ | 월렛 화면의 실제 목록(감독 결정 2026-11-23… | ⑥ 앞의 두 상태만 QR 자리가 있다(이 기기가 활성 입장 기기면 회전 QR이고 그 대체 글에 그 티켓 ID, 예비 기기면 [ 이 기기를 입장 기기로 변경 ]… | 자동 시험 | B | 시험: apps/web/src/features/wallet-sync/model.test.mjs, tools/web-checks/reflow/wallet-live.spec.mjs |
| O-T52 | ⑦ | 월렛 화면의 실제 목록(감독 결정 2026-11-23… | ⑦ 200인 회차는 공연명·장소·시각을 그 요약 값으로 그리고, 실패한 회차의 표도 그대로 보이며 공연명 자리에 "공연 정보를 불러오지 못했습니다"가 있다… | 자동 시험 | B | 시험: apps/web/src/features/wallet-sync/sync.test.mjs, tools/web-checks/reflow/wallet-live.spec.mjs |
| O-T52 | ⑧ | 월렛 화면의 실제 목록(감독 결정 2026-11-23… | ⑧ 그 표의 표시 값을 저장소에서 지우고 그리지 않는다(그 표의 기기 키는 지우지 않는다) | 자동 시험 | B | 시험: apps/web/src/features/wallet-sync/sync.test.mjs |
| O-T52 | ⑨ | 월렛 화면의 실제 목록(감독 결정 2026-11-23… | ⑨ "티켓을 찾을 수 없습니다"(남의 표와 없는 표를 가르지 않는다) | 자동 시험 | B | 시험: tools/web-checks/reflow/wallet-live.spec.mjs |
| O-T52 | ⑩ | 월렛 화면의 실제 목록(감독 결정 2026-11-23… | ⑩ 더 부르지 않고 끊김과 같은 실패로 본다(저장된 표가 없으면 "티켓을 불러오지 못했습니다", 있으면 저장된 표와 오프라인 배너) | 자동 시험 | B | 시험: apps/web/src/features/wallet-sync/sync.test.mjs |
| O-T53 | ① | 책임자 이상 표시 목록 거르기(추천 적용 2026-11-23… | ① 동문 티켓의 '중복 입장' 표시만 나오고 서문 것은 없다. 처리한(정상 확인) 표시도 상태와 함께 남는다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/scanner-flags-zone.int.test.ts, services/ticket-svc/test/scanner-flags-zone.test.ts |
| O-T53 | ② | 책임자 이상 표시 목록 거르기(추천 적용 2026-11-23… | ② 사후 검토 표시(`OVERRIDE_REVIEW`)는 없다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/scanner-flags-zone.int.test.ts, services/ticket-svc/test/scanner-flags-zone.test.ts |
| O-T53 | ③ | 책임자 이상 표시 목록 거르기(추천 적용 2026-11-23… | ③ 배치가 없는 책임자 기기는 409 `no-placement`이고, 서문 표시를 ID로 처리하면 받는다 | 자동 시험 | B | 시험: services/ticket-svc/test/scanner-flags-zone.test.ts |
| O-T54 | — | 스캐너 앱의 실제 연결(추천 적용 2026-12-23… | 다른 회차 기록이 새 기록을 막지 않는다. 거절된 근무 준비로 판정이 열리지 않는다. 책임자 기록은 세션이 끝난 뒤에도 올라가고 일반 스태프의 것은 403이다… | 자동 시험 | B | 시험: apps/scanner/test/background-sync.test.ts, apps/scanner/test/camera.test.ts 외 27곳 |
| O-T55 | ① | 입장 게이트 구역이 빠진 좌석맵(소유자 결정 2026-12-24… | ① 구역 값·좌석 값·판매 제외를 보고 빠진 좌석을 센다 | 자동 시험 | B | 시험: packages/validation/test/seatmap-checks.test.ts |
| O-T55 | ② | 입장 게이트 구역이 빠진 좌석맵(소유자 결정 2026-12-24… | ② 요청은 422이고 현황도 같은 구역을 준다 | 자동 시험 | B | 시험: services/core-svc/test/sale-review-readiness.http.test.ts |
| O-T55 | ③ | 입장 게이트 구역이 빠진 좌석맵(소유자 결정 2026-12-24… | ③ 자유석·게이트 하나·좌석맵 없음은 막지 않는다 | 자동 시험 | B | 시험: services/core-svc/test/sale-review-readiness.http.test.ts |
| O-T55 | ④ | 입장 게이트 구역이 빠진 좌석맵(소유자 결정 2026-12-24… | ④ 잠금 안에서 다시 보고 재승인은 대기 판을 본다 | 자동 시험 | B | 시험: services/core-svc/test/sale-review-readiness.http.test.ts |
| O-T55 | ⑤ | 입장 게이트 구역이 빠진 좌석맵(소유자 결정 2026-12-24… | ⑤ 승인도 422이고, 이미 승인된 공연은 상태가 그대로이며 관제에 표시된다 | 자동 시험 | B | 시험: services/core-svc/test/sale-review-readiness.http.test.ts |
| O-T55 | ⑥ | 입장 게이트 구역이 빠진 좌석맵(소유자 결정 2026-12-24… | ⑥ 실제 PostgreSQL에서 같고 관제 역할은 세는 칸만 읽는다 | 자동 시험 | B | 시험: services/core-svc/test-int/sale-review-db.int.test.ts |
| O-T55 | ⑦ | 입장 게이트 구역이 빠진 좌석맵(소유자 결정 2026-12-24… | ⑦ 실제 PostgreSQL에서 같고 관제 역할은 세는 칸만 읽는다 | 자동 시험 | B | 시험: services/core-svc/test-int/sale-review-db.int.test.ts |
| O-T55 | ⑧ | 입장 게이트 구역이 빠진 좌석맵(소유자 결정 2026-12-24… | ⑧ 파트너·관제 화면이 고칠 곳을 알린다 | 자동 시험 | B | 시험: apps/partner/src/_pages/event-wizard/model/sale-review-live.test.mjs |
| O-T55 | ⑨ | 입장 게이트 구역이 빠진 좌석맵(소유자 결정 2026-12-24… | ⑨ 파트너·관제 화면이 고칠 곳을 알린다 | 자동 시험 | B | 시험: apps/console-host/src/pages/sale-review/model/sale-review.test.mjs |
| O-T56 | ① | 스캔 기록의 월 파티션(소유자 결정 2026-12-25… | ① 모두 저장된다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/scan-partitions.int.test.ts |
| O-T56 | ② | 스캔 기록의 월 파티션(소유자 결정 2026-12-25… | ② 한 번만 센다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/scan-partitions.int.test.ts |
| O-T56 | ③ | 스캔 기록의 월 파티션(소유자 결정 2026-12-25… | ③ 앞선 입장만 통과이고 뒤의 것이 중복이다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/scan-partitions.int.test.ts |
| O-T56 | ④ | 스캔 기록의 월 파티션(소유자 결정 2026-12-25… | ④ 실패와 잃은 기록이 0건이다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/scan-partitions.int.test.ts |
| O-T56 | ⑤ | 스캔 기록의 월 파티션(소유자 결정 2026-12-25… | ⑤ 옛 달의 행이 그 달로 가고 남은 수가 지표에 나온다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/scan-partitions.int.test.ts |
| O-T56 | ⑥ | 스캔 기록의 월 파티션(소유자 결정 2026-12-25… | ⑥ 통째로 떼기, 그 회차만 남기기, 두기로 갈리고 파기 기록이 남는다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/scan-partitions.int.test.ts |
| O-T56 | ⑦ | 스캔 기록의 월 파티션(소유자 결정 2026-12-25… | ⑦ 거절된다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/scan-partitions.int.test.ts |
| O-T56 | ⑧ | 스캔 기록의 월 파티션(소유자 결정 2026-12-25… | ⑧ 행이 그대로이고 앱이 바로 저장한다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/scan-partitions.int.test.ts |
| O-T56 | ⑪ | 스캔 기록의 월 파티션(소유자 결정 2026-12-25… | ⑪ SEV3 | ID만 | B | 시험: services/ticket-svc/test-int/scan-partitions.int.test.ts |
| O-T57 | ① | 표마다 이어진 입장 기기(소유자 결정 2026-12-30… | ① 시작 전에 폐기됐으면 열리고, 시작 때 유효했으면 403 `reissue-at-booth`다 | 자동 시험 | B | 시험: services/ticket-svc/test/device-keys.test.ts |
| O-T57 | ② | 표마다 이어진 입장 기기(소유자 결정 2026-12-30… | ② 활성 기기가 바로 이어지고 스캐너 변경분이 남는다. 없으면 잇지 않는다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/admission-device.int.test.ts |
| O-T57 | ③ | 표마다 이어진 입장 기기(소유자 결정 2026-12-30… | ③ 앞 보유자 키의 `KEY_REVOKED` 뒤에 새 보유자 키의 `KEY_REGISTERED`가 남는다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/admission-device.int.test.ts |
| O-T57 | ④ | 표마다 이어진 입장 기기(소유자 결정 2026-12-30… | ④ 부스로 보낸다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/admission-device.int.test.ts |
| O-T57 | ⑤ | 표마다 이어진 입장 기기(소유자 결정 2026-12-30… | ⑤이어진 기기만 QR이다 | 자동 시험 | B | 시험: apps/web/src/features/wallet-device-key/ticket-connect.test.mjs |
| O-T57 | ⑥ | 표마다 이어진 입장 기기(소유자 결정 2026-12-30… | ⑥이 기기의 키를 한 번만 보낸다 | 자동 시험 | B | 시험: apps/web/src/features/wallet-device-key/ticket-connect.test.mjs |
| O-T57 | ⑦ | 표마다 이어진 입장 기기(소유자 결정 2026-12-30… | ⑦ 같은 부스 요청으로 보내고, 아직 찍지 않았으면 이어서 기다린다 | 자동 시험 | B | 시험: apps/web/src/features/wallet-device-key/ticket-connect.test.mjs |
| O-T58 | ① | 현장에서 바뀌는 배치와 늦은 발권(2026-12-31… | ① 옮기기 전 구역의 입장은 통과로 남고, 맡은 적 없는 것은 거절된다 | 자동 시험 | B | 시험: services/ticket-svc/test/scanner-gate.test.ts |
| O-T58 | ② | 현장에서 바뀌는 배치와 늦은 발권(2026-12-31… | ② 옮기기 전 구역의 입장은 통과로 남고, 맡은 적 없는 것은 거절된다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/scanner-shift.int.test.ts |
| O-T58 | ③ | 현장에서 바뀌는 배치와 늦은 발권(2026-12-31… | ③ 기기와 고를 구역이 나오고, 이상 표시·내 예외 통과는 부르지 않는다 | 자동 시험 | B | 시험: services/ticket-svc/test/scanner-gate-devices-contract.ts |
| O-T58 | ④ | 현장에서 바뀌는 배치와 늦은 발권(2026-12-31… | ④ 늦은 보고의 수를 보인다 | 자동 시험 | B | 시험: services/ticket-svc/test/scanner-gate-devices-contract.ts |
| O-T58 | ⑤ | 현장에서 바뀌는 배치와 늦은 발권(2026-12-31… | ⑤ 기본 1.5.0이고 판 모양이 아니면 시작하지 않는다 | 자동 시험 | B | 시험: services/ticket-svc/test/config.test.ts |
| O-T58 | ⑥ | 현장에서 바뀌는 배치와 늦은 발권(2026-12-31… | ⑥ 기기와 고를 구역이 나오고, 이상 표시·내 예외 통과는 부르지 않는다 | 자동 시험 | B | 시험: apps/scanner/test/manage-controller.test.ts |
| O-T58 | ⑦ | 현장에서 바뀌는 배치와 늦은 발권(2026-12-31… | ⑦ 목록을 다시 받은 뒤의 답은 새로 알린다 | 자동 시험 | B | 시험: apps/scanner/test/uploader.test.ts |
| O-T58 | ⑧ | 현장에서 바뀌는 배치와 늦은 발권(2026-12-31… | ⑧ 전체 목록을 다시 받게 표시한다 | 자동 시험 | B | 시험: apps/scanner/test/package-state.test.ts |
| O-T59 | — | 마이 티켓의 입장함·퇴장함(2026-12-30): 거절만 있는 표… | 거절과 확인 스캔은 세지 않는다. 들어간 표는 <입장함 시각 게이트>, 나온 표는 <퇴장함>이고 QR은 그대로 나온다 | 자동 시험 | B | 시험: apps/web/src/features/wallet-sync/model.test.mjs, services/ticket-svc/test-int/wallet-tickets.int.test.ts 외 1곳 |
| O-T60 | ① | 되찾은 스캐너 다시 등록(2026-12-31, ADR-0687): ①②… | ① 폐기 뒤 코드로만 같은 기기 ID가 ACTIVE로 돌아온다. 코드를 만들기만 해서는 돌아오지 않는다 | 자동 시험 | B | 시험: services/ticket-svc/test/scanner-device.test.ts |
| O-T60 | ② | 되찾은 스캐너 다시 등록(2026-12-31, ADR-0687): ①②… | ② 폐기 뒤 코드로만 같은 기기 ID가 ACTIVE로 돌아온다. 코드를 만들기만 해서는 돌아오지 않는다 | ID만 | B | 시험: apps/console-host/src/pages/scanner-devices/ui/device-flow.test.mjs, services/ticket-svc/test/scanner-device.test.ts |
| O-T60 | ③ | 되찾은 스캐너 다시 등록(2026-12-31, ADR-0687): ①②… | ③ 폐기한 기기에만 [되찾은 기기 다시 등록하기]가 있다 | 자동 시험 | B | 시험: apps/console-host/src/pages/scanner-devices/ui/device-flow.test.mjs |
| O-T61 | ① | 파트너 현장 현황의 로그인 여부(2026-12-31… | ①로그인 칸 없이 현황을 준다 | ID만 | B | 시험: services/ticket-svc/test-int/signed-in-devices-wire.int.test.ts, services/ticket-svc/test/partner-gate-http.test.ts |
| O-T61 | ② | 파트너 현장 현황의 로그인 여부(2026-12-31… | ② 100대씩 나눠 묻고 로그인한 기기만 표시한다 | 자동 시험 | B | 시험: services/ticket-svc/test-int/signed-in-devices-wire.int.test.ts |
| O-T62 | ① | 한 휴대폰의 여러 표 넘겨 보이기(2026-12-31… | ① QR을 보일 수 있는 표만 넘기고 들어간 표는 뒤로 간다 | 자동 시험 | B | 시험: apps/web/src/widgets/ticket-wallet/model/shown-together.test.mjs |
| O-T62 | ② | 한 휴대폰의 여러 표 넘겨 보이기(2026-12-31… | ② 넘길 것이 없다 | 자동 시험 | B | 시험: apps/web/src/widgets/ticket-wallet/model/shown-together.test.mjs |
| O-T62 | ③ | 한 휴대폰의 여러 표 넘겨 보이기(2026-12-31… | ③ 옆으로 민 것만 넘어간다 | 자동 시험 | B | 시험: apps/web/src/widgets/ticket-wallet/model/shown-together.test.mjs |
| O-T62 | ④ | 한 휴대폰의 여러 표 넘겨 보이기(2026-12-31… | ④ 다른 기기의 표는 넘기지 않고, 나온 표는 뒤로 간다 | 자동 시험 | B | 시험: apps/web/src/widgets/ticket-wallet/model/shown-together.test.mjs |
| O-T63 | ① | 구역별 권장 스캐너 대수(2026-12-31, ADR-0708): ①… | ① 79대가 일하고 예비 8대를 더한다. 78대는 10분을 넘긴다 | 자동 시험 | B | 시험: apps/partner/src/_pages/field-staff/model/scanner-capacity.test.mjs |
| O-T63 | ② | 구역별 권장 스캐너 대수(2026-12-31, ADR-0708): ①… | ② 줄이 10분을 넘지 않는 가장 작은 대수에 적어도 한 대를 더한다 | 자동 시험 | B | 시험: apps/partner/src/_pages/field-staff/model/scanner-capacity.test.mjs |
| O-T63 | ③ | 구역별 권장 스캐너 대수(2026-12-31, ADR-0708): ①… | ③ 권장 대수가 없다 | 자동 시험 | B | 시험: apps/partner/src/_pages/field-staff/model/scanner-capacity.test.mjs |

## docs/security/asvs/offline-gate.md

| 항목 | 세부 | 제목 | 판정 기준 앞부분 | 상태 | 등급 | 근거 |
| --- | --- | --- | --- | --- | --- | --- |
| v5.0.0-2.1.1 | — | L1 | 데이터 항목이 기대 구조에 맞는지 확인하는 입력 검증 규칙을 문서에 정의한다. | 자동 시험 | B | 시험: apps/scanner/test/qr-v1.test.ts |
| v5.0.0-2.1.2 | — | L2 | 여러 데이터 항목을 함께 볼 때의 논리적·문맥적 일관성을 검증하는 방법을 문서에 정의한다. | 자동 시험 | B | 시험: apps/scanner/test/judge.test.ts |
| v5.0.0-2.1.3 | — | L2 | 사용자별·시스템 전체의 업무 로직 한도와 검증 기대값을 문서화한다. | 자동 시험 | B | 시험: services/identity-svc/test/device-approval.test.ts |
| v5.0.0-2.2.1 | — | L1 | 입력이 업무·기능 기대를 만족하는지 허용 목록(값·패턴·범위)이나 미리 정한 규칙의 기대 구조·논리 한도로 검증하고, L1은 업무·보안 결정에 쓰는 입력에… | 자동 시험 | B | 시험: apps/scanner/test/judge.test.ts, apps/scanner/test/qr-v1.test.ts |
| v5.0.0-2.2.2 | — | L1 | 입력 검증을 신뢰할 수 있는 서비스 계층에서 강제하고 클라이언트 검증에 의존하지 않는다. | 자동 시험 | B | 시험: services/ticket-svc/test/scanner-gate-regression.test.ts |
| v5.0.0-2.2.3 | — | L2 | 관련 데이터 항목의 조합이 미리 정한 규칙에 맞는지 확인한다. | 자동 시험 | B | 시험: services/identity-svc/test/staff-invitations.test.ts |
| v5.0.0-2.3.1 | — | L1 | 같은 사용자의 업무 흐름을 정해진 순서대로만 처리하고 단계를 건너뛰지 못하게 한다. | 자동 시험 | B | 시험: services/identity-svc/test-int/withdrawal-participant.int.test.ts, services/identity-svc/test/device-approval.test.t… |
| v5.0.0-2.3.2 | — | L2 | 문서화된 업무 로직 한도를 구현해 악용을 막는다. | 다른 단계 | B | GAT-135 · 우선 구매 48시간·한 권리 한 주문·재발급 24시간 한도는 여러 서비스에 흩어져 있다. 이 묶음은 판매 상태 홀드 셈·회차 빼기만 닫았고, 남은 한도 시험은 GAT-135 잔여(권리 상태… |
| v5.0.0-2.3.3 | — | L2 | 업무 로직 수준의 트랜잭션으로 작업이 전부 성공하거나 이전의 올바른 상태로 되돌아가게 한다. | 자동 시험 | B | 시험: services/ticket-svc/test-int/transfer-f052.int.test.ts, services/ticket-svc/test-int/transfer.int.test.ts 외 2곳 |
| v5.0.0-2.3.4 | — | L2 | 한정 수량 자원이 로직 조작으로 이중 예약되지 않도록 업무 수준 잠금을 쓴다. | 자동 시험 | B | 시험: apps/scanner/test/scan-flow.test.ts |
| v5.0.0-2.4.1 | — | L2 | 데이터 유출, 쓰레기 데이터, 할당량 소진, 레이트 리밋 위반, 서비스 거부, 비싼 자원 남용으로 이어지는 과도한 호출을 막는 자동화 방지 통제를 둔다. | 자동 시험 | B | 시험: services/identity-svc/test/login-verdict.test.ts, services/identity-svc/test/trust-login-risk.test.ts |
| v5.0.0-3.2.1 | — | L1 | API 응답·사용자가 올린 파일 등이 잘못된 문맥(HTML 등)으로 그려지지 않게 한다(`Sec-Fetch-*`, CSP sandbox… | 자동 시험 | B | 시험: apps/scanner/test/security.test.ts |
| v5.0.0-3.2.2 | — | L1 | HTML이 아니라 글로 보일 내용은 `textContent` 같은 안전한 렌더링 함수로 다룬다. | 자동 시험 | B | 시험: apps/web/src/_pages/checkout/model/checkout-seller-notice.test.mjs, apps/web/src/_pages/queue-verify/model/verify-fl… |
| v5.0.0-3.3.1 | — | L1 | 쿠키에 `Secure`를 두고, `__Host-`를 쓰지 않으면 이름에 `__Secure-` 접두사를 붙인다. | 자동 시험 | B | 시험: apps/scanner/test/key-store.test.ts |
| v5.0.0-3.3.2 | — | L2 | 쿠키마다 목적에 맞는 `SameSite`를 둬 CSRF 같은 공격 노출을 줄인다. | 자동 시험 | B | 시험: apps/web/src/_pages/transfer-offer/model/offer-flow.test.mjs, apps/web/src/_pages/transfer-offer/ui/live-wiring.test… |
| v5.0.0-3.3.3 | — | L2 | 다른 호스트와 공유하도록 설계한 쿠키가 아니면 이름에 `__Host-` 접두사를 쓴다. | 자동 시험 | B | 시험: apps/scanner/test/key-store.test.ts |
| v5.0.0-3.3.4 | — | L2 | 스크립트가 읽을 필요 없는 쿠키(세션 토큰 등)는 `HttpOnly`이고 그 값은 `Set-Cookie`로만 보낸다. | 자동 시험 | B | 시험: apps/scanner/test/key-store.test.ts |
| v5.0.0-3.4.1 | — | L1 | 모든 응답에 HSTS를 둔다(최대 기간 1년 이상, L2부터 하위 도메인 포함). | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-3.4.2 | — | L1 | CORS `Access-Control-Allow-Origin`은 고정 값으로 두거나 요청의 `Origin`을 신뢰 출처 허용 목록과 대조해 정하고, `*`을… | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-3.4.3 | — | L2 | HTTP 응답에 CSP를 둬 브라우저가 신뢰한 콘텐츠·자원만 싣고 실행하게 하고, 최소한 `object-src 'none'`·`base-uri 'none'`과… | 자동 시험 | B | 시험: apps/web/server/csp-hash-server.test.mjs, apps/web/server/static-asset-headers.test.mjs 외 6곳 |
| v5.0.0-3.4.4 | — | L2 | 모든 응답에 `X-Content-Type-Options: nosniff`를 둔다. | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-3.4.5 | — | L2 | 리퍼러 정책을 둬 URL 경로·쿼리 같은 기술적 민감 데이터가 `Referer` 헤더로 제3자 서비스에 새지 않게 한다. | 자동 시험 | B | 시험: apps/web/src/shared/lib/staff-fragment.test.mjs, apps/web/src/widgets/app-shell/model/search-quality.test.mjs |
| v5.0.0-3.4.6 | — | L2 | 모든 HTTP 응답에 CSP `frame-ancestors`를 둬 기본적으로 끼워 넣을 수 없게 하고, 필요한 자원만 끼워 넣기를… | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs, packages/config/headers/headers.test.mjs |
| v5.0.0-3.5.1 | — | L1 | CORS 사전 요청에 기대지 않는다면 민감 기능 요청이 애플리케이션에서 왔는지 확인한다(위조 방지 토큰, safelisted가 아닌 헤더 요구 등). | 자동 시험 | B | 시험: packages/platform/test/scanner-auth-f055.test.ts, services/identity-svc/test/scanner-authorization-http.test.ts 외 4곳 |
| v5.0.0-3.5.2 | — | L1 | CORS 사전 요청에 기댄다면 사전 요청을 일으키지 않는 요청으로 그 기능을 부를 수 없게 한다(`Origin`·`Content-Type` 확인 등). | 자동 시험 | B | 시험: services/identity-svc/test/scanner-authorization-http.test.ts, services/ticket-svc/test/scanner-origin.test.ts 외 1곳 |
| v5.0.0-3.5.3 | — | L1 | 민감 기능은 GET·HEAD·OPTIONS 같은 안전 메서드가 아닌 POST·PUT·PATCH·DELETE 같은 메서드로 부르거나, `Sec-Fetch-*`… | 자동 시험 | B | 시험: tools/ci/gateway-routes.test.mjs |
| v5.0.0-3.5.4 | — | L2 | 서로 다른 애플리케이션을 다른 호스트 이름에 둬 동일 출처 정책의 제한을 쓴다. | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-3.5.5 | — | L2 | `postMessage`로 받은 메시지는 출처를 믿을 수 없거나 형식이 틀리면 버린다. | 자동 시험 | B | 시험: apps/scanner/test/scan-worker.test.ts, apps/scanner/test/sw-update.test.ts |
| v5.0.0-3.7.1 | — | L2 | 지원이 끝났거나 안전하지 않은 클라이언트 기술(플러그인, Flash 등)을 쓰지 않는다. | 자동 시험 | B | 시험: apps/scanner/test/security.test.ts |
| v5.0.0-3.7.2 | — | L2 | 애플리케이션이 통제하지 않는 다른 호스트로 자동 이동시킬 때는 허용 목록에 있는 곳으로만 보낸다. | 자동 시험 | B | 시험: apps/scanner/test/security.test.ts |
| v5.0.0-6.1.1 | — | L1 | 레이트 리밋·자동화 방지·적응형 대응 같은 통제가 크리덴셜 스터핑과 비밀번호 무차별 대입을 어떻게 막는지 문서에 정한다. 통제를 어떻게 설정하는지와 악의적 계정… | 자동 시험 | B | 시험: services/identity-svc/test/admin-login.test.ts, services/identity-svc/test/device-approval.test.ts |
| v5.0.0-6.1.2 | — | L2 | 비밀번호로 쓸 수 없는 서비스 관련 단어 목록을 문서화한다. | 해당 없음 | B | 해당 없음: 현장 스태프와 스캐너에는 비밀번호·PIN이 없다(ADR-0030) |
| v5.0.0-6.1.3 | — | L2 | 인증 경로가 여럿이면 모든 경로와, 모든 경로에 일관되게 적용할 보안 통제·인증 강도를 함께 문서화한다. | 자동 시험 | B | 시험: services/identity-svc/test/device-approval.test.ts |
| v5.0.0-6.3.1 | — | L1 | 명세서에 정의된 크리덴셜 스터핑 및 무차별 대입 방어 통제를 시스템에 구현한다. | 자동 시험 | B | 시험: services/identity-svc/test-int/admin-login.int.test.ts, services/identity-svc/test/admin-invitation-acceptance-http… |
| v5.0.0-6.3.2 | — | L1 | 기본 계정(root, admin 등)이 없거나 비활성화되어 있다. | 자동 시험 | B | 시험: services/identity-svc/test/device-approval.test.ts |
| v5.0.0-6.3.3 | — | L2 | 애플리케이션 접근에는 다중 요소 인증이나 단일 요소 인증의 조합을 요구하고(L3는 피싱에 강하고 사용자 동작을 요구하는 하드웨어 요소 포함), 이를 완화하려면… | 자동 시험 | B | 시험: services/identity-svc/test-int/partner-account-security.int.test.ts, services/identity-svc/test/admin-invitation-acc… |
| v5.0.0-6.3.4 | — | L2 | 인증 경로가 여럿이면 문서에 없는 경로가 없게 하고, 모든 경로에 같은 보안 통제와 인증 강도를 일관되게 적용한다. | 자동 시험 | B | 시험: services/identity-svc/test/device-approval.test.ts, services/ticket-svc/test/scanner-gate-http.test.ts |
| v5.0.0-6.5.1 | — | L2 | 조회용 비밀값, 대역 외 인증 요청·코드, TOTP는 한 번만 성공적으로 쓸 수 있다. | 자동 시험 | B | 시험: services/identity-svc/test-int/admin-unlock.int.test.ts, services/identity-svc/test/admin-totp.test.ts 외 2곳 |
| v5.0.0-6.5.2 | — | L2 | 엔트로피가 112비트 미만인 조회용 비밀값은 백엔드에 저장할 때 32비트 난수 솔트를 넣은 승인된 비밀번호 저장용 해시로 저장하고, 112비트 이상이면 일반… | 해당 없음 | B | 해당 없음: 조회용 비밀값(복구 코드)이 없다. 112비트 이상인 초대 토큰(256비트)은 SHA-256으로 저장하고, 확인 코드·부스 코드는 수명 10분 이하의 대역 외 코드라 6.5.4·6.5.5로 다룬다 |
| v5.0.0-6.5.3 | — | L2 | 조회용 비밀값, 대역 외 인증 코드, TOTP 시드는 CSPRNG로 만든다. | 자동 시험 | B | 시험: services/identity-svc/test/device-approval.test.ts, services/identity-svc/test/partner-staff-invitations.test.ts |
| v5.0.0-6.5.4 | — | L2 | 조회용 비밀값과 대역 외 인증 코드는 20비트 이상의 엔트로피를 갖는다. | 자동 시험 | B | 시험: services/identity-svc/test/device-approval.test.ts |
| v5.0.0-6.5.5 | — | L2 | 대역 외 인증 요청·코드·토큰과 TOTP에 수명을 정하고, 대역 외 요청은 최대 10분, TOTP는 최대 30초로 한다. | 자동 시험 | B | 시험: services/identity-svc/test/admin-totp.test.ts, services/identity-svc/test/device-approval.test.ts 외 1곳 |
| v5.0.0-6.6.1 | — | L2 | 전화·SMS로 일회용 코드를 보내는 인증은 미리 검증한 번호에만, 더 강한 수단과 함께, 보안 위험을 알리며 제공하고, L3에서는 제공하지 않는다. | 해당 없음 | B | 해당 없음: PEAKET은 전화·SMS OTP를 인증 수단으로 쓰지 않는다. 부스의 휴대폰 본인확인은 본인확인기관 서비스로 신원 대조에만 쓴다 |
| v5.0.0-6.6.2 | — | L2 | 대역 외 인증 요청·코드·토큰은 만들어진 원래 인증 요청에 묶이고 앞뒤 다른 요청에 쓸 수 없다. | 자동 시험 | B | 시험: services/identity-svc/test/device-approval.test.ts |
| v5.0.0-6.6.3 | — | L2 | 코드 기반 대역 외 인증은 레이트 리밋으로 무차별 대입을 막는다(64비트 이상 코드도 고려). | 자동 시험 | B | 시험: services/identity-svc/test/device-approval.test.ts |
| v5.0.0-7.1.1 | — | L2 | 세션 유휴 만료와 절대 만료를 다른 통제와 함께 봐도 적절하게 정해 문서화하고, NIST SP 800-63B 재인증 기준과 다른 점의 근거를 적는다. | 자동 시험 | B | 시험: services/identity-svc/test/scanner-token-signer.test.ts |
| v5.0.0-7.1.2 | — | L2 | 계정당 동시 세션 수와 한도 도달 때의 동작을 문서화한다. | 자동 시험 | B | 시험: services/identity-svc/test/device-approval.test.ts, services/identity-svc/test/device-sessions.test.ts |
| v5.0.0-7.1.3 | — | L2 | SSO 같은 연합 인증 환경에서 사용자 세션을 만들고 관리하는 모든 시스템과, 세션 수명·종료·재인증 조건을 서로 맞추는 통제를 문서화한다. | 자동 시험 | B | 시험: services/identity-svc/test-int/device-approval.int.test.ts |
| v5.0.0-7.2.1 | — | L1 | 세션 토큰 검증을 신뢰할 수 있는 백엔드에서 한다. | 자동 시험 | B | 시험: packages/platform/test/scanner-auth-f055.test.ts |
| v5.0.0-7.2.2 | — | L1 | 세션은 동적으로 만든 토큰으로 관리하고 고정 API 키를 쓰지 않는다. | 자동 시험 | B | 시험: services/identity-svc/test/device-approval.test.ts |
| v5.0.0-7.2.3 | — | L1 | 사용자 세션에 참조 토큰을 쓰면 CSPRNG로 만든 엔트로피 128비트 이상의 고유한 값으로 한다. | 자동 시험 | B | 시험: services/identity-svc/test/device-approval.test.ts |
| v5.0.0-7.2.4 | — | L1 | 인증·재인증 때 새 세션 토큰을 만들고 이전 토큰을 끝낸다. | 자동 시험 | B | 시험: services/identity-svc/test-int/admin-token-refresh.int.test.ts, services/identity-svc/test/admin-token-refresh-http… |
| v5.0.0-7.3.1 | — | L2 | 위험 분석과 문서화한 보안 결정에 따라 유휴 만료를 두어 재인증을 요구한다. | 자동 시험 | B | 시험: services/identity-svc/test/admin-token-refresh-http.test.ts, services/identity-svc/test/check-scanner-session.test.t… |
| v5.0.0-7.3.2 | — | L2 | 위험 분석과 문서화한 보안 결정에 따라 절대 만료를 두어 재인증을 요구한다. | 자동 시험 | B | 시험: services/identity-svc/test/scanner-token-signer.test.ts |
| v5.0.0-7.4.1 | — | L1 | 로그아웃·만료로 세션이 끝나면 그 세션을 더 쓰지 못하게 하고, 참조 토큰·상태 저장 세션은 백엔드에서 무효화하며 자체 완결형 토큰은 종료 목록 등으로 거부한다. | 자동 시험 | B | 시험: services/identity-svc/test-int/device-sessions.int.test.ts, services/identity-svc/test-int/fan-account.int.test.ts… |
| v5.0.0-7.4.2 | — | L1 | 계정이 정지·삭제되면 그 계정의 모든 활성 세션을 끝낸다. | 자동 시험 | B | 시험: services/identity-svc/test-int/device-approval.int.test.ts, services/identity-svc/test-int/main-withdrawal.int.test… |
| v5.0.0-7.4.3 | — | L2 | 인증 요소를 바꾸거나 지운 뒤 다른 세션을 모두 끝낼 수 있게 한다. | 자동 시험 | B | 시험: services/identity-svc/test-int/device-sessions.int.test.ts, services/identity-svc/test-int/link-proposal.int.test.ts… |
| v5.0.0-7.4.4 | — | L2 | 로그인이 필요한 모든 화면에서 로그아웃 기능이 잘 보이고 쉽게 닿게 한다. | 자동 시험 | B | 시험: apps/scanner/test/uploader.test.ts |
| v5.0.0-7.4.5 | — | L2 | 관리자가 사용자별·전체 활성 세션을 끝낼 수 있다. | 자동 시험 | B | 시험: services/identity-svc/test-int/admin-session-termination.int.test.ts… |
| v5.0.0-7.5.1 | — | L2 | 인증에 영향을 주는 민감 계정 정보를 바꾸기 전에 전체 재인증을 요구한다. | 자동 시험 | B | 시험: services/identity-svc/test-int/partner-account-security.int.test.ts, services/identity-svc/test/ops-account-security… |
| v5.0.0-7.5.2 | — | L2 | 사용자가 지금 활성인 세션을 보고, 인증 요소 하나 이상으로 다시 인증한 뒤 일부나 전부를 끝낼 수 있게 한다. | 자동 시험 | B | 시험: apps/web/src/_pages/settings/model/state.test.mjs, apps/web/src/features/device-sessions/flow.test.mjs 외 10곳 |
| v5.0.0-7.6.1 | — | L2 | 신뢰 당사자와 IdP 사이의 세션 수명·종료가 문서대로 동작하고, IdP 인증 간격이 최대 시간에 이를 때처럼 필요하면 재인증을 요구한다. | 자동 시험 | B | 시험: services/identity-svc/test/refresh-cases.ts, services/identity-svc/test/scanner-token-signer.test.ts |
| v5.0.0-7.6.2 | — | L2 | 사용자 동의나 명시적 동작 없이 세션을 만들지 않는다. | 자동 시험 | B | 시험: apps/web/src/features/staff-approval/flow.test.mjs |
| v5.0.0-8.1.1 | — | L1 | 인가 문서에 호출자 권한과 자원 속성에 따라 기능 수준·데이터 수준 접근을 제한하는 규칙을 정한다. | 자동 시험 | B | 시험: services/ticket-svc/test/contract-roles.test.ts |
| v5.0.0-8.1.2 | — | L2 | 인가 문서에 호출자 권한과 자원 속성(상태 등)에 따라 필드 수준 읽기·쓰기 접근을 제한하는 규칙을 정한다. | 자동 시험 | B | 시험: services/identity-svc/test/partner-staff-invitations.test.ts, services/ticket-svc/test/partner-gate-http.test.ts |
| v5.0.0-8.2.1 | — | L1 | 기능 접근을 명시적 권한이 있는 호출자로 제한한다. | 자동 시험 | B | 시험: packages/platform/test/auth-guard.test.ts, packages/platform/test/bulkhead-auth.test.ts 외 38곳 |
| v5.0.0-8.2.2 | — | L1 | 데이터 접근을 그 데이터 항목에 명시적 권한이 있는 호출자로 제한해 IDOR·BOLA를 막는다. | 자동 시험 | B | 시험: services/core-svc/test-int/fraud-appeal-notice.int.test.ts, services/core-svc/test-int/idempotency-rls.int.test.ts… |
| v5.0.0-8.2.3 | — | L2 | 필드 수준 접근을 그 필드에 명시적 권한이 있는 호출자로 제한해 BOPLA를 막는다. | 자동 시험 | B | 시험: services/identity-svc/test/partner-staff-invitations.test.ts, services/ticket-svc/test/partner-gate-http.test.ts |
| v5.0.0-8.3.1 | — | L1 | 인가 규칙을 신뢰할 수 있는 서비스 계층에서 강제하고 클라이언트 쪽 제어에 기대지 않는다. | 자동 시험 | B | 시험: services/ticket-svc/test/scanner-gate-regression.test.ts, services/ticket-svc/test/transfer-reclaim-grpc.test.ts |
| v5.0.0-8.4.1 | — | L2 | 다중 테넌트 애플리케이션은 테넌트 사이 통제로 호출자의 작업이 상호작용 권한이 없는 테넌트에 영향을 주지 않게 한다. | 자동 시험 | B | 시험: services/ticket-svc/test/partner-gate-http.test.ts, services/ticket-svc/test/scanner-shift.test.ts |
| v5.0.0-9.1.1 | — | L1 | 자체 완결형 토큰은 서명이나 MAC을 검증한 뒤에만 내용을 받아들인다. | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-9.1.2 | — | L1 | 자체 완결형 토큰의 생성·검증에는 맥락별 허용 목록의 알고리즘만 쓰고(`none` 제외, 되도록 대칭·비대칭 중 한쪽만), 둘 다 써야 하면 키 혼동을 막는… | 자동 시험 | B | 시험: packages/platform/test/token-verify.test.ts |
| v5.0.0-9.1.3 | — | L1 | 검증 키는 미리 정한 신뢰 출처에서만 얻고 `jku`·`x5u`·`jwk` 헤더를 허용 목록으로 검증한다. | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-9.2.1 | — | L1 | 유효 기간이 있으면 검증 시각이 그 안일 때만 받는다(`nbf`·`exp`). | 자동 시험 | B | 시험: apps/scanner/test/key-store.test.ts |
| v5.0.0-9.2.2 | — | L2 | 토큰 종류와 목적이 맞는지 확인한 뒤 받는다. | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-9.2.3 | — | L2 | 그 서비스를 위한 토큰(`aud`)만 받는다. | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-9.2.4 | — | L2 | 같은 개인 키로 여러 대상에 토큰을 발급하면 대상을 고유하게 나타내는 대상 제한을 넣고, 대상 식별자를 동적으로 정하면 발급자가 그 대상을 검증해 대상 사칭을… | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-10.1.1 | — | L2 | 토큰은 꼭 필요한 구성요소에만 보낸다. | 자동 시험 | B | 시험: services/identity-svc/test/scanner-sessions-self.test.ts |
| v5.0.0-10.1.2 | — | L2 | 클라이언트는 같은 사용자 에이전트 세션에서 시작한 바로 그 인가 흐름의 값(인가 코드·ID 토큰)만 받고, 이를 위해… | 자동 시험 | B | 시험: services/identity-svc/test/device-approval.test.ts |
| v5.0.0-10.2.1 | — | L2 | 코드 흐름을 쓰면 PKCE나 `state`로 CSRF를 막는다. | 해당 없음 | B | 해당 없음: 스캐너 로그인은 인가 코드 흐름이 아니라 기기 승인 흐름이다(브라우저를 다른 주소로 보내는 리디렉션이 없다) |
| v5.0.0-10.2.2 | — | L2 | 인가 서버가 여럿이면 혼동 공격을 막는다. | 해당 없음 | B | 해당 없음: 스캐너 클라이언트의 인가 서버는 `identity-svc` 하나다 |
| v5.0.0-10.3.1 | — | L2 | 자원 서버는 그 서비스를 위한 액세스 토큰(`aud`)만 받는다. | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-10.3.2 | — | L2 | 자원 서버는 토큰의 위임 인가 클레임(`sub`·`scope` 등)으로 판정한다. | 자동 시험 | B | 시험: packages/platform/test/scanner-auth.test.ts |
| v5.0.0-10.3.3 | — | L2 | 사용자를 식별할 때 다른 사용자에게 다시 배정될 수 없는 클레임(`iss`와 `sub`)을 쓴다. | 자동 시험 | B | 시험: services/identity-svc/test/scanner-token-signer.test.ts |
| v5.0.0-10.3.4 | — | L2 | 특정 인증 강도·방법·최근성이 필요하면 토큰이 그 조건을 만족하는지 확인한다. | 해당 없음 | B | 해당 없음: 스캐너 경로에는 인증 강도·최근성 조건을 두지 않는다 |
| v5.0.0-10.4.1 | — | L1 | 인가 서버는 클라이언트별로 미리 등록한 리디렉션 URI만 정확히 비교해 허용한다. | 해당 없음 | B | 해당 없음: 기기 승인 흐름에는 리디렉션 URI가 없다. 승인 화면 주소는 PEAKET의 고정 경로다 |
| v5.0.0-10.4.2 | — | L1 | 인가 코드는 토큰 요청에 한 번만 쓰고, 다시 쓰면 거부하고 관련 토큰을 폐기한다. | 해당 없음 | B | 해당 없음: 인가 코드를 쓰지 않는다. 기기 승인 코드도 한 번 토큰으로 바꾸면 지운다(6.5.1) |
| v5.0.0-10.4.3 | — | L1 | 인가 코드는 수명이 짧다(L2는 최대 10분). | 해당 없음 | B | 해당 없음: 인가 코드를 쓰지 않는다. 기기 승인 코드의 수명은 5분이다 |
| v5.0.0-10.4.4 | — | L1 | 인가 서버는 클라이언트에 필요한 grant만 허용하고 implicit·password grant는 쓰지 않는다. | 자동 시험 | B | 시험: services/identity-svc/test/scanner-authorization-http.test.ts |
| v5.0.0-10.4.5 | — | L1 | 공개 클라이언트의 리프레시 토큰 재사용 공격을 막는다. | 해당 없음 | B | 해당 없음: 스캐너에는 리프레시 토큰이 없다. 만료되면 다시 승인한다 |
| v5.0.0-10.4.6 | — | L2 | 코드 흐름이면 PKCE를 요구하고 `plain`을 받지 않는다. | 해당 없음 | B | 해당 없음: 코드 흐름을 쓰지 않는다 |
| v5.0.0-10.4.7 | — | L2 | 인증 없는 동적 클라이언트 등록을 지원하면 악성 클라이언트 위험을 줄인다. | 해당 없음 | B | 해당 없음: 동적 클라이언트 등록이 없다. 기기는 operator가 등록한다 |
| v5.0.0-10.4.8 | — | L2 | 리프레시 토큰에 절대 만료가 있다. | 해당 없음 | B | 해당 없음: 리프레시 토큰이 없다 |
| v5.0.0-10.4.9 | — | L2 | 권한 있는 사용자가 리프레시 토큰과 참조 액세스 토큰을 폐기할 수 있다. | 자동 시험 | B | 시험: services/identity-svc/test-int/scanner-sessions-self.int.test.ts, services/identity-svc/test/scanner-sessions-self.t… |
| v5.0.0-10.4.10 | — | L2 | 기밀 클라이언트는 토큰 요청 같은 백채널 요청에서 인증한다. | 자동 시험 | B | 시험: services/identity-svc/test/scanner-authorization-http.test.ts |
| v5.0.0-10.4.11 | — | L2 | 인가 서버는 클라이언트에 필요한 scope만 준다. | 자동 시험 | B | 시험: services/identity-svc/test/scanner-token-signer.test.ts |
| v5.0.0-11.1.1 | — | L2 | NIST SP 800-57 같은 키 관리 표준을 따르는 키 관리 정책과 키 수명 주기를 문서로 두고, 키를 필요 이상의 주체와 공유하지 않는다(공유 비밀은 두… | 자동 시험 | B | 시험: deploy/workloads/test/workloads.test.mjs |
| v5.0.0-11.1.2 | — | L2 | 애플리케이션이 쓰는 모든 암호 키·알고리즘·인증서의 암호 목록을 만들어 정기적으로 갱신하고, 키마다 쓸 수 있는 곳과 없는 곳, 보호할 수 있는 데이터와 없는… | 자동 시험 | B | 시험: services/identity-svc/test/key-inventory.test.ts, services/ticket-svc/test/key-inventory.test.ts |
| v5.0.0-11.2.1 | — | L2 | 업계에서 검증된 암호 구현(라이브러리, 하드웨어 가속 구현)을 쓴다. | 자동 시험 | B | 시험: apps/scanner/test/security.test.ts |
| v5.0.0-11.2.2 | — | L2 | 난수·인증 암호화·MAC·해시 알고리즘, 키 길이, 라운드, 암호와 운용 모드를 언제든 바꿀 수 있고 키·비밀번호 교체와 데이터 재암호화도 할 수 있게… | 자동 시험 | B | 시험: apps/scanner/test/qr-v1.test.ts |
| v5.0.0-11.2.3 | — | L2 | 모든 암호 기본 요소가 최소 128비트 보안 강도를 갖는다. | 자동 시험 | B | 시험: apps/scanner/test/security.test.ts |
| v5.0.0-11.3.1 | — | L1 | ECB 같은 안전하지 않은 블록 모드와 PKCS#1 v1.5 같은 약한 패딩을 쓰지 않는다. | 해당 없음 | B | 해당 없음: 이 기능은 데이터를 암호화하지 않고 서명과 TLS(통신을 암호화하는 표준)만 쓴다. 저장 암호화는 공통으로 다룬다(data-classification) |
| v5.0.0-11.3.2 | — | L1 | AES-GCM처럼 승인된 암호와 운용 모드만 쓴다. | 해당 없음 | B | 해당 없음: 11.3.1과 같다 |
| v5.0.0-11.3.3 | — | L2 | 암호화한 데이터를 인증 암호화(또는 승인된 암호와 MAC의 조합)로 무단 변경에서 보호한다. | 해당 없음 | B | 해당 없음: 11.3.1과 같다 |
| v5.0.0-11.4.1 | — | L1 | 서명·HMAC·KDF·난수 생성 등 일반 암호 용도에는 승인된 해시 함수만 쓰고 MD5 같은 금지 함수는 쓰지 않는다. | 자동 시험 | B | 시험: apps/scanner/test/security.test.ts |
| v5.0.0-11.4.2 | — | L2 | 비밀번호는 현재 권고 파라미터를 적용한 승인된 비밀번호 해시 함수로 저장한다. | 해당 없음 | B | 해당 없음: 이 기능에는 비밀번호가 없다 |
| v5.0.0-11.4.3 | — | L2 | 서명·데이터 인증·무결성에 쓰는 해시는 충돌 저항성과 알맞은 출력 길이를 갖추고, 출력은 충돌 저항이 필요하면 256비트 이상, 제2 역상 저항만 필요하면… | 자동 시험 | B | 시험: apps/scanner/test/security.test.ts |
| v5.0.0-11.4.4 | — | L2 | 비밀번호에서 비밀 키를 만들 때 키 스트레칭 파라미터가 있는 승인된 KDF를 쓰고, 그 파라미터는 무차별 대입으로 키가 뚫리지 않게 보안과 성능을 맞춰 정한다. | 해당 없음 | B | 해당 없음: 비밀번호에서 키를 만들지 않는다 |
| v5.0.0-11.5.1 | — | L2 | 추측되면 안 되는 모든 난수와 문자열은 CSPRNG로 만들고 128비트 이상의 엔트로피를 갖는다(UUID는 이 조건을 만족하지 않는다). | 자동 시험 | B | 시험: services/identity-svc/test/partner-staff-invitations.test.ts |
| v5.0.0-11.6.1 | — | L2 | 키 생성·시드 생성과 디지털 서명 생성·검증에는 승인된 알고리즘과 운용 모드만 쓰고, 알려진 공격에 약한 키(페르마 인수분해에 약한 RSA 키 등)를 만들지… | 자동 시험 | B | 시험: apps/scanner/test/judge.test.ts, apps/scanner/test/security.test.ts |
| v5.0.0-12.1.1 | — | L1 | TLS 1.2와 1.3처럼 권장되는 최신 버전만 켜고 가장 최신 버전을 우선한다. | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-12.1.2 | — | L2 | 권장 암호 스위트만 켜고 가장 강한 스위트를 우선하며, L3는 순방향 비밀성을 주는 스위트만 지원한다. | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-12.1.3 | — | L2 | mTLS 클라이언트 인증서가 신뢰된 것인지 확인한 뒤에만 그 신원으로 인증·인가한다. | 해당 없음 | B | 해당 없음: 기본안(기기 키와 DPoP)은 클라이언트 인증서로 인증하지 않는다. DPoP 키가 등록된 기기 키인지와 기기 상태(ACTIVE)는 10.3.5와 7.2.1이 판정한다(추천 적용 2026-10-28… |
| v5.0.0-12.2.1 | — | L1 | 클라이언트와 외부에 노출된 HTTP 서비스 사이의 모든 연결에 TLS를 쓰고, 안전하지 않거나 암호화되지 않은 통신으로 돌아가지 않는다. | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-12.2.2 | — | L1 | 외부에 노출된 서비스는 공인 TLS 인증서를 쓴다. | 다른 단계 | B | 구간 5(인프라 구축) · 위와 같다(gw-scanner) |
| v5.0.0-12.3.1 | — | L2 | 애플리케이션에 들어오고 나가는 모든 연결(모니터링·관리 도구, 원격 접속, 미들웨어, DB, 파트너 시스템, 외부 API 등)에 TLS 같은 암호화 프로토콜을… | 자동 시험 | B | 시험: packages/platform/test/msk-iam.test.ts, packages/platform/test/redis.test.ts |
| v5.0.0-12.3.2 | — | L2 | TLS 클라이언트가 서버 인증서를 검증한 뒤 통신한다. | 자동 시험 | B | 시험: packages/platform/test-int/schema-registry.int.test.ts |
| v5.0.0-12.3.3 | — | L2 | 애플리케이션 안 내부 HTTP 서비스 사이의 모든 연결에 TLS 같은 전송 암호화를 쓰고, 안전하지 않거나 암호화되지 않은 통신으로 돌아가지 않는다. | 자동 시험 | B | 시험: deploy/platform/mesh/test/mesh-policies.test.mjs |
| v5.0.0-12.3.4 | — | L2 | 내부 서비스 사이 TLS는 신뢰한 인증서를 쓰고, 내부 발급·자체 서명 인증서를 쓰면 받는 서비스가 지정한 내부 CA와 지정한 자체 서명 인증서만 신뢰하게 한다. | 자동 시험 | B | 시험: deploy/platform/mesh/test/mesh-policies.test.mjs |
| v5.0.0-13.1.1 | — | L2 | 애플리케이션의 통신 필요(의존하는 외부 서비스, 사용자가 외부 위치를 줄 수 있는 경우 포함)를 모두 문서화한다. | 자동 시험 | B | 시험: deploy/platform/mesh/test/mesh-policies.test.mjs |
| v5.0.0-13.2.1 | — | L2 | 표준 사용자 세션을 쓰지 않는 백엔드 구성 요소 사이 통신을 개별 서비스 계정·단기 토큰·인증서로 인증하고, 바뀌지 않는 비밀번호·API 키를 쓰지 않는다. | 자동 시험 | B | 시험: deploy/platform/mesh/test/mesh-policies.test.mjs |
| v5.0.0-13.2.2 | — | L2 | 백엔드 통신을 최소 권한 계정으로 한다. | 자동 시험 | B | 시험: services/ticket-svc/test-int/app-role-grants.int.test.ts, services/ticket-svc/test-int/entry-record-retention.int.te… |
| v5.0.0-13.2.3 | — | L2 | 서비스 인증에 기본 자격 증명을 쓰지 않는다. | 자동 시험 | B | 시험: tools/ci/ops-data-path.test.mjs, tools/ci/staging-infra.test.mjs |
| v5.0.0-13.2.4 | — | L2 | 애플리케이션이 통신할 수 있는 외부 자원의 허용 목록을 정의한다. | 미검증 | A | 배포 단계 · 시험은 공용 차트의 규칙을 본다. identity-svc와 ticket-svc의 배포 값에는 나가는 통신 목록이 없어 규칙이 걸리지 않는다 (이름을 단 시험도 있다) |
| v5.0.0-13.2.5 | — | L2 | 서버가 요청을 보내거나 자원을 불러올 수 있는 대상의 허용 목록을 설정한다. | 미검증 | A | 배포 단계 · 위와 같다 (이름을 단 시험도 있다) |
| v5.0.0-13.3.1 | — | L2 | 키 보관소 같은 비밀 관리 도구로 백엔드 비밀을 안전하게 만들고 저장·접근 통제·폐기하며, 소스 코드와 빌드 산출물에 비밀을 넣지 않고, L3는 HSM 같은… | 자동 시험 | B | 시험: deploy/workloads/test/workloads.test.mjs |
| v5.0.0-13.3.2 | — | L2 | 비밀 자산 접근은 최소 권한 원칙을 따른다. | 자동 시험 | B | 시험: deploy/workloads/test/workloads.test.mjs |
| v5.0.0-13.4.1 | — | L1 | 배포물에 `.git`·`.svn` 같은 소스 관리 메타데이터가 없거나, 있어도 외부와 애플리케이션 모두 접근할 수 없다. | 자동 시험 | B | 시험: tools/ci/image-smoke.test.mjs |
| v5.0.0-13.4.2 | — | L2 | 운영 환경의 모든 구성요소에서 디버그 모드를 끈다. | 자동 시험 | B | 시험: apps/scanner/test/config.test.ts |
| v5.0.0-13.4.3 | — | L2 | 의도한 경우가 아니면 웹 서버가 디렉터리 목록을 보여 주지 않는다. | 자동 시험 | B | 시험: deploy/workloads/test/workloads.test.mjs |
| v5.0.0-13.4.4 | — | L2 | 운영 환경에서 HTTP TRACE 메서드를 지원하지 않는다. | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-13.4.5 | — | L2 | 내부 API 문서와 모니터링 엔드포인트는 의도한 경우가 아니면 노출하지 않는다. | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-14.1.1 | — | L2 | 애플리케이션이 만들고 처리하는 민감 데이터를 Base64·JWT 본문처럼 인코딩만 된 것까지 모두 찾아, 따라야 할 데이터 보호·개인정보 법규와 표준을 반영한… | 사람 확인 | B | 출시 전 검토 · 위와 같다 |
| v5.0.0-14.1.2 | — | L2 | 보호 등급마다 암호화, 무결성 검증, 보존, 로그 기록 방식과 로그 속 민감 데이터 접근 통제, DB 수준 암호화, 개인정보 보호 기술 같은 보호 요구사항을… | 자동 시험 | B | 시험: services/ops-svc/test/fraud-graph-wiring.test.ts, services/ops-svc/test/security-documents.test.ts 외 2곳 |
| v5.0.0-14.2.1 | — | L1 | 민감 데이터는 HTTP 본문이나 헤더로만 서버에 보내고 URL·쿼리 문자열에 넣지 않는다. | 자동 시험 | B | 시험: services/identity-svc/test/fan-account-http.test.ts, services/identity-svc/test/fan-account.test.ts 외 1곳 |
| v5.0.0-14.2.2 | — | L2 | 민감 데이터가 로드밸런서·애플리케이션 캐시 같은 서버 구성요소에 캐시되지 않게 하거나 사용 뒤 안전하게 지운다. | 자동 시험 | B | 시험: services/ticket-svc/test-int/wallet-tickets.int.test.ts, services/ticket-svc/test/wallet-tickets-http.test.ts |
| v5.0.0-14.2.3 | — | L2 | 정의된 민감 데이터를 신뢰하지 않는 제3자(사용자 추적 도구 등)에게 보내지 않는다. | 자동 시험 | B | 시험: apps/scanner/test/security.test.ts |
| v5.0.0-14.2.4 | — | L2 | 보호 등급 문서에 정한 대로 암호화, 무결성 검증, 보존, 로그 기록 방식과 로그 속 민감 데이터 접근 통제, 개인정보 보호 기술을 구현한다. | 자동 시험 | B | 시험: services/ops-svc/test-int/access-log-retention.int.test.ts, services/ops-svc/test-int/audit-chain-mac.int.test.ts 외… |
| v5.0.0-14.3.1 | — | L1 | 클라이언트나 세션이 끝나면 브라우저 DOM 같은 클라이언트 저장소에서 인증 뒤 받은 데이터를 지우고, 서버에 연결되지 않을 때도 클라이언트가 스스로 지울 수… | 자동 시험 | B | 시험: apps/scanner/test/device-sync.test.ts, apps/scanner/test/package-store-contract.ts |
| v5.0.0-14.3.2 | — | L2 | 민감 데이터가 브라우저에 캐시되지 않게 `Cache-Control: no-store` 등 캐시 방지 헤더를 둔다. | 자동 시험 | B | 시험: apps/web/src/features/wallet-device-key/sw-rules.test.mjs, services/ticket-svc/test-int/wallet-tickets.int.test.ts… |
| v5.0.0-14.3.3 | — | L2 | 브라우저 저장소(localStorage, sessionStorage, IndexedDB, 쿠키)에 세션 토큰 말고는 민감 데이터를 두지 않는다. | 자동 시험 | B | 시험: apps/scanner/test/package-store-contract.ts |
| v5.0.0-15.1.1 | — | L1 | 취약한 서드파티 구성요소와 라이브러리 갱신의 위험 기반 조치 기한을 문서에 정한다. | 자동 시험 | B | 시험: tools/ci/audit-locks.test.mjs, tools/ci/vuln-deadline.test.mjs |
| v5.0.0-15.1.2 | — | L2 | 모든 서드파티 라이브러리의 목록(SBOM)을 유지하고, 미리 정한 믿을 수 있고 계속 관리되는 저장소에서 오는지 확인한다. | 자동 시험 | B | 시험: tools/ci/sbom-find.test.mjs |
| v5.0.0-15.1.3 | — | L2 | 시간이 오래 걸리거나 자원을 많이 쓰는 기능을 문서에 밝히고, 그 남용으로 가용성을 잃지 않는 방법과 응답 만들기가 호출자의 시간 초과보다 길어지지 않게 하는… | 자동 시험 | B | 시험: services/ticket-svc/test/scanner-package-limit.test.ts |
| v5.0.0-15.2.1 | — | L1 | 문서에 정한 갱신·조치 기한을 넘긴 구성요소가 없다. | 자동 시험 | B | 시험: tools/ci/audit-locks.test.mjs, tools/ci/min-versions.test.mjs |
| v5.0.0-15.2.2 | — | L2 | 시간이 오래 걸리거나 자원을 많이 쓰는 기능에 문서대로 가용성 방어를 구현한다. | 자동 시험 | B | 시험: services/ticket-svc/test/scanner-package-limit.test.ts |
| v5.0.0-15.2.3 | — | L2 | 운영 환경에는 필요한 기능만 두고 시험 코드·예제·개발 기능을 노출하지 않는다. | 자동 시험 | B | 시험: apps/scanner/test/config.test.ts |
| v5.0.0-15.3.1 | — | L1 | 데이터 객체에서 필요한 필드만 돌려준다. | 자동 시험 | B | 시험: services/ticket-svc/test-int/wallet-tickets.int.test.ts, services/ticket-svc/test/wallet-tickets-http.test.ts |
| v5.0.0-15.3.2 | — | L2 | 백엔드가 외부 URL을 부를 때 의도하지 않은 리디렉션을 따라가지 않는다. | 자동 시험 | B | 시험: packages/config/eslint/service-security.test.mjs |
| v5.0.0-15.3.3 | — | L2 | 컨트롤러·액션마다 허용 필드를 제한해 대량 할당 공격을 막는다. | 자동 시험 | B | 시험: services/ticket-svc/test/scanner-gate-regression.test.ts |
| v5.0.0-15.3.4 | — | L2 | 모든 프록시·미들웨어가 사용자의 원래 IP를 최종 사용자가 조작할 수 없는 신뢰 필드로 넘기고, 애플리케이션·웹 서버는 그 값을 로그와 레이트 리밋 같은 보안… | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-15.3.5 | — | L2 | 변수 타입을 확인하고 엄격한 동등·비교 연산을 써서 타입 혼동을 막는다. | 자동 시험 | B | 시험: apps/scanner/test/package-state.test.ts |
| v5.0.0-15.3.6 | — | L2 | 프로토타입 오염을 막도록 JavaScript를 작성한다(객체 리터럴 대신 `Set`·`Map` 등). | 자동 시험 | B | 시험: apps/scanner/test/security.test.ts |
| v5.0.0-15.3.7 | — | L2 | HTTP 파라미터 오염 공격을 막는다. | 자동 시험 | B | 시험: packages/platform/test/request-checks.test.ts |
| v5.0.0-16.1.1 | — | L2 | 기술 스택의 계층마다 어떤 이벤트를 어떤 형식으로 기록하는지, 로그를 어디에 두고 어디에 쓰는지, 접근을 어떻게 통제하는지, 얼마나 보관하는지를 적은 로그… | 자동 시험 | B | 시험: tools/ci/access-log-retention.test.mjs, tools/ci/analytics-access.test.mjs |
| v5.0.0-16.2.1 | — | L2 | 로그 항목에 언제, 어디서, 누가, 무엇을 같은 조사용 메타데이터를 넣는다. | 자동 시험 | B | 시험: apps/scanner/test/scan-flow.test.ts |
| v5.0.0-16.2.2 | — | L2 | 로그 구성요소의 시각을 동기화하고 UTC 또는 시간대 오프셋을 쓴다. | 자동 시험 | B | 시험: apps/scanner/test/scan-flow.test.ts |
| v5.0.0-16.2.3 | — | L2 | 로그 목록에 적힌 파일과 서비스로만 로그를 저장·전송한다. | 다른 단계 | B | 구간 5(인프라 구축) · 로그가 정한 저장소로만 가는지는 수집기와 저장소가 떠 있어야 본다 |
| v5.0.0-16.2.4 | — | L2 | 쓰고 있는 로그 처리기가 로그를 읽고 서로 연관 지을 수 있게 하고, 되도록 공통 로그 형식을 쓴다. | 자동 시험 | B | 시험: packages/platform/test-int/loki-labels.int.test.ts, packages/platform/test/request-log.test.ts 외 1곳 |
| v5.0.0-16.2.5 | — | L2 | 민감 데이터는 보호 등급에 따라 로그에 남긴다(자격 증명·결제 정보는 남기지 않고, 일부는 해시·마스킹). | 자동 시험 | B | 시험: services/ticket-svc/test-int/wallet-tickets.int.test.ts, services/ticket-svc/test/wallet-tickets-http.test.ts |
| v5.0.0-16.3.1 | — | L2 | 성공·실패를 포함한 모든 인증 작업을 기록하고, 인증 방식이나 쓴 인증 요소 같은 메타데이터도 남긴다. | 미검증 | B | 소유자 결정 · 스캐너 로그인 승인과 초대 수락을 접속기록에 남길지 정하지 않았다(CLEANUP-gate §5-3) (이름을 단 시험도 있다) |
| v5.0.0-16.3.2 | — | L2 | 실패한 인가 시도를 기록하고, L3는 민감 데이터 접근을 포함한 모든 인가 결정을 그 데이터는 빼고 기록한다. | 자동 시험 | B | 시험: packages/platform/test/scanner-auth-f055.test.ts |
| v5.0.0-16.3.3 | — | L2 | 문서화한 보안 이벤트와 보안 통제를 우회하려는 시도를 기록한다. | 자동 시험 | B | 시험: services/ticket-svc/test/scanner-gate.test.ts |
| v5.0.0-16.3.4 | — | L2 | 예상하지 못한 오류와 보안 통제 실패를 기록한다. | 자동 시험 | B | 시험: packages/platform/test/control-codec.test.ts, packages/platform/test/migrations.test.ts 외 4곳 |
| v5.0.0-16.4.1 | — | L2 | 모든 로그 구성요소가 로그 주입을 막도록 데이터를 인코딩한다. | 자동 시험 | B | 시험: packages/platform/test/request-log.test.ts |
| v5.0.0-16.4.2 | — | L2 | 로그를 권한 없는 접근과 수정에서 보호한다. | 자동 시험 | B | 시험: tools/ci/access-log-retention.test.mjs, tools/ci/observability-config.test.mjs |
| v5.0.0-16.4.3 | — | L2 | 로그를 분석·탐지·경보용으로 논리적으로 분리된 시스템에 안전하게 보낸다. | 자동 시험 | B | 시험: services/ops-svc/test-int/access-log-retention.int.test.ts, services/ops-svc/test/audit-admin-access.test.ts 외 1곳 |
| v5.0.0-16.5.1 | — | L2 | 예상하지 못한 오류나 보안상 민감한 오류에는 일반 메시지를 돌려주고 내부 정보를 드러내지 않는다. | 자동 시험 | B | 시험: apps/scanner/test/judge.test.ts |
| v5.0.0-16.5.2 | — | L2 | 외부 자원 접근이 실패해도 안전하게 동작한다. | 자동 시험 | B | 시험: apps/scanner/test/start-outcome.test.ts |
| v5.0.0-16.5.3 | — | L2 | 예외가 나도 안전하게 실패하고, 검증 오류가 있는데도 거래를 처리하는 fail-open을 막는다. | 자동 시험 | B | 시험: apps/scanner/test/scan-flow.test.ts |
| v5.0.0-3.6.1 | — | L3 | 외부에 둔 클라이언트 자산은 정적이고 버전이 붙은 자원을 SRI로 검증할 때만 쓰고, 안 되면 자원마다 보안 결정으로 문서에 남긴다. | 자동 시험 | B | 시험: apps/scanner/test/security.test.ts |
| v5.0.0-8.3.2 | — | L3 | 인가 판정의 근거 값이 바뀌면 바로 반영하고, 자체 완결형 토큰처럼 바로 반영할 수 없으면 완화 통제를 둔다. | 자동 시험 | B | 시험: packages/platform/test/scanner-auth-f055.test.ts |
| v5.0.0-10.3.5 | — | L3 | 자원 서버는 mTLS나 DPoP로 보낸 사람에 묶인 토큰만 받아 도난 토큰 사용을 막는다. | 자동 시험 | B | 시험: packages/platform/test/scanner-auth-f055.test.ts, packages/platform/test/scanner-auth.test.ts |
| v5.0.0-10.4.14 | — | L3 | 인가 서버는 보낸 사람에 묶인 액세스 토큰만 발급한다. | 자동 시험 | B | 시험: services/identity-svc/test/scanner-token-signer.test.ts |
| v5.0.0-15.4.2 | — | L3 | 자원 상태 확인과 그 상태에 따른 동작을 원자적으로 해서 확인 시점과 사용 시점의 경합(TOCTOU)을 막는다. | 자동 시험 | B | 시험: services/ticket-svc/test-int/fraud-lock-race.int.test.ts, services/ticket-svc/test/fraud-lock-expiry.test.ts 외 2곳 |

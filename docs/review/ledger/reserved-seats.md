# 완성 장부: reserved-seats

`tools/ci/ledger.mjs`가 정본에서 다시 쓴다. 손으로 고치지 않는다(상태·등급·사유는 `docs/review/ledger-notes.md`). 원천: `docs/features/reserved-seats.md`, `docs/security/asvs/reserved-seats.md`. 전체 개수와 이 도구의 한계는 `docs/review/ledger/README.md`에 있다.

| 등급 | 자동 시험 | ID만 | 측정 | 사람 확인 | 미검증 | 다른 단계 | 없앰 | 해당 없음 | 빈칸 | 합계 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| B | 28 | 25 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 53 |
| 합계 | 28 | 25 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 53 |

## docs/features/reserved-seats.md

| 항목 | 세부 | 제목 | 판정 기준 앞부분 | 상태 | 등급 | 근거 |
| --- | --- | --- | --- | --- | --- | --- |
| RS-T1 | — | 빈 좌석, 팬이 잡은 좌석, 입금을 기다리는 좌석, 팔린 좌석, 이미… | 빈 좌석, 팬이 잡은 좌석, 입금을 기다리는 좌석, 팔린 좌석, 이미 유보한 좌석, 배치에서 뺀 좌석을 유보한다 빈 좌석만 된다. 하나라도 섞이면 모두 안 되고… | 자동 시험 | B | 시험: apps/partner/src/_pages/reserved-seats/reserved-seats.test.mjs, services/purchase-svc/test/reserved-seat-bits-contra… |
| RS-T2 | — | 같은 좌석에 유보와 팬 홀드, 유보와 판매 예약, 유보 둘을 동시에… | 같은 좌석에 유보와 팬 홀드, 유보와 판매 예약, 유보 둘을 동시에 보낸다. 실제 PostgreSQL과 좌석 저장소로 여러 번 되풀이한다 언제나 하나만 이긴다… | 자동 시험 | B | 시험: services/purchase-svc/test-int/reserved-seats.int.test.ts, services/purchase-svc/test/reserved-seat-store-contract.t… |
| RS-T3 | — | 유보석을 푼다. 푼 순간 팬이 잡는다 | 유보석을 푼다. 푼 순간 팬이 잡는다 풀린 좌석만 비고 좌석 변경이 한 번 나간다. 남이 잡은 좌석은 끄지 않는다. 회차가 연기돼 원래 시작 시각이 지난 뒤에… | 자동 시험 | B | 시험: apps/partner/src/_pages/reserved-seats/reserved-seats.test.mjs, services/purchase-svc/test-int/reserved-seats.int.te… |
| RS-T4 | — | 도중에 멈춘다: 적은 뒤, 좌석 저장소에서 잡은 뒤, 판매 표에서 지운… | 도중에 멈춘다: 적은 뒤, 좌석 저장소에서 잡은 뒤, 판매 표에서 지운 뒤 실행기가 되돌리거나 마저 한다. 좌석이 두 번 팔리거나 영영 막히지 않는다 §3.2… | 자동 시험 | B | 시험: services/purchase-svc/test/reserved-seat-bits-contract.ts, services/purchase-svc/test/reserved-seat-store-contract.t… |
| RS-T5 | — | 판매를 열기 전에 유보하고 연다. 좌석 저장소를 비우고 다시 만든다 | 판매를 열기 전에 유보하고 연다. 좌석 저장소를 비우고 다시 만든다 두 경우 모두 유보석이 잡힌 채로 열린다. 1인 한도의 보유 수는 늘지 않는다 §3.2… | 자동 시험 | B | 시험: services/purchase-svc/test-int/reserved-seats.int.test.ts, services/purchase-svc/test/reserved-seats.test.ts |
| RS-T6 | — | 풀 시각이 된 좌석과 안 된 좌석, 초대권이 나간 좌석을 두고 정한… | 풀 시각이 된 좌석과 안 된 좌석, 초대권이 나간 좌석을 두고 정한 시각에 푼다. 두 번 부른다 된 좌석만 한 번 풀린다 §4, FR-076 | 자동 시험 | B | 시험: apps/partner/src/_pages/reserved-seats/reserved-seats.test.mjs, services/purchase-svc/test-int/reserved-seats.int.te… |
| RS-T7 | — | 매표소를 연다 | 매표소를 연다 '기획사 보유'와 '현장 판매용'만 풀려 매표소 목록에 나온다. 나머지는 매표소가 직접 잡으려 해도 거절된다 §2, FR-075, FR-076 | 자동 시험 | B | 시험: services/purchase-svc/test/reserved-seat-store-contract.ts, services/purchase-svc/test/reserved-seats.test.ts |
| RS-T8 | — | 등급의 유보석을 70%와 71%로 만든다 | 등급의 유보석을 70%와 71%로 만든다 일반 판매 비율이 30%와 29%로 보이고 뒤에만 경고가 있다 §3.4, FR-076 | 자동 시험 | B | 시험: apps/partner/src/_pages/reserved-seats/reserved-seats.test.mjs, services/purchase-svc/test/reserved-seat-catalog.tes… |
| RS-T9 | — | 유보석만 남기고 모두 판다. 하나를 푼다 | 유보석만 남기고 모두 판다. 하나를 푼다 매진이 됐다가 다시 판매 중이 된다 §7, FR-076 | 자동 시험 | B | 시험: services/purchase-svc/test-int/reserved-seats.int.test.ts |
| RS-T10 | — | 초대권을 발행한다. 티켓 서비스가 답하지 않을 때도 해 본다. 상한까지… | 초대권을 발행한다. 티켓 서비스가 답하지 않을 때도 해 본다. 상한까지 동시에 발행한다 좌석마다 표 하나. 답이 없으면 다시 해 하나만 생긴다. 상한을 넘지… | 자동 시험 | B | 시험: apps/partner/src/_pages/reserved-seats/reserved-seats.test.mjs, services/purchase-svc/test-int/reserved-seats.int.te… |
| RS-T11 | — | 매표 담당이 뽑고 확인한다. 다시 뽑아 본다. 현장 책임자가 다시… | 매표 담당이 뽑고 확인한다. 다시 뽑아 본다. 현장 책임자가 다시 뽑는다. 입장한 표도 넣는다 확인 뒤에는 책임자만 되고 앞 표는 무효다. 입장한 표는 안… | 자동 시험 | B | 시험: apps/scanner/test/client.test.ts, apps/scanner/test/invitation-desk.test.ts 외 4곳 |
| RS-T12 | — | 초대권을 스캐너에 찍는다. 거둔 표와 목록에 없는 표도 찍는다 | 초대권을 스캐너에 찍는다. 거둔 표와 목록에 없는 표도 찍는다 통과하고 '초대'라고 보인다. 거둔 표는 거절한다. 목록에 없으면 표시 없이 통과한다 §5.3… | 자동 시험 | B | 시험: apps/scanner/test/judge.test.ts, apps/scanner/test/package-state.test.ts 외 2곳 |
| RS-T13 | — | 입장 시작 전, 입장 시작 뒤, 입장한 뒤, 표를 만드는 중에 거둔다 | 입장 시작 전, 입장 시작 뒤, 입장한 뒤, 표를 만드는 중에 거둔다 앞의 하나만 된다. 좌석은 유보석으로 남아 다시 발행하거나 풀 수 있다 §5.4… | 자동 시험 | B | 시험: apps/partner/src/_pages/reserved-seats/reserved-seats.test.mjs, services/purchase-svc/test/invitations.test.ts |
| RS-T14 | — | 초대권이 있는 회차를 취소하고, 다른 회차는 연기한다 | 초대권이 있는 회차를 취소하고, 다른 회차는 연기한다 취소는 모두 무효가 되고 돈은 움직이지 않는다. 연기는 그대로다 §5.5, FR-077 | 자동 시험 | B | 시험: services/purchase-svc/test/invitations.test.ts, services/purchase-svc/test/reserved-seat-store-contract.ts |
| RS-T15 | — | 파트너 관리자와 실무자, 매표 담당이 목록을 본다. 접속기록을 쓰지… | 파트너 관리자와 실무자, 매표 담당이 목록을 본다. 접속기록을 쓰지 못하게 한다 관리자만 이름을 보고 볼 때마다 기록이 남는다. 기록을 쓰지 못하면 목록이… | 자동 시험 | B | 시험: apps/partner/src/_pages/reserved-seats/reserved-seats.test.mjs, services/ops-svc/test/data-access.test.ts 외 2곳 |
| RS-T16 | — | 회차가 끝나고 1개월이 지난다. 그사이 연기된 회차도 둔다 | 회차가 끝나고 1개월이 지난다. 그사이 연기된 회차도 둔다 이름과 번호가 지워진다. 연기된 회차는 새 날짜로 센다 §6, POL-023 | 자동 시험 | B | 시험: services/purchase-svc/test/invitations.test.ts |
| RS-T17 | — | 유료 표와 초대권이 섞인 날의 전산망 보고와 웨어하우스 요약을 만든다… | 유료 표와 초대권이 섞인 날의 전산망 보고와 웨어하우스 요약을 만든다. 초대권만 있는 날도 만든다 금액과 유료 장수는 그대로이고 무료 관객 수가 따로 나온다… | 자동 시험 | B | 시험: services/core-svc/test/kopis-grpc-ledger.test.ts, services/core-svc/test/kopis-report-build.test.ts 외 3곳 |
| RS-T18 | — | 다른 파트너의 회차, 실무자의 유보·풀기·발행을 시도한다 | 다른 파트너의 회차, 실무자의 유보·풀기·발행을 시도한다 404와 403이다 §8, FR-076 | 자동 시험 | B | 시험: apps/partner/src/_pages/reserved-seats/reserved-seats.test.mjs, services/purchase-svc/test/reserved-seats-http.test… |
| RS-T19 | — | 불변식 검사에 유보 줄과 판매 줄이 겹친 좌석, 유보 줄이 없는… | 불변식 검사에 유보 줄과 판매 줄이 겹친 좌석, 유보 줄이 없는 초대권을 넣는다 둘 다 찾는다. 정상 자료는 0건이다 §10, ADR-0713 | 자동 시험 | B | 시험: services/invariant-checker/test-int/invariants.int.test.ts, services/purchase-svc/test-int/reserved-seats.int.test.t… |
| RS-T20 | — | 유보, 풀림, 결제 중, 팔린 좌석이 섞인 회차의 좌석 쓰임을 읽는다… | 유보, 풀림, 결제 중, 팔린 좌석이 섞인 회차의 좌석 쓰임을 읽는다. 회차 번호가 틀리거나 50개를 넘긴 요청도 보낸다 팔린 좌석은 결제가 끝난 것만… | 자동 시험 | B | 시험: services/purchase-svc/test-int/reserved-seats.int.test.ts, services/purchase-svc/test/reserved-seat-store-contract.t… |
| RS-T21 | — | 시야 제한으로 유보한 좌석을 좌석맵에 표시하기 전과 뒤에 푼다. 풀… | 시야 제한으로 유보한 좌석을 좌석맵에 표시하기 전과 뒤에 푼다. 풀 시각을 정한 뒤 표시를 지운다 표시하기 전에는 풀기와 풀 시각이 409이고 어느 좌석인지… | 자동 시험 | B | 시험: apps/partner/src/_pages/reserved-seats/reserved-seats.test.mjs, services/purchase-svc/test/reserved-seats-http.test… |
| RS-T22 | — | 유보하고 일부를 푼 회차, 막혀서 되돌린 유보, 유보한 적이 없는… | 유보하고 일부를 푼 회차, 막혀서 되돌린 유보, 유보한 적이 없는 회차의 바뀐 기록을 읽는다 등급마다 늘고 준 때와 수가 차례로 온다. 되돌린 유보는 없다… | 자동 시험 | B | 시험: services/purchase-svc/test-int/app-role-grants.int.test.ts, services/purchase-svc/test-int/reserved-seats.int.test.t… |

## docs/security/asvs/reserved-seats.md

| 항목 | 세부 | 제목 | 판정 기준 앞부분 | 상태 | 등급 | 근거 |
| --- | --- | --- | --- | --- | --- | --- |
| v5.0.0-2.1.1 | — | L1 | 데이터 항목이 기대 구조에 맞는지 확인하는 입력 검증 규칙을 문서에 정의한다. | ID만 | B | 다른 곳 시험: apps/console-host/src/pages/notices/model/notices.test.mjs, apps/console-host/src/pages/notices/ui/connected/co… |
| v5.0.0-2.1.2 | — | L2 | 여러 데이터 항목을 함께 볼 때의 논리적·문맥적 일관성을 검증하는 방법을 문서에 정의한다. | ID만 | B | 다른 곳 시험: apps/scanner/test/judge.test.ts, packages/validation/test/sale-policy.test.ts 외 21곳 (영역: 아직 코드가 없다) |
| v5.0.0-2.1.3 | — | L2 | 사용자별·시스템 전체의 업무 로직 한도와 검증 기대값을 문서화한다. | ID만 | B | 다른 곳 시험: services/core-svc/test-int/home.int.test.ts, services/core-svc/test/fan-notify-http.test.ts 외 15곳 (영역: 아직 코드가… |
| v5.0.0-2.2.1 | — | L1 | 입력이 업무·기능 기대를 만족하는지 허용 목록(값·패턴·범위)이나 미리 정한 규칙의 기대 구조·논리 한도로 검증하고, L1은 업무·보안 결정에 쓰는 입력에… | 자동 시험 | B | 시험: services/purchase-svc/test-int/accept-e2e.int.test.ts, services/purchase-svc/test-int/consumers.int.test.ts 외 41곳 |
| v5.0.0-2.2.2 | — | L1 | 입력 검증을 신뢰할 수 있는 서비스 계층에서 강제하고 클라이언트 검증에 의존하지 않는다. | 자동 시험 | B | 시험: services/purchase-svc/test/auto-assign.test.ts, services/purchase-svc/test/box-office-http.test.ts 외 3곳 |
| v5.0.0-2.2.3 | — | L2 | 관련 데이터 항목의 조합이 미리 정한 규칙에 맞는지 확인한다. | 자동 시험 | B | 시험: services/purchase-svc/test-int/hold-list.int.test.ts, services/purchase-svc/test-int/order-store.int.test.ts 외 10곳 |
| v5.0.0-2.3.1 | — | L1 | 같은 사용자의 업무 흐름을 정해진 순서대로만 처리하고 단계를 건너뛰지 못하게 한다. | ID만 | B | 다른 곳 시험: services/close-runner/test/close-runner.test.ts, services/core-svc/test/notify-webhook.http.test.ts 외 43곳 (영역:… |
| v5.0.0-2.3.2 | — | L2 | 문서화된 업무 로직 한도를 구현해 악용을 막는다. | ID만 | B | 다른 곳 시험: apps/console-host/src/pages/cs-inbox/review-panel.test.mjs, apps/console-host/src/pages/notices/model/home-layo… |
| v5.0.0-2.3.3 | — | L2 | 업무 로직 수준의 트랜잭션으로 작업이 전부 성공하거나 이전의 올바른 상태로 되돌아가게 한다. | ID만 | B | 다른 곳 시험: services/close-runner/test/close-runner.test.ts, services/core-svc/test-int/partner-inbox.int.test.ts 외 100곳… |
| v5.0.0-2.3.4 | — | L2 | 한정 수량 자원이 로직 조작으로 이중 예약되지 않도록 업무 수준 잠금을 쓴다. | ID만 | B | 다른 곳 시험: apps/scanner/test/scan-flow.test.ts, packages/platform/test-int/idempotency.int.test.ts 외 118곳 (영역: 아직 코드가 없다) |
| v5.0.0-2.4.1 | — | L2 | 데이터 유출, 쓰레기 데이터, 할당량 소진, 레이트 리밋 위반, 서비스 거부, 비싼 자원 남용으로 이어지는 과도한 호출을 막는 자동화 방지 통제를 둔다. | ID만 | B | 다른 곳 시험: deploy/gateways/test/limits-errors.test.mjs, packages/platform/test-int/tenant-rate-limit.int.test.ts 외 51곳… |
| v5.0.0-8.1.1 | — | L1 | 인가 문서에 호출자 권한과 자원 속성에 따라 기능 수준·데이터 수준 접근을 제한하는 규칙을 정한다. | ID만 | B | 다른 곳 시험: apps/console-host/src/pages/notices/model/notice-actions.test.mjs… |
| v5.0.0-8.1.2 | — | L2 | 인가 문서에 호출자 권한과 자원 속성(상태 등)에 따라 필드 수준 읽기·쓰기 접근을 제한하는 규칙을 정한다. | ID만 | B | 다른 곳 시험: apps/console-host/src/pages/compliance/model/compliance.test.mjs… |
| v5.0.0-8.2.1 | — | L1 | 기능 접근을 명시적 권한이 있는 호출자로 제한한다. | 자동 시험 | B | 시험: services/purchase-svc/test-int/purchase-session.int.test.ts, services/purchase-svc/test-int/withdrawal-participant.i… |
| v5.0.0-8.2.2 | — | L1 | 데이터 접근을 그 데이터 항목에 명시적 권한이 있는 호출자로 제한해 IDOR·BOLA를 막는다. | 자동 시험 | B | 시험: services/core-svc/test-int/fraud-appeal-notice.int.test.ts, services/core-svc/test-int/idempotency-rls.int.test.ts… |
| v5.0.0-8.2.3 | — | L2 | 필드 수준 접근을 그 필드에 명시적 권한이 있는 호출자로 제한해 BOPLA를 막는다. | ID만 | B | 다른 곳 시험: apps/console-host/src/pages/investigation-case/model/investigation-case.test.mjs… |
| v5.0.0-8.3.1 | — | L1 | 인가 규칙을 신뢰할 수 있는 서비스 계층에서 강제하고 클라이언트 쪽 제어에 기대지 않는다. | 자동 시험 | B | 시험: services/purchase-svc/test/approval-refund-http.test.ts, services/purchase-svc/test/hold-seats.test.ts 외 2곳 |
| v5.0.0-8.4.1 | — | L2 | 다중 테넌트 애플리케이션은 테넌트 사이 통제로 호출자의 작업이 상호작용 권한이 없는 테넌트에 영향을 주지 않게 한다. | ID만 | B | 다른 곳 시험: packages/platform/test-int/tenant-rate-limit.int.test.ts, services/core-svc/test-int/f079-partner-result.int.te… |
| v5.0.0-14.1.1 | — | L2 | 애플리케이션이 만들고 처리하는 민감 데이터를 Base64·JWT 본문처럼 인코딩만 된 것까지 모두 찾아, 따라야 할 데이터 보호·개인정보 법규와 표준을 반영한… | ID만 | B | 다른 곳 시험: services/core-svc/test-int/sale-eligibility.int.test.ts, services/evidence-collector/test-int/collector.int.tes… |
| v5.0.0-14.2.1 | — | L1 | 민감 데이터는 HTTP 본문이나 헤더로만 서버에 보내고 URL·쿼리 문자열에 넣지 않는다. | ID만 | B | 다른 곳 시험: apps/console-host/src/pages/audit/ui/audit-ui.test.mjs, apps/console-host/src/pages/commands/model/command-acti… |
| v5.0.0-14.2.4 | — | L2 | 보호 등급 문서에 정한 대로 암호화, 무결성 검증, 보존, 로그 기록 방식과 로그 속 민감 데이터 접근 통제, 개인정보 보호 기술을 구현한다. | ID만 | B | 다른 곳 시험: apps/web/src/features/session-cleanup/expired.test.mjs, loadtest/e2e/v0-rehearsal.e2e.mjs 외 44곳 (영역: 아직 코드가 없다) |
| v5.0.0-14.3.2 | — | L2 | 민감 데이터가 브라우저에 캐시되지 않게 `Cache-Control: no-store` 등 캐시 방지 헤더를 둔다. | ID만 | B | 다른 곳 시험: apps/web/src/features/wallet-device-key/sw-rules.test.mjs, services/core-svc/test/fan-notify-http.test.ts 외… |
| v5.0.0-14.3.3 | — | L2 | 브라우저 저장소(localStorage, sessionStorage, IndexedDB, 쿠키)에 세션 토큰 말고는 민감 데이터를 두지 않는다. | ID만 | B | 다른 곳 시험: apps/console-host/src/pages/settlements/storage.test.mjs, apps/partner/src/_pages/partner-auth/invite-screen.te… |
| v5.0.0-15.3.1 | — | L1 | 데이터 객체에서 필요한 필드만 돌려준다. | ID만 | B | 다른 곳 시험: packages/config/eslint/service-security.test.mjs, services/core-svc/test/notify-webhook.http.test.ts 외 12곳… |
| v5.0.0-15.3.3 | — | L2 | 컨트롤러·액션마다 허용 필드를 제한해 대량 할당 공격을 막는다. | ID만 | B | 다른 곳 시험: packages/platform/test/request-checks.test.ts, services/core-svc/test-int/seatmap-save.int.test.ts 외 10곳 (영역:… |
| v5.0.0-15.4.2 | — | L3 | 자원 상태 확인과 그 상태에 따른 동작을 원자적으로 해서 확인 시점과 사용 시점의 경합(TOCTOU)을 막는다. | ID만 | B | 다른 곳 시험: services/admission-ctrl/test-int/batch-store.int.test.ts, services/admission-ctrl/test-int/leader-store.int.tes… |
| v5.0.0-16.2.1 | — | L2 | 로그 항목에 언제, 어디서, 누가, 무엇을 같은 조사용 메타데이터를 넣는다. | ID만 | B | 다른 곳 시험: apps/partner/src/_app/live-reason.test.mjs, apps/scanner/test/scan-flow.test.ts 외 13곳 (영역: 아직 코드가 없다) |
| v5.0.0-16.2.5 | — | L2 | 민감 데이터는 보호 등급에 따라 로그에 남긴다(자격 증명·결제 정보는 남기지 않고, 일부는 해시·마스킹). | ID만 | B | 다른 곳 시험: loadtest/test/before090.test.mjs, loadtest/test/lib.test.mjs 외 121곳 (영역: 아직 코드가 없다) |
| v5.0.0-16.3.2 | — | L2 | 실패한 인가 시도를 기록하고, L3는 민감 데이터 접근을 포함한 모든 인가 결정을 그 데이터는 빼고 기록한다. | ID만 | B | 다른 곳 시험: packages/platform/test/scanner-auth-f055.test.ts, services/core-svc/test-int/production-image.int.test.ts 외… |
| v5.0.0-16.5.2 | — | L2 | 외부 자원 접근이 실패해도 안전하게 동작한다. | ID만 | B | 다른 곳 시험: apps/console-host/src/shared/lib/remotes/remote-loader.test.mjs, apps/scanner/test/start-outcome.test.ts 외… |
| v5.0.0-16.5.3 | — | L2 | 예외가 나도 안전하게 실패하고, 검증 오류가 있는데도 거래를 처리하는 fail-open을 막는다. | ID만 | B | 다른 곳 시험: apps/scanner/test/scan-flow.test.ts, packages/platform/test/circuit-breaker.test.ts 외 104곳 (영역: 아직 코드가 없다) |

# 완성 장부: box-office

`tools/ci/ledger.mjs`가 정본에서 다시 쓴다. 손으로 고치지 않는다(상태·등급·사유는 `docs/review/ledger-notes.md`). 원천: `docs/features/box-office.md`, `docs/security/asvs/box-office.md`. 전체 개수와 이 도구의 한계는 `docs/review/ledger/README.md`에 있다.

| 등급 | 자동 시험 | ID만 | 측정 | 사람 확인 | 미검증 | 다른 단계 | 없앰 | 해당 없음 | 빈칸 | 합계 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| B | 42 | 31 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 73 |
| 합계 | 42 | 31 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 73 |

## docs/features/box-office.md

| 항목 | 세부 | 제목 | 판정 기준 앞부분 | 상태 | 등급 | 근거 |
| --- | --- | --- | --- | --- | --- | --- |
| BX-T1 | — | 팬 홀드, 시간이 멈춘 홀드, 결제창만 열린 주문, 승인 대기 주문이… | 팬 홀드, 시간이 멈춘 홀드, 결제창만 열린 주문, 승인 대기 주문이 하나씩 남은 회차를 연다 네 경우 모두 열리지 않고 남은 것을 알린다. 모두 끝나면 열린다… | 자동 시험 | B | 시험: services/purchase-svc/test-int/walkup-seats.int.test.ts, services/purchase-svc/test/box-office-http.test.ts 외 2곳 |
| BX-T2 | — | 입금 대기와 결과 모름 좌석이 있는 회차를 연다 | 입금 대기와 결과 모름 좌석이 있는 회차를 연다 열리지만 그 좌석은 목록에 없고, ID를 직접 보내도 잡지 못한다 §3, FR-075 | 자동 시험 | B | 시험: services/purchase-svc/test/box-office.test.ts |
| BX-T3 | — | 창구 둘이 같은 좌석을 동시에 잡는다. 좌석 저장소가 기록을 잃은… | 창구 둘이 같은 좌석을 동시에 잡는다. 좌석 저장소가 기록을 잃은 뒤에도 해 본다 하나만 성공한다. 저장소가 잃어도 데이터베이스가 막는다 §4.1, FR-075 | 자동 시험 | B | 시험: apps/scanner/test/box-office-desk.test.ts, services/purchase-svc/test-int/walkup-sale-store.int.test.ts 외 4곳 |
| BX-T4 | — | 우선 구매 보류, 판매 제외석, 입장 시작 뒤 취소된 좌석을 직접 잡는다 | 우선 구매 보류, 판매 제외석, 입장 시작 뒤 취소된 좌석을 직접 잡는다 모두 거절한다 §3, FR-075 | 자동 시험 | B | 시험: apps/scanner/test/box-office-desk.test.ts, services/purchase-svc/test/box-office.test.ts 외 1곳 |
| BX-T5 | — | 결제 시작 뒤 통신을 끊고 1시간을 보낸다. 결제사에서 승인된 경우와… | 결제 시작 뒤 통신을 끊고 1시간을 보낸다. 결제사에서 승인된 경우와 승인이 없는 경우로 나눈다 그동안 좌석이 풀리지 않는다. 확인되면 앞은 발권되고 뒤는… | 자동 시험 | B | 시험: apps/scanner/test/box-office-desk.test.ts, services/payment-svc/test-int/onsite-payment.int.test.ts 외 6곳 |
| BX-T6 | — | 결제 확인을 두 번 보낸다. 단계를 건너뛰어 보낸다. 기기가 결제 없이… | 결제 확인을 두 번 보낸다. 단계를 건너뛰어 보낸다. 기기가 결제 없이 '성공'을 보낸다. 금액이 다른 결제를 만든다 표는 한 번만 나온다. 건너뛴 요청과 거짓… | 자동 시험 | B | 시험: apps/scanner/test/box-office-desk.test.ts, services/payment-svc/test-int/onsite-payment.int.test.ts 외 10곳 |
| BX-T7 | — | 종이 표를 뽑고 다시 뽑는다. 방금 판 종이 표를 끊긴 스캐너에… | 종이 표를 뽑고 다시 뽑는다. 방금 판 종이 표를 끊긴 스캐너에 찍는다. 서명을 한 글자 바꾼 표, 다른 회차 표도 찍는다 첫 표만 통과한다 §7.2… | 자동 시험 | B | 시험: apps/scanner/test/box-office-desk.test.ts, apps/scanner/test/client.test.ts 외 7곳 |
| BX-T8 | — | 같은 종이 표를 두 번 찍는다. 연결된 스캐너와 끊긴 스캐너로 나눠 해… | 같은 종이 표를 두 번 찍는다. 연결된 스캐너와 끊긴 스캐너로 나눠 해 본다 연결됐으면 두 번째를 거절한다. 끊겼으면 기록이 모인 뒤 중복 입장으로 표시한다… | 자동 시험 | B | 시험: apps/scanner/test/judge.test.ts, apps/scanner/test/scan-flow.test.ts 외 4곳 |
| BX-T9 | — | 검표 담당이 팔기, 매표 담당이 남의 판매 취소, 책임자가 팔기, 다른… | 검표 담당이 팔기, 매표 담당이 남의 판매 취소, 책임자가 팔기, 다른 파트너의 회차에서 팔기를 시도한다 모두 거절하고 기록한다 §8.1, FR-075 | 자동 시험 | B | 시험: apps/partner/src/_pages/field-staff/box-office.test.mjs, apps/partner/src/_pages/field-staff/staff-panel.test.mjs 외… |
| BX-T10 | — | 파는 도중에 기기를 폐기하거나 권한을 거둔다 | 파는 도중에 기기를 폐기하거나 권한을 거둔다 늦어도 5초 뒤부터 모든 요청을 거절한다 §8.2, FR-075 | 자동 시험 | B | 시험: services/identity-svc/test/check-scanner-session.test.ts, services/purchase-svc/test/box-office-http.test.ts |
| BX-T11 | — | 현장 결제가 섞인 회차의 정산서를 계산한다. 일부는 취소한다 | 현장 결제가 섞인 회차의 정산서를 계산한다. 일부는 취소한다 두 상점의 정산서가 따로 나오고, 저마다 결제사 원장과 1원도 다르지 않다 §6.2, FR-075 | 자동 시험 | B | 시험: apps/console-host/src/pages/settlements/ui/payout-reads.test.mjs, apps/partner/src/_pages/settlement/model/settle-li… |
| BX-T12 | — | 현장 판매가 있는 회차를 취소한다. 고객 사정으로 취소하는 창을 연다 | 현장 판매가 있는 회차를 취소한다. 고객 사정으로 취소하는 창을 연다 매표소가 닫히고, 온라인과 현장 결제가 모두 산 수단으로 한 번씩만 환불된다. 현장… | 자동 시험 | B | 시험: apps/scanner/test/box-office-desk.test.ts, services/purchase-svc/test-int/walkup-sale-store.int.test.ts 외 2곳 |
| BX-T13 | — | 불변식 검사를 현장 판매 자료로 돌린다. 판매 기록 없는 종이 표도… | 불변식 검사를 현장 판매 자료로 돌린다. 판매 기록 없는 종이 표도 넣는다 정상 판매는 통과하고, 기록 없는 표는 찾는다 §9, FR-075 | 자동 시험 | B | 시험: services/invariant-checker/test-int/invariants.int.test.ts |
| BX-T14 | — | 공연 시작 순간에 새로 잡기와 결제 확인을 보낸다 | 공연 시작 순간에 새로 잡기와 결제 확인을 보낸다 새로 잡기는 거절하고 결제 확인은 끝난다 §2, FR-075 | 자동 시험 | B | 시험: apps/scanner/test/box-office-desk.test.ts, services/purchase-svc/test/box-office.test.ts 외 2곳 |
| BX-T16 | — | 결제사가 환불을 거절한다. 운영자가 결제 도구로 다시 보낸다. 거절되지… | 결제사가 환불을 거절한다. 운영자가 결제 도구로 다시 보낸다. 거절되지 않은 환불, 답을 모르는 환불도 보내 본다 CS 건이 시도마다 하나 열린다. 거절된 것만… | 자동 시험 | B | 시험: services/ops-svc/test-int/payment-ops-walkup.int.test.ts, services/ops-svc/test-int/payment-tools-wire.int.test.ts… |
| BX-T17 | — | 공연이 끝나고 2시간이 지났는데 끝나지 않은 판매가 있다 | 공연이 끝나고 2시간이 지났는데 끝나지 않은 판매가 있다 CS 건 하나, 파트너 알림함 한 줄과 메일 한 통. 다시 살펴도 늘지 않는다. 좌석은 그대로 묶여… | 자동 시험 | B | 시험: services/core-svc/test-int/notify-partner.int.test.ts, services/core-svc/test/notify-box-office-unsettled.test.ts 외… |
| BX-T18 | — | 연기된 회차의 종이 표로 환불을 접수한다. 틀린 영수증, 신청 기간이… | 연기된 회차의 종이 표로 환불을 접수한다. 틀린 영수증, 신청 기간이 끝난 순간, 입장한 표도 넣는다 맞는 것만 산 카드로 전액 한 번 나간다. CS가 아닌… | 자동 시험 | B | 시험: apps/console-host/src/pages/cs-inbox/ui/paper-ticket.test.mjs, services/ops-svc/test/paper-ticket-desk.test.ts 외 3곳 |
| BX-T19 | — | 취소된 회차의 종이 표로 배상을 접수하고 계좌를 넣는다. 접수한 사람이… | 취소된 회차의 종이 표로 배상을 접수하고 계좌를 넣는다. 접수한 사람이 넣어 보고, 불가항력 취소와 스스로 취소한 표도 넣는다 판매마다 하나, 산 금액의… | 자동 시험 | B | 시험: apps/console-host/src/pages/cs-inbox/ui/paper-ticket.test.mjs, services/ops-svc/test/paper-ticket-desk.test.ts 외 5곳 |
| BX-T20 | — | 파트너가 판매 기록을 내려받고, 스태프 명단과 판매 현황을 본다. 매표… | 파트너가 판매 기록을 내려받고, 스태프 명단과 판매 현황을 본다. 매표 담당을 다른 역할로 다시 초대한다 기록이 한 파일로 온다. 담당자의 계정은 없다. 명단에… | 자동 시험 | B | 시험: apps/partner/src/_pages/field-staff/box-office.test.mjs, apps/partner/src/_pages/field-staff/staff-panel.test.mjs 외… |
| BX-T21 | — | 지표가 문턱을 넘은 때와 넘지 않은 때를 만든다 | 지표가 문턱을 넘은 때와 넘지 않은 때를 만든다 경보 넷이 넘은 때만 울린다. 파드가 둘이어도 하나다 §10, ADR-0690 | 자동 시험 | B | 시험: services/purchase-svc/test-int/box-office-followup.int.test.ts, services/purchase-svc/test/box-office-adapters.test… |
| BX-T22 | — | 매표소를 연 회차를 연기한다. 옛 날짜로 다시 열어 보고, 새 날짜에도… | 매표소를 연 회차를 연기한다. 옛 날짜로 다시 열어 보고, 새 날짜에도 연다 매표소가 닫히고 끝나지 않은 판매만 끝난다. 판 표는 그대로다. 옛 날짜로는 열리지… | 자동 시험 | B | 시험: services/purchase-svc/test-int/box-office-followup.int.test.ts, services/purchase-svc/test/box-office-followup.test… |
| BX-T23 | — | 매표소 판매가 있는 회차의 취소를 미리 본다 | 매표소 판매가 있는 회차의 취소를 미리 본다 건수·장수·환급·배상 최댓값이 온라인과 따로 보이고, 끝난 판매는 세지 않는다 §6.4, ADR-0692 | 자동 시험 | B | 시험: apps/console-host/src/pages/cancellation/model/live.test.mjs, apps/console-host/src/pages/cancellation/ui/cancellati… |
| BX-T24 | — | 종이 표를 뽑는다. 상호를 읽지 못할 때도 뽑는다 | 종이 표를 뽑는다. 상호를 읽지 못할 때도 뽑는다 판매자 상호가 찍힌다. 읽지 못하면 카드 영수증을 보게 하고 표는 나온다 §7.1, ADR-0692 | 자동 시험 | B | 시험: apps/scanner/test/box-office-desk.test.ts, services/purchase-svc/test/box-office-adapters.test.ts 외 1곳 |
| BX-T25 | — | 온라인 표를 종이로 바꾼다. 같은 요청을 되풀이하고, 인쇄를 확인한 뒤… | 온라인 표를 종이로 바꾼다. 같은 요청을 되풀이하고, 인쇄를 확인한 뒤 다시 뽑고, 입장 기록과 겹치게 한다 바꾼 표만 종이가 된다. 확인한 뒤에는 책임자만… | 자동 시험 | B | 시험: services/ticket-svc/test-int/paper-exchange.int.test.ts, services/ticket-svc/test/paper-exchange-store-contract.ts… |
| BX-T26 | — | 종이로 바꾼 표를 휴대폰에 다시 잇고, 양도하고, 취소한다. 마이… | 종이로 바꾼 표를 휴대폰에 다시 잇고, 양도하고, 취소한다. 마이 티켓과 기록을 본다 휴대폰 키가 폐기되어 다시 이어지지 않고 양도는 막힌다. 취소는 온라인… | 자동 시험 | B | 시험: apps/web/src/features/wallet-sync/model.test.mjs, apps/web/src/widgets/ticket-wallet/model/ticket-actions.test.mjs… |
| BX-T27 | — | 스캐너가 바꾼 종이와 앞서 뽑은 종이, 옛 휴대폰 QR을 읽는다. 끊긴… | 스캐너가 바꾼 종이와 앞서 뽑은 종이, 옛 휴대폰 QR을 읽는다. 끊긴 스캐너의 기록이 뒤늦게 온다 지금 종이만 통과한다. 목록과 변경분이 지금 종이의 발권… | 자동 시험 | B | 시험: apps/scanner/test/judge.test.ts, apps/scanner/test/package-state.test.ts 외 2곳 |
| BX-T28 | — | 예매자 정보를 맞게, 틀리게, 여러 번 틀리게 넣는다. 역할마다… | 예매자 정보를 맞게, 틀리게, 여러 번 틀리게 넣는다. 역할마다 부르고, 세는 저장소를 멈추고, 화면에서 끝까지 해 본다 틀리면 까닭 없이 없는 예매와 같은… | 자동 시험 | B | 시험: apps/scanner/test/paper-exchange-desk.test.ts, services/purchase-svc/test-int/box-office-followup.int.test.ts 외 2곳 |
| BX-T29 | — | 표 세 장을 나눠 바꾸고, 같은 요청을 되풀이하고, 인쇄를 확인하고… | 표 세 장을 나눠 바꾸고, 같은 요청을 되풀이하고, 인쇄를 확인하고, 다시 뽑고, 입장한 표를 바꿔 본다 처음 바꾼 표마다 사건 하나가 예매자 계정으로 나가고… | 자동 시험 | B | 시험: services/ticket-svc/test/paper-exchange-store-contract.ts, services/ticket-svc/test/ticket-event-outbox.test.ts |
| BX-T30 | — | 매표소 표, 온라인 표를 바꾼 종이, 초대권을 뽑는다. 설정값을 바꾸고… | 매표소 표, 온라인 표를 바꾼 종이, 초대권을 뽑는다. 설정값을 바꾸고 비워 본다 셋 모두 고객센터 번호와 운영 시간이 한 번씩 있다. 비우면 예시 번호다… | 자동 시험 | B | 시험: apps/scanner/test/box-office-desk.test.ts |
| BX-T31 | — | 종이로 바꾼 표와 기록을 서비스 계정과 정비 계정으로 지워 본다 | 종이로 바꾼 표와 기록을 서비스 계정과 정비 계정으로 지워 본다 서비스 계정은 기록도 표도 고치거나 지우지 못한다. 정비 계정이 표를 지우면 기록이 함께… | 자동 시험 | B | 시험: services/ticket-svc/test-int/entry-record-retention.int.test.ts |
| BX-T32 | — | 시야 제한을 적은 좌석이 섞인 회차에서 남은 좌석을 보고, 팔고, 표… | 시야 제한을 적은 좌석이 섞인 회차에서 남은 좌석을 보고, 팔고, 표 세 가지를 뽑는다. 판 좌석을 판매 제외로 바꾼 뒤 다시 뽑는다 좌석 목록, 잡은 판매… | 자동 시험 | B | 시험: apps/scanner/test/box-office-desk.test.ts, services/purchase-svc/test/box-office-http.test.ts 외 3곳 |
| BX-T15 | — | 로컬에서 스캐너 앱으로 매표소를 쓰고, 흉내 단말기에 카드를 댄다 | 로컬에서 스캐너 앱으로 매표소를 쓰고, 흉내 단말기에 카드를 댄다 문지기 대역이 매표소 경로를 purchase-svc로 보내고, 기다리는 결제마다 카드를 한… | 자동 시험 | B | 시험: tools/local/box-office-local.test.mjs |

## docs/security/asvs/box-office.md

| 항목 | 세부 | 제목 | 판정 기준 앞부분 | 상태 | 등급 | 근거 |
| --- | --- | --- | --- | --- | --- | --- |
| v5.0.0-2.1.1 | — | L1 | 데이터 항목이 기대 구조에 맞는지 확인하는 입력 검증 규칙을 문서에 정의한다. | ID만 | B | 다른 곳 시험: apps/console-host/src/pages/notices/model/notices.test.mjs, apps/console-host/src/pages/notices/ui/connected/co… |
| v5.0.0-2.1.2 | — | L2 | 여러 데이터 항목을 함께 볼 때의 논리적·문맥적 일관성을 검증하는 방법을 문서에 정의한다. | ID만 | B | 다른 곳 시험: apps/scanner/test/judge.test.ts, packages/validation/test/sale-policy.test.ts 외 21곳 (영역: 아직 코드가 없다) |
| v5.0.0-2.1.3 | — | L2 | 사용자별·시스템 전체의 업무 로직 한도와 검증 기대값을 문서화한다. | ID만 | B | 다른 곳 시험: services/core-svc/test-int/home.int.test.ts, services/core-svc/test/fan-notify-http.test.ts 외 15곳 (영역: 아직 코드가… |
| v5.0.0-2.2.1 | — | L1 | 입력이 업무·기능 기대를 만족하는지 허용 목록(값·패턴·범위)이나 미리 정한 규칙의 기대 구조·논리 한도로 검증하고, L1은 업무·보안 결정에 쓰는 입력에… | 자동 시험 | B | 시험: services/purchase-svc/test-int/accept-e2e.int.test.ts, services/purchase-svc/test-int/consumers.int.test.ts 외 41곳 |
| v5.0.0-2.2.2 | — | L1 | 입력 검증을 신뢰할 수 있는 서비스 계층에서 강제하고 클라이언트 검증에 의존하지 않는다. | 자동 시험 | B | 시험: services/purchase-svc/test/auto-assign.test.ts, services/purchase-svc/test/box-office-http.test.ts 외 3곳 |
| v5.0.0-2.2.3 | — | L2 | 관련 데이터 항목의 조합이 미리 정한 규칙에 맞는지 확인한다. | 자동 시험 | B | 시험: services/purchase-svc/test-int/hold-list.int.test.ts, services/purchase-svc/test-int/order-store.int.test.ts 외 10곳 |
| v5.0.0-2.3.1 | — | L1 | 같은 사용자의 업무 흐름을 정해진 순서대로만 처리하고 단계를 건너뛰지 못하게 한다. | 자동 시험 | B | 시험: services/purchase-svc/test-int/consumers.int.test.ts, services/purchase-svc/test-int/order-accepts.int.test.ts 외 26곳 |
| v5.0.0-2.3.2 | — | L2 | 문서화된 업무 로직 한도를 구현해 악용을 막는다. | 자동 시험 | B | 시험: services/purchase-svc/test-int/hold-lifecycle.int.test.ts, services/purchase-svc/test-int/order-store.int.test.ts 외… |
| v5.0.0-2.3.3 | — | L2 | 업무 로직 수준의 트랜잭션으로 작업이 전부 성공하거나 이전의 올바른 상태로 되돌아가게 한다. | 자동 시험 | B | 시험: services/purchase-svc/test-int/accept-e2e.int.test.ts, services/purchase-svc/test-int/approval-refund-payment.int.te… |
| v5.0.0-2.3.4 | — | L2 | 한정 수량 자원이 로직 조작으로 이중 예약되지 않도록 업무 수준 잠금을 쓴다. | ID만 | B | 다른 곳 시험: apps/scanner/test/scan-flow.test.ts, packages/platform/test-int/idempotency.int.test.ts 외 118곳 (영역: 아직 코드가 없다) |
| v5.0.0-2.3.5 | — | L3 | 고가치 업무 흐름에는 여러 사람의 승인을 요구한다. | ID만 | B | 다른 곳 시험: services/ops-svc/test-int/event-cancellations.int.test.ts, services/ops-svc/test/command-lifecycle-http.test.ts… |
| v5.0.0-2.4.1 | — | L2 | 데이터 유출, 쓰레기 데이터, 할당량 소진, 레이트 리밋 위반, 서비스 거부, 비싼 자원 남용으로 이어지는 과도한 호출을 막는 자동화 방지 통제를 둔다. | ID만 | B | 다른 곳 시험: deploy/gateways/test/limits-errors.test.mjs, packages/platform/test-int/tenant-rate-limit.int.test.ts 외 51곳… |
| v5.0.0-7.4.1 | — | L1 | 로그아웃·만료로 세션이 끝나면 그 세션을 더 쓰지 못하게 하고, 참조 토큰·상태 저장 세션은 백엔드에서 무효화하며 자체 완결형 토큰은 종료 목록 등으로 거부한다. | 자동 시험 | B | 시험: services/identity-svc/test-int/device-sessions.int.test.ts, services/identity-svc/test-int/fan-account.int.test.ts… |
| v5.0.0-8.1.1 | — | L1 | 인가 문서에 호출자 권한과 자원 속성에 따라 기능 수준·데이터 수준 접근을 제한하는 규칙을 정한다. | ID만 | B | 다른 곳 시험: apps/console-host/src/pages/notices/model/notice-actions.test.mjs… |
| v5.0.0-8.1.2 | — | L2 | 인가 문서에 호출자 권한과 자원 속성(상태 등)에 따라 필드 수준 읽기·쓰기 접근을 제한하는 규칙을 정한다. | ID만 | B | 다른 곳 시험: apps/console-host/src/pages/compliance/model/compliance.test.mjs… |
| v5.0.0-8.2.1 | — | L1 | 기능 접근을 명시적 권한이 있는 호출자로 제한한다. | 자동 시험 | B | 시험: services/identity-svc/test-int/admin-password-change.int.test.ts, services/identity-svc/test/admin-password-change.t… |
| v5.0.0-8.2.2 | — | L1 | 데이터 접근을 그 데이터 항목에 명시적 권한이 있는 호출자로 제한해 IDOR·BOLA를 막는다. | ID만 | B | 다른 곳 시험: apps/console-host/src/pages/cs-approvals/model/fraud-summary.test.mjs… |
| v5.0.0-8.2.3 | — | L2 | 필드 수준 접근을 그 필드에 명시적 권한이 있는 호출자로 제한해 BOPLA를 막는다. | ID만 | B | 다른 곳 시험: apps/console-host/src/pages/investigation-case/model/investigation-case.test.mjs… |
| v5.0.0-8.3.1 | — | L1 | 인가 규칙을 신뢰할 수 있는 서비스 계층에서 강제하고 클라이언트 쪽 제어에 기대지 않는다. | 자동 시험 | B | 시험: services/purchase-svc/test/approval-refund-http.test.ts, services/purchase-svc/test/hold-seats.test.ts 외 2곳 |
| v5.0.0-8.3.2 | — | L3 | 인가 판정의 근거 값이 바뀌면 바로 반영하고, 자체 완결형 토큰처럼 바로 반영할 수 없으면 완화 통제를 둔다. | ID만 | B | 다른 곳 시험: packages/platform/test/scanner-auth-f055.test.ts (영역: 아직 코드가 없다) |
| v5.0.0-8.4.1 | — | L2 | 다중 테넌트 애플리케이션은 테넌트 사이 통제로 호출자의 작업이 상호작용 권한이 없는 테넌트에 영향을 주지 않게 한다. | ID만 | B | 다른 곳 시험: packages/platform/test-int/tenant-rate-limit.int.test.ts, services/core-svc/test-int/f079-partner-result.int.te… |
| v5.0.0-11.1.1 | — | L2 | NIST SP 800-57 같은 키 관리 표준을 따르는 키 관리 정책과 키 수명 주기를 문서로 두고, 키를 필요 이상의 주체와 공유하지 않는다(공유 비밀은 두… | 자동 시험 | B | 시험: services/ticket-svc/test-int/transfer-f052.int.test.ts, services/ticket-svc/test-int/transfer.int.test.ts 외 2곳 |
| v5.0.0-11.1.2 | — | L2 | 애플리케이션이 쓰는 모든 암호 키·알고리즘·인증서의 암호 목록을 만들어 정기적으로 갱신하고, 키마다 쓸 수 있는 곳과 없는 곳, 보호할 수 있는 데이터와 없는… | ID만 | B | 다른 곳 시험: services/identity-svc/test/key-inventory.test.ts, services/ops-svc/test/fraud-evidence-domain.test.ts 외 4곳… |
| v5.0.0-11.2.1 | — | L2 | 업계에서 검증된 암호 구현(라이브러리, 하드웨어 가속 구현)을 쓴다. | ID만 | B | 다른 곳 시험: apps/scanner/test/security.test.ts, packages/api-client/test/purchase-crypto.test.ts 외 8곳 (영역: 아직 코드가 없다) |
| v5.0.0-11.6.1 | — | L2 | 키 생성·시드 생성과 디지털 서명 생성·검증에는 승인된 알고리즘과 운용 모드만 쓰고, 알려진 공격에 약한 키(페르마 인수분해에 약한 RSA 키 등)를 만들지… | ID만 | B | 다른 곳 시험: apps/scanner/test/judge.test.ts, apps/scanner/test/security.test.ts 외 13곳 (영역: 아직 코드가 없다) |
| v5.0.0-13.3.1 | — | L2 | 키 보관소 같은 비밀 관리 도구로 백엔드 비밀을 안전하게 만들고 저장·접근 통제·폐기하며, 소스 코드와 빌드 산출물에 비밀을 넣지 않고, L3는 HSM 같은… | ID만 | B | 다른 곳 시험: deploy/workloads/test/workloads.test.mjs, loadtest/e2e/v0-rehearsal.e2e.mjs 외 22곳 (영역: 아직 코드가 없다) |
| v5.0.0-13.3.2 | — | L2 | 비밀 자산 접근은 최소 권한 원칙을 따른다. | ID만 | B | 다른 곳 시험: deploy/workloads/test/workloads.test.mjs, packages/platform/test/public-object-store.test.ts 외 18곳 (영역:… |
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
| v5.0.0-16.3.3 | — | L2 | 문서화한 보안 이벤트와 보안 통제를 우회하려는 시도를 기록한다. | ID만 | B | 다른 곳 시험: apps/console-host/src/shared/lib/remotes/remote-policy.test.mjs… |
| v5.0.0-16.5.2 | — | L2 | 외부 자원 접근이 실패해도 안전하게 동작한다. | ID만 | B | 다른 곳 시험: apps/console-host/src/shared/lib/remotes/remote-loader.test.mjs, apps/scanner/test/start-outcome.test.ts 외… |
| v5.0.0-16.5.3 | — | L2 | 예외가 나도 안전하게 실패하고, 검증 오류가 있는데도 거래를 처리하는 fail-open을 막는다. | ID만 | B | 다른 곳 시험: apps/scanner/test/scan-flow.test.ts, packages/platform/test/circuit-breaker.test.ts 외 104곳 (영역: 아직 코드가 없다) |

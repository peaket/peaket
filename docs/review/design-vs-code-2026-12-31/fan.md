# 팬 웹과 예매·결제: 설계와 구현의 최종 대조 (2026-12-31)

**결론**

- 남은 차이는 **16건**이다. 높음 4, 중간 3, 낮음 9.
- 높음 넷은 모두 회차 취소·연기의 돈이다. 앞선 33건 가운데 24건은 닫혔고, 2건은 일부만 됐고, 1건은 문서를 고쳐 맞췄고, 6건은 그대로다(둘은 하지 않기로 정한 것).
- 가장 중요한 것 ①: 공연이 취소됐을 때 가상계좌로 산 사람에게 환불 계좌를 묻는 알림이 가지 않는다(RF-01).
- ②: 연기된 공연에 이미 들어간 사람도 공연 시작 전까지 취소를 눌러 바로 전액을 돌려받는다(RF-02).
- ③: 연기된 공연의 전액 환급이 두 경우에 빠진다. 회원 탈퇴(RF-03)와, 연기를 확정한 때 입금이나 발권을 기다리던 주문(RF-04)이다.

기준은 커밋 4f4adf881이다. 코드와 문서를 읽기만 했고, 시험을 돌리거나 화면을 띄우지 않았다.
심각도: 높음은 돈·권리·개인정보·판매나 입장이 멈춤, 중간은 기능이 설계대로 안 됨, 낮음은 문서만 낡음·글.
경로 줄임: `refund/`는 `services/purchase-svc/src/modules/refund/`, `d5`는 `docs/design/d5-screen-blueprint.md`다.

## 표 1. 남은 차이

| 번호 | 심각도 | 설계가 말하는 것 | 코드가 하는 것 | 사용자에게 생기는 일 | 고치는 방법과 크기 |
| --- | --- | --- | --- | --- | --- |
| RF-01 | 높음 | 계좌를 기다리게 되면 바로 계좌 요청을 보내고 영업일마다 다시 보낸다(notify.md:161). 다음에 보낼 시각은 계좌 대기 표시와 함께 쓴다(data.md:1314). 취소 메일은 "계좌를 입력하는 주소는 따로 보내 드립니다"라고 약속한다(ADR-0680 결정 8) | 회차 취소의 일괄 환불은 계좌 대기 표시만 쓰고 보낼 시각(`refund_account_notice_next_at`)을 비워 둔다(refund/adapters/db/drizzle-event-refund-store.ts:455). 보내는 쪽은 그 시각이 지난 줄만 고르므로(drizzle-account-notice-source.ts:47) 이 줄은 뽑히지 않는다. 그 시각을 채우는 곳은 팬 취소의 길 하나뿐이다(drizzle-cancellation.ts:616). 있는 통합 시험은 그 시각을 직접 넣고 시작해(test-int/refund-account.int.test.ts:62) 결함을 가린다 | 취소된 공연을 가상계좌로 산 사람은 주소가 온다는 메일을 받고 기다리지만 오지 않는다. 예매 내역을 스스로 열거나 상담원이 연락하기 전에는 환급이 멈춘다 | 같은 UPDATE에 보낼 시각을 함께 쓴다. 이미 비어 있는 줄도 채운다. 일괄 환불부터 알림 사건까지 잇는 통합 시험을 더한다. 작음 |
| RF-02 | 높음 | 입장이 시작된 뒤의 취소는 입장 기록을 확인한 다음 환급한다(transfer-refund.md §3.1, ADR-0051 결정 13). 회차 취소만 예외이고, 까닭은 '모두 돌려주므로 가릴 것이 없다'다(transfer-refund.md:302). 연기는 공연이 열리므로 이 까닭이 맞지 않는다. 연기 때 어떻게 할지는 §5 '연기'와 ADR-0671에 없다 | 연기 환급은 입장 여부를 보지 않고 바로 돌려준다(refund/application/cancel-ticket.ts:122, quote-cancellation.ts:84). 티켓 서버도 입장 기록을 보지 않는다(ticket-svc drizzle-ticket-store.ts:417). 신청 기간은 기본으로 바뀐 공연의 시작까지다. 마이 티켓은 '일정 변경'을 '입장함'보다 먼저 골라(apps/web/src/features/wallet-sync/model.ts:118) 들어간 사람에게도 [예매 취소]가 켜져 있다 | 바뀐 날짜에 입장해 자리에 앉은 사람이 공연 시작 전에 취소하면 전액을 바로 돌려받는다. 파트너가 그만큼 잃는다. 단위 시험이 이 동작을 옳다고 고정해 두었다(test/cancel-ticket.test.ts:262) | 바뀐 공연의 입장이 시작된 뒤의 신청은 공제 없이 접수하되 보통의 취소처럼 입장 기록을 확인하고 환급한다. 화면은 입장한 표를 먼저 가른다. 규칙을 ADR-0671에 적는다. 중간 |
| RF-03 | 높음 | 신청 기간이면 팬이 어느 버튼으로 들어와도 손해 보지 않는다(ADR-0671 결정 1). 다만 탈퇴는 '공제는 POL-032 그대로'라고만 적혀 있고 연기를 말하지 않는다(payment.md:664) | 연기 확인은 취소 사유가 `USER`일 때만 한다(cancel-ticket.ts:74). 탈퇴는 사유가 `ACCOUNT_WITHDRAWAL`이라 견적과 취소 모두 보통의 공제를 쓴다(account-withdrawal-tickets.ts:93·153) | 연기된 공연의 표를 가진 사람이 탈퇴하면 남은 날에 따라 최대 90%를 떼인다. 같은 날 [예매 취소]를 눌렀으면 전액이다 | 탈퇴의 견적과 취소도 연기 대상인지 먼저 보고 연기 사유로 처리한다. payment.md §4.1에 적는다. 작음~중간 |
| RF-04 | 높음 | 관람일이 연기되면 환불을 원하는 예매자에게 바뀐 공연 시작 전까지 전액 환급한다(payment.md:642). 회차 취소에는 '확정 뒤에 결제가 끝난 주문' 규칙이 있는데(transfer-refund.md:332) 연기에는 없다 | 연기 대상은 확정한 순간에 발권이 끝난 표뿐이다(event-refund-service.ts:276, drizzle-event-refund-targets.ts). 나중에 끝난 주문을 더하는 일은 회차 취소만 한다(event-refund-service.ts:718) | 옛 날짜를 보고 주문한 뒤 입금이나 발권을 기다리던 사람은 연기 알림을 받지 못한다. 취소하면 공제도 문다. 가상계좌는 입금까지 시간이 길어 실제로 생길 수 있다 | 연기에도 '확정 전에 만든 주문'만 골라 대상에 더하고 알린다. 연기 뒤에 새로 산 표는 더하지 않는다. 규칙을 먼저 적는다. 중간 |
| RF-05 | 중간 | 전액 환급은 연기 대상인 표에만 된다(ADR-0671 결정 1) | 마이 티켓은 회차가 연기됐는지만 보고, 결제한 표마다 "예매 취소에서 공제 없이 전액 환급받을 수 있습니다"라고 적는다(wallet-sync/model.ts:77·118). 회차의 '연기됨'은 되돌아가지 않는다. 서버는 연기 대상 표만 공제를 없앤다(drizzle-postponement-refunds.ts:23) | 연기 뒤에 새 날짜로 표를 산 사람도 '공제 없이'라는 글을 본다. 취소 화면에 들어가면 공제가 나온다. 신청 기간을 일찍 닫은 회차도 같다 | 티켓 목록에 '연기 환급 대상' 값을 더해 그때만 그 글을 보인다. 그 전에는 "환급액은 예매 취소에서 확인해 주세요"로 바꾼다. 작음(글)~중간(값) |
| RF-06 | 중간 | 문서끼리 다르다. d5 §9.3 ③(4769줄)은 주최 측 귀책의 연기에도 배상금 10%를 준다고 적었고, ADR-0062(143줄)도 그렇게 읽었다. 뒤에 쓴 transfer-refund.md:297은 회차 취소만이다 | 배상 줄은 회차 취소에만 만든다(event-refund-service.ts:286). 그런데 연기의 미리보기와 승인 화면은 배상 대상 수와 배상 총액을 그대로 보인다(console-host cancellation/ui/PreviewPanel.tsx:57-60, ApproveAction.tsx:67-68) | 승인하는 사람은 배상금이 나간다고 알고 승인하지만 나가지 않는다. 팬 메일에도 배상 문단이 없다 | 소유자가 연기에도 배상하는지 정한다. 하지 않으면 d5의 문단을 지우고 연기 화면에서 배상 두 줄을 뺀다. 작음(정한 뒤) |
| RF-07 | 중간 | 인기 굿즈 대기열은 만들지 않고 정본에서 뒤 단계로 내린다(dev-plan-2026-12-30.md §5의 10번) | 정본이 그대로다(02-requirements.md FR-015, openapi.yaml:768·5608·8092, d5:1518). 실제 주소 `/shop/{상품}/queue`는 지어낸 상품과 숫자를 그린다(apps/web/queue-room/src/main.ts:85-89·417) | 링크는 없지만 주소를 열면 가짜 대기 화면이 나온다. 문서를 읽는 사람은 있는 기능으로 안다 | 그 주소를 상품 화면으로 돌리고 FR-015·POL-016·openapi·d5에 '뒤 단계'라고 적는다. 작음 |
| RF-08 | 낮음 | 연기된 표의 카드에 ( 환급 신청 › )이 있다(d5:1466). 메일도 "[환급 신청]을 누르세요"라고 한다(d5:4765) | 카드의 단추 이름은 [예매 취소]뿐이다(WalletTicketCard.tsx:76-78). 메일은 없는 단추를 말한다(core-svc templates/event-change/index.ts:77) | 메일을 보고 온 사람이 [환급 신청]을 찾지 못한다. 카드의 안내 글을 읽으면 길은 있다 | 연기 대상이면 단추 이름을 '환급 신청'으로 바꾼다. 작음 |
| RF-09 | 낮음 | 다른 기기에 이어진 표는 한 장씩 보이기에 묶지 않고, 아직 들어가지 않은 표를 앞에 둔다(d5:1450, ADR-0708 결정 7) | QR 자리가 있는 표를 모두 묶고 이어진 기기를 보지 않는다. '퇴장함'도 앞쪽에 둔다(ticket-wallet/model/shown-together.ts:6-8). 단추 글도 다르다: 문서 "이 공연 입장 QR 4장 보기", 코드 "한 장씩 보이기" | 게이트에서 넘기다가 QR 대신 '다른 기기에서 열립니다'가 나올 수 있다 | 이 기기의 키와 표의 키를 견줘 거르고 '퇴장함'을 뒤로 보낸다. 글은 한쪽에 맞춘다. 작음 |
| RF-10 | 낮음 | 마이 티켓에 <취소 무효>와 <회수됨>이 까닭과 함께 있다(d5:1468) | 두 표시는 미리보기 화면에만 있다. 실제 화면은 까닭 없이 '무효'다(wallet-sync/model.ts:62) | 표가 왜 없어졌는지 마이 티켓에서는 모른다. 취소 무효는 알림과 예매 내역으로 안다 | 티켓 목록에 까닭을 더하거나 d5에서 두 줄을 뺀다. 작음~중간 |
| RF-11 | 낮음 | 늦게 더한 주문의 환급 마감일과 계좌 요청 시각은 영업일로 센다(notify.md:161, d5 §9.3) | API 서버는 공휴일 파일을 읽지만(start.ts:470) 릴레이는 주말만 뺀다(relay-app.ts:394·403·408·531) | 공휴일에 계좌 요청이 갈 수 있고, 확정 뒤에 결제가 끝난 주문의 메일에 적힌 마감일이 하루 이르게 나올 수 있다. 환급 금액은 달라지지 않는다 | 릴레이도 같은 파일을 읽어 넘긴다. 작음 |
| RF-12 | 낮음 | 결제 결과를 1시간 넘게 모르면 한 번 알린다(d5 §9.1 '결제 결과 확정·확인 지연') | 만들지 않았다. ADR-0680 '결과'가 그렇게 적었다 | 늦어지는 동안 소식이 없고 결과가 정해지면 알림이 간다 | d5의 표에서 '1시간을 넘을 때'를 뺀다. 작음(문서) |
| RF-13 | 낮음 | 알림이 `trade.tickets`를 읽는다고 적혀 있다(asyncapi.yaml `consumeTicketEvent`, notify.md:59) | 알림은 읽지 않는다. 양도 알림은 ticket-svc가 바로 부른다. core-svc가 그 토픽을 읽는 까닭은 부가 상품 환급이다(shop/inbound/ticket-ended.handler.ts, ADR-0674) | 없음 | 두 문서를 고친다. 작음 |
| RF-14 | 낮음 | 가입 때 본인확인이 '선택 단계, 건너뛰기 허용'으로 적혀 있다(04-ia-flows-screens.md:496 ⑤) | 실제는 필수다(ADR-0631, FR-002) | 없음 | 표를 고친다. 작음 |
| RF-15 | 낮음 | 이미 만든 것을 '아직 없다'고 적은 줄: queue-admission.md:183(재평가 격리·대기 기록)·:235(1초 집계), search.md:79(카드 배지), payment.md:809(ticket-svc 서버) | 모두 있다(queue-svc `modules/reassess`·`queue-entry-record.ts`·`queue-aggregate.ts`, core-svc drizzle-search-index.ts:202, ticket-svc) | 없음 | 네 줄을 고친다. 작음 |
| RF-16 | 낮음 | 장애 안내의 '복구 소식 보기'가 바깥 상태 페이지를 연다(ADR-0032) | 주소가 예시 도메인 고정 값이다(SystemNoticeCard.tsx:10) | 눌러도 열리지 않는다. 이번에 하지 않기로 한 일이다(dev-plan §6) | 주소가 없으면 링크를 숨긴다. 작음 |

## 표 2. 앞선 항목의 지금

| 번호 | 지금 | 근거 |
| --- | --- | --- |
| F-01 | 닫힘 | 마이 티켓 카드의 단추 셋과 까닭: WalletTicketCard.tsx:60-86, ticket-wallet/model/ticket-actions.ts |
| F-02 | 일부만 | 길은 이어졌다: quote-cancellation.ts:71-85, cancel-ticket.ts:74-77, TicketCancelLive.tsx의 연기 안내. 남은 것은 RF-02~RF-05 |
| F-03 | 닫힘 | LiveOrderDetail.tsx:246-251 |
| F-04 | 닫힘 | LiveOrderDetail.tsx:279-283 |
| F-05 | 일부만 | 받는 쪽을 이었다: notify-events.handler.ts:22-37, order-notices.ts:135-138. 회차 취소의 환불 계좌 요청은 나가지 않는다(RF-01). 배상 계좌와 팬 취소의 계좌 요청은 나간다 |
| F-06 | 닫힘 | ticket-svc GetOrderTransfers(ticket.grpc.ts:308), notification-intake.ts의 `#eventChangeFacts`, 보유자용 알림 order-notices.ts의 `toHolder` |
| F-07 | 닫힘 | templates/event-change/index.ts에 공연명·일시·금액·마감·판매자 고지. 단추 이름만 다르다(RF-08) |
| F-08 | 닫힘 | 표마다 `REFUND_COMPLETED`(drizzle-cancellation.ts:530·1185), 사건 키로 중복을 가림(order-notices.ts의 discriminator), 겹치는 `REFUNDED`는 알리지 않음 |
| F-09 | 닫힘 | order-notices.ts의 `refundFailureText` |
| F-10 | 닫힘 | 입금 안내·임박·만료·되돌림 넷: order-notices.ts, 보내기 앞에 다시 확인 fan-notification-worker.ts:368 |
| F-11 | 닫힘 | `ISSUE_DELAYED`·`ORDER_COMPENSATED`·`PAYMENT_FAILED`(notify-events.handler.ts:22-46). 1시간 중간 알림은 만들지 않기로 했다(RF-12) |
| F-12 | 닫힘 | ops-svc cs-case-dispatch.ts의 `FAN_NOTICE` → core-svc internal-notify-verification-appeal.controller.ts |
| F-13 | 닫힘 | review/adapters/review-notifier.ts:54, notification-intake.ts:409. 신청인이 고른 곳으로 보낸다 |
| F-14 | 닫힘(두 표시 빠짐) | 공연 취소됨·일정 변경·입장함·퇴장함: wallet-sync/model.ts:112-123. 회수됨·취소 무효는 RF-10 |
| F-15 | 닫힘 | 좌석·게이트·예매번호 wallet-sync/model.ts:69-72, sync.ts:123-125. 예매 확인서 링크 WalletTicketCard.tsx |
| F-16 | 닫힘 | `POST /v1/ticket-cancellations`(refund/inbound/ticket-cancellations.controller.ts), 화면 TicketPicker |
| F-17 | 닫힘 | WalletTicketCard.tsx:73 |
| F-18 | 그대로(이번에 하지 않기로 함) | 웹에 부르는 곳이 없다. dev-plan §6 |
| F-19 | 그대로 | RF-07. 1인 한도는 있다(shop/domain/merch-order.ts:399) |
| F-20 | 닫힘 | shop/application/merch-order-notices.ts, notification-intake.ts:423, d5 §9.1에 줄을 더함 |
| F-21 | 닫힘 | identity-svc grpc-withdrawal-notice.ts → core-svc `accountWithdrawn` |
| F-22 | 닫힘 | notify-events.handler.ts의 `REFRESH_REUSE` → `securitySignedOut` |
| F-23 | 닫힘 | 주소를 암호로 DB에 둔다: notify.module.ts:295 `DrizzleDirectAddresses`, 보낸 뒤 지움 fan-notification-worker.ts:948 |
| F-24 | 닫힘 | 이상 표시·회수 사건을 낸다(ticket-event-outbox.ts:132·137·142), 취소도 낸다(ADR-0674). 내지 않는 넷은 계약에 적었다(ADR-0689) |
| F-25 | 닫힘 | drizzle-compensations.ts의 `saveTransfer`·`settleRequested`가 같은 트랜잭션에서 낸다 |
| F-26 | 문서를 고쳐 맞춤 | asyncapi.yaml:319가 '내지 않는다'고 적는다. 열거 이름은 지우지 않는 규칙이라 남긴다(ADR-0689 결정 3) |
| F-27 | 그대로 | RF-13 |
| F-28 | 그대로 | RF-14 |
| F-29 | 그대로(다섯 가운데 넷) | RF-15. payment.md의 발권 연결 '후속' 글은 이제 없다 |
| F-30 | 닫힘 | 중립 문장: wallet-sync/model.ts:62 |
| F-31 | 닫힘 | drizzle-authority-orders.ts:54, authority-data.grpc.ts:102 |
| F-32 | 닫힘 | policy-doc/model.ts:317의 가상 값, pre-release-checklist.md:59 |
| F-33 | 그대로(이번에 하지 않기로 함) | RF-16 |

모두 33건이다: 닫힘 24, 일부만 2(F-02·F-05), 문서를 고쳐 맞춤 1(F-26), 그대로 6(F-18·19·27·28·29·33). F-18과 F-33은 이번에 하지 않기로 정한 것이다.

## 새 묶음에서 확인했고 맞는 것

- **추가 오픈(ADR-0707)**: 45분 전부터 차례와 동시 입장 목표를 함께 0으로 둔다(admission-ctrl admission-leader.ts:328-331). '곧 입장'에 든 사람은 15분 만료를 세지 않는다(admission-lua.ts `inSoon`). 매진을 일시 매진으로 바꾸고 정각 뒤 1분까지 지킨다(sale-state.ts `awaitsExtraOpen`). 매진 셈에 유보석이 든다(drizzle-event-sale.ts:95). 상세·대기 화면에 시각과 까닭이 보이고, 취소표 신청자에게 이메일과 푸시가 간다.
- **여러 표 넘겨 보이기(ADR-0708)**: 목록과 표 화면 모두에서 닿고, 단추와 밀기가 되고, 몇 번째인지 화면 읽기에 알린다. 묶는 기준만 RF-09다.
- **대기실 공지의 다음 안내 시각(ADR-0709)**: 지난 시각은 파일에서 빼고(queue-svc state.ts:265) 화면도 거둔다(queue-file.ts:93). 공지를 내리거나 시각 없이 바꾸면 함께 지운다(queue-notice.ts:97-105). 좌석 화면은 네 언어, 대기실은 한국어다.
- **낮춘 공제율(ADR-0695)**: 견적·취소·탈퇴·확정 메일이 모두 주문에 적힌 구간을 쓴다.
- **여러 장 취소(ADR-0672)**: 표마다 고정 취소 번호를 쓰고, 티켓 단계만 끝난 앞 시도도 첫 취소로 잇는다.
- **부가 상품 환급(ADR-0674)**: 표 취소 사건을 core-svc가 받아 입장 시작 전이면 환급한다.

의심했다가 버린 것: 양도받은 사람을 읽는 호출에 내부 토큰이 없어 보였지만, 공용 gRPC 클라이언트가 환경 값에서 채운다(platform grpc-channel.ts:160).

## 표 3. 확인 못 한 것

| 무엇 | 왜 |
| --- | --- |
| 화면에서 실제로 누른 모습, 글이 잘리는지 | 화면을 띄우지 않았다 |
| 추가 오픈의 시각마다의 동작이 실제 서버에서 이어지는지 | 코드만 읽었다. 확인할 줄은 docs/review/docker-checklist.md에 있다 |
| 이메일·웹 푸시·알림톡이 실제로 도착하는지, 결제사의 가상계좌 환불 답 | 바깥 계정이 있어야 한다 |
| RF-02의 규모: 연기된 공연에서 입장 시작과 공연 시작 사이가 얼마나 되는지 | 회차마다 다르다. 코드 길이 열려 있는 것만 확인했다 |
| 대기열·좌석의 성능 목표, 셔플 검증 화면의 계산 | 재거나 계산해 보지 않았다 |
| 영어·일본어·중국어 문구의 뜻 | 옮긴 글의 질은 보지 않았다 |
| 매출·정산 쪽으로 넘어간 뒤의 금액 | 파트너와 정산 영역의 몫이다 |

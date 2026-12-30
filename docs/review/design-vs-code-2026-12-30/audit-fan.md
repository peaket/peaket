# 팬 웹·대기열·좌석·구매·결제·환불·알림·계정: 설계와 구현 대조 (2026-12-30)

- **독자와 용도**: 소유자가 승인할 개발 계획서의 재료다. 정본(`docs/`)이 약속한 것과 코드를 견줘 덜 만든 것, 다르게 만든 것, 낡은 문서를 모았다.
- **본 곳**: `console-feedback` 작업 폴더(5972a567b + 미커밋)와 `D:\ticketpass-server`(develop 64dc28e3a). 두 곳의 `apps/web`은 커밋 기준으로 같다. 읽기만 했고 화면을 띄우거나 시험을 돌리지 않았다. 그래서 '그 버튼이 없다'는 코드에서 찾은 결과이고 눌러 본 결과가 아니다.
- **찾은 방법**: ① `openapi`의 팬 경로와 서비스 컨트롤러·화면 코드를 스크립트로 견줌 ② `asyncapi`의 사건 종류마다 내는 곳과 읽는 곳을 찾음 ③ 알림 목록(d5 §9.1)과 알림 종류(`fan-notify.ts`)를 견줌 ④ 의심되는 것은 양쪽 파일을 열어 확인.
- **빼고 센 것**: 문서에 '일부러 하지 않음'이라고 적힌 결정, `unbuilt-2026-12-25.md`에 이미 있는 줄(아래 §3에 따로), 측정·kind·실기기 확인만 남은 줄.
- 갈래: 덜 만듦 / 다르게 만듦 / 문서가 낡음 / 기획 빈틈. 심각도: 높음(돈·보안·개인정보·운영 불가), 중간, 낮음.

## 1. 다른 점

| 번호 | 무엇이 다른가 | 정본 자리 | 코드 자리 | 갈래 | 심각도 | 크기 | 외부 필요 | 추천 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| F-01 | **실제 마이 티켓에 [양도]·[예매 취소] 버튼이 없다.** 취소·양도 화면과 서버는 있는데 들어가는 길이 없다. 버튼은 미리보기(목업) `Wallet.tsx`와 `TicketDetail.tsx`에만 있다. 실제 화면에서 `/cancel`로 가는 링크는 0곳, `/transfer`는 이미 요청 중인 표의 '요청 보기'와 취소 화면 안의 링크뿐이다. 주문 상세도 '티켓 보기'만 있다. 주소를 직접 쳐야 취소할 수 있다 | d5-screen-blueprint.md:1429, 02-requirements.md:55(FR-047), 04-ia-flows-screens.md:510 | apps/web/src/widgets/ticket-wallet/ui/WalletTicketCard.tsx:43-86, apps/web/src/_pages/order-detail/ui/LiveOrderDetail.tsx:280-290(목업은 Wallet.tsx:578-589, TicketDetail.tsx:126) | 덜 만듦 | 높음 | 작음 | 아니오 | 가장 먼저. 마감·받은 표·잠긴 표의 비활성 이유까지 함께 붙인다 |
| F-02 | **연기된 공연의 무공제 환급을 팬이 신청할 길이 없다.** purchase-svc에 받는 기능(gRPC `ApplyEventRefund`, 내부 HTTP `/applications`)은 있지만 부르는 서비스가 하나도 없다. 팬 API(openapi)에도 경로가 없다. 신청 창은 열리고, 신청이 0건인 채 `NOT_APPLIED`로 닫힌다. 일반 취소 견적은 새 날짜로 셈하지만 연기인지는 보지 않는다. 그래서 새 공연일까지 10일이 남지 않으면 최대 90%까지 공제된다 | transfer-refund.md:258·287, d5:1462·1838(`?mode=postponed`), 02-requirements.md:55·74 | services/purchase-svc/src/modules/refund/inbound/event-refund.grpc.ts:220, event-refund.controller.ts:162(부르는 곳은 통합 시험뿐), quote-cancellation.ts:60-78. 화면의 연기 모드는 TicketCancelPage.tsx:76 목업에만 | 덜 만듦 | 높음 | 중간 | 아니오 | 팬 경로 하나(계약·purchase-svc·화면)를 더한다. F-01과 한 묶음 |
| F-03 | **배상금 계좌 입력 화면(SCR-043)에 들어갈 길이 없다.** 주문 상세가 '받을 계좌를 입력해 주세요'라고만 하고 링크가 없다. 목록 API `GET /v1/compensations`는 화면이 부르지 않는다. 요청 알림도 가지 않는다(F-05) | d5:2210, 04-ia:515·519, openapi.yaml:9335 | LiveOrderDetail.tsx:240-248, model/live.ts:257-263. 링크는 목업 rows.ts:65(고정 주소 cmp-0001)뿐 | 덜 만듦 | 높음 | 작음 | 화면은 아니오(실제 송금은 지급대행 계약) | 주문 상세의 배상 줄에 링크를 건다 |
| F-04 | **티켓의 환불 계좌 입력 화면(SCR-060)에 들어갈 길이 없다.** 티켓 주문은 '환불 계좌 입력이 필요합니다. 고객센터에 문의해 주세요'로 끝난다. 굿즈 주문에는 링크가 있다. 가상계좌로 산 팬이 회차 취소 때 돈을 못 받는다 | d5:2211, 04-ia:526 | LiveOrderDetail.tsx:273(티켓)과 :429(굿즈, 링크 있음) | 덜 만듦 | 높음 | 작음 | 아니오 | 굿즈와 같은 링크를 건다 |
| F-05 | **환불 계좌·배상 계좌 요청 알림을 아무도 보내지 않는다.** purchase-svc는 일정대로 `REFUND_ACCOUNT_REQUESTED`·`COMPENSATION_ACCOUNT_REQUESTED`를 내고 재발송 횟수까지 센다. core-svc 알림은 주문 사건 네 종류만 받고 나머지를 버린다. CS 화면에는 '요청을 보냈다'고 남는다 | d5:4435·4437, notify.md:161 | 내는 곳 account-request-notices.ts:75, 버리는 곳 notify-events.handler.ts:19·86 | 덜 만듦 | 높음 | 작음 | 이메일·푸시는 SES·VAPID 운영 값, 알림톡은 심사 | F-03·F-04와 함께 |
| F-06 | **양도받아 표를 가진 사람은 공연 취소·연기를 알 수 없다.** 알림이 결제자 계정에만 간다. 정본은 보유자용 이메일을 따로 보낸다고 적었다 | transfer-refund.md:356, 02-requirements.md:74(FR-055), d5:4436·§9.3 ②④ | outbox-event-refund-fan-notifier.ts:35-45·77(`accountId: payerAccountId`), drizzle-event-refund-targets.ts:66 | 덜 만듦 | 높음 | 중간 | 아니오 | 확정 때 ticket-svc에서 지금 보유자를 읽어 결제자와 다르면 따로 보낸다. notify §4.19가 '결제자에게'로만 적은 것도 맞춘다 |
| F-07 | **공연 취소·연기 이메일에 어느 공연인지 적혀 있지 않다.** 제목은 '공연이 취소되었습니다', 본문은 판정자가 쓴 사유 한 줄뿐이다. 공연명·일시·환급액·환급 마감일·계좌 입력 링크·바뀐 일시·신청 기한·판매자 고지가 없다. 연기 시각과 신청 기한은 변수로 받아 놓고 쓰지 않는다 | d5 §9.3(4591부터 ①~④), 02-requirements.md:124 | services/core-svc/src/modules/notify/domain/fan-notify.ts:645-648, notification-intake.ts:616-623 | 덜 만듦 | 높음 | 중간 | 아니오 | §9.3 문안을 그대로 옮긴 이메일 틀을 만든다(예매 확정 메일 틀 재사용) |
| F-08 | **환급 완료 알림의 금액이 틀리거나 알림이 빠진다.** 회차 취소는 표마다 `REFUNDED`를 내는데 알림의 중복 키가 '종류:주문:계정'이라 첫 표만 나간다. 두 장이면 한 장 값만 적힌다. 팬 취소는 주문의 일부만 취소하면 알림이 없고, 마지막 장을 취소하면 그 장의 금액만 적힌다 | d5:4434, asyncapi.yaml:278(OrderEvent `refundAmount`) | notification-intake.ts:260-261, event-refund-service.ts:1115-1116, outbox-event-refund-fan-notifier.ts:47-49 | 다르게 만듦 | 높음 | 작음 | 아니오 | 오늘 새로 넣은 `REFUND_COMPLETED`(ADR-0670, 취소마다 한 번)로 알리거나 중복 키에 사건 키를 넣는다. 취소 접수·지연·무효 알림도 함께 |
| F-09 | **환급 실패 이메일 본문에 내부 오류 코드가 그대로 나간다**(예 `target-not-found`, `failed`) | d5:4434, notify.md:159, 화면에 코드 이름을 쓰지 않는 규칙 | outbox-event-refund-fan-notifier.ts:52-54, event-refund-service.ts:931, fan-notify.ts:651-652 | 다르게 만듦 | 중간 | 작음 | 아니오 | 코드를 팬 문장으로 바꾸고 모르는 코드는 기본 문장으로 |
| F-10 | **가상계좌 입금 알림이 하나도 없다**(발급·기한 임박·만료·입금 오류 뒤 재입금). 결제 화면은 서버가 허용하면 가상계좌를 보인다 | d5:4427, notify.md:328, payment.md:776 | 알림 종류에 없음(fan-notify.ts:32-78), 사건 `AWAITING_DEPOSIT`·`DEPOSIT_REVERSED`는 notify-events.handler.ts:86에서 버림, CheckoutLive.tsx:592-596 | 덜 만듦 | 높음 | 중간 | 알림톡만 심사 | 만들기 전에는 가상계좌를 끄는 것도 방법이다. 입금 오류 뒤에는 표가 무효가 되는데 팬이 모른다 |
| F-11 | **'결제 완료, 티켓 발급 중'·'결제 취소(발권 불가)'·'결제 결과 확정' 알림이 없다.** 결제 화면은 '결과가 확정되는 대로 이메일과 알림으로 보내 드립니다'라고 약속한다. 확정되면 예매 확정 메일이 가지만, 실패·보상으로 끝나면 아무것도 가지 않는다 | d5:4424-4426, ADR-0106:30 | 내는 곳 purchase-svc ticket-issue.ts:288, 버리는 곳 notify-events.handler.ts:86, 약속 문구 ResultLive.tsx:206·222·236 | 덜 만듦 | 높음 | 작음 | 아니오 | `ISSUE_DELAYED`·`COMPENSATED`와 결과 모름 뒤의 `FAILED`를 받아 보낸다 |
| F-12 | **추가 검증(봇 의심) 재검토 결과를 알리지 않는다.** 화면은 '이메일로 보내고 웹 푸시로도 알려 드립니다'라고 약속한다. 화면을 닫은 사람은 결과를 모른다. 자동 결정의 설명·재검토 결과 통지는 법정 기한(30일)이 있다 | d5:4441, transfer-refund.md 추가 검증 이의 행, 02-requirements.md:54 | services/queue-svc/src/modules/verification/application/appeals.ts:62-100(보안 로그만), 알림 종류 없음, 문구 queue-verify/model/view.ts:86 | 덜 만듦 | 높음 | 중간 | 아니오 | CS 결정 반영이 끝난 뒤 core-svc 알림 입구를 부른다 |
| F-13 | **후기 신고 결과와 권리 침해 삭제 요청 결과를 알리지 않는다.** 화면은 '검토 결과는 알림으로 알려 드립니다'라고 하고, 권리 침해 신청인에게는 알릴 곳까지 고르게 한다. 운영 코드는 로그 한 줄만 남긴다. 글쓴이 쪽 조치 알림은 있다 | d5:4439(채널도 '아직 정하지 않았다'), 02-requirements.md:60, POL-044 | services/core-svc/src/modules/review/adapters/review-notifier.ts:9-20, ReviewModalsClient.tsx:465·470 | 덜 만듦 + 기획 빈틈 | 중간(권리 침해 쪽은 정보통신망법 §44의2 통지라 판매 전 필수) | 작음 | 아니오 | 신청인이 고른 `notifyChannel`로 보낸다. 신고 결과의 채널은 소유자가 정한다 |
| F-14 | **마이 티켓에 '공연 취소됨'·'일정 변경'·'입장함'·'회수됨' 표시가 없다.** 티켓 API에 회차 상태 칸이 없고 화면도 읽지 않는다. 취소된 공연의 표가 환급되기 전까지 '사용 가능'으로 보인다 | d5:1462·267(CMP-028 상태), 04-ia SCR-013 | openapi.yaml:986(`Ticket`에 칸 없음), wallet-sync/model.ts:49-82, 목업만 Wallet.tsx:238-255 | 덜 만듦 | 중간 | 중간 | 아니오 | 회차 공개 요약의 상태를 카드가 읽게 한다. F-02의 [환급 신청] 버튼 자리이기도 하다 |
| F-15 | **마이 티켓 카드에 좌석·게이트·예매번호가 없다.** 같은 공연 두 장이면 어느 표인지 알 수 없다. frontend.md는 '이 판에서는 그리지 않는다'고 적었고 d5는 요구한다. 게이트 구역은 서버가 주는데 카드가 그리지 않는다. 연동 부가 상품과 예매 확인서(판매자 고지)도 없다 | d5:1414·1426-1431, 04-ia SCR-013, frontend.md:851 | WalletTicketCard.tsx:49-57, ticket-svc domain/ticket.ts:489-501(칸을 싣지 않음) | 덜 만듦 | 중간 | 중간 | 아니오 | 주문 읽기에서 좌석 이름을 받아 표에 붙인다. F-01에서 취소할 표를 고르려면 필요하다 |
| F-16 | **예매 취소가 한 번에 한 장뿐이다.** 정본은 여러 장을 골라 재인증 한 번으로 취소한다. 지금은 네 장이면 재로그인 네 번이다 | 04-ia:510 ①, d5:230(17번) | TicketCancelLive.tsx:7, openapi에 일괄 경로 없음 | 덜 만듦 | 중간 | 중간 | 아니오 | F-01 뒤. 그 전에 d5:1843의 '좌석마다 한 번씩 다시 로그인' 문구와 04-ia의 '한 번으로'가 서로 달라 정본부터 하나로 정한다 |
| F-17 | **부가 상품(주차권 등) 화면은 결제 직후 화면에서만 열 수 있다.** 마이 티켓에 입구가 없다 | d5:1429, 04-ia:505, FR-014 | ResultLive.tsx:131만 링크 | 덜 만듦 | 중간 | 작음 | 아니오 | F-01의 버튼 셋을 함께 붙인다 |
| F-18 | **미성년자 계약 취소 확인이 서버에만 있다.** 본인확인으로 나이를 확인하는 API를 부르는 화면이 없다. 지금은 문의 유형 하나로 접수하고 CS가 서류를 화면으로 본다 | identity.md:293-294, openapi.yaml:6718, 02-requirements.md FR-058 | identity-svc verification/inbound/minor-contract.controller.ts:20. 화면 코드 검색 0건 | 덜 만듦 | 중간 | 중간 | 실제 본인확인기관 | 서류 확인 길이 있어 급하지 않다. 만들면 결과를 CS 건에 자동으로 붙이는 것까지 |
| F-19 | **인기 굿즈 대기열이 동작하지 않는다.** `/shop/{상품}/queue`는 실제 주소인데 목업 그림을 그린다. 파트너가 `queueRequired`를 켜도 주문 서버가 입장 토큰을 보지 않는다. 대기열 서버에 상품용 일정이 없다. 단계 줄도 없어 어느 목록에도 잡혀 있지 않다 | 02-requirements.md:49(FR-015), 04-ia:24·505, openapi.yaml:4511·6871, ADR-0238 | apps/web/queue-room/src/main.ts:417, core-svc shop-product.ts:66-164(읽기만), queue-svc에 상품 코드 0건 | 덜 만듦 | 중간 | 큼 | 아니오 | 만들지 뺄지 소유자 결정. 그 전에는 주소를 상품 화면으로 돌리고 `queueRequired` 입력을 막는다 |
| F-20 | **굿즈 주문 확인·입금 안내·발송 알림이 정본에도 코드에도 없다.** 굿즈 알림은 반품 소식뿐이다. 주문서는 'SCR-055·확인 이메일'에 고지를 싣는다고 적었다 | d5 §9.1 표에 굿즈 줄 없음, transfer-refund.md:67('확인 이메일') | fan-notify.ts:74(`MERCH_RETURN_UPDATED`만) | 기획 빈틈 | 중간 | 중간 | 아니오 | 표에 '주문 확인'과 '발송(송장 번호)' 두 줄을 더해 만든다 |
| F-21 | **탈퇴 처리가 끝나면 이메일로 알린다고 하지만 보내지 않는다.** 미룬 탈퇴가 언제 끝났는지 알 수 없다. 끝나면 이메일을 지우므로 지우기 전에 보내야 한다 | 03-policies-glossary.md:159(§1.5 ⑧), identity.md:637('알림 단계가 한다') | 문구 SettingsFlows.tsx:748, identity-svc finish-withdrawals.ts·알림 종류에 없음 | 덜 만듦 | 중간 | 중간 | 아니오 | 병합 통지처럼 주소를 한 번 넘기는 길을 쓰되 F-23의 문제를 먼저 푼다 |
| F-22 | **보안 로그아웃(리프레시 토큰 재사용 탐지) 이메일이 없다.** 계정이 털렸을 때 주인이 받는 유일한 신호다. 세션은 끊는다 | d5:4446, d5:4506 | identity-svc refresh-session.ts:57(세션 종료 사건만), 알림 종류 없음 | 덜 만듦 | 중간 | 작음 | 아니오 | 새 기기 로그인 알림과 같은 길로 사건 하나를 더한다 |
| F-23 | **계정 병합 때 사라지는 계정에 보내는 통지가 파드가 둘이면 실패한다.** 주소를 받은 파드의 메모리에만 둔다. 문서에 '소유자 결정'으로 남아 있다 | notify.md:307·§16('실서비스 배포 전에 넘길 일' ②), POL-034 | core-svc notify/application/absorbed-notices.ts:1-29 | 덜 만듦 | 중간 | 작음 | 아니오 | 암호화해 짧게(예 1시간) 저장하거나 받은 파드가 바로 보낸다. 배포 전 결정 |
| F-24 | **예약한 사건 종류인데 아무도 내지 않는 것(티켓).** `KEY_REGISTERED`·`KEY_REVOKED`·`TRANSFERRED`·`TICKET_RECLAIMED`·`CANCEL_REQUESTED`·`REFUNDED`·`SCAN_FLAGGED`·`SCAN_FLAG_RESOLVED`. 그 결과 입장 분석의 '이상 표시 수'(`flags`)는 늘 0이고, 양도 회수는 부정 예매 조사 기록에 남지 않는다 | asyncapi.yaml:395(TicketEvent enum), offline-gate.md:436, transfer-refund.md:607 | ticket-svc ticket-event-outbox.ts:46(넷만), transfer-events.ts. 읽는 곳 data/models/gold/fct_entry_10min.sql:7, inv-ingest/src/records.ts:241-243 | 덜 만듦(이상 표시·회수) + 문서가 낡음(나머지) | 중간 | 작음 | 아니오 | `SCAN_FLAGGED`·`SCAN_FLAG_RESOLVED`·`TICKET_RECLAIMED`는 내고, 쓸 곳이 없는 다섯은 계약에서 뺀다 |
| F-25 | **`COMPENSATION_PAID`(배상 지급) 사건을 아무도 내지 않는다.** 주문 상세는 '처리 상태가 바뀌면 알림으로 알려 드립니다'라고 한다. 송금 실패 재요청 알림도 없다 | asyncapi.yaml:278(OrderEvent enum), transfer-refund.md:607, d5:4437 | purchase-svc booking/domain/order.ts:99(타입만), refresh-compensation-transfers.ts, 문구 LiveOrderDetail.tsx:245 | 덜 만듦 | 중간 | 작음 | 실제 송금은 지급대행 | 송금 결과를 쓰는 트랜잭션에서 내고 F-05와 함께 알린다 |
| F-26 | **환불 결제 사건은 '내지 않기로' 한 소유자 결정이 있다.** 메인 세션이 고치는 중이라는 `PARTIAL_CANCELED`·환불 `CANCELED`는 2026-12-25 D25-8(라1)에서 정본에서 빼기로 했고, 계약 설명·payment.md·ADR-0670도 그렇게 적었다. purchase-svc는 확정된 주문에 온 취소 결제 사건을 보류로 돌린다 | asyncapi.yaml:313, payment.md:359·369, ADR-0670 '고르지 않은 안', owner-questions-2026-12-25.md:51 | purchase-svc payment-result.ts:9·236 | 문서가 낡음(열거 값만 남음) | 중간 | 작음 | 아니오 | 코드를 더하지 말고 열거에서 `PARTIAL_CANCELED`를 빼는 쪽이 결정과 맞다. 내려면 소유자에게 다시 묻는다 |
| F-27 | 알림 계약의 읽는 곳이 실제와 다르다. `trade.tickets`를 core-svc 알림이 읽는다고 적었지만, 양도 알림은 ticket-svc가 내부 HTTP로 보낸다 | asyncapi.yaml:231, notify.md §2.1 E2 | core-svc consumers/index.ts:18-28(토픽 없음), internal-notify-transfer.controller.ts:14 | 문서가 낡음 | 낮음 | 작음 | 아니오 | 문서를 고친다. notify §4.13은 이미 맞다 |
| F-28 | 화면 표에 가입 때 본인확인이 '선택, 건너뛰기 허용'으로 남아 있다. 실제는 필수다(ADR-0631) | 04-ia-flows-screens.md:495(SCR-005 ⑤) | FR-002(02-requirements.md:36)와 가입 코드가 맞다 | 문서가 낡음 | 낮음 | 작음 | 아니오 | 표를 고친다 |
| F-29 | 이미 만든 것을 '아직 없다'고 적은 줄: ① 대기 중 재평가 격리·사람별 대기 기록(queue-admission.md:183) ② 홈·검색 카드 배지(search.md:79) ③ 발권 연결 '후속'(payment.md:179) ④ ticket-svc 서버 '아직 없어'(payment.md:805) ⑤ 1초 집계 '아직 없고'(queue-admission.md:235) | 왼쪽 자리들 | queue-svc modules/reassess·entry-record·queue-aggregate.ts, core-svc drizzle-search-index.ts:202-227, purchase-svc grpc-ticket-issue.ts | 문서가 낡음 | 낮음 | 작음 | 아니오 | 한 번에 정리 |
| F-30 | 무효가 된 표의 안내가 늘 '입금이 확인되지 않아 티켓이 무효가 되었습니다'다. 공연 시작 뒤의 취소나 발권 막기로도 무효가 된다 | d5 §5.13, asyncapi.yaml:395(VOIDED 설명) | wallet-sync/model.ts:54, ticket-svc drizzle-ticket-store.ts:399 | 다르게 만듦 | 낮음 | 작음 | 아니오 | 까닭을 모르면 중립 문장으로 |
| F-31 | 수사기관 자료 추출이 탈퇴 회원 표시(`retained`)를 늘 '아니오'로 답한다. 보존 표는 2026-12-25에 생겼고 이름·전화는 거기서 읽는다 | data.md:4377-4396, ADR-0430 결정 2 | purchase-svc authority-data/inbound/authority-data.grpc.ts:102-103, drizzle-authority-orders.ts:55 | 다르게 만듦 | 낮음 | 작음 | 아니오 | 보존 표에서 온 행이면 참으로 |
| F-32 | 개인정보 처리방침의 보호책임자·연락처가 '게시 준비 중'이다. 출시 전 확인 목록에는 이 줄이 없고 법률 검토 문서에만 있다 | docs/review/legal/BAT-590-legal-review.md:6·40, POL-023 | apps/web/src/entities/policy-doc/model.ts:317 | 기획 빈틈 | 중간 | 작음 | 소유자가 값을 정함(가상 값 가능) | 가상 사업자 정보로 채우고 pre-release-checklist에 줄을 더한다 |
| F-33 | '복구 소식 보기'가 여는 바깥 상태 페이지가 저장소에 없다. 주소는 예시 도메인 고정 값이다 | ADR-0032:14·26, infra.md:502, 04-ia SCR-059 ④ | SystemNoticeCard.tsx:10. `infra/`·`deploy/`·BUILD_ORDER 검색 0건 | 덜 만듦 | 낮음(데모)·중간(실서비스) | 중간 | GitHub Pages·도메인 | 주소를 설정 값으로 빼고, 없으면 링크를 숨긴다 |

### 정본의 알림 목록(d5 §9.1)과 코드 대조 요약

| 알림 | 코드 |
| --- | --- |
| 오픈 3단계, 취소표, 차례 임박, 예매 확정, 월렛 안내, 입장 키, 양도 7종, 회수, 부정 예매 9종, 예매 제한·소명, 문의 답변, 후기 조치(글쓴이), 새 기기, 광고 동의 둘, 본인확인 만료, 로그인 수단·병합 | 있음 |
| 회차 취소·연기, 환급 완료, 환급 실패 | 있으나 문안·받는 사람·금액이 틀림(F-06~F-09). 이메일만이고 회차 취소에만 알림톡을 더함. d5의 웹 푸시(환급)는 없음 |
| 결제 결과 확정·확인 지연, 발급 중, 결제 취소(발권 불가), 가상계좌 셋, 취소 접수·환급 지연·취소 무효, 환불 계좌, 배상 계좌, 추가 검증 재검토 결과, 후기 신고 결과·권리 침해 결과, 보안 로그아웃 | **없음** |
| 굿즈 주문·발송, 탈퇴 완료 | 목록에도 없음(F-20, F-21) |

## 2. 사건과 읽는 곳의 짝

| 토픽 | 내는데 아무도 쓰지 않음 | 계약에 있는데 아무도 내지 않음 |
| --- | --- | --- |
| `trade.orders` | `REFUND_ACCOUNT_REQUESTED`·`COMPENSATION_ACCOUNT_REQUESTED`(완전히 버려짐), `ISSUE_DELAYED`(분석에만 쌓임) | `COMPENSATION_PAID` |
| `trade.tickets` | 없음 | 여덟 종류(F-24) |
| `trade.payments` | 없음 | `PARTIAL_CANCELED`(결정, F-26). `RESOLVED`는 낸다(drizzle-confirm-jobs.ts:1157) |
| `trade.seats`·`trade.purchase-sessions`·`trade.settlements`·`identity.*`·`support.cases-requested`·`audit.*`·`telemetry.*` | 없음 | 없음(값마다 내는 곳을 찾음) |
| `control.sessions-terminated` | 없음 | `ACCOUNT_LOCKED`는 상수로도 쓰는 곳이 0건. 다른 까닭 값은 있음 |

## 3. 이미 목록에 있는 것(다시 세지 않음)

U-05 공용 멱등 기록, U-09 웹 푸시 속도 조절, U-14 홈 랭킹 파일(develop에서도 파일을 만드는 코드 없음), U-18 5년 지난 주문 삭제, U-31 토스 예치 상점 키. BUILD_ORDER의 GAT-050·055·120·130·310, LCH-080·150은 코드 몫이 끝났다고 적혀 있고 kind·실기기·부하만 남았다. 다만 **GAT-120(연기 신청 기간)은 F-02, GAT-130(계좌 입력 화면)은 F-03·F-04 때문에 끝나지 않았다.**

## 4. 확인하지 못한 것

- 화면을 띄워 누르지 않았다. F-01·F-03·F-04의 '버튼 없음'은 `/cancel`·`/transfer`·`/my/compensations`·`/my/refunds`로 가는 링크를 코드 전체에서 찾은 결과다.
- 실제 결제사·SES·Solapi·본인확인기관에서 어떻게 되는지.
- 서비스별 멱등 기록이 다른 본문을 422로 막는지(U-05).
- 셔플 검증 화면의 계산이 실제 결과와 맞는지, 대기열·좌석의 성능 목표.
- 영어·일본어·중국어 문구의 뜻.

## 5. 확인했고 맞는 것

- SCR-001 홈: 배너·오픈 예정·판매 중·테마·공연장과 배지가 서버에서 온다(랭킹만 U-14).
- SCR-002 공연 상세: 정보·본인확인·사전 검증·오픈 알림·후기가 실제 API에 이어진다.
- SCR-003 검색: 결과와 자동완성이 이어진다.
- SCR-004·039 로그인·연결 제안: 소셜 셋, 연결·따로 만들기가 서버까지 있다(openapi의 link-proposals 두 경로는 웹 앱 서버가 gRPC로 처리).
- SCR-005·006 가입·본인확인: 필수 본인확인과 1년 유효기간, 만료 30일 전 알림이 있다.
- SCR-007·008·018 로비·대기열·매진: 참가·취소·상태 파일·차례 알림·취소표 신청이 있다.
- SCR-009 추가 검증: 이의 제출과 CS 결정 반영까지 있다(결과 알림만 F-12).
- SCR-010 좌석: 홀드·연장·해제·자동 배정·실시간 구독이 있다.
- SCR-011·012 결제·결과: 결제 접수·결과 기다리기·실패 문구가 있다(알림 약속만 F-11).
- SCR-014·041 양도·받기: 서버와 화면이 있다. 받은 요청은 마이 티켓 위에 뜬다(보내는 입구만 F-01).
- SCR-015 굿즈: 장바구니·주문·취소·반품·환불 계좌가 이어진다(대기열만 F-19).
- SCR-016 후기: 쓰기·사진·신고·조치가 있다(결과 알림만 F-13).
- SCR-017·040 계정 설정·로그인 수단: 기기 목록, 원격 로그아웃, 연결·해제, 병합이 있다. 정리 중인 계정은 토큰에서 구매 권한이 빠져 새 구매가 막힌다. 병합은 사라질 계정에 표나 진행 중 주문이 있으면 막아 표를 잃지 않는다.
- SCR-019 셔플 검증: 화면과 API가 있다.
- SCR-038 예매 취소(주소로 들어가면): 견적·재인증·계좌·결과가 있다.
- SCR-042 소명: 예매 제한·회수·부정 예매 세 갈래와 결과 알림이 있다.
- SCR-043·060 계좌 입력: 화면과 서버는 있다(입구가 F-03·F-04).
- SCR-054·072 관심·알림함: 찜·신청·알림함이 이어진다.
- SCR-055 주문 내역: 목록과 상세가 실제 자료다.
- SCR-056 문의: 접수·추가 문의·답변·답변 알림이 있다.
- SCR-057 약관·정책: 문서가 있다(보호책임자 칸만 F-32).
- 회차 취소: 요청·판정·일괄 환불·배상 행·CS 건까지 서버가 있다. 결제자에게 이메일·알림톡이 간다(문안은 F-07).
- 회차 연기: 새 시작·종료·입장 시작이 판매 설정 사본과 티켓의 입장 시각까지 옮겨진다(core drizzle-event-status-store.ts:49-64, ticket event-entry-time.ts). 팬의 환급 신청만 없다(F-02).

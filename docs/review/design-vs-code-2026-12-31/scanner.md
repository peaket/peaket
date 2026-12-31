# 스캐너·매표소·현장: 설계와 코드 최종 대조 (2026-12-31)

- 남은 차이는 **16건**이다. 높음 3, 중간 6, 낮음 7. 앞선 36건은 닫힘 24, 문서를 고쳐 맞춤 2, 일부만 7, 그대로 3이다.
- **RS-1(높음, 돈)**: 종이 표 배상을 한 건이라도 송금하면 그 결과를 적다가 오류가 난다. 그 뒤에 줄 선 온라인 배상까지 결과가 적히지 않는다.
- **RS-2(높음, 판매 멈춤)**: 닫힌 매표소를 다시 여는 버튼이 없다. 연기된 회차는 매표소가 저절로 닫히므로, 새 날짜에 표를 팔 수 없다.
- **RS-3(높음, 돈)**: 연기된 회차에서는 이미 입장한 사람도 공연 시작 전까지 휴대폰으로 취소해 전액을 바로 돌려받는다.
- 코드를 읽어 판단했다. 시험·서버·브라우저는 돌리지 않았다(커밋 4f4adf881 기준).

말 풀이: '배상'은 주최 측 잘못으로 취소됐을 때 표값 말고 더 주는 돈이다. '종이 표로 바꾸기'는 온라인 예매자에게 매표소에서 종이 표를 주는 일이다. '이어진 기기'는 스캐너가 그 표의 QR로 받아 주는 휴대폰이다.

## 표 1. 남은 차이

| 번호 | 심각도 | 설계가 말하는 것 | 코드가 하는 것 | 사용자에게 생기는 일 | 고치는 방법과 크기 |
| --- | --- | --- | --- | --- | --- |
| RS-1 | 높음(돈) | 종이 표 배상도 온라인과 같은 송금 길로 끝까지 간다(ADR-0691 결정 6, docs/features/box-office.md §6.5) | 송금 결과를 적는 `settleRequested`가 같은 트랜잭션에서 주문 알림을 쓴다(services/purchase-svc/src/modules/refund/adapters/db/drizzle-compensations.ts:153-171). 알림은 배상의 `order_id`로 `purchase_order`를 읽는데, 종이 표 배상은 거기에 매표소 판매 번호가 들어 있어 줄이 없다. `orderRowOf(undefined)`가 오류를 던지고 트랜잭션이 되돌아간다(modules/booking/adapters/db/drizzle-orders.ts:191·305-307). 실제 조립은 알림을 켠다(src/relay-app.ts:420-421). 묶음을 도는 쪽도 이 오류를 줄마다 잡지 않는다(modules/refund/application/refresh-compensation-transfers.ts:43-49). 줄은 오래된 차례로 읽어(drizzle-compensations.ts:147) 다음 번에도 같은 줄에서 멈춘다. 통합 시험 BX-T19 ⑨는 알림 없이 조립해 이것을 보지 못한다(test-int/box-office-followup.int.test.ts:53) | 종이 표 배상은 돈이 나갔어도 '송금 요청'에 머문다. 그 뒤의 **온라인 배상도** '송금 완료'가 적히지 않는다. 송금이 실패해도 CS 건이 열리지 않아 못 받은 사람을 아무도 모른다 | 계정이 없는 배상은 알림을 건너뛴다. 줄마다 오류를 잡아 다음 줄로 간다. 통합 시험을 실제 조립(알림 포함)으로 바꾼다. 작음 |
| RS-2 | 높음(판매 멈춤) | 연기되면 매표소를 닫고, '바뀐 날짜가 되면 처음처럼 연다'(ADR-0691 결정 2, box-office.md §8.2, BX-T22) | 서버는 닫힌 매표소를 다시 열 수 있다(services/purchase-svc/src/modules/box-office/application/box-office.ts:60-74). 화면은 상태가 '열기 전'(`READY`)일 때만 [매표소 열기]를 그린다(apps/scanner/src/pages/box-office/ui/OfficeCard.tsx:39). 닫힘(`CLOSED`)이면 책임자에게는 버튼도 설명도 없다. 매표 담당에게는 "다시 팔려면 현장 책임자에게 말해 주세요"라고 한다(같은 파일:45). 열지 못하는 까닭도 서버가 `READY`에서만 준다(box-office.ts:55) | 연기된 회차는 새 날짜에 매표소를 열 수 없다. 실수로 닫은 매표소도 그날 다시 열 수 없다 | 닫힘 상태에도 책임자에게 [다시 열기]를 두고, 서버가 까닭도 함께 준다. 작음 |
| RS-3 | 높음(돈) | 입장 시작 뒤의 취소는 입장 기록을 확인한 다음 돌려주고, 들어왔으면 취소를 무효로 한다(POL-032, ADR-0051). 입장 여부를 가리지 않는 것은 모두에게 돌려주는 **회차 취소**의 까닭이다(docs/features/transfer-refund.md:302) | 연기 환급도 회차 취소처럼 입장 여부를 보지 않고 바로 돌려준다(services/purchase-svc/src/modules/refund/application/cancel-ticket.ts:122, quote-cancellation.ts:84). 신청 기간은 **새 공연의 시작**까지라(관제가 마감을 넘기지 않아 기본값이 쓰인다, ops-svc modules/event-cancellations/application/event-cancellations.ts:198, purchase-svc event-refund-service.ts:1319) 새 날짜의 입장 시간과 겹친다. 티켓 서비스의 취소도 입장 기록을 보지 않는다(services/ticket-svc/src/modules/ticket/adapters/db/drizzle-ticket-store.ts:417-446). RS-4 때문에 들어간 사람의 화면에도 [예매 취소]가 살아 있다. 매표소 종이 표는 입장했으면 거절해 규칙이 서로 다르다(box-office/application/walkup-sales.ts `#voidTickets`) | 새 날짜에 입장한 뒤 자리에 앉아 취소하면 공제 없이 전액을 돌려받는다. 연기 전에 산 사람 모두가 할 수 있다 | 새 날짜의 입장이 시작된 뒤에는 연기 환급도 입장 기록 마감까지 미루고, 입장했으면 무효로 한다. 신청 마감을 입장 시작으로 당기는 길도 있다(소유자가 고른다). 중간 |
| RS-4 | 중간 | 들어간 표는 <입장함 19:02 동문>을 보이고 양도·예매 취소 버튼이 없다(docs/design/d5-screen-blueprint.md:1467) | 회차 상태 '연기'를 입장 기록보다 먼저 본다(apps/web/src/features/wallet-sync/model.ts:118-121). 연기 상태는 새 날짜에도 풀리지 않는다(services/core-svc/src/modules/catalog/adapters/db/drizzle-event-status-store.ts:45, `SCHEDULED`로 되돌리는 코드 없음). 배지가 '일정 변경'이라 취소 버튼도 남는다(apps/web/src/widgets/ticket-wallet/model/ticket-actions.ts:32) | 연기된 공연은 들어가도 '일정 변경'이다. 여러 장을 넘겨 볼 때 들어간 표가 뒤로 가지 않는다. 연기 뒤에 산 표와 신청 기간이 끝난 표에도 "공제 없이 전액 환급"이라고 적는다 | 입장·퇴장 기록을 먼저 보고, 환급 글은 신청할 수 있는 표에만 적는다. 작음 |
| RS-5 | 중간 | 초대권은 환불이 없고 안내에서 영수증과 환불 이야기를 뺀다(ADR-0712 결정 5, apps/scanner/src/features/box-office/ui/PrintDialog.tsx:2 머리 글) | 초대권 화면이 안내 글을 넘기지 않아(apps/scanner/src/pages/invitations/ui/InvitationsBody.tsx:73) 매표소에서 판 표의 안내가 찍힌다(PrintDialog.tsx:29). 초대권용 글 `invitationTicketNotices`는 시험만 부른다. 커밋 3b8b18190(종이 표로 바꾸기)에서 갈라 쓰던 줄이 빠졌다 | 0원 초대권에 "잃어버리면 카드 영수증을 들고 오세요", "환불이나 취소 배상은 이 표와 카드 영수증을 준비해 고객센터로"가 인쇄된다 | 초대권 화면이 `invitationTicketNotices()`를 넘긴다. 작음 |
| RS-6 | 중간 | 연기 전에 산 종이 표는 매표소에서 전액 환불한다(ADR-0691 결정 3). 공제율은 판매자가 낮출 수 있다(ADR-0695, box-office.md §6.4) | 취소 창의 글이 "온라인과 같은 취소 수수료를 뺍니다(공연 당일 90%)" 하나로 박혀 있다(apps/scanner/src/features/box-office/model/box-office-text.ts:68, pages/box-office/ui/SaleDialogs.tsx). 돌려줄 금액을 미리 보이지 않는다. 서버의 계산은 맞다(walkup-sales.ts:163-166) | 책임자가 연기된 표의 관객에게 90%를 뺀다고 말한다. 전액을 받을 사람이 환불을 포기할 수 있다 | 판매 응답에 고객 사정으로 취소할 때의 환불액과 까닭을 싣고 창에 보인다. 작음 |
| RS-7 | 중간(법, 이미 앎) | 매표 담당을 실제로 초대하기 전에 동의 글을 정한다(box-office.md §15, SCR-050) | 동의 글은 '검표 배정과 스캔 기록'만 말한다(services/identity-svc/src/modules/session/application/staff-invitations.ts:11-23). 파트너 명단은 이제 판매·취소·다시 뽑기 수까지 보인다(ADR-0692) | 매표 담당이 알지 못한 채 자기 판매 기록이 파트너에게 간다 | 소유자가 문안을 정하면 글과 판 번호를 바꾼다. 작음 |
| RS-8 | 중간(이미 앎) | 매표소를 운영에 올리기 전에 스캐너 게이트웨이에 기기마다 요청 수 제한을 둔다(docs/review/kubernetes-checklist.md:27) | deploy/gateways/gw-scanner.yaml에 요청 제한이 없다 | 기기 하나가 요청을 쏟아 내도 입구에서 막지 못한다 | 쿠버네티스 단계에서 한다. 작음 |
| RS-9 | 중간(이미 앎) | 실제 결제 단말기 연결, 단말기 등록·배정 화면(box-office.md §15) | 흉내 단말기만 있고 매표 기기 번호를 단말기 번호로 쓴다. 운영 환경에서는 켜기가 503이다 | 실제 회차에서는 매표소 판매를 켤 수 없다 | 결제사 계약과 단말기를 정한 뒤. 큼 |
| RS-10 | 낮음 | 스캐너 기기의 배정 파트너 바꾸기와 퇴역 처리(docs/planning/04-ia-flows-screens.md SCR-053 ③⑥) | 화면도 서버도 없다. d5:235는 '다음 판'으로 적었다. 되찾은 기기의 재등록은 만들었다 | 다른 파트너에게 기기를 넘기려면 폐기하고 새 기기로 등록해야 한다 | 기획 04에도 '다음 판'이라고 적거나 만든다. 중간 |
| RS-11 | 낮음 | 공연이 끝난 회차의 표는 종이로 바꾸지 않는다(box-office.md §7.4 '바꾸지 않는 표') | 회차가 끝났는지 보는 곳이 없다(purchase-svc box-office/application/paper-exchanges.ts:28-41, ticket-svc modules/ticket/domain/paper-exchange.ts:66-74). 스태프 권한이 남는 종료 뒤 2시간 동안 된다 | 끝난 공연의 표가 종이로 나온다. 쓸 곳은 없다 | 종료 시각을 보고 막거나 문서에서 뺀다. 작음 |
| RS-12 | 낮음 | 매표 담당의 판매·취소·다시 뽑기 수와 '확인 필요'를 명단에 보인다(ADR-0692 결정 3) | 같은 계정은 명단의 가장 앞줄에만 기록을 붙이고, 그 줄의 역할이 매표 담당일 때만 판매 기록을 싣는다(services/identity-svc/src/modules/session/application/partner-staff-invitations.ts:190-199) | 취소가 잦던 매표 담당을 해제하고 다른 역할로 다시 초대하면 판매 기록과 '확인 필요'가 사라진다 | 판매 기록은 그 계정의 매표 담당 줄 가운데 가장 앞줄에 붙인다. 작음 |
| RS-13 | 낮음 | 양도할 티켓의 좌석과 게이트를 양도 화면에 보인다(SCR-014 보드) | 실제 양도 화면(TicketTransferLive.tsx)과 받는 화면(TransferOfferLive.tsx)에 좌석이 없다. 미리보기 화면에만 있다 | 여러 장이면 어느 표를 넘기는지 그 화면에서 확인하지 못한다. 월렛 카드에는 좌석이 보인다 | 저장된 카드의 좌석 글을 쓴다. 작음 |
| RS-14 | 낮음 | 월렛 상세에서 예매 확인서(판매자 정보)를 본다(04-ia SCR-013 ⑫) | 예매번호는 카드에 나오고, 결제한 사람에게는 예매 내역 링크가 있다. 받은 표에는 링크도 판매자 정보도 없다(apps/web/src/widgets/ticket-wallet/ui/WalletTicketCard.tsx, `card.received`면 그리지 않음) | 양도받은 사람은 판매자가 누구인지 마이 티켓에서 알 수 없다 | 받은 표에 판매자 상호와 공연 상세 링크를 둔다. 작음 |
| RS-15 | 낮음(이미 앎) | 판 표가 게이트에서 읽히는지의 지표와 경보, 매표소 대시보드 패널(box-office.md §10·§15) | 없다. 문서도 '아직 없다'고 적었다 | 종이 표가 계속 거절돼도 경보가 없다. 거절 사유 건수로만 본다 | 스캐너 텔레메트리와 함께 만든다. 중간 |
| RS-16 | 낮음(글) | 월렛을 열면 입장 기기가 저절로 등록된다(ADR-0493). 화면 이름은 코드와 문서가 같아야 한다 | '이 휴대폰을 입장용으로 등록'을 누른다는 글이 docs/planning/04-ia-flows-screens.md:317, docs/planning/02-requirements.md:90(FR-059), services/ticket-svc/src/modules/ticket/application/device-keys.ts:2에 남았다. 04의 SCR-074는 버튼을 [종이 표로 바꾸기]라고 적었지만 화면은 [예매 찾기]다 | 사용자에게는 영향이 없다 | 글을 맞춘다. 작음 |

## 표 2. 앞선 항목의 지금

번호는 [audit-scanner.md](../design-vs-code-2026-12-30/audit-scanner.md)의 번호다. `t`는 services/ticket-svc/src/modules, `w`는 apps/web/src, `s`는 apps/scanner/src다.

| 번호 | 지금 | 근거 |
| --- | --- | --- |
| 1 | 닫힘 | 발권 때 활성 기기를 잇는다(t/ticket/adapters/db/drizzle-ticket-store.ts:215). 월렛이 이어진 키와 견줘 다시 로그인·부스를 가른다(w/features/wallet-device-key/ticket-connect.ts, ui/TicketQr.tsx:37). 입장 뒤 폐기된 키가 있으면 부스로 보낸다(t/ticket/adapters/db/drizzle-device-key-store.ts `#hadKeyAtEntry`) |
| 2 | 닫힘 | 부스 버튼이 카드에서 QR 자리로 이어지고(w/widgets/ticket-wallet/ui/WalletTicketCard.tsx, TicketQr.tsx `BoothCard`), 부스 등록이 계정 기기 키를 쓴다(BoothReissueLive.tsx:154) |
| 3 | 닫힘 | 1분마다 core-svc의 시각으로 옮긴다(services/identity-svc/src/modules/session/application/follow-event-schedule.ts, main.ts의 배경 작업) |
| 4 | 닫힘 | 취소 견적과 취소가 연기 환급으로 돈다(cancel-ticket.ts:73-77, quote-cancellation.ts). 새로 생긴 문제는 RS-3 |
| 5 | 닫힘 | 월렛 카드에 [양도하기]·[부가 상품]·[예매 취소](WalletTicketCard.tsx `TicketActionRow`). 주문 상세는 표마다 티켓 화면으로 잇는다(LiveOrderDetail.tsx:292) |
| 6 | 닫힘 | 거절된 환불을 CS 건으로 열고(purchase-svc box-office/application/walkup-watch.ts) 결제 도구가 새 시도 번호로 보낸다(walkup-refund-ops.ts, payment-svc domain/payment-tool.ts:230) |
| 7 | 닫힘 | 그 회차에서 맡았던 배치 이력과 견준다(t/scanner/adapters/db/drizzle-scanner-gate-store.ts:161, drizzle-scanner-shift-store.ts `placementHistoryOf`) |
| 8 | 닫힘 | 유일 제약이 '배정됨'만 센다(identity-svc adapters/db/schema.ts:291) |
| 9 | 닫힘 | 모르는 표의 상태·키 변경이 오면 전체 목록을 다시 받는다(s/entities/event-package/model/package-state.ts `KEY_REGISTERED`·`TICKET_STATUS`) |
| 10 | 일부만 | 월렛 카드에 좌석·게이트·예매번호가 나온다(wallet-sync/model.ts `seatTextOf`). 양도 화면은 그대로다(RS-13) |
| 11 | 닫힘 | ticket-svc가 세고 명단에 붙인다(t/scanner의 `staffScanCounts`, StaffRoster.tsx). 역할을 바꾼 매표 담당의 예외는 RS-12 |
| 12 | 일부만 | 폐기한 기기를 같은 ID로 되살린다(t/scanner/adapters/db/drizzle-scanner-device-store.ts:95, 관제 DeviceDetail.tsx [되찾은 기기 다시 등록하기], RB-22). 배정 변경과 퇴역은 없다(RS-10) |
| 13 | 일부만 | 닫기, 옛 날짜로 열기 막기, 전액 환불은 있다(walkup-sale-runner.ts `#closePostponedEvents`, box-office.ts `isDateStale`). 새 날짜에 다시 여는 버튼이 없다(RS-2) |
| 14 | 일부만 | 접수와 다른 사람의 송금은 있다(paper-ticket-claims.ts, 관제 PaperTicketPanel·PaperCompensationPanel). 송금 결과가 적히지 않는다(RS-1) |
| 15 | 닫힘 | 지표 여섯(adapters/prom-walkup-signals.ts)과 경보 넷(deploy/platform/observability/alerts/box-office.yaml). 남은 줄은 RS-15 |
| 16 | 닫힘 | 담당자 기록, 끝나지 않은 판매 알림(CS·파트너), CSV 내려받기(BoxOfficeSalesDownload.tsx), 취소 미리보기(drizzle-walkup-sales-in-event.ts → 관제 PreviewPanel) |
| 17 | 일부만 | 종이 표에 판매자 상호가 찍힌다(http-event-owners.ts `sellerNameOf`, box-office-text.ts). 동의 글은 그대로다(RS-7) |
| 18 | 그대로 | 결제사 계약을 기다린다(RS-9) |
| 19 | 닫힘 | 경보 넷이 있고(ops-100.yaml:137·149·161·173) 그 지표를 ticket-svc가 낸다(start.ts:471·774·780). 지표가 없던 규칙 둘은 지웠다 |
| 20 | 닫힘 | 배치 없는 기기도 기기 목록과 구역을 받는다(t/ticket/adapters/db/drizzle-booth-store.ts `gateStatus`, s/pages/manage/ui/ManageScreen.tsx `UnplacedCard`) |
| 21 | 일부만 | 배지가 늘고 무효 글이 중립으로 바뀌었다(wallet-sync/model.ts). 연기된 회차에서는 입장함이 보이지 않는다(RS-4). '취소 무효'·'회수됨'은 따로 없고 중립 글이다 |
| 22 | 그대로 | RS-8 |
| 23 | 문서를 고쳐 맞춤 | offline-gate.md:188 '판정은 막지 않는다' |
| 24 | 일부만 | 02의 FR-012·013과 offline-gate.md는 고쳤다. 남은 셋은 RS-16 |
| 25 | 문서를 고쳐 맞춤 | offline-gate.md §6.4의 8번이 화면 안내만 말한다 |
| 26 | 닫힘 | 근무 준비에 공연 제목과 시작이 나온다(SetupScreen.tsx `eventTextOf`). 진행률은 문서에서 뺐다 |
| 27 | 닫힘 | 제목을 '이 구역의 이상 표시'로 바꾸고 책임자만으로 맞췄다(SyncScreen.tsx:191, 04-ia SCR-035) |
| 28 | 닫힘 | 버튼과 결과가 같은 말이고, '몰랐음'은 중복 입장에만 붙는다(manage-model.ts `FLAG_STATUS_LABEL`·`flagsViewOf`) |
| 29 | 닫힘 | 부스 탭의 안내 한 줄(manage-parts.tsx:582) |
| 30 | 닫힘 | 환경 값 `PEAKET_SCANNER_MIN_APP_VERSION`, 기본 1.5.0(ticket-svc config.ts:66·81). 앱도 1.5.0이다 |
| 31 | 닫힘 | 목록을 다시 받으면 표시를 푼다(uploader.ts:105, live-runtime.ts:564) |
| 32 | 닫힘 | 큐 비움 보고를 함께 읽는다(drizzle-booth-store.ts:103) |
| 33 | 닫힘 | 로그인 여부(t/scanner/application/partner-gate.ts:63, 파트너 model/gate-view.ts:111, 메시 허용 policies.yaml:557) |
| 34 | 닫힘 | 판매 현황과 공연 결과에 매표소 몫(apps/partner/src/widgets/box-office-share) |
| 35 | 닫힘 | 예매번호는 카드에, 예매 확인서는 예매 내역 링크로 본다. 양도받은 사람에게 남은 몫은 RS-14 |
| 36 | 그대로 | BUILD_ORDER.md:787·788이 열려 있다. 만들 것이 아니라 확인할 것이라 표 3에 둔다 |

## 새 결정(ADR)마다 견준 결과

| 결정 | 맞는 것 | 다른 것 |
| --- | --- | --- |
| ADR-0685 | 결정 1~5 모두 | — |
| ADR-0686 | 결정 1~3 모두. 대리 세션은 본인 세션을 끝내지 않는다 | — |
| ADR-0687 | 결정 1~6 모두 | — |
| ADR-0688 | 결정 1~4. 답이 없으면 칸을 비운다 | RS-12 |
| ADR-0689 | 세 사건을 같은 트랜잭션에서 낸다 | — |
| ADR-0690 | 거절 건, 새 시도 번호, 알림, 지표, 경보 | — |
| ADR-0691 | 닫기, 전액 환불, 영수증 확인, 접수한 사람은 보내지 못함 | RS-1, RS-2, RS-6 |
| ADR-0692 | 미리보기, CSV, 명단, 나눠 보기, 상호 | RS-12 |
| ADR-0708 | 세 값 확인, 시도 제한, 키 폐기, 옛 종이 거절, 다시 뽑기는 책임자만, 분당 8명 | RS-4(넘겨 보기의 차례), RS-11 |
| ADR-0712 | 발행, 10% 상한, 가린 이름, 거두기, 한 달 뒤 지우기, 회차 취소 때 무효 | RS-5 |
| ADR-0648 | 열기 확인, 좌석 잡기, 결제 확인, 권한 나누기, 게이트웨이 경로 | RS-2, RS-9 |

## 표 3. 확인 못 한 것

| 무엇 | 까닭 |
| --- | --- |
| RS-1~RS-3을 실제로 돌린 결과 | 시험과 서버를 돌리지 않았다. 고치기 전에 실패하는 시험을 먼저 쓴다 |
| 송금이 실제로 '완료'나 '실패'로 바뀌는 때 | 실제 지급대행이 아직 없다. RS-1은 결과가 오면 생긴다 |
| 종이 표의 인쇄 크기와 인식률, 스캐너의 판정 시간, iPhone 홈 화면 월렛 | 실제 기기가 있어야 한다 |
| 실제 본인확인기관을 거친 부스 재발급, 실제 단말기의 부분 취소 | 외부 계약이 필요하다 |
| 양도 부하 시험(R-T5), 양도 사건의 실제 Kafka 왕복, 실제 소셜 재인증 창 | 앞선 36번 그대로다 |
| 서비스 사이를 잇는 끝에서 끝 확인 | docs/review/docker-checklist.md의 2026-12-31 줄들이 '열림'이다. 매표소 환불 거절, 종이 표 접수, 초대권, 종이로 바꾸기가 든다 |

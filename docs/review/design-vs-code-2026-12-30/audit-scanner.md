# 스캐너·현장 입장·매표소·티켓·현장 스태프: 설계와 구현 대조 (2026-12-30)

- **독자와 용도**: 소유자가 승인할 개발 계획서의 재료다.
- **본 곳**: `D:\ticketpass\.claude\worktrees\console-feedback`(표의 줄 번호는 이 폴더 기준)와 `D:\ticketpass-server`(develop). 이 범위에서 두 폴더가 다른 것은 매표소 좌석 사건·발권 사건(ADR-0670, 작업 폴더가 새 것)과 관제 입장 지표(develop이 새 것)뿐이고, 아래 항목의 코드는 두 폴더가 같다.
- **확인 방법**: 코드와 정본을 직접 열어 견줬다. 서버·데이터베이스·브라우저는 켜지 않았다. 9번은 짧은 스크립트로 스캐너 앱의 실제 함수를 돌려 재현했고, 나머지는 코드를 읽어 판단했다.
- **세지 않은 것**: 문서가 일부러 하지 않는다고 적은 것(기기 인증서 mTLS 선택지, 현금 결제, 끊긴 매표소 판매, 스탠딩 구역, 늦은 오프라인 스캐너가 옛 QR을 통과시키는 한계 등).
- '이미 앎' 표시는 정본이나 확인 목록이 스스로 '아직 없다'고 적은 것이다.

## 1. 다른 점

### 높음 (돈·보안·개인정보·운영 불가)

| 번호 | 무엇이 다른가 | 정본 자리 | 코드 자리 | 갈래 | 심각도 | 고칠 크기 | 외부 계정·AWS·계약·단말기 | 추천 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | **입장이 시작된 뒤 월렛을 처음 연 관객에게 게이트에서 거절될 QR을 정상처럼 보인다.** 입장 시작 뒤에는 서버가 그 표에 키를 잇지 않고 '동결'로 세기만 한다. 월렛은 표마다 키가 이어졌는지 모르고, 기기가 활성이면 QR을 그린다. 스캐너는 '키가 아직 반영되지 않았습니다'로 거절한다. 안내 글은 "기존에 등록된 기기에서만 QR이 열립니다"인데 등록된 기기가 없는 표에도 이 글이 나온다. 앞 설계의 '재인증 뒤 첫 등록'은 서버에 남아 있지만 실제 월렛이 부르지 않는다. 다른 공연 때 이미 기기를 등록한 사람도, 예매 뒤 월렛을 한 번도 열지 않았으면 같다(발권 때 활성 기기 키를 잇지 않는다) | docs/features/offline-gate.md:72·76, docs/planning/02-requirements.md:46(FR-012), docs/adr/0493-account-admission-device-registry.md 결정 2 | services/ticket-svc/src/modules/ticket/adapters/db/drizzle-admission-device-store.ts:106-109, apps/web/src/features/wallet-device-key/ui/DeviceQr.tsx:101·601-610, apps/web/src/features/admission-device/client.ts:121-130 | 기획 빈틈(ADR-0493이 이 경우를 정하지 않음) | 높음 | 중간 | 아니오 | ① 발권 때 계정의 활성 기기 키를 바로 잇는다 ② 입장 시작 뒤 키가 한 번도 없던 표는 재인증 뒤 첫 연결을 허용한다(소유자 결정) ③ 이 기기 키와 이어지지 않은 표는 QR 대신 할 일을 보인다 |
| 2 | **부스 재발급으로 들어가는 길이 실제 월렛에 없고, 마쳐도 월렛은 다른 키의 QR을 보인다.** 표 카드가 '현장 부스에서 다시 받기' 버튼을 넘기지만, 실제 월렛이 쓰는 QR 부품이 그 값을 받지 않는다(옛 부품만 받는다). `/reissue`로 가는 다른 링크는 없다. 부스에서 등록한 키는 표마다의 저장소에 들어가는데 월렛 QR은 계정 기기 키로 서명하므로, 재발급 화면을 벗어나면 다시 거절될 QR이 나온다 | offline-gate.md:414-420(§9.1), docs/planning/04-ia-flows-screens.md:503(SCR-013 ⑩) | apps/web/src/widgets/ticket-wallet/ui/WalletTicketCard.tsx:58-71, DeviceQr.tsx:101(실제는 AccountDeviceQr)·110·534·601, apps/web/src/widgets/ticket-wallet/ui/BoothReissueLive.tsx:196-216(표마다의 키) | 다르게 만듦(ADR-0493으로 바꾸며 끊김) | 높음 | 중간 | 실제 본인확인기관은 끝 확인에만 | 1번과 한 작업으로 묶는다. 입장 시작 뒤 키가 맞지 않는 표에 부스 버튼을 보이고, 부스 등록은 활성 기기 키로 하거나 월렛이 표의 부스 키를 먼저 쓰게 한다 |
| 3 | **공연을 연기하거나 입장·종료 시각을 바꿔도 현장 스태프의 권한 시간이 따라 바뀌지 않는다.** 초대할 때의 시각을 적어 두고 고치는 코드가 없다. 연기하면 옛 날짜에 배정이 '종료'가 되고, 새 날짜에는 아무도 스캐너에 로그인하지 못한다. 다시 초대해도 8번 결함 때문에 수락이 409다. 매표 담당도 같다 | docs/planning/03-policies-glossary.md:45(POL-031, 입장 3시간 전~종료 2시간 뒤), docs/features/transfer-refund.md:330(연기 때 따라 바뀌는 곳 목록에 스태프가 없음) | services/identity-svc/src/modules/session/application/partner-staff-invitations.ts:135-136(적는 곳은 이곳뿐), application/check-scanner-session.ts(배정의 시각으로 판정). identity-svc에서 연기·일정 변경을 받는 코드를 찾지 못함(grep) | 기획 빈틈 | 높음 | 중간 | 아니오 | 회차 시각은 core-svc에서 읽고, 연기·시각 변경 때 살아 있는 배정과 세션의 시간을 함께 옮긴다. 8번과 같이 한다 |
| 4 | **연기된 공연의 환급을 신청할 길이 없다.** purchase-svc의 내부 함수만 있고 부르는 곳, 공개 API, 화면이 모두 없다. 연기 환급 화면은 목업 상태로만 있다. 연기된 뒤 팬이 보통의 예매 취소를 하면 사유가 '팬 사정'으로 고정되어 공제 규칙을 탄다 | transfer-refund.md:257·286, docs/design/d5-screen-blueprint.md:1838·1857(SCR-038 연기 환급) | services/purchase-svc/src/modules/refund/inbound/event-refund.grpc.ts:220(부르는 곳 0), inbound/ticket-cancellation.controller.ts:129, apps/web/src/_pages/ticket-cancel/ui/TicketCancelPage.tsx:76(목업), docs/api/openapi.yaml에 경로 없음 | 덜 만듦(서버만) | 높음(돈) | 중간 | 아니오 | 신청 API와 SCR-038 연기 모드, 월렛·주문 상세의 입구를 만든다. 환불 쪽 조사와 겹치면 그쪽 번호로 합친다 |
| 5 | **실제 팬 화면에 예매 취소와 양도로 들어가는 버튼이 없다.** 두 화면과 서버는 만들어졌는데, 월렛 카드·티켓 상세·주문 상세의 실제 화면에 링크가 없다. 버튼은 목업(`Wallet.tsx`, `TicketDetail.tsx`)에만 있다. 실제 월렛은 이미 보낸 양도 요청이 있을 때만 '요청 보기'를 보인다. 주소를 직접 쳐야 열린다. 월렛 목록에서 티켓 상세로 가는 링크도 없다 | 04-ia-flows-screens.md:503(SCR-013 ③), 02-requirements.md:47(FR-013)·55(FR-047) | WalletTicketCard.tsx:41-86, apps/web/src/_pages/order-detail/ui/LiveOrderDetail.tsx:279-288, 목업 apps/web/src/widgets/ticket-wallet/ui/Wallet.tsx:578·589와 order-detail/ui/TicketDetail.tsx:126. apps/web/src에서 '/transfer'·'/cancel' 링크를 모두 찾아 확인 | 덜 만듦(잇기 빠짐) | 높음(환불받을 권리) | 작음 | 아니오 | 가장 먼저 고친다. 월렛 카드·상세·주문 상세에 두 버튼을 넣고 마감·잠금·받은 표 규칙대로 끈다 |
| 6 | **매표소 환불을 결제사가 거절하면 그대로 끝난다.** 상태를 '실패'로 적고 다시 보지 않는다. CS 처리함 건, 다시 보내는 도구, 경보가 없고 서버 로그 한 줄만 남는다. 스캐너 화면은 "PEAKET 운영팀에 알려 주세요"라고 하는데 운영 화면에서 그 건을 볼 곳이 없다. 회차 취소로 한꺼번에 환불할 때도 같다. 구매자를 모르므로 먼저 연락할 수도 없다 | docs/features/box-office.md:173(회차 취소 전액)·178(환불은 취소 재시도에 맡긴다), §15 '아직 없는 것'은 지표·경보만 적고 이 길은 적지 않음 | services/purchase-svc/src/modules/box-office/application/settle-walkup-sale.ts:107-109, adapters/db/drizzle-walkup-sale-store.ts `setRefundStatus`(PENDING일 때만, 다음 시각 비움), apps/scanner/src/pages/box-office/ui/SalePanel.tsx `CanceledStep` | 덜 만듦 | 높음(돈) | 중간 | 흉내 서버로 만들 수 있음. 실제 단말기는 계약 뒤 | 실패하면 CS 건을 열고, 운영 결제 도구(다시 보내기)가 매표소 판매도 받게 한다 |
| 7 | **배치를 바꾼 스캐너가 늦게 올린 정상 입장이 '다른 게이트'로 거절 처리된다.** 서버가 기록을 찍은 때의 배치가 아니라 올라온 때의 배치와 견준다. 스캐너는 배치 변경을 60초마다 받으므로, 책임자가 구역이나 모드를 바꾸면 그 사이에 찍은 입장과 끊긴 동안 쌓인 입장이 거절로 남는다. 이상 표시도 달지 않는다. 그 표는 '입장 기록 없음'이 되어 중복 입장을 찾지 못하고, 입장 뒤 취소하면 환급되며, 매표소 표도 '입장 안 함'으로 보고 취소·환불된다. ADR-0642는 구역이 틀렸으면 배치를 바꾸라고 안내한다 | offline-gate.md:247(현장 판정)·318-324(서버 판정 표에 구역 재판정이 없음)·284·292(기록을 버리지 않는다) | services/ticket-svc/src/modules/scanner/application/scanner-gate.ts:194, adapters/db/drizzle-scanner-gate-store.ts:163-164·184. 거절 자체는 시험이 고정한 동작이다(services/ticket-svc/test/scanner-gate.test.ts:287) | 다르게 만듦 | 높음 | 중간 | 아니오 | 배치의 바뀐 이력(시각)과 견주거나, 스캐너가 통과시킨 기록은 입장으로 세고 이상 표시만 단다(옛 키 통과를 다루는 ADR-0542와 같은 방식) |

### 중간

| 번호 | 무엇이 다른가 | 정본 자리 | 코드 자리 | 갈래 | 심각도 | 고칠 크기 | 외부 계정·AWS·계약·단말기 | 추천 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 8 | **해제한 스태프를 같은 회차에 다시 초대해도 수락할 수 없다(알려진 결함, 그대로 있음).** 유일 제약이 상태를 보지 않아 해제·종료된 행과도 부딪히고, 받는 사람에게는 "이미 이 회차에 배정된 계정"이라는 틀린 글이 나온다. 역할을 바꾸려면 해제 뒤 다시 초대해야 하므로 역할 변경도 막힌다. 시험용 메모리 저장소는 '배정됨'만 봐서 단위 시험이 이 결함을 잡지 못한다. 파트너 화면은 "다시 맡기려면 새로 초대하고"라고 안내한다 | docs/design/d5-screen-blueprint.md:3131, docs/features/identity.md:506(회차·계정마다 배정 하나) | services/identity-svc/src/modules/session/adapters/db/schema.ts:290(마이그레이션 0031), adapters/db/drizzle-staff-assignment-store.ts:261, adapters/memory-staff-assignment-store.ts:212, apps/partner/src/_pages/field-staff/ui/RevokeConfirm.tsx:28 | 다르게 만듦 | 중간(3번과 겹치면 운영 불가) | 작음 | 아니오 | 유일 제약을 '배정됨' 상태에만 건다(부분 유일). 메모리 저장소와 같은 계약 시험을 둔다 |
| 9 | **공연 당일 늦게 발권된 온라인 표를 스캐너가 끝까지 모른다.** 온라인 표의 발권은 상태 변경으로만 알리는데, 앱은 목록에 없는 표의 상태·키 변경을 버리고 전체 목록 다시 받기도 요청하지 않는다. 결과를 모르던 결제가 당일 승인되거나 CS가 다시 발권한 표가 여기에 든다. 게이트에서 '발권되지 않은 티켓'으로 거절되고 책임자의 예외 통과에서도 찾을 수 없다. '지금 동기화'로는 풀리지 않고, 준비가 끝난 화면에는 '목록 다시 받기' 버튼이 없다(앱을 새로 열거나 다시 로그인해야 한다) | box-office.md:78(결과 모르던 온라인 결제는 구매자가 그대로 갖는다), offline-gate.md:230(온라인 표는 하루 전에 끝난다고 전제) | services/ticket-svc/src/modules/ticket/domain/ticket.ts:724-728, apps/scanner/src/entities/event-package/model/package-state.ts:137-150·181-192. 실제 함수로 재현함: 목록에 없음, 다시 받기 표시 거짓, 예외 통과 찾기 0건 | 기획 빈틈 | 중간 | 작음 | 아니오 | 온라인 발권도 새 표 변경분으로 싣거나, 모르는 표의 변경을 받으면 전체 목록을 다시 받게 한다. 옛 앱도 지켜야 하므로 뒤의 것을 먼저 한다 |
| 10 | **월렛 카드에 좌석과 입장 게이트가 없다.** 게이트 구역은 서버가 주고 기기에 저장까지 하는데 그리지 않는다. 좌석 이름은 이제 표에 저장하는데(F-05-12) 월렛 응답에 싣지 않는다. 여러 장이면 어느 표인지 가릴 수 없고, 책임자의 예외 통과는 '관객 월렛의 좌석 표시로 찾는다'고 되어 있어 쓸 수 없다. 양도 화면도 좌석을 보이지 않는다 | 04-ia-flows-screens.md:503(SCR-013 ①), offline-gate.md:424(예외 통과)·81 | apps/web/src/features/wallet-sync/sync.ts:123, features/wallet-sync/model.ts(카드에 칸 없음), WalletTicketCard.tsx, services/ticket-svc/src/modules/ticket/domain/ticket.ts `walletListItemOf`. docs/frontend.md:851은 '좌석 이름은 ticket 데이터에 없어'라고 적음(낡음) | 덜 만듦, 문서도 낡음 | 중간 | 작음 | 아니오 | 5번과 함께 한다 |
| 11 | **스태프마다의 스캔 건수와 예외 통과 건수가 파트너 화면에 없다.** 목업에만 있고 서버 응답에도 없다. 그런데 초대 동의 글은 이 건수를 파트너에게 제공한다고 알린다 | 04-ia-flows-screens.md:541(SCR-037 ⑤), d5-screen-blueprint.md §6.11 ③, services/identity-svc/src/modules/session/application/staff-invitations.ts `STAFF_PROVISION_NOTICE` | apps/partner/src/_pages/field-staff/ui/StaffRoster.tsx(칸 없음), 목업 StaffPanel.tsx, docs/api/openapi.yaml `StaffAssignment` | 덜 만듦 | 중간 | 중간 | 아니오 | ticket-svc가 스태프 계정마다 세어 주고 identity-svc 명단과 합친다 |
| 12 | **폐기한 스캐너를 되찾아도 남은 입장 기록을 정해진 절차로 올릴 수 없다.** 정본과 분실 대응 절차서는 '재등록한 뒤 남은 기록을 올린다'인데, 폐기한 기기에는 등록 코드를 다시 만들 수 없고 화면도 새 기기로 등록하라고 한다. 새 기기로 등록하면 그 회차 배치가 없어 403이고, 책임자의 예외 통과 기록은 옛 기기 ID에 묶여 늘 403이다. 배정 파트너 바꾸기와 퇴역 처리도 화면·서버 모두 없다(목록 거르기에 '퇴역'만 있음) | offline-gate.md:296, docs/runbooks/RB-22.md 즉시 조치 3, 04-ia-flows-screens.md:560(SCR-053 ③⑥), d5-screen-blueprint.md §1.6의 22번(API 없음으로 남아 있음) | services/ticket-svc/src/modules/scanner/application/scanner-devices.ts `issueCode`(ACTIVE만), adapters/db/drizzle-scanner-device-store.ts `bindCredential`(ACTIVE만), apps/console-host/src/pages/scanner-devices/ui/DeviceDetail.tsx:64 | 덜 만듦 | 중간 | 중간 | 아니오 | 같은 기기 ID로 되살리는 '회수 재등록'을 만든다. 퇴역과 배정 변경은 그다음 |
| 13 | **당일 연기한 회차의 매표소 처리가 없다.** 회차 취소만 매표소를 닫고 전액 환불한다. 연기하면 매표소가 '판매 중'으로 남고, 바뀐 날짜의 온라인 판매와 때가 겹칠 수 있다(좌석 이중 판매는 데이터베이스가 막는다). 종이 표를 산 사람은 신청 환급을 할 수 없고, 책임자가 할 수 있는 것은 공제가 붙는 '고객 사정'이나 '담당자 실수'뿐이다 | box-office.md:266('회차 취소·연기' 때 바로 닫는다)·311(종이 표를 새 날짜에 쓰는지 미정) | services/purchase-svc/src/modules/box-office/adapters/db/drizzle-walkup-sale-store.ts:381-386과 `eventCancelled`(`CANCEL`만), domain/walkup-sale.ts `canCancel` | 기획 빈틈 | 중간(돈) | 중간 | 아니오 | 먼저 소유자가 정한다: 새 날짜에 표를 그대로 쓰는지, 원하는 사람은 언제까지 어디서 전액 환불받는지 |
| 14 | **회차 취소 배상금을 종이 표로 접수받는 길이 없다.** 배상 대상은 온라인 주문에서만 만든다 | box-office.md:176·266 | services/purchase-svc/src/modules/refund·booking에서 매표소 판매를 배상 대상으로 만드는 코드를 찾지 못함(grep) | 기획 빈틈 | 중간(돈) | 중간 | 배상 송금은 결제사 계약 | §15 '아직 없는 것'에 먼저 적고, 접수 방법(표 번호 + 카드 영수증 확인)을 정한다 |
| 15 | **매표소의 지표와 경보가 없다(이미 앎).** 로그 세 종류만 남는다. 결과를 모르는 결제, 환불 실패, 열지 못한 매표소를 아무도 알지 못한다 | box-office.md §10·:352 | `walkup_`으로 시작하는 지표가 코드와 deploy에 없음(grep) | 덜 만듦 | 중간 | 중간 | 아니오 | 6번과 함께 한다 |
| 16 | **매표소의 뒤처리 화면이 없다(이미 앎).** ① 담당자마다의 취소 비율·다시 뽑기 횟수 ② 권한 시간이 끝나도 정리되지 않은 판매를 파트너와 CS에 알리기 ③ 파트너의 현장 판매 기록 내려받기 ④ 관제 회차 취소 미리보기의 현장 판매 장수·금액 | box-office.md:353-355(§8.1·§8.2·§8.3·§6.4) | apps/partner/src/_pages/field-staff/ui/LiveBoxOfficePanel.tsx(합계만), services/ops-svc에 매표소 판매를 읽는 코드 없음 | 덜 만듦 | 중간 | 중간 | 아니오 | ②와 ④를 먼저(돈이 걸린다), ①과 ③은 뒤 |
| 17 | **실제로 팔기 전에 정해야 할 매표소 글 둘(이미 앎).** 종이 표에 판매자 상호가 없고, 매표 담당 초대의 동의 글이 판매 기록을 말하지 않는다 | box-office.md:347·356, 04-ia-flows-screens.md:516(SCR-050 ③④) | apps/scanner/src/pages/box-office/ui/PrintDialog.tsx `PaperSheet`, staff-invitations.ts `STAFF_COLLECTION_NOTICE` | 덜 만듦 | 중간(법) | 작음 | 법률 확인 | 동의 글은 소유자가 문안을 정한다. 상호는 회차 공개 요약의 판매자 이름을 쓴다 |
| 18 | **실제 단말기 연결, 단말기 등록·배정 화면이 없다(이미 앎).** 지금은 매표 기기 번호를 단말기 번호로 쓴다. 운영 환경에서는 켜기가 503이다 | box-office.md:344·351 | services/payment-svc `onsite-payments.ts`, services/pg-simulator | 덜 만듦 | 중간 | 큼 | **결제사 계약과 실제 단말기** | 계약 전에는 하지 않는다. 화면과 표는 단말기를 고른 뒤 |
| 19 | **입장 현장의 경보 규칙이 비어 있다.** 정본이 정한 '마감을 알리지 못함', '회차 끝 시각을 모름', '미보고 건을 보내지 못함', '입장 키 알림 밀림' 경보의 규칙 파일이 없다. 반대로 규칙이 있는 스캐너 동기화 지연·중복 입장 급증은 그 이름의 지표를 내는 코드가 없다. 뒤의 둘은 서비스가 관제 경보로 직접 보내는 길이 따로 있어 관제에는 뜬다 | offline-gate.md:383-391(§7.4)·448(§10.1), docs/observability.md:573 | deploy/platform/observability/alerts/ops-100.yaml:138·150, `scanner_last_sync_timestamp_seconds`·`scanner_duplicate_entry_total`을 services에서 찾지 못함, services/ticket-svc/src/modules/scanner/application/scanner-freshness.ts·duplicate-surge.ts | 덜 만듦 | 중간 | 중간 | 실제 울림 확인은 배포 뒤 | 마감·알림 경보 넷의 규칙을 넣고, 겹치는 두 규칙은 지표를 내거나 지운다 |
| 20 | **배치가 없는 책임자는 자기 기기를 배치할 수 없다.** 현장 관리 화면이 배치 없는 기기에 409를 주고, 화면은 책임자에게 "책임자에게 배치를 요청해 주세요"라고 한다. 파트너가 사무실에서 먼저 한 대를 배치해 줘야 풀린다. 배치 바꾸기 요청 자체는 서버가 받는다 | offline-gate.md:214(파트너나 현장 책임자가 정한다), 04-ia-flows-screens.md:578(SCR-052 ②) | services/ticket-svc/src/modules/ticket/adapters/db/drizzle-booth-store.ts `gateStatus`(ScannerPlacementMissing), apps/scanner/src/pages/manage/ui/ManageScreen.tsx `FAILED_TEXT` | 기획 빈틈 | 중간 | 작음 | 아니오 | 책임자에게는 배치가 없어도 기기 목록을 준다 |
| 21 | **월렛 배지와 글이 실제 상태를 말하지 않는다.** '입장함·퇴장함·공연 취소됨·일정 변경·회수됨·취소 무효'가 실제 화면에 없다. 무효가 된 표는 까닭과 관계없이 "입금이 확인되지 않아 티켓이 무효가 되었습니다"라고 한다(입장 뒤 취소를 무효로 한 표, 발권을 막은 주문도 같은 상태다) | 04-ia-flows-screens.md:503(SCR-013 ⑬), d5-screen-blueprint.md §5.13 상태 표 | apps/web/src/features/wallet-sync/model.ts:46-55, services/ticket-svc drizzle-ticket-store.ts `voidAfterEntry` | 덜 만듦 | 중간 | 중간 | 아니오 | 연기·취소 배지는 4번과 함께, 무효 글은 까닭을 서버가 주거나 중립 글로 바꾼다 |
| 22 | **스캐너 게이트웨이에 기기마다의 요청 수 제한이 없다(이미 앎).** 매표소를 운영에 올리기 전에 더하기로 적혀 있다 | docs/review/kubernetes-checklist.md:27, docs/security/asvs/box-office.md 2.4.1(부분 적용) | deploy/gateways/routes/gw-scanner.yaml | 덜 만듦 | 중간 | 작음 | 쿠버네티스에서 확인 | 도커·쿠버네티스 단계에서 한다 |

### 낮음

| 번호 | 무엇이 다른가 | 정본 자리 | 코드 자리 | 갈래 | 심각도 | 고칠 크기 | 외부 계정·AWS·계약·단말기 | 추천 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 23 | 정본 한 문단은 오프라인 허용 시간(24시간)을 넘기면 스캔을 막는다고 하고, 다른 곳은 동기화가 늦어도 입장을 막지 않는다고 한다. 앱은 막지 않는다 | offline-gate.md:180 ↔ :402 | apps/scanner/src/widgets/live-session/model/live-runtime.ts(`needsResync`는 다시 받기만) | 문서가 낡음 | 낮음 | 작음 | 아니오 | 180줄을 고친다. 앱이 맞다 |
| 24 | '이 휴대폰을 입장용으로 등록' 버튼을 눌러야 키를 만든다는 글이 여러 정본에 남아 있다. 지금은 월렛을 열면 저절로 등록한다(ADR-0493) | 02-requirements.md:46·47, 04-ia-flows-screens.md:503·513, offline-gate.md:14·15·134 | apps/web/src/features/admission-device/client.ts | 문서가 낡음 | 낮음 | 작음 | 아니오 | 1·2번을 정한 뒤 한꺼번에 고친다 |
| 25 | '다른 게이트' 거절 때 올바른 게이트를 음성으로 안내한다고 했는데 비프음과 화면 글뿐이다(화면 낭독기 글은 있다) | offline-gate.md:247 | apps/scanner/src/features/ticket-scan/model/feedback-io.ts(음성 합성 없음) | 덜 만듦 | 낮음 | 작음 | 실제 기기로 확인 | 시끄러운 현장이라 효과가 작다. 문서에서 빼는 쪽을 추천 |
| 26 | 근무 준비 화면의 배치 카드에 회차(공연명·시각)가 나오지 않고, 목록 받기 진행률(%)도 없다. 그림 부품에는 칸이 있는데 실제 값이 비어 있다. 여러 회차에 배정된 스태프가 다른 회차로 로그인한 것을 알기 어렵다 | 04-ia-flows-screens.md:574(SCR-033 ②), d5-screen-blueprint.md §8.2 | apps/scanner/src/pages/setup/ui/SetupScreen.tsx:61-81·188 | 덜 만듦 | 낮음 | 작음 | 아니오 | 회차 이름만 넣는다. 진행률은 빼도 된다 |
| 27 | 동기화 화면의 '이 기기 관련 이상 표시'를 일반 스태프는 볼 수 없고, 책임자에게도 그 기기가 아니라 구역 전체를 보인다 | 04-ia-flows-screens.md:576(SCR-035 ③) | apps/scanner/src/pages/sync/ui/SyncScreen.tsx:38·52·87, services/ticket-svc `listFlags`는 책임자만 | 문서와 다름 | 낮음 | 작음 | 아니오 | 제목을 '이 구역의 이상 표시'로 바꾸고 정본을 책임자만으로 맞춘다 |
| 28 | 이상 표시의 글이 화면마다 다르다. 처리 버튼은 '정상 확인·부정 의심'인데 처리한 뒤에는 '정상·부적정'(사후 검토의 말)이다. '몰랐음·알고도 통과'가 중복 입장이 아닌 표시(세션 밖 기록, 마감 뒤 도착 등)에도 붙는다 | offline-gate.md:343·318 | apps/scanner/src/features/gate-management/model/manage-model.ts `FLAG_STATUS_LABEL`·:107, pages/manage/ui/manage-parts.tsx:470-471·542 | 다르게 만듦 | 낮음 | 작음 | 아니오 | 고친다 |
| 29 | 본인확인기관이 멈췄을 때 '부스 재발급을 할 수 없습니다. 예외 통과를 쓰세요' 안내가 부스 탭에 없다 | 04-ia-flows-screens.md:578(SCR-052 ⑦), d5-screen-blueprint.md §8.5 | manage-parts.tsx에 '본인확인' 글 없음(grep) | 덜 만듦 | 낮음 | 작음 | 아니오 | 부스 탭에 늘 보이는 한 줄로 둔다 |
| 30 | 스캐너 앱의 최소 지원 판을 바꿀 설정이 없다. '1.4.0'이 코드에 박혀 있다. 종이 표를 읽는 기능이 들어온 뒤에도 앱 판은 1.4.0 그대로라, 종이 표를 모르는 옛 앱을 근무 준비에서 가려낼 수 없다 | offline-gate.md:213(ADR-0145 결정 4) | services/ticket-svc/src/modules/scanner/application/scanner-gate.ts:113(config.ts에 값 없음), apps/scanner/package.json:4 | 덜 만듦 | 낮음(아직 배포 전) | 작음 | 아니오 | 앱 판을 올리고 환경 값으로 받는다 |
| 31 | 서버가 '낡은 목록으로 판정했으니 다시 받으라'고 한 답을 앱이 로그인 한 번에 한 번만 따른다. 24시간 넘게 낡은 목록에서만 생긴다 | offline-gate.md:286 | apps/scanner/src/features/scan-sync/model/uploader.ts `#resyncCalled` | 다르게 만듦 | 낮음 | 작음 | 아니오 | 다시 받은 뒤 표시를 푼다 |
| 32 | 책임자 스캐너의 기기 목록은 업로드 대기 수를 근무를 시작할 때의 값으로만 보인다. 파트너 화면은 그 뒤의 큐 보고까지 읽는다 | 04-ia-flows-screens.md:578(SCR-052 ①) | drizzle-booth-store.ts `gateStatus`(scanner_readiness만) ↔ partner-gate.ts(queueReport까지) | 다르게 만듦 | 낮음 | 작음 | 아니오 | 파트너 쪽과 같은 읽기를 쓴다 |
| 33 | 파트너 현장 운영의 '로그인' 여부 열이 없다. 관제에는 있다(ops-svc가 identity-svc에 묻는다). d5는 '서버가 주지 않아 그리지 않는다'고 적고, 기획 04는 있다고 적는다 | 04-ia-flows-screens.md:541(⑦) ↔ d5-screen-blueprint.md §6.11 | services/ticket-svc/src/modules/scanner/application/partner-gate.ts:111 | 정본끼리 어긋남 | 낮음 | 작음 | 아니오 | 관제와 같은 조회를 파트너에도 잇는다 |
| 34 | 파트너 판매 현황에서 온라인과 현장 판매를 나눠 볼 수 없다. 매표소 탭의 합계로만 본다 | box-office.md:160 | services/core-svc에 판매 경로를 가르는 코드 없음(grep) | 덜 만듦 | 낮음 | 중간 | 아니오 | 판매 경로 칸이 사건에 들어왔으므로(ADR-0670) 그 값을 쓴다 |
| 35 | 월렛 상세에 예매번호, 연동 부가 상품, 예매 확인서(판매자 정보)가 없다. 주문 상세에는 있다. 양도받은 사람은 주문 상세를 볼 수 없어 판매자 정보를 볼 곳이 없다 | 04-ia-flows-screens.md:503(⑧⑫) | WalletTicketCard.tsx | 덜 만듦 | 낮음 | 중간 | 아니오 | 5·10번 뒤에 '예매 확인서 보기' 링크를 둔다 |
| 36 | 완료가 아닌 단계 줄 둘(GAT-050·055)은 만들 것이 아니라 확인이 남았다: 양도 부하 시험(R-T5), 양도 사건의 실제 Kafka 왕복, 화면 검사, 실제 소셜 재인증 창 | docs/BUILD_ORDER.md:787·788·132 | — | 확인 남음 | 낮음 | 중간 | 소셜 로그인 계정 | 도커 단계의 통합 시험에 넣는다 |

## 2. 알려진 결함의 지금 상태

- **구역이 빠진 좌석맵 승인**: 고쳐졌다(ADR-0554). 승인 요청과 승인이 모두 422로 막고(services/core-svc/src/modules/catalog/domain/sale-review.ts `assertGateZones`, approve-sale-review.ts:90, request-sale-review.ts), 이미 승인된 공연은 관제 목록에 '입장 게이트 없는 좌석'으로 나온다(apps/console-host/src/pages/sale-review/ui/ReviewList.tsx:68).
- **해제한 스태프 다시 초대**: 그대로 있다(8번).
- **발권 때 게이트 구역이 비는 결함**(ADR-0524): 고쳐졌다. purchase-svc가 좌석맵 판에서 읽어 싣는다.

## 3. 확인했고 맞는 것

- **SCR-036 로그인·기기 등록**: 기기 키, 확인 코드 폴링, 거부·만료·한도·폐기 갈래, 등록 코드의 주소 조각 지우기, 로그아웃을 서버에 알리기(끊겼으면 나중에)가 정본과 같다.
- **SCR-033 근무 준비**: 배치 → 목록 → 배치 다시 확인 순서, 시계 보정, 서버가 거절하면 저장 목록으로 열지 않기, 앱 판 막기, 화면 꺼짐 방지가 맞다(26번 빼고).
- **SCR-034 스캔**: 판정 10단계의 순서와 사유, ±30초, 재입장·퇴장 모드, 예외 나면 통과시키지 않기, 큐에 쓴 뒤 화면 보이기, 확인 스캔 한 번·60초, 책임자만의 예외 통과(사유 5종·메모 100자)가 맞다.
- **종이 표**: 형식 113바이트, 서명·회차·구역·발권 시각 판정, 목록에 없는 표 통과, 새 표 변경분, 옛 서명 키 함께 받기, 무효 표에 QR을 다시 주지 않기가 맞다.
- **SCR-035 동기화와 늦은 업로드**: 회차마다 나눠 올리기, 5초·500건·재시도 간격, 401·403 갈래, 토큰 없이 다시 보내기, 서비스 워커 예비 올리기, 끊긴 뒤 로그인 없이 올리기, 기한 지난 목록 지우기가 맞다.
- **서버의 중복 입장 판정**: 가장 이른 입장만 정상, 늦게 온 이른 기록이 앞 기록을 내리기, '몰랐음/알고도' 가르기, 재입장 순서, 취소 뒤 입장, 폐기 키 통과, 세션 밖, 마감 뒤 도착이 맞다(7번 빼고).
- **입장 기록 마감**: 역할 유효 끝 뒤 보고만 세기, 24시간 뒤 마감, 회차 잠금, core-svc 알리기, 미보고 기기 CS 건, 돌아가며 보기가 맞다.
- **SCR-052 현장 관리**: 기기·이상 표시·부스·내 예외 통과 탭, 배치 바꾸기의 충돌 처리, 오프라인 잠금, 예외 통과를 한 책임자가 스스로 검토하지 못하기가 맞다.
- **SCR-074 매표소**: 열기 확인 일곱 가지, 우선 구매 보류·판매 제외·입장 뒤 취소석 빼기, 잡기 → 확정 → 결제 순서, 결과를 모르면 풀지 않기, 거절 알림, 10분 규칙과 역할 나누기, 다시 뽑기, 회차 취소 때 전액 환불, 오프라인이면 팔지 않기가 맞다.
- **SCR-037 현장 운영·매표소 탭**: 구역별 티켓·입장·권장 기기 수, 10초 갱신과 '오래된 값' 표시, 배치 바꾸기·빼기, 재입장 정책 잠금, 매표소 켜기 권한이 맞다(11·33번 빼고).
- **SCR-053 스캐너 기기 관리**: 등록·코드 새로 만들기·즉시 폐기(세션 끝내기 포함)·감사 기록이 맞다(12번 빼고).
- **SCR-050·051·061 스태프 휴대폰 화면**: 초대 수락 조건, 두 동의, 확인 코드 대조, 대리 승인(매표 담당은 막음), 내 배정 목록, 스캐너 로그아웃이 맞다.
- **권한 확인**: 요청마다 기기 상태를 읽고 세션은 5초까지만 기억한다. 해제·폐기 뒤 막힘, 예외 통과의 책임자 세션 확인이 맞다.
- **SCR-014·041 양도**: 회원 코드·휴대폰 찾기, 재인증, 법정 고지, 수락·거절·철회·돌려주기, 입장 중 동결, 부정 예매 잠금이 화면과 서버에 있다(들어가는 버튼만 없다, 5번).
- **SCR-013 월렛의 기본**: 오프라인 저장, 15초 회전 QR, 예비 기기 안내, 등록 한도 3대, 받은 요청 카드, 받은 표 돌려주기가 맞다.

## 4. 확인 못 한 것

- 1·2·5·7번은 코드를 읽어 판단했고 실제 화면과 데이터베이스에서 눌러 보지 않았다. 고치기 전에 재현 시험을 먼저 쓴다.
- 실제 기기에서만 알 수 있는 것: 인쇄한 종이 표의 인식률, 스캐너 판정 시간, 배터리가 꺼진 뒤 기록 보존, 관리형 크롬의 주소 허용 목록, iPhone 홈 화면 월렛.
- 실제 본인확인기관을 거친 부스 재발급, 실제 단말기의 부분 취소와 결과 조회.
- 매표소를 처음부터 끝까지 도는 통합 확인은 docs/review/docker-checklist.md에 적힌 상태만 읽었고 다시 돌리지 않았다.
- 연기 확정 뒤 온라인 판매가 실제로 다시 열려 매표소와 겹치는지(13번)는 코드의 조건만 보았다.
- 4번의 공제액이 바뀐 날짜와 옛 날짜 가운데 무엇으로 계산되는지는 끝까지 따라가지 않았다.

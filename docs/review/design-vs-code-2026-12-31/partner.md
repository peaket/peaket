# 파트너 웹과 정산: 설계와 코드 최종 대조 (2026-12-31)

**결론**

- 남은 차이는 12건이다: 높음 1, 중간 5, 낮음 6. 앞선 38건은 닫힘 29, 문서를 고쳐 맞춤 2, 일부만 6, 그대로 1이다.
- 가장 중요한 것 ①: 입금을 기다리는 주차권 주문은 그사이 표를 취소해도 환급되지 않는다(RP-01, 돈).
- ②: 연기한 회차의 유보석을 원래 공연 시각 뒤에 풀면 좌석이 팔리지 않은 채 남는다(RP-02).
- ③: 파트너 판매 숫자 둘이 틀리거나 비어 있다. 잔여석에 유보석이 섞이고(RP-03), 회차 표의 판매율은 늘 '—'다(RP-04).
- 정산 지급, 보류 풀기, 산 때의 공제율, 추가 오픈, 공연 결과의 두 판과 권고에서는 설계와 다른 계산이나 권한 구멍을 찾지 못했다.

기준은 커밋 4f4adf881이고 코드와 문서를 읽기만 했다. 시험과 화면은 돌리지 않았다. 그래서 아래의 '생기는 일'은 코드를 따라가 얻은 것이고 실제로 재현한 것은 아니다.

줄임말: pay = `services/payment-svc/src/modules/settlement`, core = `services/core-svc/src/modules`, pur = `services/purchase-svc/src/modules`, partner = `apps/partner/src`, d5 = `docs/design/d5-screen-blueprint.md`, 정책 = `docs/planning/03-policies-glossary.md`, 정산 = `docs/features/settlement.md`.

## 표 1. 남은 차이

| 번호 | 심각도 | 설계가 말하는 것 | 코드가 하는 것 | 사용자에게 생기는 일 | 고치는 방법과 크기 |
| --- | --- | --- | --- | --- | --- |
| RP-01 | 높음(돈. 드물다) | 연결된 표가 입장 시작 전에 취소되면 부가 상품도 함께 취소하고 전액 환급한다(정책 §1.4 '연결 티켓' :133, ADR-0674 결정 6) | 표 취소 사건을 받은 순간 결제가 끝난(`PAID`) 주문만 찾는다(`core/shop/adapters/db/drizzle-merch-orders.ts:761`). 부가 상품도 가상계좌로 살 수 있다(`core/shop/application/merch-payment.ts:84`). 나중에 입금돼 `PAID`가 될 때는 표가 살아 있는지 보지 않는다(같은 저장소 `applyPaid`, `application/merch-payment-results.ts`의 `#paid`). 회차 취소는 1분마다 다시 찾지만(`:803`) 표 취소는 다시 찾는 일이 없다 | 주차권을 가상계좌로 주문하고, 표를 취소한 뒤 입금하면 쓸 수 없는 주차권 값이 저절로 돌아오지 않는다. 입장 시작 전에는 팬이 주문에서 직접 취소할 수 있다. 그 뒤에는 정산 대상이 되어 파트너에게 간다. 표 취소와 카드 승인이 몇 초 겹칠 때도 같다 | 부가 상품이 `PAID`가 될 때 표가 아직 유효한지 묻고 아니면 바로 환급한다. 또는 취소된 표 번호를 적어 두고 1분 바퀴가 함께 본다. 작음~중간 |
| RP-02 | 중간 | 푼 좌석은 바로 판매로 돌아간다(`docs/features/reserved-seats.md` §4, ADR-0711 결정 5). 회차가 연기돼도 유보는 이어지고 파트너가 시각을 고친다 | 유보할 때 좌석 저장소의 좌석 기록은 그때의 공연 시작에 지워지게 둔다(`pur/inventory/adapters/reserved-hold-lua.ts:51`, 값은 `pur/reserved-seats/application/reserve-seats.ts`의 `keepUntilMs: event.eventStartsAtMs`). 좌석 비트맵의 수명은 연기 뒤 새 홀드가 늘린다. 풀 때는 좌석 기록의 유보 번호가 맞아야만 비트를 끈다(`reserved-hold-lua.ts:79`). 기록이 사라졌으면 아무것도 끄지 않고 OK를 주고, 실행기는 맞춘 것으로 적는다(`sync-reserved-seats.ts`의 `#freeChunk`). 연기할 때 이 수명을 늘리는 코드는 찾지 못했다 | 연기 전에 유보한 좌석을 원래 공연 시각이 지난 뒤 풀면 화면은 "풀었습니다"라고 하는데 팬 화면에는 계속 나간 좌석으로 보인다. 정한 시각 풀기, 추가 오픈, 매표소 풀기도 같은 길이다. 좌석 저장소를 다시 만들 때까지 못 판다. 두 번 팔리지는 않는다 | 풀 때 기록이 없고 비트가 켜져 있으면, 판매 표에 살아 있는 줄이 없는 것을 확인한 뒤 끈다. 또는 연기 때 유보석의 수명을 새 시작까지 늘린다. 연기 시험을 더한다. 작음~중간 |
| RP-03 | 중간 | 잔여 = 판매할 수 있는 좌석 − 판매 완료. 예상 매진 = 잔여 ÷ 판매 속도(d5 §6.9). 남은 좌석이 모두 유보석이면 매진이다(`reserved-seats.md` §7) | 잔여를 '배치의 판매 대상 좌석 − 판매 좌석'으로만 센다(`services/ops-svc/src/modules/realtime-table/domain/realtime-table.ts:240`, 예상 매진 `:419`). 유보석을 모른다. 화면에도 안내가 없다. 관제 위젯도 같은 함수를 쓴다(`application/rt-widget-source.ts:38`). 웨어하우스의 등급별 매진 시각도 '누적 판매 ≥ 등급 전체 좌석'이라 유보석이 있는 등급은 매진 시각이 생기지 않는다(`data/macros/metrics.sql:39`) | 유보석 300석을 둔 회차가 매진돼도 파트너와 관제에 '잔여 300석'이 보인다. 예상 매진과 구역 색도 틀린다. 유보석을 풀지 말지 정할 때 보는 숫자다 | 구매 서버가 구역·등급별 유보 수를 주고 잔여에서 뺀다. 먼저 "유보석 N석 포함"이라고 적는 것도 된다. 등급 매진은 유보를 뺀 수로 판정한다. 중간 |
| RP-04 | 중간 | 공연 개요의 회차 표에 판매율을 보인다(d5 §6.3 :2628). 계약의 `soldPercent`는 '1분 지연 집계, 오픈 전이면 null'이다(`docs/api/openapi.yaml:5809`) | 실제 저장소는 늘 `null`을 준다(`core/catalog/adapters/db/drizzle-catalog-repository.ts:555`·`:576`). 뒤에서 채우는 곳도 없다(`application/partner-home.ts:242`는 그대로 옮긴다). 값이 나오는 것은 메모리 저장소와 화면 시험뿐이다 | 판매 중이거나 매진된 회차도 공연 개요와 등록 정보 화면의 판매율이 '—'다(`partner/_pages/event-overview/model/live.ts:86`, `event-wizard/model/edit-live.ts:91`) | 이미 있는 1분 집계로 채운다(RP-03과 같은 잔여 셈). 하지 않으면 칸을 빼고 정본에서도 뺀다. 작음~중간 |
| RP-05 | 중간(설정에 따라) | 예금주를 조회할 수 없는 환경(포트원 지급대행이 꺼짐)에서도 첫 정산 계좌를 등록한다. 판매 승인 요청처럼 모양만 본다(ADR-0674 결정 3) | 정산 계좌 화면의 첫 등록도 '바꾸기'로 보낸다(`pay/application/payout-accounts.ts:114`의 `mode: 'CHANGE'`). 이 방식은 포트원이 꺼져 있으면 503이다(`payout-agencies.ts:65`). 시험 J-T40 ②도 옛 규칙(ADR-0370 결정 3)대로 503을 기대한다 | 토스 지급대행만 켠 환경에서는 굿즈만 파는 파트너가 계좌를 등록할 수 없고, 계좌가 없어 상품도 처음 게시하지 못한다(`core/shop/adapters/db/drizzle-seller-readiness.ts:47~48`). 화면은 "잠시 뒤 다시"라고 하지만 기다려도 풀리지 않는다. 두 지급대행이 모두 켜졌거나 모두 꺼진 환경에서는 게시가 막히지 않는다 | 예금주를 확인하지 못한 채 받을지 먼저 정한다. 받는다면 첫 등록만 다른 길로 보내고, 받지 않는다면 ADR-0674 결정 3을 고친다. 작음 |
| RP-06 | 중간 | 판매자가 보내기 전의 주문 상품을 골라 취소한다(d5 :2871). 공급이 곤란하면 3영업일 안에 환급한다(정책 :131) | 서버는 상품을 비우고 부르면 주문 전체를 취소한다(`core/shop/application/merch-seller-cancel.ts`). 화면은 늘 상품 하나만 보낸다(`partner/_pages/product-builder/ui/live/shipping/UnavailableDialog.tsx:32`, `shared/api/partner/merch-orders.ts:206`). 결제대금예치 주문은 일부 취소가 409다. 예치를 골랐는지 아직 읽지 못한 주문도 예치로 본다(`core/shop/domain/merch-escrow.ts:22`) | 예치로 산 주문에 상품이 둘 이상이면 모두 품절이어도 파트너가 취소할 길이 없다. 화면은 고객센터에 알리라고만 한다 | 창에 '이 주문의 상품 모두 취소'를 더하고, 예치 주문이면 그것만 고르게 한다. 서버는 그대로다. 작음 |
| RP-07 | 낮음 | 지급일을 미루면 알린다(d5 §6.10 '지급일 연기 설명', ADR-0682 결정 4) | 묶음에 들지 못해 지급일이 지난 정산서는 새 지급일로 옮기고 감사만 남긴다. 사건이 없어 파트너에게 알림이 가지 않는다(`pay/application/held-statement-release.ts:78`의 `events: []`). 정산 §14의 남은 일에도 없다 | 정산서를 열어야 새 지급일을 안다. 운영자가 포트원 묶음을 제때 만들지 않은 때가 여기에 든다 | 지급일이 바뀐 사건(`postponedTo`)을 함께 낸다. 보류가 풀린 정산서도 알릴지 정한다. 작음 |
| RP-08 | 낮음 | 승인 전에는 "판매 승인을 받으면 좌석을 유보할 수 있습니다"를 보인다(d5 §6.13) | 공연에 승인 이력이 있으면 더해 놓고 승인을 기다리는 회차도 고르기에 든다. 거르는 것은 취소된 회차뿐이다(`partner/_pages/reserved-seats/ui/LiveReservedSeats.tsx:35`) | 승인을 기다리는 회차가 가장 이르면 화면이 "유보석을 불러오지 못했습니다"로 열린다 | `pending` 회차를 빼거나 승인 전 안내를 보인다. 작음 |
| RP-09 | 낮음 | 관제가 추가 오픈을 취소하면 파트너가 남은 풀 시각을 지운다(ADR-0707, `extra-open.md` §4) | 알림 글은 "풀 시각을 지워 주세요"인데 누르면 공연 개요로 간다(`partner/entities/notification/notice-view.ts:145`). 지우는 단추는 유보석·초대권 탭에 있다. 알림 값에 회차 번호도 없다 | 할 일이 있는 화면을 스스로 찾아야 한다. 놓치면 좌석이 알리지 않은 채 풀린다 | 유보석 탭을 그 회차로 연다(화면은 `?round=`를 이미 받는다). 작음 |
| RP-10 | 낮음 | 공연 결과에 '부정 예매 조치 보기' 링크를 둔다(d5 §6.10, analytics §8.4) | 링크가 아니라 글만 있다(`partner/_pages/settlement/ui/live/SummaryLive.tsx:65`) | 탭을 직접 눌러야 한다 | 탭을 여는 단추로 바꾸거나 정본을 고친다. 작음 |
| RP-11 | 낮음(문서) | 개발 계획 §5의 10번: 인기 굿즈 대기열은 만들지 않고 정본에서 뒤 단계로 내린다 | 정본은 아직 "가상 대기열을 돌리고"라고 적는다(`docs/planning/02-requirements.md:49` FR-015, 정책 :30 POL-016). 코드에는 대기열이 없다 | 있는 기능으로 읽힌다 | 두 줄에 뒤 단계라고 적는다. 작음 |
| RP-12 | 낮음(문서) | — | 지금 코드와 다른 정본: 정산 :91·:447·:453('지급대행 연동 전', '동결'), 정산 :116('배상 송금이 막혀 있다'), d5 :2693('아티스트·다른 이름 연결은 자리 안내만'), d5 :2718('공연을 고치는 서버 경로가 생기기 전까지') | 읽는 사람이 없는 기능으로 안다 | 줄마다 지금 상태로 고친다. 작음 |

## 표 2. 앞선 항목의 지금

| 번호 | 지금 | 근거 |
| --- | --- | --- |
| P-01 | 닫힘 | 30분마다 풀린 보류를 다시 확정한다(`pay/application/settlement-due-worker.ts:149`, `held-statement-release.ts`). 09시 묶음보다 먼저 돈다. 묶음과 같은 판정(`payout-batch-rules.ts`의 `payoutHoldReason`)을 쓴다 |
| P-02 | 닫힘 | 지난 지급일을 가장 이른 은행 영업일로 옮긴다(`settlement-due-worker.ts:150`, 고르는 SQL `drizzle-settlement-store.ts:1208`). 알림은 RP-07 |
| P-03 | 닫힘 | 산 때의 구간을 주문에 적고(`pur/booking/adapters/db/drizzle-orders.ts:237`) 그 값으로 계산한다(`pur/refund/domain/refund-policy.ts:121`). 매표소·탈퇴·취소 견적·확정 메일과 팬 화면이 `packages/validation/src/refund-fee`를 함께 쓴다 |
| P-04 | 닫힘 | 처음 게시할 때 셋을 확인한다(`core/shop/application/products.ts`의 `#assertReadyToSell`, `drizzle-seller-readiness.ts`). 예치 상점 셀러 조건은 계약 뒤로 정했다(U-31) |
| P-05 | 일부만 | 첫 계좌 등록과 게시 때의 판매자 확인이 생겼다. 포트원 지급대행이 꺼진 환경은 RP-05 |
| P-06 | 닫힘 | 계좌를 바꿀 때마다 core의 지금 상호를 읽고 결제 쪽 이름도 맞춘다(`payout-accounts.ts`, `core/catalog/inbound/internal-promoter.controller.ts:52`) |
| P-07 | 닫힘 | 사업자 유형·번호·이메일·전화를 채워 보낸다. 하나라도 비면 409로 멈춘다(`core/catalog/domain/payout-registration-port.ts:108`) |
| P-38 | 닫힘 | 다른 계좌면 409다(`payout-accounts.ts`의 `registerPayoutAgencies`). 등록이 끝났으면 계좌를 받지 않는다(`core/catalog/application/request-sale-review.ts`의 `register`) |
| P-08 | 일부만 | 회차 취소는 1분마다 찾아 환급하고(`services/core-svc/src/relay.ts`의 `merch-cancelled-events`), 표 취소는 `trade.tickets`를 받는다. 입금 대기 주문은 RP-01 |
| P-09 | 닫힘 | 바뀐 직후 알리고 실패하면 다시 보낸다(`payout-accounts.ts`의 `#tellPartner`, `core/notify/application/partner-notices.ts`). 문자는 대행 계약 뒤라고 정본에 적었다 |
| P-10 | 닫힘 | `partner/_pages/event-wizard/ui/live/AddRound.tsx:69`, 여는 곳 `EditRoundTimes.tsx:71` |
| P-11 | 닫힘 | 회차마다 모든 칸을 고치고 기다리는 값을 보인다(`event-wizard/model/edit-rounds.ts`, `ui/live/EditRound.tsx`, 개요 `event-overview/model/live.ts:62`) |
| P-12 | 닫힘 | 등록 정보 고치기가 설명·기획사·안내 사항을 받는다. 기획사가 없으면 승인 요청이 422다(`request-sale-review.ts`의 `assertProducer`) |
| P-13 | 닫힘 | 대체 글·순서·지우기(`event-wizard/ui/live/UploadedImages.tsx`) |
| P-14 | 닫힘 | 회차마다 정하고 대형이면 끈다(`core/catalog/domain/production.ts:140`). 좌석 배치 문서로 구매 서버와 결제 서버까지 간다 |
| P-15 | 닫힘 | 판매 시작·끝과 1인 한도 칸이 있고 본문에 싣는다(`product-builder/model/product-live.ts`의 `buildProductBody`) |
| P-16 | 닫힘 | 사진 올리기·지우기(`core/shop/application/product-picture.ts`, 화면 `ProductPictureCard.tsx`) |
| P-17 | 닫힘 | 굿즈면 늘 받는다(`core/shop/domain/product.ts:218`) |
| P-18 | 일부만 | [보낼 수 없음]이 있다(`shipping/OrderTable.tsx:79`). 예치 주문의 여러 상품은 RP-06 |
| P-19 | 닫힘 | 지급 실패·보류·지급일 바뀜·반품 요청이 알림함과 메일로 간다(`core/notify/inbound/settlement-notice.handler.ts`, `domain/partner-inbox.ts`). 남은 한 경우는 RP-07 |
| P-20 | 닫힘 | 기각 까닭·상계·보류별 할 일·뺀 결제(`settlement/model/settle-notes.ts`), 배상 요약(`partner-settlement.controller.ts:66`) |
| P-21 | 닫힘 | 온세일 창이면 전송을 창 끝으로 미룬다(`pay/application/payout-submission.ts`의 `#deferForOnsale`, 조립 `start.ts:325`) |
| P-22 | 닫힘 | 경보 여덟(`deploy/platform/observability/alerts/settlement.yaml`), 미수금 지표(`prom-settlement-signals.ts:52`) |
| P-23 | 닫힘 | 주말·공휴일·5월 1일을 뺀다(`pay/domain/bank-calendar.ts`). 달력 파일을 붙이는 일은 배포 단계에 남아 있다고 적혀 있다(`deploy/workloads/start-env.yaml:107`) |
| P-24 | 그대로 | 받은 날은 예치 주문에서만 온다(`core/shop/domain/merch.ts`의 `basisByFulfillment`). 택배 조회 업체 계약이 있어야 해서 이번 범위에서 뺐다(계획 §6) |
| P-25 | 일부만 | 1인 한도는 넣었다. 정본에서 내리는 일이 남았다(RP-11) |
| P-26 | 일부만 | 경보(`box-office.yaml`), 알림, 기록 내려받기, 담당자별 판매·취소 수, 취소 미리보기, 종이 표의 상호는 있다. 스태프 초대 문안(소유자)과 실제 단말기(계약)가 남았다(`docs/features/box-office.md` §15) |
| P-27 | 닫힘 | VIP 유형(core 0172, `ProductFormFields.tsx:14`). 패스트레인은 만들지 않기로 했다(ADR-0674 결정 10) |
| P-28 | 닫힘 | 신원 서비스가 티켓 서비스에서 두 수를 읽는다(`grpc-scanner-device-registry.ts:69`, 조립 `services/identity-svc/src/main.ts:238`) |
| P-29 | 문서를 고쳐 맞춤 | 결제사·정산 칸을 두지 않는다(ADR-0696 결정 8, d5 §6.2) |
| P-30 | 닫힘 | 승인 이력이 있으면 두 링크를 늘 보인다(`partner-home/model/live.ts`의 `nextActionsOf`) |
| P-31 | 문서를 고쳐 맞춤 | [공연 결과] 탭이 대신한다고 적었다(d5 §6.10) |
| P-32 | 닫힘 | 구역별 전체 좌석을 함께 주고 색을 정한다(`realtime-table.ts:471`, `sales-live/ui/SectionGrid.tsx`). 숫자의 뜻은 RP-03 |
| P-33 | 닫힘 | 요청 때 좌석맵을 본다(`request-sale-review.ts`의 `assertSellableLayout`) |
| P-34 | 닫힘 | 승인 현황에 수수료율이 있다(`core/catalog/domain/sale-review.ts:291`, `LiveSaleReview.tsx:164`) |
| P-35 | 닫힘 | 승인받은 적 없는 공연과 회차를 지운다(`core/catalog/application/delete-production.ts`, 화면 `EditWorkspace.tsx:87`) |
| P-36 | 닫힘 | `partners@peaket.site`(`partner/shared/config/routes.ts:47`). 받는 메일함은 출시 전에 정한다고 적었다 |
| P-37 | 일부만 | ⑤는 정산 :136~141과 :235로 맞았다. ①~④의 옛 줄이 남았다(RP-12). ⑥의 일은 대부분 만들어 표에 올릴 까닭이 없어졌다 |

## 새로 만든 기능에서 견준 것

- **추가 오픈(ADR-0707)**: 24시간·5분·예정 하나·다른 공연과의 간격, 45분 멈춤을 읽는 세 서버(입장·대기열·구매), 취소표 신청자 알림, 관제 취소의 재인증·감사·알림이 이어져 있다. 좌석을 먼저 적고 일정을 나중에 적으며 한쪽만 됐을 때의 안내와 지우기 단추가 있다.
- **유보석·초대권(ADR-0710~0713)**: 차례와 되돌리기, 초대 상한의 줄 세우기, 관리자만 이름 보기와 접속기록(보내는 쪽과 받는 쪽 모두), 이름 지우기, 회차 취소 때 무효, 전산망의 무료 관객 수, 정산에 줄이 없는 것이 설계와 같다. 다른 것은 RP-02·03·08이다.
- **공연 결과(ADR-0705)**: 두 판, 품질 검사에 걸리면 닫기, 원한 사람 수, 5석 미만 합치기, 겹쳐 볼 회차의 소속 확인, 권고의 답(관리자만)이 설계와 같다.
- **화면에서 닿는 길**: 계약의 파트너 작업을 `partner`의 코드와 스크립트로 견줬다. 화면 코드가 부르지 않는 파트너 작업은 찾지 못했다. 새 경로는 파트너·스캐너·관제 게이트웨이 설정에 있다.

## 표 3. 확인 못 한 것

| 무엇 | 왜 |
| --- | --- |
| RP-01·RP-02가 실제로 일어나는 모습 | 시험과 서버를 돌리지 않았다. RP-02는 연기한 회차에서 원래 시작 뒤에도 새 홀드가 있어야 드러난다. 홀드가 한 번도 없으면 좌석 저장소가 통째로 비어 다시 만들 때 풀린다 |
| 웨어하우스 SQL의 실제 값(판매 속도, 원한 사람) | ClickHouse를 돌리지 않고 SQL만 읽었다 |
| 실제 토스·포트원의 답 | 지급대행 계약과 시험 키가 있어야 한다. 흉내 결제사가 빈 사업자 정보를 거절하는지도 열어 보지 않았다 |
| 좌석맵 에디터의 조작, 휴대폰 배치, 글 넘침 | 화면을 띄우지 않았다 |
| 앞선 대조표의 '확인했고 맞는 것' 화면별 목록 | 번호 있는 38건과 새 기능을 먼저 봤다. 그 목록을 처음부터 다시 견주지는 않았다 |
| 끝에서 끝까지 이어 보는 확인 | `docs/review/docker-checklist.md`의 2026-12-31 줄 가운데 공연 결과·유보석·초대권·추가 오픈 줄에 남아 있다 |

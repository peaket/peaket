# ADR-0396: 굿즈 주문번호의 꼴·저장 칸·유일성

- **상태**: 채택(추천 적용 2026-12-03)
- **관련**: [docs/data.md](../data.md) `merch_order`·`merch_order_number_sequence`, [docs/api/openapi.yaml](../api/openapi.yaml) `ShopOrderSummary.orderNumber`·`InquiryCreate.orderRef`, [docs/review/plans/F-06-5.md](../review/plans/F-06-5.md) §9.5, [ADR-0388](0388-booking-confirmed-data-template-provider-event-detail.md)(예매번호 날짜+일련번호), [services/core-svc/migrations/0070_merch_order_number.sql](../../services/core-svc/migrations/0070_merch_order_number.sql)
- **관련 ID**: F-06-5, FR-047·FR-053, LCH-010, BAT-600

## 맥락

- `ShopOrderSummary.orderNumber`는 `[가정]`이고 "docs/data.md merch_order에 칸이 아직 없다"고 적혀 있었다. 지금 값은 `orderNumberOf(orderId)`가 주문 UUIDv7의 앞 12자리 16진수에 `M`을 붙여 만든다. UUIDv7의 앞 48비트는 **밀리초 시각**뿐이라 같은 밀리초에 만든 두 주문은 같은 주문번호가 된다. 100만 명 동시 접속을 다루는 시스템에서 주문 생성이 같은 밀리초에 몰리는 일은 드물지 않다.
- 주문번호는 화면(SCR-055)·CS 문의의 `orderRef`·관제 팬 조회의 `orderNo`가 모두 같은 값으로 쓴다. 값이 겹치면 `GET /internal/v1/fans/by-number/{ref}`가 한 계정만 찾고, 문의의 관련 주문 확인도 다른 주문의 표시를 붙일 수 있다.
- 예매번호는 ADR-0388에서 `purchase_order.booking_no`(한국 날짜 8자리 + 5자리 일련번호)와 일별 시퀀스로 이미 정했다. 굿즈 주문에도 같은 원칙(사람이 읽고 CS가 부를 수 있는 값, DB가 유일성을 보장)을 적용한다.

## 결정

1. **`merch_order.order_number text` 칸을 두고 유일 색인 `merch_order_order_number_uq`로 유일성을 보장한다.** 표시·조회·문의 `orderRef`는 모두 이 칸의 값을 쓴다. `ShopOrderSummary.orderNumber`의 `[가정]`과 "칸이 없다" 문장은 지우고 이 칸을 가리킨다.
2. **새 주문번호는 `M` + 한국 시각 날짜 `YYMMDD` + 6자리 일별 일련번호다.** 예 `M261203000001`(13자). `merch_order_number_sequence(day date PK, next int)`를 주문 만들기 앞에서 `INSERT … ON CONFLICT (day) DO UPDATE SET next = next + 1 RETURNING next`로 잡는다. 하루 999,999건을 넘으면 주문 만들기를 503 `merch-order-number-exhausted`로 닫는다(SEV2 경보 연결은 관제 몫). 일련번호는 멱등 재생·재고 예약 실패로 건너뛸 수 있다(번호는 연속일 필요가 없다).
3. **기존 행은 옛 표시값을 보존해 backfill하고, 같은 밀리초 충돌만 결정적으로 고친다.** `0070`이 `order_number`를 더한 뒤 기존 행에 `M` + UUID 앞 12자리 16진(옛 `orderNumberOf`)을 채운다. 같은 값이 둘 이상이면 첫 행은 그대로 두고 나머지는 `M` + `md5(id)` 앞 12자리 16진으로 바꾼다. 옛 값이 우연히 모두 숫자(`M` + 12자리)면 새 꼴과 겹칠 수 있으므로 그것도 `md5` 꼴로 바꾼다. 그 뒤 유일 색인을 만든다.
4. **칸은 nullable로 둔다(N-1 호환).** 배포 중 옛 코드가 새 칸 없이 주문을 넣을 수 있고, `migration-check`는 `SET NOT NULL`을 금지한다. 새 코드는 항상 값을 넣고, 읽기는 값이 비었으면 옛 파생값(`legacyOrderNumberOf`)으로 물러난다. backfill이 끝난 뒤에는 비는 행이 없지만, 색인은 null을 여러 개 허용하므로 옛 코드의 짧은 창을 막지 않는다.
5. **core가 내부 토큰 보호 조회 경로 둘을 연다.** `GET /internal/v1/fans/by-number/{orderNumber}`는 주문번호(또는 주문 ID)로 계정 ID와 최소 주문 표시를, `GET /internal/v1/fans/orders?accountIds=…`는 계정 묶음의 굿즈 주문 목록을 준다. 둘 다 이름·전화·주소·배송지·결제 참조를 싣지 않는다. `accountId`를 함께 보내면 그 계정의 주문일 때만 답한다(남의 주문은 404).
6. **ops 팬 조회는 티켓 주문(purchase)과 굿즈 주문(core)을 한 목록으로 섞는다.** 두 원천 모두 `(orderedAt, orderId)` 내림차순 키셋을 쓰고, ops는 같은 커서를 두 원천에 넘겨 합친 뒤 `limit`만큼 자른다. `kind`는 티켓 `TICKET`, 굿즈 `MERCH`다. 주문번호 찾기는 purchase가 404면 core를 한 번 더 본다(한 원천이 장애면 다른 원천의 404를 '없음'으로 속이지 않고 503).
7. **core support 문의의 `orderRef`가 굿즈 주문번호여도 관련 주문을 찾는다.** support는 purchase 확인이 404면 core DB의 `merch_order`를 같은 계정으로 읽어 표시를 만들고, 문의 목록의 배치 확인도 두 원천을 합친다. 앱의 문의 주문 선택지는 `GET /v1/orders`(티켓)와 `GET /v1/shop/orders`(굿즈)를 함께 읽어 굿즈 주문번호를 선택 값으로 넣는다.

## 결과

- 좋아지는 점: 같은 밀리초에 만든 두 굿즈 주문도 다른 번호를 갖고, DB 유일 색인이 이를 보장한다. CS·관제·문의가 같은 주문번호로 같은 주문을 찾는다. 예매번호와 같은 '날짜+일련번호' 관행을 굿즈에도 쓴다.
- 잃는 점: 주문 만들기마다 시퀀스 행 잠금이 하나 늘고, 하루 999,999건 상한이 생긴다. 옛 번호(16진 12자)와 새 번호(날짜+일련번호)가 섞여 보일 수 있다. 주문번호로 계정을 찾는 내부 경로가 늘어 접근 통제·감사 면적이 커진다.
- 남는 한계: 옛 번호를 그대로 보존하므로 과거 주문은 여전히 `M` + 16진 꼴이다. 일별 일련번호는 날짜가 바뀌면 1부터 다시 시작한다. 계정 병합 뒤 굿즈 주문의 `account_id`는 옛 계정 그대로라(ADR-0148), 대표 계정의 문의에서 흡수 계정의 굿즈 주문을 찾으려면 계정 묶음 읽기가 더 필요하다(이번 몫은 단일 계정이다).

## 검토한 다른 안

- **UUIDv7 앞 12자리를 그대로 쓴다**: 같은 밀리초 충돌을 막지 못해 고르지 않았다.
- **UUID의 임의 비트 12자리로 바꾼다**: 같은 밀리초 충돌은 줄지만 48비트 절단이라 100만 건에서 충돌 기대값이 약 0.002건이고, 충돌 때 재시도·번호 변경 규칙이 따로 필요하다. 시퀀스가 유일성을 확정한다.
- **해시(예: SHA-256 12자리)로 결정적으로 만든다**: 주문번호→주문 역조회가 불가능해 별도 색인·칸이 필요하고, 절단 충돌도 남는다.
- **전역 일련번호(`M000000000001`)**: 날짜가 없어 CS가 주문 시기를 읽기 어렵고, 예매번호 관행과 다르다.
- **`SET NOT NULL`까지 한다**: 배포 중 옛 코드가 넣는 행을 막아 N-1 호환을 깬다. 색인·애플리케이션 검사로 충분하다.

## 되돌림 조건

- 일별 굿즈 주문이 999,999건에 가까워지거나, 같은 날짜·일련번호가 다른 환경(멀티 리전·이중 쓰기)에서 겹치면 일련번호 범위·환경 접두를 다시 본다. 옛 16진 번호를 계속 보여 줄 필요가 없어지면 backfill 규칙을 새 꼴로 통일할 수 있다.

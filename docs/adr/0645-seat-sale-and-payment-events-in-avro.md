# ADR-0645: 판매 행이 바뀌면 그 트랜잭션에서 좌석 사건을 내고, 결제·좌석 토픽은 Avro로 옮긴다

- **상태**: 채택(2026-12-28, 추천 적용)
- **관련**: [ADR-0357](0357-producer-avro-encoder-schema-ids-startup-check-telemetry-topics.md) 결정 4~6·8·9, [ADR-0644](0644-local-live-sales-and-fraud-report-sale-start.md), [ADR-0116](0116-single-polling-outbox-relay-drop-debezium-place-pgbouncer-schema-registry.md) 결정 3, [ADR-0150](0150-event-schema-required-fields-always-present.md), docs/streaming.md §2.6·§4.2, docs/features/seat-hold.md §6
- **관련 ID**: SCR-026, FR-026, F-04-1, F-04-2, A-T26

## 맥락

표가 팔려도 파트너의 판매 현황이 0석이었다. 까닭은 둘이다.

- purchase-svc가 좌석 판매 사건(`SeatEvent`의 PENDING·SOLD·AVAILABLE·RETURNED)을 내지 않았다. 계약과 받는 쪽만 있었다.
- 결제 사건(`trade.payments`)과 좌석 토픽(`trade.seats`)이 JSON이라, Avro(사건을 정해진 모양의 짧은 바이트로 담는 형식)만 읽는 ops-rt가 모두 거절했다. ADR-0357 결정 9는 이 두 토픽을 '소비자를 같은 기능에서 Avro 읽기로 바꿀 때' 옮기라고 미뤄 두었다.

## 결정

1. **좌석 사건은 주문 상태를 바꾸는 마지막 문장에 함께 쓴다.** 판매 예약·승인·실패·입금 되돌림은 모두 판매 행과 주문 상태를 한 트랜잭션에서 바꾼다. 주문 전이 함수는 이미 그 주문의 좌석 등급·구역을 읽고 마지막 문장으로 Outbox(보낼 사건을 업무와 같은 트랜잭션으로 적어 두는 표)에 주문 사건을 넣는다. 거기에 좌석 사건을 더하면 DB 왕복이 늘지 않고 'Outbox가 마지막'(ADR-0116 결정 3)도 지킨다. 취소로 돌아온 좌석만 판매 저장소의 `returnSold`가 자기 트랜잭션에서 쓴다.
2. **AVAILABLE도 낸다.** 실시간 표는 거르지만 계약(asyncapi `SeatEvent`)이 정한 종류이고 분석 원본과 부정 예매 조사가 받는다.
3. **판매 사건의 `eventKey`는 UUIDv7이다.** 같은 주문의 같은 좌석이 SOLD → PENDING → SOLD로 되풀이될 수 있어 업무 키로 만들면 다른 사건이 겹친다. 사건은 트랜잭션에 한 번만 쓰이고 다시 보내기는 저장한 바이트를 그대로 보내므로, 같은 사건의 키는 늘 같다(ADR-0357 결정 6의 '다시 만들 길이 없는 사건').
4. **`trade.payments`와 `trade.seats`를 Avro로 옮긴다.** `trade.seats`는 홀드 사건·판매 사건·회차 판매 상태를 함께 옮긴다(한 토픽은 한 형식). 소비자 넷(purchase-svc 결제 결과와 홀드 원장, queue-svc·core-svc 판매 상태)도 함께 바꾼다. 읽기는 `@peaket/platform/avro`의 `eventValueReader` 하나로 하고, core-svc의 주문 사건 읽개도 그 위로 옮긴다.
5. **소비자는 옛 JSON 값도 읽는다.** 토픽 보존 7일과 보류 표(`held_event`)에 JSON 값이 남아 있을 수 있다. 첫 바이트가 `{`면 JSON이다(Avro 값의 첫 바이트는 0이라 겹치지 않는다). 운영 첫 배포가 이 판 뒤면 처음부터 JSON이 없으므로, 첫 배포 때 `acceptsLegacyJson`을 지운다.
6. **비어 있을 수 있는 칸 둘의 '꼭 있어야 한다' 조건을 뺀다.** 인코더는 조건이 맞는데 값이 없으면 던지고, 그러면 결제 트랜잭션이 실패한다.
   - `PaymentEvent.depositDueAt`: 결제사가 입금 기한을 주지 않는 입금 대기가 있다. 그대로 두면 그 결제를 기록하지 못한다.
   - `SeatEvent.holdLimit`: 한도 값이 틀리거나 없는 홀드도 원장에 남겨야 한다(docs/features/seat-hold.md §6). 그대로 두면 릴레이가 그 홀드를 버린다.
7. **payment-svc도 스키마 번호로 시작을 확인한다.** 번호 파일이 없으면 local·ci만 계약의 고정 번호로 내고, 그 밖에서는 시작하지 않는다. queue-svc와 purchase-svc의 소비자는 레지스트리(사건 모양을 번호로 보관하는 곳) 주소가 없으면 local·ci 밖에서 시작하지 않는다.
8. **로컬의 판매 옮기기(`syncSales`)를 지운다.** 남기면 금액을 두 번 센다. 로컬도 운영과 같은 길로 센다.

## 검토한 대안

| 대안 | 판단 |
| --- | --- |
| 판매 저장소의 연산마다 스스로 Outbox에 쓴다 | 기각. 등급·구역을 따로 읽고 따로 넣어 승인 트랜잭션마다 왕복이 둘 늘고, Outbox 뒤에 업무 문장이 온다. |
| 등급·구역을 좌석맵에서 찾는다 | 기각. 좌석맵을 읽지 못하면 결제 승인이 실패한다. 주문 항목은 같은 DB에 늘 있다. 취소는 이미 좌석맵에서 좌석을 찾은 뒤라 그 값을 쓴다. |
| 옛 JSON을 읽지 않는다 | 기각. 배포할 때 아직 읽지 않은 결제 결과가 보류되어 주문이 멈춘다. |
| `trade.purchase-sessions`도 함께 옮긴다 | 미룸. 판매 현황이 읽지 않는 토픽이다. |

## 결과와 남는 것

- 표를 팔면 `sold_seats`와 `sales_amount`가 사건만으로 바뀐다. 다시 받은 사건은 뷰가 `eventKey`로 한 번만 센다.
- 주문 하나의 Outbox 행이 좌석 수만큼 는다(2석이면 예약 2, 승인 2). 릴레이가 따라가는지는 용량 시험에서 본다(docs/review/docker-checklist.md).
- **배포 차례**: 받는 쪽(core-svc, queue-svc, purchase-svc)을 먼저, payment-svc를 뒤에 올린다. purchase-svc는 `trade.seats`를 내면서 읽기도 한다. 옛 파드가 새 값을 받으면 홀드 원장 사건이 보류되므로, 이미 운영 중이면 읽는 판을 먼저 배포한다. 지금은 운영 배포 전이라 나누지 않았다.
- 회차 취소(일괄 환불)는 판매 행을 RETURNED로 바꾸지 않는다. 그래서 취소된 회차의 판매 좌석 수도 줄지 않는다. 전부터 그랬고 이번에 바꾸지 않았다.
- 판매 사건의 선택 칸 `holdId`·`purchaseSessionId`는 싣지 않는다.
- JSON으로 남은 토픽: `trade.purchase-sessions`, `trade.settlements`, `identity.*`, `control.*`, `audit.data-accessed`, `ops.command-events`.

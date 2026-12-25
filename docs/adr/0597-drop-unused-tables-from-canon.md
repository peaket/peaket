# ADR-0597: 만들지 않은 표 셋을 정본에서 뺀다

- **상태**: 채택(2026-12-25, 소유자 결정 D25-8 사4. 결정 3은 같은 표의 U-03 추천). [ADR-0086](0086-query-index-rules-plan-diagnostics-data-pattern-gaps.md) 결정 10의 `event_cancellation_approval`을 결정 3이 대신한다.
- **관련**: [ADR-0301](0301-ticket-addons-fulfillment-unclaimed-auto-cancel.md), docs/data.md §2 ③·⑤, docs/features/transfer-refund.md §10
- **관련 ID**: FR-014, FR-055, R-T9, R-T22

## 맥락

정본의 표 그림에 칸까지 있지만 만드는 마이그레이션이 없는 표가 있었다. 셋은 다른 자리가 이미 그 일을 하고 있다.

## 결정

1. **`event_refund_pg_part`를 뺀다.** 일괄 환불의 결제사별 진행과 멈춤은 purchase `event_cancellation_request.progress`와 티켓마다 한 행인 `event_refund_item`으로 센다.
2. **`ticket_addon`을 뺀다.** 이용권이 어느 티켓의 것인지는 core `merch_order_item.linked_ticket_id`가 안다. 용어 '티켓 연동 부가 상품'은 그대로 쓴다.
3. **`event_cancellation_approval`을 빼고 검사 하나로 바꾼다.** 회차 취소의 승인자는 한 명이라 표가 필요 없다. ops `event_cancellation_request`에 판정자와 승인자가 다르다는 CHECK를 건다: `approved_by IS NULL OR judged_by IS NULL OR approved_by <> judged_by`. **이 CHECK는 아직 없다.** 지금은 앱만 막는다(docs/lanes/unbuilt-2026-12-25.md U-03).

## 결과

- 결정 1·2로 바뀌는 코드는 없다.
- 결제사마다 멈춘 까닭과 멈춘 사람을 표의 칸으로 찾을 수는 없다. 진행 JSON과 감사 기록에서 찾는다.
- 이용권의 상태를 ticket DB만 보고는 알 수 없다. 티켓이 취소되면 core가 주문 항목을 고친다.

## 되돌릴 조건

- 결제사별 멈춤을 여러 건 견줘 찾는 화면이 필요해지면 결정 1을 다시 본다.
- 현장 스캐너가 이용권을 확인하게 되면 결정 2를 다시 본다.
- 회차 취소에 승인자가 둘 이상 필요해지면 결정 3의 CHECK를 자식 표로 바꾼다.

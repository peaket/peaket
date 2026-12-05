# ADR-0434: 공연예술통합전산망이 읽는 대사 완료 원장 — payment 금액·건수와 purchase 표 수를 나눠 읽는다

- **상태**: 채택(2026-12-05, 소유자 결정 2026-12-05 ⑦과 그 뒤 확인한 표 수 원천 결정). F-07-16 G-1.
- **관련**: [ADR-0433](0433-kopis-daily-report-first-implementation.md)(첫 구현·원장 포트), [ADR-0044](0044-dual-pg-selection-and-switchover.md)(일일 대사), [ADR-0418](0418-step-lines-close-at-target-grade.md), [ADR-0373](0373-seven-day-completion-scope-and-light-process.md)(동결·범위), `docs/features/transfer-refund.md` §2.4·§13, `docs/features/payment.md` §8, `docs/api/proto/README.md` §2.
- **관련 ID**: FR-054, R-T16, LCH-170(합친 LCH-140), ASVS v5.0.0-15.3.1·16.3.4·16.5.2, 공연법 §4②·③.

## 맥락

- `docs/features/transfer-refund.md` §2.4는 core-svc 하루 작업이 “대사가 끝난 원장(payment §8)을 모아” 10개 항목을 보낸다고 정했다. `docs/features/payment.md` §8 846행은 공연예술통합전산망 전송도 “같은 대사 완료 원장”을 쓴다고 정했다.
- F-07-16의 첫 구현(ADR-0433)은 core-svc에 `ReconciledLedger` 포트와 메모리 대역만 두고, 실제 읽기 경로를 G-1로 남겼다. 그때는 payment-svc·proto를 다른 세션이 고치는 중이었다.
- 2026-12-05 소유자 결정 ⑦은 “원장 대사 완료를 아는 경로는 payment-svc 내부 gRPC `GetReconciledLedgerDay`로 한다”고 정했다.
- 그런데 payment DB의 `payment` 표는 **주문 1건당 1행**이고(`payment_order_id_key`), 금액·취소 금액은 있어도 **표 수(관람자 수) 칸이 없다**. `payment_cancel`도 취소 금액만 있다. KOPIS 보고의 `LedgerDayTotals`는 `ticketCount`·`refundedTicketCount`를 요구하므로 payment-svc 하나로는 채울 수 없다.
- 표 수의 원천은 purchase-svc다. 판매 표는 `seat_sale`(승인된 주문의 좌석 행), 환급 표는 `order_cancellation`(표 하나가 한 행이고 `status_changed_at`이 REFUNDED가 된 시각)에 있다.

## 결정

1. **payment 쪽 계약**: payment-svc `PaymentService`에 내부 읽기 RPC `GetReconciledLedgerDay(report_date)`를 더한다. 응답은 `reconciled`와 회차별 `approvedCount`·`approvedAmount`·`refundedCount`·`refundedAmount`다. 상태를 쓰지 않고 읽기만 한다.
2. **purchase 쪽 계약**: purchase-svc gRPC 포트에 새 내부 서비스 `TicketStatsService.GetDailyTicketCounts(report_date)`를 더한다. 응답은 회차별 `soldCount`·`refundedCount`다. purchase-svc의 내부 서비스 허용 목록에 core-svc만 넣는다.
3. **합치는 자리**: core-svc `GrpcReconciledLedger`가 두 gRPC를 차례로 부르고 `LedgerDayTotals`로 합친다. `ReconciledLedger` 포트는 그대로다. payment의 `refundedCount`는 환급 건수, purchase의 `refundedCount`는 환급 표 수로 서로 다른 칸에 들어간다.
4. **대사 완료 판정**: payment-svc에 설정된 결제사(`activePgs`)가 모두 그날 `reconciliation_run.status = 'DONE'`일 때만 `reconciled=true`다. 하나라도 RUNNING·FAILED이거나 행이 없으면 `PENDING`이다. 설정된 결제사가 0개면 확인할 수 없으므로 `PENDING`이다. `activePgs`는 시작 조립의 `PaymentGateways.of(pg)`가 있는 결제사로 정하고, 대사 실행기와 같은 기준을 쓴다.
5. **payment 숫자 규칙**: KST 하루 `[00:00, 다음 날 00:00)`에 `payment.approved_at`이 든 TICKET 결제를 회차별로 센다. 상태는 `APPROVED`·`PARTIAL_CANCELED`·`CANCELED`를 포함하고 `failure_category = 'DEPOSIT_CANCELED'`는 뺀다(정산 원천과 같은 규칙). 환급은 같은 날 `payment_cancel.canceled_at`이 들고 `status = 'CANCELED'`인 행을 결제의 회차로 묶어 센다. 굿즈(`order_kind = 'MERCH'`, `event_id IS NULL`)는 뺀다. 승인 뒤 나중에 환급된 결제는 승인한 날의 승인으로 남고, 환급한 날의 환급으로 따로 센다.
6. **purchase 숫자 규칙**: 판매 표 수는 그날 `order_event.to_status = 'APPROVED'`가 생긴 주문의 `seat_sale` 행 수다(주문이 승인된 날 판 표). 환급 표 수는 그날 `order_cancellation.status_changed_at`이 든 `status = 'REFUNDED'` 행 수다(한 행이 표 하나). 회차는 `seat_sale.event_id`·`purchase_order.event_id`로 찾는다.
7. **실패·빈칸**: 두 호출 가운데 하나라도 실패(`UNAVAILABLE`·`DEADLINE_EXCEEDED`·`INTERNAL` 등)하거나 payment가 `PENDING`이면 core는 `PENDING`을 돌려 그날을 보내지 않는다. 한쪽 응답에 없는 회차는 0으로 채우되, 두 쪽 회차 ID의 합집합을 쓴다. 응답·로그에는 회차 ID와 숫자만 두고 계정·연락처·카드·계좌·결제 참조를 넣지 않는다. `INVALID_ARGUMENT`는 설정·코드 결함으로 보고 `{kind:'kopis-ledger-unavailable', dependency, code}` 경고 한 줄만 남긴 뒤 `PENDING`으로 다음 깨어남에 다시 본다.
8. **배포·조립**: core-svc relay는 `PEAKET_PAYMENT_GRPC_ADDR`·`PEAKET_PURCHASE_GRPC_ADDR`가 모두 있을 때만 `kopis`를 조립한다. 둘 중 하나라도 없으면 지금처럼 일을 등록하지 않고 `kopis-report-unwired` 경고 한 줄이다. 로컬 데모 bundle Service에 payment-grpc 포트를 더하고, 데모 core-svc에 두 주소를 넣는다. 운영 값 이름은 `docs/devops.md`에 남기고 실제 값은 배포 환경 값 몫으로 둔다.
9. **계약 생성**: proto 원본(`docs/api/proto`)을 고치고 `pnpm --filter @peaket/contracts gen`으로 생성물을 만든다. openapi·api-client는 바꾸지 않는다(화면 계약이 아니다).
10. **등급**: B. 돈을 읽기만 하고 상태를 바꾸지 않는다.

## 검토한 다른 안

| 안 | 고르지 않은 까닭 |
| --- | --- |
| payment-svc가 표 수를 추정한다(승인 건수=표 수) | 주문 하나가 여러 표일 수 있어 법정 관람자 수가 틀어진다. |
| payment DB에 `ticket_count`를 더하고 purchase-svc가 승인·취소 때 보낸다 | 결제 승인 핫패스와 스키마를 바꾸고, 이미 쌓인 행의 표 수를 소급 채울 길이 없다. 환급 표 수는 부분 취소와 여러 표 주문 때문에 payment만으로도 정확히 셀 수 없다. |
| purchase-svc가 payment-svc를 불러 합친다 | 표 수 원천이 돈 원천을 부르는 역방향 의존이 생기고, 대사 완료 판정의 주인도 흐려진다. |
| core-svc가 payment DB·purchase DB를 직접 읽는다 | 서비스마다 DB를 따로 두는 규칙을 깬다. |

## 되돌릴 조건

- KOPIS 연동 규격을 받아 표 수·관람자 수의 뜻이 바뀌면 이 ADR의 숫자 규칙을 규격에 맞춘다(해시 판 `v2`).
- payment-svc가 결제 승인 때 표 수를 함께 저장하는 계약을 갖게 되면 `GetReconciledLedgerDay`가 표 수까지 줄 수 있다. 그때 purchase gRPC를 없애거나 보조 검증으로 남긴다.
- 대사 실행기가 결제사별이 아니라 전체 하나로 바뀌면 결정 4의 `activePgs` 판정을 그 실행 행 하나로 바꾼다.

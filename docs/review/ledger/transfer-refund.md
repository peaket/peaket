# 완성 장부: transfer-refund

`tools/ci/ledger.mjs`가 정본에서 다시 쓴다. 손으로 고치지 않는다(상태·등급·사유는 `docs/review/ledger-notes.md`). 원천: `docs/features/transfer-refund.md`, `docs/security/asvs/transfer-refund.md`. 전체 개수와 이 도구의 한계는 `docs/review/ledger/README.md`에 있다.

| 등급 | 자동 시험 | ID만 | 측정 | 사람 확인 | 미검증 | 다른 단계 | 없앰 | 해당 없음 | 빈칸 | 합계 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A | 245 | 1 | 1 | 0 | 3 | 3 | 0 | 0 | 0 | 253 |
| B | 107 | 0 | 0 | 0 | 1 | 1 | 0 | 20 | 0 | 129 |
| 합계 | 352 | 1 | 1 | 0 | 4 | 4 | 0 | 20 | 0 | 382 |

## docs/features/transfer-refund.md

| 항목 | 세부 | 제목 | 판정 기준 앞부분 | 상태 | 등급 | 근거 |
| --- | --- | --- | --- | --- | --- | --- |
| R-T1 | — | 양도 요청 뒤 48시간 경과 | 요청은 EXPIRED, 티켓은 보낸 사람에게, 받는 사람이 수락하면 409 | 자동 시험 | A | 시험: apps/web/src/_pages/ticket-transfer/model/transfer-flow.test.mjs, apps/web/src/_pages/transfer-offer/model/offer-flo… |
| R-T2 | — | 받은 사람이 다른 회원에게 양도 시도 | 409, 보안 이벤트 기록 | 자동 시험 | A | 시험: apps/web/src/_pages/ticket-transfer/model/transfer-flow.test.mjs, services/ticket-svc/test-int/transfer-wiring.int.t… |
| R-T3 | — | 양도 요청 중 결제자 취소 | 409, 안내 문구 | 자동 시험 | A | 시험: services/purchase-svc/test-int/cancellation.int.test.ts, services/purchase-svc/test/cancel-ticket.test.ts 외 1곳 |
| R-T4 | — | 돌려받은 뒤 결제자 취소 | 공제율대로 결제자가 처음 결제한 수단으로 환급 | 자동 시험 | A | 시험: services/purchase-svc/test-int/cancellation.int.test.ts, services/purchase-svc/test/cancel-ticket.test.ts |
| R-T5 | — | 수락·스캔·취소 동시 경합 1,000회 | 각 시도에서 정확히 하나만 성공 | 측정 | A | F-05-11 부하 무대 · 수락·스캔·취소 동시 경합 1,000회는 k6 시나리오(`loadtest/scenarios/transfer-race.js`)로 두고 측정 창에서 돌린다. 2026-12-02 시나리오… |
| R-T6 | — | 재량 면제 29만 원과 31만 원 | 29만 원은 `cs_lead` 1인 승인, 31만 원은 2인 승인이 필요하다 | 자동 시험 | A | 시험: services/ops-svc/test/approval-lifecycle-http.test.ts |
| R-T7 | — | 요청자가 자기 승인 업무를 승인 | 403 | 자동 시험 | A | 시험: services/ops-svc/test/approval-lifecycle-http.test.ts |
| R-T29 | ① | 승인 업무 철회와 만료(추천 적용 2026-10-28, 기술 검토… | ①은 WITHDRAWN과 사유가 남고 상위 승인자 알림이 멈춘다 | 자동 시험 | A | 시험: services/ops-svc/test/approval-lifecycle-http.test.ts |
| R-T29 | ② | 승인 업무 철회와 만료(추천 적용 2026-10-28, 기술 검토… | ②는 403 | 자동 시험 | A | 시험: services/ops-svc/test/approval-lifecycle-http.test.ts |
| R-T29 | ③ | 승인 업무 철회와 만료(추천 적용 2026-10-28, 기술 검토… | ③은 EXPIRED(`TARGET_CHANGED`)이고 요청자·승인자에게 알림이 간다 | 자동 시험 | A | 시험: services/ops-svc/test/approval-lifecycle-http.test.ts |
| R-T29 | ④ | 승인 업무 철회와 만료(추천 적용 2026-10-28, 기술 검토… | ④는 EXPIRED, 지급일이 다음 영업일로 미뤄지고 다음 영업일 09시에 새 묶음이 생긴다 | 자동 시험 | A | 시험: services/ops-svc/test-int/payout-approval-expiry.int.test.ts, services/ops-svc/test/approval-expiry-payout.test.ts… |
| R-T29 | ⑤ | 승인 업무 철회와 만료(추천 적용 2026-10-28, 기술 검토… | ⑤는 승인 직전 만료 판정으로 실행되지 않는다. 모든 전이가 감사 로그에 남는다 | 자동 시험 | A | 시험: services/ops-svc/test/approval-lifecycle-http.test.ts |
| R-T8 | — | 회차 취소 1만 건 일괄 환불, 결제사 한도 300 TPS(초당 처리… | 한도 초과 0, 중복 환급 0, 진행률이 실제와 일치 | 자동 시험 | A | 시험: services/purchase-svc/test/event-refund-token-bucket.test.ts |
| R-T9 | — | 일괄 환불 중 결제사 오류율 급증(추천 적용 2026-10-28, 기술… | 4.9%·19건은 멈추지 않는다. 5%·20건·서킷 열림은 토스형 몫만 멈추고 SEV2가 나며, 포트원형 몫은 계속한다. 멈춘 동안 토스형 새 취소 호출은… | 자동 시험 | A | 시험: services/purchase-svc/test-int/event-refund-grpc.int.test.ts, services/purchase-svc/test-int/event-refund.int.test.t… |
| R-T22 | ① | 일괄 환불 수동 일시정지·재개와 업무 거절(추천 적용… | ① 모든 몫이 멈추고 이미 보낸 호출만 답을 받는다 | 자동 시험 | A | 시험: services/purchase-svc/test/event-refund-gat130.test.ts |
| R-T22 | ② | 일괄 환불 수동 일시정지·재개와 업무 거절(추천 적용… | ② 그 몫만 멈춘다 | 자동 시험 | A | 시험: services/ops-svc/test/event-cancellations.test.ts, services/purchase-svc/test/event-refund-gat130.test.ts |
| R-T22 | ③ | 일괄 환불 수동 일시정지·재개와 업무 거절(추천 적용… | ③ 403 | 자동 시험 | A | 시험: services/ops-svc/test-int/command-execution-refund.int.test.ts, services/ops-svc/test/command-role-policy.test.ts 외… |
| R-T22 | ④ | 일괄 환불 수동 일시정지·재개와 업무 거절(추천 적용… | ④ 작업 전체가 `AUTO_REJECT_RATE`로 멈추고 거절 건은 CS 처리함 '일괄 환불 실패'에 오른다 | 자동 시험 | A | 시험: services/purchase-svc/test/event-refund-gat130.test.ts |
| R-T22 | ⑤ | 일괄 환불 수동 일시정지·재개와 업무 거절(추천 적용… | ⑤ 기준 3으로 바로 다시 멈춘다 | 자동 시험 | A | 시험: services/purchase-svc/test/event-refund-gat130.test.ts |
| R-T22 | ⑥ | 일괄 환불 수동 일시정지·재개와 업무 거절(추천 적용… | ⑥ 1시간마다 다시 알린다. 모든 정지·재개가 사유와 함께 감사 로그에 남는다 | 자동 시험 | A | 시험: services/purchase-svc/test/event-refund-gat130.test.ts |
| R-T23 | ① | 판매 중지·재개·회차 취소 요청(추천 적용 2026-10-28… | ① 403 | 자동 시험 | A | 시험: services/ops-svc/test/commands-http.test.ts |
| R-T23 | ② | 판매 중지·재개·회차 취소 요청(추천 적용 2026-10-28… | ② 같은 트랜잭션으로 비공개가 되고 검색·홈에서 빠지며 CDN 무효화를 부른다. 판매 중인 회차의 새 홀드·결제 접수는 423이고 serving이 멈추며, 대기… | 자동 시험 | A | 시험: services/core-svc/test-int/sale-suspension.int.test.ts, services/payment-svc/test/settlement-sale-suspension.test.ts |
| R-T23 | ③ | 판매 중지·재개·회차 취소 요청(추천 적용 2026-10-28… | ③ 판매 중지가 풀리지 않는다 | 자동 시험 | A | 시험: services/purchase-svc/test/sale-suspension-boundary.test.ts |
| R-T23 | ④ | 판매 중지·재개·회차 취소 요청(추천 적용 2026-10-28… | ④ 판매 중이던 회차는 다시 열리고, 오픈 시각이 지난 회차는 열리지 않으며 파트너에게 오픈 시각을 바꾸라고 알린다 | 자동 시험 | A | 시험: services/core-svc/test-int/sale-suspension.int.test.ts, services/core-svc/test/sale-reopen-approval.http.test.ts 외… |
| R-T23 | ⑤ | 판매 중지·재개·회차 취소 요청(추천 적용 2026-10-28… | ⑤ 409 `sale-not-suspended` | 자동 시험 | A | 시험: services/core-svc/test-int/sale-suspension.int.test.ts, services/core-svc/test/sale-suspension.test.ts 외 3곳 |
| R-T23 | ⑥ | 판매 중지·재개·회차 취소 요청(추천 적용 2026-10-28… | ⑥ 요청이 생기고 판정·판정자 외 1인 확정·일괄 환불이 docs/planning/03 §2.11대로 이어진다 | 자동 시험 | A | 시험: services/core-svc/test/sale-reopen-approval.http.test.ts, services/core-svc/test/sale-reopen.test.ts 외 3곳 |
| R-T24 | — | 입장 시작 뒤 회차 취소(추천 적용 2026-10-28, 기술 검토… | 여섯 가지 모두 환급 대상이고, 입장 기록 마감을 기다리지 않고 일괄 환불이 시작된다. 보류 중이던 예매 취소는 공제 없이 전액으로 바뀌고, 양도 요청은 먼저… | 자동 시험 | A | 시험: services/purchase-svc/test-int/event-cancel-r-t24.int.test.ts, services/purchase-svc/test/event-ticket-canceller.tes… |
| R-T25 | ① | 회차 취소·연기 때 진행 중인 양도 요청(추천 적용… | ① 양도 요청이 모두 WITHDRAWN(사유 `EVENT_CANCELLED`)이 되고, 같은 트랜잭션에서 결제자 환급이 걸려 3영업일 안에 끝난다. 받는 사람과… | 자동 시험 | A | 시험: services/purchase-svc/test/event-postpone-withdraw-f0511.test.ts, services/ticket-svc/test-int/transfer-f0511.int.te… |
| R-T25 | ② | 회차 취소·연기 때 진행 중인 양도 요청(추천 적용… | ② 철회와 수락 가운데 하나만 성공하고, 어느 쪽이든 환급은 결제자에게 한 번만 간다 | 자동 시험 | A | 시험: services/purchase-svc/test/event-postpone-withdraw-f0511.test.ts, services/ticket-svc/test-int/transfer-f0511.int.te… |
| R-T25 | ③ | 회차 취소·연기 때 진행 중인 양도 요청(추천 적용… | ③ 연기 확정 때 양도 요청이 WITHDRAWN(사유 `EVENT_POSTPONED`)이 되고, 회차 취소 요청은 REFUND_WINDOW에 머물다가 기간이… | 자동 시험 | A | 시험: services/purchase-svc/test/event-postpone-withdraw-f0511.test.ts, services/ticket-svc/test-int/transfer-f0511.int.te… |
| R-T10 | — | 주최 측 귀책 판정, 할인 판매 표 포함 | 배상액이 실제 결제 금액의 10%이고(33,333원 결제는 원 미만 올림으로 3,334원, 기술 검토 낮음-095), PEAKET이 먼저 송금한 뒤 그 금액의… | 자동 시험 | A | 시험: services/payment-svc/test-int/compensation-transfer.int.test.ts, services/payment-svc/test/settlement-guarantee-coll… |
| R-T11 | — | 배상 계좌 입력 | DB·로그에 계좌번호가 없다(끝 4자리만) | 자동 시험 | A | 시험: services/payment-svc/test-int/compensation-transfer.int.test.ts, services/purchase-svc/test/compensations-http.test… |
| R-T12 | — | 분쟁 접수 후 영업일 경과 | 3영업일·10영업일 기한 배지와 1영업일 전 알림 | 자동 시험 | A | 시험: services/ops-svc/test/cs-case-deadline-tick.test.ts, services/ops-svc/test/cs-case-deadlines.test.ts |
| R-T13 | ① | 남용 기준 해당 계정(세부 번호는 추천 적용 2026-12-04… | ① 49장에서는 표시가 없고, 50장째에 남용 표시 건 하나와 확인 대기 승인 업무 하나가 생기며 예매는 그대로다 | 자동 시험 | A | 시험: apps/console-host/src/pages/cs-approvals/ui/approval-decisions.test.mjs… |
| R-T13 | ② | 남용 기준 해당 계정(세부 번호는 추천 적용 2026-12-04… | ② 두 곳 반영 뒤 Done이고, 입장 확정·주문 생성이 403 `booking-restricted`이며 화면 사본에 소명 기한이 있다 | 자동 시험 | A | 시험: apps/console-host/src/pages/cs-approvals/model/booking-restriction.test.mjs… |
| R-T13 | ③ | 남용 기준 해당 계정(세부 번호는 추천 적용 2026-12-04… | ③ 제한이 없고 건이 해결된다 | 자동 시험 | A | 시험: apps/console-host/src/pages/cs-approvals/model/booking-restriction.test.mjs… |
| R-T13 | ④ | 남용 기준 해당 계정(세부 번호는 추천 적용 2026-12-04… | ④ 403 | 자동 시험 | A | 시험: apps/console-host/src/pages/cs-approvals/model/booking-restriction.test.mjs… |
| R-T13 | ⑤ | 남용 기준 해당 계정(세부 번호는 추천 적용 2026-12-04… | ⑤ 두 곳에서 풀린 뒤 Done이고 소명 건이 해결된다 | 자동 시험 | A | 시험: apps/console-host/src/pages/cs-inbox/model/abuse-flag.test.mjs, services/ops-svc/test-int/abuse-restriction.int.test… |
| R-T13 | ⑥ | 남용 기준 해당 계정(세부 번호는 추천 적용 2026-12-04… | ⑥ '기한 경과'이고 풀기 승인 업무가 없다 | 자동 시험 | A | 시험: services/ops-svc/test/abuse-restriction.test.ts |
| R-T56 | ① | 현장 확인 건을 남용 표시로 넘기기(추천 적용 2026-12-23… | ① 앞의 둘만 결과 기한 3영업일의 건 하나씩이 되고, 끊긴 뒤 다시 보내도 하나다 | 자동 시험 | A | 시험: services/ticket-svc/test-int/gate-flag-review.int.test.ts |
| R-T56 | ② | 현장 확인 건을 남용 표시로 넘기기(추천 적용 2026-12-23… | ② 스캔·키·양도 이력이 보이고, 끊기면 건은 열리되 자료를 못 읽었다고 알린다 | 자동 시험 | A | 시험: apps/console-host/src/pages/cs-inbox/ui/entry-review.test.mjs, services/ops-svc/test-int/abuse-handover.int.test.ts… |
| R-T56 | ③ | 현장 확인 건을 남용 표시로 넘기기(추천 적용 2026-12-23… | ③ 현장 확인 건 해결, 남용 표시 건 하나, 확인 대기 승인 업무 하나, 감사 한 줄이 생기고 예매 제한은 없다 | 자동 시험 | A | 시험: apps/console-host/src/pages/cs-inbox/ui/entry-review.test.mjs, services/ops-svc/test-int/abuse-handover.int.test.ts… |
| R-T56 | ④ | 현장 확인 건을 남용 표시로 넘기기(추천 적용 2026-12-23… | ④ 403이고 바뀐 것이 없다 | 자동 시험 | A | 시험: apps/console-host/src/pages/cs-inbox/ui/entry-review.test.mjs, services/ops-svc/test-int/abuse-handover.int.test.ts |
| R-T56 | ⑤ | 현장 확인 건을 남용 표시로 넘기기(추천 적용 2026-12-23… | ⑤ 모두 같은 남용 표시 건을 답하고 건·승인 업무·감사는 하나다 | 자동 시험 | A | 시험: services/ops-svc/test-int/abuse-handover.int.test.ts |
| R-T56 | ⑥ | 현장 확인 건을 남용 표시로 넘기기(추천 적용 2026-12-23… | ⑥ 모두 같은 남용 표시 건을 답하고 건·승인 업무·감사는 하나다 | 자동 시험 | A | 시험: services/ops-svc/test-int/abuse-handover.int.test.ts |
| R-T56 | ⑦ | 현장 확인 건을 남용 표시로 넘기기(추천 적용 2026-12-23… | ⑦ 스스로는 403 `approval-self-not-allowed`, 다른 사람의 승인으로만 제한이 걸린다 | 자동 시험 | A | 시험: apps/console-host/src/pages/cs-inbox/ui/entry-review.test.mjs, services/ops-svc/test-int/abuse-handover.int.test.ts |
| R-T56 | ⑧ | 현장 확인 건을 남용 표시로 넘기기(추천 적용 2026-12-23… | ⑧ 열린 건에 잇는다 · 제한 중이면 표시를 시스템이 닫는다 · 지난 표시를 닫고 새로 연다 | 자동 시험 | A | 시험: services/ops-svc/test-int/abuse-handover.int.test.ts |
| R-T56 | ⑨ | 현장 확인 건을 남용 표시로 넘기기(추천 적용 2026-12-23… | ⑨ 넘긴 뒤 남용 표시 건 링크와 '아직 제한되지 않음' 안내가 보인다 | 자동 시험 | A | 시험: apps/console-host/src/pages/cs-inbox/ui/entry-review.test.mjs |
| R-T57 | ① | 몰린 문의 묶어 답하기(2026-12-31, ADR-0709): ①②… | ① 오래 기다린 차례로 나오고 문의한 사람은 싣지 않는다 | 자동 시험 | A | 시험: services/core-svc/test/support-case.grpc.test.ts |
| R-T57 | ② | 몰린 문의 묶어 답하기(2026-12-31, ADR-0709): ①②… | ② 오래 기다린 차례로 나오고 문의한 사람은 싣지 않는다 | 자동 시험 | A | 시험: services/core-svc/test/support-case.grpc.test.ts |
| R-T57 | ③ | 몰린 문의 묶어 답하기(2026-12-31, ADR-0709): ①②… | ③ 두 번 답하지 않는다. 다시 물은 문의에는 답한다 | 자동 시험 | A | 시험: services/core-svc/test-int/support-case.grpc.int.test.ts |
| R-T57 | ④ | 몰린 문의 묶어 답하기(2026-12-31, ADR-0709): ①②… | ④ 건마다 기록·알림·감사가 따로 남는다 | 자동 시험 | A | 시험: services/ops-svc/test/group-replies.test.ts |
| R-T57 | ⑤ | 몰린 문의 묶어 답하기(2026-12-31, ADR-0709): ①②… | ⑤ 건너뛰고 나머지는 보낸다 | 자동 시험 | A | 시험: services/ops-svc/test/group-replies.test.ts |
| R-T57 | ⑥ | 몰린 문의 묶어 답하기(2026-12-31, ADR-0709): ①②… | ⑥ 실패한 건만 새로 나간다 | 자동 시험 | A | 시험: services/ops-svc/test/group-replies.test.ts |
| R-T57 | ⑦ | 몰린 문의 묶어 답하기(2026-12-31, ADR-0709): ①②… | ⑦ 아무것도 보내지 않는다 | 자동 시험 | A | 시험: services/ops-svc/test/group-replies.test.ts |
| R-T57 | ⑧ | 몰린 문의 묶어 답하기(2026-12-31, ADR-0709): ①②… | ⑧ 제목의 계좌번호를 가린다. 503이다. 해결한 건은 나오지 않는다 | 자동 시험 | A | 시험: services/ops-svc/test/group-replies.test.ts |
| R-T57 | ⑨ | 몰린 문의 묶어 답하기(2026-12-31, ADR-0709): ①②… | ⑨ 제목의 계좌번호를 가린다. 503이다. 해결한 건은 나오지 않는다 | 자동 시험 | A | 시험: services/ops-svc/test/group-replies.test.ts |
| R-T57 | ⑩ | 몰린 문의 묶어 답하기(2026-12-31, ADR-0709): ①②… | ⑩ 몇 건인지 확인한 뒤에만 보내고, CS 담당자에게만 보인다 | 자동 시험 | A | 시험: apps/console-host/src/pages/cs-inbox/ui/group-reply.test.mjs |
| R-T57 | ⑪ | 몰린 문의 묶어 답하기(2026-12-31, ADR-0709): ①②… | ⑪ 몇 건인지 확인한 뒤에만 보내고, CS 담당자에게만 보인다 | 자동 시험 | A | 시험: apps/console-host/src/pages/cs-inbox/ui/group-reply.test.mjs |
| R-T57 | ⑫ | 몰린 문의 묶어 답하기(2026-12-31, ADR-0709): ①②… | ⑫ 몇 건인지 확인한 뒤에만 보내고, CS 담당자에게만 보인다 | 자동 시험 | A | 시험: apps/console-host/src/pages/cs-inbox/ui/group-reply.test.mjs |
| R-T57 | ⑬ | 몰린 문의 묶어 답하기(2026-12-31, ADR-0709): ①②… | ⑬ 제목의 계좌번호를 가린다. 503이다. 해결한 건은 나오지 않는다 | 자동 시험 | A | 시험: services/ops-svc/test-int/cs-cases.int.test.ts |
| R-T58 | ① | 판정한 회차 취소·연기 요청의 최종 반려(2027-01-01… | ① REJECTED이고 사유가 보이며 미룸이 풀리고 건이 닫힌다. 새 요청을 낼 수 있다 | 자동 시험 | A | 시험: services/ops-svc/test/event-cancellation-final-rejection.test.ts |
| R-T58 | ② | 판정한 회차 취소·연기 요청의 최종 반려(2027-01-01… | ② REJECTED이고 사유가 보이며 미룸이 풀리고 건이 닫힌다. 새 요청을 낼 수 있다 | 자동 시험 | A | 시험: services/ops-svc/test/event-cancellation-final-rejection.test.ts |
| R-T58 | ③ | 판정한 회차 취소·연기 요청의 최종 반려(2027-01-01… | ③ REJECTED이고 사유가 보이며 미룸이 풀리고 건이 닫힌다. 새 요청을 낼 수 있다 | 자동 시험 | A | 시험: services/ops-svc/test/event-cancellation-final-rejection.test.ts |
| R-T58 | ④ | 판정한 회차 취소·연기 요청의 최종 반려(2027-01-01… | ④ 거절하고 그대로다 | 자동 시험 | A | 시험: services/ops-svc/test/event-cancellation-final-rejection.test.ts |
| R-T58 | ⑤ | 판정한 회차 취소·연기 요청의 최종 반려(2027-01-01… | ⑤ 거절하고 그대로다 | 자동 시험 | A | 시험: services/ops-svc/test/event-cancellation-final-rejection.test.ts |
| R-T58 | ⑥ | 판정한 회차 취소·연기 요청의 최종 반려(2027-01-01… | ⑥ 거절하고 그대로다 | 자동 시험 | A | 시험: services/ops-svc/test/event-cancellation-final-rejection.test.ts |
| R-T58 | ⑦ | 판정한 회차 취소·연기 요청의 최종 반려(2027-01-01… | ⑦ 하나만 되고 미룸이 남지 않는다 | 자동 시험 | A | 시험: services/ops-svc/test/event-cancellation-final-rejection.test.ts |
| R-T58 | ⑧ | 판정한 회차 취소·연기 요청의 최종 반려(2027-01-01… | ⑧ 진행 중으로 맞추고 409 | 자동 시험 | A | 시험: services/ops-svc/test/event-cancellation-final-rejection.test.ts |
| R-T58 | ⑨ | 판정한 회차 취소·연기 요청의 최종 반려(2027-01-01… | ⑨ 끝나고 경고를 남긴다 | 자동 시험 | A | 시험: services/ops-svc/test/event-cancellation-final-rejection.test.ts |
| R-T58 | ⑩ | 판정한 회차 취소·연기 요청의 최종 반려(2027-01-01… | ⑩ commander만, 400 | 자동 시험 | A | 시험: services/ops-svc/test/event-cancellations-http.test.ts |
| R-T58 | ⑪ | 판정한 회차 취소·연기 요청의 최종 반려(2027-01-01… | ⑪만들지 않거나 하나만 이긴다 | 자동 시험 | A | 시험: services/purchase-svc/test-int/event-refund.int.test.ts |
| R-T58 | ⑫ | 판정한 회차 취소·연기 요청의 최종 반려(2027-01-01… | ⑫만들지 않거나 하나만 이긴다 | 자동 시험 | A | 시험: services/purchase-svc/test-int/event-refund.int.test.ts |
| R-T58 | ⑬ | 판정한 회차 취소·연기 요청의 최종 반려(2027-01-01… | ⑬ 총괄 책임자에게만 보인다 | 자동 시험 | A | 시험: apps/console-host/src/pages/cancellation/ui/cancellation-writes.test.mjs |
| R-T14 | — | 판매 승인 전 공연 URL 직접 접근 | 404 또는 비공개 안내가 나오고, 대기열에 들어갈 수 없다 | 자동 시험 | A | 시험: services/core-svc/test/event-summary.http.test.ts, services/queue-svc/test/entry-cases.ts |
| R-T15 | — | 결제 직전 화면 | 판매자 이름과 중개자 고지 문장이 보이고, 글씨 크기 규칙을 통과한다 | 자동 시험 | A | 시험: apps/web/src/_pages/checkout/model/checkout-seller-notice.test.mjs, apps/web/src/shared/config/broker-notice.test.mj… |
| R-T16 | ⑲ | 공연예술통합전산망 시뮬레이터 하루 장애 | ⑲ ). 같은 판 번호로 다시 돌아도 늘지 않고, 새 판 번호·재개·멈춤 아님·멈춤 여부 모름에서는 그 규칙대로 다시 재거나 내지 않는다( | 자동 시험 | A | 시험: services/core-svc/test/f0716-g3b-kopis-pause-alert.test.ts |
| R-T16 | ⑳ | 공연예술통합전산망 시뮬레이터 하루 장애 | ⑳ , 소유자 결정 2026-12-08, ADR-0448) | 자동 시험 | A | 시험: services/core-svc/test/f0716-g3b-kopis-pause-alert.test.ts |
| R-T17 | — | 입장 시작 뒤 수락·돌려주기·회수 | 모두 409 `ENTRY_STARTED`이고, 키와 보유자에 변화가 없다 | 자동 시험 | A | 시험: apps/web/src/_pages/transfer-offer/model/offer-flow.test.mjs, apps/web/src/widgets/ticket-wallet/model/transfer-acti… |
| R-T18 | — | 재승인 대기 중 공개와 판매: 판매 중인 공연의 가격을 바꾼 뒤 공연… | 재승인을 기다리는 동안 공개·판매는 마지막 승인 가격으로 계속된다. 재승인하면 새 가격이 반영되고 캐시(자주 쓰는 값을 가까운 곳에 복사해 둔 것)가… | 자동 시험 | A | 시험: services/core-svc/test/sale-review-r18.http.test.ts |
| R-T19 | — | 판매 승인 때 결제사 지정 고정: 지정 없는 공연을 승인한 뒤 플랫폼… | 승인할 때 그 시점의 기본값이 그 공연의 회차마다 지정으로 저장되고(결제사 지정은 회차 칸, §2.1 확인 항목 4, 2026-11-01 정합 점검), 배포… | 자동 시험 | A | 시험: services/core-svc/test/ops-sale-review-pg.http.test.ts, services/core-svc/test/sale-approval-pg.test.ts |
| R-T20 | ① | CS 처리함 기한과 재발송: 추가 검증 이의·미보고 스캐너·환불 대기… | ① 기한 배지(10영업일·3영업일·3영업일)와 1영업일 전 알림이 맞다 | 자동 시험 | A | 시험: services/ops-svc/test/cs-case-deadline-tick.test.ts, services/ops-svc/test/cs-case-deadlines.test.ts |
| R-T20 | ② | CS 처리함 기한과 재발송: 추가 검증 이의·미보고 스캐너·환불 대기… | ② 환불 계좌 요청이 다음 영업일·그다음 영업일 10:00과 그 뒤 7일마다 나간다(GAT-130에 합친 GAT-100이 한다, 추천 적용 2026-11-23… | 자동 시험 | A | 시험: services/purchase-svc/test-int/refund-account.int.test.ts, services/purchase-svc/test/account-request-notices.test.t… |
| R-T20 | ③ | CS 처리함 기한과 재발송: 추가 검증 이의·미보고 스캐너·환불 대기… | ③ 실패한 승인 업무는 승인자가 approve를 다시 부르면(재인증) 같은 대상·금액으로만 다시 실행된다. 실행이 실패할 때 '승인 업무 실행 실패' 건이 하나… | 자동 시험 | A | 시험: services/ops-svc/test/cs-approval-failure-cases.test.ts |
| R-T21 | ① | 양도 거절·철회의 멱등키와 알림 링크로 들어오는 경우: ① 같은… | ① 두 번째도 처음 결과를 돌려주고 상태는 한 번만 바뀐다 | 자동 시험 | A | 시험: services/ticket-svc/test/transfer-domain.test.ts, services/ticket-svc/test/transfer-f0511.test.ts 외 1곳 |
| R-T21 | ② | 양도 거절·철회의 멱등키와 알림 링크로 들어오는 경우: ① 같은… | ② 400 `idempotency-key-invalid`로 거절된다(키 필수, guidelines §4) | 자동 시험 | A | 시험: services/ticket-svc/test/transfer-f0511.test.ts, services/ticket-svc/test/transfer-service.test.ts 외 1곳 |
| R-T21 | ③ | 양도 거절·철회의 멱등키와 알림 링크로 들어오는 경우: ① 같은… | ③ 링크의 첫 요청에는 팬 쿠키가 실리지 않고 응답은 정적 셸이다. 양도 요청 조회와 수락·거절은 화면 스크립트가 같은 사이트로 보내는 요청으로 간다 | 자동 시험 | A | 시험: apps/web/src/_pages/transfer-offer/model/offer-flow.test.mjs, apps/web/src/_pages/transfer-offer/ui/live-wiring.test… |
| R-T26 | ① | 예외 환불의 증빙과 미성년자 계약 취소(추천 적용 2026-10-28… | ① CS 책임자 1인 승인으로 3영업일 안에 환급된다. | 자동 시험 | A | 시험: services/purchase-svc/test-int/approval-refund-payment.int.test.ts, services/purchase-svc/test-int/approval-refund.i… |
| R-T26 | ② | 예외 환불의 증빙과 미성년자 계약 취소(추천 적용 2026-10-28… | ② 확인 사실과 확인자만 기록되고 파일은 저장되지 않는다. | 자동 시험 | A | 시험: services/ops-svc/test/approval-lifecycle-http.test.ts, services/purchase-svc/test-int/approval-refund-payment.int.te… |
| R-T26 | ③ | 예외 환불의 증빙과 미성년자 계약 취소(추천 적용 2026-10-28… | ③ 휴대폰 본인확인 대조 뒤 CS 책임자 1인이 승인하면 공제 없이 전액이 환급되고 좌석이 취소표로 돌아간다. 생년월일은 DB·로그에 0건이다 | 자동 시험 | A | 시험: services/identity-svc/test/minor-contract-check-http.test.ts, services/purchase-svc/test-int/approval-refund-payment… |
| R-T27 | ① | 고객 문의(추천 적용 2026-10-28, 기술 검토 중간-005):… | ① 201, 접수 번호 토스트, CS 처리함에 '문의' 건. | 자동 시험 | A | 시험: apps/web/src/_pages/inquiries/ui/live-wiring.test.mjs, apps/web/src/entities/inquiry/live.test.mjs 외 3곳 |
| R-T27 | ② | 고객 문의(추천 적용 2026-10-28, 기술 검토 중간-005):… | ② 오류 요약 두 줄과 첫 오류로 초점 이동. | 자동 시험 | A | 시험: apps/web/src/_pages/inquiries/ui/live-wiring.test.mjs, apps/web/src/_pages/inquiry-new/model/orders.test.mjs 외 2곳 |
| R-T27 | ③ | 고객 문의(추천 적용 2026-10-28, 기술 검토 중간-005):… | ③ 429와 안내 문구. | 자동 시험 | A | 시험: apps/web/src/entities/inquiry/live.test.mjs, services/core-svc/test-int/support-inquiry.int.test.ts 외 1곳 |
| R-T27 | ④ | 고객 문의(추천 적용 2026-10-28, 기술 검토 중간-005):… | ④ 진행 경과 3영업일·결과 10영업일 기한이 보인다. | 자동 시험 | A | 시험: apps/web/src/_pages/inquiries/ui/live-wiring.test.mjs, apps/web/src/entities/inquiry/live.test.mjs 외 2곳 |
| R-T27 | ⑤ | 고객 문의(추천 적용 2026-10-28, 기술 검토 중간-005):… | ⑤ 문의가 닫히고 추가 문의는 409. | 자동 시험 | A | 시험: apps/web/src/_pages/inquiries/ui/live-wiring.test.mjs, apps/web/src/entities/inquiry/live.test.mjs 외 2곳 |
| R-T27 | ⑥ | 고객 문의(추천 적용 2026-10-28, 기술 검토 중간-005):… | ⑥ 없는 문의와 같은 404. | 자동 시험 | A | 시험: apps/web/src/_pages/inquiries/ui/live-wiring.test.mjs, services/core-svc/test-int/support-inquiry.int.test.ts 외 2곳 |
| R-T27 | ⑦ | 고객 문의(추천 적용 2026-10-28, 기술 검토 중간-005):… | ⑦ 유형 목록이 12개이고 첨부 칸이 없다. CS 처리함에 category `RESALE_POST_REPORT`인 '문의' 건이 생긴다. 등록된 수집본(출처… | 자동 시험 | A | 시험: services/core-svc/test/support-inquiry.http.test.ts |
| R-T28 | ① | 후기 신고와 처리(추천 적용 2026-10-28, 기술 검토… | ① 확인 모달을 거친 뒤 201, 버튼이 비활성 [신고함]. | 미검증 | A | 웹 화면 검사 · 확인 모달과 초점은 브라우저에서 눌러야 한다. 서버의 201은 `review.http.test.ts`가 본다 |
| R-T28 | ② | 후기 신고와 처리(추천 적용 2026-10-28, 기술 검토… | ② 오류 요약으로 초점이 가고 확인 모달은 열리지 않는다. | 미검증 | A | 웹 화면 검사 · 확인 모달과 초점은 브라우저에서 눌러야 한다. 서버의 201은 `review.http.test.ts`가 본다 |
| R-T28 | ③ | 후기 신고와 처리(추천 적용 2026-10-28, 기술 검토… | ③ 처음은 오류, 다음은 CS 처리함에 '권리 침해 삭제 요청' 건(기한 1영업일 [가정]). | 자동 시험 | A | 시험: services/core-svc/test/review.http.test.ts |
| R-T28 | ④ | 후기 신고와 처리(추천 적용 2026-10-28, 기술 검토… | ④ 31일은 거부되고, 30일은 후기 자리에 임시조치 공시와 신청인·글쓴이 알림이 생긴다(글쓴이 알림에 신고한 사람이 없다). | 미검증 | A | 새 기능 · 31일 거부·30일 임시조치·공시는 시험이 있고 글쓴이 알림도 이어졌다(ADR-0548). 신고한 사람에게 가는 알림은 아직 로그뿐이다(`review-notifier.ts`) |
| R-T28 | ⑤ | 후기 신고와 처리(추천 적용 2026-10-28, 기술 검토… | ⑤ 접수하자마자 후기와 사진이 가려진다. | 자동 시험 | A | 시험: services/core-svc/test/review.http.test.ts |
| R-T28 | ⑥ | 후기 신고와 처리(추천 적용 2026-10-28, 기술 검토… | ⑥ 409와 429 | 자동 시험 | A | 시험: services/core-svc/test/review.http.test.ts |
| R-T30 | ① | 소명이 들어오는 길(추천 적용 2026-10-30, §7.1 '소명이… | ①은 core DB `appeal`에 한 행, `support.cases-requested`(kind `APPEAL`) 한 건, 그 예매 제한에 이어진 CS… | 자동 시험 | A | 시험: services/ops-svc/test-int/appeal-account-purge.int.test.ts, services/ops-svc/test-int/restriction-outbox.int.test.ts… |
| R-T30 | ② | 소명이 들어오는 길(추천 적용 2026-10-30, §7.1 '소명이… | ②는 support의 화면용 사본으로 409다. | 자동 시험 | A | 시험: services/ops-svc/test/appeal-account-hold.test.ts |
| R-T30 | ③ | 소명이 들어오는 길(추천 적용 2026-10-30, §7.1 '소명이… | ③은 접수되지만 ops-svc가 '대상 아님'으로 닫고 팬에게 알린다. | 자동 시험 | A | 시험: services/ops-svc/test/appeal-account-hold.test.ts |
| R-T30 | ④ | 소명이 들어오는 길(추천 적용 2026-10-30, §7.1 '소명이… | ④는 그 승인 업무(SCR-046)에 '받은 분 소명 <제출됨>'으로 붙는다. | 자동 시험 | A | 시험: services/ops-svc/test/appeal-account-hold.test.ts |
| R-T30 | ⑤ | 소명이 들어오는 길(추천 적용 2026-10-30, §7.1 '소명이… | ⑤는 Outbox에 남았다가 ops-svc가 돌아오면 건이 한 번만 생긴다. ops-svc로 바로 가는 팬 요청은 0건이다 | 자동 시험 | A | 시험: services/ops-svc/test-int/restriction-outbox.int.test.ts |
| R-T31 | ① | 부정 예매 양도 잠금(추천 적용 2026-10-31, ADR-0171… | ① 양도 요청이 WITHDRAWN(사유 `FRAUD_LOCK`)이 되고 티켓은 보낸 사람에게 남는다. 세 티켓의 `fraud_lock_case_id`가 사건… | 자동 시험 | A | 시험: apps/web/src/_pages/ticket-transfer/model/transfer-f0511.test.mjs, services/ticket-svc/test-int/transfer.int.test.ts… |
| R-T31 | ② | 부정 예매 양도 잠금(추천 적용 2026-10-31, ADR-0171… | ② 양도 요청은 409 `transfer-locked`이고 키·보유자가 그대로다. 받은 사람의 돌려주기는 성공하고, 돌아온 표는 결제자에게… | 자동 시험 | A | 시험: apps/web/src/_pages/checkout/model/fraud-lock.test.mjs, apps/web/src/_pages/ticket-transfer/model/transfer-f0511.tes… |
| R-T31 | ③ | 부정 예매 양도 잠금(추천 적용 2026-10-31, ADR-0171… | ③ 공제율대로 환급된다 | 자동 시험 | A | 시험: apps/web/src/_pages/checkout/model/fraud-lock.test.mjs, apps/web/src/_pages/ticket-transfer/model/transfer-f0511.tes… |
| R-T31 | ④ | 부정 예매 양도 잠금(추천 적용 2026-10-31, ADR-0171… | ④ 한 번 보낸 것과 결과가 같고 옛 판은 무시된다 | 자동 시험 | A | 시험: apps/web/src/_pages/ticket-transfer/model/transfer-f0511.test.mjs, services/ticket-svc/test-int/transfer.int.test.ts… |
| R-T31 | ⑤ | 부정 예매 양도 잠금(추천 적용 2026-10-31, ADR-0171… | ⑤ 그 티켓은 바뀌지 않고 응답에 따로 나온다 | 자동 시험 | A | 시험: apps/web/src/_pages/ticket-transfer/model/transfer-f0511.test.mjs, services/ticket-svc/test/transfer-service.test.ts |
| R-T31 | ⑥ | 부정 예매 양도 잠금(추천 적용 2026-10-31, ADR-0171… | ⑥ `PERMISSION_DENIED` | 자동 시험 | A | 시험: apps/web/src/_pages/ticket-transfer/model/transfer-f0511.test.mjs, services/ticket-svc/test/transfer-lock-grpc.test… |
| R-T31 | ⑦ | 부정 예매 양도 잠금(추천 적용 2026-10-31, ADR-0171… | ⑦ 매번 하나만 먼저 되고, 잠긴 뒤 넘어간 표가 0장이다 | 자동 시험 | A | 시험: apps/web/src/_pages/ticket-transfer/model/transfer-f0511.test.mjs, services/ticket-svc/test-int/transfer.int.test.ts |
| R-T31 | ⑧ | 부정 예매 양도 잠금(추천 적용 2026-10-31, ADR-0171… | ⑧ 잠금이 풀리고 결제자에게 `FRAUD_TRANSFER_LOCK_RELEASED`가 한 번 간다 | 다른 단계 | A | 미정 · ticket 몫(새 판 풀기·14일 기한 자체 풀림·풀기 없으면 남음)은 `services/ticket-svc/test-int/transfer.int.test.ts` R-T31 ⑧⑩⑫가… |
| R-T31 | ⑨ | 부정 예매 양도 잠금(추천 적용 2026-10-31, ADR-0171… | ⑨ ops-svc 호출 없이 `Ticket.transferLocked`가 거짓이 되고, 풀림 알림은 가지 않는다 | 자동 시험 | A | 시험: services/ticket-svc/test-int/entry-freeze.int.test.ts, services/ticket-svc/test/transfer-domain.test.ts 외 1곳 |
| R-T31 | ⑩ | 부정 예매 양도 잠금(추천 적용 2026-10-31, ADR-0171… | ⑩ ops-svc 호출 없이 `Ticket.transferLocked`가 거짓이 되고, ops-svc가 다시 뜨면 사본의 잠금 상태를 풀림으로 보내 풀림 알림이… | 다른 단계 | A | 미정 · ticket 몫(새 판 풀기·14일 기한 자체 풀림·풀기 없으면 남음)은 `services/ticket-svc/test-int/transfer.int.test.ts` R-T31 ⑧⑩⑫가… |
| R-T31 | ⑪ | 부정 예매 양도 잠금(추천 적용 2026-10-31, ADR-0171… | ⑪ `lockExpiresAt`이 처음 값 그대로다 | 자동 시험 | A | 시험: services/ticket-svc/test-int/transfer.int.test.ts |
| R-T31 | ⑫ | 부정 예매 양도 잠금(추천 적용 2026-10-31, ADR-0171… | ⑫ 반려·만료는 잠금이 풀리고, 철회는 잠금이 남는다 | 다른 단계 | A | 미정 · ticket 몫(새 판 풀기·14일 기한 자체 풀림·풀기 없으면 남음)은 `services/ticket-svc/test-int/transfer.int.test.ts` R-T31 ⑧⑩⑫가… |
| R-T31 | ⑬ | 부정 예매 양도 잠금(추천 적용 2026-10-31, ADR-0171… | ⑬ "이 회차 표는 부정 예매 조사가 끝날 때까지 양도가 잠깁니다"가 보이고, 결제 뒤 발권한 표도 잠긴다 | 자동 시험 | A | 시험: apps/web/src/_pages/checkout/model/fraud-lock.test.mjs, services/ticket-svc/test-int/transfer.int.test.ts |
| R-T32 | ① | 부정 예매 사건 소명(추천 적용 2026-10-31, ADR-0171… | ① `support.cases-requested`(kind `APPEAL`, category `FRAUD_CASE`) 한 건, 그 사건에 이어진 CS… | 자동 시험 | A | 시험: services/ops-svc/test-int/fraud-appeal-restriction.int.test.ts, services/ops-svc/test/appeal-account-hold.test.ts 외… |
| R-T32 | ② | 부정 예매 사건 소명(추천 적용 2026-10-31, ADR-0171… | ② '대상 아님'으로 닫고 알린다 | 자동 시험 | A | 시험: services/ops-svc/test/appeal-account-hold.test.ts, services/ops-svc/test/fraud-appeal-r32.test.ts |
| R-T32 | ③ | 부정 예매 사건 소명(추천 적용 2026-10-31, ADR-0171… | ③ '기한 경과'로 닫고 알린다 | 자동 시험 | A | 시험: services/ops-svc/test-int/fraud-appeal-restriction.int.test.ts, services/ops-svc/test/fraud-appeal-r32.test.ts |
| R-T32 | ④ | 부정 예매 사건 소명(추천 적용 2026-10-31, ADR-0171… | ④ 없는 건과 같은 404 | 자동 시험 | A | 시험: services/core-svc/test/support-appeal-targets.test.ts, services/core-svc/test/support-appeal.http.test.ts 외 2곳 |
| R-T32 | ⑤ | 부정 예매 사건 소명(추천 적용 2026-10-31, ADR-0171… | ⑤이의로 받아 사건이 `OBJECTED`가 된다 | 자동 시험 | A | 시험: services/ops-svc/test/fraud-appeal-r32.test.ts |
| R-T32 | ⑥ | 부정 예매 사건 소명(추천 적용 2026-10-31, ADR-0171… | ⑥ 그 제한의 사건에 이어지고 처리자가 조사관이다 | 자동 시험 | A | 시험: services/core-svc/test/support-appeal-targets.test.ts, services/core-svc/test/support-appeal.http.test.ts 외 2곳 |
| R-T32 | ⑦ | 부정 예매 사건 소명(추천 적용 2026-10-31, ADR-0171… | ⑦ '보유자 진술'로 사건에 이어지고(사건 기록 `APPEAL_RECEIVED`, party `HOLDER`), 사건 계정의 소명 상태와 사건 상태는 바뀌지… | 자동 시험 | A | 시험: services/ops-svc/test/fraud-appeal-r32.test.ts |
| R-T33 | ① | 부정 예매 표 취소와 환급(추천 적용 2026-10-31… | ① `order_cancellation`(사유 `FRAUD`, `fraud_case_id`, `approval_id`)이 생기고 공제 0원으로 결제자에게 결정을… | 자동 시험 | A | 시험: services/ops-svc/test/fraud-action-http.test.ts |
| R-T33 | ② | 부정 예매 표 취소와 환급(추천 적용 2026-10-31… | ② 그 건만 재시도 큐로 가고, 다 쓰면 CS '환급 실패'다 | 자동 시험 | A | 시험: services/ops-svc/test-int/fraud-approval-roundtrip.int.test.ts, services/ops-svc/test/fraud-action-http.test.ts |
| R-T33 | ③ | 부정 예매 표 취소와 환급(추천 적용 2026-10-31… | ③ EXPIRED이고 표가 바뀌지 않는다 | 자동 시험 | A | 시험: services/ops-svc/test/fraud-action-http.test.ts |
| R-T33 | ④ | 부정 예매 표 취소와 환급(추천 적용 2026-10-31… | ④ 두 건 모두 자동으로 다시 발권되지 않는다. 안 팔린 좌석은 같은 좌석, 팔린 좌석은 같은 등급 남은 좌석의 우선 구매 권리가 생기고, 남은 좌석도 없으면… | 자동 시험 | A | 시험: services/ops-svc/test/fraud-action-http.test.ts |
| R-T33 | ⑤ | 부정 예매 표 취소와 환급(추천 적용 2026-10-31… | ⑤ 422 | 자동 시험 | A | 시험: services/ops-svc/test/fraud-action-http.test.ts |
| R-T33 | ⑥ | 부정 예매 표 취소와 환급(추천 적용 2026-10-31… | ⑥ 403, 403 `fraud-approver-ineligible` | 자동 시험 | A | 시험: services/ops-svc/test/fraud-action-http.test.ts |
| R-T33 | ⑦ | 부정 예매 표 취소와 환급(추천 적용 2026-10-31… | ⑦ 두 경우 모두 409 `fraud-summary-not-viewed`다(연 기록은 승인자마다 따로다) | 자동 시험 | A | 시험: services/ops-svc/test/fraud-action-http.test.ts |
| R-T33 | ⑧ | 부정 예매 표 취소와 환급(추천 적용 2026-10-31… | ⑧ 422 `approval-reason-required` | 자동 시험 | A | 시험: services/ops-svc/test/fraud-action-http.test.ts |
| R-T33 | ⑨ | 부정 예매 표 취소와 환급(추천 적용 2026-10-31… | ⑨ 남은 계정의 표만 취소되고, 뺀 계정은 반려된 것으로 보아 다른 열린 조치 요청이 없으면 양도 잠금이 풀린다. 요청 밖이나 모두 빼면 422… | 자동 시험 | A | 시험: services/ops-svc/test/fraud-action-http.test.ts |
| R-T33 | ⑩ | 부정 예매 표 취소와 환급(추천 적용 2026-10-31… | ⑩ 그 표는 '건너뜀'이고 그대로 남는다 | 자동 시험 | A | 시험: services/ops-svc/test/fraud-action-http.test.ts |
| R-T34 | ① | 부정 예매 이용 제한(추천 적용 2026-10-31, ADR-0171… | ① `booking_restriction`(사유 `FRAUD`)이 queue-svc·purchase-svc 두 곳에 반영된 뒤 Done이고, 입장 확정과 주문… | 자동 시험 | A | 시험: services/ops-svc/test-int/booking-restriction-e2e.int.test.ts, services/ops-svc/test-int/booking-restriction.int.tes… |
| R-T34 | ② | 부정 예매 이용 제한(추천 적용 2026-10-31, ADR-0171… | ② 403 | 자동 시험 | A | 시험: services/ops-svc/test-int/booking-restriction-e2e.int.test.ts, services/ops-svc/test-int/restriction-outbox.int.test… |
| R-T34 | ③ | 부정 예매 이용 제한(추천 적용 2026-10-31, ADR-0171… | ③ 제한이 그대로라 막힌다 | 자동 시험 | A | 시험: services/ops-svc/test-int/booking-restriction-e2e.int.test.ts, services/ops-svc/test/restriction-dispatch.test.ts |
| R-T34 | ④ | 부정 예매 이용 제한(추천 적용 2026-10-31, ADR-0171… | ④ 두 곳에서 풀린 뒤 Done | 자동 시험 | A | 시험: services/ops-svc/test-int/booking-restriction-e2e.int.test.ts, services/ops-svc/test-int/restriction-outbox.int.test… |
| R-T34 | ⑤ | 부정 예매 이용 제한(추천 적용 2026-10-31, ADR-0171… | ⑤ ops-svc가 다시 보내 Done이 되고, 처리 기한 안에 끝나지 않으면 '승인 업무 실행 실패'다 | 자동 시험 | A | 시험: services/ops-svc/test-int/abuse-restriction.int.test.ts, services/ops-svc/test-int/booking-restriction.int.test.ts… |
| R-T34 | ⑥ | 부정 예매 이용 제한(추천 적용 2026-10-31, ADR-0171… | ⑥ 넘는 요청은 422 `restriction-too-long`이고 승인 업무가 생기지 않는다. 늘리는 요청은 2인 승인 뒤 Done이 되고… | 자동 시험 | A | 시험: services/ops-svc/test-int/fraud-restriction-ends.int.test.ts, services/ops-svc/test/fraud-appeal-r32.test.ts |
| R-T35 | — | 이의 인정 뒤 우선 구매(추천 적용 2026-10-31… | A는 같은 좌석, B는 같은 등급 좌석의 우선 구매 권리(48시간 [가정], 원래 가격·수수료 없음)가 생기고 팬의 GET… | 자동 시험 | A | 시험: services/ops-svc/test-int/fraud-objection-decision.int.test.ts, services/ops-svc/test/cs-case-kinds.test.ts 외 3곳 |
| R-T36 | ① | 파트너의 회차 취소·연기 요청과 상태(추천 적용 2026-11-16… | ① 202 REQUESTED이고 요청 경로 PARTNER·테넌트·귀책 의견·증빙 참조·바뀐 일시가 저장되며, 감사 체인 기록과 CS 처리함 '판정 대기' 건이… | 자동 시험 | A | 시험: services/ops-svc/test-int/event-cancellations.int.test.ts, services/ops-svc/test/partner-event-cancellation-http.tes… |
| R-T36 | ② | 파트너의 회차 취소·연기 요청과 상태(추천 적용 2026-11-16… | ② 요청은 403, 상태 보기는 200 | 자동 시험 | A | 시험: services/ops-svc/test/partner-event-cancellation-http.test.ts |
| R-T36 | ③ | 파트너의 회차 취소·연기 요청과 상태(추천 적용 2026-11-16… | ③ 둘 다 404 `not-found`(같은 응답) | 자동 시험 | A | 시험: services/ops-svc/test/http-core-event-owners.test.ts, services/ops-svc/test/partner-event-cancellation-http.test.ts… |
| R-T36 | ④ | 파트너의 회차 취소·연기 요청과 상태(추천 적용 2026-11-16… | ④ 409 `event-cancellation-active`와 기존 요청 ID | 자동 시험 | A | 시험: services/ops-svc/test/partner-event-cancellation.test.ts |
| R-T36 | ⑤ | 파트너의 회차 취소·연기 요청과 상태(추천 적용 2026-11-16… | ⑤ 409 `event-ended` | 자동 시험 | A | 시험: services/ops-svc/test/partner-event-cancellation.test.ts |
| R-T36 | ⑥ | 파트너의 회차 취소·연기 요청과 상태(추천 적용 2026-11-16… | ⑥ 422 `postponement-date-invalid`, 400 `invalid-body` | 자동 시험 | A | 시험: services/ops-svc/test/partner-event-cancellation-http.test.ts, services/ops-svc/test/partner-event-cancellation.test… |
| R-T36 | ⑦ | 파트너의 회차 취소·연기 요청과 상태(추천 적용 2026-11-16… | ⑦ 같은 본문은 같은 요청 ID로 한 건만 생기고, 다른 본문은 422다 | 자동 시험 | A | 시험: services/ops-svc/test-int/event-cancellations.int.test.ts, services/ops-svc/test/partner-event-cancellation-http.tes… |
| R-T36 | ⑧ | 파트너의 회차 취소·연기 요청과 상태(추천 적용 2026-11-16… | ⑧ 미리보기·결제사별 몫·판정자·내부 판정 사유가 없고, 판정 사유 칸은 팬 통지 사유, 반려면 반려 사유, 진행 중이면 진행 합계다 | 자동 시험 | A | 시험: services/ops-svc/test/partner-event-cancellation-http.test.ts, services/ops-svc/test/partner-event-cancellation.test… |
| R-T37 | ① | 판정·미리보기·확정과 확정 뒤 판매(추천 적용 2026-11-16… | ① PENDING_APPROVAL이고 미리보기의 대상 주문 수는 3, 환급 총액은 표 넷의 권면 합, 배상 대상 수는 3이고 배상 총액은 주문마다 대상 표 권면… | 자동 시험 | A | 시험: services/ops-svc/test-int/event-cancellations.int.test.ts, services/ops-svc/test/event-cancellation-judgement.test.t… |
| R-T37 | ② | 판정·미리보기·확정과 확정 뒤 판매(추천 적용 2026-11-16… | ② 둘 다 확정되지 않고 409 `preview-required`·409 `judgement-required`다 | 자동 시험 | A | 시험: services/ops-svc/test-int/event-cancellations.int.test.ts, services/ops-svc/test/event-cancellation-judgement.test.t… |
| R-T37 | ③ | 판정·미리보기·확정과 확정 뒤 판매(추천 적용 2026-11-16… | ③ JUDGED로 돌아가 미리보기가 지워지고 다시 판정해야 확정된다. 판정 전 반려는 403 `rejection-not-allowed`다 | 자동 시험 | A | 시험: services/ops-svc/test/cs-case-judgement-and-gap.test.ts, services/ops-svc/test/event-cancellation-judgement.test.ts… |
| R-T37 | ④ | 판정·미리보기·확정과 확정 뒤 판매(추천 적용 2026-11-16… | ④ 판매 멈춤이 실패하면 503 `sale-stop-unavailable`이고 PENDING_APPROVAL 그대로이며 일괄 환불 호출이 0번이다. 다시… | 자동 시험 | A | 시험: services/ops-svc/test-int/event-cancellations.int.test.ts, services/ops-svc/test/event-cancellation-judgement.test.t… |
| R-T37 | ⑤ | 판정·미리보기·확정과 확정 뒤 판매(추천 적용 2026-11-16… | ⑤ 409 `event-cancelled` | 자동 시험 | A | 시험: services/ops-svc/test-int/event-cancellations.int.test.ts, services/ops-svc/test/commands.test.ts 외 1곳 |
| R-T37 | ⑥ | 판정·미리보기·확정과 확정 뒤 판매(추천 적용 2026-11-16… | ⑥ 그 주문의 표도 환급되고, 그 주문이 끝나기 전에는 요청이 COMPLETED가 아니다 | 자동 시험 | A | 시험: services/purchase-svc/test-int/event-refund.int.test.ts, services/purchase-svc/test/event-refund-sweep.test.ts |
| R-T37 | ⑦ | 판정·미리보기·확정과 확정 뒤 판매(추천 적용 2026-11-16… | ⑦ 회차 취소로 환급한 표의 좌석은 SOLD 그대로이고 비트맵·취소표 변경분·1인 한도가 바뀌지 않는다(연기 신청 환급은 되돌린다) | 자동 시험 | A | 시험: services/purchase-svc/test-int/event-cancel-r-t24.int.test.ts |
| R-T37 | ⑧ | 판정·미리보기·확정과 확정 뒤 판매(추천 적용 2026-11-16… | ⑧ 앞의 것만 신청 대상에 더하고 연기를 한 번 알린다. 스스로 환급하지 않는다 | ID만 | A | 시험: services/ops-svc/test-int/event-cancellations.int.test.ts, services/ops-svc/test/commands.test.ts 외 9곳 |
| R-T38 | ① | 회차 취소 요청 중 보류 취소의 환급 미룸(소유자 결정… | ① 마감이 지나도 그 표는 환급되지 않는다(결제사 호출 0) | 자동 시험 | A | 시험: services/purchase-svc/test-int/cancellation.int.test.ts |
| R-T38 | ② | 회차 취소 요청 중 보류 취소의 환급 미룸(소유자 결정… | ② 반려 뒤 다음 틱에 공제한 금액으로 한 번 환급된다 | 자동 시험 | A | 시험: services/ops-svc/test-int/event-refund-grpc.int.test.ts, services/ops-svc/test/event-cancellation-hold.test.ts 외 1곳 |
| R-T38 | ③ | 회차 취소 요청 중 보류 취소의 환급 미룸(소유자 결정… | ③ 그 표는 공제 없이 권면 전액으로 한 번 환급된다 | 자동 시험 | A | 시험: services/purchase-svc/test-int/cancellation.int.test.ts, services/purchase-svc/test-int/event-cancel-r-t24.int.test… |
| R-T38 | ④ | 회차 취소 요청 중 보류 취소의 환급 미룸(소유자 결정… | ④ 그 취소마다 CS 처리함 '일괄 환불 실패'(`DEDUCTION_GAP`) 건이 한 번 생기고 자동 추가 환급은 0이다 | 자동 시험 | A | 시험: services/ops-svc/test-int/cs-cases.int.test.ts, services/ops-svc/test/cs-case-judgement-and-gap.test.ts 외 5곳 |
| R-T38 | ⑤ | 회차 취소 요청 중 보류 취소의 환급 미룸(소유자 결정… | ⑤ 미룸이 풀리고 SEV2 로그가 한 번 남은 뒤 마감 뒤 환급이 돈다 | 자동 시험 | A | 시험: services/purchase-svc/test-int/cancellation.int.test.ts, services/purchase-svc/test-int/event-refund.int.test.ts 외… |
| R-T38 | ⑥ | 회차 취소 요청 중 보류 취소의 환급 미룸(소유자 결정… | ⑥ 요청은 503이고 ops·purchase에 아무것도 남지 않는다 | 자동 시험 | A | 시험: services/ops-svc/test-int/event-cancellations.int.test.ts, services/ops-svc/test-int/event-refund-grpc.int.test.ts… |
| R-T39 | ① | 예매 취소의 재인증 토큰(추천 적용 2026-11-18, §3.1 '팬… | ① 202이고 Saga가 한 번 돈다 | 자동 시험 | A | 시험: services/purchase-svc/test/cancel-reauth-http.test.ts |
| R-T39 | ② | 예매 취소의 재인증 토큰(추천 적용 2026-11-18, §3.1 '팬… | ② 모두 403 `reauth-required`이고 ticket-svc·payment-svc 호출과 `order_cancellation` 쓰기가 0이다… | 자동 시험 | A | 시험: services/purchase-svc/test/cancel-reauth-http.test.ts, services/purchase-svc/test/fan-reauth-wiring.test.ts 외 1곳 |
| R-T39 | ③ | 예매 취소의 재인증 토큰(추천 적용 2026-11-18, §3.1 '팬… | ③ 앞은 403 `reauth-required`이고 호출 0, 동시 둘은 202 하나·403 하나이고 ticket-svc 호출 1 | 자동 시험 | A | 시험: services/purchase-svc/test-int/cancel-reauth.int.test.ts, services/purchase-svc/test/cancel-reauth-http.test.ts 외 1곳 |
| R-T39 | ④ | 예매 취소의 재인증 토큰(추천 적용 2026-11-18, §3.1 '팬… | ④ `FAN_SENSITIVE`는 403, `FAN_HIGH_RISK`는 202 | 자동 시험 | A | 시험: services/purchase-svc/test/cancel-reauth-http.test.ts |
| R-T39 | ⑤ | 예매 취소의 재인증 토큰(추천 적용 2026-11-18, §3.1 '팬… | ⑤ 모두 503 `reauth-unavailable`과 `Retry-After`이고 호출 0이며, 답하지 않는 읽기는 1,000ms [가정] 안팎에 503이다 | 자동 시험 | A | 시험: packages/platform/test/reauth-jti.test.ts, services/purchase-svc/test/cancel-reauth-http.test.ts 외 1곳 |
| R-T39 | ⑥ | 예매 취소의 재인증 토큰(추천 적용 2026-11-18, §3.1 '팬… | ⑥ 둘 다 시작하지 않는다 | 자동 시험 | A | 시험: services/purchase-svc/test/fan-reauth-wiring.test.ts |
| R-T39 | ⑦ | 예매 취소의 재인증 토큰(추천 적용 2026-11-18, §3.1 '팬… | ⑦ 500이고 `Retry-After`가 없으며 호출 0 | 자동 시험 | A | 시험: services/purchase-svc/test/cancel-reauth-http.test.ts, services/purchase-svc/test/jwks-fan-reauth-gate.test.ts |
| R-T39 | ⑧ | 예매 취소의 재인증 토큰(추천 적용 2026-11-18, §3.1 '팬… | ⑧ 모두 403 `reauth-required`이고 ticket-svc·payment-svc 호출, `order_cancellation` 쓰기, `jti`… | 자동 시험 | A | 시험: services/purchase-svc/test/cancel-reauth-http.test.ts |
| R-T40 | ① | 회차 취소 일괄 환불의 가상계좌 항목(추천 적용, 2026-11-19… | ① 카드 주문은 환급되고 가상계좌 주문의 두 표는 결제사 호출 0으로 항목이 `ACCOUNT_PENDING`, 취소 행은… | 자동 시험 | A | 시험: services/purchase-svc/test-int/event-cancel-r-t24.int.test.ts, services/purchase-svc/test/event-refund-account-pendi… |
| R-T40 | ② | 회차 취소 일괄 환불의 가상계좌 항목(추천 적용, 2026-11-19… | ② 그 두 취소마다 CS 처리함 '환불 대기'(`REFUND_ACCOUNT_PENDING`) 건이 한 번씩 열리고(같은 틱을 다시 돌려도 한 건)… | 자동 시험 | A | 시험: services/purchase-svc/test-int/event-cancel-r-t24.int.test.ts |
| R-T40 | ③ | 회차 취소 일괄 환불의 가상계좌 항목(추천 적용, 2026-11-19… | ③ 계좌 대기 항목은 자동 정지의 실패율·연속 실패·실패 금액에 들지 않고, 다음 틱에 결제사로 다시 가지 않는다 | 자동 시험 | A | 시험: services/purchase-svc/test-int/event-cancel-r-t24.int.test.ts, services/purchase-svc/test/event-refund-account-pendi… |
| R-T40 | ④ | 회차 취소 일괄 환불의 가상계좌 항목(추천 적용, 2026-11-19… | ④ 남은 항목이 계좌 대기뿐이면 요청이 COMPLETED이고 진행 합계에 계좌 대기 2가 따로 있다 | 자동 시험 | A | 시험: services/purchase-svc/test-int/event-cancel-r-t24.int.test.ts, services/purchase-svc/test/event-refund-account-pendi… |
| R-T40 | ⑤ | 회차 취소 일괄 환불의 가상계좌 항목(추천 적용, 2026-11-19… | ⑤ 관제 상세 `GET /v1/ops/event-cancellations/{requestId}`의 `progress.accountPending`이… | 자동 시험 | A | 시험: services/ops-svc/test/event-cancellations-http.test.ts, services/ops-svc/test/grpc-event-refunds.test.ts 외 1곳 |
| R-T41 | ① | core 회차 상태 반영(추천 적용, 2026-11-19… | ① 첫 확정 뒤 core 회차가 CANCELLED이고 공연은 검색에 남으며 무효화·`search_removed`가 0이다. 둘째 확정 뒤 공연이 검색에서 빠지고… | 자동 시험 | A | 시험: services/core-svc/test-int/search-read-model.int.test.ts, services/core-svc/test/event-cancellation-status.test.ts |
| R-T41 | ② | core 회차 상태 반영(추천 적용, 2026-11-19… | ② 같은 요청으로 다시 부르면 바뀐 것·무효화·줄이 0이다 | 자동 시험 | A | 시험: services/core-svc/test-int/search-read-model.int.test.ts, services/core-svc/test/event-cancellation-status.test.ts |
| R-T41 | ③ | core 회차 상태 반영(추천 적용, 2026-11-19… | ③ core가 실패하면 확정은 202 그대로이고 `core_applied_at`이 비며, core가 살아나면 다시 하기가 한 번 반영하고 칸을 쓴다. 10분이… | 자동 시험 | A | 시험: services/ops-svc/test-int/event-cancellations.int.test.ts, services/ops-svc/test/event-cancellation-core-apply-main… |
| R-T41 | ④ | core 회차 상태 반영(추천 적용, 2026-11-19… | ④ 연기 확정 뒤 core 회차가 POSTPONED와 바뀐 시작이고 판매 멈춤은 없다 | 자동 시험 | A | 시험: services/core-svc/test-int/search-read-model.int.test.ts, services/core-svc/test/event-cancellation-status.test.ts… |
| R-T41 | ⑤ | core 회차 상태 반영(추천 적용, 2026-11-19… | ⑤ 없는 회차는 404, CANCELLED 회차의 연기는 409 `event-status-conflict`, 공유 토큰이 없거나 틀리면 401이고 셋 다… | 자동 시험 | A | 시험: services/core-svc/test-int/search-read-model.int.test.ts, services/core-svc/test/event-cancellation-status.test.ts |
| R-T41 | ⑥ | core 회차 상태 반영(추천 적용, 2026-11-19… | ⑥ 같은 회차의 연기 P1이 반영 못 한 채 뒤 연기 P2(또는 CANCEL)가 반영되면 다음 바퀴가 P1을 부르지 않고… | 자동 시험 | A | 시험: services/core-svc/test/event-cancellation-status.test.ts, services/ops-svc/test-int/event-cancellations.int.test.ts… |
| R-T42 | ① | 지연 환급 계좌 다시 받기의 HTTP 경계(추천 적용… | ① 202이고 결제사가 받은 계좌가 본문과 같다. 다른 계정·없는 취소는 같은 404이고 쓰기 0, 그 밖 상태는 409… | 자동 시험 | A | 시험: services/purchase-svc/test/cancel-refund-account-http.test.ts |
| R-T42 | ② | 지연 환급 계좌 다시 받기의 HTTP 경계(추천 적용… | ② 403 `reauth-required`(장애는 503 `reauth-unavailable`·Retry-After 5초 [가정])이고 payment 호출·행… | 자동 시험 | A | 시험: services/purchase-svc/test/cancel-refund-account-http.test.ts |
| R-T42 | ③ | 지연 환급 계좌 다시 받기의 HTTP 경계(추천 적용… | ③ 틀리면 400 `invalid-body`이고 재인증·payment·행 쓰기 0, 26개 코드는 202 | 자동 시험 | A | 시험: services/purchase-svc/test/cancel-refund-account-http.test.ts |
| R-T42 | ④ | 지연 환급 계좌 다시 받기의 HTTP 경계(추천 적용… | ④ 같은 키는 같은 202·시도 1회·payment 1건, 다른 키는 시도 2·새 멱등키 2, 동시 두 요청은 행 잠금으로 하나만 시도가 오르고 3회 뒤 409 | 자동 시험 | A | 시험: services/purchase-svc/test-int/refund-account-reentry.int.test.ts, services/purchase-svc/test/cancel-refund-account-… |
| R-T42 | ⑤ | 지연 환급 계좌 다시 받기의 HTTP 경계(추천 적용… | ⑤ `CANCELLED`→`REFUNDED`, `CANCEL_PENDING`·`UNKNOWN`→`REFUND_PENDING`·`next_refund_at` 1분… | 자동 시험 | A | 시험: services/purchase-svc/test/cancel-refund-account-http.test.ts |
| R-T43 | ① | 굿즈 지연 환급 계좌 다시 받기(core-svc shop, 추천 적용… | ① 202이고 새 `merch_refund` 행(새 취소 ID·`replaces_refund_id`·같은 금액)과 새 `merch_refund_item` 자리… | 자동 시험 | A | 시험: services/core-svc/test-int/shop-refund-account.int.test.ts |
| R-T43 | ② | 굿즈 지연 환급 계좌 다시 받기(core-svc shop, 추천 적용… | ② 없음·틀림·`op`/`act` 어긋남은 403, 장애는 503이고 새 행·payment 0 | 자동 시험 | A | 시험: services/core-svc/test-int/shop-refund-account.int.test.ts |
| R-T43 | ③ | 굿즈 지연 환급 계좌 다시 받기(core-svc shop, 추천 적용… | ③ `CANCELLED`→항목 `REFUNDED`·환급 행 `CANCELLED`, `CANCEL_PENDING`·`UNKNOWN`→항목… | 자동 시험 | A | 시험: services/core-svc/test-int/shop-refund-account.int.test.ts |
| R-T45 | ① | 회차 취소 자동 정지의 결제사 서킷 연결(추천 적용… | ① 열린 결제사 몫만 `PAUSED`(`AUTO_CIRCUIT_OPEN`)이고 그 몫의 새 취소 호출은 0, 이미 보낸 호출의 답은 기다린다. 다른 몫은 그대로… | 자동 시험 | B | 시험: services/purchase-svc/test/pg-circuits.test.ts |
| R-T45 | ② | 회차 취소 자동 정지의 결제사 서킷 연결(추천 적용… | ② 읽기 실패에 멈추지 않고 환급이 끝나며 경고 로그·지표가 하나씩 남는다. 10초 안의 두 번째 판정은 같은 값을 쓰고, 지나면 다시 읽는다 | 자동 시험 | B | 시험: services/purchase-svc/test/pg-circuits.test.ts |
| R-T45 | ③ | 회차 취소 자동 정지의 결제사 서킷 연결(추천 적용… | ③ 재개 없이는 새 호출 0이고 재개 뒤 서킷이 닫혀 있으면 이어 가고 열려 있으면 다시 `PAUSED`다. 감사·경보에 사유가 남는다 | 자동 시험 | B | 시험: services/purchase-svc/test/pg-circuits.test.ts |
| R-T46 | ① | 배상 대상 기록과 목록(추천 적용, 2026-11-20… | ① 대상 주문마다 `compensation` 한 행이고 `ACCOUNT_PENDING`·`account_last4` 빔이다. 금액은 주문 단위 10%·원 미만… | 자동 시험 | A | 시험: services/purchase-svc/test/compensation-records.test.ts |
| R-T46 | ② | 배상 대상 기록과 목록(추천 적용, 2026-11-20… | ② 행이 늘지 않고(유일) 저장한 금액이 그대로다. `StartEventRefund` 트랜잭션이 실패하면 배상 행도 0이다 | 자동 시험 | A | 시험: services/ops-svc/test/grpc-event-refunds.test.ts, services/purchase-svc/test-int/compensation-records.int.test.ts 외… |
| R-T46 | ③ | 배상 대상 기록과 목록(추천 적용, 2026-11-20… | ③ 그 계정 건만 최근 순으로 오고, 남의 건·없는 건은 같은 404이며 응답에 `accountLast4`만 있고 계좌번호 원문은… | 자동 시험 | A | 시험: services/purchase-svc/test/compensations-http.test.ts |
| R-T46 | ④ | 배상 대상 기록과 목록(추천 적용, 2026-11-20… | ④ 그 주문의 `compensation` 한 행(`ACCOUNT_PENDING`·4,750원)이 항목과 같은 트랜잭션에 생기고 두 번째 쓸어 담기는 0행이다… | 자동 시험 | A | 시험: services/purchase-svc/test-int/compensation-records.int.test.ts, services/purchase-svc/test/event-refund-sweep-compe… |
| R-T47 | ① | 배상 계좌 입력과 송금(추천 적용, 2026-11-20… | ① 202 `Compensation`이고 `account_last4`는 끝 4자리다. `ACCOUNT_PENDING`이 아니면 409… | 자동 시험 | A | 시험: services/purchase-svc/test/compensations-http.test.ts |
| R-T47 | ② | 배상 계좌 입력과 송금(추천 적용, 2026-11-20… | ② `REQUESTED`·`PAID`는 그 상태와 `transfer_id`(PAID는 `receivable_id`도)를 저장하고, `FAILED`는 422… | 자동 시험 | A | 시험: services/payment-svc/test-int/compensation-transfer.int.test.ts, services/payment-svc/test/compensation-transfer.tes… |
| R-T47 | ③ | 배상 계좌 입력과 송금(추천 적용, 2026-11-20… | ③ `PAID`면 payment `compensation_transfer`가 `PAID`이고 `COMPENSATION_ADVANCE` 미수금 1행(두 바퀴… | 자동 시험 | A | 시험: services/payment-svc/test-int/compensation-transfer.int.test.ts, services/payment-svc/test/compensation-refresh-asse… |
| R-T47 | ④ | 배상 계좌 입력과 송금(추천 적용, 2026-11-20… | ④ 새 송금이 한 번 나가고 기록은 한 행이며 끝 4자리는 새 계좌의 값이다. 늦은 옛 답은 새 기록을 덮지 못한다. 나머지는 지급대행을 부르지 않고 저장한… | 자동 시험 | A | 시험: services/payment-svc/test-int/compensation-transfer.int.test.ts, services/payment-svc/test/compensation-transfer.tes… |
| R-T48 | ① | CS 처리함 자동 등록(추천 적용, 2026-11-23, 기능… | ① 종류마다 OPEN 건 하나이고 category와 두 기한이 위 표·d5 §7.6 표의 기한이다(시작은 `dueBaseAt`, 없으면 `createdAt`)… | 자동 시험 | A | 시험: services/ops-svc/test-int/cs-cases.int.test.ts, services/ops-svc/test/cs-case-deadlines.test.ts 외 1곳 |
| R-T48 | ② | CS 처리함 자동 등록(추천 적용, 2026-11-23, 기능… | ② 앞의 둘은 같은 건 ID이고, 해결된 건의 같은 `eventKey`는 새 건 0이다 | 자동 시험 | A | 시험: services/ops-svc/test-int/cs-cases.int.test.ts, services/ops-svc/test-int/ops-command-audit.int.test.ts 외 1곳 |
| R-T48 | ③ | CS 처리함 자동 등록(추천 적용, 2026-11-23, 기능… | ③ `accepted: false`이고 행 0, 지표 결과가 `ignored`다 | 자동 시험 | A | 시험: services/ops-svc/test-int/cs-cases.int.test.ts, services/ops-svc/test/cases.test.ts 외 2곳 |
| R-T48 | ④ | CS 처리함 자동 등록(추천 적용, 2026-11-23, 기능… | ④ HTTP로 보낸 것과 합쳐 건 하나이고, 받지 않는 종류도 보류 행 0으로 넘어간다 | 자동 시험 | A | 시험: services/ops-svc/test-int/cs-cases-kafka.int.test.ts, services/ops-svc/test/cs-case-consumer.test.ts |
| R-T49 | ① | CS 처리함 목록·상세·갱신의 권한(추천 적용, 2026-11-23… | ① CS 담당자의 목록에는 지급·대사·KYC 건이 0건이고 그 상세는 없는 건과 같은 404다. operator·commander는 모두 본다. viewer는… | 자동 시험 | A | 시험: services/ops-svc/test/ops-cases-http.test.ts |
| R-T49 | ② | CS 처리함 목록·상세·갱신의 권한(추천 적용, 2026-11-23… | ② 403 `case-update-not-allowed`, 200, 200, 200, 422 `case-assignee-invalid` | 자동 시험 | A | 시험: services/ops-svc/test/ops-cases-http.test.ts |
| R-T49 | ③ | CS 처리함 목록·상세·갱신의 권한(추천 적용, 2026-11-23… | ③ 428 `precondition-required`, 412 `precondition-failed`, 200이고 `ETag`의 판이 1 오른다 | 자동 시험 | A | 시험: services/ops-svc/test-int/cs-cases.int.test.ts, services/ops-svc/test/ops-cases-http.test.ts |
| R-T49 | ④ | CS 처리함 목록·상세·갱신의 권한(추천 적용, 2026-11-23… | ④ 422 `case-result-note-required`, 200 RESOLVED와 `resolvedAt`, 409 `case-already-resolved` | 자동 시험 | A | 시험: services/ops-svc/test-int/cs-cases.int.test.ts, services/ops-svc/test/ops-cases-http.test.ts |
| R-T49 | ⑤ | CS 처리함 목록·상세·갱신의 권한(추천 적용, 2026-11-23… | ⑤ operator가 CS 건을 고치면 403 `case-update-not-allowed`, `cs_lead`가 지급 건을 고치면 없는 건과 같은… | 자동 시험 | A | 시험: services/ops-svc/test/ops-cases-http.test.ts |
| R-T49 | ⑥ | CS 처리함 목록·상세·갱신의 권한(추천 적용, 2026-11-23… | ⑥ `next_due_at`·ID 차례이고 기한 없는 건은 끝에 온다. `dueWithinDays` n은 n영업일 안에 기한이 드는 건만이고, 빠지거나 겹친… | 자동 시험 | A | 시험: services/ops-svc/test-int/cs-cases.int.test.ts, services/ops-svc/test/ops-cases-http.test.ts |
| R-T49 | ⑦ | CS 처리함 목록·상세·갱신의 권한(추천 적용, 2026-11-23… | ⑦ 자기 배정 풀기는 200이고 `assignee`가 null이다. 남이 맡은 건을 풀거나 자기에게 옮기면 403… | 자동 시험 | A | 시험: apps/console-host/src/pages/cs-inbox/ui/case-reads.test.mjs, apps/console-host/src/pages/cs-inbox/ui/wiring.test.mjs… |
| R-T49 | ⑧ | CS 처리함 목록·상세·갱신의 권한(추천 적용, 2026-11-23… | ⑧ 셋 다 CS 담당자 목록에 0건이고 상세·갱신은 없는 건과 같은 404다. operator·commander는 목록·상세에서 보고… | 자동 시험 | A | 시험: services/ops-svc/test/ops-cases-http.test.ts |
| R-T49 | ⑨ | CS 처리함 목록·상세·갱신의 권한(추천 적용, 2026-11-23… | ⑨ 422 `case-status-transition-invalid`, 400 `invalid-body`(openapi `maxLength`) | 자동 시험 | A | 시험: services/ops-svc/test/ops-cases-http.test.ts |
| R-T49 | ⑩ | CS 처리함 목록·상세·갱신의 권한(추천 적용, 2026-11-23… | ⑩ 그 건을 볼 수 있는 역할의 상세에만 실리고 목록에는 없다. 지급 건은 CS 담당자에게 404다. 정산 조정 제안의 근거 금액은… | 자동 시험 | A | 시험: services/ops-svc/test/ops-cases-http.test.ts |
| R-T50 | ① | 영업일 달력과 기한 알림(추천 적용, 2026-11-23, 기능… | ① 정한 날의 같은 KST 시각이고 토·일·공휴일은 세지 않는다. 비영업일에 시작하면 다음 영업일이 첫째 날이다 | 자동 시험 | A | 시험: services/ops-svc/test/cs-business-calendar.test.ts |
| R-T50 | ② | 영업일 달력과 기한 알림(추천 적용, 2026-11-23, 기능… | ② 1영업일 전 − 1ms에는 경보 0, 1영업일 전에 `CS_CASE_DUE_SOON` SEV3 하나(두 번 돌려도 하나), 기한 − 1ms에는… | 자동 시험 | A | 시험: services/ops-svc/test-int/cs-cases.int.test.ts, services/ops-svc/test/cs-case-deadline-tick.test.ts |
| R-T50 | ③ | 영업일 달력과 기한 알림(추천 적용, 2026-11-23, 기능… | ③ 두 경보가 풀리고 그 뒤 새 경보 0 | 자동 시험 | A | 시험: services/ops-svc/test-int/cs-cases.int.test.ts, services/ops-svc/test/cs-case-deadline-tick.test.ts |
| R-T50 | ④ | 영업일 달력과 기한 알림(추천 적용, 2026-11-23, 기능… | ④ local·ci는 주말만 빼고 시작한다. staging·prod와 읽지 못하는 파일은 시작하지 않는다 | 자동 시험 | A | 시험: services/ops-svc/test/cs-business-calendar.test.ts, services/ops-svc/test/cs-calendar-main-wiring.test.ts |
| R-T50 | ⑤ | 영업일 달력과 기한 알림(추천 적용, 2026-11-23, 기능… | ⑤ REQUESTED 응답의 `judgementDueAt`이 요청 + 1영업일이고, 판정 뒤에는 null이다 | 자동 시험 | A | 시험: services/ops-svc/test-int/cs-cases.int.test.ts, services/ops-svc/test/event-cancellation-judgement-due.test.ts |
| R-T51 | ① | SCR-045 CS 처리함 화면을 실제 서버에 잇는다(추천 적용… | ① 목록이 `GET /v1/ops/cases` 응답으로 채워지고 행마다 종류·대상·기한 배지(영업일·시간)·상태가 보인다. `DUE_SOON`·`OVERDUE`… | 자동 시험 | A | 시험: apps/console-host/src/pages/cs-inbox/model/live.test.mjs, apps/console-host/src/pages/cs-inbox/ui/abuse-flag-wiring… |
| R-T51 | ② | SCR-045 CS 처리함 화면을 실제 서버에 잇는다(추천 적용… | ② PATCH가 `If-Match`와 함께 가고 상태가 바뀐다. 메모가 비면 보내지 않고 오류 요약으로 초점이 간다 | 자동 시험 | A | 시험: apps/console-host/src/pages/cs-inbox/ui/case-reads.test.mjs, apps/console-host/src/pages/cs-inbox/ui/wiring.test.mjs… |
| R-T51 | ③ | SCR-045 CS 처리함 화면을 실제 서버에 잇는다(추천 적용… | ③ 412를 받으면 다른 곳에서 먼저 고쳤다는 안내와 [다시 불러오기]가 보인다 | 자동 시험 | A | 시험: apps/console-host/src/pages/cs-inbox/model/live.test.mjs, apps/console-host/src/pages/cs-inbox/ui/case-reads.test.mj… |
| R-T51 | ④ | SCR-045 CS 처리함 화면을 실제 서버에 잇는다(추천 적용… | ④ 둘 다 "없는 건입니다" | 자동 시험 | A | 시험: apps/console-host/src/pages/cs-inbox/model/live.test.mjs, apps/console-host/src/pages/cs-inbox/ui/wiring.test.mjs 외… |
| R-T51 | ⑤ | SCR-045 CS 처리함 화면을 실제 서버에 잇는다(추천 적용… | ⑤ viewer는 d5 §7.6 viewer 안내, operator는 CS 건에 처리 버튼이 없다 | 자동 시험 | A | 시험: apps/console-host/src/pages/cs-inbox/model/live.test.mjs, apps/console-host/src/pages/cs-inbox/ui/wiring.test.mjs 외… |
| R-T51 | ⑥ | SCR-045 CS 처리함 화면을 실제 서버에 잇는다(추천 적용… | ⑥ 서버 값으로 다시 그리고, 메모 초안은 브라우저 저장소에 0건이다. 서버 글은 글자 노드로만 그리고 모르는 칸은 버린다 | 자동 시험 | A | 시험: apps/console-host/src/pages/cs-inbox/ui/abuse-flag-wiring.test.mjs, apps/console-host/src/pages/cs-inbox/ui/case-rea… |
| R-T51 | ⑦ | SCR-045 CS 처리함 화면을 실제 서버에 잇는다(추천 적용… | ⑦ 안내가 상세 위쪽에 글로만 보이고 배정한 뒤에도 남는다. 안내가 없으면 자리도 없다. `cs_agent`가 정산 조정 제안을 열면 금액 대신 "근거 금액은… | 자동 시험 | A | 시험: apps/console-host/src/pages/cs-inbox/ui/case-reads.test.mjs |
| R-T52 | ① | 일괄 환불의 결제사별 토큰 버킷(추천 적용, 2026-11-23, 기능… | ① 토스형 결제사 취소 호출의 시각 t초까지 누적이 300 + ⌊300 × t⌋건 [가정]을 넘지 않고(0초 300건, 3ms 300건, 4ms 301건, 1초… | 자동 시험 | A | 시험: services/purchase-svc/test/event-refund-token-bucket.test.ts, services/purchase-svc/test/pg-token-bucket.test.ts 외… |
| R-T52 | ② | 일괄 환불의 결제사별 토큰 버킷(추천 적용, 2026-11-23, 기능… | ② 보내기 직전에 잡기를 늘리고, 늘리기가 0행이면 그 표를 보내지 않는다 | 자동 시험 | A | 시험: services/purchase-svc/test/event-refund-token-bucket.test.ts |
| R-T52 | ③ | 일괄 환불의 결제사별 토큰 버킷(추천 적용, 2026-11-23, 기능… | ③ 멈춘 뒤 새 호출 0이다 | 자동 시험 | A | 시험: services/purchase-svc/test/event-refund-token-bucket.test.ts |
| R-T53 | ① | 일괄 환불의 온세일 윈도우 미루기(추천 적용, 2026-12-03… | ① T−10분에 들어가고 T+60분에 나간다(직전 −1ms는 밖·안) | 자동 시험 | A | 시험: packages/onsale-window/test/onsale-window.test.ts, services/purchase-svc/test/onsale-deferral.test.ts |
| R-T53 | ② | 일괄 환불의 온세일 윈도우 미루기(추천 적용, 2026-12-03… | ② 미루지 않는다 | 자동 시험 | A | 시험: packages/onsale-window/test/onsale-window.test.ts, services/purchase-svc/test/onsale-deferral.test.ts |
| R-T53 | ③ | 일괄 환불의 온세일 윈도우 미루기(추천 적용, 2026-12-03… | ③이어진 끝까지 미루되 시작 + 70분에 보낸다 | 자동 시험 | A | 시험: packages/onsale-window/test/onsale-window.test.ts, services/purchase-svc/test/onsale-deferral.test.ts |
| R-T53 | ④ | 일괄 환불의 온세일 윈도우 미루기(추천 적용, 2026-12-03… | ④ 결제사 호출·시도 기록 0, 미룸(T−5분 ~ T+60분)이 남고 끝 −1ms까지 일정을 다시 읽지 않으며, 끝에 모두 보내고 미룸을 지운다 | 자동 시험 | A | 시험: services/purchase-svc/test/event-refund-onsale-deferral.test.ts |
| R-T53 | ⑤ | 일괄 환불의 온세일 윈도우 미루기(추천 적용, 2026-12-03… | ⑤ 시작한 묶음은 끝까지 보내고 다음 묶음부터 미룬다 | 자동 시험 | A | 시험: services/purchase-svc/test/event-refund-onsale-deferral.test.ts |
| R-T53 | ⑥ | 일괄 환불의 온세일 윈도우 미루기(추천 적용, 2026-12-03… | ⑥ 상태는 RUNNING, 호출 0, 미룸이 남는다 | 자동 시험 | A | 시험: services/purchase-svc/test/event-refund-onsale-deferral.test.ts |
| R-T53 | ⑦ | 일괄 환불의 온세일 윈도우 미루기(추천 적용, 2026-12-03… | ⑦ T+60분에 보낸다 | 자동 시험 | A | 시험: services/purchase-svc/test/event-refund-onsale-deferral.test.ts |
| R-T53 | ⑧ | 일괄 환불의 온세일 윈도우 미루기(추천 적용, 2026-12-03… | ⑧ 마지막 일정으로 계속 미루고 SEV3(`ONSALE_CALENDAR_UNAVAILABLE`)는 한 번, 읽은 적이 없으면 보내고 SEV3 | 자동 시험 | A | 시험: services/purchase-svc/test/event-refund-onsale-deferral.test.ts |
| R-T53 | ⑨ | 일괄 환불의 온세일 윈도우 미루기(추천 적용, 2026-12-03… | ⑨ 내부 토큰·[from, to) ISO로 부르고 200이 아니거나 꼴이 틀리면 던진다 | 자동 시험 | A | 시험: services/purchase-svc/test/http-core-onsale-opens.test.ts, services/purchase-svc/test/start-f078-assembly.test.ts |
| R-T53 | ⑩ | 일괄 환불의 온세일 윈도우 미루기(추천 적용, 2026-12-03… | ⑩ 끝 전에는 읽지도 보내지도 않고, 진행률 쓰기가 미룸을 지우지 않으며, 두 칸은 함께 있거나 함께 빈다 | 자동 시험 | A | 시험: services/purchase-svc/test-int/event-refund-onsale-deferral.int.test.ts |
| R-T53 | ⑪ | 일괄 환불의 온세일 윈도우 미루기(추천 적용, 2026-12-03… | ⑪ 다시 볼 시각 −1ms의 `RUNNING`·`REFUND_WINDOW`에는 미룸 시작·다시 볼 시각 두 칸을 싣고, 그 시각부터·상한… | 자동 시험 | A | 시험: services/purchase-svc/test/event-refund-onsale-deferral-progress.test.ts |
| R-T53 | ⑫ | 일괄 환불의 온세일 윈도우 미루기(추천 적용, 2026-12-03… | ⑫ 관제 상세 `progress.onsaleDeferral`의 `since`·`until`이 두 칸과 같은 시각이고 HTTP 응답에도 남으며, 한 칸만 오거나… | 자동 시험 | A | 시험: services/ops-svc/test/event-cancellations-http.test.ts, services/ops-svc/test/grpc-event-refunds.test.ts |
| R-T53 | ⑬ | 일괄 환불의 온세일 윈도우 미루기(추천 적용, 2026-12-03… | ⑬ 있으면 d5 §7.8 미룸 배너와 다시 볼 시각(KST)을 한 번 보이고, 없거나 모양이 틀리면 배너가 없으며, 진행률·재개 조건·일시정지·재개 단추는… | 자동 시험 | A | 시험: apps/console-host/src/pages/cancellation/model/onsale.test.mjs, apps/console-host/src/pages/cancellation/ui/onsale-w… |
| R-T54 | ① | 승인 환불은 중간에 멈추거나 겹쳐도 한 번만 나간다(추천 적용… | ① 실패한 실행의 결제 취소는 0건이고 행도 0건이다. 다시 실행하면 결제사 취소는 첫 주문 100,000원 한 번, 둘째 주문 50,000원 한 번이다 | 자동 시험 | A | 시험: services/purchase-svc/test-int/approval-refund-payment.int.test.ts |
| R-T54 | ② | 승인 환불은 중간에 멈추거나 겹쳐도 한 번만 나간다(추천 적용… | ② 결제사 취소 합은 150,000원이고 다시 실행은 결제사를 부르지 않는다. 실행기 뒤 모든 행이 `REFUNDED`다 | 자동 시험 | A | 시험: services/purchase-svc/test-int/approval-refund-payment.int.test.ts |
| R-T54 | ③ | 승인 환불은 중간에 멈추거나 겹쳐도 한 번만 나간다(추천 적용… | ③ 취소 행은 주문마다 하나, 결제사 취소 합은 150,000원이다. 한쪽이 먼저 적은 때가 다른 쪽의 읽기 전·도중·뒤 어디든, 면제·시스템 잘못 환불·보류… | 자동 시험 | A | 시험: services/purchase-svc/test-int/approval-refund-payment.int.test.ts |
| R-T54 | ④ | 승인 환불은 중간에 멈추거나 겹쳐도 한 번만 나간다(추천 적용… | ④ 실행기가 앞 행을 먼저 집으면 첫 틱, 뒤 행을 먼저 집으면 늦어도 그 1분 뒤 틱까지 두 행 모두 `REFUNDED`이고 결제사 취소는 100,000원씩… | 자동 시험 | A | 시험: services/purchase-svc/test-int/approval-refund-payment.int.test.ts |
| R-T54 | ⑤ | 승인 환불은 중간에 멈추거나 겹쳐도 한 번만 나간다(추천 적용… | ⑤ 전환은 `NOT_REQUESTED`이고 행의 금액과 결제사 취소는 70,000원으로 같다 | 자동 시험 | A | 시험: services/purchase-svc/test-int/approval-refund-payment.int.test.ts |
| R-T54 | ⑥ | 승인 환불은 중간에 멈추거나 겹쳐도 한 번만 나간다(추천 적용… | ⑥ 앞 승인의 행이 끝나기 전에는 409이고 새 결제 취소는 0건이다. 끝난 뒤에는 남은 환급액이 이미 그만큼 줄어 있어, 넘는 금액은 422다 | 자동 시험 | A | 시험: services/purchase-svc/test-int/approval-refund-payment.int.test.ts |
| R-T54 | ⑦ | 승인 환불은 중간에 멈추거나 겹쳐도 한 번만 나간다(추천 적용… | ⑦ 하나만 실행되고 다른 하나는 409다 | 자동 시험 | A | 시험: services/purchase-svc/test-int/approval-refund-payment.int.test.ts |
| R-T54 | ⑧ | 승인 환불은 중간에 멈추거나 겹쳐도 한 번만 나간다(추천 적용… | ⑧ 결제사 취소는 100,000원 한 번이고 행의 승인 ID는 처음 것 그대로다. 두 승인의 `approval_refund`가 모두 `REFUNDED`이고… | 자동 시험 | A | 시험: services/purchase-svc/test-int/approval-refund-payment.int.test.ts |
| R-T54 | ⑨ | 승인 환불은 중간에 멈추거나 겹쳐도 한 번만 나간다(추천 적용… | ⑨ 바로 `REFUNDED`이고 결제사 취소는 10,000원 한 번, ticket-svc 호출은 0건이다. 모든 경우에 주문마다 결제 원장의 누적 취소액은… | 자동 시험 | A | 시험: services/purchase-svc/test-int/approval-refund-payment.int.test.ts, services/purchase-svc/test/approval-refund-order… |

## docs/security/asvs/transfer-refund.md

| 항목 | 세부 | 제목 | 판정 기준 앞부분 | 상태 | 등급 | 근거 |
| --- | --- | --- | --- | --- | --- | --- |
| v5.0.0-1.1.1 | — | L2 | 입력은 그 형식으로 인코딩된 데이터가 기대될 때만 정규 형식으로 한 번만 디코딩(이스케이프 해제 포함)하고, 검증·정화 같은 다음 처리보다 먼저 한다. | 자동 시험 | B | 시험: services/core-svc/test-int/seatmap-import.int.test.ts, services/core-svc/test/fan-notify-http.test.ts 외 5곳 |
| v5.0.0-1.1.2 | — | L2 | 출력 인코딩·이스케이프는 그 값을 쓰는 해석기 바로 앞의 마지막 단계에서 하거나 해석기가 직접 한다. | 자동 시험 | B | 시험: services/core-svc/test/notify-asvs.test.ts, services/core-svc/test/review-lch150.http.test.ts 외 4곳 |
| v5.0.0-1.2.1 | — | L1 | HTTP 응답·HTML·XML 출력은 문맥(HTML 요소·속성·주석, CSS, HTTP 헤더)에 맞게 인코딩해 메시지·문서 구조가 바뀌지 않게 한다. | 자동 시험 | B | 시험: apps/console-host/src/pages/audit/ui/audit-ui.test.mjs, apps/console-host/src/pages/commands/ui/connected/apply-stat… |
| v5.0.0-1.2.2 | — | L1 | URL을 동적으로 만들 때 신뢰하지 않는 값을 문맥에 맞게 인코딩하고 안전한 프로토콜만 허용한다(`javascript:`·`data:` 금지). | 자동 시험 | B | 시험: apps/web/queue-room/test/preload.test.mjs, apps/web/src/_pages/ticket-transfer/model/transfer-f0511.test.mjs 외 1곳 |
| v5.0.0-1.2.3 | — | L1 | JavaScript·JSON을 동적으로 만들 때 인코딩·이스케이프해 구조가 바뀌지 않게 한다. | 자동 시험 | B | 시험: services/core-svc/test-int/seatmap-import.int.test.ts, services/core-svc/test/support-inquiry-security.http.test.ts… |
| v5.0.0-1.2.4 | — | L1 | 데이터 조회·DB 쿼리는 파라미터 쿼리, ORM 등으로 SQL 등 DB 주입을 막는다(저장 프로시저 포함). | 자동 시험 | B | 시험: services/core-svc/test/notify-asvs.test.ts, services/core-svc/test/search.http.test.ts 외 16곳 |
| v5.0.0-1.2.5 | — | L1 | OS 명령 주입을 막고 OS 호출은 파라미터화하거나 명령줄 인코딩을 쓴다. | 해당 없음 | B | 해당 없음(OS 명령을 부르지 않는다) |
| v5.0.0-1.2.6 | — | L2 | LDAP 주입을 막는다. | 해당 없음 | B | 해당 없음(LDAP을 쓰지 않는다) |
| v5.0.0-1.2.7 | — | L2 | XPath 주입을 쿼리 파라미터화·사전 컴파일로 막는다. | 해당 없음 | B | 해당 없음(XPath를 쓰지 않는다) |
| v5.0.0-1.2.8 | — | L2 | LaTeX 처리기를 안전하게 설정하고(`--shell-escape` 금지) 명령 허용 목록을 쓴다. | 해당 없음 | B | 해당 없음(LaTeX을 쓰지 않는다) |
| v5.0.0-1.2.9 | — | L2 | 정규식의 특수 문자를 이스케이프해 메타 문자로 해석되지 않게 한다. | 해당 없음 | B | 해당 없음(사용자 값을 정규식에 넣지 않는다. 받는 사람 조회는 정규화한 값의 정확한 일치로 찾는다) |
| v5.0.0-1.3.1 | — | L1 | WYSIWYG 편집기 등에서 오는 신뢰하지 않는 HTML 입력은 모두 잘 알려진 안전한 HTML 정화 라이브러리나 프레임워크 기능으로 정화한다. | 해당 없음 | B | 해당 없음(소명·사유·CS 메모는 HTML을 받지 않는 평문이다) |
| v5.0.0-1.3.2 | — | L1 | `eval()` 같은 동적 코드 실행을 피하고, 불가피하면 사용자 입력을 실행 전에 정화한다. | 자동 시험 | B | 시험: apps/partner/src/widgets/seatmap-editor/security.test.mjs |
| v5.0.0-1.3.3 | — | L2 | 위험할 수 있는 문맥에 넘기는 데이터는 그 문맥에 안전한 문자만 허용하고 너무 긴 입력을 자르는 등 미리 정화한다. | 자동 시험 | B | 시험: services/core-svc/test/notify-asvs.test.ts, services/core-svc/test/review-images.http.test.ts 외 12곳 |
| v5.0.0-1.3.4 | — | L2 | 사용자가 준 SVG는 애플리케이션에 안전한 태그·속성만 담도록 검증하거나 정화한다(`script`·`foreignObject` 제외). | 해당 없음 | B | 해당 없음(파일을 받지 않는다. 회차 취소 증빙도 문서의 종류·번호만 적는다, 3.2.1) |
| v5.0.0-1.3.5 | — | L2 | 사용자가 넣은 Markdown·CSS·XSL·BBCode 같은 스크립트·표현식 템플릿 내용을 정화하거나 끈다. | 해당 없음 | B | 해당 없음(소명·사유를 Markdown 같은 형식으로 해석하지 않고 평문으로만 보인다) |
| v5.0.0-1.3.6 | — | L2 | 다른 서비스를 부르는 데 쓰기 전에 신뢰하지 않는 값을 프로토콜·도메인·경로·포트 허용 목록과 대조하고 위험할 수 있는 문자를 정화해 SSRF를 막는다. | 해당 없음 | B | 해당 없음(사용자가 준 주소로 요청을 보내지 않는다. 송금·공연예술통합전산망 주소는 설정에 고정한다) |
| v5.0.0-1.3.7 | — | L2 | 신뢰하지 않는 입력으로 템플릿을 만들지 않아 템플릿 주입을 막고, 불가피하면 템플릿에 넣는 신뢰하지 않는 입력을 정화하거나 엄격히 검증한다. | 자동 시험 | B | 시험: services/core-svc/test/booking-confirmed-email.test.ts, services/core-svc/test/notify-asvs.test.ts 외 1곳 |
| v5.0.0-1.3.8 | — | L2 | JNDI 조회에 넣기 전에 입력을 정화하고 JNDI를 안전하게 설정한다. | 해당 없음 | B | 해당 없음(JNDI를 쓰지 않는다) |
| v5.0.0-1.3.9 | — | L2 | memcache로 보내기 전에 내용을 정화한다. | 해당 없음 | B | 해당 없음(memcache를 쓰지 않는다) |
| v5.0.0-1.3.10 | — | L2 | 예상과 다르거나 악의적으로 해석될 수 있는 형식 문자열은 처리 전에 정화한다. | 자동 시험 | B | 시험: services/core-svc/test/notify-asvs.test.ts, services/ops-svc/test/source-rules.test.ts 외 1곳 |
| v5.0.0-1.3.11 | — | L2 | 메일 시스템에 넘기기 전에 사용자 입력을 정화해 SMTP·IMAP 주입을 막는다. | 자동 시험 | B | 시험: services/core-svc/test/notify-asvs.test.ts, services/core-svc/test/notify-provider-adapters.test.ts 외 1곳 |
| v5.0.0-1.4.1 | — | L2 | 메모리 안전한 문자열·메모리 복사·포인터 연산으로 스택·버퍼·힙 오버플로를 찾아내거나 막는다. | 해당 없음 | B | 해당 없음(애플리케이션 코드는 메모리 관리 언어(TypeScript)다) |
| v5.0.0-1.4.2 | — | L2 | 부호·범위·입력 검증으로 정수 오버플로를 막는다. | 자동 시험 | B | 시험: services/core-svc/test-int/production-image.int.test.ts, services/core-svc/test/media-rules.test.ts 외 5곳 |
| v5.0.0-1.4.3 | — | L2 | 할당한 메모리와 자원을 해제하고 해제된 참조를 지워 use-after-free를 막는다. | 해당 없음 | B | 해당 없음(메모리 관리 언어만 쓴다) |
| v5.0.0-1.5.1 | — | L1 | XML 파서를 제한적으로 설정하고 외부 엔터티 해석 같은 위험 기능을 꺼 XXE를 막는다. | 해당 없음 | B | 해당 없음(XML을 파싱하지 않는다. 공연예술통합전산망 연동 규격이 XML 응답이면 규격을 받을 때 다시 판정한다) |
| v5.0.0-1.5.2 | — | L2 | 신뢰하지 않는 데이터의 역직렬화는 허용 객체 타입 목록 등으로 안전하게 처리하고, 안전하지 않다고 알려진 방식은 쓰지 않는다. | 자동 시험 | B | 시험: services/core-svc/test-int/seatmap-import.int.test.ts, services/core-svc/test/cpu-tasks.test.ts 외 7곳 |
| v5.0.0-2.1.1 | — | L1 | 데이터 항목이 기대 구조에 맞는지 확인하는 입력 검증 규칙을 문서에 정의한다. | 자동 시험 | B | 시험: services/core-svc/test/fan-notify-http.test.ts, services/core-svc/test/sale-eligibility.http.test.ts 외 10곳 |
| v5.0.0-2.1.2 | — | L2 | 여러 데이터 항목을 함께 볼 때의 논리적·문맥적 일관성을 검증하는 방법을 문서에 정의한다. | 자동 시험 | B | 시험: services/core-svc/test-int/production-image.int.test.ts, services/core-svc/test-int/sale-policy.int.test.ts 외 19곳 |
| v5.0.0-2.1.3 | — | L2 | 사용자별·시스템 전체의 업무 로직 한도와 검증 기대값을 문서화한다. | 자동 시험 | B | 시험: services/core-svc/test-int/home.int.test.ts, services/core-svc/test/fan-notify-http.test.ts 외 13곳 |
| v5.0.0-2.2.1 | — | L1 | 입력이 업무·기능 기대를 만족하는지 허용 목록(값·패턴·범위)이나 미리 정한 규칙의 기대 구조·논리 한도로 검증하고, L1은 업무·보안 결정에 쓰는 입력에… | 자동 시험 | B | 시험: services/ops-svc/test/approval-lifecycle-http.test.ts, services/ops-svc/test/audit-records-http.test.ts 외 7곳 |
| v5.0.0-2.2.2 | — | L1 | 입력 검증을 신뢰할 수 있는 서비스 계층에서 강제하고 클라이언트 검증에 의존하지 않는다. | 자동 시험 | B | 시험: services/ops-svc/test/contract-surface.test.ts, services/purchase-svc/test/auto-assign.test.ts 외 5곳 |
| v5.0.0-2.2.3 | — | L2 | 관련 데이터 항목의 조합이 미리 정한 규칙에 맞는지 확인한다. | 자동 시험 | B | 시험: services/core-svc/test-int/catalog.int.test.ts, services/core-svc/test-int/production-image.int.test.ts 외 54곳 |
| v5.0.0-2.3.1 | — | L1 | 같은 사용자의 업무 흐름을 정해진 순서대로만 처리하고 단계를 건너뛰지 못하게 한다. | 자동 시험 | B | 시험: services/core-svc/test/notify-webhook.http.test.ts, services/core-svc/test/shop-order.http.test.ts 외 36곳 |
| v5.0.0-2.3.2 | — | L2 | 문서화된 업무 로직 한도를 구현해 악용을 막는다. | 자동 시험 | B | 시험: services/ops-svc/test-int/command-lifecycle.int.test.ts, services/ops-svc/test/command-lifecycle-http.test.ts 외 18곳 |
| v5.0.0-2.3.3 | — | L2 | 업무 로직 수준의 트랜잭션으로 작업이 전부 성공하거나 이전의 올바른 상태로 되돌아가게 한다. | 자동 시험 | B | 시험: services/core-svc/test-int/partner-inbox.int.test.ts, services/core-svc/test-int/partner-urgent-notice.int.test.ts… |
| v5.0.0-2.3.4 | — | L2 | 한정 수량 자원이 로직 조작으로 이중 예약되지 않도록 업무 수준 잠금을 쓴다. | 자동 시험 | B | 시험: services/core-svc/test-int/notify-partner.int.test.ts, services/core-svc/test-int/partner-inbox-settle.int.test.ts… |
| v5.0.0-2.4.1 | — | L2 | 데이터 유출, 쓰레기 데이터, 할당량 소진, 레이트 리밋 위반, 서비스 거부, 비싼 자원 남용으로 이어지는 과도한 호출을 막는 자동화 방지 통제를 둔다. | 자동 시험 | B | 시험: services/core-svc/test-int/search-read-model.int.test.ts, services/core-svc/test/review-images.http.test.ts 외 22곳 |
| v5.0.0-3.2.1 | — | L1 | API 응답·사용자가 올린 파일 등이 잘못된 문맥(HTML 등)으로 그려지지 않게 한다(`Sec-Fetch-*`, CSP sandbox… | 자동 시험 | B | 시험: services/core-svc/test-int/image-store-s3.int.test.ts, services/core-svc/test/support-inquiry-security.http.test.ts… |
| v5.0.0-3.2.2 | — | L1 | HTML이 아니라 글로 보일 내용은 `textContent` 같은 안전한 렌더링 함수로 다룬다. | 자동 시험 | B | 시험: apps/console-host/src/pages/bot-review/ui/wiring.test.mjs, apps/console-host/src/pages/cancellation/model/live.test… |
| v5.0.0-3.3.1 | — | L1 | 쿠키에 `Secure`를 두고, `__Host-`를 쓰지 않으면 이름에 `__Secure-` 접두사를 붙인다. | 자동 시험 | B | 시험: apps/web/src/features/social-login/server/login-routes.test.mjs, apps/web/src/shared/i18n/locale-cookie.test.mjs |
| v5.0.0-3.3.2 | — | L2 | 쿠키마다 목적에 맞는 `SameSite`를 둬 CSRF 같은 공격 노출을 줄인다. | 자동 시험 | B | 시험: apps/web/src/_pages/transfer-offer/model/offer-flow.test.mjs, apps/web/src/_pages/transfer-offer/ui/live-wiring.test… |
| v5.0.0-3.3.3 | — | L2 | 다른 호스트와 공유하도록 설계한 쿠키가 아니면 이름에 `__Host-` 접두사를 쓴다. | 자동 시험 | B | 시험: apps/web/src/features/social-login/server/login-routes.test.mjs |
| v5.0.0-3.3.4 | — | L2 | 스크립트가 읽을 필요 없는 쿠키(세션 토큰 등)는 `HttpOnly`이고 그 값은 `Set-Cookie`로만 보낸다. | 자동 시험 | B | 시험: apps/web/src/_pages/ticket-transfer/model/transfer-flow.test.mjs, apps/web/src/features/social-login/server/login-ro… |
| v5.0.0-3.4.1 | — | L1 | 모든 응답에 HSTS를 둔다(최대 기간 1년 이상, L2부터 하위 도메인 포함). | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-3.4.2 | — | L1 | CORS `Access-Control-Allow-Origin`은 고정 값으로 두거나 요청의 `Origin`을 신뢰 출처 허용 목록과 대조해 정하고, `*`을… | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-3.4.3 | — | L2 | HTTP 응답에 CSP를 둬 브라우저가 신뢰한 콘텐츠·자원만 싣고 실행하게 하고, 최소한 `object-src 'none'`·`base-uri 'none'`과… | 자동 시험 | B | 시험: apps/web/server/csp-hash-server.test.mjs, apps/web/server/static-asset-headers.test.mjs 외 6곳 |
| v5.0.0-3.4.4 | — | L2 | 모든 응답에 `X-Content-Type-Options: nosniff`를 둔다. | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-3.4.5 | — | L2 | 리퍼러 정책을 둬 URL 경로·쿼리 같은 기술적 민감 데이터가 `Referer` 헤더로 제3자 서비스에 새지 않게 한다. | 자동 시험 | B | 시험: packages/config/headers/headers.test.mjs |
| v5.0.0-3.4.6 | — | L2 | 모든 HTTP 응답에 CSP `frame-ancestors`를 둬 기본적으로 끼워 넣을 수 없게 하고, 필요한 자원만 끼워 넣기를… | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-3.5.1 | — | L1 | CORS 사전 요청에 기대지 않는다면 민감 기능 요청이 애플리케이션에서 왔는지 확인한다(위조 방지 토큰, safelisted가 아닌 헤더 요구 등). | 자동 시험 | B | 시험: services/core-svc/test-int/production-image.int.test.ts, services/core-svc/test/seatmap-warnings.http.test.ts 외 4곳 |
| v5.0.0-3.5.2 | — | L1 | CORS 사전 요청에 기댄다면 사전 요청을 일으키지 않는 요청으로 그 기능을 부를 수 없게 한다(`Origin`·`Content-Type` 확인 등). | 자동 시험 | B | 시험: services/core-svc/test/local-gateway.test.ts, services/core-svc/test/notify-asvs.test.ts 외 5곳 |
| v5.0.0-3.5.3 | — | L1 | 민감 기능은 GET·HEAD·OPTIONS 같은 안전 메서드가 아닌 POST·PUT·PATCH·DELETE 같은 메서드로 부르거나, `Sec-Fetch-*`… | 자동 시험 | B | 시험: apps/console-host/src/pages/cancellation/ui/wiring.test.mjs, apps/console-host/src/pages/investigations/ui/wiring.te… |
| v5.0.0-3.5.4 | — | L2 | 서로 다른 애플리케이션을 다른 호스트 이름에 둬 동일 출처 정책의 제한을 쓴다. | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-3.5.5 | — | L2 | `postMessage`로 받은 메시지는 출처를 믿을 수 없거나 형식이 틀리면 버린다. | 해당 없음 | B | 해당 없음: 이 기능 화면은 창 메시지(`postMessage`)를 받지 않는다. 양도·취소 전 소셜 재인증 흐름은 auth.md가 판정한다 |
| v5.0.0-3.7.1 | — | L2 | 지원이 끝났거나 안전하지 않은 클라이언트 기술(플러그인, Flash 등)을 쓰지 않는다. | 자동 시험 | B | 시험: tools/web-checks/console-csp/console.spec.mjs, tools/web-checks/console-csp/partner.spec.mjs |
| v5.0.0-3.7.2 | — | L2 | 애플리케이션이 통제하지 않는 다른 호스트로 자동 이동시킬 때는 허용 목록에 있는 곳으로만 보낸다. | 자동 시험 | B | 시험: services/payment-svc/test-int/payment-checkout.int.test.ts, services/payment-svc/test-int/payment-merch-grpc.int.tes… |
| v5.0.0-8.1.1 | — | L1 | 인가 문서에 호출자 권한과 자원 속성에 따라 기능 수준·데이터 수준 접근을 제한하는 규칙을 정한다. | 자동 시험 | B | 시험: services/core-svc/test-int/search-read-model.int.test.ts, services/core-svc/test-int/search-zero-queries.int.test.ts… |
| v5.0.0-8.1.2 | — | L2 | 인가 문서에 호출자 권한과 자원 속성(상태 등)에 따라 필드 수준 읽기·쓰기 접근을 제한하는 규칙을 정한다. | 자동 시험 | B | 시험: services/core-svc/test/notify-webhook.http.test.ts, services/ops-svc/test-int/fraud-graph-clickhouse.int.test.ts 외… |
| v5.0.0-8.2.1 | — | L1 | 기능 접근을 명시적 권한이 있는 호출자로 제한한다. | 자동 시험 | B | 시험: services/core-svc/test-int/production-image-moderation.int.test.ts, services/core-svc/test-int/sale-eligibility.int… |
| v5.0.0-8.2.2 | — | L1 | 데이터 접근을 그 데이터 항목에 명시적 권한이 있는 호출자로 제한해 IDOR·BOLA를 막는다. | 자동 시험 | B | 시험: services/core-svc/test-int/fraud-appeal-notice.int.test.ts, services/core-svc/test-int/idempotency-rls.int.test.ts… |
| v5.0.0-8.2.3 | — | L2 | 필드 수준 접근을 그 필드에 명시적 권한이 있는 호출자로 제한해 BOPLA를 막는다. | 자동 시험 | B | 시험: services/core-svc/test-int/f073-seller-alias.int.test.ts, services/core-svc/test-int/f079-partner-result.int.test.ts… |
| v5.0.0-8.3.1 | — | L1 | 인가 규칙을 신뢰할 수 있는 서비스 계층에서 강제하고 클라이언트 쪽 제어에 기대지 않는다. | 자동 시험 | B | 시험: services/ops-svc/test-int/compliance-notice.int.test.ts, services/ops-svc/test/approval-expiry-payout.test.ts 외 5곳 |
| v5.0.0-8.4.1 | — | L2 | 다중 테넌트 애플리케이션은 테넌트 사이 통제로 호출자의 작업이 상호작용 권한이 없는 테넌트에 영향을 주지 않게 한다. | 자동 시험 | B | 시험: services/core-svc/test-int/f079-partner-result.int.test.ts, services/core-svc/test-int/idempotency-migration.int.tes… |
| v5.0.0-9.1.1 | — | L1 | 자체 완결형 토큰은 서명이나 MAC을 검증한 뒤에만 내용을 받아들인다. | 자동 시험 | B | 시험: services/purchase-svc/test-int/purchase-session.int.test.ts, services/purchase-svc/test/admission-token.test.ts 외 7곳 |
| v5.0.0-9.1.2 | — | L1 | 자체 완결형 토큰의 생성·검증에는 맥락별 허용 목록의 알고리즘만 쓰고(`none` 제외, 되도록 대칭·비대칭 중 한쪽만), 둘 다 써야 하면 키 혼동을 막는… | 자동 시험 | B | 시험: services/purchase-svc/test/admission-token.test.ts |
| v5.0.0-9.1.3 | — | L1 | 검증 키는 미리 정한 신뢰 출처에서만 얻고 `jku`·`x5u`·`jwk` 헤더를 허용 목록으로 검증한다. | 자동 시험 | B | 시험: services/purchase-svc/test/admission-token.test.ts, services/purchase-svc/test/jwks-fan-reauth-gate.test.ts |
| v5.0.0-9.2.1 | — | L1 | 유효 기간이 있으면 검증 시각이 그 안일 때만 받는다(`nbf`·`exp`). | 자동 시험 | B | 시험: services/purchase-svc/test-int/purchase-session.int.test.ts, services/purchase-svc/test/admission-token.test.ts 외 6곳 |
| v5.0.0-9.2.2 | — | L2 | 토큰 종류와 목적이 맞는지 확인한 뒤 받는다. | 자동 시험 | B | 시험: services/ops-svc/test/admin-command-reauth.test.ts, services/ops-svc/test/admin-reauth.test.ts 외 2곳 |
| v5.0.0-9.2.3 | — | L2 | 그 서비스를 위한 토큰(`aud`)만 받는다. | 자동 시험 | B | 시험: services/purchase-svc/test/admission-token.test.ts, services/ticket-svc/test/transfer-reauth.test.ts |
| v5.0.0-9.2.4 | — | L2 | 같은 개인 키로 여러 대상에 토큰을 발급하면 대상을 고유하게 나타내는 대상 제한을 넣고, 대상 식별자를 동적으로 정하면 발급자가 그 대상을 검증해 대상 사칭을… | 자동 시험 | B | 시험: services/purchase-svc/test/jwks-fan-reauth-gate.test.ts |
| v5.0.0-11.1.1 | — | L2 | NIST SP 800-57 같은 키 관리 표준을 따르는 키 관리 정책과 키 수명 주기를 문서로 두고, 키를 필요 이상의 주체와 공유하지 않는다(공유 비밀은 두… | 자동 시험 | B | 시험: services/ticket-svc/test-int/transfer-f052.int.test.ts, services/ticket-svc/test-int/transfer.int.test.ts 외 2곳 |
| v5.0.0-11.1.2 | — | L2 | 애플리케이션이 쓰는 모든 암호 키·알고리즘·인증서의 암호 목록을 만들어 정기적으로 갱신하고, 키마다 쓸 수 있는 곳과 없는 곳, 보호할 수 있는 데이터와 없는… | 자동 시험 | B | 시험: services/ops-svc/test/fraud-evidence-domain.test.ts, services/ops-svc/test/fraud-evidence-http.test.ts 외 2곳 |
| v5.0.0-11.2.1 | — | L2 | 업계에서 검증된 암호 구현(라이브러리, 하드웨어 가속 구현)을 쓴다. | 자동 시험 | B | 시험: services/core-svc/test/push-crypto.test.ts, services/ops-svc/test/audit-checkpoint-bytes.test.ts 외 3곳 |
| v5.0.0-11.2.2 | — | L2 | 난수·인증 암호화·MAC·해시 알고리즘, 키 길이, 라운드, 암호와 운용 모드를 언제든 바꿀 수 있고 키·비밀번호 교체와 데이터 재암호화도 할 수 있게… | 자동 시험 | B | 시험: services/core-svc/test/notify-webhook.http.test.ts, services/ops-svc/test/audit-mac.test.ts 외 2곳 |
| v5.0.0-11.2.3 | — | L2 | 모든 암호 기본 요소가 최소 128비트 보안 강도를 갖는다. | 자동 시험 | B | 시험: services/core-svc/test/push-crypto.test.ts, services/ops-svc/test/audit-checkpoint-bytes.test.ts 외 2곳 |
| v5.0.0-11.3.1 | — | L1 | ECB 같은 안전하지 않은 블록 모드와 PKCS#1 v1.5 같은 약한 패딩을 쓰지 않는다. | 해당 없음 | B | 해당 없음: 이 기능은 데이터를 암호화하지 않는다. 환불·배상 계좌는 저장하지 않고 결제사·송금 요청에 바로 넘긴다(POL-014, ADR-0050 결정 3) |
| v5.0.0-11.3.2 | — | L1 | AES-GCM처럼 승인된 암호와 운용 모드만 쓴다. | 해당 없음 | B | 해당 없음: 11.3.1과 같다 |
| v5.0.0-11.3.3 | — | L2 | 암호화한 데이터를 인증 암호화(또는 승인된 암호와 MAC의 조합)로 무단 변경에서 보호한다. | 해당 없음 | B | 해당 없음: 11.3.1과 같다 |
| v5.0.0-11.4.1 | — | L1 | 서명·HMAC·KDF·난수 생성 등 일반 암호 용도에는 승인된 해시 함수만 쓰고 MD5 같은 금지 함수는 쓰지 않는다. | 자동 시험 | B | 시험: services/core-svc/test/webhook-dispatcher.test.ts, services/ops-svc/test/audit-mac.test.ts 외 4곳 |
| v5.0.0-11.4.2 | — | L2 | 비밀번호는 현재 권고 파라미터를 적용한 승인된 비밀번호 해시 함수로 저장한다. | 해당 없음 | B | 해당 없음: 이 기능에는 비밀번호가 없다. 관리 계정 재인증은 계정·인증 추적 표가 맡는다 |
| v5.0.0-11.4.3 | — | L2 | 서명·데이터 인증·무결성에 쓰는 해시는 충돌 저항성과 알맞은 출력 길이를 갖추고, 출력은 충돌 저항이 필요하면 256비트 이상, 제2 역상 저항만 필요하면… | 자동 시험 | B | 시험: services/core-svc/test/webhook-dispatcher.test.ts, services/ops-svc/test/audit-checkpoint-bytes.test.ts 외 1곳 |
| v5.0.0-11.4.4 | — | L2 | 비밀번호에서 비밀 키를 만들 때 키 스트레칭 파라미터가 있는 승인된 KDF를 쓰고, 그 파라미터는 무차별 대입으로 키가 뚫리지 않게 보안과 성능을 맞춰 정한다. | 해당 없음 | B | 해당 없음: 비밀번호에서 키를 만들지 않는다 |
| v5.0.0-11.5.1 | — | L2 | 추측되면 안 되는 모든 난수와 문자열은 CSPRNG로 만들고 128비트 이상의 엔트로피를 갖는다(UUID는 이 조건을 만족하지 않는다). | 자동 시험 | B | 시험: services/core-svc/test/notify-asvs.test.ts, services/ops-svc/test-int/audit-chain-mac.int.test.ts 외 5곳 |
| v5.0.0-11.6.1 | — | L2 | 키 생성·시드 생성과 디지털 서명 생성·검증에는 승인된 알고리즘과 운용 모드만 쓰고, 알려진 공격에 약한 키(페르마 인수분해에 약한 RSA 키 등)를 만들지… | 자동 시험 | B | 시험: services/core-svc/test/fan-notify-http.test.ts, services/ops-svc/test-int/audit-public-anchor.int.test.ts 외 2곳 |
| v5.0.0-14.1.1 | — | L2 | 애플리케이션이 만들고 처리하는 민감 데이터를 Base64·JWT 본문처럼 인코딩만 된 것까지 모두 찾아, 따라야 할 데이터 보호·개인정보 법규와 표준을 반영한… | 자동 시험 | B | 시험: services/core-svc/test-int/sale-eligibility.int.test.ts, services/ops-svc/test/security-documents.test.ts 외 1곳 |
| v5.0.0-14.1.2 | — | L2 | 보호 등급마다 암호화, 무결성 검증, 보존, 로그 기록 방식과 로그 속 민감 데이터 접근 통제, DB 수준 암호화, 개인정보 보호 기술 같은 보호 요구사항을… | 자동 시험 | B | 시험: services/core-svc/test-int/sale-eligibility.int.test.ts, services/core-svc/test/notify-canon-rules.test.ts 외 2곳 |
| v5.0.0-14.2.1 | — | L1 | 민감 데이터는 HTTP 본문이나 헤더로만 서버에 보내고 URL·쿼리 문자열에 넣지 않는다. | 자동 시험 | B | 시험: services/core-svc/test/fan-notify-http.test.ts, services/core-svc/test/notify-worker.test.ts 외 3곳 |
| v5.0.0-14.2.2 | — | L2 | 민감 데이터가 로드밸런서·애플리케이션 캐시 같은 서버 구성요소에 캐시되지 않게 하거나 사용 뒤 안전하게 지운다. | 자동 시험 | B | 시험: services/core-svc/test-int/partner-home.int.test.ts, services/core-svc/test-int/seatmap-save.int.test.ts 외 9곳 |
| v5.0.0-14.2.3 | — | L2 | 정의된 민감 데이터를 신뢰하지 않는 제3자(사용자 추적 도구 등)에게 보내지 않는다. | 자동 시험 | B | 시험: services/core-svc/test/notify-asvs.test.ts, services/core-svc/test/search.http.test.ts 외 3곳 |
| v5.0.0-14.2.4 | — | L2 | 보호 등급 문서에 정한 대로 암호화, 무결성 검증, 보존, 로그 기록 방식과 로그 속 민감 데이터 접근 통제, 개인정보 보호 기술을 구현한다. | 자동 시험 | B | 시험: services/core-svc/test-int/missing-notices.int.test.ts, services/core-svc/test-int/notify-partner.int.test.ts 외 31곳 |
| v5.0.0-14.3.1 | — | L1 | 클라이언트나 세션이 끝나면 브라우저 DOM 같은 클라이언트 저장소에서 인증 뒤 받은 데이터를 지우고, 서버에 연결되지 않을 때도 클라이언트가 스스로 지울 수… | 미검증 | B | 콘솔 · 위와 같다 |
| v5.0.0-14.3.2 | — | L2 | 민감 데이터가 브라우저에 캐시되지 않게 `Cache-Control: no-store` 등 캐시 방지 헤더를 둔다. | 자동 시험 | B | 시험: services/core-svc/test/fan-notify-http.test.ts, services/core-svc/test/notify-asvs.test.ts 외 13곳 |
| v5.0.0-14.3.3 | — | L2 | 브라우저 저장소(localStorage, sessionStorage, IndexedDB, 쿠키)에 세션 토큰 말고는 민감 데이터를 두지 않는다. | 자동 시험 | B | 시험: apps/web/queue-room/test/autoassign.test.mjs, apps/web/src/_pages/compensation/ui/live-wiring.test.mjs 외 5곳 |
| v5.0.0-15.1.1 | — | L1 | 취약한 서드파티 구성요소와 라이브러리 갱신의 위험 기반 조치 기한을 문서에 정한다. | 자동 시험 | B | 시험: tools/ci/audit-locks.test.mjs, tools/ci/vuln-deadline.test.mjs |
| v5.0.0-15.1.2 | — | L2 | 모든 서드파티 라이브러리의 목록(SBOM)을 유지하고, 미리 정한 믿을 수 있고 계속 관리되는 저장소에서 오는지 확인한다. | 자동 시험 | B | 시험: tools/ci/sbom-find.test.mjs |
| v5.0.0-15.1.3 | — | L2 | 시간이 오래 걸리거나 자원을 많이 쓰는 기능을 문서에 밝히고, 그 남용으로 가용성을 잃지 않는 방법과 응답 만들기가 호출자의 시간 초과보다 길어지지 않게 하는… | 자동 시험 | B | 시험: services/core-svc/test-int/seatmap-import.int.test.ts |
| v5.0.0-15.2.1 | — | L1 | 문서에 정한 갱신·조치 기한을 넘긴 구성요소가 없다. | 자동 시험 | B | 시험: tools/ci/audit-locks.test.mjs, tools/ci/min-versions.test.mjs |
| v5.0.0-15.2.2 | — | L2 | 시간이 오래 걸리거나 자원을 많이 쓰는 기능에 문서대로 가용성 방어를 구현한다. | 자동 시험 | B | 시험: services/purchase-svc/test-int/seat-stream-relay.int.test.ts, services/purchase-svc/test/seat-stream-relay.test.ts |
| v5.0.0-15.2.3 | — | L2 | 운영 환경에는 필요한 기능만 두고 시험 코드·예제·개발 기능을 노출하지 않는다. | 자동 시험 | B | 시험: services/payment-svc/test/compensation-fake-mode-startup.test.ts, services/payment-svc/test/settlement-toss-assembly… |
| v5.0.0-15.3.1 | — | L1 | 데이터 객체에서 필요한 필드만 돌려준다. | 자동 시험 | B | 시험: services/core-svc/test/notify-webhook.http.test.ts, services/ops-svc/test/compliance-canon-scenarios.test.ts 외 11곳 |
| v5.0.0-15.3.2 | — | L2 | 백엔드가 외부 URL을 부를 때 의도하지 않은 리디렉션을 따라가지 않는다. | 자동 시험 | B | 시험: services/core-svc/test/https-transport.test.ts, services/core-svc/test/notify-canon-rules.test.ts 외 3곳 |
| v5.0.0-15.3.3 | — | L2 | 컨트롤러·액션마다 허용 필드를 제한해 대량 할당 공격을 막는다. | 자동 시험 | B | 시험: services/core-svc/test-int/seatmap-save.int.test.ts, services/core-svc/test/notify-asvs.test.ts 외 8곳 |
| v5.0.0-15.3.4 | — | L2 | 모든 프록시·미들웨어가 사용자의 원래 IP를 최종 사용자가 조작할 수 없는 신뢰 필드로 넘기고, 애플리케이션·웹 서버는 그 값을 로그와 레이트 리밋 같은 보안… | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-15.3.5 | — | L2 | 변수 타입을 확인하고 엄격한 동등·비교 연산을 써서 타입 혼동을 막는다. | 자동 시험 | B | 시험: services/core-svc/test/notify-asvs.test.ts, services/ops-svc/test/source-rules.test.ts 외 4곳 |
| v5.0.0-15.3.6 | — | L2 | 프로토타입 오염을 막도록 JavaScript를 작성한다(객체 리터럴 대신 `Set`·`Map` 등). | 자동 시험 | B | 시험: services/ops-svc/test/contract-surface.test.ts, services/payment-svc/test/portone-gateway.test.ts 외 2곳 |
| v5.0.0-15.3.7 | — | L2 | HTTP 파라미터 오염 공격을 막는다. | 자동 시험 | B | 시험: services/ops-svc/test/contract-surface.test.ts, services/ops-svc/test/receivable-list.test.ts 외 4곳 |
| v5.0.0-16.1.1 | — | L2 | 기술 스택의 계층마다 어떤 이벤트를 어떤 형식으로 기록하는지, 로그를 어디에 두고 어디에 쓰는지, 접근을 어떻게 통제하는지, 얼마나 보관하는지를 적은 로그… | 자동 시험 | B | 시험: services/core-svc/test-int/seatmap-import.int.test.ts, services/core-svc/test/search-removal.test.ts 외 2곳 |
| v5.0.0-16.2.1 | — | L2 | 로그 항목에 언제, 어디서, 누가, 무엇을 같은 조사용 메타데이터를 넣는다. | 자동 시험 | B | 시험: services/ops-svc/test-int/command-lifecycle.int.test.ts, services/ops-svc/test/approval-tick.test.ts 외 3곳 |
| v5.0.0-16.2.2 | — | L2 | 로그 구성요소의 시각을 동기화하고 UTC 또는 시간대 오프셋을 쓴다. | 자동 시험 | B | 시험: services/ops-svc/test-int/ops-readiness.int.test.ts, services/ops-svc/test/readiness-http.test.ts |
| v5.0.0-16.2.3 | — | L2 | 로그 목록에 적힌 파일과 서비스로만 로그를 저장·전송한다. | 다른 단계 | B | 구간 5(인프라 구축) · 위와 같다 |
| v5.0.0-16.2.4 | — | L2 | 쓰고 있는 로그 처리기가 로그를 읽고 서로 연관 지을 수 있게 하고, 되도록 공통 로그 형식을 쓴다. | 자동 시험 | B | 시험: services/core-svc/test/support-inquiry-security.http.test.ts, services/ops-svc/test/ops-event-log.test.ts |
| v5.0.0-16.2.5 | — | L2 | 민감 데이터는 보호 등급에 따라 로그에 남긴다(자격 증명·결제 정보는 남기지 않고, 일부는 해시·마스킹). | 자동 시험 | B | 시험: services/core-svc/test-int/f079-seller-change-audit.int.test.ts, services/core-svc/test-int/sale-eligibility.int.tes… |
| v5.0.0-16.3.1 | — | L2 | 성공·실패를 포함한 모든 인증 작업을 기록하고, 인증 방식이나 쓴 인증 요소 같은 메타데이터도 남긴다. | 자동 시험 | B | 시험: services/ops-svc/test/audit-intake-payout-account.test.ts, services/payment-svc/test-int/payment-webhook.int.test.ts… |
| v5.0.0-16.3.2 | — | L2 | 실패한 인가 시도를 기록하고, L3는 민감 데이터 접근을 포함한 모든 인가 결정을 그 데이터는 빼고 기록한다. | 자동 시험 | B | 시험: services/ops-svc/test-int/fan-lookup.int.test.ts, services/ops-svc/test/approval-lifecycle-http.test.ts 외 9곳 |
| v5.0.0-16.3.3 | — | L2 | 문서화한 보안 이벤트와 보안 통제를 우회하려는 시도를 기록한다. | 자동 시험 | B | 시험: services/core-svc/test-int/production-image.int.test.ts, services/core-svc/test-int/sale-eligibility.int.test.ts 외… |
| v5.0.0-16.3.4 | — | L2 | 예상하지 못한 오류와 보안 통제 실패를 기록한다. | 자동 시험 | B | 시험: services/core-svc/test/notify-canon-rules.test.ts, services/core-svc/test/support-inquiry-security.http.test.ts 외… |
| v5.0.0-16.4.1 | — | L2 | 모든 로그 구성요소가 로그 주입을 막도록 데이터를 인코딩한다. | 자동 시험 | B | 시험: services/core-svc/test-int/seatmap-import.int.test.ts, services/core-svc/test/notify-asvs.test.ts 외 2곳 |
| v5.0.0-16.4.2 | — | L2 | 로그를 권한 없는 접근과 수정에서 보호한다. | 자동 시험 | B | 시험: services/ops-svc/test-int/access-log-retention.int.test.ts, services/ops-svc/test-int/audit-chain-mac.int.test.ts 외… |
| v5.0.0-16.4.3 | — | L2 | 로그를 분석·탐지·경보용으로 논리적으로 분리된 시스템에 안전하게 보낸다. | 자동 시험 | B | 시험: services/ops-svc/test-int/access-log-retention.int.test.ts, services/ops-svc/test/audit-admin-access.test.ts |
| v5.0.0-16.5.1 | — | L2 | 예상하지 못한 오류나 보안상 민감한 오류에는 일반 메시지를 돌려주고 내부 정보를 드러내지 않는다. | 자동 시험 | B | 시험: services/core-svc/test/fan-notify-http.test.ts, services/core-svc/test/support-inquiry-security.http.test.ts 외 2곳 |
| v5.0.0-16.5.2 | — | L2 | 외부 자원 접근이 실패해도 안전하게 동작한다. | 자동 시험 | B | 시험: services/core-svc/test-int/partner-inbox-settle.int.test.ts, services/core-svc/test/home-cache.test.ts 외 78곳 |
| v5.0.0-16.5.3 | — | L2 | 예외가 나도 안전하게 실패하고, 검증 오류가 있는데도 거래를 처리하는 fail-open을 막는다. | 자동 시험 | B | 시험: services/core-svc/test-int/image-job.int.test.ts, services/core-svc/test-int/image-worker.int.test.ts 외 98곳 |
| v5.0.0-2.3.5 | — | L3 | 고가치 업무 흐름에는 여러 사람의 승인을 요구한다. | 자동 시험 | B | 시험: services/ops-svc/test-int/event-cancellations.int.test.ts, services/ops-svc/test/command-lifecycle-http.test.ts |
| v5.0.0-14.2.7 | — | L3 | 민감 정보에 보존 등급을 매기고, 쓸모없어진 데이터를 정한 일정이나 상황에 따라 자동으로 지운다. | 자동 시험 | B | 시험: services/core-svc/test-int/partner-inbox.int.test.ts, services/core-svc/test-int/sale-eligibility.int.test.ts 외 14곳 |
| v5.0.0-15.4.2 | — | L3 | 자원 상태 확인과 그 상태에 따른 동작을 원자적으로 해서 확인 시점과 사용 시점의 경합(TOCTOU)을 막는다. | 자동 시험 | B | 시험: services/purchase-svc/test-int/payment-result-e2e.int.test.ts, services/purchase-svc/test-int/pin-failed-mark.int.te… |

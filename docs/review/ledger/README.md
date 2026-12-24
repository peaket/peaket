# 완성 장부

`tools/ci/ledger.mjs`가 정본에서 다시 쓴다(ADR-0256 결정 2, docs/architecture.md §8.6). 손으로 고치지 않는다. 손으로 정하는 상태·등급·사유는 `docs/review/ledger-notes.md`에 쓴다. 분야마다 항목 목록은 이 폴더의 `<분야>.md`에 있다.

## 완성 판정

- 항목 4555개: 시험 시나리오(세부 단위) 2513, 시나리오가 가리키지 않는 요구사항·정책 14, ASVS 추적 표의 행 2028
- 빈칸 322, ID만 954: 완성본은 둘 다 0이다(묶음은 `node tools/ci/ledger.mjs --batch <묶음> --require`로 그 범위만 본다. `--require`는 빈칸·ID만·미검증·다른 단계를 실패로 세고, 옛 묶음은 `--allow-unverified`로 미검증·다른 단계를 통과시킨다)
- ID만의 뜻: 시나리오는 이름에 ID만 있고 그 세부 번호가 없는 시험만 있다. ASVS는 다른 곳 시험만 있는 경우도 ID만이다(같은 ID의 태그가 그 행의 코드 영역 밖 시험 파일에만 있다)
- 미검증 17(모두 사유가 있다): 완료로 세지 않고 따로 센다
- 다시 볼 notes 20: notes는 다른 단계·미검증인데 이름을 단 시험이 이미 있다

## 등급별 상태

| 등급 | 자동 시험 | ID만 | 측정 | 사람 확인 | 미검증 | 다른 단계 | 없앰 | 해당 없음 | 빈칸 | 합계 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A | 911 | 82 | 23 | 2 | 12 | 18 | 1 | 0 | 26 | 1075 |
| B | 1965 | 872 | 30 | 3 | 5 | 62 | 1 | 245 | 295 | 3478 |
| C | 0 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 1 | 2 |
| 합계 | 2876 | 954 | 53 | 6 | 17 | 80 | 2 | 245 | 322 | 4555 |

## 분야별 상태

| 분야 | 등급 | 자동 시험 | ID만 | 측정 | 사람 확인 | 미검증 | 다른 단계 | 없앰 | 해당 없음 | 빈칸 | 합계 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| analytics | B | 22 | 124 | 0 | 0 | 0 | 0 | 1 | 29 | 21 | 197 |
| bot-defense | B | 132 | 21 | 0 | 0 | 0 | 5 | 0 | 0 | 1 | 159 |
| catalog-review | B | 79 | 18 | 0 | 0 | 0 | 0 | 0 | 16 | 3 | 116 |
| control-tower | B | 176 | 109 | 0 | 0 | 0 | 7 | 0 | 24 | 29 | 345 |
| delivery | B | 57 | 14 | 0 | 0 | 0 | 2 | 0 | 3 | 1 | 77 |
| devops | B | 135 | 0 | 2 | 0 | 1 | 0 | 0 | 0 | 8 | 146 |
| forensic-replay | B | 69 | 89 | 2 | 0 | 0 | 3 | 0 | 19 | 9 | 191 |
| frontend | B | 127 | 41 | 9 | 2 | 1 | 2 | 0 | 22 | 14 | 218 |
| identity | A | 10 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 10 |
| identity | B | 342 | 42 | 0 | 0 | 0 | 6 | 0 | 7 | 54 | 451 |
| notify | B | 49 | 124 | 0 | 0 | 0 | 0 | 0 | 21 | 33 | 227 |
| offline-gate | B | 153 | 96 | 2 | 0 | 0 | 2 | 0 | 19 | 31 | 303 |
| payment | A | 190 | 24 | 5 | 0 | 3 | 8 | 0 | 0 | 0 | 230 |
| payment | B | 60 | 0 | 0 | 0 | 0 | 29 | 0 | 0 | 0 | 89 |
| queue-admission | A | 152 | 42 | 7 | 0 | 5 | 1 | 0 | 0 | 15 | 222 |
| queue-admission | B | 37 | 15 | 0 | 0 | 0 | 3 | 0 | 2 | 2 | 59 |
| requirements | A | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| requirements | B | 3 | 0 | 1 | 0 | 0 | 0 | 0 | 0 | 7 | 11 |
| requirements | C | 0 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 1 | 2 |
| search | B | 20 | 0 | 2 | 0 | 1 | 0 | 0 | 0 | 0 | 23 |
| seat-hold | A | 140 | 14 | 10 | 2 | 4 | 6 | 1 | 0 | 0 | 177 |
| seat-hold | B | 112 | 21 | 0 | 0 | 0 | 3 | 0 | 15 | 5 | 156 |
| security | B | 48 | 7 | 0 | 0 | 0 | 0 | 0 | 0 | 26 | 81 |
| settlement | A | 208 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 209 |
| settlement | B | 82 | 39 | 0 | 0 | 0 | 0 | 0 | 23 | 9 | 153 |
| streaming | B | 20 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 7 | 28 |
| support | B | 0 | 76 | 0 | 0 | 0 | 0 | 0 | 22 | 3 | 101 |
| transfer-refund | A | 207 | 2 | 1 | 0 | 0 | 3 | 0 | 0 | 10 | 223 |
| transfer-refund | B | 85 | 22 | 0 | 0 | 0 | 0 | 0 | 20 | 2 | 129 |
| v0-baseline | B | 28 | 2 | 0 | 0 | 0 | 0 | 0 | 1 | 0 | 31 |
| verification | A | 3 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 3 |
| verification | B | 120 | 4 | 12 | 1 | 2 | 0 | 0 | 0 | 30 | 169 |
| verification-tools | B | 9 | 7 | 0 | 0 | 0 | 0 | 0 | 2 | 0 | 18 |
| 합계 |  | 2876 | 954 | 53 | 6 | 17 | 80 | 2 | 245 | 322 | 4555 |

## 다시 볼 notes

| 항목 | notes 상태 | 이름을 단 시험 |
| --- | --- | --- |
| C-T43 | 다른 단계 | services/close-runner/test/close-runner.test.ts, services/core-svc/test-int/ops-event.int.test.ts… |
| I-T43 ② | 다른 단계 | services/identity-svc/test/recipient-f0511.test.ts, services/ticket-svc/test/transfer-f0511.test.ts |
| O-T43 | 다른 단계 | apps/scanner/test/fraud-lock.test.ts, services/inv-ingest/test/mapping.test.ts… |
| P-T19 ② | 다른 단계 | services/ops-svc/test/prf175fix-cancellation-decision.test.ts |
| P-T39 ① | 다른 단계 | services/purchase-svc/test-int/ticket-issue.int.test.ts, services/purchase-svc/test/apply-payment-result.test.ts… |
| S-T10 | 미검증 | loadtest/e2e/before090.e2e.mjs, loadtest/e2e/v0-rehearsal.e2e.mjs, loadtest/test/args090.test.mjs… |
| S-T11 | 미검증 | services/purchase-svc/test-int/seat-sales.int.test.ts |
| R-T31 ⑧ | 다른 단계 | services/ticket-svc/test-int/transfer.int.test.ts |
| R-T31 ⑩ | 다른 단계 | services/ticket-svc/test-int/transfer.int.test.ts |
| R-T31 ⑫ | 다른 단계 | services/ticket-svc/test-int/transfer.int.test.ts |
| FE-T27 | 미검증 | tools/memlab/find-leaks.test.mjs, tools/web-checks/console-soak/judge.test.mjs… |
| delivery:v5.0.0-16.1.1 | 다른 단계 | tools/ci/access-log-retention.test.mjs, tools/ci/analytics-access.test.mjs |
| payment:v5.0.0-2.1.3 | 다른 단계 | services/payment-svc/test/settlement-payout-account.http.test.ts, services/ticket-svc/test/list-fraud-tickets.test.ts |
| payment:v5.0.0-3.3.2 | 다른 단계 | apps/web/src/_pages/transfer-offer/model/offer-flow.test.mjs, apps/web/src/_pages/transfer-offer/ui/live-wiring.test.mjs… |
| payment:v5.0.0-3.4.5 | 다른 단계 | apps/web/src/shared/lib/staff-fragment.test.mjs, apps/web/src/widgets/app-shell/model/search-quality.test.mjs |
| payment:v5.0.0-3.5.3 | 다른 단계 | apps/web/src/_pages/ticket-cancel/ui/live-wiring.test.mjs |
| payment:v5.0.0-3.5.4 | 다른 단계 | apps/web/src/features/wallet-device-key/pwa-config.test.mjs, apps/web/src/features/wallet-device-key/sw-rules.test.mjs |
| payment:v5.0.0-14.2.2 | 다른 단계 | services/ticket-svc/test-int/wallet-tickets.int.test.ts, services/ticket-svc/test/wallet-tickets-http.test.ts |
| payment:v5.0.0-16.2.1 | 다른 단계 | services/payment-svc/test/settlement-payee-digest-expiry.test.ts |
| payment:v5.0.0-16.3.1 | 다른 단계 | services/identity-svc/test/legal-access-log.test.ts |

## 정본에 없는 ID·세부 번호를 단 시험 이름

- AM-T1: services/purchase-svc/test/account-merged-handler.test.ts
- AM-T10: services/purchase-svc/test-int/merged-account.int.test.ts
- AM-T2: services/purchase-svc/test/account-merged-handler.test.ts
- AM-T3: services/purchase-svc/test/account-merged-handler.test.ts
- AM-T4: services/purchase-svc/test/account-merged-handler.test.ts
- AM-T5: services/purchase-svc/test-int/merged-account.int.test.ts
- AM-T6: services/purchase-svc/test-int/merged-account.int.test.ts
- AM-T7: services/purchase-svc/test-int/merged-account.int.test.ts
- AM-T8: services/purchase-svc/test-int/merged-account.int.test.ts
- AM-T9: services/purchase-svc/test-int/merged-account.int.test.ts
- B-T36: apps/console-host/src/pages/login/model/invite.test.mjs
- C-T71 ⑤: apps/console-host/src/pages/cs-approvals/model/fraud-summary.test.mjs, apps/console-host/src/pages/investigations/model/investigations.test.mjs, services/ops-svc/test/fraud-action-http.test.ts 외 1곳
- C-T71 ⑥: apps/console-host/src/pages/investigation-case/model/investigation-case.test.mjs, services/ops-svc/test/fraud-evidence-http.test.ts
- C-T71 ⑦: services/core-svc/test/support-appeal.http.test.ts
- I-T43 ⑩: services/ticket-svc/test-int/transfer-f0511.int.test.ts
- I-T43 ⑪: services/ticket-svc/test/transfer-f0511.test.ts
- I-T43 ③: services/identity-svc/test/recipient-f0511.test.ts, services/ticket-svc/test/transfer-f0511.test.ts
- I-T43 ④: services/ticket-svc/test/transfer-f0511.test.ts
- I-T43 ⑤: services/ticket-svc/test/transfer-f0511.test.ts
- I-T43 ⑥: services/ticket-svc/test/transfer-f0511.test.ts
- I-T43 ⑦: services/ticket-svc/test/transfer-f0511.test.ts
- I-T43 ⑧: services/ticket-svc/test-int/transfer-f0511.int.test.ts
- I-T43 ⑨: services/ticket-svc/test-int/transfer-f0511.int.test.ts
- I-T51 ①: tools/poc/login-compare/login-compare.test.mjs
- I-T51 ⑥: tools/poc/login-compare/login-compare.test.mjs
- I-T71 ⑩: apps/web/src/features/social-login/server/login-routes.test.mjs
- I-T71 ⑪: apps/web/src/features/social-login/server/login-routes.test.mjs
- N-T29 ⑩: apps/console-host/src/pages/cs-inbox/model/deliveries.test.mjs, services/ops-svc/test/notification-deliveries.http.test.ts
- N-T29 ⑪: services/ops-svc/test-int/notification-deliveries-core.int.test.ts, services/ops-svc/test/http-core-notification-deliveries.test.ts
- N-T29 ⑫: services/core-svc/test/notify-cs-case-queue.test.ts
- N-T29 ⑬: services/core-svc/test/notify-cs-case-queue.test.ts
- N-T29 ⑭: services/core-svc/test-int/notify-cs-case-queue.int.test.ts, services/core-svc/test/notify-cs-case-queue.test.ts
- N-T29 ⑮: services/core-svc/test/notify-cs-case-queue.test.ts
- N-T29 ⑯: services/core-svc/test/notify-cs-case-queue.test.ts
- N-T29 ⑰: services/core-svc/test/notify-cs-case-queue.test.ts
- N-T29 ⑱: services/core-svc/test/notify-cs-case-queue.test.ts
- N-T29 ⑲: services/core-svc/test/notify-cs-case-queue.test.ts
- N-T29 ⑳: services/core-svc/test-int/notify-cs-case-queue.int.test.ts, services/core-svc/test/notify-cs-case-queue.test.ts
- N-T29 ⑧: services/core-svc/test-int/notify-provider-resend.int.test.ts, services/core-svc/test/migration-0065.test.ts
- N-T29 ⑨: services/core-svc/test-int/notify-provider-resend.int.test.ts, services/core-svc/test/migration-0065.test.ts
- N-T39 ⑤: services/core-svc/test-int/notify-turn-alert.int.test.ts
- N-T39 ⑥: services/core-svc/test-int/notify-turn-alert.int.test.ts
- N-T39 ⑦: services/core-svc/test-int/notify-turn-alert.int.test.ts
- P-T80: services/core-svc/test/merch-refund-ops.test.ts, services/ops-svc/test/payment-tools.test.ts, services/payment-svc/test/payment-tools-raw-lookup.test.ts 외 2곳
- P-T81 ⑤: services/purchase-svc/test/create-order.test.ts
- P-T82 ④: services/core-svc/test/merch-order-contact.test.ts
- Q-T62 ⑤: services/queue-svc/test-int/priority-grant.int.test.ts, services/queue-svc/test/priority-grant-grpc.test.ts, services/queue-svc/test/priority-grant-http.test.ts 외 1곳
- Q-T62 ⑥: services/queue-svc/test-int/priority-grant.int.test.ts, services/queue-svc/test/priority-grant-grpc.test.ts, services/queue-svc/test/priority-grant-http.test.ts 외 1곳
- Q-T62 ⑦: services/queue-svc/test-int/priority-grant.int.test.ts, services/queue-svc/test/priority-grant-grpc.test.ts, services/queue-svc/test/priority-grant.test.ts
- Q-T64 ⑤: services/queue-svc/test/admission-cases.ts
- Q-T74 ⑩: services/queue-svc/test/turn-alert.test.ts
- Q-T74 ⑪: services/queue-svc/test/turn-alert.test.ts
- Q-T74 ⑫: services/queue-svc/test/turn-alert.test.ts
- Q-T74 ⑬: services/queue-svc/test-int/turn-alert.int.test.ts
- Q-T74 ⑭: services/queue-svc/test-int/turn-alert.int.test.ts
- Q-T74 ⑮: services/queue-svc/test-int/turn-alert.int.test.ts
- Q-T74 ⑯: services/queue-svc/test-int/turn-alert.int.test.ts
- Q-T74 ⑰: services/queue-svc/test-int/turn-alert.int.test.ts
- Q-T74 ⑥: services/queue-svc/test/turn-alert.test.ts
- Q-T74 ⑦: services/queue-svc/test/turn-alert.test.ts
- Q-T74 ⑧: services/queue-svc/test/turn-alert.test.ts
- Q-T74 ⑨: services/queue-svc/test/turn-alert.test.ts
- R-T16 ①: services/core-svc/test/f0716-g3b-kopis-pause-alert.test.ts, services/core-svc/test/kopis-hash.test.ts
- R-T16 ⑩: services/core-svc/test-int/kopis-report.int.test.ts
- R-T16 ⑪: services/core-svc/test-int/kopis-report.int.test.ts
- R-T16 ⑫: services/core-svc/test-int/kopis-report.int.test.ts
- R-T16 ⑬: services/payment-svc/test/reconciled-ledger-day.test.ts
- R-T16 ⑭: services/payment-svc/test-int/reconciled-ledger-day.int.test.ts, services/payment-svc/test/reconciled-ledger-numbers.test.ts
- R-T16 ⑮: services/purchase-svc/test/ticket-stats.test.ts
- R-T16 ⑯: services/purchase-svc/test-int/ticket-stats.int.test.ts, services/purchase-svc/test/ticket-stats-numbers.test.ts
- R-T16 ⑰: services/core-svc/test/kopis-grpc-ledger-numbers.test.ts, services/core-svc/test/kopis-grpc-ledger.test.ts
- R-T16 ⑱: services/core-svc/test/kopis-grpc-ledger.test.ts
- R-T16 ②: services/core-svc/test/f0716-g3b-kopis-pause-alert.test.ts, services/core-svc/test/kopis-report-build.test.ts
- R-T16 ③: services/core-svc/test/f0716-g3b-kopis-pause-alert.test.ts, services/core-svc/test/kopis-daily-reporter.test.ts, services/core-svc/test/kopis-ledger-contract.ts
- R-T16 ④: services/core-svc/test/f0716-g3b-kopis-pause-alert.test.ts, services/core-svc/test/kopis-daily-reporter.test.ts
- R-T16 ⑤: services/core-svc/test/kopis-daily-reporter.test.ts
- R-T16 ⑥: services/core-svc/test/kopis-daily-reporter.test.ts
- R-T16 ⑦: packages/onsale-window/test/onsale-window.test.ts, services/core-svc/test/kopis-onsale.test.ts
- R-T16 ⑧: services/core-svc/test/kopis-gateway-contract.ts, services/core-svc/test/kopis-http-gateway.test.ts
- R-T16 ⑨: services/core-svc/test/kopis-assembly.test.ts
- R-T21 ④: services/ticket-svc/test/transfer-f0511.test.ts
- R-T23 ⑩: services/ops-svc/test/sale-reopen.test.ts
- R-T23 ⑦: services/core-svc/test/sale-reopen-approval.http.test.ts, services/core-svc/test/sale-reopen.test.ts
- R-T23 ⑧: services/core-svc/test/sale-reopen.test.ts
- R-T23 ⑨: services/ops-svc/test-int/sale-stop-control.int.test.ts, services/ops-svc/test/sale-reopen.test.ts
- R-T25 ④: services/purchase-svc/test/event-postpone-withdraw-f0511.test.ts, services/ticket-svc/test-int/transfer-f052.int.test.ts
- R-T25 ⑤: services/ticket-svc/test-int/transfer-f052.int.test.ts
- R-T27 ⑩: services/core-svc/test/support-inquiry.http.test.ts
- R-T27 ⑪: services/core-svc/test/support-inquiry.http.test.ts
- R-T27 ⑫: services/core-svc/test/support-inquiry.http.test.ts
- R-T27 ⑬: services/core-svc/test/support-inquiry.http.test.ts
- R-T27 ⑧: services/core-svc/test/migration-0061.test.ts, services/core-svc/test/support-inquiry.http.test.ts
- R-T27 ⑨: services/core-svc/test/support-inquiry.http.test.ts
- R-T45 ④: apps/console-host/src/pages/cancellation/model/resume.test.mjs, services/ops-svc/test/event-cancellation-resume-conditions.test.ts, services/purchase-svc/test-int/refund-account.int.test.ts 외 1곳
- R-T55: apps/console-host/src/pages/cs-approvals/model/payment-tools.test.mjs, apps/console-host/src/pages/cs-approvals/ui/payment-tools-wiring.test.mjs
- RF-T1: services/realtime-gw/test/degraded.test.ts
- RF-T10: services/realtime-gw/test/degraded.test.ts
- RF-T11: services/realtime-gw/test-int/stream.int.test.ts
- RF-T12: services/realtime-gw/test-int/stream.int.test.ts, services/realtime-gw/test/grid.test.ts
- RF-T13: services/realtime-gw/test-int/stream.int.test.ts, services/realtime-gw/test/degraded.test.ts
- RF-T14: services/realtime-gw/test/degraded.test.ts
- RF-T2: services/realtime-gw/test/degraded.test.ts
- RF-T3: services/realtime-gw/test/degraded.test.ts
- RF-T4: services/realtime-gw/test/degraded.test.ts
- RF-T5: services/realtime-gw/test/degraded.test.ts
- RF-T6: services/realtime-gw/test/degraded.test.ts
- RF-T7: services/realtime-gw/test/degraded.test.ts
- RF-T8: services/realtime-gw/test/degraded.test.ts
- RF-T9: packages/platform/test/admission-token.test.ts, services/realtime-gw/test/degraded.test.ts
- S-T30 ①: services/purchase-svc/test/hold-seats.test.ts, services/purchase-svc/test/http.test.ts
- S-T30 ②: services/purchase-svc/test/hold-seats.test.ts, services/purchase-svc/test/http.test.ts
- S-T30 ③: services/purchase-svc/test/hold-seats.test.ts, services/purchase-svc/test/http.test.ts
- S-T30 ④: services/purchase-svc/test/hold-seats.test.ts, services/purchase-svc/test/http.test.ts
- S-T37 ⑩: services/purchase-svc/test-int/priority-grant-sync.int.test.ts, services/purchase-svc/test/priority-grant-sync.test.ts
- S-T37 ⑪: services/purchase-svc/test-int/priority-grant-sync.int.test.ts, services/purchase-svc/test/priority-grant-sync.test.ts
- S-T37 ⑫: services/purchase-svc/test-int/priority-grant-sync.int.test.ts, services/purchase-svc/test/priority-grant-sync.test.ts
- S-T37 ⑬: services/purchase-svc/test/priority-grant.test.ts
- S-T37 ⑭: services/purchase-svc/test/priority-grant.test.ts
- S-T37 ⑮: services/purchase-svc/test-int/priority-grant-expire-race.int.test.ts
- S-T37 ⑯: services/purchase-svc/test-int/priority-grant-sync-cursor.int.test.ts
- S-T43: services/core-svc/test-int/partner-production-update.int.test.ts

## 표 읽기 경고

- docs/features/identity.md:813: I-T51 시나리오 칸의 ①⑥이 판정 칸에 없어 세부로 세지 않는다
- docs/features/identity.md:835: I-T73 시나리오 칸의 ①이 판정 칸에 없어 세부로 세지 않는다
- docs/features/payment.md:978: P-T73 시나리오 칸의 ⑥이 판정 칸에 없어 세부로 세지 않는다
- docs/features/payment.md:979: P-T74 시나리오 칸의 ⑦이 판정 칸에 없어 세부로 세지 않는다
- docs/features/payment.md:996: 표 머리(P-T80 \| 운영 결제 도구 셋(결제사 원문 보기·환불 재전송·원장 정리)과 2인 승인(소유자 결정 D18-2, 2026-12-18, ADR-0477, §4.1 '운영 결제 도구'·§8) \| 단위·메모리·HTTP 대역 시험(Docker 없이 실행). ① 토스 모양·포트원·시뮬레이터 어댑터의 200 JSON 원문·취소 요약·없음·실패 ② 민감 키 재귀 가림·32KiB 상한 ③ ops 원문 조회 권한·no-store·열람 감사·감사 실패 닫힘 ④ 도구 요청의 결정적 승인 ID·멱등 키·열린 요청 409·사전 확인 422·일반 생성 422·역할 ⑤ 요청자≠승인자 commander 패스키 재인증·반려·철회 없음·가시성 ⑥ 실행 결과 DONE/FAILED·재승인 멱등·감사 ⑦ 환불 재전송 payment 사전 확인(REQUESTED·24시간·가상계좌 제외·사슬/진행 중·expected_balance·PG known/no-pending/합/잔액) ⑧ 티켓 재장전·기존 실행기 같은 키·op 멱등 ⑨ 굿즈 사슬 끝 되살림·항목 자리·두 재시도 루프 같은 첫 ID/시도·충돌 ⑩ 원장 정리 payment 사전 확인(비-CANCELED 행·PG 합/잔액·차이 범위·명시 시도) ⑪ payment 원장 보정의 ops 승인 사실 대조·한 번만 반영·멱등/충돌 ⑫ 티켓 확인의 행·주문 T23/T24·Outbox·승인 환급 맞춤·op ⑬ 굿즈 확인의 사슬 끝 CANCELLED·항목 REFUNDED·자리 해제·op ⑭ 도구 실행 차례(도구 2 도메인만, 도구 3 도메인 check→payment→도메인 confirm) ⑮ 원장 정리 실패 격리와 재승인 시 저장 결과 재사용 ⑯ 사전 확인·결과·감사·로그의 원문/개인정보 0건. 회귀: 기존 결제 취소·환불·정산 승인 시험 통과 \| 각 세부 시험이 eligible·상태·호출 수·저장 행·감사 기록을 정확히 본다. 어댑터는 200 JSON만 raw를 남기고 정해진 404는 NOT_FOUND, 그 밖 실패·차단기 열림은 UNAVAILABLE/CIRCUIT_OPEN이다. 가림은 [REDACTED], 32KiB 초과는 raw 없음·rawTruncated 참이다. 열람 감사 실패는 503이고 원문이 없다. 2인 승인은 commander·요청자 아님·패스키 재인증·서버 역할 검사로만 실행되고 cs_*·viewer는 403/404다. 도구 2는 결제사를 직접 부르지 않고 같은 취소 ID·시도·멱등키로 기존 루프만 보내며 결과는 REARMED다. 도구 3은 도메인 check 뒤 payment가 승인 사실·PG 원문을 다시 보고 원장·행을 한 번만 바꾸며, 도메인 확인은 한 트랜잭션으로 행·주문/항목·Outbox·op를 닫는다. 실패하면 안전한 이름표만 남고 재승인은 새 투표 없이 저장 결과를 재사용해 원장·도메인을 두 번 바꾸지 않는다. 원문·PII·사유 글은 감사에 없고 승인 보기 밖으로 새지 않는다 \| FR-047, FR-015, FR-058, POL-014, POL-032, POL-038, ADR-0477)에서 판정 칸(합격 판정 기준·통과 기준·합격 기준·판정 기준·기대 결과·확인할 것·확인)을 찾지 못해 행 전체를 판정 기준으로 본다
- docs/features/queue-admission.md:739: Q-T64 시나리오 칸의 ⑤이 판정 칸에 없어 세부로 세지 않는다
- docs/features/seat-hold.md:613: S-T30 시나리오 칸의 ①②③④이 판정 칸에 없어 세부로 세지 않는다
- docs/frontend.md:1757: FE-T29 시나리오 칸의 ①②④이 판정 칸에 없어 세부로 세지 않는다
- docs/frontend.md:1762: FE-T34 시나리오 칸의 ②이 판정 칸에 없어 세부로 세지 않는다
- docs/security/authz-matrix.md:375: AZ-T15 시나리오 칸의 ①이 판정 칸에 없어 세부로 세지 않는다
- docs/security/authz-matrix.md:379: AZ-T18 ①가 docs/security/authz-matrix.md:378에도 있어 뒤의 것은 뺀다
- docs/security/authz-matrix.md:379: AZ-T18 ②가 docs/security/authz-matrix.md:378에도 있어 뒤의 것은 뺀다
- docs/security/authz-matrix.md:379: AZ-T18 ③가 docs/security/authz-matrix.md:378에도 있어 뒤의 것은 뺀다
- docs/security/authz-matrix.md:379: AZ-T18 ④가 docs/security/authz-matrix.md:378에도 있어 뒤의 것은 뺀다
- docs/security/authz-matrix.md:379: AZ-T18 ⑤가 docs/security/authz-matrix.md:378에도 있어 뒤의 것은 뺀다
- docs/security/authz-matrix.md:379: AZ-T18 ⑥가 docs/security/authz-matrix.md:378에도 있어 뒤의 것은 뺀다
- docs/security/authz-matrix.md:379: AZ-T18 ⑦가 docs/security/authz-matrix.md:378에도 있어 뒤의 것은 뺀다
- docs/verification.md:684: V-T32 시나리오 칸의 ①이 판정 칸에 없어 세부로 세지 않는다
- docs/verification.md:691: V-T48 시나리오 칸의 ③이 판정 칸에 없어 세부로 세지 않는다

## 이 도구의 한계

- 시험이 통과했는지는 보지 않는다. 통과는 `tools/ci/trace-check.mjs`가 시험 보고서로 본다(docs/architecture.md §8.6의 대조).
- 이름만 본다. 이름에 ID와 세부 번호를 단 시험이 그 판정 기준을 실제로 검사하는지는 모른다. 그것은 ADR-0256 결정 3의 판정 기준 대조와 틀린 구현 검사의 몫이다.
- 이름은 원본의 글자로 읽는다(test·it·describe·suite·bench의 첫 인자, 템플릿의 `${…}`는 그대로). 변수로 만든 이름(`test(name, …)`)은 읽지 못한다. describe 이름도 하나의 이름으로 세므로, describe에 단 ID·세부 번호는 그 안 시험 모두의 것이 된다.
- 세부 번호는 ID 바로 뒤에 붙은 묶음만 센다('S-T23 ① … ③ …'의 ③은 세지 않는다). js·ts·mjs 시험만 읽는다(파이썬·Lua·k6 스크립트는 읽지 않는다).
- ASVS 태그는 그 행의 코드 영역 안 시험 파일의 것만 센다. 영역은 구현 위치 칸이 가리키는 코드(경로의 앞 두 마디, 서비스·앱 이름)이고, 가리키는 것이 없으면 ASVS 문서별 기본 영역(`tools/ci/ledger.mjs`의 `ASVS_DEFAULT_AREA`, 아직 코드가 없는 기능은 빈 목록)이다. 영역은 폴더 단위라, 같은 서비스 안의 다른 기능 시험이 같은 ID 태그를 달면 그것도 센다. `tools/ci/asvs-report.mjs`는 영역 없이 ID 단위로 센다.
- 판정 기준은 동그라미 번호로만 나눈다. 번호 없는 판정 기준 안의 여러 조건은 항목 하나로 센다.
- notes가 적은 상태가 시험 이름보다 앞선다. notes가 다른 단계·미검증인데 이름을 단 시험이 이미 있으면 위 '다시 볼 notes'에 보인다.

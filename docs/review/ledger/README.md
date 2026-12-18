# 완성 장부

`tools/ci/ledger.mjs`가 정본에서 다시 쓴다(ADR-0256 결정 2, docs/architecture.md §8.6). 손으로 고치지 않는다. 손으로 정하는 상태·등급·사유는 `docs/review/ledger-notes.md`에 쓴다. 분야마다 항목 목록은 이 폴더의 `<분야>.md`에 있다.

## 완성 판정

- 항목 4480개: 시험 시나리오(세부 단위) 2439, 시나리오가 가리키지 않는 요구사항·정책 14, ASVS 추적 표의 행 2027
- 빈칸 326, ID만 959: 완성본은 둘 다 0이다(묶음은 `node tools/ci/ledger.mjs --batch <묶음> --require`로 그 범위만 본다. `--require`는 빈칸·ID만·미검증·다른 단계를 실패로 세고, 옛 묶음은 `--allow-unverified`로 미검증·다른 단계를 통과시킨다)
- ID만의 뜻: 시나리오는 이름에 ID만 있고 그 세부 번호가 없는 시험만 있다. ASVS는 다른 곳 시험만 있는 경우도 ID만이다(같은 ID의 태그가 그 행의 코드 영역 밖 시험 파일에만 있다)
- 미검증 17(모두 사유가 있다): 완료로 세지 않고 따로 센다
- 다시 볼 notes 20: notes는 다른 단계·미검증인데 이름을 단 시험이 이미 있다

## 등급별 상태

| 등급 | 자동 시험 | ID만 | 측정 | 사람 확인 | 미검증 | 다른 단계 | 없앰 | 해당 없음 | 빈칸 | 합계 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| A | 862 | 81 | 23 | 2 | 12 | 18 | 1 | 0 | 26 | 1025 |
| B | 1930 | 878 | 30 | 3 | 5 | 62 | 1 | 245 | 299 | 3453 |
| C | 0 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 1 | 2 |
| 합계 | 2792 | 959 | 53 | 6 | 17 | 80 | 2 | 245 | 326 | 4480 |

## 분야별 상태

| 분야 | 등급 | 자동 시험 | ID만 | 측정 | 사람 확인 | 미검증 | 다른 단계 | 없앰 | 해당 없음 | 빈칸 | 합계 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| analytics | B | 22 | 124 | 0 | 0 | 0 | 0 | 1 | 29 | 21 | 197 |
| bot-defense | B | 132 | 21 | 0 | 0 | 0 | 5 | 0 | 0 | 1 | 159 |
| catalog-review | B | 79 | 18 | 0 | 0 | 0 | 0 | 0 | 16 | 3 | 116 |
| control-tower | B | 175 | 110 | 0 | 0 | 0 | 7 | 0 | 24 | 29 | 345 |
| delivery | B | 57 | 14 | 0 | 0 | 0 | 2 | 0 | 3 | 1 | 77 |
| devops | B | 126 | 0 | 2 | 0 | 1 | 0 | 0 | 0 | 8 | 137 |
| forensic-replay | B | 68 | 89 | 2 | 0 | 0 | 3 | 0 | 19 | 10 | 191 |
| frontend | B | 122 | 43 | 9 | 2 | 1 | 2 | 0 | 22 | 14 | 215 |
| identity | A | 10 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 10 |
| identity | B | 333 | 43 | 0 | 0 | 0 | 6 | 0 | 7 | 54 | 443 |
| notify | B | 45 | 124 | 0 | 0 | 0 | 0 | 0 | 21 | 33 | 223 |
| offline-gate | B | 150 | 96 | 2 | 0 | 0 | 2 | 0 | 19 | 33 | 302 |
| payment | A | 183 | 24 | 5 | 0 | 3 | 8 | 0 | 0 | 0 | 223 |
| payment | B | 60 | 0 | 0 | 0 | 0 | 29 | 0 | 0 | 0 | 89 |
| queue-admission | A | 145 | 42 | 7 | 0 | 5 | 1 | 0 | 0 | 15 | 215 |
| queue-admission | B | 37 | 15 | 0 | 0 | 0 | 3 | 0 | 2 | 2 | 59 |
| requirements | A | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 |
| requirements | B | 3 | 0 | 1 | 0 | 0 | 0 | 0 | 0 | 7 | 11 |
| requirements | C | 0 | 0 | 0 | 1 | 0 | 0 | 0 | 0 | 1 | 2 |
| search | B | 20 | 0 | 2 | 0 | 1 | 0 | 0 | 0 | 0 | 23 |
| seat-hold | A | 139 | 13 | 10 | 2 | 4 | 6 | 1 | 0 | 0 | 175 |
| seat-hold | B | 111 | 22 | 0 | 0 | 0 | 3 | 0 | 15 | 5 | 156 |
| security | B | 48 | 7 | 0 | 0 | 0 | 0 | 0 | 0 | 26 | 81 |
| settlement | A | 183 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 1 | 184 |
| settlement | B | 81 | 39 | 0 | 0 | 0 | 0 | 0 | 23 | 10 | 153 |
| streaming | B | 20 | 1 | 0 | 0 | 0 | 0 | 0 | 0 | 7 | 28 |
| support | B | 0 | 76 | 0 | 0 | 0 | 0 | 0 | 22 | 3 | 101 |
| transfer-refund | A | 198 | 2 | 1 | 0 | 0 | 3 | 0 | 0 | 10 | 214 |
| transfer-refund | B | 84 | 23 | 0 | 0 | 0 | 0 | 0 | 20 | 2 | 129 |
| v0-baseline | B | 28 | 2 | 0 | 0 | 0 | 0 | 0 | 1 | 0 | 31 |
| verification | A | 3 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 3 |
| verification | B | 120 | 4 | 12 | 1 | 2 | 0 | 0 | 0 | 30 | 169 |
| verification-tools | B | 9 | 7 | 0 | 0 | 0 | 0 | 0 | 2 | 0 | 18 |
| 합계 |  | 2792 | 959 | 53 | 6 | 17 | 80 | 2 | 245 | 326 | 4480 |

## 다시 볼 notes

| 항목 | notes 상태 | 이름을 단 시험 |
| --- | --- | --- |
| C-T43 | 다른 단계 | services/close-runner/test/close-runner.test.ts, services/core-svc/test-int/ops-event.int.test.ts… |
| I-T43 ② | 다른 단계 | services/identity-svc/test/recipient-f0511.test.ts, services/ticket-svc/test/transfer-f0511.test.ts |
| O-T43 | 다른 단계 | apps/scanner/test/fraud-lock.test.ts, services/ticket-svc/test-int/scanner-fraud-lock.int.test.ts |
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
- P-T80: services/core-svc/test/merch-refund-ops.test.ts, services/ops-svc/test/payment-tools.test.ts, services/payment-svc/test/payment-tools-raw-lookup.test.ts 외 2곳
- Q-T62 ⑤: services/queue-svc/test-int/priority-grant.int.test.ts, services/queue-svc/test/priority-grant-grpc.test.ts, services/queue-svc/test/priority-grant-http.test.ts 외 1곳
- Q-T62 ⑥: services/queue-svc/test-int/priority-grant.int.test.ts, services/queue-svc/test/priority-grant-grpc.test.ts, services/queue-svc/test/priority-grant-http.test.ts 외 1곳
- Q-T62 ⑦: services/queue-svc/test-int/priority-grant.int.test.ts, services/queue-svc/test/priority-grant-grpc.test.ts, services/queue-svc/test/priority-grant.test.ts
- Q-T64 ⑤: services/queue-svc/test/admission-cases.ts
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

- docs/features/identity.md:798: I-T51 시나리오 칸의 ①⑥이 판정 칸에 없어 세부로 세지 않는다
- docs/features/identity.md:820: I-T73 시나리오 칸의 ①이 판정 칸에 없어 세부로 세지 않는다
- docs/features/payment.md:976: P-T73 시나리오 칸의 ⑥이 판정 칸에 없어 세부로 세지 않는다
- docs/features/payment.md:977: P-T74 시나리오 칸의 ⑦이 판정 칸에 없어 세부로 세지 않는다
- docs/features/queue-admission.md:730: Q-T64 시나리오 칸의 ⑤이 판정 칸에 없어 세부로 세지 않는다
- docs/features/seat-hold.md:599: S-T30 시나리오 칸의 ①②③④이 판정 칸에 없어 세부로 세지 않는다
- docs/frontend.md:1707: FE-T29 시나리오 칸의 ①②④이 판정 칸에 없어 세부로 세지 않는다
- docs/frontend.md:1712: FE-T34 시나리오 칸의 ②이 판정 칸에 없어 세부로 세지 않는다
- docs/security/authz-matrix.md:373: AZ-T15 시나리오 칸의 ①이 판정 칸에 없어 세부로 세지 않는다
- docs/security/authz-matrix.md:377: AZ-T18 ①가 docs/security/authz-matrix.md:376에도 있어 뒤의 것은 뺀다
- docs/security/authz-matrix.md:377: AZ-T18 ②가 docs/security/authz-matrix.md:376에도 있어 뒤의 것은 뺀다
- docs/security/authz-matrix.md:377: AZ-T18 ③가 docs/security/authz-matrix.md:376에도 있어 뒤의 것은 뺀다
- docs/security/authz-matrix.md:377: AZ-T18 ④가 docs/security/authz-matrix.md:376에도 있어 뒤의 것은 뺀다
- docs/security/authz-matrix.md:377: AZ-T18 ⑤가 docs/security/authz-matrix.md:376에도 있어 뒤의 것은 뺀다
- docs/security/authz-matrix.md:377: AZ-T18 ⑥가 docs/security/authz-matrix.md:376에도 있어 뒤의 것은 뺀다
- docs/security/authz-matrix.md:377: AZ-T18 ⑦가 docs/security/authz-matrix.md:376에도 있어 뒤의 것은 뺀다
- docs/verification.md:675: V-T32 시나리오 칸의 ①이 판정 칸에 없어 세부로 세지 않는다
- docs/verification.md:682: V-T48 시나리오 칸의 ③이 판정 칸에 없어 세부로 세지 않는다

## 이 도구의 한계

- 시험이 통과했는지는 보지 않는다. 통과는 `tools/ci/trace-check.mjs`가 시험 보고서로 본다(docs/architecture.md §8.6의 대조).
- 이름만 본다. 이름에 ID와 세부 번호를 단 시험이 그 판정 기준을 실제로 검사하는지는 모른다. 그것은 ADR-0256 결정 3의 판정 기준 대조와 틀린 구현 검사의 몫이다.
- 이름은 원본의 글자로 읽는다(test·it·describe·suite·bench의 첫 인자, 템플릿의 `${…}`는 그대로). 변수로 만든 이름(`test(name, …)`)은 읽지 못한다. describe 이름도 하나의 이름으로 세므로, describe에 단 ID·세부 번호는 그 안 시험 모두의 것이 된다.
- 세부 번호는 ID 바로 뒤에 붙은 묶음만 센다('S-T23 ① … ③ …'의 ③은 세지 않는다). js·ts·mjs 시험만 읽는다(파이썬·Lua·k6 스크립트는 읽지 않는다).
- ASVS 태그는 그 행의 코드 영역 안 시험 파일의 것만 센다. 영역은 구현 위치 칸이 가리키는 코드(경로의 앞 두 마디, 서비스·앱 이름)이고, 가리키는 것이 없으면 ASVS 문서별 기본 영역(`tools/ci/ledger.mjs`의 `ASVS_DEFAULT_AREA`, 아직 코드가 없는 기능은 빈 목록)이다. 영역은 폴더 단위라, 같은 서비스 안의 다른 기능 시험이 같은 ID 태그를 달면 그것도 센다. `tools/ci/asvs-report.mjs`는 영역 없이 ID 단위로 센다.
- 판정 기준은 동그라미 번호로만 나눈다. 번호 없는 판정 기준 안의 여러 조건은 항목 하나로 센다.
- notes가 적은 상태가 시험 이름보다 앞선다. notes가 다른 단계·미검증인데 이름을 단 시험이 이미 있으면 위 '다시 볼 notes'에 보인다.

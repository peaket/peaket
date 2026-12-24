# F-06-3-notice Docker 통합 시험 실행

- 날짜: 2026-12-24
- 커밋: `201b1a15e`
- 범위: `docs/review/plans/F-06-3-notice.md`가 Docker가 없어 돌리지 못했다고 남긴 시험. 브라우저 확인이 아니다.

| 시험 | 결과 |
| --- | --- |
| core-svc `notify-partner`·`notify-maintenance`·`rls` 통합 시험 | 3파일 44개 통과 |
| ops-svc `payout-notice-flow`·`ops-alert-resolution`·`payout-approval-expiry`·`payout-expiry-unknown`·`payout-expiry-lost-response`·`payout-approval-shared` 통합 시험 | 6파일 62개 통과 |
| 경보 규칙 합성 시험 `notify.test.mjs`·`payout-expiry.test.mjs`(promtool 컨테이너) | 19개 통과 |

## 확인 못 함

- SCR-046 조정 카드의 BC-14·BC-09·BC-01 재확인, BC-11 글, BC-10 잠금. 데모 클러스터를 켜지 않아 브라우저로 보지 못했다.
- 실제 PG 환급(T4).

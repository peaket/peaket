# 완성 장부: extra-open

`tools/ci/ledger.mjs`가 정본에서 다시 쓴다. 손으로 고치지 않는다(상태·등급·사유는 `docs/review/ledger-notes.md`). 원천: `docs/features/extra-open.md`, `docs/security/asvs/extra-open.md`. 전체 개수와 이 도구의 한계는 `docs/review/ledger/README.md`에 있다.

| 등급 | 자동 시험 | ID만 | 측정 | 사람 확인 | 미검증 | 다른 단계 | 없앰 | 해당 없음 | 빈칸 | 합계 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| B | 20 | 15 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 35 |
| 합계 | 20 | 15 | 0 | 0 | 0 | 0 | 0 | 0 | 0 | 35 |

## docs/features/extra-open.md

| 항목 | 세부 | 제목 | 판정 기준 앞부분 | 상태 | 등급 | 근거 |
| --- | --- | --- | --- | --- | --- | --- |
| XO-T1 | — | 규칙에 맞는 시각과 맞지 않는 시각·회차로 등록한다. 예정이 있을 때와… | 규칙에 맞는 시각과 맞지 않는 시각·회차로 등록한다. 예정이 있을 때와 지난 뒤에 또 등록한다 §2의 답이고, 맞으면 대기열 사본·공연 상세·관제 목록·온세일… | 자동 시험 | B | 시험: services/core-svc/test/extra-open.http.test.ts |
| XO-T2 | — | 대기열에 닿지 못하게 하고 등록한 뒤 다시 누른다 | 대기열에 닿지 못하게 하고 등록한 뒤 다시 누른다 503이고, 다시 누르면 한 번만 적힌 채 닿는다 §4 | 자동 시험 | B | 시험: services/core-svc/test/extra-open.http.test.ts |
| XO-T3 | — | 파트너와 관제가 취소한다. 닿지 못할 때와 이미 열린 뒤에도 해 본다 | 파트너와 관제가 취소한다. 닿지 못할 때와 이미 열린 뒤에도 해 본다 사본에서 사라지고 파트너 알림과 감사 기록이 남는다 §2, ADR-0707 결정 2 | 자동 시험 | B | 시험: services/core-svc/test/extra-open.http.test.ts, services/ops-svc/test/audit-intake-scale-change.test.ts |
| XO-T4 | — | 실무자, 다른 파트너, 재인증하지 않은 관제가 시도한다 | 실무자, 다른 파트너, 재인증하지 않은 관제가 시도한다 403과 404이고 바뀌는 것이 없다 §6 | 자동 시험 | B | 시험: services/core-svc/test/extra-open.http.test.ts |
| XO-T5 | — | 다른 공연의 오픈과 겹치게 등록한다. 다른 공연이 추가 오픈과 겹치게… | 다른 공연의 오픈과 겹치게 등록한다. 다른 공연이 추가 오픈과 겹치게 등록한다 둘 다 막히고 가능한 시각을 준다 §2, ADR-0198 | 자동 시험 | B | 시험: services/core-svc/test/extra-open.http.test.ts |
| XO-T6 | — | 멈춤 구간의 앞뒤 경계와 안에서 리더를 돌린다. 실제 대기열… | 멈춤 구간의 앞뒤 경계와 안에서 리더를 돌린다. 실제 대기열 Redis로 진입과 입장 확정까지 해 본다 안에서는 차례가 그대로이고 불린 사람도 못 들어가며 새… | 자동 시험 | B | 시험: services/admission-ctrl/test-int/extra-open-hold.int.test.ts, services/admission-ctrl/test/extra-open-hold.test.ts |
| XO-T7 | — | 매진된 회차의 판매 상태를 구간의 앞뒤에서 판정한다 | 매진된 회차의 판매 상태를 구간의 앞뒤에서 판정한다 구간 안에서는 일시 매진이고, 좌석이 풀리면 판매 중, 정각 1분 뒤까지 없으면 매진이다 §3… | 자동 시험 | B | 시험: apps/web/src/_pages/event-detail/ui/open-notices.test.mjs, services/purchase-svc/test/core-sale-configs.test.ts 외 2곳 |
| XO-T8 | — | 구간 안팎의 대기 상태 파일과 대기 화면을 본다 | 구간 안팎의 대기 상태 파일과 대기 화면을 본다 구간 안에만 까닭과 시각이 있고 차례 임박 알림이 쉰다 §3, §5 | 자동 시험 | B | 시험: apps/web/queue-room/test/controller.test.mjs, services/queue-svc/test/plain-fifo-schedule.test.ts 외 2곳 |
| XO-T9 | — | 신청자에게 알림을 끝까지 돌린다. 늦은 신청, 놓친 하루 전, 취소와… | 신청자에게 알림을 끝까지 돌린다. 늦은 신청, 놓친 하루 전, 취소와 다시 등록도 한다 취소표 신청자에게만 한 번씩 가고, 취소하면 거둔다 ADR-0707 결정… | 자동 시험 | B | 시험: services/core-svc/test/notify-broadcast.test.ts |
| XO-T10 | — | 한 회차가 두 번 나오는 일정을 읽는 쪽에 넣는다 | 한 회차가 두 번 나오는 일정을 읽는 쪽에 넣는다 §7의 표와 같다 §7 | 자동 시험 | B | 시험: services/freeze-calendar/test/f023-calendar.test.ts, services/ops-svc/test/f025-onsale-schedule.test.ts |
| XO-T11 | — | 실제 PostgreSQL과 대기열 Redis로 등록과 취소를 함께 여러… | 실제 PostgreSQL과 대기열 Redis로 등록과 취소를 함께 여러 번 보내고, 역할마다 읽고 써 본다 예정은 하나 이하이고 두 사본이 그 결과와 같다… | 자동 시험 | B | 시험: services/core-svc/test-int/extra-open.int.test.ts |
| XO-T12 | — | 파트너 화면에서 정하고, 한쪽만 되게 하고, 취소하고 지운다 | 파트너 화면에서 정하고, 한쪽만 되게 하고, 취소하고 지운다 §5와 §4의 안내대로다 §5 | 자동 시험 | B | 시험: apps/partner/src/_pages/reserved-seats/reserved-seats.test.mjs |
| XO-T13 | — | 공연 상세와 관제 화면에서 예정을 보고 취소한다 | 공연 상세와 관제 화면에서 예정을 보고 취소한다 지난 시각은 보이지 않고 총괄 책임자만 취소한다 §5 | 자동 시험 | B | 시험: apps/console-host/src/features/event-picker/model/event-picker.test.mjs… |
| XO-T14 | — | 추가 오픈의 앞뒤에서 점검을 보고 판정한다. 첫 오픈의 판정과 수요… | 추가 오픈의 앞뒤에서 점검을 보고 판정한다. 첫 오픈의 판정과 수요 예측이 남아 있다 단계·판정 시간이 추가 오픈의 것이고, 첫 오픈의 판정과 예측을 쓰지… | 자동 시험 | B | 시험: apps/console-host/src/pages/dashboard/ui/live/entry-hold.test.mjs, services/ops-svc/test/readiness-extra-open.test.t… |

## docs/security/asvs/extra-open.md

| 항목 | 세부 | 제목 | 판정 기준 앞부분 | 상태 | 등급 | 근거 |
| --- | --- | --- | --- | --- | --- | --- |
| v5.0.0-2.1.1 | — | L1 | 데이터 항목이 기대 구조에 맞는지 확인하는 입력 검증 규칙을 문서에 정의한다. | ID만 | B | 다른 곳 시험: apps/console-host/src/pages/notices/model/notices.test.mjs, apps/console-host/src/pages/notices/ui/connected/co… |
| v5.0.0-2.1.2 | — | L2 | 여러 데이터 항목을 함께 볼 때의 논리적·문맥적 일관성을 검증하는 방법을 문서에 정의한다. | ID만 | B | 다른 곳 시험: apps/scanner/test/judge.test.ts, packages/validation/test/sale-policy.test.ts 외 21곳 (영역: 아직 코드가 없다) |
| v5.0.0-2.1.3 | — | L2 | 사용자별·시스템 전체의 업무 로직 한도와 검증 기대값을 문서화한다. | ID만 | B | 다른 곳 시험: services/core-svc/test-int/home.int.test.ts, services/core-svc/test/fan-notify-http.test.ts 외 15곳 (영역: 아직 코드가… |
| v5.0.0-2.2.2 | — | L1 | 입력 검증을 신뢰할 수 있는 서비스 계층에서 강제하고 클라이언트 검증에 의존하지 않는다. | 자동 시험 | B | 시험: services/core-svc/test-int/seatmap-import.int.test.ts, services/core-svc/test-int/seatmap-save.int.test.ts 외 5곳 |
| v5.0.0-2.2.3 | — | L2 | 관련 데이터 항목의 조합이 미리 정한 규칙에 맞는지 확인한다. | 자동 시험 | B | 시험: services/core-svc/test-int/catalog.int.test.ts, services/core-svc/test-int/production-image.int.test.ts 외 10곳 |
| v5.0.0-2.3.1 | — | L1 | 같은 사용자의 업무 흐름을 정해진 순서대로만 처리하고 단계를 건너뛰지 못하게 한다. | ID만 | B | 다른 곳 시험: services/close-runner/test/close-runner.test.ts, services/core-svc/test/notify-webhook.http.test.ts 외 43곳 (영역:… |
| v5.0.0-2.3.2 | — | L2 | 문서화된 업무 로직 한도를 구현해 악용을 막는다. | 자동 시험 | B | 시험: services/core-svc/test-int/internal-sale-config.int.test.ts, services/core-svc/test-int/production-image.int.test.ts… |
| v5.0.0-2.3.3 | — | L2 | 업무 로직 수준의 트랜잭션으로 작업이 전부 성공하거나 이전의 올바른 상태로 되돌아가게 한다. | ID만 | B | 다른 곳 시험: services/close-runner/test/close-runner.test.ts, services/core-svc/test-int/partner-inbox.int.test.ts 외 100곳… |
| v5.0.0-2.4.1 | — | L2 | 데이터 유출, 쓰레기 데이터, 할당량 소진, 레이트 리밋 위반, 서비스 거부, 비싼 자원 남용으로 이어지는 과도한 호출을 막는 자동화 방지 통제를 둔다. | ID만 | B | 다른 곳 시험: deploy/gateways/test/limits-errors.test.mjs, packages/platform/test-int/tenant-rate-limit.int.test.ts 외 51곳… |
| v5.0.0-8.1.1 | — | L1 | 인가 문서에 호출자 권한과 자원 속성에 따라 기능 수준·데이터 수준 접근을 제한하는 규칙을 정한다. | ID만 | B | 다른 곳 시험: apps/console-host/src/pages/notices/model/notice-actions.test.mjs… |
| v5.0.0-8.2.1 | — | L1 | 기능 접근을 명시적 권한이 있는 호출자로 제한한다. | 자동 시험 | B | 시험: services/core-svc/test-int/production-image-moderation.int.test.ts, services/core-svc/test-int/sale-eligibility.int… |
| v5.0.0-8.2.2 | — | L1 | 데이터 접근을 그 데이터 항목에 명시적 권한이 있는 호출자로 제한해 IDOR·BOLA를 막는다. | 자동 시험 | B | 시험: services/core-svc/test-int/fraud-appeal-notice.int.test.ts, services/core-svc/test-int/idempotency-rls.int.test.ts… |
| v5.0.0-8.3.1 | — | L1 | 인가 규칙을 신뢰할 수 있는 서비스 계층에서 강제하고 클라이언트 쪽 제어에 기대지 않는다. | 자동 시험 | B | 시험: services/core-svc/test/merch-refund-ops.test.ts, services/core-svc/test/notify-asvs.test.ts 외 3곳 |
| v5.0.0-8.4.1 | — | L2 | 다중 테넌트 애플리케이션은 테넌트 사이 통제로 호출자의 작업이 상호작용 권한이 없는 테넌트에 영향을 주지 않게 한다. | ID만 | B | 다른 곳 시험: packages/platform/test-int/tenant-rate-limit.int.test.ts, services/core-svc/test-int/f079-partner-result.int.te… |
| v5.0.0-15.3.1 | — | L1 | 데이터 객체에서 필요한 필드만 돌려준다. | ID만 | B | 다른 곳 시험: packages/config/eslint/service-security.test.mjs, services/core-svc/test/notify-webhook.http.test.ts 외 12곳… |
| v5.0.0-15.3.3 | — | L2 | 컨트롤러·액션마다 허용 필드를 제한해 대량 할당 공격을 막는다. | ID만 | B | 다른 곳 시험: packages/platform/test/request-checks.test.ts, services/core-svc/test-int/seatmap-save.int.test.ts 외 10곳 (영역:… |
| v5.0.0-15.4.2 | — | L3 | 자원 상태 확인과 그 상태에 따른 동작을 원자적으로 해서 확인 시점과 사용 시점의 경합(TOCTOU)을 막는다. | ID만 | B | 다른 곳 시험: services/admission-ctrl/test-int/batch-store.int.test.ts, services/admission-ctrl/test-int/leader-store.int.tes… |
| v5.0.0-16.2.1 | — | L2 | 로그 항목에 언제, 어디서, 누가, 무엇을 같은 조사용 메타데이터를 넣는다. | ID만 | B | 다른 곳 시험: apps/partner/src/_app/live-reason.test.mjs, apps/scanner/test/scan-flow.test.ts 외 13곳 (영역: 아직 코드가 없다) |
| v5.0.0-16.3.2 | — | L2 | 실패한 인가 시도를 기록하고, L3는 민감 데이터 접근을 포함한 모든 인가 결정을 그 데이터는 빼고 기록한다. | ID만 | B | 다른 곳 시험: packages/platform/test/scanner-auth-f055.test.ts, services/core-svc/test-int/production-image.int.test.ts 외… |
| v5.0.0-16.5.2 | — | L2 | 외부 자원 접근이 실패해도 안전하게 동작한다. | ID만 | B | 다른 곳 시험: apps/console-host/src/shared/lib/remotes/remote-loader.test.mjs, apps/scanner/test/start-outcome.test.ts 외… |
| v5.0.0-16.5.3 | — | L2 | 예외가 나도 안전하게 실패하고, 검증 오류가 있는데도 거래를 처리하는 fail-open을 막는다. | ID만 | B | 다른 곳 시험: apps/scanner/test/scan-flow.test.ts, packages/platform/test/circuit-breaker.test.ts 외 104곳 (영역: 아직 코드가 없다) |

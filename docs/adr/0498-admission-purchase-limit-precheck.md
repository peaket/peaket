# ADR-0498: 입장 확정 전 purchase-svc 1인 구매 한도 확인

- **상태**: 채택(2026-12-19, 승인된 구현 계획).
- **관련**: POL-011, `docs/api/proto/peaket/purchase/v1/quota.proto`, `services/purchase-svc/src/modules/inventory/application/check-purchase-quota.ts`, `services/purchase-svc/src/modules/inventory/inbound/quota.grpc.ts`, `services/queue-svc/src/modules/admission/adapters/grpc-purchase-quotas.ts`, `services/queue-svc/src/modules/admission/application/confirm-admission.ts`, `apps/web/queue-room/src/live/controller.ts`.
- **관련 ID**: FR-008, POL-011, SCR-008.

## 맥락

- 1인 구매 한도는 좌석 홀드의 Redis 보유 수와 판매 확정의 PostgreSQL `purchase_quota`가 강제하지만, 이미 한도를 채운 계정이 같은 회차 대기열에 다시 들어가 차례를 받고 좌석 화면까지 갈 수 있었다.
- T=0 대기열 진입은 초당 수십만 건의 가장 바쁜 길이고, 로비 참가는 초당 수천 건이라 한도 DB·서비스 조회를 더할 수 없다.
- 입장 확정은 admission-ctrl이 속도를 제한하는 경로이고 입장 자리를 잡기 전이므로, 여기서 한 번 거절하면 다른 팬의 좌석·입장 자리를 쓰지 않게 한다.

## 결정

1. **입장 확정 전에 purchase-svc 내부 gRPC로 확인한다.** queue-svc는 `PurchaseQuotaService.CheckPurchaseQuota(account_id, event_id)`를 부르고, purchase-svc는 그 회차 좌석맵 판의 `perAccountLimit`과 `purchase_quota.used`를 비교해 `exhausted`·`limit`·`used`를 답한다. 조회는 입장 자리를 잡거나 `q:adm`을 쓰기 전이다.
2. **소진이면 409 `admission-purchase-limit`이다.**(좌석 홀드의 422 `purchase-limit-exceeded`와 오류 종류를 가른다.) queue-svc는 입장 자리·`q:adm`을 만들지 않고 대기표를 소모하지 않는다. 우선 구매 입장(priorityGrantId)도 같은 확인을 거친다. 대기실은 이 응답을 최종 상태로 보고 공연 상세로 돌아갈 링크를 보인다.
3. **조회 장애는 fail-open이다.** purchase-svc 응답이 없거나 기한(500ms [가정])을 넘거나 응답 모양이 틀리면 queue-svc는 경고만 남기고 입장을 진행한다. 좌석 홀드의 Redis 한도와 판매 확정의 Hard Sale이 최종 방어선을 지킨다.
4. **권위 값은 `purchase_quota.used`다.** 확정·결제대기로 잡힌 좌석이 세어지고 취소·환불·대기 만료가 줄인다. 현재 유효한 미결제 홀드는 1인 1순번·대기열 구조상 입장 확정 전 같은 계정의 활성 세션과 겹치지 않으며, 겹치더라도 좌석 홀드가 막는다. queue-svc는 purchase DB나 Redis를 직접 읽지 않는다.
5. **설정은 queue-svc의 `PEAKET_PURCHASE_GRPC_ADDR`와 내부 gRPC 토큰이다.** 주소가 없으면 로컬·CI는 확인을 끄고, 그 밖 환경은 경고를 남기고 fail-open한다. purchase-svc는 queue-svc 호출자만 받는다.

## 결과와 한계

- 한도를 채운 계정은 대기·입장 자리·좌석 홀드를 쓰지 않고 입장 확정에서 빠진다. 공연 상세의 사전 안내와 등급별 판매 정책 한도는 후속 범위이고, 이번 정본은 입장 확정 차단과 기존 최종 방어선이다.
- purchase-svc 장애 중에는 사전 차단이 약해질 수 있지만 과매출·한도 초과 판매는 기존 Redis Luau와 PostgreSQL 조건부 UPDATE가 막는다.

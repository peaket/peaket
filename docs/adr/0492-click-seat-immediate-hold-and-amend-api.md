# ADR-0492: 좌석 클릭 즉시 홀드·해제와 기존 홀드 좌석 변경 API

- **상태**: 채택(2026-12-19, 소유자 확인).
- **관련**: POL-011, POL-012, ADR-0014, ADR-0161, ADR-0225, ADR-0254, ADR-0486, ADR-0491, `docs/features/seat-hold.md` §3, `docs/frontend.md` §3.6·§4.2.2, `docs/design/d5-screen-blueprint.md` §5.10, `services/purchase-svc/src/modules/inventory/inbound/hold-lifecycle.controller.ts`, `services/purchase-svc/src/modules/inventory/application/manage-holds.ts`, `services/purchase-svc/src/modules/inventory/adapters/hold-lifecycle-lua.ts`, `services/purchase-svc/src/modules/inventory/adapters/redis-hold-lifecycle.ts`, `apps/web/src/_pages/seats/model/booking-machine.ts`, `apps/web/src/_pages/seats/model/booking-runtime.ts`, `apps/web/src/_pages/seats/ui/SeatsLive.tsx`, `apps/web/src/_pages/seats/ui/LiveSummary.tsx`.
- **관련 ID**: FR-010, FR-042, SCR-010, SCR-011, S-T6, S-T29, S-T33, FE-T11, FE-T49.

## 맥락

- 좌석 선택은 1인 한도(최대 4매)까지 여러 좌석을 같은 홀드에 담는다. 기존에는 좌석을 모두 고른 뒤 요약의 `[좌석 홀드하기]` 버튼을 눌러야 서버 홀드가 생겼다.
- 소유자는 좌석을 클릭하면 그 자리에서 바로 홀드되고, 이미 내가 홀드한 좌석을 다시 클릭하면 바로 홀드에서 빠지며, 별도 홀드 버튼 없이 요약의 `[결제하기]`로 체크아웃에 가기를 요구했다.
- 홀드 생성 API `POST /v1/events/{eventId}/holds`는 호출마다 새 holdId를 만들고 요청한 좌석 전체를 한 번에 잡는다. 기존 홀드에 좌석을 더하거나 일부만 빼는 API가 없었고 `DELETE /v1/holds/{holdId}`는 홀드 전체를 풀었다. 좌석마다 잠시 별도 홀드를 만들면 주문·결제가 `holdId` 하나를 쓰는 계약과 맞지 않고, 해제 뒤 같은 좌석은 30초 재홀드 대기(`rel`)에 걸린다.
- 이전에 클릭 즉시 1석 홀드로 만들었을 때는 첫 클릭이 한도를 1석으로 묶고, 홀드 해제·재선택·만료·타이머·잠금 정리와 늦은 응답이 뒤섞이는 문제가 있었다.

## 결정

1. **좌석 클릭이 홀드/해제 그 자체다.** 직접 선택 공연에서 가능한 좌석 클릭은 즉시 첫 홀드(`POST /v1/events/{eventId}/holds`) 또는 기존 홀드의 좌석 변경이 된다. 내 홀드 좌석을 다시 클릭하면 그 좌석을 홀드에서 뺀다. 화면 요약의 `[좌석 홀드하기]` 버튼은 없앤다. 자동 배정 공연은 기존 희망 조건 홀드를 유지한다.
2. **다중 좌석은 같은 holdId 안에서 원자적으로 바꾼다.** 새 `PATCH /v1/holds/{holdId}/seats`가 본문 `{ add?: string[], remove?: string[] }`를 받는다. 새 Lua `HOLD_AMEND_LUA`가 모든 검사(소유·판매 정지·비트·30초 `rel`·보유 수 한도·`pin`/`ordAt`/`rem`)를 마친 뒤에만 비트맵·홀드 Hash·만료 인덱스·보유 수·`rel`·`secver`·Stream 사건·Pub/Sub 델타를 한 번에 바꾼다. 다른 홀드·주문·Saga 구조는 바꾸지 않는다.
3. **추가 좌석은 기존 홀드의 시계와 한도를 이어받는다.** 추가 좌석은 기존 홀드의 `heldAt`·`exp`·`ext`·`lim`을 복사하고 `s:{event:E}:fence`에서 새 펜싱 토큰을 받는다. 추가 클릭으로 홀드 TTL을 늘리지 않는다. 제거 좌석은 기존 해제와 같은 부수효과(30초 재홀드 대기, `RELEASED` 사건)를 낸다. 마지막 좌석까지 빠지면 기존 해제와 같은 정리로 204를 답한다. 같은 add/remove를 다시 보내면 no-op다.
4. **완료·주문·정지 상태를 보호한다.** `pin`·`ordAt`·`rem`이 붙은 홀드는 409 `hold-in-payment`로 거절하고, 판매 정지 사본 `ctl`이 켜져 있으면 423 `sale-paused`, 판매 종료 뒤 추가는 410 `sale-ended`다(제거는 허용). 변경 성공 뒤 구매 세션 상태의 `h:{holdId}` 좌석 목록을 최종 좌석으로 갱신하고, 그 기록이 실패하면 같은 PATCH를 다시 보내도록 503으로 답한다. (2026-12-22 [ADR-0512](0512-hold-seat-list-in-event-slot.md)로 바뀜: 목록을 같은 Lua가 함께 써서 따로 실패하지 않는다.)
5. **웹은 클릭을 낙관 반영하고 요청을 직렬화한다.** 예매 흐름 기계에 `amending` 상태와 확정 좌석(`heldPicks`)을 둔다. 화면 선택(`picks`)과 확정 좌석의 차이를 한 요청씩 `PATCH`(마지막 좌석 제거는 `DELETE`)로 보내고, 빠른 클릭은 최종 차이로 모은다. 실패하면 확정 좌석으로 되돌리고 지도를 되돌리며 경합·최근 해제·한도·결제 중 공지를 보인다. `[결제하기]`는 확정 `held` 상태에서만 활성하고 `amending` 중에는 비활성이다. 만료·해제·복원·세션 종료 때 세대 번호를 올려 이전 요청의 늦은 응답이 홀드를 되살리지 않게 한다.
6. **펜싱 토큰 응답은 최댓값을 쓴다.** 좌석마다 추가 시점의 토큰이 다를 수 있으므로 다시 읽기·연장·체크아웃 3분 응답은 현재 좌석 토큰의 최댓값을 돌려준다. 추가 좌석의 `HELD` 사건 `occurredAtMs`는 기존 홀드의 `heldAt`과 같게 실어 원장 `held_at`·다시 만들기·주문 홀드 확인의 같은 `heldAt` 조건을 지킨다.

## 결과

- `POST /v1/events/{eventId}/holds`는 첫 클릭 한 번, 이후 클릭은 `PATCH /v1/holds/{holdId}/seats`, 마지막 좌석 제거·전체 취소는 `DELETE /v1/holds/{holdId}`가 된다. 계약 생성물(`contracts`·`api-client`)과 게이트웨이 라우트 생성물을 함께 갱신한다.
- purchase-svc Lua 통합 시험은 실제 Valkey에서 추가·제거·경합·재시도 no-op·pin/정지 거절·보유 수·Stream·`rel`을 검증한다. 웹 단위 시험은 클릭 즉시 홀드·직렬화·롤백·만료 중 늦은 응답 무시·저장 홀드 복원을 검증한다.
- 한계: 구매 세션 상태 `h:{holdId}` 갱신은 회차 슬롯과 다른 Redis 슬롯이라 Lua와 한 트랜잭션이 아니다. 그래서 갱신 실패 시 503으로 답하고 같은 PATCH의 no-op 성질로 재시도해 맞춘다. 그사이 사용자가 다른 좌석을 클릭하면 클라이언트는 확정 상태로 롤백한 뒤 새 차이를 다시 보낸다. (이 한계는 2026-12-22 ADR-0512로 없어졌다.)

# ADR-0506: 파트너 홈 할 일 카드의 세 칸은 core-svc가 원천 서비스 셋에 gRPC로 개수를 묻는다

- **상태**: 채택(2026-12-21, 소유자 결정 "q-1은 (나)로 진행, q-2 는 (가)").
- **관련**: [docs/review/plans/F-07-12-todo.md](../review/plans/F-07-12-todo.md), [docs/review/plans/F-07-12.md](../review/plans/F-07-12.md) §0·§8 RV-03, [docs/api/openapi.yaml](../api/openapi.yaml) `PartnerTodoSummary`, [docs/api/proto/README.md](../api/proto/README.md) §2·§3, [docs/architecture.md](../architecture.md) §3.2, [docs/features/settlement.md](../features/settlement.md) §4.4, [docs/security/asvs/catalog-review.md](../security/asvs/catalog-review.md) 8.2.2·8.2.3, ADR-0285 결정 9.
- **관련 ID**: SCR-062, F-07-12-todo.

## 맥락

- 파트너 홈(SCR-062)의 할 일 카드 넷 가운데 정산 이의 기한·미처리 이상 표시·수락 안 한 스태프 초대는 늘 '확인할 수 없음'으로 보인다. core-svc `getPartnerTodoSummary`가 세 칸을 `null`로 돌려주기 때문이다. F-07-12는 원천(payment·ticket·identity)에 잇는 길이 없어 `null`로 두었다(F-07-12 계획 RV-03).
- 서비스 사이 동기 호출의 원칙은 gRPC이고, 내부 REST는 architecture §3.2가 하나씩 적는 예외다. core-svc → payment·identity는 내부 REST가 이미 허용돼 있지만, core-svc → ticket은 gRPC만 있다.
- 이상 표시 표(ticket-svc `gate_flag`)에는 파트너 칸이 없고 회차 ID만 있다. 회차의 주인은 core-svc다.

## 결정

1. **세 원천은 모두 gRPC로 부른다.** 받는 서비스마다 `PartnerTodoQueryService`를 하나씩 둔다(`peaket.payment.v1`·`peaket.identity.v1`·`peaket.ticket.v1`). 부르는 쪽은 core-svc뿐이고 메시 부르는 쪽 목록에 세 줄을 더한다. 읽기라 멱등 키가 없고, 데드라인은 1초 [가정]이다. 응답은 개수와 가장 이른 이의 기한만 싣는다.
2. **이상 표시는 core-svc가 그 테넌트의 대상 회차 ID 목록을 넘겨 센다.** 대상은 끝난 지 30일 [가정] 안이거나 앞으로 있을 회차이고, 많아야 500개 [가정]다. 넘으면 원천을 부르지 않고 그 칸을 `null`로 둔다. `gate_flag`에 파트너 칸을 더하지 않는다.
3. **원천 하나가 실패하면 그 칸만 `null`이다.** 응답은 200이고 나머지 칸은 채운다. 화면은 지금처럼 `null`을 '확인할 수 없음'으로 그린다. 원천별 결과는 지표 `partner_todo_source_total{source,result}`로 센다.
4. **테넌트는 세션의 `tenantId`만 쓴다.** core-svc가 `promoter_id`와 회차 목록을 정해 넘기고, 원천 서비스는 받은 값 밖을 세지 않는다.

## 버린 선택

- **payment·identity는 이미 허용된 내부 HTTP로 부른다**: 메시 변경이 적지만 §3.2의 내부 REST 예외가 늘고, 한 기능 안에서 원천마다 길이 달라진다.
- **`gate_flag`에 `promoter_id`를 더한다**: 쿼리는 단순해지지만 ticket 마이그레이션·채우기·옛 행 백필이 들고, 회차 주인 판단이 두 서비스로 나뉜다.

## 결과

- 파트너 홈 할 일 카드의 세 칸이 실제 개수로 보인다. 원천이 응답하지 않을 때만 그 칸이 '확인할 수 없음'이다.
- 공개 계약(openapi)과 화면 코드는 바뀌지 않는다. proto 셋과 메시 목록, core-svc 집계가 바뀐다.
- 파트너 홈을 열 때마다 원천 gRPC 호출이 셋 생긴다. 파트너 트래픽이 작아 [가정] 캐시는 두지 않고, 지연을 운영 확인 표로 본다.
- 대상 회차가 500개를 넘는 큰 파트너는 이상 표시 칸이 '확인할 수 없음'이다. 그런 파트너가 생기면 결정 2를 다시 본다.

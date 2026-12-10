# ADR-0395: 본인확인 충돌 연결(`IDENTITY_CONFLICT`)의 값과 방향

- **상태**: 채택(추천 적용 2026-12-03)
- **맥락**: F-04-10 동결 로컬 트랙이 `inv` 표 넷과 `inv-ingest`를 만들었지만, `InvestigationRefs.identityConflicts`(identity-svc `BatchGetInvestigationRefs`)를 `records.ts`가 읽지 않아 `inv_link`의 여섯 종류 가운데 `IDENTITY_CONFLICT`만 적재에서 비었다. 정본 [docs/data.md](../data.md) '부정 예매 사후 조사의 표'는 `inv_link`의 종류만 정하고 `value`의 뜻은 정하지 않는다. 후보 묶음 규칙은 [docs/features/forensic-replay.md](../features/forensic-replay.md) §6.7.3 R1이 같은 `value`의 `inv_link` 행을 한 묶음으로 세므로, 값의 뜻이 방향에 따라 달라지면 같은 본인확인 충돌이 두 묶음으로 갈린다.
- **결정**:
  1. `inv-ingest`는 `identityConflicts` 항목마다 `inv_link` 행 하나를 만든다. `kind='IDENTITY_CONFLICT'`, `account_id`는 그 연결 값을 받은 계정(사건의 계정), `value`는 두 계정 ID를 사전순(UTF-16 코드 단위)으로 정렬해 `:`로 이은 쌍 키(`작은 ID:큰 ID`)다. `pid`와 `journey_id`는 빈 값, `source='identity'`다. 그래서 A가 본 B와 B가 본 A가 같은 `value`를 쓰고, cluster는 그 값의 행에서 두 `account_id`를 모아 강한 연결(R1)로 잇는다.
  2. 상대 계정 ID 하나만 `value`로 쓰지 않는다. 그러면 A의 행은 `value=B`, B의 행은 `value=A`가 되어 값마다 계정이 하나뿐인 두 묶음이 생기고, 두 계정은 이어지지 않는다. 쌍 키는 방향을 지워 양쪽 사건을 같은 값으로 모은다.
  3. `first_seen_at`·`last_seen_at`은 그 충돌 시도 시각(`attemptedAt`)이다. 같은 쌍이 여러 번 오면 가장 이른 `attemptedAt` 하나만 남긴다. 같은 쌍·같은 시각의 중복은 한 행으로 줄이고, `otherAccountId`가 비었거나 자기 계정과 같거나 `attemptedAt`이 유한한 밀리초가 아니면 그 항목을 쓰지 않는다. 입력 순서가 달라도 같은 행이 나온다.
  4. `journey_id`를 비우는 까닭: 본인확인 충돌은 계정과 계정 사이의 기록이지 여정의 사건이 아니다. 사건의 여정을 붙이면 같은 쌍이 여정마다 다른 행으로 갈라지고, 그 여정이 두 계정을 잇는 것처럼 보인다. `pid`도 같은 이유로 비운다.
  5. 표 DDL·정렬 키·`first_seen_at` 집계 방식은 바꾸지 않는다. 기존 정렬 키 `(event_id, kind, value, account_id, pid, journey_id)`가 재전송 중복을 이미 지우므로, 이 결정은 값·시각·빈 칸의 뜻만 정한다. `first_seen_at`이 늦게 도착한 더 이른 사건을 반영하지 못하는 문제(F-04-10 계획 §14.4 3)는 그대로 남는다.
  6. 연결 행은 그 계정의 조사 요청이나 주문 사건이 실릴 때만 만든다. 두 계정 가운데 한쪽만 그 회차에 조사 대상 사건이 있으면 그 한쪽 행만 남고 묶음은 생기지 않는다. 사건이 없는 계정의 행을 지어 내지 않는다.
- **관련**: [docs/data.md](../data.md) `inv_link`, [docs/features/forensic-replay.md](../features/forensic-replay.md) §6.7.3, [docs/streaming.md](../streaming.md) §6.4, [docs/review/plans/F-04-10.md](../review/plans/F-04-10.md) §14.4 1·§14.6, [services/inv-ingest/src/records.ts](../../services/inv-ingest/src/records.ts), [services/inv-forensics/src/cluster.ts](../../services/inv-forensics/src/cluster.ts).
- **결과**: `inv_link`의 여섯 종류가 모두 적재되고, A→B·B→A 두 사건이 같은 쌍 키로 모여 cluster의 R1 강한 연결이 된다. `IDENTITY_CONFLICT`가 시드에 없어도 단위 시험이 두 계정의 묶음을 확인한다.
- **대안과 이유**: (가) 상대 계정 ID만 쓴다 — 방향마다 값이 달라 두 계정이 이어지지 않아 쓰지 않는다. (나) `value`에 본인확인 HMAC을 쓴다 — `identity_conflict_attempt`는 연계정보·HMAC을 저장하지 않고 두 계정 ID만 둔다(docs/data.md, ADR-0171). (다) `kind='ACCOUNT'` 행을 두 개 더한다 — ACCOUNT는 계정 자신의 연결 값이라 충돌의 뜻(같은 본인확인을 다른 계정에서 시도)이 사라지고 `sharedAttributes`에도 `IDENTITY_CONFLICT`가 남지 않는다.
- **되돌림 조건**: identity-svc가 충돌 쌍에 HMAC 같은 방향 중립 값을 주게 되거나, `identity_conflict_attempt`의 보존·조회 창이 바뀌어 `attemptedAt`을 연결 시각으로 쓸 수 없게 되면 값·시각 규칙을 다시 본다.

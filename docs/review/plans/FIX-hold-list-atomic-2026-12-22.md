# 기능 계획: FIX-hold-list-atomic-2026-12-22(홀드 좌석 목록을 좌석과 한 번에 쓰기)

- **무엇**: 좌석 기록과 구매 세션의 홀드 좌석 목록이 어긋나는 결함을 생기지 않게 없앤다. 검토 기록이고 규범이 아니다. 정본은 [docs/features/seat-hold.md](../../features/seat-hold.md) §2·§3·§5·§6, [docs/data.md](../../data.md) §3 `s:{event:E}:holds:{jti}`, [ADR-0512](../../adr/0512-hold-seat-list-in-event-slot.md)다.
- **바탕**: `develop` d256dbf3e. 구현 리뷰 반영부터는 9535ad9d7, 둘째 리뷰 반영부터는 dd599db63, 마지막 확인은 1f1abebdb다(그 사이의 커밋과 겹친 파일은 `docs/api/openapi.yaml`·`docs/data.md`·`docs/observability.md` 셋이고 충돌 없이 합쳤다).
- **등급**: A(좌석 홀드 핵심 로직). 차례: 계획 → 시험 → 시험 리뷰 → 구현 → 구현 리뷰(ADR-0372·ADR-0381).
- **보안·운영**: ASVS 2.3.3 행(docs/security/asvs/seat-hold.md)을 고쳤다. 새 입구·권한·개인정보는 없다. 운영 확인은 §6이다.

> 말 풀이
> - **홀드 좌석 목록**: 구매 세션 하나가 잡은 좌석들의 목록. 다시 읽기·연장·해제·바꾸기·주문이 여기서 좌석을 찾는다.
> - **회차 슬롯**: 한 회차의 좌석 키가 모이는 Redis 칸. Lua 한 번은 한 슬롯만 다루고, 그 안의 쓰기는 중간에 끊기지 않는다.
> - **jti 슬롯**: 구매 세션 상태가 있는 칸. 세션마다 흩어져 있다.

## 1. 문제

ADR-0512 '맥락' 표의 여섯 가지다. 앞 다섯 줄은 실제 Valkey로 재현했다(이 계획의 '실패 확인', 바꾸기 뒤 목록 쓰기 실패는 [FIX-amend-503](FIX-amend-503-2026-12-22.md) §1).

## 2. 불변식(이 고침이 지킬 것)

- **I1 잡힌 좌석은 목록에 있다**: 세션이 이어지는 동안, 홀드 Hash가 `holdId` H·`psid` P·`kind` FAN이고 `pin`이 없는 좌석은 `s:{event:E}:holds:{P}`의 `h:{H}`에 있다. 홀드·자동 배정·바꾸기·해제·만료·세션 끝·다시 만들기·장애 조치·겹친 요청 뒤에도 그렇다. 목록이 더 많은 것(만료·실패 해제로 풀린 좌석)은 된다. 세션이 끝나면 목록은 60초 뒤 사라지고, 그때까지 풀리지 않은 홀드(결제 확정으로 끝난 세션의 다른 홀드, 해제가 실패한 홀드)는 만료로 풀린다. 그 목록을 읽을 세션이 없으므로 해는 없다.
- **I2 끝난 세션은 좌석을 더 잡지 않는다**: 닫기 Lua 뒤에 그 세션의 묶이지 않은 홀드 Hash가 새로 생기지 않는다(결제 접수 뒤의 묶기 Lua가 빈 좌석을 다시 잡아 `pin`으로 만드는 것은 다른 일이다). 닫기가 돌려준 홀드를 풀면 그 세션이 잡은(묶이지 않은) 좌석은 0이다. 예외 둘(전에도 같았고 만료로 풀린다): ① 회차 슬롯을 통째로 잃어 목록이 없는 동안 끝난 세션은 닫기가 돌려줄 것이 없다. 그 뒤 다시 만들기가 되살린 홀드는 만료(최대 7분)까지 남는다. ② 한 홀드의 좌석 일부만 묶였으면(주문 확인과 바꾸기가 겹친 때, §5) 해제 Lua가 홀드 전체를 `PINNED`로 거절하므로 묶이지 않은 좌석도 만료까지 남는다.
- **I3 거절이면 목록도 그대로다**: 홀드·바꾸기·해제 Lua가 `OK`가 아니면 목록의 칸과 수명이 바뀌지 않는다.

## 3. 할 일(공개 인터페이스)

### 3.1 키와 Lua

키 이름은 `seatKeys.holds(eventId, jti)` = `s:{event:E}:holds:{jti}`다. 칸은 `h:{holdId}`·`fh`·`end`(값 `1`)다.

| Lua | `KEYS`에서 바뀌는 것 | `ARGV`에서 바뀌는 것 | 검사·쓰기 | 돌려주는 값 |
| --- | --- | --- | --- | --- |
| `HOLD_LUA` | 11 `holds:{jti}`, 좌석은 12부터(n = `#KEYS` − 11) | 9 목록 만료 시각(epoch ms), 좌석은 10부터(`#ARGV` = 9 + 6n) | '쓰기 전 지킴'에 목록 키 형(hash)을 더한다. 지킴을 모두 지난 뒤 한도 앞에서 `end`가 있거나 `ARGV` 9 ≤ 지금이면 `SESSION_ENDED`(세대 확인은 다른 거절과 같이 한다). 쓰기: `HSET holds h:{holdId} <좌석 ID 쉼표 글> fh 1` 한 번, 수명은 `ARGV` 9까지(더 늦으면 둔다) | `{'OK', 토큰, heldAt, exp, 첫 홀드 '1'·'0'}`, 새 결과 `{'SESSION_ENDED'}` |
| `AUTO_HOLD_LUA` | 12 `holds:{jti}`, 좌석은 13부터 | 13 목록 만료 시각, 묶음은 14부터 | 묶음을 고른 뒤 쓰기 바로 앞에서 같은 형 검사와 `SESSION_ENDED`. 쓰기는 같다(좌석 ID의 차례는 고른 좌석의 색인 차례). 한도와 빈자리를 먼저 보므로 그 사이 끝난 세션이 422·409를 받을 수 있다. 어느 답이든 잡지 않는다 | `OK` 끝에 첫 홀드 `'1'`·`'0'`, 새 결과 `{'SESSION_ENDED'}` |
| `HOLD_AMEND_LUA` | 10 `holds:{jti}`, 좌석은 11부터(n = `#KEYS` − 10) | 8 앱이 읽은 목록 글, 좌석은 9부터(`#ARGV` = 8 + 8n) | 정지(`PAUSED`)와 키 형 검사 뒤, 좌석을 보기 전에 목록을 본다: `end` → `SESSION_ENDED`, `h:{holdId}` 없음 → `NOT_FOUND`, 글이 `ARGV` 8과 다름 → `LIST_CHANGED`. 쓰기: `h:{holdId}`를 남은 좌석 + 더한 좌석(`ARGV` 차례)으로. 남은 좌석은 지금 이 홀드가 정말 잡고 있는 것만이다(목록에만 남아 있던 좌석은 떨어진다). 바뀐 좌석이 없으면(no-op) 쓰지 않는다. 다만 목록의 좌석 수가 지금 잡고 있는 좌석 수와 다르면(이미 풀린 좌석이 목록에 남음) 목록 칸만 지금 잡은 좌석으로 고쳐 쓴다. 좌석·사건·보유 수·수명은 그대로다 | 새 결과 `{'SESSION_ENDED'}`·`{'LIST_CHANGED'}` |
| `HOLD_RELEASE_LUA` | 10 `holds:{jti}`, 좌석은 11부터(n = `#KEYS` − 10) | 7 앱이 읽은 목록 글, 좌석은 8부터(`#ARGV` = 7 + 6n) | 키 형 검사 뒤, 좌석을 보기 전에: `h:{holdId}` 없음 → `NOT_FOUND`, 글이 다름 → `LIST_CHANGED`. `end`는 보지 않는다(닫은 뒤에 푼다). 쓰기: `HDEL holds h:{holdId}` | 새 결과 `{'LIST_CHANGED'}` |
| `HELD_SEATS_LUA`(새것, `hold-lifecycle-lua.ts`, 구현 리뷰 IR-01) | 1 `epoch`, 2 `holds:{jti}` | 1 holdId | 앱이 목록에서 좌석을 찾는 읽기다(전에는 `HGET` 한 번). 첫 줄이 `#!lua flags=no-writes`. `#KEYS` ≠ 2나 `#ARGV` ≠ 1이면 `ERR PEAKET_BAD_INPUT …`. 세대 키의 `epoch` 칸이 없으면 목록을 보지 않고 `NOT_READY`, 목록 키가 hash가 아니면(없으면 통과) `PEAKET_CORRUPT_KEY {목록 키}`, `h:{holdId}`가 없으면 `NOT_FOUND`. `end`는 보지 않는다 | `{'OK', 목록 글}`·`{'NOT_FOUND'}`·`{'NOT_READY'}` |
| `HOLD_READ_LUA` | 2 `holds:{jti}`, 좌석은 3부터(n = `#KEYS` − 2) | 4 앱이 읽은 목록 글 | 세대 키 뒤, 좌석을 보기 전에: 목록 키 형(hash)이 틀리면 `PEAKET_CORRUPT_KEY`, `h:{holdId}` 없음 → `NOT_FOUND`, 글이 다름 → `LIST_CHANGED`. `end`는 보지 않는다. 쓰지 않는다 | 새 결과 `{'LIST_CHANGED'}` |
| `HOLD_EXTEND_LUA`·`HOLD_GRACE_LUA` | 3 `holds:{jti}`, 좌석은 4부터(n = `#KEYS` − 3) | 5 앱이 읽은 목록 글(`#ARGV` = 5) | 만료 인덱스의 형 검사 뒤, 좌석을 보기 전에 `HOLD_READ_LUA`와 같은 검사. 목록에는 쓰지 않는다 | 새 결과 `{'LIST_CHANGED'}` |
| `CLOSE_SESSION_HOLDS_LUA`(새것, `hold-lifecycle-lua.ts`) | 1 `holds:{jti}` | 1 표시를 남길 시간(ms, 60000) | 형이 hash가 아니면 `PEAKET_CORRUPT_KEY`. `end` 1을 쓰고 수명을 지금 + `ARGV` 1로 다시 건다(더 늦었어도 줄인다). 세대 키는 보지 않는다 | 평평한 배열: holdId, 좌석 글, holdId, 좌석 글 …(`h:` 칸이 없으면 빈 배열). 망가진 칸도 그대로 돌려주고 거르는 것은 앱이다 |
| `REBUILD_SESSION_HOLDS_LUA`(새것, `rebuild-lua.ts`) | 1 `epoch`, 2 `rebuild`, 3부터 항목마다 `holds:{jti}`(같은 키가 여러 번 와도 된다) | 1 gen, 2 keepUntil ms, 그다음 항목마다 두 칸(holdId, 좌석 글) | `REBUILD_QUOTAS_LUA`와 같은 검사(세대 키 있음 → `READY`, 판 번호 다름 → `STALE`, 지난 keepUntil, 키 형). 인자 오류는 `ERR PEAKET_SESSION_HOLDS_ARGS …`. 쓰기: 항목마다 `HSET h:{holdId} … fh 1`, 수명은 keepUntil까지 | `{'OK', 쓴 수}` |
| `END_SESSION_LUA`·`SWEEP_SESSION_LUA` | - | - | `h:` 칸을 읽지 않는다 | `{'ENDED', 회차, 여정, 계정}`, `{'ENDED', 까닭, 회차, 여정, 지금, 계정}` |
| `RECORD_HOLD_LUA` | 없앤다 | | 세션 상태의 `h:`·`fh` 칸이 없어진다. 열기·일련번호·점검 Lua가 읽기만 하던 `fh`도 읽지 않는다 | |

- `HOLD_LUA` `ARGV` 9와 `AUTO_HOLD_LUA` `ARGV` 13(목록 만료 시각)은 `^[1-9]%d*$` 꼴이고 16자리 이하인 글이어야 한다(`hold-lifecycle-lua.ts`의 시각 칸 규칙과 같다). 아니면(`NaN`·`Infinity`·`undefined`·빈 글·0·음수·소수·지수 꼴·17자리 이상) 지금 자리의 인자 오류(`ERR PEAKET_HOLD_ARGS …`·`ERR PEAKET_AUTO_ARGS …`)이고 아무것도 쓰지 않는다(구현 리뷰 IR-06. `tonumber`는 `nan`·`inf`를 수로 받아 수명 없는 목록이나 쓰다 만 상태를 남긴다. 너무 큰 정수도 비트를 쓴 뒤 수명 걸기에서 오류가 난다). 메모리 구현은 1 이상의 안전한 정수가 아니면 같은 이름의 오류를 던진다.
- 만료·묶기·실패 해제·주문 확인·주문 표시·정지 옮기기·되돌리기 Lua는 바꾸지 않는다.
- 목록에 있는 좌석 ID의 차례는 뜻이 없다. 직접 선택·바꾸기·다시 만들기는 좌석 ID 차례, 자동 배정은 좌석 색인 차례다.
- 키 종류 `holds`를 `SeatKeyKind`에 더한다(망가진 키 로그).

### 3.2 형과 포트

- `HoldInput`·`AutoHoldInput`에 `sessionKeepUntilMs: number`(목록 키 수명 = 세션 최대 체류 + `SESSION_KEY_GRACE_MS`)를 더한다. `HoldResult`·`AutoHoldResult`의 `OK`에 `firstInSession: boolean`, 새 결과 `{ kind: 'SESSION_ENDED' }`.
- `HoldLifecycle`(운영 `RedisHoldLifecycle`)에 셋을 더한다. 회차 ID·세션 ID·holdId가 `KEY_PART` 모양이 아니면 부르지 않고 `RangeError`다.
  - `heldSeats(eventId, purchaseSessionId, holdId, o?): Promise<HeldSeatsResult>`: `HELD_SEATS_LUA` 한 번. `HeldSeatsResult` = `{ kind: 'OK'; seatIds: string[] }`(적힌 차례) · `{ kind: 'NOT_FOUND' }` · `{ kind: 'NOT_READY' }`. 칸이 망가졌으면 `Error`(`heldSeatIdsOf`), Lua가 모르는 값을 돌려줘도 `Error`. (처음에는 `string[] | null`이라 '없음'과 '모름'을 가르지 못했다, 구현 리뷰 IR-01.)
  - `sessionHolds(eventId, purchaseSessionId, o?): Promise<SessionHoldEntry[]>`: 그 세션의 홀드 전부. 망가진 칸은 건너뛴다.
  - `closeSession(eventId, purchaseSessionId, o?): Promise<SessionHoldEntry[]>`: 닫기 Lua 한 번. 망가진 칸은 `sessionHolds`처럼 건너뛴다(칸 하나 때문에 다른 홀드가 남지 않게).
- `HoldTarget.seats`는 목록에서 읽은 차례 그대로다. `read`·`extend`·`grace`·`amend`·`release`는 그 좌석 ID를 쉼표로 이어 '앱이 읽은 목록 글'로 넘긴다. `HoldReadResult`·`HoldExtendResult`·`HoldGraceResult`·`HoldReleaseResult`에 `{ kind: 'LIST_CHANGED' }`, `HoldAmendResult`에 `{ kind: 'LIST_CHANGED' }`·`{ kind: 'SESSION_ENDED' }`.
- `PurchaseSessionStore`에서 `recordHold`를, 포트에서 `SessionHoldLists`·`SessionHolds`·`SESSION_HOLDS`를, 도메인에서 `assertHoldRecord`·`SESSION_RECORD_CAP_MS`를 없앤다. `EndedSession`은 `{ eventId, journeyId, accountId? }`, `SweepSessionResult`의 `ENDED`도 `holds` 없이 `accountId?`다(계정 칸이 있으면 늘 싣는다).
- `RebuildFinishInput`에 `sessionHolds: readonly { purchaseSessionId: string; holdId: string; seatIds: readonly string[] }[]`를 더하고, 도메인 함수 `sessionHoldsOf(seats)`가 만든다: 되살린 팬 홀드(`mode` HELD·`kind` FAN)와 판매 좌석(`mode` SOLD) 가운데 구매 세션 ID·holdId가 `KEY_PART`인 좌석을 (세션, holdId)로 묶고 좌석 ID는 오름차순이다. 한 홀드의 좌석이 일부는 판매, 일부는 홀드여도 하나로 묶는다. 우선 구매 보류(`kind` PRIORITY)와 구매 세션 ID가 빈 판매 좌석은 뺀다. 우선 구매로 산 판매 좌석은 홀드 종류가 남지 않아 가르지 못하고 함께 들어간다(묶여 있어 조회만 된다). (처음에는 판매 좌석을 모두 뺐는데, 결제 승인을 기다리는 동안 조회와 주문 확인이 묶인 홀드를 없다고 답했다, 구현 리뷰 IR-12.) 좌석이 10개를 넘는 홀드(원장이 어긋난 것)는 뺀다: 아래 모양 검사에 걸려 회차 전체가 열리지 않는 일을 막는다(구현에서 정함, 그 홀드는 만료로 풀린다). `finish`는 회차 목록 → 보유 수 → 홀드 목록(200개씩) → 끝내기 차례로 부르고 어느 Lua든 `READY`·`STALE`이면 멈춘다. 목록 Lua는 키를 지우지 않고 자기가 되살리는 `h:{holdId}` 칸만 쓴다. 같은 칸에 앞 시도의 낡은 글이 있으면 덮고, 다른 칸은 그대로 둔다(200개 경계에 걸친 세션의 앞 홀드와, 다시 만드는 사이 닫힌 세션의 `end`가 남아야 한다). `assertRebuildFinish`는 세션 ID·holdId가 `KEY_PART`이고 좌석이 1~10개인지도 본다(`RangeError`).
- 플랫폼 구간 이름 `hold.session_record`를 없앤다(`packages/platform/src/hot-path.ts`, docs/observability.md §8).

### 3.3 쓰임새

- **`HoldSeats`**: 홀드 뒤에 따로 부르는 것이 없다. `sessionKeepUntilMs`는 세션의 `maxStayUntilMs` + 60초이고, 그 값이 없는 시험 대역이면 `keepUntilMs`와 같다. 운영의 `StoredPurchaseSessions`는 늘 준다: 인증 훅은 이미 싣고, 싣지 않던 `get`에도 `maxStayUntilMs`를 더한다(`PurchaseSessionInfo`에 선택 칸을 둔다). `OK`면 시도 기록 `HELD`에 `firstHeldInSession`(참·거짓)을 싣고 참일 때 퍼널 `first_hold`를 한 번 센다. `SESSION_ENDED`면 시도 기록 `ERROR` 하나를 남기고 `SESSION_NOT_FOUND`(401)다. 재생은 지금처럼 시도 기록·퍼널이 없다. 생성자에서 `SESSION_HOLDS` 인자가 빠진다(뒤 인자들이 하나씩 앞으로 온다. 서비스 로거 인자는 이 클래스가 더 쓰지 않으므로 함께 뺀다).
- **`ManageHolds`**: `sessions`는 `read`·`extendSession`만 쓴다. 목록은 `lifecycle.heldSeats(session.eventId, …)`로 읽고, `NOT_READY`면 `HoldError` `NOT_READY`(503), `NOT_FOUND`면 `HOLD_NOT_FOUND`(404)다(어느 쪽이든 홀드 Lua와 세션 시한 늘리기를 부르지 않는다). 다시 읽기·연장·결제 화면 진입·바꾸기·해제가 `LIST_CHANGED`면 목록부터 다시 읽어 부르고, 세 번째도 `LIST_CHANGED`면 `STORE_UNAVAILABLE`(503)이다(부를 때마다 요청의 남은 시간을 다시 본다). 결제 화면 진입은 세션 시한을 처음 한 번만 늘리고 되풀이하지 않는다. 바꾸기의 `SESSION_ENDED`는 `SESSION_NOT_FOUND`(401)다. 바꾸기·연장은 뒤에 따로 쓰지 않는다. 해제 뒤의 `forgetHold`도 없다.
  - 새 메서드 `closeSession(e: { eventId, sessionId, accountId?, reason? }): Promise<void>`: 목록을 닫고, `reason`과 `accountId`가 있으면 돌려받은 홀드를 푼다(푸는 메서드는 안에서만 쓴다: 목록을 닫거나 읽지 않고 푸는 길을 밖에 두지 않는다). 던지지 않는다(닫기 실패는 경고 한 줄: 회차 ID와 오류 이름만).
  - `releaseSession`(예매 제한 403)은 `lifecycle.sessionHolds`로 읽고 닫지 않는다. 읽은 뒤 바꾸기가 끼어들어 해제가 `LIST_CHANGED`면 다른 해제 실패처럼 그 홀드만 만료에 맡긴다(다시 부르지 않고, 던지지 않고, 경고도 남기지 않고, 나머지 홀드는 이어서 푼다).
- **`EndPurchaseSession.recordEnded`**: 까닭과 상관없이 `releaseHolds?.closeSession(…)`을 먼저 부르고(LEFT·IDLE·MAX_STAY만 `reason`을 넘긴다) 그다음 `SESSION_ENDED` 사건을 더한다. 받는 값에서 `holds`가 빠진다. `releaseHolds`의 형은 `Pick<ManageHolds, 'closeSession'>`이다.
- **`POST /v1/orders`의 받는 층**(`booking/inbound/orders.controller.ts` `create`): 홀드 경로처럼 쓰임새가 던진 오류를 `sanitizedStoreError`로 바꿔 던진다. 망가진 목록 키의 오류 글에 구매 세션 ID가 든 키 이름이 있어 500의 정규 로그에 남기 때문이다(구현 리뷰 IR-11, ASVS 16.2.5). `RedisOrderHolds`가 던지는 글은 그대로다.
- **`RedisOrderHolds.check`**: 목록을 `RedisHoldLifecycle.heldSeats`와 같은 읽기(`HELD_SEATS_LUA`)로 읽고 `NOT_READY`면 `STORE_UNAVAILABLE`이다(좌석맵 판을 보기 전). 나머지는 같다. 우선 구매 보류는 목록을 읽지 않는다. `MemoryOrderHolds`는 `MemorySeatStore`의 목록을 읽고 `sessions` 의존이 빠진다. 목록에서 찾기 전에 그 회차의 세대 키를 보고 없으면 `STORE_UNAVAILABLE`이다.
- **메모리 구현**: `MemorySeatEvent.sessionHolds: Map<string, { holds: Map<string, string[]>; first: boolean; ended: boolean }>`(키는 구매 세션 ID)를 두고 `hold`·`holdAuto`·`finish`가 Lua와 같은 결과를 낸다. 수명은 `expireAt`에 키 이름으로 적는다. `MemoryPurchaseSessionStore`에서 홀드 목록(`recordHold`·`heldSeats`·`sessionHolds`·`forgetHold`·`holdsOf`)을 없앤다. 시험용 `endSession`은 둔다. 자동 배정의 같은 키·다른 조건은 지금 메모리 구현만 오류를 던지는데(실제 Lua는 `IDEM_REUSED`), 함께 고쳐 둘을 같게 한다.

### 3.4 측정 도구

`loadtest/poc/bench/src/seat-contract.mjs`(키 이름과 홀드 호출), 그것을 부르는 `loadtest/poc/bench/src/seat-shard.mjs`(`sessionKeepUntilMs`를 넘긴다. 빠지면 모든 홀드가 거절되는 빠른 길의 시간을 홀드 시간으로 잰다), `loadtest/micro/lua-compare.mjs`(바뀐 Lua의 호출, 홀드·자동 배정·바꾸기 시나리오 더하기)를 새 `KEYS`·`ARGV`에 맞춘다. `lua-compare.mjs`에는 시험이 없으므로 구현 담당이 한 번 돌려 확인한다.

## 4. 시험 목록

이름은 `FR-010 HL-NN ① …` 꼴이다(앞의 ID는 그 시험이 보는 요구사항이면 S-T·NFR이어도 된다).

| ID | 볼 것 | 자리 |
| --- | --- | --- |
| HL-01 | 홀드(직접·자동)가 좌석과 목록을 함께 쓴다. 201 뒤 다시 읽기·바꾸기·연장·해제·주문 확인이 모두 된다. 목록 칸·첫 홀드 표시·수명(최대 체류 + 60초), 세션 상태에 `h:`·`fh`가 없다 | 통합 |
| HL-02 | 응답만 잃은 홀드(Lua는 돌고 앱은 일시 장애를 봄): 503이고, 같은 키는 처음 201을 그대로 주며 그 홀드로 모든 동작이 된다. 응답만 잃은 바꾸기: 다시 읽기가 바뀐 좌석을 답하고 같은 PATCH는 좌석 사건·보유 수를 바꾸지 않는다 | 통합 |
| HL-03 | 세션 끝(I2): 닫은 뒤 홀드·자동 배정·바꾸기는 `SESSION_ENDED`이고 아무것도 쓰지 않는다. 홀드 여럿과 닫기를 겹쳐 되풀이해도 돌려받은 홀드를 풀면 남는 좌석·보유 수가 0이다. LEFT·IDLE·MAX_STAY는 풀고 COMPLETED는 닫기만 한다. 닫기를 두 번 불러도 된다 | 통합·단위 |
| HL-04 | 겹친 바꾸기·해제(I1): 목록을 읽은 뒤 다른 바꾸기가 끼어들면 `LIST_CHANGED`이고 다시 읽어 맞는 결과가 된다. 조회·연장·결제 화면 진입에 끼어들어도 404가 아니라 지금 좌석으로 답하고, 연장은 지금 좌석 모두의 만료를 같게 늘린다. 세 번 내리 끼어들면 503이고 좌석과 목록이 같다. 겹친 해제가 좌석을 남기지 않는다 | 통합·단위 |
| HL-05 | 거절이면 목록도 그대로(I3): 홀드·자동 배정·바꾸기·해제의 거절 결과마다 목록 칸·수명 | 계약(메모리·Redis)·통합 |
| HL-06 | 다시 만들기가 목록을 되살린다: 원장 홀드·묶인 주문의 홀드, 바꾼 뒤의 좌석, 한 세션의 홀드 여럿, 한 홀드의 좌석이 좌석 묶음 경계에 걸침, 결제 승인을 기다리는 주문의 홀드도 되살려 조회(시간 멈춤)·연장과 바꾸기와 해제(409)·주문 확인이 유실 전과 같음(IR-12. 다만 홀드 사건이 원장에 적재되기 전에 잃었거나, 처음 만료(7분)가 지나 연장·결제 화면 진입으로 늘린 시간만 남았을 때 잃었으면 주문 확인만 `NOT_FOUND`다: 다시 만들기가 원장의 처음 만료(없으면 '지금')를 쓰고 주문 확인 Lua는 묶임을 보지 않는다. 전부터 그랬다), 우선 구매 보류는 쓰지 않음, 판 번호가 다르면 쓰지 않음 | 계약·통합 |
| HL-07 | 무작위 차례(홀드·자동·바꾸기·해제·만료·세션 끝·재생을 섞음)의 걸음마다 I1·I2. 좌석 모델 기반 시험(`test-int/seat-model`)의 걸음마다 I1(장애 조치·전체 유실·다시 만들기 포함) | 통합 |
| HL-08 | 어댑터가 넘기는 `KEYS`·`ARGV`와 결과 해석(새 결과 포함), 목록 만료 시각이 양의 10진 정수 글이 아니면 인자 오류이고 아무것도 쓰지 않음(IR-06), 목록 키 형이 틀리면 `PEAKET_CORRUPT_KEY`이고 아무것도 쓰지 않음, 키가 모두 한 슬롯(클러스터 모드) | 단위·통합 |
| HL-09 | `HoldSeats`: 첫 홀드 표시와 퍼널, `SESSION_ENDED`의 401과 시도 기록, 홀드 뒤 저장소를 더 부르지 않음, 목록 수명 값 | 단위 |
| HL-11 | 회차 슬롯의 키를 모두 잃고 다시 만들기 전(구현 리뷰 IR-01): 살아 있는 홀드의 조회·연장·결제 화면 진입·바꾸기·해제는 `NOT_READY`(503), 주문 확인은 `STORE_UNAVAILABLE`이고 `NOT_FOUND`가 아니다. 다시 만든 뒤에는 같은 요청이 되고, 정말 없는 holdId는 세대 키가 있으면 `NOT_FOUND`다. 목록을 다시 읽을 때(`LIST_CHANGED` 뒤)도 같다 | 통합·단위 |
| HL-12 | 주문 생성에서 좌석 Redis의 키가 망가졌을 때(구현 리뷰 IR-11): 500이고, 로그와 응답에 구매 세션 ID·키 이름이 없이 코드와 키 종류만 있다. 다른 오류는 그대로 지나간다 | 단위(HTTP) |
| HL-10 | `ManageHolds`·`EndPurchaseSession`·`SessionSweeper`: 목록을 회차로 읽음, 바꾸기·연장 뒤 따로 쓰지 않음, 닫기의 차례(닫기 → 풀기 → 사건)와 실패 | 단위 |

옛 자리(세션 상태의 `h:`·`fh`, `recordHold`)를 보는 시험은 새 정본에 맞게 고치거나 없앤다. `test-int/amend-session-record.int.test.ts`는 '좌석과 목록이 어긋난다'를 단언하므로 HL-02·HL-04로 바꾼다. 없앤 시험이 지키던 단언(예: 시도 기록의 다른 칸이 바뀌지 않음, 로그에 세션 ID·키 이름이 없음)은 새 시험이 이어받는다.

## 5. 남는 일

- **화면 줄이기**: 5xx 뒤 조회가 사실을 답하므로, 화면의 다시 보내기·기억하기(ADR-0511)는 '한 번 다시 보내고, 안 되면 조회해서 맞추기'로 줄일 수 있다. 다른 세션이 만들던 '좌석 바꾸기 자동 동기화'(5·15·30초 다시 보내기)는 이 고침 때문에 소유자가 보류로 정했고(2026-12-22), 이 고침이 `develop`에 들어간 뒤 줄여서 다시 한다. `apps/web`은 이 고침에서 건드리지 않는다. 지금 화면 코드는 새 서버에서도 맞다: 같은 PATCH는 no-op이다. `amend-503.test.mjs`의 가짜 서버(좌석과 목록을 따로 듦)는 이제 없는 서버를 흉내 내므로 동작은 그때 고친다. 이 고침에서는 지운 시험(`amend-session-record.int.test.ts`)을 짝으로 가리키는 주석 두 곳만 바로잡는다.
- **첫 홀드의 5xx**: 화면이 5xx로 끝난 첫 홀드를 잊고 다른 좌석을 새 키로 보내면, 응답만 잃은 홀드가 만료까지 남는다. 화면 몫이다.
- **일부만 남은 홀드의 바꾸기 본문**: 홀드의 좌석 일부가 이미 풀렸으면(주문 확인과 바꾸기가 겹친 뒤 결제가 실패한 때) 바꾸기의 200 본문에 그 좌석이 들어갈 수 있다. 본문은 앱이 읽은 목록에서 셈하기 때문이다. 목록과 다시 읽기는 맞다.
- **전부터 있던 것**: 결제 화면 진입에서 세션 시한을 늘린 뒤 홀드의 3분 늘리기가 503이면 세션 시한만 는다(세션당 한 번이라 다시 늘지 않는다). 자동 배정이 좌석을 잡은 직후 좌석맵 판이 바뀌면 답을 만들지 못해 503이고 재생도 같다. 자동 배정에 맞는 자리가 없으면 같은 후보 쪽을 32번 되풀이해 부른다(IR-02). 판매 설정을 읽지 못하면(core-svc 장애, 사본 수명도 지남) 새 홀드는 503인데 조회·연장·해제·바꾸기·주문 확인은 500이다(IR-08). 홀드·자동 배정 Lua의 좌석 키 만료 시각 `keepUntil`(`ARGV` 7)에도 IR-06과 같은 구멍이 있다: `NaN`·`Infinity`·`1e20`이면 비트를 켠 뒤 오류로 끝난다. 회차 설정이 안전한 정수로만 주므로 지금 조립에서는 오지 않는다.
- **주문 확인과 바꾸기가 겹친 홀드(전부터, IR-03)**: 주문 생성이 홀드를 확인한 직후 같은 세션의 바꾸기가 끼어들면 주문의 좌석과 홀드의 좌석이 달라진다. 오버셀이나 잘못된 청구는 없고 남은 좌석은 만료로 풀린다. ① 뒤에 더한 좌석은 주문에 들지 않고, 주문 좌석이 묶이면 홀드 전체의 해제가 409라 만료까지 놓지 못한다(세션이 끝나도 같다). ② 그 주문의 결제가 실패하면 묶였던 좌석만 풀리고 뒤에 더한 좌석은 잡혀 있는데, 목록에는 풀린 좌석도 남아 조회·연장·주문 확인이 404다(다음 바꾸기가 목록을 바로잡을 때까지). ③ 그 풀린 좌석은 목록에 있으므로 판매 종료 뒤에도 바꾸기로 다시 잡을 수 있다. ④ 목록의 좌석 수로 한도를 먼저 보므로 실제로는 한도 안인 더하기가 422일 수 있다. 두 탭에서 거의 함께 눌러야 하는 드문 차례다.

## 6. 운영 확인

| 확인할 동작 | 사건·필드 | SLI | 대시보드 패널 | 경보 | 배포 뒤 확인 |
| --- | --- | --- | --- | --- | --- |
| 201을 받은 홀드를 바로 쓸 수 있다 | `GET /v1/holds/{holdId}`·`PATCH …/seats`·`POST /v1/orders`의 404 수(정규 로그 줄 `route`·`status`) | 홀드 성공률(NFR-003) | 구매 경로 상태 코드 | 새로 두지 않는다 | 홀드 201 뒤 7분 안의 404가 만료·해제한 것뿐인지 표본으로 본다 |
| 홀드 Lua가 느려지지 않는다 | `seat_lua_seconds`가 아니라 Valkey `latency-tracking`(seat-hold §8 S-T27) | 스크립트 p99 0.3ms [가정] | 좌석 샤드 | 있던 것 | 배포 앞뒤를 견준다(만들 때의 값은 '속도') |

## 실패 확인

시험 담당 둘(2026-12-22). 제품 코드는 고치지 않은 `d256dbf3e`에 시험 변경만 얹어 돌렸다.

### 쓰임새와 구매 세션(HL-03·HL-04 단위, HL-09, HL-10)

| 명령(`services/purchase-svc`에서) | 시험 수 | 실패 | 실패 까닭 |
| --- | --- | --- | --- |
| `corepack pnpm exec vitest run test/<파일>`(단위 16파일) | 560 | 182 | 목록을 옛 자리에서 읽고 쓴다(`manage-holds` 91, `order-holds-memory` 11), 시도 기록·퍼널의 첫 홀드 표시와 `sessionKeepUntilMs`·`SESSION_ENDED`가 없다(`first-hold-in-session` 10, `hold-seats` 4, `funnel-stages` 1, `hold-attempts-avro` 1), 세션 끝에 목록을 닫지 않는다(`end-purchase-session` 8, `session-sweeper` 4, `purchase-session-leave-http` 2), 끝난 세션의 결과에 `accountId`가 없고 `get`이 최대 체류를 싣지 않는다(`purchase-session` 11), 키 종류 `holds`가 없다(`seat-signals` 1). `hold-seats`의 23개는 좌석 저장소 쪽 계약 사례, 15개는 생성자 인자 차례다 |
| `corepack pnpm exec vitest run --config vitest.integration.config.mjs --maxWorkers=1 test-int/<파일>`(3파일, 실제 Valkey) | 154 | 14 | 세션 상태 Hash에 `h:`·`fh`가 생긴다, 끝내기·점검 결과에 계정이 없다(`purchase-session` 13), 회차 슬롯에 목록이 없다(`session-sweeper` 1) |

- 새 동작의 증거로 세지 않은 실패: 생성자 인자 차례 15개, 새 칸이 없어 난 `TypeError` 12개.
- 지금도 통과하는 새 시험·고친 시험 다섯: HL-09 ⑦(이 파일의 조립은 옛 기록 부품을 잇지 않는다. 서비스 조립으로 보는 ⑭는 실패한다), HL-10 ⑭·⑳(지나치게 닫는 것을 막는 시험이다), `BAT028_resolve는…`(최대 체류와 세션 TTL이 뒤바뀌는 것을 막는다), `ST26_ 미루지 않은 결과…`(`SESSION_ENDED`를 503 지표로 세는 것을 막는다).
- 저장소 밖 사본의 버릴 구현으로 맞는 구현은 통과하고 틀린 구현 31가지는 모두 잡히는 것을 보았다. 위 수는 시험 리뷰의 지적(TR-1~TR-10)과 다시 읽기·연장·결제 화면 진입까지 넓힌 목록 견주기를 반영한 뒤의 값이다.

### 좌석 저장소와 Lua(HL-01~08)

| 명령 | 시험 수 | 실패 | 실패 까닭 |
| --- | --- | --- | --- |
| `corepack pnpm exec vitest run test/<파일>`(단위, `services/purchase-svc`에서) | 374 | 56 | 홀드가 목록을 함께 쓰지 않는다(공용 계약의 메모리 몫 23, `rebuild-memory` 4), 어댑터가 목록 키와 새 값을 넘기지 않고 새 결과를 모른다(`redis-seat-store` 22), 다시 만들기 입력에 홀드 목록이 없다(`seat-rebuilder` 5), 지난 목록 만료 시각을 받아들인다(`seat-epoch-bump` 2) |
| `corepack pnpm exec vitest run --config vitest.integration.config.mjs --maxWorkers=1 test-int/<파일>`(실제 Valkey 8.1, `services/purchase-svc`에서) | 740 | 174 | 새 파일 `hold-list` 94개 모두, `seat-store` 27, `seat-model` 25(걸음마다 보는 I1 위반), `order-holds` 20(새 자리의 목록을 읽지 않는다), `seat-rebuild` 6, `hold-lifecycle` 2 |
| `node --test loadtest/test/poc-seat.test.mjs`(뿌리에서) | 40 | 2 | 측정 도구와 운영 저장소의 11번째 키가 다르다, `seat-shard.mjs`가 `sessionKeepUntilMs`를 넘기지 않는다 |

- 지금도 통과하는 새 시험: `ST24_① HL-05 같은 키·같은 좌석의 재생은 …끝난 세션…보다 먼저다`(재생은 지금도 모든 검사보다 앞이다. 끝난 세션 검사를 재생 앞에 두면 실패한다), `POL009_ 만료는 …`(구현 뒤부터 뜻이 있다).
- 저장소 밖 버릴 구현에서 바뀐 파일이 모두 통과했고, 틀린 구현 80가지 남짓(처음 45, 리뷰 반영 30, no-op 규칙 3, 마지막 지적의 둘과 메모리 쪽 짝)이 모두 잡혔다.

**지금 코드에서 실제 Valkey 8.1로 본 값**

| 상황 | 본 것 |
| --- | --- |
| 첫 홀드 뒤 목록 쓰기가 실패 | 201(A01·A02) 뒤 조회·연장·바꾸기·해제가 모두 404, 주문 확인도 `NOT_FOUND`. 같은 키의 재생도 채우지 않는다. 나가기 뒤에도 두 좌석이 잡혀 있다 |
| 바꾸기 둘(A02 더하기, A03 더하기)이 겹침 | 둘 다 200. 잡힌 좌석 A01·A02·A03, 목록 A01·A02. 해제 뒤 A03이 남는다. 두 연결로 그냥 함께 보내도 100번 가운데 100번 |
| 해제나 '마지막 좌석 빼기'에 더하기가 끼어듦 | 204인데 더한 좌석이 남고 목록이 없다. 그 뒤 해제는 404 |
| 조회·연장·결제 화면 진입에 빼기가 끼어듦 | 셋 다 404. 홀드는 살아 있어 바로 다시 조회하면 200 |
| 연장·결제 화면 진입에 더하기가 끼어듦 | 앞 좌석만 +180초, 더한 좌석은 +0초라 먼저 풀린다. 연장은 옛 좌석으로 목록을 덮어써 더한 좌석이 목록에서도 사라진다 |
| 나가기가 끝난 뒤 닿은 홀드 | `OK`로 잡히고 목록에는 없다 |

### 구현 리뷰를 재현하는 시험(HL-11, HL-08 ⑳~㉖)

시험 담당 둘(2026-12-22~23). `develop` 9535ad9d7에 구현이 들어 있고 IR-01·IR-06은 고치기 전인 트리에서 돌렸다.

| 파일(`services/purchase-svc`) | 시험 수 | 실패 | 실패 까닭 |
| --- | --- | --- | --- |
| `test/manage-holds.test.ts` | 115 | 91 | 목록 읽기의 반환 모양이 바뀌어 난 `TypeError`라 증거로 세지 않는다. 저장소 밖에서 모양만 새것으로 받고 판정은 그대로인 판을 돌리면 ㉑·㉒ 12개만 실패하고, 모두 503이어야 할 곳이 404다 |
| `test/order-holds-memory.test.ts` | 21 | 2 | 세대 키와 목록이 함께 없는데 `NOT_FOUND`(기대 `STORE_UNAVAILABLE`) |
| `test/redis-seat-store.test.ts` | 42 | 3 | 목록을 `HGET`으로 읽고 옛 모양으로 답한다 |
| `test/hold-seats.test.ts`(메모리 쪽 ㉓) | 186 | 11 | 틀린 목록 만료 시각을 받아들인다 |
| `test-int/hold-list.int.test.ts` | 111 | 18 | 슬롯을 잃은 뒤의 조회·연장·결제 화면 진입·바꾸기·해제가 `HOLD_NOT_FOUND`, 주문 확인이 `NOT_FOUND`다 |
| `test-int/order-holds.int.test.ts` | 55 | 2 | 같음 |
| `test-int/seat-rebuild.int.test.ts` | 39 | 2 | 같음(유실 → 다시 만들기 → 같은 요청이 되는 한 줄기) |
| `test-int/seat-store.int.test.ts` | 167 | 10 | 실제 Valkey: `NaN`·소수·`1e16`은 `OK`로 잡고, `Infinity`·`1e20`·`1e21`은 비트를 쓴 뒤 오류, 0·음수는 `SESSION_ENDED` |

둘째 리뷰의 IR-11·IR-12는 `develop` dd599db63에서 돌렸다(2026-12-23).

| 파일(`services/purchase-svc`) | 시험 수 | 실패 | 실패 까닭 |
| --- | --- | --- | --- |
| `test/orders-http.test.ts` | 51 | 2 | HL-12 ① 둘: 500의 정규 로그 `err`에 `s:{event:…}:holds:<구매 세션 ID>`가 그대로 남는다 |
| `test/seat-rebuilder.test.ts`(단위)와 `test-int/seat-rebuild.int.test.ts` | 73 | 6 | HL-06 ⑯·⑰·'ST26_ 다시 만든 회차'·⑨는 판매 좌석의 목록이 없거나 섞인 홀드에 잡힌 좌석만 있다. ⑱은 유실 전의 여섯 답은 맞고, 다시 만든 뒤 다섯이 404, 주문 확인이 `NOT_FOUND`다 |

저장소 밖에 따로 만든 맞는 고침은 모두 통과했고, 틀린 고침 90가지 남짓(세대 키를 보지 않음, 목록부터 봄, 명령을 둘로 나눔, 다시 읽을 때만 404, 인자 오류를 끝난 세션으로 숨김 등)는 모두 잡혔다.

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | 52cffce2-bd85-4e26-be99-1f2c0409ec69 | claude-opus-5-6 | 2026-12-22T15:50+09:00 | 2026-12-22T16:08+09:00 |
| test | aa3637436880d843a | claude-opus-5-6 | 2026-12-22T16:08+09:00 | 2026-12-22T17:10+09:00 |
| test | a8ba97275daa7b7e1 | claude-opus-5-6 | 2026-12-22T16:08+09:00 | 2026-12-22T18:09+09:00 |
| review | af8074ed38b9e0c27 | claude-opus-5-6 | 2026-12-22T17:11+09:00 | 2026-12-22T18:07+09:00 |
| test | aa3637436880d843a | claude-opus-5-6 | 2026-12-22T18:11+09:00 | 2026-12-22T19:07+09:00 |
| review | af8074ed38b9e0c27 | claude-opus-5-6 | 2026-12-22T18:11+09:00 | 2026-12-22T19:03+09:00 |
| test | a8ba97275daa7b7e1 | claude-opus-5-6 | 2026-12-22T18:11+09:00 | 2026-12-22T19:25+09:00 |
| test | a8ba97275daa7b7e1 | claude-opus-5-6 | 2026-12-22T19:27+09:00 | 2026-12-22T19:32+09:00 |
| review | af8074ed38b9e0c27 | claude-opus-5-6 | 2026-12-22T19:07+09:00 | 2026-12-22T19:45+09:00 |
| test | aa3637436880d843a | claude-opus-5-6 | 2026-12-22T19:46+09:00 | 2026-12-22T19:48+09:00 |
| test | a8ba97275daa7b7e1 | claude-opus-5-6 | 2026-12-22T19:46+09:00 | 2026-12-22T19:50+09:00 |
| review | af8074ed38b9e0c27 | claude-opus-5-6 | 2026-12-22T19:50+09:00 | 2026-12-22T19:53+09:00 |
| impl | a0a092bfbbfd4b1ca | claude-opus-5-6 | 2026-12-22T19:53+09:00 | 2026-12-22T21:08+09:00 |
| review | a05cf5898c8b27206 | claude-opus-5-6 | 2026-12-22T21:36+09:00 | 2026-12-22T22:52+09:00 |
| plan | 52cffce2-bd85-4e26-be99-1f2c0409ec69 | claude-opus-5-6 | 2026-12-22T22:53+09:00 | 2026-12-22T23:02+09:00 |
| test | aa3637436880d843a | claude-opus-5-6 | 2026-12-22T23:03+09:00 | 2026-12-22T23:24+09:00 |
| test | a8ba97275daa7b7e1 | claude-opus-5-6 | 2026-12-22T23:03+09:00 | 2026-12-23T00:05+09:00 |
| review | af8074ed38b9e0c27 | claude-opus-5-6 | 2026-12-22T23:59+09:00 | 2026-12-23T00:48+09:00 |
| test | aa3637436880d843a | claude-opus-5-6 | 2026-12-23T00:47+09:00 | 2026-12-23T00:50+09:00 |
| test | a8ba97275daa7b7e1 | claude-opus-5-6 | 2026-12-23T00:47+09:00 | 2026-12-23T00:50+09:00 |
| review | af8074ed38b9e0c27 | claude-opus-5-6 | 2026-12-23T00:51+09:00 | 2026-12-23T00:55+09:00 |
| impl | a0a092bfbbfd4b1ca | claude-opus-5-6 | 2026-12-23T00:55+09:00 | 2026-12-23T01:28+09:00 |
| review | a05cf5898c8b27206 | claude-opus-5-6 | 2026-12-23T01:32+09:00 | 2026-12-23T02:48+09:00 |
| plan | 52cffce2-bd85-4e26-be99-1f2c0409ec69 | claude-opus-5-6 | 2026-12-23T02:48+09:00 | 2026-12-23T02:52+09:00 |
| test | aa3637436880d843a | claude-opus-5-6 | 2026-12-23T02:51+09:00 | 2026-12-23T02:56+09:00 |
| test | a8ba97275daa7b7e1 | claude-opus-5-6 | 2026-12-23T02:51+09:00 | 2026-12-23T03:17+09:00 |
| review | af8074ed38b9e0c27 | claude-opus-5-6 | 2026-12-23T02:57+09:00 | 2026-12-23T03:15+09:00 |
| review | af8074ed38b9e0c27 | claude-opus-5-6 | 2026-12-23T03:18+09:00 | 2026-12-23T03:32+09:00 |
| impl | a0a092bfbbfd4b1ca | claude-opus-5-6 | 2026-12-23T03:33+09:00 | 2026-12-23T04:22+09:00 |
| review | a05cf5898c8b27206 | claude-opus-5-6 | 2026-12-23T04:23+09:00 | 2026-12-23T04:33+09:00 |
| plan | 52cffce2-bd85-4e26-be99-1f2c0409ec69 | claude-opus-5-6 | 2026-12-23T04:33+09:00 | 2026-12-23T04:34+09:00 |

## 시험 결과

마지막 코드(둘째 리뷰의 지적까지 고친 판)에서 돌렸다(2026-12-23 04:23~05:05). 고정한 시험 파일은 바뀌지 않았다.

| 명령(`services/purchase-svc`에서, 따로 적은 것은 빼고) | 결과 |
| --- | --- |
| `vitest run`(단위 204파일) | 5,057 통과, 실패 0 |
| `vitest run --config vitest.integration.config.mjs --maxWorkers=2`(통합 99파일, 실제 Valkey 8.1·PostgreSQL 18·Kafka) | 2,520 통과, 2 건너뜀(측정 전용), 1 실패(아래) |
| `tsc --noEmit`(purchase·payment·ops·core·ticket-svc) | 오류 0 |
| ESLint(바꾼 파일) | 오류 0 |
| `node --test loadtest/test/poc-seat.test.mjs`(뿌리에서) | 40 통과 |
| contracts·api-client `gen:check` | 계약과 같음 |
| `services/payment-svc` 통합 가운데 purchase-svc 코드를 쓰는 8파일 | 409 통과, 1 건너뜀, 1 실패(아래) |
| `services/ops-svc` 통합 가운데 purchase-svc 코드를 쓰는 23파일 | 165 통과 |
| `services/bundle` 통합(서비스 넷과 합본을 운영 시작 명령으로 띄움) | 17 통과 |
| `python tools/doc-check/check_all.py` | 오류 13건. 모두 이 고침 앞부터 있던 것이다(직원 역할 값, 경로 깊이) |

- **실패 하나는 전부터 있던 것이다**: `f021-sale-pause-control.int.test.ts`의 `F021-IDLE ①`. 고치기 전 `develop`(9535ad9d7) 코드를 저장소 밖에 풀어 돌려도 같은 단언에서 실패한다. 구매 세션 정리 Lua가 유휴 시한을 세션 TTL 이상으로 올리므로, 유휴 시한만 지난 대조 세션이 끝나지 않는다.
- **payment-svc의 실패 하나도 전부터 있던 것이다**: `payment-grpc.int.test.ts`의 표 목록 시험. 시험이 적은 표 42개에 결제 운영 도구가 더한 `payment_ops_correction`이 빠져 있다. 고치기 전 코드에서도 같다.
- **드물게 흔들리는 시험 하나를 봤다**: `seat-model.int.test.ts`의 '경합 집중(스케줄러)'이 다섯 번 가운데 한 번, 마지막 단언 `rivalWins > 0`(맞수가 한 번은 이긴다)에서 실패했다. 불변식은 모두 지켜졌다. 맞수가 이기는 비율은 고치기 전 코드가 1,200판에 32번, 새 코드가 33번으로 같다. 이 고침과 상관없어 시험은 그대로 두었다.

## 속도

이 PC의 Docker Valkey 8.1에서 쟀다. 다른 세션이 함께 쓰는 PC라 절대값보다 옛 판(`develop`)과 새 판의 차이를 본다.

**좌석 잡기 한 건이 좌석 Redis를 기다리는 시간(4석, 성공, 2026-12-22 저녁)**. 전에는 홀드 Lua 뒤에 목록 기록 Lua를 따로 불러 두 번 오갔고, 이제는 한 번이다. 일회용 스크립트로 두 판을 번갈아 8,000건씩 쟀다.

| 판 | p50 | p95 | p99 |
| --- | --- | --- | --- |
| 전(왕복 두 번) | 1.112ms | 3.261ms | 8.906ms |
| 후(왕복 한 번) | 0.649ms | 1.636ms | 4.413ms |

**Lua 하나의 서버 쪽 실행 시간**: `node loadtest/micro/lua-compare.mjs --base develop --head worktree --blocks 40 --calls 100`(쪽마다 8,000번, 기록이 빠진 호출 0건). 위 네 줄은 구현 리뷰 지적까지 고친 판을 PC가 한가할 때(2026-12-23 01:29~01:40) 쟀고, 나머지는 그 뒤로 바뀌지 않은 Lua라 2026-12-22 21:12~21:35의 값이다.

| Lua | 옛 p50 → 새 p50(µs) | 옛 p99 → 새 p99(µs) | 판정(p50·p99) |
| --- | --- | --- | --- |
| 홀드 4석, 경합 409(온세일의 대부분) | 37.0 → 38.0 | 119 → 115 | 잡음 안·잡음 안 |
| 홀드 4석, 성공 | 119 → 126 | 259 → 289 | 느림·느림 |
| 자동 배정 4석 | 357 → 350 | 746 → 742 | 잡음 안·잡음 안 |
| 목록 읽기(새것, 전에는 `HGET` 한 번) | 13.0 | 57.0 | 견줄 옛 판 없음 |
| 다시 읽기 4석 | 47.0 → 50.5 | 120 → 123 | 느림·잡음 안 |
| 연장 4석 | 75.0 → 78.0 | 165 → 175 | 느림·잡음 안 |
| 결제 화면 진입 4석 | 64.0 → 67.0 | 148 → 148 | 느림·잡음 안 |
| 바꾸기(3석에 1석 더하기) | 123 → 130 | 358 → 344 | 느림·잡음 안 |
| 해제 4석 | 142 → 152 | 302 → 321 | 느림·잡음 안 |
| 세션 끝내기(홀드 1개) | 24.0 → 14.0 | 71.5 → 49.0 | 빠름·빠름 |
| 목록 닫기(홀드 1개, 새것) | 22.0 | 51.0 | 견줄 옛 판 없음 |

느려진 것은 3~10µs다. 목록 형 검사·목록 대조·목록 쓰기만큼이고, 바꾸기·연장·해제는 그 대신 따로 부르던 목록 쓰기 하나가 없어졌다.

**부하를 건 홀드 Lua(S-T27 ①과 같은 모양, 짧게)**: S-T27의 도구 `seat-shard.mjs`로 한 회차에 홀드 2,000/s(1~4석, 경합 섞음)·스냅샷 1,000/s·만료를 함께 걸고, 두 판을 번갈아 네 번씩 40~60초 쟀다(2026-12-23 01:42~02:00). 정식과 달리 노드 하나, TLS 끔이고 부하 발생기가 컨테이너 밖에서 돌았다.

| 값(엔진 쪽) | 옛 판 네 번 | 새 판 네 번 | PC 속도 차이를 뺀 비율 |
| --- | --- | --- | --- |
| 홀드 Lua p99(µs) | 201~231 | 222~249 | 1.06 |
| EVALSHA 평균(µs) | 74.8~81.6 | 79.9~88.9 | 1.035 |
| 엔진 CPU | 22.4~24.4% | 23.5~26.5% | - |

- 실행마다 PC 속도가 20%까지 달라, 두 판에 똑같이 든 스냅샷 Lua의 평균 시간으로 나눠 견줬다. 위의 하나씩 잰 값과 맞는다.
- 기준은 홀드 Lua p99 0.3ms [가정]와 샤드 엔진 CPU 50% [가정]다(S-T27, ADR-0188). 새 판은 네 번 모두 안에 있다. S-T27의 마지막 정식 값(134~272µs)에 1.06을 곱해도 가장 나쁜 값이 288µs다.
- **재지 않은 것**: S-T27의 정식 10분 부하 일곱 번(TLS·복제본·샤드 셋). 회차 다섯을 겹친 ②는 발생기가 먼저 막혀(요청 절반이 시간 초과) 값을 쓰지 않았다.

## 리뷰

### 시험 리뷰

리뷰 담당(세션 af8074ed38b9e0c27, 시험을 쓴 두 세션과 다르다)이 계획만 보고 저장소 밖에 확인용 구현을 따로 만들어 시험을 돌렸다. 맞는 구현이 막히는지와, 한 군데씩 틀린 구현이 잡히는지를 함께 보았다.

| 번호 | 무게 | 지적(놓치던 틀린 구현) | 닫은 자리 |
| --- | --- | --- | --- |
| TR-1 | 중간 | 예매 제한 해제가 `LIST_CHANGED`를 만났을 때 멈추거나 다시 부르거나 푼 것으로 셈 | `manage-holds` HL-10 ㉙ |
| TR-2 | 중간 | 목록 수명에 최대 체류 대신 세션 TTL을 씀 | `first-hold-in-session` HL-09 ⑨, `purchase-session-leave-http` HL-09 ⑭, `BAT028_resolve는…` |
| TR-3 | 낮음 | 세션 끝의 해제가 목록 차례를 바꿔 넘김 | `manage-holds` HL-10 ①, HL-03 ⑪ |
| TR-4 | 낮음 | 경고에 오류 글·holdId를 실음 | HL-10 ⑦·⑯ |
| TR-5 | 낮음 | 마지막 좌석 빼기 길에서 세 번째에 404 | HL-04 ㉖ |
| TR-6 | 낮음 | 다시 부를 때 처음 셈한 마감을 계속 씀 | HL-04 ㉗ |
| TR-7 | 낮음 | `SESSION_ENDED`를 503 지표로 셈(직접 선택) | `seat-signals` `ST26_ 미루지 않은 결과…` |
| TR-8 | 낮음 | 느린 PC에서 흔들리는 색인 점수 | `session-sweeper` HL-03 ⑱ |
| TR-9 | 낮음 | Lua까지 가지 않아도 통과하는 시험 여섯 | `manage-holds`의 부른 연산 단언 |
| TR-10 | 낮음 | 내용과 다른 파일 이름 둘 | `first-hold-in-session.test.ts`, `seat-behavior-claim-cases.ts` |
| TR-11 | 높음 | 다시 만들기의 목록 Lua가 키를 지우고 써서 경계에 걸친 홀드(I1)와 끝 표시(I2)를 잃음 | `seat-rebuild` HL-06 ⑩·⑬, `rebuild-memory` HL-06 ⑭ |
| TR-12 | 중간 | 홀드 없이 끝난 세션의 목록 키가 수명 없이 남음 | `hold-list` HL-03 ⑦ |
| TR-13 | 중간 | 바꾸기가 이미 풀린 좌석을 목록에 도로 적음 | `hold-list` HL-04 ⑦·⑧ |
| TR-14 | 중간 | 맞바꾸기가 끼어들면 살아 있는 홀드를 404로 답함 | `hold-list` HL-04 ①의 두 줄 |
| TR-15 | 중간 | 닫기가 망가진 칸에서 던짐 | `redis-seat-store` HL-08 ⑦, `hold-list` HL-08 ⑬·⑯ |
| TR-16 | 중간 | `seat-shard.mjs`가 목록 만료 시각을 넘기지 않음 | `poc-seat`의 새 시험, 계획 §3.4 |
| TR-17 | 낮음 | 준비된 회차에 목록 Lua가 씀 | `seat-rebuild` HL-06 ⑫ |
| TR-18 | 낮음 | 목록 읽기 둘이 마감을 버림 | `redis-seat-store` HL-08 ⑳ |
| TR-19 | 낮음 | 호출 마감 100ms라 바쁜 PC에서 흔들리는 통합 파일(전부터) | 다섯 파일의 연결을 5초 마감으로 |
| TR-20 | 낮음 | `SESSION_ENDED`를 503 지표로 셈(자동 배정) | `first-hold-in-session` HL-09 ⑩ |
| TR-21 | 낮음 | 바꾸기가 거절하면서 목록을 고침(I3) | `hold-list` HL-05 ⑤ |
| TR-22 | 낮음 | 다시 만들기가 앞 시도의 낡은 칸을 덮지 않음(I1) | `seat-rebuild` HL-06 ⑬, 계획 §3.2 |

- 리뷰가 계획의 모호한 점도 짚어 이렇게 정했다: 다시 읽기·연장·결제 화면 진입도 목록을 견준다(전에는 바꾸기·해제만), `get`도 최대 체류를 싣는다, I2는 묶이지 않은 홀드만 본다, 닫기는 망가진 칸을 건너뛴다, 바뀐 좌석이 없는 바꾸기도 목록에 남은 풀린 좌석은 바로잡는다.
- 맞는 구현을 막는 시험은 찾지 못했다. 확인용 구현에서 `purchase-svc` 단위 시험 5,014개와 통합 `hold-list`·`seat-store`·`seat-rebuild`·`hold-lifecycle`·`hold-lifecycle-edge`·`order-holds`·`session-sweeper`·`purchase-session`·`seat-model`이 통과했고 형 오류는 0이다.
- 무작위 시험 HL-07은 600차례를 내리 돌려 거짓 경보가 없었고, 같은 씨앗이면 호출 차례까지 같다.

판정: 고정해도 됨(두 묶음 모두, 남은 지적 없음, 2026-12-22T19:53+09:00).

#### 구현 리뷰를 재현하는 시험(IR-01·IR-06)

같은 리뷰 담당이 더한 시험과 고친 시험만 짧게 보았다(2026-12-22T23:59+09:00 ~ 2026-12-23T00:48+09:00). 계획만 보고 따로 만든 고침으로 바뀐 통합 네 파일 372개와 단위 10파일 496개가 모두 통과했다. 고친 옛 단언 가운데 약해진 것은 없다.

| 번호 | 무게 | 지적(놓치던 틀린 고침) | 닫은 자리 |
| --- | --- | --- | --- |
| TR-23 | 낮음 | 목록을 읽은 바로 뒤에 슬롯을 잃어 다음 Lua가 `NOT_READY`를 답하는 때를 다시 읽기·결제 화면 진입·마지막 좌석 빼기에서 404나 204로 답함 | `manage-holds` HL-11 ㉗·㉘ |
| TR-24 | 낮음 | 메모리 저장소가 다른 이름의 오류를 던짐 | `hold-cases` HL-08 ㉓ |

판정: 고정해도 됨(TR-23·TR-24가 닫힌 것을 확인함, 남은 지적 없음, 2026-12-23T00:55+09:00).

둘째 구현 리뷰의 IR-11·IR-12를 재현하는 시험(HL-12 ①·②, HL-06 ⑯~⑲, 고친 ⑥·⑨·⑩·'ST26_ 다시 만든 회차')도 같은 담당이 보았다(2026-12-23T02:57+09:00 ~ 03:32). 시험에 대한 지적은 없다. 고친 옛 단언 가운데 약해진 것도 없다.

| 번호 | 무게 | 지적 | 닫은 자리 |
| --- | --- | --- | --- |
| TR-25 | 낮음(문서) | 다시 만든 뒤 주문 확인만 `NOT_FOUND`인 예외에, 처음 만료가 지나고 늘린 시간만 남은 때가 빠졌다 | §4 HL-06 |

판정: 고정해도 됨(남은 지적 없음, 2026-12-23T03:32+09:00).

### 구현 리뷰

리뷰 담당(세션 a05cf5898c8b27206, 시험·시험 리뷰·구현을 맡은 세션과 다르다)이 구현의 바뀐 부분과 정본을 읽고, 저장소 밖 임시 시험을 실제 Valkey 8.1에서 돌렸다. 좌석과 목록을 한 Lua로 쓰는 핵심에서는 결함을 찾지 못했다.

판정: 고칠 것 있음(IR-01, IR-03의 문서 몫, IR-04~07, IR-10. 2026-12-22T22:52+09:00).

| 번호 | 무게 | 언제부터 | 지적 |
| --- | --- | --- | --- |
| IR-01 | 중간 | 이 변경 | 회차 슬롯을 통째로 잃고 다시 만들기 전까지, 살아 있는 홀드의 조회·연장·결제 화면 진입·바꾸기·해제가 503이 아니라 404다. 주문 생성의 홀드 확인도 `STORE_UNAVAILABLE`이 아니라 `NOT_FOUND`다. 목록이 세대 키와 함께 사라지는데 앱이 빈 목록을 '홀드 없음'으로 답한다(`manage-holds.ts` `#listed`, `redis-order-holds.ts`·`memory-order-holds.ts` `check`). 화면은 404를 받으면 홀드를 지우므로, 되살아난 좌석이 한도를 차지하는데도 그 사람은 쓰지 못한다. 두 판을 실제 Valkey에서 돌려 재현했다 |
| IR-02 | 중간 | 전부터 | 맞는 자리가 없으면 자동 배정이 같은 후보 쪽을 32번 되풀이해 부른다(`hold-seats.ts`의 `NEXT` 갈래에서 `break`가 `switch`만 빠져나간다). 20~40석 등급에서 요청 하나가 좌석 Valkey를 4.9~11.5ms 붙들었다 |
| IR-03 | 낮음 | 전부터 | 주문 확인과 바꾸기가 겹친 홀드에 계획이 적지 않은 결과 넷이 있고, 하나는 I2 문장과 다르다(§5) |
| IR-04 | 낮음 | 이 변경 | 목록이 세션 상태에 있다는 옛 말이 openapi 두 곳(`DELETE /v1/holds/{holdId}`, `POST /v1/orders`의 404)과 ASVS 8.2.2에 남았다 |
| IR-05 | 낮음 | 이 변경 | 다시 만들기가 닫힌 목록의 수명을 60초에서 판매 종료 + 1일로 늘린다. `data-classification.md`는 '60초 뒤 지워진다'고만 적었다. 끝 표시는 남아 좌석이 더 잡히지는 않는다 |
| IR-06 | 낮음 | 이 변경 | 목록 만료 시각의 '수가 아니면 오류' 지킴이 `NaN`·`Infinity`를 지나친다. `NaN`은 수명 없는 목록을, `Infinity`는 쓰다 만 좌석을 남긴다. 지금 조립에서는 그런 값이 오지 않는다 |
| IR-07 | 낮음 | 이 변경 | '잡힌 좌석은 늘 목록에 있다'(I1)는 문장이 세션이 끝나고 60초 뒤에는 맞지 않는다. 그 목록을 읽을 세션이 없으므로 해는 없다 |
| IR-08 | 낮음 | 전부터 | 판매 설정을 읽지 못하면 새 홀드는 503인데 조회·연장·해제·바꾸기·주문 확인은 500이다 |
| IR-09 | 낮음 | 전부터 | Lua 계약 주석 셋이 코드와 다르다: `auto-hold-lua.ts`의 `NEXT`(커서를 쓴다고 적음), `rebuild-lua.ts` 시작 Lua의 `KEYS` 수, `pin-lua.ts`의 좌석 수 |
| IR-10 | 낮음 | 이 변경 | `ManageHolds.releaseEntries`를 밖에서 쓰지 않는데 공개 메서드로 남았다 |

#### 돌려 본 것

- **무작위 차례 1,435판**(대부분 80걸음, 실제 Valkey, 연결 둘): 홀드·자동 배정·바꾸기·해제·조회·연장·결제 화면 진입·주문 확인과 표시·묶기·결제 실패·판매 확정·만료·결제 정지·세션 끝·예매 제한·응답 유실·회차 슬롯 유실·다시 만들기를 섞고 걸음마다 봤다. I1은 한 번도 깨지지 않았다. 목록 대조를 뺀 Lua, 바꾸기의 목록 쓰기를 뺀 Lua, 끝 표시 검사를 뺀 Lua를 끼우면 검사기가 모두 잡았다.
- **옛 판과 새 판의 답 견주기 264판**(50걸음): 해로운 차이는 IR-01뿐이었다.
- **메모리 구현과 Valkey 견주기 120판**(60걸음): 결과·목록·비트·보유 수가 모두 같았다.

#### 확인하지 못한 것

샤드가 여럿인 클러스터와 복제본 승격이 겹친 차례는 읽기만 했다. HTTP 답은 쓰임새의 결과와 오류 대응표로 판단했다(실제 서버를 띄우지 않았다). 측정 도구 셋은 새 계약과 맞는지 읽기만 했다.

#### 고친 곳 다시 보기(2026-12-23T01:32+09:00 ~ 02:48)

판정: 앞 지적은 모두 닫혔거나 후속으로 적혔다. 새 지적 셋(모두 낮음) 가운데 IR-11은 보안이라 이 기능에서 고친다.

| 번호 | 결과 |
| --- | --- |
| IR-01 | 닫힘. 슬롯을 잃은 동안의 답이 기준 커밋과 모두 같다(503, `STORE_UNAVAILABLE`). 앱을 띄운 HTTP로도 봤고, 두 판의 답을 견준 무작위 차례 1,309판에서도 다르게 답한 곳이 없다 |
| IR-03(문서)·IR-05·IR-07 | 닫힘(문서) |
| IR-06 | 닫힘(HL-08 ㉓·㉖을 메모리와 실제 Valkey에서 다시 돌림) |
| IR-02·IR-08 | 후속(§5) |
| IR-04 | 닫힘. IR-04 시험 없음: 계약의 설명 문장과 그 생성물의 주석만 바뀐다(생성물은 `gen:check`가 본다) |
| IR-09 | 닫힘. IR-09 시험 없음: Lua 계약 주석만 고쳤다. 고치기 전과 뒤를 가르는 동작이 없다 |
| IR-10 | 닫힘. IR-10 시험 없음: 메서드를 비공개로 바꿨을 뿐 동작이 같다 |

| 번호 | 무게 | 언제부터 | 지적 |
| --- | --- | --- | --- |
| IR-11 | 낮음(보안·로그) | IR-01을 고치면서 | 목록 키의 형이 틀리면 `POST /v1/orders`의 500 로그에 구매 세션 ID가 든 키 이름이 남는다. 전에는 `HGET`의 `WRONGTYPE`이라 키 이름이 없었다. ASVS 16.2.5와 어긋난다 |
| IR-12 | 낮음 | 이 변경의 첫 구현 | 결제 승인을 기다리는 동안(`seat_sale` PENDING) 회차 슬롯을 잃고 다시 만들면 묶인 홀드의 조회·연장·바꾸기·해제가 404이고 주문 확인이 `NOT_FOUND`다. 기준 커밋은 조회 200(시간 멈춤), 연장·바꾸기·해제 409, 주문 확인 `OK`였다. 결제와 주문은 그대로 끝난다 |
| IR-13 | 낮음(문서) | IR-01을 고치면서 | `docs/data.md`의 '홀드 확인은 읽기 Lua 한 번'이 이제 두 번이다. IR-13 시험 없음: 문서의 횟수만 고친다 |

여섯 관점(앞 리뷰와 합침):

1. **판정 기준과 구현의 대조**: 정본 문장과 어긋난 곳은 IR-01과 IR-12였다. 그 밖에는 확인했으나 문제 없음.
2. **A 대상 불변식**: 확인했으나 문제 없음. 무작위 차례 1,435판에서 I1이 깨진 적이 없고, 이번 1,309판은 걸음마다 두 판의 잡힌 좌석을 대조했다.
3. **동시 실행·되돌림·장애 경로**: IR-01과 IR-12. 겹친 요청, 응답 유실, 닫기와 늦은 홀드, 슬롯 유실과 다시 만들기를 봤다. DB 트랜잭션과 Outbox는 건드리지 않는다.
4. **멱등**: 확인했으나 문제 없음. 주문은 행을 만들기 전에 503이라 같은 키로 다시 보낼 수 있다. 같은 바꾸기는 바뀌는 것이 없고, 두 번째 해제는 404다.
5. **시험이 덮지 않는 곳**: IR-06과 IR-11. Lua 성능은 '속도' 절에 있다.
6. **'자주 놓친 결함'**: 확인했으나 문제 없음. 새 결과 `NOT_READY`를 받는 두 곳이 모두 쓰고, 세대 키 검사 둘(목록 읽기와 그 뒤의 Lua)을 저마다 잡는 시험이 있다.

확인하지 못한 것: 화면의 실제 동작(코드만 읽음), 여러 노드의 실제 장애 조치(슬롯 유실은 키를 지워 흉내 냈다).

# DB 설계 편 6: 동시에 고칠 때: 잠금, 펜싱 토큰, 멱등 (Concurrency Controls, Fencing Tokens & Idempotency)

- **핵심 아키텍처 원칙**: 상황별 동시성 제어 무기의 적재적소 배치, 대규모 핫스팟에서의 비관적/낙관적 락 한계 극복(Redis Lua 직렬화), 펜싱 토큰(Fencing Token)을 통한 지연 쓰기(Stale Write) 차단, 3계층 멱등성 보장
- **관련 설계 정본**: [docs/data.md](../../data.md) §5(동시성 경합 매트릭스), §2(멱등 기록 및 유니크 규칙), §3(펜싱·세대·멱등 키 명세), §4(트랜잭션 경계 7·14·15번), [docs/api/guidelines.md](../../api/guidelines.md) §4, [ADR-0056](../../adr/0056-admission-leader-fencing-and-admission-person-recheck.md), [ADR-0086](../../adr/0086-query-index-rules-plan-diagnostics-data-pattern-gaps.md), [ADR-0109](../../adr/0109-delivery-jobs-in-postgres-drop-bullmq-cache-redis-key-classes-noeviction.md), [ADR-0146](../../adr/0146-data-retention-gaps-idempotency-records-log-retention.md)
- **함께 읽기**: [한 판 문서](../01-system-design.md) 8단계, [DB 설계 편 4: 같은 좌석을 두 번 팔지 않기](04-no-double-sale.md), [DB 설계 편 5: 일관성과 트랜잭션 경계](05-consistency-transactions.md), [결정 카드 D-06](../decisions/D06-seat-soft-hold-hard-sale.md)

---

## 1. 면접관의 질문

> **면접관**: "동일한 데이터를 수만 명이 동시에 수정하려고 할 때, 비관적 락(Pessimistic), 낙관적 락(Optimistic), 분산 락(Redlock), Redis 직렬화 중 어떤 기법을 선택하시겠습니까? 네트워크 지연이나 GC Pause로 인해 잠금 권한이 만료된 옛 워커의 지연 쓰기(Stale Write)와 중복 요청은 어떻게 차단합니까?"

면접관은 다음 세 가지 핵심 역량을 심층 검증한다:
1. **동시성 기법별 트레이드오프 이해**: "모든 곳에 낙관적 락" 또는 "모든 곳에 Redlock" 식의 단순한 접근이 트래픽 핫스팟에서 왜 치명적으로 붕괴하는지 메커니즘을 명확히 설명할 수 있는가?
2. **분산 시스템의 유령 쓰기(Stale Write) 방어**: 분산 락(Lease)을 쥐었던 프로세스가 GC Pause나 네트워크 단절 후 뒤늦게 깨어나 쓰기를 감행할 때 스토리지 파괴를 막는 펜싱 토큰(Fencing Token)을 설계할 수 있는가?
3. **멱등성(Idempotency) 계층화**: 클라이언트 재시도, 외부 결제사 재호출, 메시지 브로커 중복 전송이라는 3대 중복 구간을 빈틈없이 방어하는 3계층 멱등 원장을 구축할 수 있는가?

---

## 2. 단순한 답과 깨지는 곳

### 단순한 답 (The Naive Approach)
> "모든 수정 작업에 `SELECT ... FOR UPDATE` 비관적 락을 걸거나, 모든 테이블에 `version` 컬럼을 두고 충돌 시 재시도하는 낙관적 락을 씁니다. 분산 환경에서는 Redis Redlock으로 락을 잡고, 쓰기 직전에 `isLeader()`로 락이 유효한지 확인합니다. 중복 요청은 Redis에 멱등키를 캐싱하여 막고, 순서 번호는 DB Sequence로 채번합니다."

### 어디서 깨지는가 (Failure Scenarios)

| 단순한 설계 | 대규모 동시성 환경에서 깨지는 이유 | 정본의 아키텍처 근거 |
| :--- | :--- | :--- |
| **인기 좌석에 비관적 락 (`FOR UPDATE`)** | 1개 좌석에 1,000명이 몰리면 1번째 트랜잭션을 제외한 999명이 DB 락 큐에 줄을 선다. 커넥션 풀 고갈과 타임아웃으로 p99 지연시간이 수 초로 치솟고 DB CPU가 100%로 마비된다. | ADR-0014, NFR-003 |
| **인기 좌석에 낙관적 락 (CAS / 버저닝)** | 1,000명이 동시에 버전을 읽고 쓸 때 1명만 성공하고 999명은 충돌 실패한다. 999명이 애플리케이션 레벨에서 루프를 돌며 재시도하면 DB CPU와 네트워크 트래픽이 폭발하여 시스템이 자멸한다. | `docs/data.md` §5 |
| **분산 락 (Redlock) 만능주의** | 여러 Redis 노드를 오가는 시간이 붙는다. 또 프로세스가 오래 멈췄다 깨어나면 잠금은 이미 남에게 넘어갔는데 옛 프로세스가 그대로 쓴다. | Martin Kleppmann의 Redlock 비판, ADR-0056 |
| **쓰기 직전 `isLeader()` 확인만 수행** | 애플리케이션이 `if (lock.isValid())`를 검사한 바로 그 다음 순간(Time-of-Check to Time-of-Use 틈새)에 GC Pause나 네트워크 지연이 발생하면 검사는 무용지물이 된다. | ADR-0056 '검토한 대안' |
| **멱등키를 Redis 메모리에만 저장** | Redis 노드 장애나 재시작 시 멱등 기록이 유실되어, 결제창 재호출이나 외부 PG 승인 요청이 두 번 실행되어 이중 결제가 발생한다. | ADR-0146 '검토한 대안' |
| **순서 번호를 DB Sequence로 채번** | 트랜잭션 롤백 시 Sequence 번호에 빈틈(Gap)이 발생하여, 번호의 연속성을 신뢰하고 이어받는 감사 로그나 스캐너 동기화가 과거 데이터를 영구 누락한다. | ADR-0086 |

---

## 3. 아키텍처 해법: 동시성 상황별 6대 무기 배치

PEAKET은 단 하나의 동시성 기법에 의존하지 않고, **비즈니스 특성과 경합 밀도에 따라 6가지 동시성 제어 무기를 적재적소에 배치**했다.

### 3.1 4대 동시성 제어 기법 정밀 비교 매트릭스

| 비교 항목 | 1) 낙관적 락 (Optimistic) | 2) 비관적 락 (Pessimistic) | 3) 분산 락 (Redlock) | 4) Redis Lua 단일 스레드 직렬화 (선택) |
| :--- | :--- | :--- | :--- | :--- |
| **동작 원리** | 버전 컬럼 대조 후 충돌 시 재시도 | DB 행 잠금(`FOR UPDATE`)으로 대기 | 다중 Redis 노드 분산 합의로 락 획득 | Redis 단일 스레드 이벤트 루프에서 마이크로초 단위 원자 실행 |
| **1개 좌석 1,000명 동시 경합** | 한 명만 성공하고 나머지가 다시 시도해 DB 부하가 는다 | 줄을 선 요청이 연결을 쥔다 | 노드를 오가는 시간이 붙는다 | 차례로 돌며 한 명만 성공하고 나머지는 바로 끝난다 |
| **교착(서로를 기다림) 위험** | 없음 | 있음 (여러 행을 다른 순서로 잡을 때) | 시간 초과로 풀린다 | 없음 (잠금이 없다) |
| **부하** | DB CPU와 왕복이 는다 | DB 연결을 오래 쥔다 | 네트워크 왕복이 는다 | 디스크를 쓰지 않는다. 대신 한 샤드의 스레드 하나가 상한이다 |
| **적용 영역** | 관리자 화면의 저장 | 티켓 양도, 취소, 현장 스캔 | 쓰지 않음 | 좌석 선점, 1인 보유 수, 대기열 순번 |

---

### 3.2 경합 유형별 6대 동시성 제어 무기 배치

```
[동시성 쓰기 요청 인입]
          │
          ▼
    [경합 특성 판별]
          │
          ├──▶ 1. 초고경합 핫스팟 (오픈 좌석 선점) ──▶ [Redis 원자적 Lua 비트맵]
          ├──▶ 2. 절대적 중복 차단 (결제, 판매 확정) ─▶ [PostgreSQL 부분 유니크 인덱스]
          ├──▶ 3. 단일 수량 전이 (인원 한도, 재고) ──▶ [원자적 단일 UPDATE ... WHERE]
          ├──▶ 4. 다중 행 복합 갱신 (양도, 취소)   ──▶ [DB 트랜잭션 행 정렬 비관적 락]
          └──▶ 5. 분산 단일 리더 (루프, 배치)     ──▶ [k8s Lease + Fencing Token]
```

| 동시성 패턴 | 적용 대상 도메인 | 핵심 엔지니어링 메커니즘 |
| :--- | :--- | :--- |
| **Redis Lua** | 좌석 임시 선점 | 스크립트가 한 번에 하나씩 돈다. 운영 스크립트의 실행 시간 p99는 개인 PC에서 0.13~0.27ms였다(ADR-0188) |
| **부분 유니크 인덱스** | `seat_sale` 판매 확정 | 살아 있는 판매끼리만 유일하게 해 두 번째를 거절한다 |
| **조건부 UPDATE** | 구매 한도(`purchase_quota`), 굿즈 재고 | 조건과 갱신을 한 문장에 넣어 읽고 쓰는 틈을 없앤다 |
| **순서를 맞춘 행 넣기** | 여러 좌석 주문 | 좌석 ID 오름차순으로 넣어 서로를 기다리는 고리를 막는다 |
| **Fencing Token** | admission-ctrl 리더 | 커지기만 하는 번호를 견줘, 자리를 넘겨준 옛 리더의 쓰기를 거절한다 |

1. **인메모리 원자적 직렬화 (Redis Lua)**:
   - 좌석 홀드(`hold.lua`), 실시간 1인 예매 쿼터 카운터, 대기열 순번 발급(`INCR`).
   - 단일 스레드로 마이크로초 단위 직렬 처리하여 락 대기 시간과 교착 상태를 제거.
2. **물리적 유일 제약 (PostgreSQL 부분 유니크 인덱스)**:
   - `seat_sale` 테이블의 `UNIQUE (event_id, seat_id) WHERE status IN ('PENDING', 'SOLD')`.
   - `payment.order_id UNIQUE`, 취소 환불의 `order_cancellation` 유니크 제약.
3. **조건부 갱신 (Atomic Compare-And-Swap)**:
   - `purchase_quota`: `UPDATE ... SET used = used + n WHERE (used + n) <= limit_count`.
   - 판매 제어 `sale_control`: 지금 판 번호보다 클 때만 쓴다(`revision`, 일시정지는 `paused_revision`).
4. **비관적 행 잠금 (`SELECT ... FOR UPDATE`)**:
   - 티켓 양도(`transfer_offer`), 예매 취소, 현장 게이트 스캔 경합.
   - 요청 내부에서 여러 행의 상태를 읽고 복합 갱신해야 하는 도메인에 한정 적용.
   - **시간 상한**: 핫패스 역할은 `statement_timeout` 1초·`idle_in_transaction_session_timeout` 10초, ticket 같은 일반 API 역할은 5초·10초다.
5. **펜싱 토큰 (Fencing Token) 및 세대 번호 (Epoch)**:
   - 분산 리더 권한 만료 후 지연 쓰기 차단.
6. **작업 큐 동시성 (`FOR UPDATE SKIP LOCKED`)**:
   - 알림/웹훅 발송 워커가 대량의 발송 대기 행을 경쟁 없이 쪼개어 가져갈 때 사용.

---

### 3.3 펜싱 토큰(Fencing Token)과 세대(Epoch) 기반 Stale Write 방어

분산 시스템에서 잠금(Lease)을 쥐고 있던 워커가 롱 GC Pause나 네트워크 단절로 멈췄다가, 잠금이 이미 만료되어 새 워커에게 넘어간 사실을 모른 채 뒤늦게 쓰기를 감행하는 이상 현상을 **단조증가 펜싱 토큰**으로 차단한다.

```mermaid
sequenceDiagram
    autonumber
    actor WorkerA as "옛 리더 (Worker A)"
    participant Storage as "스토리지 / Redis 원장"
    actor WorkerB as "새 리더 (Worker B)"

    Note over WorkerA: 1. Lease 획득 (Fencing Token = 101)
    Note over WorkerA: [롱 GC Pause 발생! 30초 동안 완전히 멈춤]
    Note over Storage: Lease 타임아웃 만료! (권한 상실)
    
    WorkerB->>Storage: 2. 새 Lease 획득 요청
    Storage-->>WorkerB: 새 Lease 승인 (Fencing Token = 102 발급)
    WorkerB->>Storage: 3. 정상 쓰기 커밋 (Token = 102) -> 성공!

    Note over WorkerA: 4. GC Pause 종료 후 Worker A 깨어남!<br/>(자신이 여전히 유효한 리더인 줄 착각)
    WorkerA->>Storage: 5. 뒤늦은 지연 쓰기 시도 (Token = 101)
    Note over Storage: [스토리지 레벨 펜싱 검증]<br/>현재 저장된 Token(102) > 수신된 Token(101)<br/>-> 낡은 토큰 감지! 쓰기 즉시 거부 (FENCED)
    Storage-->>WorkerA: 거절 (FENCED, 옛 리더의 늦은 쓰기를 막음)
```

| 단계 | 메커니즘 | 분산 시스템 방어 결함 |
| :--- | :--- | :--- |
| **리더 승격** | 쿠버네티스 Lease가 넘어갈 때 번호 증가 | 새 리더는 더 큰 번호를 갖는다 |
| **옛 리더의 쓰기** | 저장소가 번호를 견준다 | 작은 번호로 온 쓰기를 거절한다 |

#### PEAKET의 4대 펜싱/세대 번호 명세
1. **홀드 펜싱 토큰 (`seat_hold.fencing_token`)**:
   - Redis가 좌석을 줄 때마다 `max(직전 토큰 + 1, Redis 시각의 마이크로초)`로 번호를 낸다.
   - 홀드 원장에 적재할 때 저장된 토큰보다 작은 사건은 버린다.
2. **입장 제어기 리더 세대 (`q:{event:E}:leader`)**:
   - `admission-ctrl`이 리더 권한(Lease)을 갱신할 때마다 `leaseTransitions` 세대 번호를 1씩 올린다.
   - 리더의 입장 쓰기 Lua 스크립트는 `내 세대 < 저장된 세대`이면 아무것도 쓰지 않고 `FENCED` 에러를 반환받고 즉시 대기 상태로 복귀한다.
3. **회차 세대 번호 (`seatEpoch`)**:
   - 좌석 Redis 마스터가 다운되어 새 노드로 페일오버될 때 세대 번호를 `max(세대 + 1, Redis TIME)`으로 갱신한다.
   - 클라이언트는 세대가 바뀐 구역의 오래된 델타 메시지를 무조건 폐기하고 전체 스냅샷을 다시 받는다.
4. **대기표 세대**:
   - 대기열 Redis 장애 복구 시 번호 건너뛰기 구간을 설정하고 새 세대를 대기표에 서명한다. 건너뛴 구간이라도 세대가 낮으면 장애 전 정당한 대기자로 인정한다.

---

### 3.4 3계층 멱등성 (Three-tier Idempotency) 아키텍처

네트워크 재시도, 브라우저 다중 클릭, 메시지 브로커 재전송으로 인한 중복 실행을 3개 계층에서 걸러낸다:

```
[쓰기 요청 수신 (Idempotency-Key 포함)]
                   │
                   ▼
         [UUIDv4 형식 검증] ──(비정상)──▶ [400 idempotency-key-invalid]
                   │ (정상)
                   ▼
    [DB order_idempotency에 행 존재하는가?]
                   │
       ┌───────────┴───────────┐
       │ (예: 이미 처리됨)     │ (아니오: 신규 요청)
       ▼                       ▼
[동일 요청 지문 대조]   [업무 쓰기 및 멱등 행을 단일 ACID 트랜잭션으로 커밋]
       │                       │
 ┌─────┴─────┐                 ▼
│동일: 재현 │다름           [201 Created 응답 반환]
 ▼           ▼
[이전 응답] [422 idempotency-key-reused]
```

| 검증 단계 | 동작 내용 | 이중 처리 방어 효과 |
| :--- | :--- | :--- |
| **형식 검증** | UUIDv4인지 검사 | 뻔한 글자를 키로 써서 남의 결과와 섞이는 일을 막는다 |
| **지문 대조** | 메서드·경로·본문의 SHA-256 | 같은 키로 다른 내용을 보내면 422로 거절한다 |
| **한 트랜잭션** | 업무 쓰기와 멱등 행을 함께 커밋 | 키만 남고 주문이 없는 상태가 생기지 않는다 |

| 계층 | 멱등 키 및 저장소 | 유효 범위 및 수명 | 중복 방어 메커니즘 |
| :---: | :--- | :--- | :--- |
| **1계층: 클라이언트 API** | HTTP `Idempotency-Key` (UUIDv4)<br/>- 홀드: Redis `s:{event:E}:idem` (7분)<br/>- 주문/결제: DB `order_idempotency` (24시간) | `계정 ID × 작업(Operation) × Key` | SHA-256(메서드 + 경로 + Body) 요청 지문 검증. 변조 시 422 반환. 처리 중 재진입 시 409 반환 |
| **2계층: 외부 결제사 연동** | 승인: `confirm-{orderId}`<br/>취소: `cancel-{cancellationId}` | 토스페이먼츠(15일), 포트원(3시간) | 동일 멱등키로 재호출 시 외부 PG사가 이전 승인 결과를 그대로 반환 |
| **3계층: 메시지 브로커** | Kafka `eventKey`, 현장 단말 스캔 ID<br/>- DB `webhook_receipt` 유니크 제약 | 파티션 내 키 단위 중복 제거 | 수신 서비스가 `eventKey`를 대조하여 이미 처리된 이벤트는 즉시 ACK 후 폐기 |

- **트랜잭션 첫 문장 기록**: 공용 멱등 모듈은 멱등키 INSERT를 비즈니스 트랜잭션의 **가장 첫 번째 SQL 문장**으로 실행한다. 이를 통해 동일한 멱등키의 두 번째 동시 요청은 첫 번째 트랜잭션의 커밋을 DB 락 레벨에서 안전하게 기다린다.
- **성공 및 비즈니스 완료 건만 기록**: 파라미터 검증 실패(400), 단순 경합 탈락(409), 서버 에러(5xx) 등 데이터 변경 없이 끝난 실패는 멱등 원장에 기록하지 않아 사용자가 안전하게 재시도할 수 있도록 보장한다.

---

### 3.5 작업 큐 동시성: `FOR UPDATE SKIP LOCKED` vs Outbox 릴레이

비동기 작업 큐에서 여러 워커 파드가 동시에 작업을 가져갈 때 충돌 없이 작업을 분배하는 기법이다:

```sql
-- 알림/웹훅 발송 워커의 안전한 작업 폴링
BEGIN;
SELECT dedup_key, vars
FROM notification_job
WHERE status IN ('PENDING', 'RETRYING')
  AND next_attempt_at <= now()
  AND (lease_until IS NULL OR lease_until < now())
ORDER BY next_attempt_at
LIMIT 50
FOR UPDATE SKIP LOCKED;

UPDATE notification_job
SET lease_until = now() + interval '2 minutes'
WHERE dedup_key = ANY($picked);
COMMIT;
```

- **`SKIP LOCKED`의 이점**: 다른 워커가 잡은 행을 기다리지 않고 건너뛴다. 임대(`lease_until`)를 적고 커밋한 뒤 트랜잭션 밖에서 보내므로, 느린 외부 호출 동안 잠금을 쥐지 않는다. 워커가 죽으면 임대가 끝나고 다른 워커가 이어받는다. 같은 꼴이 결제 승인 명령, 발권, 환급, 정산 요청, CS 건 전달에도 쓰인다. 이 표들은 [표 사전](13-table-dictionary-postgres.md)에 있다.
- **Outbox 릴레이에서 `SKIP LOCKED`를 쓰지 않는 이유 (ADR-0116)**:
  - 알림/웹훅 발송은 개별 작업 간의 순서가 중요하지 않아 `SKIP LOCKED`가 최적이다.
  - 그러나 **Outbox 릴레이는 이벤트의 발행 순서(`seq`)가 절대적으로 보장되어야 한다.**
  - 릴레이가 `SKIP LOCKED`를 쓰면, 리더가 바뀌는 순간 옛 리더가 쥔 앞 묶음을 건너뛰고 뒤 사건을 먼저 보낼 수 있다. 그래서 하나만 보내고 `FOR UPDATE`로 기다린다.

---

### 3.6 연속성이 보장되는 단조증가 번호 채번

감사 로그 체인(`audit_chain_head`)이나 스캐너 동기화 순번(`scanner_seq`)처럼 **"단 하나의 빈틈(Gap)도 없이 연속적으로 증가해야 하는 번호"**는 PostgreSQL Sequence를 쓰지 않는다:

```sql
-- 스캐너 변경 번호: 회차마다 한 행을 같은 트랜잭션에서 올린다
UPDATE scanner_seq
SET last_seq = last_seq + 1
WHERE event_id = $1
RETURNING last_seq;
```

PostgreSQL Sequence는 트랜잭션이 되돌아가도 번호를 돌려받지 않아 구멍이 생기고, 먼저 번호를 받은 트랜잭션이 나중에 커밋할 수 있다. 카운터 행을 갱신하면 앞 트랜잭션이 커밋할 때까지 뒤가 기다리므로 번호 순서와 커밋 순서가 같다. 대신 그 회차의 쓰기가 한 줄로 선다. 순번이 정말 필요한 곳(스캐너 변경, 감사 체인, 예매번호)에만 쓴다.

---

## 4. 트레이드오프와 버린 대안 (Tradeoffs & Alternatives)

| 설계 결정 | 얻는 것 (Gains) | 치르는 값 (Costs) |
| :--- | :--- | :--- |
| **경합을 Redis Lua로 직렬화** | 잠금과 교착이 없고 왕복 한 번으로 끝난다 | 한 회차의 처리량이 샤드 하나의 스레드에 묶인다 |
| **DB 작업 표 (`SKIP LOCKED`)** | 할 일이 업무 쓰기와 함께 커밋된다 | 작업마다 DB 쓰기가 는다 |
| **펜싱 토큰과 세대** | 늦게 도착한 옛 쓰기를 저장소가 거절한다 | 쓰는 곳마다 번호를 싣고 견줘야 한다 |
| **업무 DB의 멱등 기록 (`order_idempotency`)** | 재시작이나 장애 조치 뒤에도 같은 요청을 알아본다 | 쓰기마다 행 하나가 늘고, 24시간 지난 행을 지워야 한다 |

### 버린 대안

1. **Redlock 분산 락 알고리즘 전면 배제 (ADR-0056)**:
   - 여러 노드를 오가는 비용이 있고, 프로세스가 멈추거나 시계가 튀면 잠금만으로는 옛 쓰기를 막지 못한다.
2. **선점 키에 대해 Redis `WAIT` 동기 복제 후 응답**:
   - 초당 20만 건까지 보는 진입에서 복제를 매번 기다리면 응답이 늦어진다. 시간이 지나도 쓰기를 되돌리지 않아 정확성도 얻지 못한다.
3. **대기열 입장 시 PostgreSQL 중복 검사**:
   - 대기열의 빠른 길에 DB를 넣지 않는다. 한 사람 한 순번은 Redis의 조건부 쓰기로 지키고, 잃었을 때는 뒤의 입장 확정과 구매 한도가 막는다.
4. **BullMQ / Redis 기반 비동기 발송 큐 (ADR-0109)**:
   - Redis에 작업을 두면 장애 조치 때 보낼 알림을 잃을 수 있다. 발송 원장을 PostgreSQL에 두고 `SKIP LOCKED`로 나눠 처리한다.

---

## 5. 핵심 꼬리 질문 5단 방어 (Staff Interview Q&A)

| 질문 단계 | 심층 질문 | 방어 논리와 기술적 근거 | 관련 정본 |
| :--- | :--- | :--- | :--- |
| **1단: 왜 (Why)** | 왜 좌석 선점에 낙관적 락도 비관적 락도 쓰지 않았나요? | 비관적 락은 1,000명이 한 행에 줄을 서며 연결을 쥐고, 낙관적 락은 진 999명이 다시 시도합니다. 좌석은 다시 시도해도 이미 찬 자리라 재시도가 쓸모없습니다. 그래서 메모리에서 차례로 한 번 보고 바로 답하는 방식을 골랐습니다. | ADR-0014, `docs/data.md` §5 |
| **2단: 대안 (Alternatives)** | Redlock 대신 왜 한 샤드의 Lua인가요? | 필요한 키를 한 슬롯에 모으면 잠금 자체가 필요 없습니다. Redlock은 노드를 여러 번 오가고, 잠금을 쥔 프로세스가 멈췄다 깨어나 쓰는 것을 잠금만으로 막지 못합니다. 마지막 정확성은 DB의 유일 제약에 맡깁니다. | Martin Kleppmann Redlock 분석, ADR-0056 |
| **3단: 장애 대응 (Resilience)** | 리더가 멈췄다 깨어나 옛 결정을 쓰면 어떻게 막나요? | 리더가 될 때마다 커지는 번호를 받고, 쓸 때 함께 보냅니다. 저장소는 이미 본 번호보다 작으면 거절합니다. 쓰기 직전에 '내가 아직 리더인가'를 확인하는 것으로는 확인과 쓰기 사이의 틈을 막지 못합니다. | ADR-0056 |
| **4단: 수치 근거 (Numbers)** | 같은 멱등키 요청이 동시에 오면 어떻게 되나요? | 키를 넣는 INSERT가 트랜잭션의 첫 문장이라, 둘째 요청은 첫째가 끝날 때까지 기다립니다. 첫째가 커밋하면 그 결과를 그대로 돌려주고, 1초를 넘기면 409 `idempotency-request-in-progress`를 줍니다. 같은 키에 다른 본문이면 422입니다. | `docs/api/guidelines.md` §4 |
| **5단: 실측과 검증 (Verification)** | 이런 경합을 어떻게 시험하나요? | 실제 PostgreSQL과 Valkey를 띄운 통합 시험으로 확인합니다. 같은 멱등키를 겹쳐 보내기(S-T24), 옛 펜싱 토큰의 사건 넣기(S-T5), 세대 올리기(S-T26) 같은 경우입니다. 2026-12-22에는 이 방법으로 겹친 좌석 바꾸기 100번 가운데 100번이 목록을 잃는 결함을 재현하고, 좌석과 목록을 한 스크립트로 묶어 없앴습니다(ADR-0512). | `docs/features/seat-hold.md` §12, ADR-0512 |

---

## 6. 30초 아키텍처 브리핑 (Staff Engineer Summary)

> "경합의 모양에 따라 도구를 나눴습니다. 한 좌석에 몰리는 클릭은 Redis 스크립트가 차례로 처리하고, 판매는 DB의 유일 제약이 지킵니다. 여러 행을 함께 고치는 양도와 취소는 행 잠금을 짧게 씁니다.  
> 여러 저장소나 키에 걸쳐 쓰면 틈이 생깁니다. 그래서 함께 바뀌어야 하는 것은 한 슬롯이나 한 트랜잭션에 모읍니다.  
> 멈췄다 깨어난 옛 프로세스는 커지기만 하는 번호로 막고, 다시 온 요청은 클라이언트·결제사·메시지 세 곳에서 멱등키로 거릅니다."

---

## 7. 정본에서 읽을 곳

1. [docs/data.md](../../data.md) §5: 동시성 경합 매트릭스 전체
2. [docs/data.md](../../data.md) §2: 서비스별 멱등 기록 테이블 및 유니크 규칙
3. [docs/api/guidelines.md](../../api/guidelines.md) §4: `Idempotency-Key` 규격 및 공용 멱등 모듈 인터페이스
4. [docs/data.md](../../data.md) §3: `q:{event:E}:leader`, `seatEpoch`, `fencing_token` 명세
5. [ADR-0056](../../adr/0056-admission-leader-fencing-and-admission-person-recheck.md): 입장 제어 리더 펜싱 및 검토 대안
6. [ADR-0121](../../adr/0121-seat-redis-failover-defer-purchase-drop-db-hold-path.md): 회차 세대 번호 및 구매 유예 정책
7. [ADR-0109](../../adr/0109-delivery-jobs-in-postgres-drop-bullmq-cache-redis-key-classes-noeviction.md): PostgreSQL 원장 작업 큐 및 `SKIP LOCKED` 채택
8. [ADR-0086](../../adr/0086-query-index-rules-plan-diagnostics-data-pattern-gaps.md): 트랜잭션 카운터 행을 통한 단조증가 번호 채번

# DB 설계 편 5: 일관성과 트랜잭션 경계 (Transaction Boundaries & Eventual Consistency)

- **핵심 아키텍처 원칙**: 단일 서비스/단일 DB 단위의 로컬 ACID 트랜잭션 한정, 2PC(2단계 커밋) 배제 및 Saga 오케스트레이션, Transactional Outbox와 멱등 수신자 기반 최종 일관성, 고비 단계(Pivot Step) 전후 복구 전략 분리
- **관련 설계 정본**: [docs/data.md](../../data.md) §4(데이터 일관성 스펙트럼 및 트랜잭션 경계 1~15번), §1(저장소 지도), [docs/features/payment.md](../../features/payment.md) §2·§3, [ADR-0113](../../adr/0113-order-state-with-append-only-history-event-sourcing-only-for-ops-commands.md), [ADR-0116](../../adr/0116-single-polling-outbox-relay-drop-debezium-place-pgbouncer-schema-registry.md), [ADR-0140](../../adr/0140-payment-result-pull-fallback-when-kafka-is-late.md), [ADR-0142](../../adr/0142-consumer-key-concurrency-held-events-client-required-settings.md), [ADR-0106](../../adr/0106-forward-recovery-after-payment-approval-ticket-issue-retry.md), [ADR-0028](../../adr/0028-postgres-no-sharding-cell-scaling.md)
- **함께 읽기**: [한 판 문서](../01-system-design.md) 9단계, [분야 편 11: 결제](../fields/11-payment.md), [DB 설계 편 3: 핵심 테이블과 관계](03-core-tables.md), [DB 설계 편 4: 같은 좌석을 두 번 팔지 않기](04-no-double-sale.md), [결정 카드 D-08](../decisions/D08-payment-two-phase-forward-recovery.md)

---

## 1. 면접관의 질문

> **면접관**: "주문은 purchase, 결제는 payment, 티켓은 ticket 서비스에 있고 데이터베이스도 물리적으로 완전히 분리되어 있습니다. 데이터가 서로 어긋나지 않게 분산 트랜잭션을 어떻게 처리하며, 트랜잭션 경계는 어디서 끊습니까? 외부 결제사 승인 후 발권이 실패하면 어떻게 복구하나요?"

면접관은 다음 세 가지 Staff 엔지니어링 역량을 확인한다:
1. **분산 트랜잭션에 대한 현실적 판단**: 마이크로서비스 환경에서 2PC(2-Phase Commit)의 결함을 이해하고, 비동기 Saga 및 Transactional Outbox 패턴을 능숙하게 설계할 수 있는가?
2. **트랜잭션 경계의 엄밀성**: 어디까지를 로컬 ACID로 묶고 어디부터를 최종 일관성(Eventual Consistency)으로 넘길지 비즈니스적/기술적 기준을 명확히 제시할 수 있는가?
3. **고비 단계(Pivot Step) 기반 복구 설계**: 취소가 불가능한 외부 결제 승인을 중심으로 '승인 전 롤백(보상 트랜잭션)'과 '승인 후 전진 복구(Forward Recovery)'를 구분하여 일관성을 유지할 수 있는가?

---

## 2. 단순한 답과 깨지는 곳

### 단순한 답 (The Naive Approach)
> "주문, 결제, 티켓 DB를 XA 기반 2단계 커밋(2PC)으로 묶어 하나의 글로벌 분산 트랜잭션으로 커밋합니다. 또는 분산 락을 잡고 주문 $\to$ 결제 $\to$ 티켓 발권을 동기 HTTP/gRPC로 순차 호출하며, 각 서비스는 자기 DB에 커밋한 직후 애플리케이션 코드에서 Kafka에 이벤트를 즉시 발행합니다. 발권이 실패하면 즉시 결제를 취소합니다."

### 어디서 깨지는가 (Failure Scenarios)

| 단순한 설계 | 부하/장애 상황에서의 붕괴 양상 | 아키텍처적 인과관계 및 정본 근거 |
| :--- | :--- | :--- |
| **2단계 커밋 (2PC / XA) 적용** | 분산 트랜잭션 코디네이터가 참여 노드들에게 준비(Prepare)를 묻고 합의하는 동안 모든 DB 행에 락이 묶인다. | 네트워크 RTT 증폭으로 트랜잭션 처리 시간이 수 밀리초에서 수 초로 폭증하며, 코디네이터 노드 장애 시 전체 DB가 락에 갇혀 멈춘다. 가용성이 극단적으로 떨어진다. (ADR-0028) |
| **동기 HTTP 체인 호출** | 주문 $\to$ 결제 $\to$ 발권이 동기 HTTP로 줄줄이 연결되면, 중간 네트워크 순단이나 일시 타임아웃 발생 시 전체 흐름이 깨진다. | 결제사는 돈을 뺐는데 주문 서비스는 타임아웃을 맞아 실패로 처리하는 불일치가 발생하고, 스레드 풀이 고갈된다. (K7 결함) |
| **DB 커밋 후 앱에서 Kafka 직접 발행** | `db.commit()` 성공 직후 `kafka.send()`를 호출하는 이른바 **이중 쓰기(Dual Write) 문제**가 발생한다. | DB 커밋 직후 서버 프로세스가 강제 종료(OOM, 배포 등)되면 이벤트가 영구 유실되고, 반대로 Kafka 발행 후 DB 커밋이 롤백되면 존재하지 않는 유령 이벤트가 발행된다. |
| **결제 승인을 동기 gRPC로 대기** | 주문 서비스가 결제 서비스의 승인 결과를 동기 gRPC로 무한정 대기한다. | 토스/포트원 등 외부 PG사의 승인 지연(네트워크 지연 시 최대 60초)에 모든 gRPC 커넥션과 워커 스레드가 결박되어 결제 접수 p99 150ms 예산(NFR-005)을 완전히 초과한다. (ADR-0140) |
| **발권 실패 시 무조건 결제 취소** | 티켓 서비스 일시 장애로 발권 API가 500을 뿜으면 즉시 외부 결제를 자동 취소 환불한다. | 사용자는 어렵게 티켓팅에 성공해 결제까지 마쳤는데 일시적인 내부 네트워크 오류로 표가 강제 취소되고 좌석이 다른 사람에게 넘어가 극심한 고객 민원이 폭증한다. (ADR-0106) |

---

## 3. 아키텍처 해법: 로컬 ACID + Transactional Outbox + Saga 오케스트레이션

PEAKET은 **트랜잭션 하나를 한 서비스의 한 데이터베이스 안으로 한정한다**. 서비스 사이는 **Saga**(여러 서비스에 걸친 일을 단계로 나누고, 실패하면 앞 단계를 되돌리는 방식), **Outbox**(보낼 사건을 업무 쓰기와 같은 트랜잭션으로 표에 적어 두는 방식), Kafka, 중복을 거르는 수신자를 함께 써서 맞춘다.

```
┌─────────────────────────────────┐
│ [purchase-svc (Saga 오케스트라)]│
│ • 주문 상태 전이 엔진           │
└────────────────┬────────────────┘
                 │
                 ├──(로컬 ACID 커밋)──▶ [purchase DB: seat_sale & outbox]
                 ├──(결제 승인 gRPC)───▶ [payment-svc: 결제 원장 & outbox]
                 └──(발권 지시 gRPC)───▶ [ticket-svc: 티켓 원장 & outbox]
                                                │
                                                ▼ (100ms 폴링 워커)
┌────────────────────────────────────────────────────────────────────────┐
│ [Kafka MSK (trade.* 토픽 계층)]                                        │
│ • 각 서비스 DB의 Transactional Outbox 릴레이가 acks=all로 안전 발행    │
└────────────────────────────────────────────────────────────────────────┘
```

| 서비스 | 트랜잭션 경계 | 원자성 및 이벤트 발행 |
| :--- | :--- | :--- |
| **purchase-svc** | 주문 생성, 좌석 판매 확정 | 업무 쓰기와 Outbox 행을 함께 커밋 |
| **payment-svc** | 결제 원장의 상태 변화 | 결제사의 답을 반영하는 트랜잭션에 결제 사건을 함께 적음 |
| **ticket-svc** | 발권, 양도, 기기 키 | 티켓 변경과 사건을 함께 적음 |

---

### 3.1 분산 데이터 일관성 스펙트럼

데이터의 비즈니스 중요도와 트래픽 특성에 따라 요구되는 일관성 수준을 차등화하여 시스템 복잡도를 최적화했다:

| 데이터 영역 | 일관성 수준 | 구체적 보장 메커니즘 |
| :--- | :---: | :--- |
| **좌석 판매 확정 (Hard Sale)** | **강한 일관성 (Strong)** | PostgreSQL 부분 유니크 인덱스 + 로컬 ACID 트랜잭션 |
| **좌석 임시 선점 (Soft Hold)** | **빠른 판정 + 최종 일관성** | Redis Lua 단일 스레드 직렬화 $\to$ Stream $\to$ Kafka $\to$ DB 감사 원장 적재 |
| **결제 승인 원장 및 환불** | **강한 일관성 + 멱등성** | 결제 DB 로컬 트랜잭션 + PG사 멱등키(`confirm-{orderId}`) + `payment.order_id UNIQUE` |
| **티켓 소유권 및 현장 입장** | **강한 일관성** | 티켓 DB 로컬 트랜잭션 + 비관적 행 잠금(`SELECT ... FOR UPDATE`) |
| **대기 순번, 관제 지표, 카탈로그** | **최종 일관성 (Eventual)** | CloudFront CDN 엣지 캐시, Redis 캐시, 1초 주기 백그라운드 집계 |

---

### 3.2 구매 길(Purchase Flow) 8단계 트랜잭션 경계

주문 생성부터 발권까지는 **저마다 커밋하는 여러 트랜잭션**으로 나뉜다. purchase-svc가 전체 차례를 이끈다:

| 순번 | 실행 서비스 | 대상 DB | 단일 로컬 ACID 트랜잭션에 담는 작업 | 응답 및 후속 조치 |
| :---: | :--- | :--- | :--- | :--- |
| **①** | purchase-svc | purchase DB | `purchase_order` 행 생성, `order_idempotency` 기록, `order_event` 1번(CREATED), Outbox 적재 | 클라이언트에 201 Created 반환 |
| **②** | purchase-svc | purchase DB | `payment_attempt` READY 행 생성, 기존 활성 시도 SUPERSEDED 처리 (주문당 1건 강제) | 결제창 SDK 오픈 |
| **③** | purchase-svc | purchase DB | `payment_attempt` ACCEPTED 전이, 결제 인증 정보 저장, 주문 Saga 시작 명령, Outbox 적재 | 클라이언트에 202 Accepted 반환 |
| **④** | purchase-svc | purchase DB | `seat_sale` PENDING 행 삽입, `purchase_quota` 조건부 갱신, 주문 RESERVED 전이, Outbox 적재 | 유니크 통과 주문만 승인 호출 |
| **⑤** | payment-svc | payment DB | 승인 명령을 받으면 `payment`(ACCEPTED)·`payment_event`·`payment_confirm_job`을 먼저 커밋한다. 그 뒤 트랜잭션 밖에서 결제사를 부르고, 답을 두 번째 트랜잭션으로 반영하며 Outbox에 적는다 | `payment.order_id UNIQUE`가 주문당 결제 하나를 지킨다. 결제사를 기다리는 동안 DB 연결을 쥐지 않는다 |
| **⑥** | purchase-svc | purchase DB | `seat_sale` SOLD, 주문 APPROVED, 발권 작업 `ticket_issue_job`, Outbox | 바로 발권을 부른다 |
| **⑦** | ticket-svc | ticket DB | `ticket_issue_guard`를 잠그고 `ticket_issue`와 `ticket`을 만든다 | 같은 주문을 다시 부르면 처음 결과를 준다 |
| **⑧** | purchase-svc | purchase DB | 주문 CONFIRMED, `ticket_issue_job` 삭제, Outbox | 화면이 예매 완료를 보인다 |

---

### 3.3 결제 승인 고비 단계(Pivot Step)와 전진 복구 (Forward Recovery)

Saga 패턴에서 **외부 PG 결제 승인은 실제 고객의 돈이 출금되는 되돌리기 가장 어려운 '고비 단계(Pivot Step)'**다. PEAKET은 고비 단계를 기준으로 전후 복구 전략을 명확히 양분했다:

```mermaid
sequenceDiagram
    autonumber
    actor User as "예매자 브라우저"
    participant Purchase as "purchase-svc (Saga)"
    participant PG as "PostgreSQL (purchase DB)"
    participant Payment as "payment-svc"
    participant PG_EXT as "토스페이먼츠 (외부 PG)"
    participant Ticket as "ticket-svc"

    Note over Purchase,PG: [1구간: 승인 전 단계 - 보상 트랜잭션 (Compensable)]
    Purchase->>PG: ④ 판매 확정 (seat_sale PENDING 삽입)
    alt 유니크 제약 위반 (경합 탈락)
        PG-->>Purchase: 23505 Unique Violation!
        Purchase->>User: 409 Conflict (승인 미호출, 과금 0원 종료)
    else 유니크 통과
        PG-->>Purchase: 커밋 성공
    end

    Note over Purchase,PG_EXT: [2구간: 고비 단계 (Pivot Step) - 외부 PG 결제 승인]
    Purchase->>Payment: ⑤ 승인 명령 gRPC (멱등키: confirm-{orderId})
    Payment->>PG_EXT: POST /v1/payments/confirm
    PG_EXT-->>Payment: 200 OK (카드 대금 승인 완료)
    Payment->>Payment: payment 원장 커밋 & Outbox 적재

    Note over Purchase,Ticket: [3구간: 승인 후 단계 - 전진 복구 (Forward Recovery)]
    Payment-->>Purchase: 승인 완료 이벤트 (Kafka trade.payments)
    Purchase->>PG: ⑥ 승인 반영 (seat_sale SOLD, ticket_issue_job 등록)
    
    rect rgb(255, 245, 245)
        Note over Purchase,Ticket: 발권 시도 중 일시적 장애 발생
        Purchase->>Ticket: ⑦ 발권 요청 (gRPC)
        Ticket-->>Purchase: 503 Service Unavailable (네트워크 타임아웃)
        Note over Purchase: 결제는 그대로 두고 ticket_issue_job으로 다시 시도<br/>(1초에서 두 배씩, 최대 60초 간격)
    end

    Purchase->>Ticket: ⑦ 발권 재시도 (동일 주문 ID)
    Ticket-->>Purchase: 200 OK (티켓 발권 완료)
    Purchase->>PG: ⑧ 발권 확인 (주문 CONFIRMED, 작업 행 삭제)
    Purchase-->>User: 200 OK (예매 및 발권 완료 안내)
```

| 단계 | 책임 서비스 | 실패 시 복구 정책 |
| :--- | :--- | :--- |
| **PENDING 확보** | purchase-svc | 유일 제약에 걸리면 되돌리고 실패로 끝낸다 (과금 없음) |
| **결제사 승인** | payment-svc | 답을 못 받으면 UNKNOWN으로 두고 결제사에 결제 하나를 물어 확정한다 |
| **승인 뒤** | purchase-svc | 발권을 다시 시도한다. 바로 취소하지 않는다 |

- **승인 전 단계 (Compensable Transaction)**:
  - 좌석을 못 얻거나 결제 제한 시간이 지나면 트랜잭션을 되돌리고 주문을 FAILED나 EXPIRED로 끝낸다. 돈을 받기 전이라 환불할 것이 없다.
- **승인 고비 단계 (Pivot Step)**:
  - 외부 결제사 호출 중 네트워크 응답이 끊기면 동일한 멱등키(`confirm-{orderId}`)로 재호출한다. 결제사 응답을 끝내 확인하지 못하면 상태를 `UNKNOWN`으로 두고 결제사 대사 조회를 통해 확정한다.
- **승인 후 단계 (앞으로 복구, ADR-0106)**:
  - 돈을 받은 뒤 발권이 잠깐 실패했다고 자동으로 취소하지 않는다. 어렵게 산 좌석을 우리 장애로 잃게 할 수 없어서다.
  - `ticket_issue_job`에 적어 1초부터 두 배씩, 최대 60초 간격 [가정]으로 다시 부른다. 60초가 넘으면 '발급 중' 알림과 경보를 낸다.
  - 승인 뒤 30분 [가정]이 발권 기한이다. 넘기면 가장 높은 경보(SEV1)를 내고 CS 건을 연다. 재시도는 이어지고, 사람이 확인해 발권할 수 없으면 환불한다.
  - 회차가 취소됐으면 되돌려야 한다. 이때는 `order_compensation`이 **발권을 먼저 막고**(ticket-svc `ticket_issue_guard`), 결제를 취소하고, 주문을 닫는 세 걸음을 차례로 한다(ADR-0355). 순서를 바꾸면 환불한 뒤 표가 나갈 수 있다.

---

### 3.4 Transactional Outbox 및 단일 폴링 릴레이 설계 (ADR-0116)

이중 쓰기(Dual Write) 문제를 제거하기 위해 모든 도메인 이벤트는 비즈니스 데이터와 동일한 DB 트랜잭션 내에서 `outbox` 테이블에 삽입된다:

```sql
-- DDL: Outbox 테이블 구조
CREATE TABLE outbox (
    id UUID PRIMARY KEY,            -- UUIDv7. 파티션 키이기도 하다
    seq BIGINT NOT NULL,            -- 보내는 순서 (시퀀스 outbox_seq)
    topic TEXT NOT NULL,            -- 예: trade.orders
    msg_key TEXT NOT NULL,          -- 파티션 키 (거래 사건은 회차 ID)
    payload BYTEA NOT NULL,         -- Avro로 줄인 값
    headers JSONB NOT NULL,         -- 요청 추적 머리
    sent_at TIMESTAMPTZ             -- 보낸 시각 (비면 아직)
) PARTITION BY RANGE (id);          -- 하루에 한 조각

CREATE INDEX ON outbox (seq) WHERE sent_at IS NULL;
```

#### 단일 폴링 릴레이 (Single Polling Relay) 채택 근거
PEAKET은 복잡한 Debezium CDC(Change Data Capture) 대신 **Kubernetes Lease 기반의 단일 활성 폴링 릴레이(Single Polling Relay)**를 채택했다:
1. **Debezium/WAL CDC 배제 이유**:
   - 복제 슬롯(DB가 '여기까지 읽어 갔다'를 기억하는 자리)에 기대는 방식은 읽는 쪽이 멈추면 변경 기록(WAL)이 디스크에 쌓인다. 상한을 걸 수 있지만, 그러면 슬롯이 깨져 다시 맞춰야 한다.
   - Kafka Connect와 자바 실행 환경을 하나 더 운영해야 하고, 로컬에서 재는 길과 운영 길이 달라진다.
2. **100ms 폴링 릴레이**:
   - 서비스마다 릴레이를 두 벌 띄우고 쿠버네티스 Lease로 하나만 보낸다. 100ms [가정]마다 `SELECT ... WHERE sent_at IS NULL ORDER BY seq LIMIT 500 FOR UPDATE`로 읽는다.
   - Kafka의 모든 복제본이 받았다고 한 뒤(`acks=all`) 같은 트랜잭션에서 `sent_at`을 적는다. 보낸 직후 죽으면 같은 사건이 다시 나가고, 받는 쪽이 `eventKey`로 거른다.
   - **순서**: Outbox 행은 트랜잭션의 마지막 문장으로 넣는다. 같은 주문을 고치는 뒤 트랜잭션은 앞이 커밋해야 진행하므로 `seq`가 더 크다. 서로 관계없는 사건 사이의 순서는 맞춰지지 않고, 쓰는 곳도 없다.
   - 보낸 지 3일 [가정] 지난 날짜의 조각은 통째로 지운다. 조각을 붙이고 떼는 일은 표 주인만 할 수 있어, 정비 역할은 주인 권한으로 도는 함수 둘만 부른다(ADR-0458).
3. **받는 쪽이 처리하지 못할 때 (ADR-0142)**:
   - 같은 사건이 다섯 번 [가정] 실패하면 `held_event`로 옮기고, 같은 주문의 뒤 사건도 함께 붙들어 둔다. 다른 주문은 계속 처리한다. 하나 때문에 파티션 전체가 멈추지 않게 하려는 것이다.

---

### 3.5 Push + Pull 폴백 메커니즘 (`BatchGetPayments`, ADR-0140)

Kafka 이벤트 브로커가 네트워크 폭주나 점검으로 인해 지연되더라도 핵심 예매 흐름은 중단되지 않는다:

```
[결제 승인 완료]
       │
       ▼
[Kafka trade.payments 이벤트가 5초 내 도착했는가?]
       │
       ├────(예: 정상 Push 경로)────▶ [이벤트 소비 즉시 처리 (주문 확정)]
       │
       └────(아니오: 지연/순단)─────▶ [purchase-svc -> payment-svc 직접 호출]
                                      (BatchGetPayments gRPC Pull 폴백)
                                              │
                                              ▼
                                      [결제 원장 상태 대조 후 주문 확정]
```

| 전달 경로 | 메커니즘 | 보장 SLA |
| :--- | :--- | :--- |
| **주 경로 (밀기)** | Kafka 사건 | 평소 결과가 오는 길 |
| **보조 경로 (당기기)**| `BatchGetPayments` | 사건이 늦을 때 확정이 멈추지 않게 한다. 쓰이면 그 자체가 경보다 |

- **5초가 지나면 묻는다**: 승인 명령을 넘긴 지 5초 [가정]가 지나도 결과를 반영하지 못한 주문을 1초마다 모아, 한 번에 100건 [가정]까지 `BatchGetPayments`로 묻는다.
- **쓰기 인스턴스 직접 조회**: payment-svc는 읽기 복제본(Replica)의 복제 지연으로 방금 승인된 결과를 놓치는 일이 없도록, 마스터(쓰기) 인스턴스에서 원장을 직접 조회한다.
- **순번 기반 멱등 반영**:
  ```sql
  UPDATE purchase_order 
  SET status = 'APPROVED', payment_event_seq = $event_seq 
  WHERE id = $order_id AND payment_event_seq < $event_seq;
  ```
  - Push 이벤트와 Pull 결과 조회가 동시에 도달하더라도, `payment_event_seq` 순번 대조를 통해 나중에 도착한 중복 요청은 0행 업데이트로 안전하게 무시된다.

---

## 4. 트레이드오프와 버린 대안 (Tradeoffs & Alternatives)

| 설계 결정 | 얻는 것 (Gains) | 치르는 값 (Costs) |
| :--- | :--- | :--- |
| **서비스 안 트랜잭션 + Saga** | 서비스끼리 잠금을 함께 쥐지 않고, 따로 배포한다 | 맞춰지기 전까지 잠깐 어긋난다. 되돌리기와 다시 하기를 직접 만들어야 한다 |
| **폴링 Outbox 릴레이** | 변경 기록이 쌓여 디스크가 차는 위험이 없고, 로컬과 운영이 같은 코드다 | 최대 100ms쯤 늦고, `sent_at`을 적는 쓰기가 는다 |
| **승인 뒤 앞으로 복구** | 우리 장애로 산 표를 잃지 않는다 | 발권이 늦는 동안을 알리고 지켜봐야 한다 |
| **결과 밀기 + 당기기** | Kafka가 멈춰도 승인된 결제가 주문으로 이어진다 | 같은 결과가 두 길로 올 수 있어 순번으로 거른다 |

### 버린 대안

1. **데이터베이스 샤딩 및 분산 2PC (ADR-0028)**:
   - 판매 확정은 초당 약 28건, 결제 피크는 300 TPS로 산정했다. 한 대로 받을 수 있다고 본 양이라, 여러 DB에 걸친 커밋을 들여올 까닭이 없다.
2. **Debezium 기반 CDC 릴레이 (ADR-0116)**:
   - 복제 슬롯을 지켜봐야 하고 부품이 는다. 릴레이 지연이 결제 길에서 p99 200ms [가정]를 넘으면 다시 견준다.
3. **PostgreSQL LISTEN/NOTIFY 연동**:
   - 이벤트 발생 즉시 릴레이를 깨우기 위해 `LISTEN/NOTIFY`를 검토했으나, 커넥션을 지속 점유해야 하므로 PgBouncer 트랜잭션 풀링 환경과 충돌한다.
4. **발권 실패 시 즉시 결제 취소 (ADR-0106)**:
   - 카드 결제까지 마친 표를 우리 쪽 지연 때문에 취소하지 않는다. 발권할 수 없다고 사람이 확인했을 때만 환불한다.

---

## 5. 핵심 꼬리 질문 5단 방어 (Staff Interview Q&A)

| 질문 단계 | 심층 질문 | 방어 논리와 기술적 근거 | 관련 정본 |
| :--- | :--- | :--- | :--- |
| **1단: 왜 (Why)** | 왜 2단계 커밋을 쓰지 않았나요? | 모든 참여자가 준비를 마칠 때까지 잠금을 쥐고, 조정자가 멈추면 잠금이 풀리지 않은 채 남습니다. 우리는 한 서비스 안의 트랜잭션으로 자르고, 사이는 다시 해도 결과가 같은 호출과 사건으로 잇습니다. | ADR-0028, `docs/data.md` §4 |
| **2단: 대안 (Alternatives)** | 널리 쓰는 Debezium 대신 왜 폴링인가요? | 읽는 쪽이 멈추면 DB에 변경 기록이 쌓이는 위험과, 자바 부품을 더 운영하는 부담 때문입니다. 100ms마다 읽는 것으로 우리 지연 예산에 듭니다. 바꿀 기준도 정해 두었습니다. 결제 길의 릴레이 지연 p99가 200ms를 넘으면 다시 봅니다. | ADR-0116 |
| **3단: 장애 대응 (Resilience)** | 결제 뒤 발권 서비스가 멈추면 취소해야 하지 않나요? | 잠깐의 장애라면 다시 부르는 편이 고객에게 낫습니다. 작업을 DB에 적어 두고 30분 동안 다시 시도하고, 그래도 안 되면 사람이 봅니다. 회차 취소처럼 되돌려야 할 때는 발권부터 막고 환불합니다. | ADR-0106, ADR-0355 |
| **4단: 수치 근거 (Numbers)** | Kafka가 멈춰 모두 당기기로 몰리면 payment DB가 버티나요? | 결과를 기다리는 주문을 승인 초당 300건 × 10초쯤으로 보고, 한 주문을 5초마다 묻습니다. 주문으로 세면 초당 수백 건이고, 100건씩 묶으니 호출은 초당 몇 번입니다. 추정이고 아직 재지 않았습니다. | ADR-0140 |
| **5단: 실측과 검증 (Verification)** | 중복이나 순서 뒤집힘에도 맞는지 어떻게 확인했나요? | 같은 사건을 두 번 넣거나 차례를 바꿔 넣는 통합 시험이 순번 조건을 지키는지 봅니다. 개인 PC의 Kafka에서 초당 5,900건을 섞어 보냈을 때 보내기 p99는 약 7.8ms였습니다(ADR-0176). 결제 서비스까지 거친 300 TPS는 유효하게 재지 못했고, 장애를 넣은 세 번의 실행에서 이중 결제와 좌석 누수는 없었습니다. | `docs/perf-ledger.md` §5, docs/review/measurements/F-08-8-after.md §6 |

---

## 6. 30초 아키텍처 브리핑 (Staff Engineer Summary)

> "트랜잭션은 한 서비스의 한 DB 안에서 끝냅니다. 서비스 사이에는 보낼 사건을 같은 트랜잭션에 적어 두고, 릴레이가 Kafka로 보냅니다.  
> 기준은 돈이 움직이는 순간입니다. 승인 전에 실패하면 되돌리고 끝냅니다. 승인 뒤에 발권이 실패하면 취소하지 않고 다시 시도합니다.  
> 되돌려야 할 때는 발권을 먼저 막고 환불합니다. 사건이 늦으면 직접 물어 확인하고, 처리하지 못한 사건은 버리지 않고 따로 붙들어 둡니다."

---

## 7. 정본에서 읽을 곳

1. [docs/data.md](../../data.md) §4: 일관성 스펙트럼 및 트랜잭션 경계 1~15번 매트릭스
2. [docs/data.md](../../data.md) §4의 7번(Outbox 릴레이 아키텍처), 15번(보류 테이블)
3. [docs/features/payment.md](../../features/payment.md) §2(결제 시퀀스 플로우) 및 §3 전이 표(T1~T26)
4. [ADR-0116](../../adr/0116-single-polling-outbox-relay-drop-debezium-place-pgbouncer-schema-registry.md): 단일 폴링 Outbox 릴레이 채택 및 Debezium 배제
5. [ADR-0140](../../adr/0140-payment-result-pull-fallback-when-kafka-is-late.md): Kafka 지연 시 결제 결과 Pull 폴백 메커니즘
6. [ADR-0106](../../adr/0106-forward-recovery-after-payment-approval-ticket-issue-retry.md): 결제 승인 후 티켓 발권 전진 복구
7. [ADR-0142](../../adr/0142-consumer-key-concurrency-held-events-client-required-settings.md): 키 단위 병렬 컨슈머 및 멱등 처리
8. [ADR-0028](../../adr/0028-postgres-no-sharding-cell-scaling.md): 단일 인스턴스 스케일업 및 2PC/샤딩 배제

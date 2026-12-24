# DB 설계 편 7: 인덱스와 쿼리 (Indexes, Query Plans & Optimization)

- **핵심 아키텍처 원칙**: 테이블 컬럼이 아닌 쿼리 패턴 주도 인덱스 설계, 쓰기 증폭 억제 및 HOT(Heap-Only Tuples) 최적화, 부분 유니크 인덱스를 통한 비즈니스 불변식 강제, 회차 규모 편차(500~50,000석)에 대응하는 맞춤 쿼리 플랜 통제
- **관련 설계 정본**: [docs/data.md](../../data.md) §5(인덱스 표준 원칙)·§5.1(쿼리-인덱스 정본 표)·§5.2(실행 계획 규칙 및 진단), [docs/observability.md](../../observability.md) §8(DB 진단 설정), ADR-0086, ADR-0094, ADR-0114, ADR-0140
- **함께 읽기**: [한 판 문서](../01-system-design.md) 3단계, [DB 설계 편 3: 핵심 테이블과 관계](03-core-tables.md), [DB 설계 편 4: 같은 좌석을 두 번 팔지 않기](04-no-double-sale.md), [DB 설계 편 9: 커질 때: 표 나누기와 복제본](09-scaling.md)

---

## 1. 면접관의 질문

> **면접관**: "5년 동안 주문 1,700만 건, 티켓 3,500만 장이 누적되는 대규모 환경에서 인덱스를 어떻게 설계하십니까? 쓰기가 빈번한 핫패스 테이블에서 인덱스 오버헤드는 어떻게 통제하며, 운영 중 특정 쿼리가 갑자기 느려졌을 때 실행 계획(EXPLAIN)을 어떤 순서로 진단하고 튜닝하시겠습니까?"

면접관은 다음 세 가지 데이터베이스 엔지니어링 역량을 집중 검증한다:
1. **쿼리 주도 인덱스 설계(Query-Driven Indexing)**: 단순 컬럼 나열이 아닌 실제 서비스 쿼리 패턴(점 조회, 커서 페이지네이션, 기한 쓸기, 커버링 집계)에 최적화된 복합·부분 인덱스를 도출할 수 있는가?
2. **PostgreSQL 내부 엔진 메커니즘 이해**: B-Tree 인덱스 유지 비용, HOT(Heap-Only Tuples) 갱신 조건, 가시성 맵(Visibility Map)과 Index Only Scan, Prepared Statement의 일반 플랜(Generic Plan) 캐싱 리스크를 제어할 수 있는가?
3. **체계적인 쿼리 플랜 진단 및 회귀 방어**: `auto_explain`, `pg_stat_statements`, `pg_stat_user_indexes`를 활용한 운영 진단 역량과 CI/CD 단계의 쿼리 플랜 회귀 테스트 체계를 갖추었는가?

---

## 2. 단순한 답과 깨지는 곳

### 단순한 답 (The Naive Approach)
> "WHERE 절이나 ORDER BY에 자주 등장하는 컬럼마다 단일 B-Tree 인덱스를 생성합니다. 쿼리는 Drizzle이나 Prisma 같은 ORM이 생성하는 기본 쿼리를 그대로 사용하며, 테이블이 커지면 무조건 월 단위 파티셔닝을 적용합니다. 쿼리가 느려지면 운영 DB에서 직접 EXPLAIN을 돌려보고 누락된 인덱스를 추가합니다."

### 어디서 깨지는가 (Failure Scenarios)

| 단순한 설계 방식 | 대규모 운영 환경에서 깨지는 이유 | 아키텍처 근거 |
| :--- | :--- | :--- |
| **자주 쓰이는 컬럼마다 인덱스 추가** | 인덱스마다 INSERT·UPDATE 비용이 붙는다. 인덱스가 걸린 칸을 바꾸면 HOT 갱신(인덱스를 고치지 않고 같은 페이지 안에서 끝내는 갱신)도 되지 않는다 | 쓰기가 많은 `seat_sale`·`purchase_order`·Outbox는 인덱스를 아낀다 (`ADR-0086`) |
| **ORM 동적 바인딩(`$1`) 기본 쿼리 사용** | 조건 값을 매개변수(`WHERE status = $1`)로 넘기면, 계획을 세울 때 값이 정해지지 않아 조건부 인덱스를 쓸 수 있는지 확인하지 못한다 | `docs/data.md` §5.2 (`ADR-0086`) |
| **모든 회차에 같은 실행 계획** | 같은 문장을 되풀이하면 PostgreSQL이 값과 상관없는 일반 계획을 쓸 수 있다. 500석 회차에 맞던 계획이 5만 석 회차에는 맞지 않는다 | `docs/data.md` §5.2 (`ADR-0086`) |
| **날짜 계산에 식 인덱스** | `starts_at - interval '24 hours'`는 시간대에 따라 값이 달라질 수 있는 함수라 인덱스 식으로 쓸 수 없다 | `ADR-0064` |
| **표가 크다고 월 파티션부터** | 파티션 키가 없는 `order_id` 조회가 모든 조각을 뒤진다 | `ADR-0114` |
| **이름 검색에 단순 `pg_trgm` 적용** | 세 글자가 안 되는 이름이나 초성에서는 조각을 만들지 못한다 | `ADR-0094` |

---

## 3. 아키텍처 해법: 쿼리 주도 인덱스 설계와 실행 계획 통제

인덱스는 표의 칸이 아니라 **실제로 도는 쿼리**에서 출발해 정한다. 쿼리마다 인덱스와 기대하는 실행 계획(DB가 쿼리를 처리할 순서)을 [docs/data.md](../../data.md) §5.1 표에 적는다. 새 쿼리를 더하면 그 표에 줄을 더한다. 표의 기대 계획은 대부분 아직 큰 데이터에서 재지 않았다.

### 3.1 쿼리 패턴별 핵심 인덱스 설계 매트릭스

| 쿼리 패턴 및 목적 | 대표 쿼리 (소유 서비스) | 최적화 인덱스 정의 | 기대 실행 계획 (Target Plan) | 핵심 설계 근거 및 최적화 기법 |
| :--- | :--- | :--- | :--- | :--- |
| **1. 하나 찾기** | 결제 결과 조회 (`purchase`, `payment`) | 기본 키,<br/>`payment (order_id) UNIQUE` | `Index Scan` | 표를 나누지 않아 한 인덱스만 찾는다 |
| **2. 이어 보기** | 마이 티켓 목록 (`ticket`)<br/>`WHERE account_id = $1 AND id < $2 ORDER BY id DESC LIMIT 50` | `ticket (account_id, id)` | `Limit → Index Scan Backward` | OFFSET 없이 마지막으로 본 ID부터 읽는다 |
| **3. 표를 안 읽는 조인** | 스캐너 티켓 목록 (`ticket`) | `ticket (event_id) INCLUDE (seat_id, gate_zone, status, version)` | `Nested Loop Left Join` 안쪽<br/>`Index Only Scan` | 필요한 칸을 인덱스에 함께 담는다. 최근 바뀐 페이지는 표도 읽는다 |
| **4. 표를 안 읽는 집계** | 정산 합계 (`payment`) | `payment (event_id, pg) INCLUDE (amount, status, approved_at)` | `GroupAggregate → Index Only Scan` | 금액 합을 인덱스만으로 낸다 |
| **5. 살아 있는 판매 유일** | 판매 확정 (`purchase`) | `seat_sale (event_id, seat_id) WHERE status IN ('PENDING', 'SOLD')` | 유일 제약 | 오버셀의 마지막 방어선. 취소한 행은 빠진다 |
| **6. 기한 쓸기** | 결과를 모르는 결제 다시 묻기 (`payment`) | `payment (next_query_at) WHERE status IN ('UNKNOWN', 'AWAITING_DEPOSIT')` | `Limit → LockRows → Index Scan` | 기다리는 행만 인덱스에 두어 작게 유지한다 |
| **7. 작업 나눠 갖기** | 알림 발송 (`core`)<br/>`... FOR UPDATE SKIP LOCKED` | `notification_job (next_attempt_at) WHERE status IN ('PENDING', 'RETRYING')` | `Limit → LockRows → Index Scan` | 다른 워커가 잡은 행을 건너뛴다 |
| **8. 앞부분 찾기** | 공연·아티스트 검색 (`core`) | `search_term`의 정규화한 이름에 `text_pattern_ops` | `Index Scan` | `LIKE '아이유%'`를 범위로 찾는다. 첫 구현의 측정은 [편 2](02-choose-stores.md) §6 |

---

### 3.2 부분 유니크 인덱스(Partial Unique Index)가 하는 일

판매가 겹치지 않게 지키는 인덱스는 `seat_sale`의 부분 유니크 인덱스다:

```sql
CREATE UNIQUE INDEX seat_sale_active_key
ON seat_sale (event_id, seat_id)
WHERE status IN ('PENDING', 'SOLD');
```

```
┌─────────────────────────────────┐
│ [seat_sale 테이블 힙 (물리 디스크)│
│ • Row 1: event_1, seat_42, status='RETURNED' (취소표)                │
│ • Row 2: event_1, seat_42, status='PENDING' (새 구매자 홀드 선점)    │
│ • Row 3: event_1, seat_43, status='SOLD' (판매 확정)                 │
└────────────────┬────────────────┘
                 │ (인덱싱 조건 분기)
                 ▼
┌────────────────────────────────────────────────────────────────────────┐
│ [부분 유니크 인덱스 (seat_sale_active_key)]                            │
│ • CREATE UNIQUE INDEX ... WHERE status IN ('PENDING', 'SOLD')          │
│ • 인덱스 엔트리:                                                       │
│   - (event_1, seat_42) ──▶ Row 2 가리킴                                │
│   - (event_1, seat_43) ──▶ Row 3 가리킴                                │
│ • Row 1(RETURNED)은 인덱스에 포함되지 않아 취소표 재판매 즉각 허용      │
└────────────────────────────────────────────────────────────────────────┘
```

| 인덱스 구분 | 색인 대상 및 조건 | 성능 및 공간 최적화 효과 |
| :--- | :--- | :--- |
| **부분 유니크 인덱스** | `WHERE status IN ('PENDING', 'SOLD')` | 취소 이력을 남기면서 살아 있는 판매의 겹침을 막는다 |
| **크기** | 살아 있는 판매만 색인 | 취소된 행만큼 작다. 판매가 끝난 회차의 SOLD 행은 계속 남는다 |

- **취소 이력 보존**: 좌석이 취소(`RETURNED`)되면 조건에 맞지 않아 새 버전의 행은 인덱스에 들지 않는다.
- **겹친 판매 거절**: 두 트랜잭션이 같은 좌석에 `PENDING` 행을 넣으면, 뒤에 온 쪽이 앞의 커밋을 기다렸다가 `duplicate key value violates unique constraint` 오류를 받는다.
- **조건은 글자까지 같게**: 인덱스 조건의 문자열과 코드의 상태 이름이 어긋나면 방어선이 조용히 사라진다. 그래서 상태 칸마다 CHECK를 걸고, 코드의 목록과 같은지 CI가 본다.

---

### 3.3 HOT 갱신과 자동 청소

PostgreSQL은 행을 고칠 때 새 버전을 쓰고 옛 버전을 나중에 치운다. 인덱스가 걸린 칸이 그대로이고 같은 페이지에 자리가 있으면 인덱스를 고치지 않는다. 이것이 HOT(Heap-Only Tuple) 갱신이다.

1. **`seat_sale`과 `seat_hold`는 HOT가 안 된다**:
   - 상태가 바뀌면 부분 인덱스의 조건 칸이 바뀌기 때문이다. 옛 버전이 쌓이므로 자동 청소를 더 자주 돌리려 한다. 설계 값은 `seat_hold`의 `autovacuum_vacuum_scale_factor` 0.02 [가정](기본 0.2)다.
2. **`purchase_quota`는 HOT가 된다**:
   - `used`에는 인덱스가 없다. 페이지에 빈자리를 남기는 `fillfactor`를 낮추면 더 잘 된다.
3. **아직 적용하지 않았다**:
   - 두 설정은 마이그레이션에 넣지 않았다. 월별로 나눈 표는 부모에 걸 수 없어 조각을 만들 때 걸어야 하고, 값은 재 보고 정하기로 했다(docs/data.md §4 구현 글).

---

### 3.4 Prepared Statements & Custom Plans 통제

같은 문장을 여러 번 돌리면 PostgreSQL은 매번 값에 맞춘 계획 대신 값과 상관없는 일반 계획을 쓸 수 있다.

- **문제점**: 회차마다 행 수가 500에서 5만까지 다르다. 작은 회차에는 표를 다 훑는 편이 낫고, 큰 회차에는 인덱스가 낫다.
- **해법 (ADR-0086)**: 스캐너 목록, 일괄 환불, 정산 합계처럼 회차 크기에 크게 좌우되는 쿼리는 트랜잭션 첫 문장에서 맞춤 계획을 쓰게 한다:
  ```sql
  SET LOCAL plan_cache_mode = force_custom_plan;
  ```

---

## 4. 쿼리 플랜 회귀 검증 파이프라인

인덱스가 빠지거나 조건이 어긋난 변경을 배포 전에 잡으려고 **두 가지 시험을 설계했다**. 가벼운 쪽은 여러 통합 시험에 들어 있고, 5년치로 도는 쪽은 아직 돌리지 않았다(wbs 2.12.1, BUILD_ORDER HOT-460).

```
[SQL을 바꾸는 변경]
        │
        ▼
[1. 가벼운 판] 실제 PostgreSQL을 띄운 통합 시험
  • enable_seqscan = off로 두고 기대한 인덱스를 쓰는지만 본다
        │
        ▼
[2. 전체 판 (설계, 아직 안 돌림)] 합성 5년치
  • 주문 약 1,700만·티켓 약 3,500만과 자식 표
  • 계획의 모양과 비용을 직전 기준과 견준다
```

| 검증 단계 | 환경 | 찾는 것 |
| :--- | :--- | :--- |
| **1단계** | 적은 데이터, `SET enable_seqscan = OFF` | 인덱스가 없거나 조건이 맞지 않는 쿼리 |
| **2단계** | 합성 5년치 (로컬 PC 야간 작업으로 계획) | 데이터가 쌓이면 바뀌는 계획 |

1. **가벼운 판**: 적은 데이터에서는 작은 표를 다 훑는 계획이 맞을 수 있어 비용은 견주지 않는다. 판매 상태, 결제 Saga, 입장 마감 같은 시험이 이렇게 확인한다.
2. **전체 판**: 데이터 만들기와 비교 도구가 남은 일이다. 그전까지 '5년치에서 빠르다'고 말하지 않는다.
3. **운영 진단 설정 (`docs/observability.md` §8)**: `pg_stat_statements`로 쿼리별 시간과 횟수를, `auto_explain`으로 느린 쿼리의 계획을 남긴다. 매개변수 값은 개인정보라 남기지 않는다.

## 5. 트레이드오프와 버린 대안 (Tradeoffs & Alternatives)

| 설계 결정 | 얻는 이점 (Gains) | 치르는 대가 (Costs) 및 완화책 |
| :--- | :--- | :--- |
| **쿼리-인덱스 표를 정본으로** | 쿼리마다 왜 이 인덱스가 있는지 남는다 | 쿼리를 더할 때마다 표와 근거를 함께 고쳐야 한다 |
| **상수 조건의 부분 인덱스** | 기다리는 행만 담아 작다 | 코드에서 매개변수 대신 상수로 조건을 써야 한다 |
| **쓰기 많은 표의 인덱스 절약** | 쓰기 비용을 줄인다 | 드문 조회는 읽은 뒤 거르거나, 근거를 적고 예외로 하나 더한다 |
| **맞춤 계획 강제 (`force_custom_plan`)** | 회차 크기에 맞는 계획을 쓴다 | 실행마다 계획 세우는 시간이 든다 |

### 버린 대안

1. **운영 중 즉시 `DROP INDEX` 실행 금지 (ADR-0086)**:
   - 읽기까지 막는 잠금을 잡으므로 `DROP INDEX CONCURRENTLY`를 쓴다.
2. **상시 힌트(`pg_hint_plan`) 및 플랜 고정 배제**:
   - 데이터 분포가 변경되었을 때 고정된 플랜이 시스템을 망가뜨리는 사태를 방지하기 위해 힌트 확장은 로컬 진단 환경에만 한정하고 운영 환경 적용 금지.
3. **Enum 타입 도입 배제 (ADR-0086)**:
   - PostgreSQL의 `CREATE TYPE AS ENUM`은 값 삭제 및 변경이 불가능하고 DDL 마이그레이션 락을 유발하므로, `text` 타입과 `CHECK (status IN (...))` 제약조건 표준으로 통일.

---

## 6. 핵심 꼬리 질문 5단 방어 (Staff Interview Q&A)

| 질문 단계 | 심층 질문 | 방어 논리와 기술적 근거 | 관련 정본 |
| :--- | :--- | :--- | :--- |
| **1단: 왜 (Why)** | `seat_sale`에 왜 부분 유니크 인덱스인가요? | 취소한 판매를 지우지 않고 남기면서 같은 좌석을 다시 팔아야 하기 때문입니다. 살아 있는 상태(`PENDING`, `SOLD`)끼리만 유일하면 두 요구가 함께 됩니다. | `docs/data.md` §5, `ADR-0086` |
| **2단: 대안 (Alternatives)** | 왜 `LIMIT ... OFFSET`을 쓰지 않나요? | OFFSET은 건너뛸 행도 읽고 버립니다. 쌓이는 목록은 마지막으로 본 ID부터 읽어 뒤로 가도 비용이 같습니다. 예외는 한 사람의 문의처럼 행이 몇 줄뿐인 목록입니다. | `docs/data.md` §5.1 |
| **3단: 장애 대응 (Resilience)** | ORM이 부분 인덱스를 못 타게 만드는 일은 어떻게 막나요? | 조건을 `sql`로 상수로 적습니다. 통합 시험에서 순차 스캔을 끈 채 계획을 떠서 기대한 인덱스가 나오는지 봅니다. | `docs/data.md` §5.2, `ADR-0086` |
| **4단: 수치 근거 (Numbers)** | 커버링 인덱스로 얼마나 빨라졌나요? | 숫자로 답할 수 없습니다. 5만 석 회차에서 표 읽기를 줄이려고 넣었지만 전후를 재지 않았습니다. 볼 값은 정해 두었습니다. 안쪽 노드의 반복 수, 버퍼 수, 표를 다시 읽은 수(Heap Fetches)입니다. | `docs/data.md` §5.1 |
| **5단: 실측과 검증 (Verification)** | 5년치 데이터에서 확인했나요? | 아직입니다. 일부 쿼리만 로컬에서 쟀습니다. 예를 들어 파트너 알림함은 판매자 200명·알림 32만 줄에서 기대한 계획이 나왔고, 긴급 공지 넣기는 판매자 5,000곳에 약 0.7초였습니다. 전체 회귀 시험은 남은 일로 적어 두었습니다. | `docs/data.md` §5.1, `docs/BUILD_ORDER.md` HOT-460 |

---

## 7. 30초 아키텍처 브리핑 (Staff Engineer Summary)

> "인덱스는 쿼리에서 출발해 정하고, 왜 있는지를 표 하나에 모읍니다.  
> 가장 중요한 것은 `seat_sale`의 부분 유니크 인덱스입니다. 취소 이력을 남기면서 살아 있는 판매의 겹침을 막습니다.  
> 회차 크기가 100배까지 달라 일부 쿼리는 맞춤 계획을 쓰게 했습니다. 다만 5년치 데이터에서의 회귀 시험은 아직이라, 지금 말할 수 있는 것은 설계와 작은 데이터에서의 확인까지입니다."

---

## 8. 정본에서 읽을 곳

1. [docs/data.md](../../data.md) §5: 인덱스 표준 원칙 및 좌석 상태 전이 규칙
2. [docs/data.md](../../data.md) §5.1: 핵심 18대 쿼리-인덱스 매트릭스 및 기대 실행 계획
3. [docs/data.md](../../data.md) §5.2: 실행 계획 규칙, 일반 플랜 방어 및 진단 절차
4. [docs/observability.md](../../observability.md) §8: 데이터베이스 진단 파라미터 (`auto_explain`, `pg_stat_statements`)
5. [ADR-0086](../../adr/0086-query-index-rules-plan-diagnostics-data-pattern-gaps.md): 쿼리-인덱스 표준 및 계획 진단
6. [ADR-0114](../../adr/0114-no-monthly-partitions-for-order-payment-ticket-batched-retention-delete.md): 비파티셔닝 테이블의 B-Tree 인덱스 유지 관리
7. [ADR-0094](../../adr/0094-search-redesign-autocomplete-read-model-search-port.md): 검색 읽기 모델 및 B-Tree 접두사 검색
8. [ADR-0064](../../adr/0064-sales-end-24h-before-start.md): 회차 생애주기 조건식 및 인덱스 제약

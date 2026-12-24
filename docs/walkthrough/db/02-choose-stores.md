# DB 설계 편 2: 저장소 고르기 (Store Selection & Rejected Alternatives)

- **핵심 아키텍처 원칙**: 데이터의 비즈니스 임팩트와 가변성에 맞춘 다중 저장소(Multi-Store) 역할 분담, 최소한의 검증된 기술 스택 유지, 기각된 대안에 대한 정량적 기술적 근거 확보
- **관련 설계 정본**: [docs/data.md](../../data.md) §1(저장소 지도 및 엔진 버전)·§4(데이터별 일관성 요구), [docs/architecture.md](../../architecture.md) §3(서비스별 DB 원칙)·§6.1(기술 선정 및 기각 사유), [docs/infra.md](../../infra.md) §6(저장소별 RPO/RTO), ADR-0004, ADR-0014, ADR-0021, ADR-0028, ADR-0042, ADR-0083, ADR-0094, ADR-0101, ADR-0109, ADR-0115
- **함께 읽기**: [한 판 문서](../01-system-design.md) 15단계, [DB 설계 편 1: 무엇을 얼마나 저장하나](01-what-and-how-much.md), [DB 설계 편 3: 핵심 테이블과 관계](03-core-tables.md), [DB 설계 편 12: 전체 지도](12-whole-map.md)

---

## 1. 면접관의 질문

> **면접관**: "PEAKET은 어떤 데이터 저장소들을 채택했으며 각 저장소의 책임은 무엇입니까? 단일 RDBMS로 모든 것을 처리하지 않고 다중 저장소를 선택한 이유는 무엇이며, 반대로 NoSQL이나 전용 검색 엔진(Elasticsearch, MongoDB, Cassandra)을 더 늘리지 않고 배제한 기술적 기준은 무엇입니까?"

면접관은 다음 세 가지 아키텍처 판단력을 평가한다:
1. **저장소 특성 매핑 역량**: 돈/원장(ACID), 실시간 경합(빠른 메모리 원자성), 대규모 이벤트 집계(OLAP), 정적 파일 서빙의 특성을 파악하고 최적의 엔진을 매핑할 수 있는가?
2. **PostgreSQL 선정 및 MySQL 기각의 기술적 깊이**: 단순한 선호도가 아닌 엔진 내부 동작(부분 인덱스, 트랜잭션 DDL, 타임아웃 제어) 관점에서 PostgreSQL을 정당화할 수 있는가?
3. **기술 스택 다이어트(Tech Stack Diet) 원칙**: 유행하는 분산 DB(CockroachDB, MongoDB, Cassandra, ES)의 운영 비용과 분산 트랜잭션 손실을 계산하고, 왜 기존 저장소(PostgreSQL JSONB, ClickHouse, 메모리 사전)로 대체했는지 방어할 수 있는가?

---

## 2. 단순한 답과 깨지는 곳

### 단순한 답 (The Naive Approach)
> "단순성이 최고이므로 PostgreSQL 단일 클러스터 하나에 대기열, 좌석 선점, 결제 원장, 로그 분석까지 전부 집어넣겠습니다. 아니면 반대로 최신 유행 기술을 모두 도입하여 대기열은 Redis, 좌석은 DynamoDB, 상품 정보는 MongoDB, 검색은 Elasticsearch, 로그 분석은 Cassandra, 글로벌 확장은 CockroachDB로 각각 전용 분산 저장소를 구축하겠습니다."

### 어디서 깨지는가 (Failure Scenarios)

| 접근법 | 티켓팅에서 깨지는 이유 | 아키텍처 근거 |
| :--- | :--- | :--- |
| **PostgreSQL 하나로 좌석 홀드** | 좌석 하나에 1,000명이 몰리면 행 잠금 뒤에 줄을 선 요청이 연결을 쥐고 기다린다 (목표: p99 50ms) | `ADR-0014`, NFR-003 |
| **PostgreSQL 하나로 대기열 상태** | 초당 약 5.4만 건의 조회가 거래 쓰기와 같은 연결을 다툰다 | `architecture §9.1`, `ADR-0002` |
| **PostgreSQL 하나로 실시간 분석** | 쏟아지는 사건을 거래 DB에 함께 쓰고 훑으면 결제 쓰기와 디스크·메모리를 다툰다 | `ADR-0042`, NFR-009 |
| **Redis만으로 판매 확정** | Redis 복제는 비동기라 장애 조치 때 마지막 수백 ms의 쓰기를 잃을 수 있고, 팔린 좌석이 다시 비어 보인다 | `ADR-0014`, `data.md §4` |
| **상품 카탈로그에 MongoDB 도입** | 상품 하나 때문에 백업·복구·보안을 따로 운영하고, 상품과 재고를 한 트랜잭션으로 쓰지 못한다 | `ADR-0101` (D25) |
| **공연 검색에 Elasticsearch 도입** | 찾을 공연이 1~2만 건인데 클러스터 하나를 따로 운영하고, 판매가 취소된 공연이 검색에 늦게까지 남는다 | `ADR-0094` |
| **글로벌 확장에 CockroachDB 도입** | 서울 한 리전에서만 쓰는데 여러 노드가 합의하는 시간이 쓰기마다 붙는다 | `ADR-0021` |

---

## 3. 아키텍처 해법: 저장소 선정 의사결정 트리

PEAKET은 '데이터 유실 시 비즈니스 파급력'과 '밀리초 단위 핫패스 판정 여부'를 기준으로 저장소를 결정하는 **체계적 의사결정 흐름(Decision Flow)**을 정의한다.

```
[Q1. 틀리거나 유실되면 돈·좌석·소유권에 법적 분쟁이 생기는가?]
         │ (예)
         ▼
[PostgreSQL 18.x] ──▶ ACID 원장, 부분 유니크 인덱스로 오버셀 0건
         │ (아니오)
         ▼
[Q2. 밀리초(ms) 단위 핫패스 빠른 판정이 필요한가?]
         │ (예)
         ▼
[Valkey 8.1+ (Redis)] ▶ 비트맵 Lua 1선 Soft Hold, 순번 발급 카운터
         │ (아니오)
         ▼
[Q3. 대량 이벤트 로그 분석 및 실시간 관제 집계인가?]
         │ (예)
         ▼
[ClickHouse & S3] ──▶ 컬럼형 OLAP 분석, Parquet WORM 영구 보존
         │ (아니오)
         ▼
[Q4. 마이크로서비스 간 비동기 이벤트 전파인가?]
         │ (예)
         ▼
[Kafka MSK] ────────▶ Transactional Outbox 기반 순서 보장 스트림
```

| 저장소 | 담당 영역 및 데이터 | 선택 근거 및 핵심 불변식 |
| :--- | :--- | :--- |
| **PostgreSQL** | 주문, 결제, 발권, 회원 원장 | 부분 유니크 인덱스(`status IN ('PENDING', 'SOLD')`) 오버셀 차단 |
| **Redis** | 대기열 순번, 좌석 임시 선점 | 스크립트가 한 번에 하나씩 돌아 잠금 없이 검사와 쓰기를 함께 한다 |
| **ClickHouse** | 관제 화면, 공연 리포트, 부정 예매 조사 | 많은 사건을 묶어 넣고 열 단위로 읽는다. 관제 반영 목표는 p95 5초(NFR-009)다 |
| **Kafka MSK** | 서비스 사이의 거래 사건 | Outbox(보낼 사건을 같은 DB 트랜잭션에 적어 두는 표)로 보내, 브로커가 멈춰도 사건이 DB에 남는다 |

---

## 4. 핵심 저장소 매핑 및 물리 엔지니어링 표준

### 4.1 4대 저장소 스택 상세 제원

| 저장소 계층 | 채택 엔진 및 버전 | 물리 클러스터 구성 | 담당 도메인 및 데이터 | 가용성 및 RPO / RTO |
| :--- | :--- | :--- | :--- | :--- |
| **PostgreSQL**<br/>(원장 계층) | **Aurora PostgreSQL 18.x**<br/>(18.6.1 이상, PgBouncer 1.26.1) | **5개 독립 클러스터**<br/>(purchase, payment, ticket, ops, shared) | 주문, 좌석 판매, 결제, 환불, 티켓 소유권, 1인 한도, 감사 로그 | **AZ 장애: RPO 0, RTO 5분**<br/>다중 AZ 동기식 복제 |
| **Redis**<br/>(메모리) | **ElastiCache Valkey 8.1+**<br/>(노드 기반 클러스터 모드) | **3개 독립 클러스터**<br/>(대기열, 좌석, 세션·캐시)<br/>샤드 3개 $\times$ 복제본 1개 | 대기열 순번(`q:`), 좌석 비트맵(`s:`), 사용자 세션(`id:`), 속도 제한 카운터 | **RPO 수백 ms, RTO 30초** (목표)<br/>비동기 복제, `noeviction` |
| **ClickHouse**<br/>(분석) | **ClickHouse 26.8 LTS** | 복제 표<br/>(ReplicatedMergeTree) | 관제 잠정 표(`rt`), 브론즈(원본), 실버(가명), 골드(확정), 조사 저장소(`inv`), 법정 접속기록(`access_log`) | **RPO 1일, RTO 1시간** (목표)<br/>스냅샷 + Kafka 다시 읽기 |
| **Kafka** | **Amazon MSK** | **3개 독립 클러스터**<br/>(거래/제어, 텔레메트리, 관측) | 서비스 사이 사건, 감사 사건, 화면·판정 신호 | **RPO 0** (`acks=all`, 복제 3)<br/>7일 보관 |
| **S3 & CDN**<br/>(객체/엣지) | **AWS S3 + CloudFront** | 버킷 버전 관리 및 KMS 암호화 | 좌석맵 파일, 대기열 구간 파일의 사본, 동결한 회차의 Parquet | 버킷마다 보존이 다르다 |
| **기기 저장소**<br/>(오프라인) | 브라우저 IndexedDB | 기기 안 | 월렛 티켓, 기기 서명 개인키, 스캐너의 회차 목록과 올리지 못한 스캔 | 개인키는 서버로 보내지 않는다. 스캔 기록은 연결되면 올린다 |

---

### 4.2 왜 MySQL이 아니라 PostgreSQL인가? (ADR-0083)

MySQL(InnoDB)도 널리 쓰지만, 이 설계가 실제로 쓰는 기능 때문에 **PostgreSQL을 골랐다**:

```
┌────────────────────────────────────────────────────────────────────────┐
│ [PostgreSQL 18.x를 고른 까닭]                                          │
│                                                                        │
│   1. 부분 유니크 인덱스 (조건에 맞는 행끼리만 유일하게)               │
│   • 취소 이력을 남기면서 살아 있는 판매(PENDING/SOLD)만 한 건으로 막음 │
│                                                                        │
│   2. 서버 쪽 시간 상한                                                 │
│   • 핫패스 역할: 쿼리 1초, 트랜잭션 안에서 쉬는 시간 10초             │
│                                                                        │
│   3. DDL도 트랜잭션으로 되돌림                                         │
│                                                                        │
│   4. 파티션 표에서도 외래 키를 쓸 수 있음                              │
└────────────────────────────────────────────────────────────────────────┘
```

| 기술 비교 | PostgreSQL 18.x | 타 RDBMS / NoSQL 대비 우위 |
| :--- | :--- | :--- |
| **부분 유니크 인덱스** | 지원 (`WHERE status IN (...)`) | MySQL은 직접 지원하지 않아 NULL을 넣는 계산 칸으로 흉내 내야 한다 |
| **시간 상한** | 역할마다 기본값, 트랜잭션마다 `SET LOCAL` | 앱이 떠난 뒤에도 도는 쿼리와 잠금을 쥔 채 멈춘 트랜잭션을 DB가 끊는다 |
| **DDL** | 트랜잭션 안에서 되돌릴 수 있다 | MySQL은 DDL마다 저절로 커밋한다 |

1. **부분 유니크 인덱스**:
   - `seat_sale`에서 `status IN ('PENDING', 'SOLD')`인 행끼리만 유일하게 하면, 취소한 행(`RETURNED`)을 남긴 채 같은 좌석을 다시 팔 수 있다.
2. **시간 상한**:
   - 핫패스 역할(purchase·payment·identity)은 `statement_timeout` 1초·`idle_in_transaction_session_timeout` 10초, 일반 API 역할은 5초·10초다(docs/architecture.md §5). 앱이 응답하지 않아도 DB가 스스로 정리한다.
3. **트랜잭션 DDL**:
   - 표 구조를 바꾸는 SQL이 중간에 실패하면 그 파일이 통째로 되돌아간다.
4. **파티션 표의 외래 키**:
   - 회차 ID로 나누기로 한 `scan_event`가 `ticket`을 외래 키로 가리킬 수 있어야 한다. MySQL InnoDB의 파티션 표는 외래 키를 지원하지 않는다.

앱과 DB 사이의 연결은 PgBouncer(연결을 모아 나눠 쓰는 중개기)와 앱 안의 연결 풀이 나눠 맡는다. 2026-12-24에 공용 연결 풀의 빈틈 하나를 고쳤다. 트랜잭션 안에서 문장을 보내지 않고 쉬는 사이에 연결이 끊기면 오류를 듣는 곳이 없어 서버 프로세스가 죽었다. 지금은 그 요청만 실패하고 망가진 연결을 버린다.

---

### 4.3 PostgreSQL 5개 클러스터 분리 사유: 처리량이 아닌 장애 격리

PEAKET의 PostgreSQL 쓰기는 평시 초당 약 28건, 결제 피크 300 TPS로 산정했다. 양만 보면 한 대로도 된다. 그런데도 클러스터를 다섯으로 나눈 것은 **한 곳의 장애가 번지는 범위를 줄이려는 것**이다:

| 클러스터 명칭 | 소유 서비스 | 물리 분리 목적 및 아키텍처 근거 |
| :--- | :--- | :--- |
| **purchase** | purchase-svc | 좌석 판매 확정, 1인 구매 한도 차감, 주문 상태 전이를 단일 ACID 트랜잭션으로 완결 |
| **payment** | payment-svc | 외부 PG사 통신 장애 및 결제 비밀키 노출 위험을 주문 도메인과 물리적으로 격리 |
| **ticket** | ticket-svc | 공연 당일 입장이 예매 장애에 묶이지 않게 한다. 도쿄에 읽기 복제본을 둔 하나뿐인 클러스터다 |
| **ops 전용** | ops-svc | 오픈 직전 로그인이 몰려도 관제 명령(접수 목표 p95 500ms, NFR-008)이 같은 DB에서 밀리지 않게 한다 (`ADR-0102`) |
| **공유 클러스터** | identity, core | 비용 효율성을 위해 물리 인스턴스는 공유하되, 논리 DB 스키마 및 DB 계정을 분리하여 교차 쿼리 금지 |

---

## 5. 트레이드오프와 버린 대안 (Tradeoffs & Alternatives)

| 선정한 기술 스택 | 기각한 기술 스택 | 선택 이유 (Gains) | 감수한 대가 (Costs) 및 대체 기법 | 관련 ADR |
| :--- | :--- | :--- | :--- | :--- |
| **PostgreSQL JSONB** | **MongoDB (문서 DB)** | 저장소 하나를 덜 운영하고, 상품·재고·Outbox를 한 트랜잭션으로 쓴다 | 속성 모양은 DB가 아니라 코드의 Zod 스키마가 검사한다 | `ADR-0101` (D25) |
| **ClickHouse** | **Apache Cassandra** | 사건을 모아 여러 기준으로 집계할 수 있다 | 한 건을 키로 찾는 일에는 맞지 않는다 | `ADR-0004` |
| **PG 검색 표 + 메모리 사전** | **Elasticsearch / Algolia** | 판매 취소가 검색에서 같은 트랜잭션으로 빠진다. 운영할 클러스터가 없다 | 한국어 형태소 분석이 없다 (이름을 조각과 자모로 풀어 찾는다) | `ADR-0094`, `ADR-0268`, `ADR-0271` |
| **PostgreSQL SKIP LOCKED** | **Redis BullMQ** | 보낼 알림을 커밋한 DB가 잃지 않는다 | 작업마다 DB 쓰기가 는다 | `ADR-0109` |
| **S3 Parquet 파일** | **Apache Iceberg + Glue** | 회차마다 파일 하나로 끝난다 | 올린 뒤에는 행을 고치지 못한다 | `ADR-0115` |
| **단일 리전 + 도쿄 사본** | **CockroachDB 분산 SQL** | 쓰기마다 노드 사이 합의를 기다리지 않는다 | 서울 리전이 통째로 멈추면 판매를 멈추고 사람이 도쿄에서 되살린다(목표 24시간 안) | `ADR-0021`, `ADR-0031` |

---

## 6. 핵심 꼬리 질문 5단 방어 (Staff Interview Q&A)

| 질문 단계 | 심층 질문 | 방어 논리와 기술적 근거 | 관련 정본 |
| :--- | :--- | :--- | :--- |
| **1단: 왜 (Why)** | 굿즈마다 속성이 제각각인데 왜 MongoDB 같은 문서 DB를 쓰지 않았나요? | 달라지는 속성은 PostgreSQL의 JSONB 칸에 두고 모양은 Zod 스키마로 검사합니다. MongoDB를 두면 백업·복구·보안을 따로 운영해야 하고, 상품을 만들 때 재고 행과 보낼 사건을 한 트랜잭션으로 쓰지 못합니다. 실제로 처음에는 MongoDB였다가 옮겼습니다. | `ADR-0101`, NFR-025 |
| **2단: 대안 (Alternatives)** | 검색은 전용 엔진을 쓰는 것이 정석 아닌가요? | 찾을 공연이 1~2만 건입니다. 카탈로그를 고치는 트랜잭션이 검색 표도 함께 고치므로, 판매가 취소된 공연이 색인 지연 때문에 남지 않습니다. 다만 속도는 넉넉하지 않습니다. 2026-12-24에 개인 PC에서 다시 잰 값은 공연 1만 건이 통과(검색 p95 최대 113ms), 2만 건이 미달(p95 최대 784ms, 503 최대 18%)입니다. 11월에 통과했던 코드도 같은 날 2만 건에서 미달이라 원인을 아직 가르지 못했습니다. | `ADR-0094`, `docs/review/measurements/F-08-9.md` |
| **3단: 장애 대응 (Resilience)** | 좌석 Redis의 주 노드가 죽으면 데이터를 잃지 않나요? | 마지막 수백 ms의 쓰기를 잃을 수 있습니다. 그래서 Redis는 빠르게 거르는 1차 판정만 합니다. 팔았다는 사실은 PostgreSQL의 부분 유니크 인덱스를 통과해야만 생기므로, 같은 좌석을 두 사람이 잡았더라도 결제 승인 앞에서 한 명만 남습니다. | `ADR-0014`, `data.md §4` |
| **4단: 수치 근거 (Numbers)** | ClickHouse의 성능을 숫자로 말해 주세요. | 목표는 초당 3만 건을 받으며 화면 반영 p95 5초입니다(NFR-009). 개인 PC의 Docker에서 재 보니 초당 1만 건은 60초 동안 p95 4.1초로 지켰고, 1.5만 건부터 밀려 실패했습니다. 3만 건은 재지 못했습니다. 목표를 이뤘다고 말할 수 있는 단계가 아닙니다. | `docs/review/measurements/F-04-8.md` |
| **5단: 실측과 검증 (Verification)** | 이 저장소 조합의 정합성은 어떻게 확인했나요? | 시험 뒤 DB를 세는 검사기(`invariant-checker`)가 같은 좌석의 겹친 판매, 이중 결제, 한도 초과를 찾습니다. 로컬에서 결제사 장애를 넣은 세 번의 실행은 부하 발생기가 목표 속도를 못 내 성능으로는 무효였지만, 불변식 위반은 없었습니다. 운영 규모의 시험은 하지 않았습니다. | `docs/review/measurements/F-08-8-after.md` §6, `docs/verification.md` §2.1 |

---

## 7. 30초 아키텍처 브리핑 (Staff Engineer Summary)

> "저장소는 틀렸을 때 무엇을 잃는지로 골랐습니다. 돈과 권리는 PostgreSQL에 두고, 장애가 번지지 않게 클러스터를 다섯으로 나눴습니다. 짧은 순간의 경합은 Redis 셋이 받고, 분석은 ClickHouse와 S3로 떼어냈습니다.  
> MongoDB, Cassandra, Elasticsearch는 이 규모에서 얻는 것보다 운영할 것이 많아 뺐습니다.  
> 좌석은 Redis가 먼저 거르고 PostgreSQL의 부분 유니크 인덱스가 마지막에 막습니다. 두 단계라 Redis가 쓰기를 잃어도 같은 좌석이 두 번 팔리지 않습니다."

---

## 8. 정본에서 읽을 곳

1. [docs/data.md](../../data.md) §1: 저장소 지도, 엔진 버전 및 논리 DB 구성
2. [docs/data.md](../../data.md) §4: 데이터 성격별 일관성 매트릭스
3. [docs/architecture.md](../../architecture.md) §6.1: 기술 스택 선정 및 기각 사유 표
4. [docs/infra.md](../../infra.md) §6: 저장소별 백업 정책 및 RPO/RTO
5. [ADR-0083](../../adr/0083-keep-postgresql-partition-keys-transaction-scoped-settings-global-replica.md): PostgreSQL 파티션 키 및 트랜잭션 범위 설정 원칙
6. [ADR-0028](../../adr/0028-postgres-no-sharding-cell-scaling.md): RDBMS 샤딩 배제 및 5개 클러스터 격리
7. [ADR-0101](../../adr/0101-product-catalog-postgres-jsonb-drop-mongodb.md): MongoDB 배제 및 PostgreSQL JSONB 채택
8. [ADR-0094](../../adr/0094-search-redesign-autocomplete-read-model-search-port.md): Elasticsearch 배제 및 읽기 모델 채택
9. [ADR-0004](../../adr/0004-drop-cassandra-from-runtime.md): Cassandra 배제 및 ClickHouse 통합
10. [ADR-0109](../../adr/0109-delivery-jobs-in-postgres-drop-bullmq-cache-redis-key-classes-noeviction.md): BullMQ 배제 및 PostgreSQL SKIP LOCKED 워커 큐

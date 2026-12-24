# DB 설계 편 12: 전체 지도: 저장소와 데이터 흐름을 한눈에 (Panoramic Database Architecture Map)

- **핵심 아키텍처 원칙**: 원장은 PostgreSQL, 짧은 경합은 Redis, 많은 사건의 분석은 ClickHouse, 오래 둘 파일은 S3, 현장 입장은 기기 안 저장소. 저장소 사이는 Outbox와 Kafka로 잇는다
- **관련 설계 정본**: [docs/data.md](../../data.md) §1(저장소 지도)·§2(PostgreSQL 표)·§3(Redis 키)·§4(일관성 경계), [docs/infra.md](../../infra.md) §4·§6(구성과 RPO/RTO), [docs/architecture.md](../../architecture.md) §3(서비스별 DB 원칙)·§9.1(트래픽 어림), [docs/streaming.md](../../streaming.md) §1·§11(Kafka), [docs/features/analytics.md](../../features/analytics.md) §2·§5·§11(ClickHouse와 Parquet), ADR-0028, ADR-0042, ADR-0082, ADR-0086, ADR-0114, ADR-0116, ADR-0121, ADR-0179, ADR-0512, ADR-0555
- **함께 읽기**: [한 판 문서](../01-system-design.md) 3단계·15단계, DB 설계 편 [1](01-what-and-how-much.md)·[2](02-choose-stores.md)·[3](03-core-tables.md)·[4](04-no-double-sale.md)·[5](05-consistency-transactions.md)·[6](06-concurrency.md)·[7](07-indexes-queries.md)·[8](08-redis-keys.md)·[9](09-scaling.md)·[10](10-analytics-store.md)·[11](11-privacy.md), 표 사전 [13 PostgreSQL](13-table-dictionary-postgres.md)·[14 Redis·ClickHouse·S3·기기](14-table-dictionary-redis-clickhouse.md)

---

## 1. 면접관의 질문

> **면접관**: "PEAKET 플랫폼의 전체 데이터베이스 아키텍처를 화이트보드에 한 장으로 그려보세요. PostgreSQL 5개 클러스터, Redis 3개 클러스터, ClickHouse, Kafka, S3, 단말 IndexedDB는 각각 어떤 데이터를 저장하며, 서비스 간 트랜잭션과 데이터 동기화는 어떤 파이프라인(Outbox, Saga, 스트리밍)을 타고 흐릅니까? 장애 발생 시 데이터 일관성은 어떻게 증명합니까?"

면접관은 다음 세 가지를 본다:
1. **한 장으로 그리기**: 클러스터 다섯의 PostgreSQL(표 약 300개), 클러스터 셋의 Redis, ClickHouse, S3, 기기 안 저장소가 무엇을 맡는지 말할 수 있는가?
2. **저장소 사이의 흐름**: DB의 상태 변화가 Outbox와 Kafka를 거쳐 분석 저장소까지 가는 길에서, 어디서 중복이 생기고 어디서 거르는지 설명할 수 있는가?
3. **고장 났을 때**: 노드, 가용 영역, 리전이 멈추면 무엇을 잃고 얼마나 걸리는지, 그 숫자가 목표인지 잰 값인지 구분하는가?

---

## 2. 단순한 답과 깨지는 곳

### 단순한 답 (The Naive Approach)
> "중앙에 거대한 공유 데이터베이스(Single Shared DB)를 두고 모든 마이크로서비스가 물리 외래키(FK)로 조인합니다. 실시간이 필요한 곳은 Redis를 단일 캐시로 두고, 분석은 매일 밤 RDBMS를 덤프 떠서 S3에 저장합니다. 서비스 간 상태 변경은 HTTP REST 호출로 동기 전파하거나 애플리케이션에서 Redis와 DB를 동시에 씁니다(Dual-Write)."

### 어디서 깨지는가 (Failure Scenarios)

| 단순한 설계 방식 | 대규모 운영 환경에서 깨지는 이유 | 아키텍처 근거 |
| :--- | :--- | :--- |
| **단일 공유 DB 및 물리 FK 결합** | 한 DB가 멈추면 예매·결제·입장이 함께 멈춘다. 표를 함께 쓰면 따로 배포하지도 못한다 | `architecture §3`, `docs/data.md` §1 |
| **애플리케이션 이중 쓰기 (Dual-Write)** | Redis와 DB에 차례로 쓰다가 사이에서 죽으면 한쪽만 바뀐 채 남는다 | `ADR-0014`, `ADR-0116` |
| **비동기 이벤트를 DB 트랜잭션 밖에서 발행** | 커밋 뒤 보내다 죽으면 사건을 잃고, 먼저 보내고 되돌아가면 없는 일을 알린 셈이 된다 | `ADR-0116`, `docs/data.md` §4 |
| **단일 Redis 클러스터 공유** | 오픈 순간의 진입이 좌석 판정과 로그인까지 늦춘다 | `ADR-0082`, `docs/data.md` §3 |
| **복제 슬롯 기반 변경 수집** | 읽는 쪽이 멈추면 DB에 변경 기록이 쌓여 디스크를 채울 수 있다 | `ADR-0116` |

---

## 3. 아키텍처 해법: 전사 파노라마 아키텍처 맵

서비스마다 자기 DB를 갖고, 서비스 사이는 외래 키 대신 ID와 사건으로 잇는다. 아래는 설계의 전체 모습이다. 로컬 클러스터와 시험으로 만들어 돌려 봤고, 운영 규모로 띄운 적은 없다.

```
┌────────────────────────────────────────────────────────────────────────┐
│ [1. 클라이언트 및 단말 엣지 계층]                                      │
│ • 웹/모바일 (브라우저)  • PWA 티켓 월렛  • 게이트 스캐너 단말           │
│ • 기기 안 저장소: 기기 서명 개인키, 회차 목록과 폐기 목록, 스캔 큐    │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│ [2. 엣지 및 인메모리 계층]                                             │
│ • CloudFront CDN: 번호 1,000개마다 만든 대기 상태 파일을 1초 캐시      │
│ • Redis 셋: 대기열(순번), 좌석(비트맵·홀드), 세션·캐시                 │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│ [3. 원장 계층 (PostgreSQL 클러스터 5개)]                               │
│ • purchase (주문·좌석) • payment (결제·정산) • ticket (발권·입장)      │
│ • ops (관제·감사·CS)  • 공유: identity (계정), core (공연·굿즈·알림)   │
└───────────────────────────────────┬────────────────────────────────────┘
                                    │
                                    ▼
┌────────────────────────────────────────────────────────────────────────┐
│ [4. 이벤트 버스 및 분석 계층]                                          │
│ • Kafka ──▶ ClickHouse (관제 잠정 숫자, 마감한 확정 숫자) ──▶ S3       │
└────────────────────────────────────────────────────────────────────────┘
```

| 계층 | 데이터 저장소 | 핵심 보장 역할 |
| :--- | :--- | :--- |
| **기기** | IndexedDB, WebCrypto | 연결이 끊겨도 입장을 판정한다. 개인키는 기기를 떠나지 않는다 |
| **메모리** | Redis 클러스터 3개 | 순번과 좌석을 빠르게 가른다. 잃을 수 있다는 전제로 쓴다 |
| **원장** | PostgreSQL 클러스터 5개 | 판매·결제·소유권을 제약과 트랜잭션으로 지킨다 |
| **분석·보관**| ClickHouse, S3 | 여러 서비스의 사건을 모아 세고, 끝난 회차를 보관한다 |

---

## 4. 전사 저장소별 정량 제원 및 가용성 매트릭스

표 수는 2026-12-25의 마이그레이션에서 셌다(DB마다 같은 꼴로 두는 표 포함). 처리량은 설계에서 잡은 값이고 잰 값이 아니다. RPO(잃어도 되는 시간 폭)와 RTO(되살리는 데 걸리는 시간)도 목표다.

| 저장소 | 구성 | 규모 | 담는 것 | 설계 피크 | 목표 RPO / RTO |
| :--- | :--- | :---: | :--- | :--- | :--- |
| **PG purchase** | Aurora r7g.xlarge<br/>쓰기 1 + 읽기 1 | 표 35개 | `purchase_order`, `seat_sale`, `purchase_quota`, `seat_hold`, 취소·환불 작업 | 판매 확정 초당 약 28건,<br/>결제 접수 300 TPS | AZ 장애: 0 / 5분<br/>리전 장애: 24시간 / 24시간 |
| **PG payment** | Aurora r7g.large<br/>쓰기 1 + 읽기 1 | 표 43개 | `payment`, `payment_event`, 정산서·지급·미수금, 결제사 대사 | 300 TPS | 위와 같다. 결제사 거래와 맞춰 메운다 |
| **PG ticket** | Aurora r7g.large<br/>쓰기 1 + 읽기 1<br/>+ 도쿄 읽기 1 | 표 32개 | `ticket`, `device_key`, `account_admission_device`, `transfer_offer`, `scan_event` | 게이트마다 분당 60명<br/>(NFR-010) | AZ 장애: 0 / 5분<br/>리전 장애: 약 1초 / 24시간 |
| **PG ops (전용)** | Aurora r7g.large<br/>쓰기 1 + 읽기 1 | 표 84개 | `command_event`, `audit_chain`, `cs_case`, `approval_request`, `erasure_record`, 조사 기록 | 명령 접수 p95 500ms<br/>(NFR-008) | AZ 장애: 0 / 5분<br/>감사 기록은 S3 Object Lock 사본 |
| **PG 공유** | Aurora r7g.large<br/>쓰기 1 + 읽기 1 | 표 113개<br/>(identity 34, core 79) | `account`, `production`, `event`, `seat`, 굿즈·후기·문의·알림, 검색 표 | 공개 조회는 CDN이 먼저 받는다 | AZ 장애: 0 / 5분<br/>논리 DB와 계정은 따로다 |
| **Redis 대기열** | Valkey 8.1+<br/>샤드 3 $\times$ 복제본 1 | `q:*` | 순번, 지금 입장 번호, 빠진 번호, 한 사람 한 순번, 셔플 | 진입 초당 20만 건 | 수백 ms / 30초 |
| **Redis 좌석** | Valkey 8.1+<br/>샤드 3 $\times$ 복제본 1 | `s:*` | 비트맵, 홀드, 세션의 홀드 목록, 보유 수, 구매 세션 | 홀드 초당 2,000건 | 수백 ms / 30초<br/>판매는 PG 제약이 지킨다 |
| **Redis 세션·캐시** | Valkey 8.1+<br/>샤드 3 $\times$ 복제본 1 | `id:*`, `tr:*`, `rl:*`, `shop:*`, `web:*` 등 | 로그인 세션, 판정 신호, 요청 한도, 굿즈 재고 카운터, 화면 캐시 | — | 키마다 등급 A·B·C / 30초 |
| **ClickHouse** | ClickHouse 26.8 LTS | 데이터베이스 `rt`·`bronze`·`silver`·`gold`·`trust`·`inv`·`access_log` | 관제 숫자, 분석, 봇 신호, 부정 예매 조사, 법정 접속기록 | 목표 초당 3만 건<br/>(PC에서 1만 건까지 확인) | 1일 / 1시간<br/>스냅샷 + Kafka 다시 읽기 |
| **AWS S3** | 버전 관리, 일부 Object Lock | 버킷마다 다름 | 좌석맵 파일, 이미지, 회차 Parquet, 감사·접속기록·파기 기록 사본, 증거 | — | — |
| **기기 저장소** | 브라우저 IndexedDB | 기기마다 | 월렛 티켓, 기기 개인키, 스캐너 회차 목록, 올리지 못한 스캔 | 네트워크 없이 판정 | 기기를 잃으면 다시 등록한다 |

---

## 5. 엔드-투-엔드 데이터 흐름 (End-to-End Data Lifecycle)

오픈부터 회차 마감까지 데이터는 이렇게 흐른다:

```mermaid
sequenceDiagram
    autonumber
    participant Fan as "사용자 브라우저"
    participant CDN as "CloudFront CDN"
    participant RQ as "Redis 대기열"
    participant RS as "Redis 좌석"
    participant PG as "PostgreSQL 원장"
    participant Outbox as "Transactional Outbox"
    participant Kafka as "Kafka 브로커"
    participant Worker as "TypeScript 스트림 워커"
    participant CH as "ClickHouse OLAP"
    participant S3 as "AWS S3 아카이브"

    %% 1. 대기 및 입장
    Fan->>RQ: 1. 진입 (파드마다 2ms 모아 INCRBY)
    RQ-->>Fan: 2. 순번과 대기표
    Fan->>CDN: 3. 대기 상태 조회 (번호 구간 파일, 1초 캐시)
    RQ->>Fan: 4. 차례가 오면 입장 토큰 (설계 값 초당 약 28명)

    %% 2. 좌석 선점
    Fan->>RS: 5. 좌석 클릭 (Lua가 좌석과 홀드 목록을 함께 씀)
    RS-->>Fan: 6. 홀드 성공 (7분)

    %% 3. 결제 및 판매 확정
    Fan->>PG: 7. 결제 접수 (seat_sale PENDING을 먼저 넣음)
    Note over PG: 8. 결제사 승인 뒤<br/>한 트랜잭션에:<br/>- seat_sale = SOLD<br/>- 주문 = APPROVED<br/>- 발권 작업, outbox

    %% 4. 비동기 이벤트 전파
    Outbox->>Kafka: 9. 릴레이 하나가 100ms마다 발행 (acks=all)

    %% 5. 분석 적재 및 아카이빙
    Kafka->>Worker: 10. 스트림 작업자가 읽음 (회차별 가명 처리)
    Worker->>CH: 11. rt(관제)와 bronze(분석)에 넣음
    Note over CH: 12. 마감 R0~R3<br/>정산서와 맞춰 골드 확정
    CH->>S3: 13. 동결한 회차를 Parquet로
```

| 단계 | 통신 구간 | 처리 시간 및 원자성 보장 |
| :--- | :--- | :--- |
| **대기열** | 브라우저 $\leftrightarrow$ CDN/Redis | 파일은 1초 캐시, 순번은 2ms 묶음 |
| **1선 선점** | 브라우저 $\leftrightarrow$ 좌석 Redis | 스크립트 하나가 검사와 쓰기를 함께 한다 (목표 p99 50ms) |
| **2선 확정** | purchase-svc $\leftrightarrow$ PostgreSQL | 부분 유니크 인덱스가 겹친 판매를 거절한다 |

1. **대기열**: 진입은 Redis가 순번을 주고, 그 뒤의 조회는 CDN의 파일이 답한다. DB는 쓰지 않는다.
2. **좌석 선점**: 좌석 비트맵, 홀드, 세션의 홀드 목록, 보유 수를 한 스크립트가 함께 바꾼다. 일어난 일은 Stream과 Kafka를 거쳐 늦게 `seat_hold`에 쌓인다.
3. **판매 확정**: 결제사를 부르기 전에 `seat_sale` PENDING과 1인 한도를 한 트랜잭션으로 쓴다. 승인되면 SOLD로 바꾸고 발권 작업과 사건을 함께 적는다.
4. **사건 전달**: 서비스마다 릴레이 하나가 Outbox를 차례로 Kafka에 보낸다. 다시 나갈 수 있어서 받는 쪽이 사건 키로 거른다. 처리하지 못한 사건은 `held_event`에 붙들어 둔다.
5. **관제와 마감**: 관제 숫자는 원시 사건을 읽을 때 세고, 확정 숫자는 마감 단계마다 정산서와 맞춘 뒤 골드에 둔다.
6. **지우기**: 기한이 지나거나 탈퇴하면 각 서비스가 지우고, 무엇을 지웠는지 같은 Outbox로 ops DB에 남긴다. 백업을 되살리면 그 기록대로 다시 지운다(ADR-0555).

사본이 원본과 갈라지지 않게 하는 방법은 네 가지가 되풀이된다. ① 함께 바뀌어야 하면 한 트랜잭션이나 한 Redis 슬롯에 모은다. ② 나눌 수밖에 없으면 할 일을 표에 적고 끝날 때까지 다시 보낸다(`*_job`, `*_dispatch`, `*_request` 표). ③ 받는 쪽은 판 번호가 클 때만 쓴다. ④ 그래도 어긋날 수 있으니 대사와 검사기로 찾는다.

---

## 6. 트레이드오프와 버린 대안 (Tradeoffs & Alternatives)

| 설계 결정 | 얻는 이점 (Gains) | 치르는 대가 (Costs) 및 완화책 |
| :--- | :--- | :--- |
| **PostgreSQL 클러스터 5개** | 한 곳의 장애가 다른 업무로 번지는 범위를 줄인다 | 서비스를 넘는 외래 키가 없다. 인스턴스 비용이 는다 |
| **샤딩하지 않음** | 판매에 필요한 표를 한 트랜잭션으로 쓴다 | 한 대의 한계가 있다. 그 한계는 아직 재지 않았다 |
| **Redis 클러스터 3개** | 진입이 몰려도 좌석과 로그인이 느려지지 않는다 | 운영할 클러스터가 셋이다 |
| **Outbox 폴링** | 변경 기록이 쌓이는 위험이 없고 구조가 단순하다 | 최대 100ms쯤 늦고 DB 쓰기가 는다 |
| **작업 표를 많이 둠** | 외부 호출이 실패해도 할 일이 남는다 | 표가 많아진다. 처음 설계의 150개 안팎에서 약 300개로 늘어난 까닭의 대부분이다 |
| **회차별 S3 Parquet** | 2년이 지난 회차도 견준다 | 올린 뒤에는 행을 고치지 못한다 |

### 버린 대안

1. **단일 거대 PostgreSQL 인스턴스에 모든 도메인 통합**:
   - 운영은 단순하지만, 오픈 때의 로그인과 예매가 현장 입장과 관제 명령까지 함께 늦춘다.
2. **Debezium 기반의 WAL CDC 파이프라인 (ADR-0116)**:
   - 읽는 쪽이 멈추면 변경 기록이 쌓이는 위험과, 자바 부품을 더 운영하는 부담 때문에 폴링 릴레이로 바꿨다.
3. **멀티 리전 액티브-액티브 RDBMS 구성 (ADR-0031)**:
   - 쓰기마다 두 리전이 합의해야 하고 두 벌을 늘 켜 둬야 한다. 서울 하나로 팔고, 리전이 멈추면 판매를 멈춘 뒤 도쿄에서 되살린다.

---

## 7. 핵심 꼬리 질문 5단 방어 (Staff Interview Q&A)

| 질문 단계 | 심층 질문 | 방어 논리와 기술적 근거 | 관련 정본 |
| :--- | :--- | :--- | :--- |
| **1단: 왜 (Why)** | 왜 PostgreSQL 클러스터를 다섯으로 나눴나요? 처리량 때문인가요? | 아닙니다. 산정한 쓰기는 한 대로도 됩니다. 결제 연동이 막히거나 로그인이 몰려도 현장 입장과 판매 중단 명령은 돌아야 해서 나눴습니다. 비용 때문에 identity와 core는 한 클러스터를 함께 쓰고, 논리 DB와 계정만 나눴습니다. | `docs/data.md` §1, `ADR-0028`, `ADR-0102` |
| **2단: 대안 (Alternatives)** | 널리 쓰는 변경 수집(Debezium) 대신 왜 폴링인가요? | 읽는 쪽이 멈췄을 때 DB 디스크가 차는 위험을 없애고 부품을 줄이려고요. 로컬에서 재는 길과 운영 길이 같다는 점도 컸습니다. 100ms쯤 늦는 것은 우리 예산에 듭니다. | `ADR-0116`, `docs/data.md` §4 |
| **3단: 장애 대응 (Resilience)** | 가용 영역 하나가 멈추면요? | PostgreSQL은 저장소가 세 영역에 나뉘어 있어 커밋한 데이터를 잃지 않고 읽기 인스턴스가 이어받습니다. 목표는 5분입니다. Redis는 복제본이 이어받으며 마지막 수백 ms를 잃을 수 있어, 순번은 건너뛰고 좌석은 세대를 올립니다. 실제 AWS에서 시험한 값은 아닙니다. 로컬에서 주 노드를 끄는 시험으로 절차를 확인합니다. | `docs/infra.md` §6, NFR-015 |
| **4단: 수치 근거 (Numbers)** | 표가 왜 300개나 되나요? | 업무 표만이 아니라서요. 결제사, 다른 서비스, 사람의 승인을 기다리는 일마다 '할 일' 표가 있고, 돈과 권한을 바꾸는 일마다 기록 표가 있습니다. 하나의 큰 표에 상태를 늘리는 대신, 잃으면 안 되는 단계마다 표를 뒀습니다. 관리할 것이 느는 값은 치릅니다. | [표 사전](13-table-dictionary-postgres.md) |
| **5단: 실측과 검증 (Verification)** | 저장소들이 서로 맞는지 어떻게 확인하나요? | 세 층입니다. 통합 시험이 실제 PostgreSQL·Valkey·Kafka를 띄워 겹침과 재전송을 봅니다. 시험 뒤에는 불변식 검사기가 겹친 판매, 이중 결제, 한도 초과를 셉니다. 운영에서는 결제사 대사와 마감 대조가 날마다 돕니다. 진입 20만, 홀드 2,000, 결제 300을 한꺼번에 건 시험은 아직 없습니다. | `docs/verification.md` §2.1, `docs/review/measurements/F-08-2-extrapolation.md` |

---

## 8. 30초 아키텍처 브리핑 (Staff Engineer Summary)

> "원장은 PostgreSQL 다섯, 짧은 경합은 Redis 셋, 분석은 ClickHouse, 보관은 S3, 입장은 기기 안 저장소가 맡습니다.  
> 나눈 기준은 틀리거나 멈췄을 때 무엇이 함께 망가지느냐입니다. 그래서 처리량이 작은데도 원장을 다섯으로 나눴습니다.  
> 저장소 사이는 언제든 어긋날 수 있다고 봅니다. 함께 바뀔 것은 한 트랜잭션이나 한 스크립트에 모으고, 나머지는 할 일을 적어 두고 끝까지 보내고, 마지막에 대사로 찾습니다. 목표 숫자 가운데 운영 규모로 확인한 것은 아직 없습니다."

---

## 9. 정본에서 읽을 곳

1. [docs/data.md](../../data.md) §1: 저장소 지도와 엔진 판
2. [docs/data.md](../../data.md) §2: PostgreSQL 표의 그림과 칸 ([표 사전 ①](13-table-dictionary-postgres.md))
3. [docs/data.md](../../data.md) §3: Redis 키와 유실 등급 ([표 사전 ②](14-table-dictionary-redis-clickhouse.md))
4. [docs/data.md](../../data.md) §4: 트랜잭션 경계와 일관성
5. [docs/infra.md](../../infra.md) §4·§6: 다중 AZ 토폴로지, RPO/RTO 및 도쿄 DR 복제
6. [docs/streaming.md](../../streaming.md) §1·§11: MSK 카프카 클러스터 및 Outbox 단일 릴레이
7. [docs/features/analytics.md](../../features/analytics.md) §2·§5·§11: ClickHouse 메달리온 및 S3 Parquet 동결
8. [ADR-0028](../../adr/0028-postgres-no-sharding-cell-scaling.md): RDBMS 샤딩 배제 및 5개 클러스터 물리 분리
9. [ADR-0116](../../adr/0116-single-polling-outbox-relay-drop-debezium-place-pgbouncer-schema-registry.md): Debezium 배제 및 K8s Lease Outbox 릴레이
10. [ADR-0014](../../adr/0014-soft-hold-hard-sale.md): 해시 태그 기반 단일 샤드 Lua 원자성

# 해설서 길잡이

PEAKET(피켓)의 설계 문서(`docs/`)를 이해하고 면접에서 설명할 수 있게 돕는 책이다. 도메인을 모르는 사람도 읽을 수 있게 쓴다.

- **정본이 아니다.** 새 결정을 내리지 않고, 숫자와 규칙이 정본과 다르면 정본이 맞다([ADR-0177](../adr/0177-walkthrough-explain-in-interview.md)).
- **기준 시점**: ADR-0558까지, 2026-12-25.
- **측정 표시가 없는 성능 숫자는 목표다.** 실제로 잰 값과 못 미친 값은 [현황 한 장](00-status.md)에 있다.
- **예전 판으로 외웠다면**: [바꿔 기억할 것](whats-changed-2026-12-25.md)부터 본다.

---

## 1. 먼저 이것만

티켓 예매가 어려운 까닭은 셋이다. 전체를 붙잡고 있을 세 문장이기도 하다.

| 어려움 | 비유 | PEAKET의 답 | 자세히 |
| :--- | :--- | :--- | :--- |
| 100만 명이 한꺼번에 오고 계속 묻는다 | 은행 번호표와 전광판 | 번호는 한 번만 주고, 지금 몇 번인지는 1초마다 만드는 파일을 CDN이 나눠 준다. 안에는 5,000명만 들인다 | [한 판 5~7단계](01-system-design.md) |
| 인기 좌석 하나에 수천 명이 몰린다 | 선반에서 먼저 집고, 계산대에서 한 번 더 확인 | Redis로 빨리 잡고(홀드), 결제 직전에 PostgreSQL의 유일 제약으로 확정한다(Hard Sale) | [한 판 8단계](01-system-design.md) |
| 결제사의 답을 못 받을 수 있다 | 택배가 갔는지 모르면 다시 보내지 말고 조회부터 | 좌석을 확보한 주문만 승인하고, 모르면 조회하고, 승인 뒤에는 발권을 끝까지 다시 한다 | [한 판 10단계](01-system-design.md) |

자주 나오는 **'초당 28명'**은 5,000명 ÷ 180초다. 안에 있는 사람 수와 머무는 시간을 가정했을 때의 평균 입장 속도이고, 고정된 상한이 아니다.

---

## 2. 무엇이 어디에 있나

| 문서 | 하는 일 | 언제 읽나 |
| :--- | :--- | :--- |
| [01-system-design.md](01-system-design.md) 한 판 | 면접 순서 18단계로 전체 구조를 한 번에 만든다 | 가장 먼저. 약 40~60분 |
| [00-status.md](00-status.md) 현황 | 만든 것, 잰 것, 모르는 것 | "해 봤나요?"에 답할 때 |
| [fields/](fields/01-why-and-what.md) 분야 편 23편 | 정본 문서 묶음마다 절별로 무엇을 왜 정했는지 | 한 분야를 깊이 볼 때 |
| [decisions/](decisions/README.md) 결정 카드 34장 | 기술마다 고른 까닭, 버린 것, 치른 값 | "왜 이것인가요?"에 답할 때 |
| [db/](db/01-what-and-how-much.md) DB 설계 편 14편 | 저장할 것에서 표와 잠금까지. 뒤 세 편은 전체 지도와 사전 | DB를 물을 때 |
| [coverage.md](coverage.md) 덮개 표 | 정본의 절과 ID가 어느 편에서 설명되는지 | 찾아볼 때. 도구가 만든다 |

---

## 3. 읽는 차례

**시간이 40분이면**: 한 판에서 '꼭'이 붙은 단계 → 현황 한 장의 §1·§4·§7.

**시간이 두 시간이면**: 위에 더해 [대기열·입장](fields/09-queue-admission.md) → [좌석](fields/10-seat-hold.md) → [결제](fields/11-payment.md). 카드는 [D-01](decisions/D01-queue-status-cdn-polling.md), [D-05](decisions/D05-admission-control-loop.md), [D-06](decisions/D06-seat-soft-hold-hard-sale.md), [D-08](decisions/D08-payment-two-phase-forward-recovery.md)을 읽는다.

**DB 면접이면**: [DB 1](db/01-what-and-how-much.md)~[DB 6](db/06-concurrency.md) → [DB 8](db/08-redis-keys.md) → [DB 12](db/12-whole-map.md). 카드는 [D-23](decisions/D23-postgresql-no-sharding.md)·[D-24](decisions/D24-redis-roles-and-db-jobs.md)를 더한다.

**화면이나 제품을 물으면**: [화면 흐름](fields/04-screens-and-flows.md) → [프론트엔드 구조](fields/06-frontend.md) → [D-32](decisions/D32-frontend-rendering-per-route.md)~[D-34](decisions/D34-styling-forms-test-tools.md).

---

## 4. 분야 편 목록

중요도는 시스템 디자인 면접에서 설명할 수 있어야 하는 정도다. '상'은 그림을 그리며 말할 수 있게, '중'은 위치와 이어지는 곳을 말할 수 있게, '하'는 어디서 찾는지 알게 읽는다.

| 편 | 주제 | 중요도 |
| :---: | :--- | :---: |
| [1](fields/01-why-and-what.md) | 무엇을 왜 만드나 | 상 |
| [2](fields/02-requirements.md) | 요구사항 | 상 |
| [3](fields/03-policies-glossary.md) | 정책과 용어 | 중 |
| [4](fields/04-screens-and-flows.md) | 화면 흐름 | 중 |
| [5](fields/05-design-system.md) | 디자인 시스템 | 하 |
| [6](fields/06-frontend.md) | 프론트엔드 구조 | 중 |
| [7](fields/07-api-contracts.md) | API 규칙과 계약 | 중 |
| [8](fields/08-identity.md) | 로그인·본인확인·계정 | 상 |
| [9](fields/09-queue-admission.md) | 대기열·입장 | 상 |
| [10](fields/10-seat-hold.md) | 좌석 | 상 |
| [11](fields/11-payment.md) | 결제 | 상 |
| [12](fields/12-transfer-refund-settlement.md) | 양도·환불·정산 | 상 |
| [13](fields/13-offline-gate.md) | 현장 입장 | 상 |
| [14](fields/14-bot-defense.md) | 봇 방어 | 상 |
| [15](fields/15-notify-search.md) | 알림·검색 | 중 |
| [16](fields/16-control-tower.md) | 관제탑 | 중 |
| [17](fields/17-analytics-forensics.md) | 분석·사후 포렌식 | 중 |
| [18](fields/18-streaming.md) | 이벤트 흐름 | 중 |
| [19](fields/19-observability.md) | 관측 | 중 |
| [20](fields/20-infra-devops.md) | 인프라·배포 | 중 |
| [21](fields/21-security.md) | 보안 | 상 |
| [22](fields/22-verification.md) | 검증과 측정 | 상 |
| [23](fields/23-plans-progress-reviews.md) | 일정·진행·검토 기록 | 하 |

## 5. DB 설계 편 목록

1~11편은 면접 질문 순서다. 12~14편은 모든 저장소를 한눈에 보는 지도와 사전이다.

[1 무엇을 얼마나](db/01-what-and-how-much.md) · [2 저장소 고르기](db/02-choose-stores.md) · [3 핵심 표](db/03-core-tables.md) · [4 두 번 팔지 않기](db/04-no-double-sale.md) · [5 트랜잭션 경계](db/05-consistency-transactions.md) · [6 동시에 고칠 때](db/06-concurrency.md) · [7 인덱스와 쿼리](db/07-indexes-queries.md) · [8 Redis 키](db/08-redis-keys.md) · [9 커질 때](db/09-scaling.md) · [10 분석 저장소](db/10-analytics-store.md) · [11 개인정보](db/11-privacy.md) · [12 전체 지도](db/12-whole-map.md) · [13 PostgreSQL 표 사전](db/13-table-dictionary-postgres.md) · [14 Redis·ClickHouse 사전](db/14-table-dictionary-redis-clickhouse.md)

---

## 6. 연습하는 법

읽기만 해서는 말이 나오지 않는다. 한 주제를 세 길이로 말해 본다.

- **10초**: "좌석은 Redis로 빨리 잡고, 결제 직전에 PostgreSQL의 유일 제약으로 한 번 더 막습니다."
- **30초**: 위에 차례와 숫자를 더한다. "Lua 스크립트 하나가 빈자리와 1인 한도를 함께 확인하고 7분간 잡습니다. 결제사에 승인을 요청하기 직전에 판매 행을 넣는데, 같은 좌석의 살아 있는 행은 하나뿐입니다. 여기서 지면 승인을 부르지 않으니 돈이 나가지 않습니다."
- **3분**: 버린 방법, 고장 났을 때, 잰 값까지 말한다. "부품만 재면 0.15ms인데 서비스까지 이으면 목표 50ms에 250ms대가 나왔습니다."

그다음 꼬리 질문 다섯 단을 받아 본다.

| 단 | 물음 | 답에 넣을 것 |
| :---: | :--- | :--- |
| 1 | 왜 이렇게 했나 | 풀려던 문제의 크기 |
| 2 | 다른 방법은 | 버린 방법이 깨지는 곳, 고른 방법이 치른 값 |
| 3 | 고장 나면 | 무엇을 멈추고 무엇을 지키나 |
| 4 | 그 숫자의 근거는 | 계산식과 가정 |
| 5 | 실제로 해 봤나 | 어디서 어떤 조건으로 쟀나. 못 쟀으면 못 쟀다고 |

막히면 정본으로 가서 확인하고, 막힌 물음을 적어 두었다가 다시 묻는다. Claude에게 면접관을 맡겨도 좋다.

---

## 7. 표기

| 표기 | 뜻 |
| :--- | :--- |
| `[가정]` | 근거를 아직 확인하지 못하고 정해 둔 값. 말할 때도 가정이라고 밝힌다 |
| `[추정]` | 다른 값에서 셈한 어림 |
| `[실측 전]`, 표시 없는 성능 숫자 | 목표. 아직 재지 않았다 |
| 실측(PC) | 개발용 PC 한 대에서 잰 값 |
| 외삽 | 잰 범위 밖을 식으로 셈한 값. 몇 배 넓혔는지 함께 말한다 |
| K1~K10 | 숫자로 보이려는 기술 문제 열 가지([한 판 4단계](01-system-design.md)) |
| FR·NFR·POL·SCR·CMP | 기능 요구·품질 요구·정책·화면·부품의 번호 |

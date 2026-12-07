# 작업 계획: FIX-trust-grant(`trust_raw_writer` 쓰기를 `trust.behavior_raw`로 좁힘)

- **무엇**: 합치기 게이트(R-942)의 시험 리뷰가 실제 ClickHouse 24.12 컨테이너로 확인한 정본 위반을 고치는 작업 목록이다(`docs/architecture.md` §8.6의 4). 대기 중 재평가 작업자의 ClickHouse 사용자 `trust_raw_writer`가 데이터베이스 단위 권한(그 데이터베이스의 모든 표에 걸리는 권한) 때문에 봇 판정 표본 후보 원장 세 표에도 쓸 수 있다. 정본은 `trust.behavior_raw`(행동 신호 원시 표)에만 쓴다고 적는다. 이 문서는 검토 기록이고 규범이 아니다. 정본과 다르면 정본이 이긴다.
- **등급·차례**: B등급이다. 시험 먼저 코드 묶음(ADR-0372): 계획 → 시험(기준 트리에서 새 동작의 시험이 단언으로 실패하는 것을 본다) → 시험 리뷰(고정) → 구현. B등급은 구현 뒤 코드 리뷰와 검증 담당을 두지 않는다(ADR-0372, `docs/architecture.md` §8.6 3·5). 그래서 이 계획 커밋에는 `Batch-Grade`·`Batch-Order`를 달지 않는다.
- **바탕**: 작업 폴더 `D:/ticketpass-fix-grant`, 가지 `fix/trust-grant`, 기준 `develop` `6ee07548e`. 근거는 `docs/review/plans/F-04-21-trust.md` '합치기 게이트 지적'의 '남는 관찰'과 '합치기 게이트 지적 시험 재리뷰'의 '남는 관찰 의견'.
- **묶음**: 이 파일 이름이 ID(`FIX-trust-grant`). 요구사항 ID는 OPS-210(분석 층별 권한).
- **정본**: `docs/features/analytics.md` §11 사용자 표(`trust_raw_writer`·`bot_sample_writer` 행)와 '층별 권한 파일' 줄, §13 A-T27; `docs/security/asvs/analytics.md` v5.0.0-13.2.2; ADR-0399 결정 1, ADR-0406 결정 6, ADR-0444(이 계획 커밋이 새로 씀). 값은 이 파일에 옮겨 적지 않고 위치만 가리킨다.
- **손대지 않는 곳**: `services/ops-svc/src`(표본 원장 적재·배정 코드), `data/clickhouse/analytics/0004_bot_sample_review.sql`(이미 표 단위), `deploy/`(ClickHouse가 아직 없다, T4), 계약(`docs/api/`)과 생성물, 남의 미완 변경.

## 계획

### 1. 범위와 비범위

**범위**

1. `data/clickhouse/analytics/0001_users.sql`에서 `GRANT INSERT ON trust.* TO trust_raw_writer;`를 뺀다. 이 파일은 `trust` 데이터베이스와 사용자만 만든다(ADR-0444 결정 1).
2. `data/clickhouse/trust/0002_trust_raw_grants.sql`을 `trust_raw_writer` 권한의 유일한 원천으로 한다. 옛 데이터베이스 단위 권한을 먼저 걷고(`REVOKE INSERT ON trust.* FROM trust_raw_writer;`) 표 단위 INSERT를 준다(ADR-0444 결정 2). 여러 번 돌려도 결과는 같다.
3. 검사기 `tools/ci/analytics-access.mjs`가 옛 줄을 요구하던 것을 거꾸로 막게 바꾸고, `trust/0002`의 걷어 내기·표 단위 INSERT를 그 차례로 요구한다(ADR-0444 결정 3·4).
4. 실제 ClickHouse 시험과 정적 시험을 A-T27(정본 §13, 이 계획 커밋이 더함) ①~④로 단다. 기존 시험 가운데 옛 줄을 요구하거나 기대는 셋을 함께 고친다(§4).
5. 적용 차례 안내(`data/clickhouse/analytics/README.md`·`data/clickhouse/trust/README.md`)와 SQL·코드 주석의 옛 설명('`analytics/0001`이 데이터베이스 단위 권한을 준다')을 고친다.

**비범위**

| 하지 않는 일 | 왜 |
| --- | --- |
| 표본 원장 세 표를 다른 데이터베이스로 옮기기 | ADR-0444 '검토한 대안'. 권한 한 줄로 닫힌다 |
| `bot_sample_writer`·`an_ops_reader`의 권한 바꾸기 | 이미 표 단위이고 정본과 같다(ADR-0406 결정 6). A-T27 ②는 지킴 시험으로만 본다 |
| `trust_raw_writer`에 읽기(SELECT) 주기 | 정본·F-04-21-trust 계획 §4.2대로 주지 않는다. 기기 가명 찾기 읽기 길은 다른 슬라이스 |
| 운영 ClickHouse에 걷어 내기 적용, 배포 값·작업(Job) 만들기 | `deploy/`에 ClickHouse가 없다(T4). 운영 적용 때 `trust/0002`가 걷어 내기를 함께 하므로 따로 할 일이 없다 |
| `services/ops-svc/test-int/bot-sample-ledger.int.test.ts` BOT-080 ⑦에 `trust_raw_writer` 거절 더하기 | 그 시험은 `trust/0002`를 적용하지 않는 조립이다. `trust_raw_writer` 쪽은 배포 차례를 다 적용하는 A-T27이 본다. 회귀로만 돌린다(§6) |
| `services/inv-ingest/test-int/st-t22-cross-access.int.test.ts` 고치기 | 쓰기 계정이 `inv`에 넣지 못하는지 보는 시험이고, `trust_raw_writer`의 `trust` 권한과 상관없다. 고친 뒤 `trust_raw_writer`는 그 조립에서 권한이 하나도 없어 거절이 더 쉬워질 뿐 틀린 통과가 아니다. 회귀로만 돌린다 |
| `docs/security/asvs/analytics.md` 13.2.2 문장 | 이미 '`trust.behavior_raw` 쓰기만'으로 맞다. '테스트 결과' 칸은 `tools/ci/asvs-report.mjs`가 시험 이름의 `[ASVS v5.0.0-13.2.2]` 태그로 다시 낸다 |

### 2. 기준 트리 상태(`6ee07548e`)

| 영역 | 지금 | 근거 |
| --- | --- | --- |
| 정본 | §11 표: `trust_raw_writer` 쓰기는 `trust.behavior_raw`(30일), 표본 원장 세 표의 쓰기는 `bot_sample_writer`의 '같은 세 표만'. ASVS 13.2.2도 '`trust.behavior_raw` 쓰기만' | `docs/features/analytics.md` §11 표, `docs/security/asvs/analytics.md` 13.2.2 행 |
| 분석 권한 파일 | 데이터베이스 단위 `GRANT INSERT ON trust.* TO trust_raw_writer;`(마지막 줄 근처, 주석 '대기 중 재평가 작업자') | `data/clickhouse/analytics/0001_users.sql` |
| 표 단위 권한 파일 | `GRANT INSERT ON trust.behavior_raw TO trust_raw_writer;` 한 줄. 머리 주석이 '`analytics/0001`이 이미 `trust.*`를 준다'고 적는다 | `data/clickhouse/trust/0002_trust_raw_grants.sql` |
| 같은 데이터베이스의 다른 표 | 표본 원장 세 표와 표 단위 GRANT(`bot_sample_writer` SELECT·INSERT, `an_ops_reader`는 원장 SELECT) | `data/clickhouse/analytics/0004_bot_sample_review.sql` |
| ClickHouse 동작 | 데이터베이스 단위 권한이 있으면 표 단위 GRANT는 따로 행으로 남지 않고, 데이터베이스 단위를 걷으면 표 단위도 함께 사라진다. 배포 차례 그대로 `trust_raw_writer`가 `trust.bot_sample_review`에 INSERT된다(24.12.6.70) | `docs/review/plans/F-04-21-trust.md` MQ-01 ①과 재리뷰 '남는 관찰 의견' |
| 검사기 | 옛 줄을 글자 그대로 **요구**한다. 분석 SQL이 `trust.behavior_raw` 권한을 주는 것은 막는다. `trust/0002`와 `0004`는 읽지 않는다 | `tools/ci/analytics-access.mjs`의 0001 GRANT 목록, 끝의 inv·`trust.behavior_raw` 막기 |
| 검사기 시험 | 'inv 권한을 주면 막는다' 시험이 옛 줄을 바꿔 넣을 자리(앵커)로 쓴다 | `tools/ci/analytics-access.test.mjs` `OPS-210 ⑤ [ASVS v5.0.0-8.1.2] 연구 사용자에 …` |
| 실제 ClickHouse 시험 | `0001`·`0002`·`0003`만 적용하고 `trust.behavior_raw`는 단순 표로 직접 만든다. `trust/0002`·`0004`를 적용하지 않는다. `OPS-210 ①` 끝에서 `trust_raw_writer`의 `behavior_raw` INSERT가 데이터베이스 단위 권한으로 된다 | `data/tests_int/test_analytics_access.py` `setUpClass`, `test_ops210_1_layer_grants` |
| trust-reassess 정적 시험 | `analytics/0001`에 `GRANT INSERT ON trust.* TO trust_raw_writer`가 **있어야** 한다고 단언 | `services/trust-reassess/test/clickhouse-ddl.test.ts` `F-04-21 ⑩ …` |
| trust-reassess 통합 시험 | `beforeAll`이 배포 차례 권한을 '`behavior_raw`를 덮는 INSERT(데이터베이스 단위 허용)'로 보고, 손으로 `REVOKE INSERT ON trust.*` 뒤 `0002`만 다시 적용해 한 줄을 본다(R-942 MQ-01 ①) | `services/trust-reassess/test-int/reassess.int.test.ts` `beforeAll` |
| 배포 | `deploy/envs`·`deploy/local`에 ClickHouse가 없다. 운영 적용은 T4 | `deploy/` |

### 3. 정한 방향과 근거

- **방향**: 데이터베이스 단위 권한을 없애고 표 단위 한 줄만 남긴다. 걷어 내기는 `trust/0002`에 둔다. 결정과 대안 비교는 ADR-0444에 적었다. 요점만:
  - 허용을 열거하는 쪽이 최소 권한(ASVS 13.2.2)에 맞다. 데이터베이스 단위를 두고 원장 세 표만 걷는 부분 회수는 표가 늘 때마다 조용히 넓어진다.
  - 걷어 내기를 `analytics/0001`에 두면 `trust/0002` 뒤에 `0001`을 다시 돌렸을 때 표 단위 권한까지 지워진다(데이터베이스 단위 걷어 내기는 표 단위를 함께 지운다, §2). 늘 `0001` 뒤에 도는 `trust/0002`에 두면 차례가 어긋나지 않고, 여러 번 돌려도 `(INSERT, trust, behavior_raw)` 한 줄이다.
  - 걷어 내기가 필요한 까닭: 권한은 더하기만 하므로 줄을 지워도 이미 옛 `0001`을 적용한 저장소에는 넓은 권한이 남는다. 지금 아는 환경(통합 시험의 새 컨테이너, ClickHouse가 없는 배포)에는 그런 곳이 없지만, 한 줄로 결과가 늘 같아지므로 둔다.
- **ADR**: ADR-0399 결정 1의 '`trust_raw_writer`(trust INSERT)'를 좁히는 결정이라 새 ADR-0444를 썼다. ADR-0399 상태 줄에 'ADR-0444가 좁혔다'를 더했다.
- **정본**: §11 표와 ASVS 13.2.2 문장은 이미 맞아 고치지 않는다. 이 계획 커밋은 정본에 두 가지만 더했다. ① §11 '층별 권한 파일' 줄에 '`trust`에는 데이터베이스 단위 권한을 주지 않고 표마다 주며, `trust_raw_writer`의 권한은 `trust/0002`가 옛 권한을 걷은 뒤 준다(ADR-0444)'(새 규칙이라 정본에 위치를 둔다). ② §13에 시험 A-T27(①~④). 시험 이름의 ID와 세부 번호를 장부(`tools/ci/ledger.mjs`)가 정본에서 찾으므로 시험 전에 정본에 있어야 한다.

### 4. 바꿀 파일

| 파일 | 담당 | 무엇 |
| --- | --- | --- |
| `docs/adr/0444-trust-raw-writer-table-grant-only.md` | 계획(이 커밋) | 새 ADR |
| `docs/adr/0399-analytics-layer-access-and-silver-audit.md` | 계획(이 커밋) | 상태 줄에 ADR-0444가 결정 1을 좁혔다는 문장 |
| `docs/features/analytics.md` | 계획(이 커밋) | §11 '층별 권한 파일' 줄 한 문장, §13 A-T27 행 |
| `docs/review/plans/FIX-trust-grant.md` | 계획(이 커밋) | 이 파일 |
| `data/tests_int/test_analytics_access.py` | 시험 | `setUpClass`에 배포 차례 더하기(`trust/0002`, `0004`, 비밀번호 자리 `PEAKET_ANALYTICS_BOT_SAMPLE_WRITER_PASSWORD`), A-T27 ①②③ 시험 셋 |
| `tools/ci/analytics-access.test.mjs` | 시험 | 바탕 파일 목록(`READS`)에 `trust/0002`·`0004`·`trust/README.md` 더하기, A-T27 ④ 시험, 'inv 권한' 시험의 앵커를 옛 줄이 아닌 줄(예 `GRANT INSERT ON rt.* TO rt_writer;`)로 바꾸기 |
| `services/trust-reassess/test/clickhouse-ddl.test.ts` | 시험 | `F-04-21 ⑩` 정적 단언을 뒤집는다: `analytics/0001`에 `trust_raw_writer`에게 주는 GRANT와 `ON trust.*` GRANT가 **없고**, `trust/0002`에 걷어 내기가 표 단위 GRANT보다 앞에 있다 |
| `services/trust-reassess/test-int/reassess.int.test.ts` | 시험 | 배포 차례 뒤 `trust_raw_writer` 권한이 정확히 `(INSERT, trust, behavior_raw)` 한 줄인지(데이터베이스 단위 행 없음) 본다. 손으로 하던 `REVOKE` 뒤 다시 적용하기는 `trust/0002`가 하므로 걷는다. 단언은 `beforeAll`이 아니라 이름 있는 시험 `F-04-21 ⑩ … 통합 …` 안에 두어 실패가 그 이름으로 드러나게 한다(이름은 바꾸지 않는다) |
| `data/clickhouse/analytics/0001_users.sql` | 구현 | `GRANT INSERT ON trust.* TO trust_raw_writer;`와 그 주석을 빼고, 그 자리에 '권한은 `trust/0002`가 준다(ADR-0444)' 주석 |
| `data/clickhouse/trust/0002_trust_raw_grants.sql` | 구현 | `REVOKE INSERT ON trust.* FROM trust_raw_writer;` 뒤 `GRANT INSERT ON trust.behavior_raw TO trust_raw_writer;`. 머리 주석의 옛 설명 고침 |
| `data/clickhouse/trust/0001_behavior_raw.sql` | 구현 | 4줄 주석('`analytics/0001`이 데이터베이스 단위 권한을 준다')만 고침. 문장은 그대로(이전 실행기는 주석 줄을 지우고 적용하며 체크섬을 보지 않는다) |
| `tools/ci/analytics-access.mjs` | 구현 | 옛 줄 요구를 빼고, `analytics/*.sql`(0001~0004)에 `ON trust.*` GRANT나 `TO trust_raw_writer` GRANT가 있으면 막고, `trust/0002`에 걷어 내기 → 표 단위 INSERT 차례가 없거나 SELECT·다른 표 권한이 있으면 막는다. 머리 주석에 ADR-0444 |
| `data/clickhouse/analytics/README.md` | 구현 | 적용 차례 표 1행 '데이터베이스 단위 권한'에 '`trust`에는 주지 않는다(표 단위, ADR-0444)'를 적고, `trust_raw_writer` 권한은 `data/clickhouse/trust/README.md` 차례(`trust/0001` → `trust/0002`)를 가리킨다 |
| `data/clickhouse/trust/README.md` | 구현 | 적용 차례 1의 '데이터베이스 단위 `INSERT` 권한'을 빼고, 3에 '옛 데이터베이스 단위 권한을 걷고 표 단위 `INSERT`만 준다(여러 번 돌려도 같다)'. '권한' 절에 ADR-0444 |
| `services/trust-reassess/src/clickhouse.ts` | 구현 | 2줄 주석의 근거 파일을 `data/clickhouse/trust/0002_trust_raw_grants.sql`로 고침(동작 변화 없음) |

- 시험 담당은 시험 파일만, 구현 담당은 구현 파일만 바꾼다. 구현 담당은 고정된 시험을 고치지 못하고, 시험이 정본과 어긋나 보이면 멈추고 '시험 이의'로 올린다(`docs/architecture.md` §8.6 3).

### 5. 시험 계획

시험 이름에 ID와 세부 번호를 단다. ID는 정본 `docs/features/analytics.md` §13 **A-T27**(이 계획 커밋이 더함)이고 ①~④는 그 행의 세부 번호다. 최소 권한 시험이라 `[ASVS v5.0.0-13.2.2]` 태그를 단다. 시험 담당은 먼저 `peaket-test-antipatterns` 지침을 읽는다. 특히 권한 거절은 '표가 없어서'가 아니라 '권한이 없어서'인지 오류 글(`ACCESS_DENIED`·`Not enough privileges`)로 본다(BOT-080 ⑦·ST-T22의 꼴).

| 시험 이름 | 무엇을 보나 | 파일 | 기준 트리에서 기대 |
| --- | --- | --- | --- |
| `A-T27 ① [ASVS v5.0.0-13.2.2] trust_raw_writer는 배포 차례 뒤 trust.behavior_raw에만 넣고 표본 원장 세 표에는 넣지 못한다`(파이썬 독스트링, 함수 이름 `test_a_t27_1_…`) | `setUpClass`가 `analytics/0001` → (`trust.behavior_raw` 표) → `trust/0002` → `0002`·`0003` → `0004` 차례로 적용한 뒤: `system.grants`에서 `trust_raw_writer`의 행이 정확히 `(INSERT, trust, behavior_raw, 열 없음, 부분 회수 아님)` 한 줄, `behavior_raw` INSERT 성공, `bot_sample_verdict`·`bot_sample_queue`·`bot_sample_review` INSERT는 권한 오류 | `data/tests_int/test_analytics_access.py` | **실패**: 옛 `0001`의 `INSERT ON trust.*` 때문에 권한 행이 `(INSERT, trust, NULL)`이고 세 표 INSERT가 된다 |
| `A-T27 ② [ASVS v5.0.0-13.2.2] bot_sample_writer는 trust.behavior_raw에 넣지도 읽지도 못한다` | 같은 조립에서 `bot_sample_writer`의 `behavior_raw` INSERT·SELECT가 권한 오류 | 같은 파일 | 통과(지킴 시험. `0004`가 이미 표 단위다) |
| `A-T27 ③ [ASVS v5.0.0-13.2.2] 옛 데이터베이스 단위 권한이 남은 저장소도 trust/0002를 다시 적용하면 behavior_raw 한 줄로 좁혀진다` | 관리자 계정으로 옛 `0001`의 그 줄(`GRANT INSERT ON trust.* TO trust_raw_writer`)을 적용해 옛 저장소를 재현한다(옛 파일을 흉내 내는 것임을 주석에 적는다). 이어서 `trust/0002`를 **두 번** 적용한 뒤 권한 행이 ①과 같은 한 줄이고, 세 표 INSERT는 거절, `behavior_raw` INSERT는 된다. 끝난 뒤 상태가 ①과 같아 다른 시험에 새지 않는다 | 같은 파일 | **실패**: 옛 `trust/0002`에 걷어 내기가 없어 데이터베이스 단위 권한이 남는다 |
| `A-T27 ④ [ASVS v5.0.0-13.2.2] 분석 권한 파일이 trust 데이터베이스 단위 권한이나 trust_raw_writer 권한을 주면 막는다` | 실제 저장소 파일을 복사한 바탕에서 (가) `0001`의 다른 GRANT 줄(예 `GRANT INSERT ON rt.* TO rt_writer;`) 뒤에 `GRANT INSERT ON trust.* TO trust_raw_writer;`를 넣으면 막힘 (나) `0004`에 `GRANT INSERT ON trust.* TO bot_sample_writer;`처럼 다른 사용자의 데이터베이스 단위 권한을 넣어도 막힘 (다) 분석 파일에 `GRANT INSERT ON trust.bot_sample_review TO trust_raw_writer;`를 넣으면 막힘. 실패 글에 파일과 'trust'가 든다 | `tools/ci/analytics-access.test.mjs` | **실패**: 지금 검사기는 (가)를 오히려 요구하고 (나)(다)를 보지 않는다 |
| `A-T27 ④ [ASVS v5.0.0-13.2.2] trust/0002에서 걷어 내기나 표 단위 INSERT가 빠지거나 차례가 뒤바뀌면 막는다` | 바탕의 `trust/0002`에서 (가) `REVOKE` 줄을 지움 (나) `GRANT INSERT ON trust.behavior_raw` 줄을 지움 (다) 두 줄 차례를 바꿈 (라) `GRANT SELECT ON trust.behavior_raw TO trust_raw_writer;`를 더함 — 넷 다 막힘 | 같은 파일 | **실패**: 지금 검사기는 `trust/0002`를 읽지 않는다 |
| (고침) `OPS-210 ⑤ [ASVS v5.0.0-8.1.1] [ASVS v5.0.0-8.1.2] 층별 사용자·프로필·권한·실버 조회 기록이 정본과 맞는다` | 이름 그대로. 실제 저장소에서 검사기 실패 0건 | 같은 파일 | 통과(구현 뒤에도 통과해야 한다. 구현 전 바탕에서 A-T27 ④가 실패하는 것과 함께 본다) |
| (고침) `OPS-210 ⑤ [ASVS v5.0.0-8.1.2] 연구 사용자에 실버 7표 밖 권한이나 조사 저장소 권한을 주면 막는다` | 이름·단언 그대로, `inv` 줄을 넣을 앵커만 옛 줄이 아닌 줄로 바꾼다(구현 뒤 옛 줄이 없어지면 `set`이 '찾지 못했다'로 깨진다) | 같은 파일 | 통과 |
| (고침) `F-04-21 ⑩ [ASVS v5.0.0-16.3.3] DDL은 journeyId 열이 없고 ORDER BY·PARTITION·30일 TTL·쓰기 권한을 지킨다` | 이름 그대로. 권한 단언을 §4 표대로 뒤집는다 | `services/trust-reassess/test/clickhouse-ddl.test.ts` | **실패**: `0001`에 옛 줄이 있고 `trust/0002`에 걷어 내기가 없다 |
| (고침) `F-04-21 ⑩ [ASVS v5.0.0-16.3.3] 통합: trust_raw_writer는 INSERT만 되고 SELECT는 거절된다` | 이름 그대로. 배포 차례(손으로 걷기 없음) 뒤 권한이 정확히 한 줄(`toEqual`)이고, INSERT 됨·SELECT 거절은 지금대로 | `services/trust-reassess/test-int/reassess.int.test.ts` | **실패**: 권한 행이 `(INSERT, trust, NULL)` |
| (고침) `OPS-210 ① 층별 사용자·프로필 …`(파이썬) | 단언은 그대로. `setUpClass`가 `trust/0002`를 적용하므로 끝의 `trust_raw_writer` INSERT가 표 단위 권한으로 된다 | `data/tests_int/test_analytics_access.py` | 통과 |

- 단언 값의 출처: 권한 모양과 거절 대상은 정본 §11 표(`trust_raw_writer`·`bot_sample_writer` 행)와 ADR-0444 결정 1~3, 적용 차례는 `data/clickhouse/trust/README.md`(정본 §11 '층별 권한 파일'이 가리킴). 시험 안에 SQL 원문을 새로 쓰지 말고 저장소 SQL 파일을 읽어 적용한다(③의 옛 줄 한 줄만 예외, 옛 상태 재현용).
- 세 표 INSERT는 표가 받는 최소 행(예 BOT-080 ⑦처럼 `INSERT INTO trust.bot_sample_review (event_id) VALUES (…)`)으로 한다. 권한이 있으면 실제로 들어가야 ③의 '옛 상태에서는 된다'를 볼 수 있다. 거절 판정은 기존 `denied()`(권한 오류 글만 거절로 센다)를 쓴다.
- 하지 말 것: 시험이 `GRANT`를 더해 허용을 만들기(③의 옛 상태 재현 말고는 없다), 표를 만들지 않은 채 거절을 보기(원장 세 표는 `0004`로 먼저 만든다), 고정 대기.

### 6. 차례

1. **계획**(이 커밋): 이 파일, ADR-0444, ADR-0399 상태 줄, 정본 §11 한 문장·§13 A-T27.
2. **시험**(새 세션): §5의 시험을 쓰고 기준 트리(`6ee07548e` + 이 계획 커밋)에서 돌려 '실패 확인' 절을 채운다. 새 동작 시험(①·③·④, `F-04-21 ⑩` 둘)이 **단언으로** 실패하고, 지킴 시험(②)과 고친 기존 시험은 통과하는지 적는다. 수집 실패·컨테이너 시작 실패는 실패 확인으로 세지 않는다. Docker가 필요한 둘(파이썬·reassess 통합)은 Docker 잠금 `D:/ticketpass-locks/docker`를 잡고 돌린다.
3. **시험 리뷰**(새 세션): 거절이 권한 오류인지, ③이 옛 상태를 정말 재현하는지(먼저 세 표 INSERT가 되는 것을 본 뒤 `trust/0002`를 적용), ①이 행 모양과 실제 INSERT 둘 다 보는지, 기존 시험이 약해지지 않았는지 본다. 지적은 시험 담당이 고치고 리뷰가 확인하면 시험을 고정한다. '리뷰' 절에 적는다.
4. **구현**(새 세션): §4의 구현 파일을 바꿔 고정된 시험을 모두 통과시킨다. 시험은 고치지 않는다.
5. **게이트·기록**(감독): §7 명령, `roles-check`, 합치기와 기록.

B등급이라 구현 뒤 코드 리뷰와 검증 담당(verify)은 없다(ADR-0372).

### 7. 확인 명령(저장소 뿌리에서)

1. `node --test tools/ci/analytics-access.test.mjs` 와 `node tools/ci/analytics-access.mjs`
2. `pnpm --filter @peaket/trust-reassess test test/clickhouse-ddl.test.ts`, 이어서 `pnpm --filter @peaket/trust-reassess test`(전체 단위)
3. `pnpm exec turbo run build --filter=@peaket/trust-reassess^...` 뒤 `pnpm --filter @peaket/trust-reassess test:integration test-int/reassess.int.test.ts`(Docker)
4. `data/`에서 `PYTHONUTF8=1 .venv/Scripts/python -m unittest tests_int.test_analytics_access -v`(Docker, ClickHouse 24.12)
5. 회귀(Docker, `analytics/0001`을 적용하는 다른 통합 시험): `pnpm exec turbo run build --filter=@peaket/ops-svc^...` 뒤 `pnpm --filter @peaket/ops-svc test:integration test-int/bot-sample-ledger.int.test.ts`, `pnpm --filter @peaket/inv-ingest test:integration test-int/st-t22-cross-access.int.test.ts`
6. `pnpm --filter @peaket/trust-reassess typecheck`, `corepack pnpm lint`
7. `python tools/doc-check/check_all.py`, `node tools/ci/ledger.mjs --batch F-04-6`(A-T27 이름이 정본 세부 번호와 맞는지; OPS-210은 F-04-6 묶음 몫이다)
8. `node tools/ci/roles-check.mjs --base origin/develop --head fix/trust-grant`

Docker를 쓰는 3·4·5는 잠금을 잡고 차례로 돌리며(겹치지 않기), 끝나면 시험이 띄운 컨테이너가 남지 않았는지 본다. kind·k6·AWS는 쓰지 않는다.

### 8. 남는 위험과 열린 질문

- **운영 적용 차례**: 고친 뒤에는 `analytics/0001`만 적용한 저장소에서 재평가 작업자가 원시 표에 쓰지 못한다. 배포 조립은 이미 `trust/0001` → `trust/0002`를 요구하지만(`data/clickhouse/trust/README.md`), 운영 적용 작업(T4)을 만들 때 `trust/0002`를 빠뜨리면 작업자의 첫 INSERT가 권한 오류로 멈춘다. 조용히 넓어지는 것보다 낫고 바로 드러난다. T4 배포 작업에서 볼 항목으로 남긴다.
- **ClickHouse 판 차이**: 걷어 내기의 동작(데이터베이스 단위 걷기가 표 단위도 지움, 걷을 권한이 없으면 오류 없이 넘어감)은 24.12에서만 확인했다. 운영 대상은 26.8 LTS다(`data/clickhouse/trust/README.md` '환경별 차이'). A-T27 ③이 판을 올릴 때 이것을 다시 본다.
- **`ON CLUSTER`**: 운영 표 DDL은 `ON CLUSTER`를 쓰지만 사용자·권한 파일은 쓰지 않는다(기존 꼴 그대로). 운영의 접근 정보 복제 방식은 이 묶음에서 정하지 않는다(T4).
- **열린 질문**: 없음. 정본은 이미 표 단위였고, 결정은 ADR-0444로 닫았다.

## 실패 확인

- **기준 트리**: `fix/trust-grant` `a3022f43a`(= `develop` `6ee07548e` + 이 계획 커밋)에 시험 파일 넷만 바꾼 트리. 구현 파일(SQL·검사기·README·서비스 코드)은 그대로다. 2026-12-07 11:20~11:26(+09:00), 시험 담당 `claude-trust-grant-test`.
- **Docker**: 잠금 `D:/ticketpass-locks/docker`를 `claude-trust-grant-test`로 잡고 둘을 차례로 돌린 뒤 놓았다. 시험이 띄운 컨테이너는 남지 않았다(남은 것은 다른 세션의 `lane4-demo-control-plane`뿐).

| 명령(저장소 뿌리, 파이썬은 `data/`) | 결과 | 실패 줄 요지 |
| --- | --- | --- |
| `node --test tools/ci/analytics-access.test.mjs` | 6개 중 통과 4·실패 2 | 실패: `A-T27 ④ … trust 데이터베이스 단위 권한이나 trust_raw_writer 권한을 주면 막는다` — `(가) 0001의 trust.* 권한을 막지 않았다: []`. `A-T27 ④ … trust/0002에서 걷어 내기나 …` — `(나) 표 단위 INSERT 빠짐를 막지 않았다: []`(검사기가 `trust/0002`를 읽지 않는다). 통과: `OPS-210 ⑤` 넷(앵커를 `GRANT INSERT ON rt.* TO rt_writer;`로 바꾼 'inv 권한' 시험 포함) |
| `pnpm --filter @peaket/trust-reassess test test/clickhouse-ddl.test.ts` | 1개 중 실패 1 | `F-04-21 ⑩ … 쓰기 권한을 지킨다` — `trust/0002는 걷어 내기 → 표 단위 INSERT 두 문장이다`: 받은 목록에 `REVOKE INSERT ON trust.* FROM trust_raw_writer`가 없다 |
| `pnpm --filter @peaket/trust-reassess test:integration test-int/reassess.int.test.ts`(ClickHouse 24.12·Kafka 3.9.2·Valkey 8.1) | 4개 중 통과 3·실패 1 | `F-04-21 ⑩ … 통합: trust_raw_writer는 INSERT만 되고 SELECT는 거절된다` — `배포 차례 뒤 trust_raw_writer 권한`: 기대 `table: 'behavior_raw'`, 받음 `table: null`(데이터베이스 단위 `(INSERT, trust, NULL)`). 통과: B-T13 등 셋 |
| `PYTHONUTF8=1 <venv>/python -X utf8 -m unittest tests_int.test_analytics_access -v`(ClickHouse 24.12) | 5개 중 통과 3·실패 2 | `A-T27 ①`·`A-T27 ③` — 둘 다 `[('INSERT', 'trust', None, None, 0)] != [('INSERT', 'trust', 'behavior_raw', None, 0)]`. ③은 옛 줄을 관리자로 준 뒤 원장 INSERT가 실제로 들어가는 것을 먼저 보고, `trust/0002`를 두 번 적용한 뒤에도 넓은 권한이 남아 실패한다. 통과: `A-T27 ②`, `OPS-210 ①`·`②` |

- 계획 §5 표의 '기준 트리에서 기대'와 같다: 새 동작 시험(①·③·④ 둘·ddl ⑩·통합 ⑩)은 단언으로 실패하고, 지킴 시험 ②와 고친 기존 시험(OPS-210 ①·②·⑤)은 통과한다. 수집 실패·컨테이너 시작 실패는 없었다.
- 파이썬 가상 환경: 작업 폴더 `data/`에는 `.venv`가 없어 메인 폴더의 `D:/ticketpass/data/.venv/Scripts/python.exe`를 작업 폴더 `data/`에서 돌렸다(`tests_int`는 작업 폴더 파일을 읽는 것을 확인).
- **고친 뒤 모양으로 한 번 더(확인용, 커밋하지 않음)**: 시험이 맞는 구현에서 통과하는지 보려고 `analytics/0001`의 옛 줄 하나를 지우고 `trust/0002`의 GRANT 앞에 `REVOKE INSERT ON trust.* FROM trust_raw_writer;`만 넣은 임시 트리에서 돌렸다. 파이썬 5/5, `reassess.int` 4/4, `clickhouse-ddl` 1/1 통과. 바로 원래 파일로 되돌렸다(`git status`에 SQL 변경 없음). 검사기 시험 ④는 검사기 본체를 고쳐야 통과하므로 이 확인에 넣지 않았다.

## 리뷰

### 시험 리뷰(`claude-trust-grant-test-review`, 2026-12-07)

- **받은 것**: 시험 커밋 `c55ccc621`(세션 `claude-trust-grant-test`)의 시험 파일 넷, 이 계획(§4·§5·실패 확인), ADR-0444, 정본 `docs/features/analytics.md` §11·§13 A-T27, `docs/security/asvs/analytics.md` v5.0.0-13.2.2. `peaket-test-antipatterns` 지침(§2 금지 기능, §4 TA-C01·C03·C05·V09·V15, §6 점검표)으로 대조했다.
- **결론: 시험 고정.** 고칠 지적은 없다. 아래 RV-01~RV-04는 모두 비차단이고, 받아들이는 한계나 이 묶음 밖의 관찰로 적는다.

#### 판단

| 본 것 | 판단 | 근거 |
| --- | --- | --- |
| 정본·ADR 요구를 잡는가 | 잡는다 | A-T27 ①은 권한 행 모양(정확히 `(INSERT, trust, behavior_raw, NULL, 0)` 한 줄)과 실제 INSERT(넣은 행 수 1)와 세 표 거절(권한 오류 글 + 행 수 0)을 함께 본다. ②는 `bot_sample_writer`가 자기 원장 표에는 실제로 넣는 것을 먼저 보여 거절이 연결·로그인 탓이 아님을 보인다. ③은 관리자로 옛 줄을 준 뒤 원장 INSERT가 **실제로 들어가는 것**(행 수 1)을 먼저 보고 `trust/0002`를 두 번 적용한다(옛 상태 재현이 진짜다). ④는 ADR-0444 결정 1·3·4의 막을 꼴(분석 파일의 `ON trust.*`·`TO trust_raw_writer`, `trust/0002`의 걷어 내기·표 단위 INSERT 빠짐·차례 바뀜·SELECT)을 각각 한 바탕에서 넣는다 |
| 거절이 실제 권한 오류인가 | 그렇다 | 파이썬 `denied()`는 `ACCESS_DENIED`·`Not enough privileges`·`Code: 497`만 거절로 센다. 통합 ⑩의 SELECT 거절은 `rejects.toThrow()`(아무 오류)에서 같은 세 글자 정규식으로 좁혔다(`ClickHouseHttp`가 서버 본문 첫 줄을 오류 글에 싣는 것 확인, `services/trust-reassess/src/clickhouse.ts` 48행). 원장 세 표 INSERT 문장이 **권한 있는 계정에서는 실제로 들어가는지** 따로 확인했다(아래 '내가 돌린 것' 4) — 문장이 틀려서 나는 오류를 거절로 잘못 세는 길이 없다 |
| ddl 시험이 문장 글자 그대로를 요구하는 것 | 정당하다 | ADR-0444 결정 2가 두 문장(`REVOKE INSERT ON trust.* FROM trust_raw_writer`, `GRANT INSERT ON trust.behavior_raw TO trust_raw_writer`)을 그대로 적고 `trust/0002`를 유일한 원천으로 정한다. 정확히 두 문장(`toEqual`)이라 다른 표·데이터베이스 단위 GRANT를 덧붙이는 실수를 CI(단위 시험)에서 잡는 유일한 정적 장치이기도 하다(RV-01·RV-02). 소문자 등 같은 뜻 다른 글자의 거짓 실패는 RV-03 |
| 시험 사이 상태 누수(③) | 없다 | `addCleanup`은 거꾸로 돈다: 먼저 `REVOKE INSERT ON trust.*`, 다음 `trust/0002` 적용. 고친 트리에서는 ①과 같은 한 줄로 돌아간다(실패해도 돈다). 행은 시험마다 새 `uuid`라 행 수 단언이 서로 섞이지 않는다 |
| 기존 OPS-210 시험이 약해졌나 | 아니다 | 파이썬 `OPS-210 ①`은 단언이 그대로이고 끝의 INSERT 문장만 실제 표 모양(`trust/0001`을 적용하게 바뀜)에 맞췄다. `trust.behavior_raw` SELECT 거절 단언은 남았다. 검사기 `OPS-210 ⑤` 'inv 권한' 시험은 단언 그대로, 앵커만 고친 뒤에도 남는 `GRANT INSERT ON rt.* TO rt_writer;`로 옮겼다(0001 83행에 있음). 통합 `beforeAll`의 옛 단언(데이터베이스 단위 허용 + 손으로 걷은 뒤 0002만)은 배포 차례 그대로의 정확한 한 줄(`toEqual`)로 바뀌어 더 세다. 같은 파일의 B-T13 등 셋은 고친 뒤 같은 권한으로 돈다 |
| 거짓 통과 길(0개 실행·skip·조건 안 단언) | 없다 | ④는 `cleanFixture()`가 고치지 않은 바탕이 막힘 0건임을 먼저 단언해, 막힘이 바꾼 줄 때문임을 보장한다. `blocksTrust`는 파일 경로를 뺀 글에 'trust'가 있어야 한다(경로에 'trust'가 없는 두 파일만 쓴다). ④ 둘째 시험은 기준 트리에 없는 `REVOKE` 줄을 지우는 (가)(다)를 뒤에 두어, 기준 트리에서는 (나)의 **단언**으로 실패한다(`set`의 '찾지 못했다'가 아님). skip·`.only`·고정 대기·타입 탈출 없음 |

#### 지적

| ID | 정도 | 위치 | 내용 | 처리 |
| --- | --- | --- | --- | --- |
| RV-01 | 낮음(비차단) | `tools/ci/analytics-access.test.mjs` A-T27 ④ 둘째 시험 | `trust/0002` 안에 다른 표 권한(예 `GRANT INSERT ON trust.bot_sample_queue TO trust_raw_writer;`)이나 걷어 내기 뒤 데이터베이스 단위 GRANT를 되살리는 꼴은 ④에 없다(계획 §4 검사기 설명의 '다른 표 권한'). ADR-0444 결정 4와 계획 §5 ④ (가)~(라)에는 없는 꼴이라 시험 담당 몫의 누락은 아니다. 같은 꼴은 ddl ⑩의 정확한 두 문장 단언(CI 단위 시험)과 A-T27 ①·③, 통합 ⑩(손으로 돌림)이 잡는다 — 아래 '내가 돌린 것' 6에서 확인 | 받아들이는 한계. 고치지 않는다 |
| RV-02 | 중간(비차단, 이 묶음 밖) | `.github/workflows/ci-node.yml` | `data/tests_int`(파이썬)과 `@peaket/trust-reassess test:integration`은 어느 CI 잡에도 없다(TA-V15). 그래서 A-T27 ①②③과 통합 ⑩의 실제 ClickHouse 근거는 손으로 돌린 기록뿐이다. 이 묶음이 만든 상태가 아니고(두 시험 모두 이전부터 CI 밖), CI에서 지키는 것은 정적 시험 둘(검사기 ④, ddl ⑩)이다. 정적 둘이 파일 모양의 회귀를 막으므로 이 묶음의 위험은 낮다 | 감독에게 알린다(CI 잡 더하기는 별도 결정). 고정을 막지 않는다 |
| RV-03 | 낮음(비차단) | `services/trust-reassess/test/clickhouse-ddl.test.ts` ⑩ | 공백만 정규화하고 대소문자·같은 뜻 다른 문장(`REVOKE ALL ON trust.* …`, 소문자)은 거짓 실패한다. ADR 결정 2가 문장을 그대로 적었고 저장소 SQL은 모두 대문자 꼴이라 드문 작성 꼴이다. 검사기 ④도 같은 글자를 앵커로 쓴다 | 받아들이는 한계 |
| RV-04 | 낮음(비차단) | `data/tests_int/test_analytics_access.py` A-T27 ③ | **기준 트리에서만** ③의 정리가 `setUpClass`와 다른 상태(표 단위 한 줄)를 남긴다(옛 `0001`의 데이터베이스 단위 권한까지 걷으므로). 이름 차례상 ③ 뒤에 도는 `OPS-210 ①`은 `behavior_raw` INSERT만 필요해 결과가 같다. 고친 트리에서는 정리 뒤 상태가 `setUpClass`와 같다 | 받아들이는 한계 |

#### 내가 돌린 것(작업 폴더 `D:/ticketpass-fix-grant`, HEAD `c55ccc621`, 2026-12-07 11:35까지)

Docker 둘은 잠금 `D:/ticketpass-locks/docker`를 `claude-trust-grant-test-review`로 잡고 차례로 돌린 뒤 놓았다. 끝난 뒤 시험이 띄운 컨테이너는 남지 않았다(실행 중인 것은 다른 세션의 `lane4-demo-control-plane`뿐).

| # | 트리 | 명령 | 결과 |
| --- | --- | --- | --- |
| 1 | 기준(HEAD) | `node --test --test-reporter=tap tools/ci/analytics-access.test.mjs` | 6개 중 통과 4·실패 2: A-T27 ④ 첫째 `(가) 0001의 trust.* 권한을 막지 않았다: []`, 둘째 `(나) 표 단위 INSERT 빠짐를 막지 않았다: []`. `OPS-210 ⑤` 넷 통과 |
| 2 | 기준 | `pnpm --filter @peaket/trust-reassess test test/clickhouse-ddl.test.ts` | 1개 중 실패 1: 받은 목록에 `REVOKE …` 없음 |
| 3 | 기준 | `pnpm --filter @peaket/trust-reassess test:integration test-int/reassess.int.test.ts` | 4개 중 통과 3·실패 1: ⑩ `table: null`(기대 `behavior_raw`), 42.6초 |
| 3' | 기준 | `data/`에서 `PYTHONUTF8=1 D:/ticketpass/data/.venv/Scripts/python.exe -X utf8 -m unittest tests_int.test_analytics_access -v` | 5개 중 통과 3·실패 2: A-T27 ①·③ 둘 다 `[('INSERT', 'trust', None, None, 0)] != [('INSERT', 'trust', 'behavior_raw', None, 0)]`. ②·OPS-210 ①② 통과 |
| 4 | 고친 모양(임시: `0001` 옛 줄을 주석으로, `trust/0002` GRANT 앞에 `REVOKE`) | 원장 세 표 INSERT 문장을 `bot_sample_writer`로 실행하는 일회용 확인(스크래치 폴더 스크립트, 시험 모듈의 `setUpClass` 재사용) | 세 표 모두 행 1개 들어감 — `LEDGER_INSERTS` 문장이 유효하다 |
| 5 | 고친 모양 | 위 2·3·3' | ddl 1/1, 통합 4/4, 파이썬 5/5 통과 |
| 6 | 반쯤 고친 모양 M1(`0001` 줄만 지우고 `REVOKE` 없음) | 3' | 5개 중 실패 1: A-T27 ③만(데이터베이스 단위 권한이 남음). ③이 걷어 내기를 실제로 요구한다 |
| 6' | 넓게 잘못 고친 모양 M2(고친 모양 + `trust/0002`에 `GRANT INSERT ON trust.bot_sample_queue TO trust_raw_writer;`) | 2·3·3' | ddl 실패, 통합 ⑩ 실패(`bot_sample_queue` 행), 파이썬 A-T27 ①·③ 실패(두 줄). 권한이 넓게 남는데 통과하는 길이 없다 |

- 임시 변경은 스크래치 폴더에 떠 둔 원본으로 되돌렸고 `git status`에 변경이 없음을 확인했다. 검사기 시험 ④는 검사기 본체를 고쳐야 통과하므로 고친 모양 확인에 넣지 않았다(실패 확인 절과 같다).
- 기대(계획 §5 표)와 같다: 새 동작 시험(①·③·④ 둘·ddl ⑩·통합 ⑩)만 단언으로 실패하고, 지킴 시험 ②와 고친 기존 시험은 통과한다.

## 구현 결과

- **구현 담당**: `claude-trust-grant-impl`, 2026-12-07, 바탕 `b2f3049ad`(시험 고정). 시험 파일은 바꾸지 않았다.
- **바꾼 것**(§4 구현 몫):
  - `data/clickhouse/analytics/0001_users.sql`: `trust` 데이터베이스 단위 INSERT 한 줄을 빼고 그 자리와 머리 주석에 '`trust_raw_writer` 권한은 `trust/0002`가 준다(ADR-0444)'를 적었다. 데이터베이스·사용자 만들기는 그대로.
  - `data/clickhouse/trust/0002_trust_raw_grants.sql`: 문장 둘 — 걷어 내기(`REVOKE INSERT ON trust.*`) 다음 `trust.behavior_raw` 표 단위 INSERT(ADR-0444 결정 2 글자 그대로). 머리 주석을 고쳤다.
  - `data/clickhouse/trust/0001_behavior_raw.sql`, `services/trust-reassess/src/clickhouse.ts`: 주석의 근거 파일만 `trust/0002`로 고쳤다(문장·동작 변화 없음).
  - `tools/ci/analytics-access.mjs`: 옛 줄 요구를 뺐다. `data/clickhouse/analytics/*.sql` 전부(0001~0004)를 읽어 주석을 뺀 GRANT·REVOKE 문장이 `ON trust.*`이거나 `trust_raw_writer`를 다루면 막는다. `trust/0002`는 문장이 정확히 걷어 내기 → 표 단위 INSERT인지 보고, 빠짐·차례 바뀜·다른 문장(SELECT 등)을 따로 막는다. 막힘 글에는 파일 경로와 'trust'가 든다.
  - `data/clickhouse/analytics/README.md`(적용 차례 1행), `data/clickhouse/trust/README.md`(적용 차례 1·3, 3번을 빠뜨렸을 때, '권한' 절): ADR-0444에 맞췄다.
- **돌린 것**(작업 폴더, 2026-12-07 11:39~11:45). Docker 셋은 잠금 `D:/ticketpass-locks/docker`를 `claude-trust-grant-impl`로 잡고 차례로 돌린 뒤 놓았다. 끝난 뒤 시험이 띄운 컨테이너는 남지 않았다(실행 중인 것은 다른 세션의 `lane4-demo-control-plane`뿐).

| 명령(저장소 뿌리, 파이썬은 `data/`) | 결과 |
| --- | --- |
| `node --test tools/ci/analytics-access.test.mjs` | 6/6 통과(A-T27 ④ 둘 포함) |
| `node tools/ci/analytics-access.mjs` | 통과(막힘 0건) |
| `pnpm --filter @peaket/trust-reassess test` | 파일 4·시험 17 통과(`F-04-21 ⑩` ddl 포함) |
| `pnpm --filter @peaket/trust-reassess test:integration test-int/reassess.int.test.ts` | 4/4 통과(46.9초) |
| `PYTHONUTF8=1 D:/ticketpass/data/.venv/Scripts/python.exe -X utf8 -m unittest tests_int.test_analytics_access -v` | 5/5 통과(A-T27 ①②③, OPS-210 ①②) |
| 회귀 `pnpm --filter @peaket/ops-svc test:integration test-int/bot-sample-ledger.int.test.ts` | 5/5 통과 |
| 회귀 `pnpm --filter @peaket/inv-ingest test:integration test-int/st-t22-cross-access.int.test.ts` | 3/3 통과 |
| `pnpm --filter @peaket/trust-reassess typecheck` | 통과 |
| `corepack pnpm lint` | 통과(종료 0) |
| `python tools/doc-check/check_all.py` | 오류 0·경고 13(기존) → 통과 |
| `node tools/ci/ledger.mjs --batch F-04-6` | 종료 0, A-T27 빈칸 없음 |

## 담당 표

| 역할 | 세션 ID | 모델 | 시작 | 끝 |
| --- | --- | --- | --- | --- |
| plan | claude-trust-grant-plan | claude-opus-5-5 | 2026-12-07T10:55+09:00 | 2026-12-07T11:25+09:00 |
| test | claude-trust-grant-test | claude-opus-5-5 | 2026-12-07T11:19+09:00 | 2026-12-07T11:30+09:00 |
| review | claude-trust-grant-test-review | claude-opus-5-5 | 2026-12-07T11:31+09:00 | 2026-12-07T11:38+09:00 |
| impl | claude-trust-grant-impl | claude-opus-5-5 | 2026-12-07T11:39+09:00 | 2026-12-07T11:47+09:00 |

- 시험·시험 리뷰·구현 담당은 새 세션으로 띄우고 이 표에 자기 줄을 더한다. B등급이라 검증(verify) 줄과 구현 리뷰 줄은 없다(ADR-0372). `review`는 시험 리뷰다.

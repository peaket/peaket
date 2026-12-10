# ADR-0444: `trust_raw_writer`의 쓰기를 `trust.behavior_raw` 표 단위로 좁힌다

- **상태**: 채택(2026-12-07, 추천 적용). [ADR-0399](0399-analytics-layer-access-and-silver-audit.md) 결정 1의 `trust_raw_writer`(trust INSERT)를 '`trust.behavior_raw` 표 단위 INSERT'로 좁힌다. 정본 문장은 바꾸지 않는다(이미 표 단위로 적혀 있다). 합치기 게이트(R-942)가 실제 ClickHouse로 찾은 정본 위반을 닫는다.
- **관련**: [docs/features/analytics.md](../features/analytics.md) §11·§13 A-T27, [docs/security/asvs/analytics.md](../security/asvs/analytics.md) v5.0.0-13.2.2, [ADR-0399](0399-analytics-layer-access-and-silver-audit.md), [ADR-0406](0406-bot-sample-review-ledger-owner.md), [docs/review/plans/FIX-trust-grant.md](../review/plans/FIX-trust-grant.md), [docs/review/plans/F-04-21-trust.md](../review/plans/F-04-21-trust.md) '합치기 게이트 지적'
- **관련 ID**: OPS-210, OPS-250, BOT-080, FR-049

## 맥락

- 정본 §11 표는 대기 중 재평가 작업자의 ClickHouse 사용자 `trust_raw_writer`가 `trust.behavior_raw`(행동 신호 원시 표)에만 쓴다고 적는다. 같은 표에서 봇 판정 표본 후보 원장 세 표(`trust.bot_sample_verdict`·`trust.bot_sample_queue`·`trust.bot_sample_review`)에 쓰는 사용자는 `bot_sample_writer`뿐이다(ADR-0406 결정 6). ASVS v5.0.0-13.2.2(백엔드 통신을 최소 권한 계정으로 한다) 행도 같다.
- 그런데 ADR-0399 결정 1은 `trust` 데이터베이스에 `behavior_raw`만 있던 때 '`trust_raw_writer`(trust INSERT)'로 적었고, `data/clickhouse/analytics/0001_users.sql`은 그대로 데이터베이스 단위 권한(그 데이터베이스의 모든 표에 걸리는 권한)을 준다. 그 뒤 ADR-0406이 같은 데이터베이스에 원장 세 표를 넣어, 이 사용자가 표본 검토 원장에도 쓸 수 있게 됐다. 합치기 게이트의 시험 리뷰가 ClickHouse 24.12 컨테이너에서 배포 차례 그대로 `trust_raw_writer`가 `trust.bot_sample_review`에 INSERT하는 것을 확인했다(F-04-21-trust 계획 '합치기 게이트 지적 시험 재리뷰').
- 표 단위 권한 파일 `data/clickhouse/trust/0002_trust_raw_grants.sql`은 이미 있다. 하지만 ClickHouse는 데이터베이스 단위 권한이 있으면 그것이 덮는 표 단위 권한을 따로 남기지 않으므로, 데이터베이스 단위 권한이 남는 한 표 단위로 좁힌 효과가 없다(같은 계획 MQ-01 ①, 24.12.6.70에서 확인).
- 권한은 더하기만 한다. `0001_users.sql`에서 줄을 지워도 이미 적용된 저장소의 데이터베이스 단위 권한은 그대로 남는다. 배포 설정(`deploy/`)에는 아직 ClickHouse가 없고(운영 적용은 T4), 통합 시험은 매번 새 컨테이너를 쓴다. 그래도 개발자가 오래 쓰는 로컬 저장소나 앞으로 운영 적용 전 시험 환경처럼 옛 파일이 이미 적용된 곳이 있을 수 있다.

## 결정

1. **분석 권한 파일은 `trust` 데이터베이스에 권한을 주지 않는다.** `data/clickhouse/analytics/0001_users.sql`은 `trust` 데이터베이스와 `trust_raw_writer` 사용자만 만들고, `GRANT INSERT ON trust.* TO trust_raw_writer`를 뺀다. 이 파일을 적용한 직후부터 `trust/0002`를 적용하기 전까지 `trust_raw_writer`에는 권한이 없다.
2. **`trust_raw_writer`의 권한은 `data/clickhouse/trust/0002_trust_raw_grants.sql` 하나가 준다.** 이 파일은 먼저 `REVOKE INSERT ON trust.* FROM trust_raw_writer`로 옛 데이터베이스 단위 권한을 걷고(덮여 있던 표 단위 권한도 함께 사라진다), 이어서 `GRANT INSERT ON trust.behavior_raw TO trust_raw_writer`를 준다. 결과는 늘 `(INSERT, trust, behavior_raw)` 한 줄이고, 여러 번 돌려도 같다. 적용 차례는 그대로 `analytics/0001_users.sql` → `trust/0001_behavior_raw.sql` → `trust/0002_trust_raw_grants.sql`이다.
3. **`trust` 데이터베이스에는 누구에게도 데이터베이스 단위 권한을 두지 않는다.** 이 데이터베이스는 원문 식별값을 30일만 두는 층이고 쓰는 주인이 표마다 다르다. 새 표를 더하는 파일은 그 표의 권한을 표 단위로 함께 준다(ADR-0406의 `0004_bot_sample_review.sql`이 이미 그렇다).
4. **검사기가 이 규칙을 지킨다.** `tools/ci/analytics-access.mjs`는 분석 권한 파일(`data/clickhouse/analytics/*.sql`)에 `ON trust.*` 권한이나 `trust_raw_writer`에게 주는 권한이 있으면 막고, `trust/0002`에 걷어 내기와 표 단위 INSERT가 그 차례로 있는지 본다. 실제 ClickHouse 시험은 정본 §13 A-T27이 정한다.

## 검토한 대안

- **데이터베이스 단위 권한을 두고 원장 세 표만 걷어 내기(부분 회수)**: `trust`에 표가 늘 때마다 걷어 낼 표를 잊지 않아야 하고, 빠뜨리면 조용히 넓어진다. 허용을 열거하는 쪽(결정 2)이 최소 권한에 맞다.
- **원장 세 표를 다른 데이터베이스로 옮기기**: 권한 경계는 깔끔하지만 ADR-0406의 표 이름, ops-svc 적재·배정 코드와 시험, `an_ops_reader` 권한을 함께 바꿔야 한다. 이번 위반은 권한 한 줄로 닫힌다.
- **걷어 내기를 `analytics/0001_users.sql`에 두기**: `0001`은 다시 돌려도 같다고 약속한다. 그런데 `trust/0002` 뒤에 `0001`을 다시 돌리면 데이터베이스 단위 걷어 내기가 표 단위 권한까지 지워 작업자가 쓰지 못하게 된다. 늘 `0001` 뒤에 도는 `trust/0002`에 두어야 차례가 어긋나지 않는다.
- **`analytics/0001_users.sql`에서 바로 `trust.behavior_raw` 표 단위로 주기**: `0001`은 표를 만들기 전에 돈다. 이 저장소는 표가 생기기 전에는 표 단위 GRANT가 실패한다고 보고 표 단위 권한을 표 뒤 파일로 나눴다(ADR-0399 '검토한 대안'). 표 정의와 권한을 같은 갈래(`data/clickhouse/trust/`)에 두는 편이 읽기도 쉽다.
- **걷어 내기 없이 줄만 지우기**: 새로 만드는 저장소에는 충분하지만, 이미 옛 `0001`을 적용한 곳은 그대로 넓은 권한이 남는다. 한 줄로 고칠 수 있고 결과가 늘 같으므로 걷어 내기를 둔다.

## 결과와 트레이드오프

- 정본 §11 표·ASVS v5.0.0-13.2.2 문장과 SQL이 같아진다. `trust_raw_writer`는 원장 세 표에 쓰지 못한다.
- `analytics/0001_users.sql`만 적용한 저장소에서는 재평가 작업자가 원시 표에 쓰지 못한다. 배포·시험 조립은 이미 `trust/0002`를 `trust/0001` 뒤에 적용하므로 차례만 지키면 된다. 차례를 빠뜨리면 작업자의 첫 INSERT가 권한 오류로 실패해 바로 드러난다(조용히 넓어지는 쪽보다 낫다).
- `trust/0002`가 `REVOKE`를 함께 하므로, 운영 적용 뒤 누군가 손으로 `trust_raw_writer`에 다른 `trust` 권한을 더해도 다음 적용에서 INSERT 권한은 `behavior_raw` 하나로 돌아간다.

## 되돌릴 조건과 확인

- `trust_raw_writer`가 정본상 다른 `trust` 표에 써야 하는 기능이 생기면, 데이터베이스 단위로 넓히지 않고 그 표의 GRANT를 `trust/0002`(또는 그 표를 만드는 파일)에 더한다.
- ClickHouse 판이 바뀌어 데이터베이스 단위 걷어 내기가 표 단위 권한을 지우지 않거나, 걷어 낼 권한이 없을 때 오류를 내면 `trust/0002`를 고친다. A-T27 ③이 이것을 지킨다.
- **확인**: (운영 적용 뒤 `SHOW GRANTS FOR trust_raw_writer`가 `GRANT INSERT ON trust.behavior_raw TO trust_raw_writer` 한 줄인지 적는다)

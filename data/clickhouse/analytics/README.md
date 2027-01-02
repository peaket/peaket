# 분석 저장소 ClickHouse 사용자·권한 `analytics`

층별 사용자·설정 프로필·권한과 실버 조회 기록을 담는다(docs/features/analytics.md §4.1·§11, OPS-210). 운영 배포와 로컬·CI가 같은 파일을 쓴다.

## 파일과 적용 차례

| 차례 | 파일 | 무엇 |
| --- | --- | --- |
| 1 | `0001_users.sql` | 데이터베이스, 설정 프로필, 사용자, 쿼터, 데이터베이스 단위 권한. `trust` 데이터베이스에는 데이터베이스 단위 권한을 주지 않는다(표마다 준다, ADR-0444). `trust_raw_writer`는 사용자만 만들고, 권한은 [`../trust/README.md`](../trust/README.md)의 차례(`trust/0001_behavior_raw.sql` → `trust/0002_trust_raw_grants.sql`)가 준다 |
| 2 | dbt `build` | staging·silver·gold 표와 뷰를 만든다(`an_transform` 사용자) |
| 3 | `0002_reader_grants.sql` | 파트너·관제 읽기 사용자의 표 단위 권한 |
| 4 | `0003_silver_access.sql` | 실버 조회 2년 표·materialized view·읽기 뷰, 점검자 권한 |
| 5 | `0004_bot_sample_review.sql` | 봇 판정 표본 후보 원장 `trust` 세 표(판정 사본·대기 기록 사본·원장, 30일 뒤 집계로 접힘), 쓰기 사용자 `bot_sample_writer`, `an_ops_reader`의 원장 읽기(ADR-0406). 0001 뒤 아무 때나 돈다 |
| 6 | `0005_drop_forensic_reader.sql` | 없앤 연구 내보내기가 쓰던 사용자와 프로필을 지운다(ADR-0666). 0001 뒤 아무 때나, 다시 돌려도 같다 |
| 7 | `0006_assistant_users.sql` | 분석 도우미의 읽기 사용자 `an_assistant_reader`와 프로필, 뷰의 주인 `an_assistant_owner`(로그인하지 못한다). **0001 뒤, dbt보다 먼저** 돌린다. 주인이 없으면 dbt가 도우미 뷰를 만들지 못한다(ADR-0669 결정 9) |
| 8 | `0007_assistant_views.sql` | dbt 뒤에 도우미 뷰의 읽기 권한과, 서버가 넘긴 회차의 줄만 보이게 하는 행 정책. 다시 돌려도 같다 |
| 9 | `0008_archive_load.sql` | 보관한 회차를 `archive`에 싣는 `an_transform`의 표 만들기 권한(ADR-0726). 0001 뒤 아무 때나, 다시 돌려도 같다 |

표 단위 GRANT는 표·뷰가 생기기 전에 실패하므로 1과 3을 나눴다. 3을 먼저 돌리면 `gold.partner_sales_gold`·실버 표가 없다는 오류가 난다.

## 환경 변수

`0001_users.sql`의 `${...}`는 배포가 채운다. 값은 Git에 두지 않는다(Secrets Manager에서 온다).

- `PEAKET_ANALYTICS_BRONZE_WRITER_PASSWORD`
- `PEAKET_ANALYTICS_AN_INTAKE_PASSWORD`
- `PEAKET_ANALYTICS_AN_TRANSFORM_PASSWORD`
- `PEAKET_ANALYTICS_AN_OPS_READER_PASSWORD`
- `PEAKET_ANALYTICS_AN_PARTNER_READER_PASSWORD`
- `PEAKET_ANALYTICS_AN_RANKING_READER_PASSWORD`
- `PEAKET_ANALYTICS_AN_GRAFANA_READER_PASSWORD`
- `PEAKET_ANALYTICS_AN_RT_READER_PASSWORD`
- `PEAKET_ANALYTICS_AN_AUDIT_READER_PASSWORD`
- `PEAKET_ANALYTICS_RT_WRITER_PASSWORD`
- `PEAKET_ANALYTICS_TRUST_RAW_WRITER_PASSWORD`
- `PEAKET_ANALYTICS_BOT_SAMPLE_WRITER_PASSWORD`(0004)
- `PEAKET_ANALYTICS_AN_ASSISTANT_READER_PASSWORD`(0006)

## 실버 조회 기록

- `audit.silver_read_log`는 실버 10표를 읽은 `QueryFinish`만 담고 TTL 2년이다.
- `audit.silver_read`는 그 표를 읽는 뷰다. `an_audit_reader`만 읽는다.
- 회차 ID는 질의 글의 `event_id = '<UUID>'`나 `log_comment='event_id=<UUID>'`에서 찾는다. 매개변수 질의는 값이 query_log 설정에 남지 않으므로 응용 프로그램이 `log_comment`에 회차 ID를 넣는다.
- 장르별 랭킹 뷰(`gold.mtr_genre_ranking_daily`)는 기능이 동결되어 아직 없다. 뷰가 생기면 `0002_reader_grants.sql`의 주석을 풀어 `an_ranking_reader`에 준다.

## 시험

`data/tests_int/test_analytics_access.py`가 실제 ClickHouse 24.12 컨테이너에서 이 파일들을 적용하고 사용자별 허용·거절과 실버 조회 기록을 확인한다. Docker 잠금을 잡은 뒤 `data/`에서 돈다.

```bash
PYTHONUTF8=1 .venv/Scripts/python -m unittest tests_int.test_analytics_access -v
```

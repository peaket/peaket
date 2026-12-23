# ADR-0470: 부정 예매 집계 표의 칸 이름과 지표 32 카드의 원천을 정한다

- **상태**: 채택(2026-12-16, 추천 적용). 구현은 LCH-330-metrics-2026-12-16이 맡는다.
- **관련**: [docs/features/analytics.md](../features/analytics.md) §3.2·§5.2·§6.3, [docs/features/forensic-replay.md](../features/forensic-replay.md) §6.6, [ADR-0171](0171-post-sale-forensics-in-launch-scope.md) 결정 2·6, [ADR-0416](0416-demand-forecast-in-ops-and-ratio-source.md), [계획](../review/plans/LCH-330-metrics-2026-12-16.md).
- **관련 ID**: LCH-330, A-T24.

## 맥락

- 정본은 부정 예매 사건 집계를 브론즈 표 `brz_ops_fraud_summary`에 싣고, F11 `fct_event_summary`에 회차 합계로 넣으며, 지표 32(부정 예매 소명 인정 비율) 카드로 보여 준다고 정한다(docs/features/analytics.md §3.2·§5.2·§6.3, A-T24).
- 앞선 F-04-19 구현은 `services/ops-svc/src/modules/investigations/domain/fraud-summary.ts`의 `fraudSummaryJsonLines`까지 만들었다. 이 함수는 회차×사유 범주의 수 여덟 칸을 **camelCase** JSONEachRow 줄(`eventId`, `reasonCategory`, `caseCount`, `appealRequestedAccounts`, `appealAcceptedAccounts`, `objectionAcceptedAccounts`, `actionedAccounts`, `actionedTickets`)로 낸다. 운영 잡이 이 함수를 불러 파일을 쓰는 일과 ClickHouse 적재는 데이터 갈래 몫으로 남아 있었고, 지표 32는 `metrics.yml`에서 "동결" 주석과 함께 빠져 있었다.
- 브론즈 표의 다른 칸(`brz_ops_forecast`·`brz_ref_event` 등)은 모두 snake_case다. 파일이 바뀌면 같은 회차·사유 범주의 줄이 다시 실릴 수 있다(하루 1회와 R3 때). 요약 줄이 없는 회차와 요약 줄이 있지만 소명 요청이 0건인 회차는 뜻이 다르다.
- 실제 ClickHouse `an_forensic_reader` 어댑터와 `apache-arrow` 의존, 실버 7표 칸 매핑은 기존 `researchQuery`의 가정과 실제 실버 스키마가 달라 별도 설계·통합 시험이 필요하다. 이 결정은 그 몫을 다루지 않는다.

## 결정

1. **브론즈 표 칸은 snake_case다.** `data/clickhouse/bronze/0003_ops_fraud_summary.sql`은 `bronze.brz_ops_fraud_summary`를 `event_id String`, `reason_category LowCardinality(String)`, `case_count UInt64`, `appeal_requested_accounts UInt64`, `appeal_accepted_accounts UInt64`, `objection_accepted_accounts UInt64`, `actioned_accounts UInt64`, `actioned_tickets UInt64`, `loaded_at DateTime64(3) DEFAULT now64(3)`로 만든다. 정렬 키는 `(event_id, reason_category)`, 엔진은 다른 브론즈 표와 같은 `ReplicatedMergeTree`·`ON CLUSTER '{cluster}'`, TTL은 `loaded_at` 뒤 90일이다. 계정·사건 ID·사건 시각 열은 두지 않는다. `loaded_at`은 적재 시각 메타데이터일 뿐 집계 값이 아니다.
2. **수집 파일은 `fraudSummaryJsonLines`의 camelCase JSONEachRow다.** ops-svc 조사 모듈은 이 줄을 수집 폴더 `ops-fraud-summary/`에 `.json`·`.jsonl` 파일로 쓴다. 마감 실행기(`services/close-runner/src/intake.ts`)는 `ops-fraud-summary`를 `INTAKE_TARGETS`에 넣고, 각 줄에서 정확히 여덟 camelCase 칸만 있는지, `eventId`·`reasonCategory`가 비지 않은 문자열인지, `reasonCategory`가 다섯 사유 범주와 `OTHER` 가운데 하나인지, 나머지 여섯 값이 음수가 아닌 정수인지 검사한 뒤 위 snake_case 칸으로 옮겨 싣는다. 모르는 칸(계정·사건 ID 포함)이나 모양이 틀린 줄이 하나라도 있으면 파일 전체를 `INVALID_ROW`로 거절하고 한 줄도 싣지 않는다. 빈 파일은 0행 `LOADED`로 남긴다. 적재 설정은 다른 수집 대상처럼 `input_format_skip_unknown_fields = 0`, `input_format_allow_errors_num = 0`이다.
3. **staging은 회차·사유 범주마다 가장 늦게 실린 줄 하나를 고른다.** `data/models/staging/stg_ops_fraud_summary.sql`은 `loaded_at` 내림차순으로 `limit 1 by event_id, reason_category`를 건다. 같은 회차·사유 범주의 요약이 하루 1회와 R3 때 다시 실려도 값을 더하지 않는다.
4. **F11은 회차 합계를 NULL 허용으로 둔다.** `fct_event_summary`는 `stg_ops_fraud_summary`를 회차로 묶어 `fraud_case_count`, `fraud_appeal_requested_accounts`, `fraud_appeal_accepted_accounts`, `fraud_objection_accepted_accounts`, `fraud_actioned_accounts`, `fraud_actioned_tickets` 여섯 `Nullable(UInt64)` 칸에 합계를 넣는다. 요약 줄이 없는 회차는 여섯 칸 모두 NULL이다(0건과 구분한다). 공연 리포트 생성기가 F11을 읽을 때는 이 칸들을 그대로 쓴다.
5. **지표 32는 `fraud_appeal_acceptance_rate`다.** `metrics.yml`에 `num: 32`, `source: F11`, `close_stage: R3`, 분자 `fct_event_summary.fraud_appeal_accepted_accounts`, 분모 `fct_event_summary.fraud_appeal_requested_accounts`, `rule: 관측`으로 둔다. 규칙 표(`rules.yml`)에는 넣지 않는다. `metric_value.sql`은 `ratio()`로 값을 내고 분모가 0이면 NULL로 둔다. 요약 줄이 없어 F11 여섯 칸이 NULL인 회차는 `source_ok 0`, 요약 줄이 있어 F11 칸이 0인 회차는 `source_ok 1`에 값 NULL이다(ADR-0416의 수요 예측 지표와 같은 규칙). 이의 인정 계정 수는 F11 `fraud_objection_accepted_accounts`에 함께 둔다.
6. **이번 범위 밖의 경계**(①과 ②는 2026-12-24 [ADR-0526](0526-research-export-silver-mapping-and-fraud-summary-producer.md)이 정했다). ① 이 표에 파일을 쓰는 운영 생산자(ops-svc 잡·스케줄·S3 수집 버킷)는 이 결정에 넣지 않는다. 마감 실행기의 폴더 수집 경로와 시험까지다. ② 실제 ClickHouse `an_forensic_reader` 어댑터, `apache-arrow` 의존, 실버 7표 스키마 매핑과 `researchQuery` 불일치 고침, 해당 통합 시험은 후속 묶음으로 나눈다. 이 묶음은 dbt 모델·시험과 잠금 없는 JS 단위 시험까지만 바꾼다.

## 결과

- 좋은 점: 기존 `fraudSummaryJsonLines` 계약을 바꾸지 않고 브론즈 칸 이름 관례(snake_case)를 지킨다. 마감 실행기가 파일 모양을 먼저 검사하므로 계정·사건 ID 같은 칸이 비밀리에 섞여도 적재되지 않는다. F11 칸의 NULL과 0을 구분해 요약 파일이 없는 회차를 0% 오탐률로 오해하지 않게 한다.
- 나쁜 점: 수집 대상마다 파일 키를 표 칸으로 옮기는 규칙이 하나 늘어난다. 지표 32 카드는 `mtr_event_metric`·`mtr_event_report`에 자동으로 보이지만, 공연 리포트 Markdown의 '공정' 절이 이의 인정 수를 따로 표시하는 화면·템플릿 작업은 F-04-7 몫으로 남는다.
- 남는 한계: 실제 ClickHouse·dbt 실행과 Docker 통합 시험은 이 작업 환경에 Docker가 없어 미실행이다. 운영 생산자·S3 수집·스케줄과 실제 `an_forensic_reader` 어댑터는 아직 없다.

## 다른 선택지

| 대안 | 고르지 않은 까닭 |
| --- | --- |
| 브론즈 칸 이름을 camelCase로 둔다 | 다른 브론즈·staging 표와 달라 dbt SQL과 문서가 낯설어지고, 파일 계약을 표 스키마에 그대로 붙인다 |
| `fraudSummaryJsonLines`를 snake_case로 바꾼다 | F-04-19의 이미 고정된 출력 계약과 시험을 깨뜨린다 |
| 수집기가 모르는 칸을 버리고 싣는다 | 계정 ID 같은 칸이 파일에 섞여도 조용히 적재가 성공한다. 모르는 칸은 파일 전체 거절이 브론즈 적재 규칙과 맞다 |
| F11 칸을 0으로 채운다 | 요약 파일이 없는 회차와 소명 요청 0건 회차를 구분하지 못해 지표 32의 `source_ok`를 정할 수 없다 |
| 지표 32가 `stg_ops_fraud_summary`를 직접 읽는다 | 정본이 지표 32의 원천을 F11로 정했고, 공연 리포트가 F11·지표 뷰만 읽는 구조와 어긋난다 |

## 되돌릴 조건

- ops-svc가 수집 파일을 camelCase가 아닌 다른 계약으로 바꾸거나 표 칸 이름을 정본에서 바꾸면 이 ADR의 매핑 표와 `data/tests_int`·close-runner 시험을 함께 고친다.
- F11 부정 예매 집계를 회차 합계가 아니라 전체 계정 집합 기준으로 다시 정의하게 되면(예: 사유 범주 사이 계정 중복 제거) 이 ADR 결정 4를 다시 본다.
- 첫 세 회차의 소명 인정 비율이 20% [가정]를 넘어 후보 규칙을 만들게 되면 `rules.yml`에 규칙을 더하는 별도 결정을 세운다(ADR-0171 '되돌릴 조건').

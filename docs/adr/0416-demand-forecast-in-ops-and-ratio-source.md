# ADR-0416: 수요 예측은 ops-svc가 계산하고, 오픈 30분 전 구독 수는 T_MINUS_30 줄에, 비율 원천은 대기 기록으로 만든 골드 뷰에 둔다

- **상태**: 채택(2026-12-03, 소유자 결정 "계산 자리는 정본대로, 나머지는 추천대로"). [ADR-0401](0401-sale-review-seating-ops-check-and-suspension-leftovers.md) '결과와 트레이드오프'에 남긴 정할 것 ①~③을 닫는다.
- **관련**: [ADR-0078](0078-aiops-review-demand-forecast-action-exits-correlation.md) 결정 1, [ADR-0398](0398-queue-entry-record-redis-ledger.md), [ADR-0401](0401-sale-review-seating-ops-check-and-suspension-leftovers.md) 결정 3, [docs/features/analytics.md](../features/analytics.md) §3.2·§6.3, [docs/data.md](../data.md) `demand_forecast`·`notification_subscription`, [docs/features/notify.md](../features/notify.md) §2 보존, 계획 [docs/review/plans/F-07-4.md](../review/plans/F-07-4.md) '잔여 2026-12-03 ③'
- **관련 ID**: LCH-090, OPS-230, C-T43, A-T25

## 맥락

- 수요 예측(쉬운 말로: 오픈 알림을 신청한 사람 수에 지난 공연의 '신청 대비 실제로 줄 선 사람' 비율을 곱해 몇 명이 몰릴지 어림하는 셈)의 정본은 계산 자리를 ops-svc로, 비율 원천을 골드 뷰 `mtr_demand_ratio`(최근 2년의 회차별 오픈 30분 전 구독 수와 실제 진입 인원)로 정한다(architecture §9.5, analytics §6.3, frontend §2 표). 코드는 BAT-620부터 core-svc가 계산했고, 지난 회차 이력은 늘 비어 기본 비율(2.0·3.0)만 썼다.
- 오픈 알림 신청은 회차의 오픈 시각이 지나면 지운다(notify §2, ADR-0089 결정 8). 정본은 "오픈 30분 전 구독 수는 수요 예측이 먼저 남긴다"고 적지만 어디에 남기는지 정하지 않았다. ops `demand_forecast` 표(data.md)에는 계기 `T_MINUS_30` 줄이 있다.
- 실제 진입 인원은 지표 1(대기열에 들어온 사람 수, 가명 기준 중복 뺌)이다. 사람별 대기 기록 `QueueEntryRecord`는 OPS-190(ADR-0398)부터 나오고, 분석 실버 `slv_queue_entry`에 사람 가명 `person_ref`로 들어온다. 실버는 90일 뒤 지워진다.
- 정본의 수집 칸 이름 `brz_ops_forecast`(`ratio`·`expected_entries`)는 값 하나씩이지만 예측은 중앙·상단 두 값이다.

## 결정

1. **계산 자리는 ops-svc다.** ops-svc 새 모듈 `demand-forecast`가 `GET /v1/ops/events/{eventId}/demand-forecast`를 받고(게이트웨이 gw-ops 규칙을 core에서 ops로 옮겼다), 식(0.5~2배·중앙값·75번째 백분위·10개 미만 기본 비율·10만/50만 경계)을 core에서 그대로 옮긴다. core-svc는 공개 경로와 식을 지운다. 규모의 원본은 core `event.scale`이므로 규모 올리기(`POST …/scale-changes`)는 core에 남는다. 계약(openapi)은 바뀌지 않는다.
2. **core는 입력만 넘긴다.** 내부 `GET /internal/v1/events/{eventId}/demand-inputs`(서비스 사이 토큰, 게이트웨이에 없음)가 `{eventId, subscribers, currentScale}`을 준다. 구독 수는 ADR-0401 결정 3의 셈(그 회차의 `OPEN`·`ACTIVE` 신청 수, core_ops의 세 칸 SELECT)을 그대로 쓰고 계정은 싣지 않는다. 판매 승인 전 회차도 찾는다.
3. **계산마다 ops `demand_forecast`(ops 0059)에 줄을 남긴다.** 칸은 data.md 그대로다. 계기는 셋이다.
   - `SALE_REVIEW`: 화면 조회. 같은 회차 마지막 줄이 10분 [가정] 안이면 새 줄을 쓰지 않는다(화면을 열 때마다 줄이 늘지 않게).
   - `DAILY`: 1분 [가정]마다 도는 작업이 09:00 KST 경계 뒤 첫 바퀴에, 오픈이 30분~30일 [가정] 남은 승인 회차(core 내부 `onsale-opens`)마다 하루 한 줄.
   - `T_MINUS_30`: 같은 작업이 오픈 30분 전부터 오픈 전까지 첫 바퀴에 회차당 한 줄(부분 고유 색인). **이 줄의 구독 수가 오픈 30분 전 구독 수의 원본이다.**
   - 파드 여럿이 같은 바퀴를 돌아도 회차 단위 트랜잭션 잠금과 고유 색인이 한 줄만 남긴다. 줄은 쌓기만 한다(ops_app에서 UPDATE·DELETE를 거둔다).
   - T_MINUS_30 줄이 있으면 조회는 다시 계산하지 않고 그 줄을 준다(지금 규모·올리기 제안만 새로 붙인다). R1이 T-30분 예측을 덮어쓰지 않는다는 ADR-0078 '사후 대조'와 같다.
4. **비율 원천은 대기 기록으로 만든 골드 뷰다.** dbt가 `stg_ops_forecast` → 골드 `fct_demand_forecast`(회차 × 판: T-30분 구독 수·예측 중앙·상단, 실제 진입 인원 = `slv_queue_entry`의 `person_ref` 중복 뺀 수, R2 판 동결로 2년 보관) → 뷰 `gold.mtr_demand_ratio`(현재 판, 오픈 2년 안, 구독 수 > 0)를 만든다. ops-svc는 `an_ops_reader`(기존 `gold.*` 읽기)로 이 회차를 빼고 구독 수가 0.5~2배인 지난 회차를 최근 오픈 순 1,000개 [가정]까지 읽는다. 분석 주소가 없으면(local·ci) 빈 이력이다. 읽기 실패 때 조회는 503, 작업은 기본 비율로 줄을 남긴다(T-30분 구독 수를 잃지 않으려고, [가정]).
5. **ops-svc가 T-30분 예측을 분석 수집에 쓴다.** T_MINUS_30 줄을 남긴 바퀴가 그 회차의 예측 줄 전부를 수집 폴더 `ops-forecast/<회차>-<시각>.jsonl`(JSONEachRow)로 쓰고, 마감 실행기가 `bronze.brz_ops_forecast`(새 이전 파일 `0002_ops_forecast.sql`)에 싣는다. 정본이 적은 시점('온세일 윈도우 종료 때')보다 이르지만, T-30분 뒤에는 줄이 더 생기지 않아 내용은 같고 R0 전에 실린다. 운영 S3 수집 버킷 쓰기는 배포(F-09-8) 몫이고 지금은 `PEAKET_ANALYTICS_INTAKE_DIR` 폴더다.
6. **정본 고침**: analytics §3.2 `brz_ops_forecast` 칸을 `ratio_median`·`ratio_upper`·`expected_median`·`expected_upper`로 나누고 쓰는 시점을 결정 5로 고친다. §6.3 끝 문단에 뷰를 만드는 길(결정 4)을 적는다. 지표 31(`demand_forecast_error`)은 원천 있음(`F1·brz_ops_forecast`)으로 바꾸고 칸 `median`·`upper`·`over_upper`를 낸다. T-30분 예측이 없는 회차는 값 없음·source_ok 0이다.

## 검토한 대안

| 대안 | 낫다 | 걸린다 | 판단 |
| --- | --- | --- | --- |
| 정본을 core-svc 계산으로 고친다 | 코드 이동이 없다 | 관제 판단(예측·경보·T-30분 점검)이 관제 서비스 밖에 남고, core가 분석 저장소를 읽어야 한다 | 소유자가 정본대로 ops로 정했다 |
| core가 오픈 30분 전 구독 수를 따로 보관한다 | ops 줄 없이도 남는다 | 같은 값이 두 곳에 생기고, 정본 표(`demand_forecast` T_MINUS_30)를 두고 새 표를 만든다 | 쓰지 않는다 |
| 실제 진입 인원을 분석 대기 누적(`queue_entries`, 진입 사건 수)으로 센다 | 지금 골드 칸을 쓴다 | 같은 사람의 재진입을 두 번 센다. 지표 1의 정의(가명 중복 뺌)와 다르다 | 쓰지 않는다 |
| 수집 파일을 온세일 윈도우 종료 때 쓴다(정본 그대로) | 정본 문장과 같다 | 종료 일정을 따로 훑어야 하고, T-30분 뒤 줄이 더 생기지 않아 내용이 같다 | 결정 5로 앞당긴다 |
| 화면 조회마다 줄을 쓴다 | 조회 기록이 다 남는다 | 화면을 열 때마다 줄이 쌓인다 | 10분 간격으로 줄인다 |

## 결과와 트레이드오프

- 지난 회차가 쌓이면 예측이 기본 비율에서 실제 비율로 바뀐다. 첫 운영 회차들의 T-30분 줄과 대기 기록이 R0 뒤 뷰에 들어간다.
- 오픈 알림 신청이 지워져도 T-30분 구독 수가 남는다. 작업이 오픈 전 30분 동안 1분마다 다시 시도하므로 core·DB가 30분 넘게 멈추면 그 회차 줄이 없다(그 회차는 비율 원천에서 빠진다).
- 남은 몫: '규모 올리기 검토' 경보(SEV3·SEV2) 내기, T-30분 점검 권고 항목 `demand-forecast`를 T_MINUS_30 줄로 판정하기, 운영 S3 수집 버킷 쓰기(F-09-8), 지표 1 `entries`를 가명 중복 뺀 수로 고치기(지금은 진입 사건 수).

## 되돌릴 조건과 확인

- 확인: ops `demand-forecast.test.ts`·`demand-forecast.http.test.ts`(C-T43 ①~⑦), `test-int/demand-forecast.int.test.ts`(C-T43 ⑩⑪), core `ops-event.http.test.ts`·`ops-event.int.test.ts`(C-T43 ⑨), `demand-subscribers.int.test.ts`(LCH-090 ㉥), close-runner(C-T43 ⑫), dbt `tests_int/test_demand_ratio.py`·`test_metrics_rules.py`(A-T25 ⑦).
- 되돌릴 조건: 실제 회차가 쌓인 뒤 상단을 넘는 회차가 분기에 두 번을 넘으면 ADR-0078의 되돌릴 조건대로 식을 다시 본다. 1분 작업이 core `onsale-opens`에 부담이 되면 DAILY 대상 범위(30일)를 줄인다.

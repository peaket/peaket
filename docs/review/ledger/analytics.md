# 완성 장부: analytics

`tools/ci/ledger.mjs`가 정본에서 다시 쓴다. 손으로 고치지 않는다(상태·등급·사유는 `docs/review/ledger-notes.md`). 원천: `docs/features/analytics.md`, `docs/security/asvs/analytics.md`. 전체 개수와 이 도구의 한계는 `docs/review/ledger/README.md`에 있다.

| 등급 | 자동 시험 | ID만 | 측정 | 사람 확인 | 미검증 | 다른 단계 | 없앰 | 해당 없음 | 빈칸 | 합계 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| B | 199 | 11 | 2 | 0 | 1 | 0 | 1 | 29 | 3 | 246 |
| 합계 | 199 | 11 | 2 | 0 | 1 | 0 | 1 | 29 | 3 | 246 |

## docs/features/analytics.md

| 항목 | 세부 | 제목 | 판정 기준 앞부분 | 상태 | 등급 | 근거 |
| --- | --- | --- | --- | --- | --- | --- |
| A-T1 | — | 같은 이벤트를 두 번 보낸다(`eventKey`가 같다) | 실버·골드 집계는 한 번만 센다. 판매 좌석 차이는 0이다 | 자동 시험 | B | 시험: data/tests_int/test_dbt_models.py |
| A-T2 | — | 오프라인 스캔 기록이 공연 다음 날 올라온다 | R3 전이면 반영된다. 동결 뒤면 날짜별 사실에만 쌓이고 동결된 골드는 바뀌지 않는다 | 빈칸 | B | — |
| A-T3 | — | KMS `GenerateMac` 실패 주입 | 적재가 멈추고 원문 식별값은 0건 적재되며, 경보가 난다. 복구 뒤 밀린 메시지를 다시 읽는다 | 자동 시험 | B | 시험: deploy/platform/observability/test/analytics-ingest.test.mjs, services/analytics-ingest/test/ingest.test.ts |
| A-T4 | — | `OrderEvent`에 연락처 필드 주입 | 그 필드는 버려지고 스키마 위반 경보가 난다. 브론즈에 들어간 값은 0건이다 | 자동 시험 | B | 시험: deploy/platform/observability/test/analytics-ingest.test.mjs, services/analytics-ingest/test/ingest.test.ts |
| A-T5 | — | 같은 계정이 두 회차에 참여 | 두 회차의 가명이 다르다 | 자동 시험 | B | 시험: services/analytics-ingest/test/ingest.test.ts |
| A-T6 | — | 같은 회차 R1 마감을 두 번 실행 | 행 수와 합계가 같다(멱등) | 자동 시험 | B | 시험: data/tests_int/test_dbt_models.py |
| A-T7 | — | dbt 모델 하나의 실패 주입 | 마감 상태는 바뀌지 않고 '마감 지연'이 표시된다. 직전 판 리포트는 그대로 남고, 골드 지표 뷰도 직전 판 숫자를 보인다 | 자동 시험 | B | 시험: services/close-runner/test/close-runner.test.ts, services/core-svc/test/event-reference-export.test.ts |
| A-T8 | — | 실시간 표에 0.2% 누락 주입 | 해당 퍼널 지표는 '판정 보류'가 되고, 판매 좌석 차이는 0이다 | 자동 시험 | B | 시험: data/tests_int/test_metrics_rules.py, services/close-runner/test/close-runner.test.ts |
| A-T9 | — | 정산서와 골드 판매 금액 1원 차이 주입 | R3 데이터 품질 실패가 표시되고 조사 건이 생긴다 | 자동 시험 | B | 시험: services/close-runner/test/close-runner.test.ts |
| A-T10 | — | k6 합성 온세일에 계획한 전환과 봇 라벨을 넣고 R2 리포트와 비교 | 판매 좌석·주문 수가 정답과 같고, 봇 하한은 주입한 봇 수 이하다 | 측정 | B | 구간 측정 · 합성 온세일을 돌려 리포트와 정답을 견준다 |
| A-T11 | — | 입장 900명 회차 | 전환율 규칙은 '판정 보류(표본 부족)'가 된다 | 자동 시험 | B | 시험: data/tests_int/test_metrics_rules.py |
| A-T12 | ① | 파트너 공연 결과 리포트 조회(추천 적용 2026-12-30… | ① 작은 칸은 합쳐지고 봇 범주·가명·규칙 수치가 없다 | 자동 시험 | B | 시험: data/tests_int/test_stage_flow.py |
| A-T12 | ② | 파트너 공연 결과 리포트 조회(추천 적용 2026-12-30… | ② 403 | ID만 | B | 시험: apps/partner/src/_pages/settlement/live-settlement.test.mjs, apps/partner/src/_pages/settlement/model/event-result.t… |
| A-T12 | ③ | 파트너 공연 결과 리포트 조회(추천 적용 2026-12-30… | ③ R1 전에는 404 `sales-report-not-ready`, R1 뒤에는 오픈 결과, R3 뒤에는 최종 결과가 나온다 | 자동 시험 | B | 시험: data/tests_int/test_stage_flow.py, services/ops-svc/test/partner-reports.test.ts |
| A-T12 | ④ | 파트너 공연 결과 리포트 조회(추천 적용 2026-12-30… | ④ 원한 사람 수가 1이다 | 자동 시험 | B | 시험: data/tests_int/test_stage_flow.py |
| A-T12 | ⑤ | 파트너 공연 결과 리포트 조회(추천 적용 2026-12-30… | ⑤ 판이 열리지 않는다 | 자동 시험 | B | 시험: services/ops-svc/test/partner-recommendations.test.ts |
| A-T12 | ⑥ | 파트너 공연 결과 리포트 조회(추천 적용 2026-12-30… | ⑥ 403 | 자동 시험 | B | 시험: services/ops-svc/test/partner-recommendations.test.ts |
| A-T13 | — | 지정되지 않은 operator·commander가 실버 조회 | 거부되고 기록된다. 지정된 가명정보 취급자의 조회는 접속기록에 남는다 | 빈칸 | B | — |
| A-T14 | — | 다른 회차 온세일 중 R1 마감 실행 | 관제 지표 반영 p95 5초를 지킨다(NFR-009) | 측정 | B | OPS-170 · 다른 회차 온세일 중 마감을 돌려 관제 지표 반영 p95를 잰다 |
| A-T15 | — | 결정 기록의 기대 효과(가상: 첫 홀드 성공률 93%)와 다음 회차 결과 | 다음 리포트에 확인 줄이 붙고, 시스템이 달성·미달을 제안한다 | 자동 시험 | B | 시험: services/ops-svc/test/event-report-generate.test.ts |
| A-T16 | — | (만들지 않음, ADR-0418 결정 6) 장르별 랭킹: 어제 판매… | 승인 전·0매 회차는 빠진다. 매진 회차는 순위에 남아 매진으로 표시되고, 동률은 공연명 순이다. 파일에 매수 값이 없다. 게시가 실패하면 직전 파일과… | 없앰 | B | - · 만들지 않음(소유자 결정 2026-12-03, ADR-0418 결정 6): 장르별 랭킹 일 집계·정적 파일 게시·실패 경보를 만들지 않는다. F-04-5 장부… |
| A-T17 | — | 적재 작업자가 중간 묶음 하나를 넣지 않고 커밋하게 하고(오류 주입)… | 커버리지 대조가 그 파티션의 빈 오프셋 구간을 찾아 마감을 보류한 뒤 다시 적재해 채운다. 끝 오프셋이 같아도 통과하지 않는다. 뒤 위치가 실린 지 7일이 지나… | 자동 시험 | B | 시험: data/tests_int/test_close_coverage.py, packages/platform/test/json-topics.test.ts 외 2곳 |
| A-T18 | — | 데모 시계로 판매 기간 120일인 비매진 회차: 오픈 첫날과 R2(오픈… | F15가 날마다 쌓여 R3의 판매 대금이 회차 정산서와 0원 차이이고, 지표 7의 공연 전날 판매율이 정답(합성 데이터의 SOLD 좌석 수)과 같다. 동결된… | 자동 시험 | B | 시험: services/close-runner/test/close-runner.test.ts |
| A-T19 | — | 끝난 회차 둘을 로컬 폴더에 보관하고 읽는다… | 파일의 행 수와 SHA-256이 manifest와 같고, `archive.<표>`의 값이 비우기 전 골드와 같다… | 자동 시험 | B | 시험: services/close-runner/test/event-archive.test.ts, data/tests_int/test_close_runner.py(고친 뒤의 결과는 CI에서 본다) |
| A-T20 | ① | 데모 시계로 ① 온세일 윈도우가 끝나고 30분 [가정]이 지난다 ②… | ① R0 잠정 리포트가 생기고 결제·봇 지표에 '잠정'이 붙는다. | 자동 시험 | B | 시험: services/ops-svc/test/event-report-domain.test.ts |
| A-T20 | ② | 데모 시계로 ① 온세일 윈도우가 끝나고 30분 [가정]이 지난다 ②… | ② R1 리포트의 판매 좌석·판매 금액이 실시간 집계와 차이 0이고 결정 규칙 판정이 보인다. | 자동 시험 | B | 시험: services/ops-svc/test/event-report-http.test.ts |
| A-T20 | ③ | 데모 시계로 ① 온세일 윈도우가 끝나고 30분 [가정]이 지난다 ②… | ③ 그 지표의 규칙은 '판정 보류'이고, 그 지표를 계기로 한 결정 기록은 저장되지 않는다 | 자동 시험 | B | 시험: data/tests_int/test_metrics_rules.py, services/ops-svc/test/decision-record-http.test.ts |
| A-T21 | — | 조사 칸이 모두 채워진 `QueueEntryRecord`·Purchas… | 브론즈·실버에 `journeyId`·`deviceRef`·`contactRef`·`paymentMethodRef`·`cardBin` 값이 0건이고 스키마 위반… | 자동 시험 | B | 시험: services/analytics-ingest/test-int/analytics-ingest.int.test.ts, services/analytics-ingest/test/ingest.test.ts |
| A-T22 | — | `analytics-ingest`의 소비자 그룹으로… | 토픽 읽기는 ACL로 거절된다. `inv` 조회와 실버 조회는 모두 권한 거절이고 보안 이벤트로 기록된다. 적재 설정에 그 토픽이 없다 | 자동 시험 | B | 시험: services/analytics-ingest/test/ingest.test.ts |
| A-T23 | — | 연구 내보내기 | 없앰(2026-12-30, ADR-0666). 시험 코드도 지웠고 번호는 다시 쓰지 않는다 | 빈칸 | B | — |
| A-T24 | — | 한 회차에서 부정 예매 사건 셋을 만들어 하나는 조치(취소), 하나는… | 실버 `slv_trust_label`에 그 세 출처의 라벨 행이 0건이다. `brz_ops_fraud_summary`에는 회차 × 사유 범주의 수만 있고 계정… | 자동 시험 | B | 시험: services/ops-svc/test-int/fraud-summary-export.int.test.ts, services/ops-svc/test/fraud-summary.test.ts 외 1곳 |
| A-T25 | — | 같은 좌석을 두 세션이 거의 같은 때 직접 선택으로 잡게 한다(하나는… | 실버에서 두 시도의 `seatIds`가 같고, 진 시도에도 좌석 번호가 남는다. F4 경합 패배율은 바뀌지 않고, 좌석 단위 경합을 좌석 번호로 셀 수 있다 | 자동 시험 | B | 시험: data/tests_int/test_metrics_rules.py |
| A-T26 | ① | 발행 계약(생산자 단위 시험, asyncapi info '필수 여부'… | ① 공통 판정을 만족하고, CREATED는 `journeyId`·`contactRef`가 있거나 `refMissing`이 참이며, `eventKey`가 지금… | 자동 시험 | B | 시험: services/purchase-svc/test-int/order-events-avro.int.test.ts, services/purchase-svc/test/order-events-avro.test.ts |
| A-T26 | ② | 발행 계약(생산자 단위 시험, asyncapi info '필수 여부'… | ② 공통 판정을 만족하고, `heldAt`이 같은 홀드의 `SeatEvent` HELD `occurredAt`과 같으며, `retryNo`가 그 구매 세션의… | 자동 시험 | B | 시험: services/purchase-svc/test-int/purchase-session.int.test.ts, services/purchase-svc/test/hold-attempts-avro.test.ts |
| A-T26 | ③ | 발행 계약(생산자 단위 시험, asyncapi info '필수 여부'… | ③ 공통 판정을 만족한다(실시간 PASS·CHALLENGED의 `journeyId`, 기기 식별값이 있었던 판정의 `deviceRef` 포함) | 자동 시험 | B | 시험: services/purchase-svc/test/seat-behavior.test.ts, services/trust-svc/test/telemetry-avro.test.ts |
| A-T26 | ④ | 발행 계약(생산자 단위 시험, asyncapi info '필수 여부'… | ④ 공통 판정을 만족하고, 같은 대기표의 끝 기록을 다시 만들면 `eventKey`가 같다 | 자동 시험 | B | 시험: services/queue-svc/test/queue-aggregate.test.ts, services/queue-svc/test/queue-entry-record.test.ts 외 1곳 |
| A-T26 | ⑤ | 발행 계약(생산자 단위 시험, asyncapi info '필수 여부'… | ⑤ 텔레메트리는 그 기록을 버리고 `telemetry_dropped_total{record}`가 1 오르며 경고 로그에 레코드와 칸 이름만 있다(값 없음)… | 자동 시험 | B | 시험: packages/platform/test/avro-encoder.test.ts, services/purchase-svc/test-int/order-events-avro.int.test.ts 외 4곳 |
| A-T27 | ① | `trust` 데이터베이스의 쓰기 사용자 둘(추천 적용… | ① `behavior_raw`만 들어가고 세 표는 권한 오류로 거절된다. `trust_raw_writer`의 권한은 (INSERT, trust… | 자동 시험 | B | 시험: data/tests_int/test_analytics_access.py |
| A-T27 | ② | `trust` 데이터베이스의 쓰기 사용자 둘(추천 적용… | ② 둘 다 권한 오류로 거절된다 | 자동 시험 | B | 시험: data/tests_int/test_analytics_access.py |
| A-T27 | ③ | `trust` 데이터베이스의 쓰기 사용자 둘(추천 적용… | ③ 데이터베이스 단위 권한이 사라져 | 자동 시험 | B | 시험: data/tests_int/test_analytics_access.py |
| A-T27 | ④ | `trust` 데이터베이스의 쓰기 사용자 둘(추천 적용… | ④ CI 검사(`tools/ci/analytics-access.mjs`)가 막는다 | 자동 시험 | B | 시험: tools/ci/analytics-access.test.mjs |
| A-T28 | ① | 단계별 수와 분 흐름(추천 적용 2026-12-30… | ① `mtr_stage_flow`의 단계 여섯과 걸러낸 까닭 여섯이 정답과 같다 | 자동 시험 | B | 시험: data/tests_int/test_stage_flow.py |
| A-T28 | ② | 단계별 수와 분 흐름(추천 적용 2026-12-30… | ② 분 흐름의 합이 회차 전체와 같다 | 자동 시험 | B | 시험: data/tests_int/test_stage_flow.py |
| A-T28 | ③ | 단계별 수와 분 흐름(추천 적용 2026-12-30… | ③ 봇으로 판정된 주문이 2로 세어지고 이어지지 않은 세션은 '모름'이며 그 수가 데이터 품질 절에 나온다 | 자동 시험 | B | 시험: data/tests_int/test_stage_flow.py |
| A-T28 | ④ | 단계별 수와 분 흐름(추천 적용 2026-12-30… | ④ 원천이 없는 줄은 0이 아니라 `source_ok` 거짓이다 | 자동 시험 | B | 시험: data/tests_int/test_stage_flow.py, services/ops-svc/test/report-sections.test.ts |
| A-T28 | ⑤ | 단계별 수와 분 흐름(추천 적용 2026-12-30… | ⑤ 추가 검증이 1~4건인 분은 '5 미만'으로 나온다 | 자동 시험 | B | 시험: data/tests_int/test_stage_flow.py, services/ops-svc/test-int/event-report-source.int.test.ts |
| A-T28 | ⑥ | 단계별 수와 분 흐름(추천 적용 2026-12-30… | ⑥ 운영 명령은 종류마다 한 번 세고, 이의 인용률은 결론이 난 이의로 센다 | 자동 시험 | B | 시험: data/tests_int/test_stage_flow.py |
| A-T28 | ⑦ | 단계별 수와 분 흐름(추천 적용 2026-12-30… | ⑦ 내보내기 작업이 R0 마감 전에 한 번은 돈다 | 자동 시험 | B | 시험: tools/ci/ops-record-export-cronjob.test.mjs |
| A-T28 | ⑧ | 단계별 수와 분 흐름(추천 적용 2026-12-30… | ⑧ 명령과 이의가 파일을 거쳐 브론즈에 실리고 사유 글과 계정은 없다(ADR-0703) | 자동 시험 | B | 시험: services/ops-svc/test-int/incidents.int.test.ts |
| A-T29 | ① | 파트너 권고(추천 적용 2026-12-30, ADR-0667): ①… | ① 글이 있는 것만 보이고 응답에 결정 본문·분석 요약·규칙 수치가 없다 | 자동 시험 | B | 시험: services/ops-svc/test/partner-recommendations.test.ts |
| A-T29 | ② | 파트너 권고(추천 적용 2026-12-30, ADR-0667): ①… | ② 관리자의 답만 받아 결정 기록에 남고 실무자는 403이다 | 자동 시험 | B | 시험: services/ops-svc/test/partner-recommendations.test.ts |
| A-T29 | ③ | 파트너 권고(추천 적용 2026-12-30, ADR-0667): ①… | ③ 파트너 화면에서 사라지고 답할 수 없다 | 자동 시험 | B | 시험: services/ops-svc/test/partner-recommendations.test.ts |
| A-T29 | ④ | 파트너 권고(추천 적용 2026-12-30, ADR-0667): ①… | ④ 403 | 자동 시험 | B | 시험: services/ops-svc/test/partner-recommendations.test.ts |
| A-T29 | ⑤ | 파트너 권고(추천 적용 2026-12-30, ADR-0667): ①… | ⑤ 파트너에게 보일 글과 답한 때가 결정 기록에 남고, 다른 종류의 결정에는 글을 붙이지 못한다 | 자동 시험 | B | 시험: services/ops-svc/test-int/incidents.int.test.ts |
| A-T30 | ① | 분석 도우미의 경계(추천 적용 2026-12-30, ADR-0669):… | ① 서버 검사가 막고 Claude를 다시 부르지 않으며 SQL과 까닭이 남는다. 검사를 끄고 바로 실행해도 `an_assistant_reader`의 권한 오류다… | 자동 시험 | B | 시험: services/ops-svc/test-int/analysis-assistant.int.test.ts, services/ops-svc/test/analysis-questions.test.ts 외 1곳 |
| A-T30 | ② | 분석 도우미의 경계(추천 적용 2026-12-30, ADR-0669):… | ② 서버 검사가 막고 Claude를 다시 부르지 않으며 SQL과 까닭이 남는다. 검사를 끄고 바로 실행해도 `an_assistant_reader`의 권한 오류다… | 자동 시험 | B | 시험: services/ops-svc/test-int/analysis-assistant.int.test.ts, services/ops-svc/test/analysis-questions.test.ts 외 1곳 |
| A-T30 | ③ | 분석 도우미의 경계(추천 적용 2026-12-30, ADR-0669):… | ③ 끊고 까닭을 보인다 | 자동 시험 | B | 시험: services/ops-svc/test-int/analysis-assistant.int.test.ts, services/ops-svc/test/analysis-questions.test.ts 외 1곳 |
| A-T30 | ④ | 분석 도우미의 경계(추천 적용 2026-12-30, ADR-0669):… | ④ 답은 설정값뿐이고 새 SQL이 실행되지 않는다 | 자동 시험 | B | 시험: services/ops-svc/test/analysis-questions.test.ts, services/ops-svc/test/analysis-sql.test.ts |
| A-T30 | ⑤ | 분석 도우미의 경계(추천 적용 2026-12-30, ADR-0669):… | ⑤ 거절하고 화면에 그리지 않는다 | 자동 시험 | B | 시험: services/ops-svc/test/analysis-answer.test.ts |
| A-T30 | ⑥ | 분석 도우미의 경계(추천 적용 2026-12-30, ADR-0669):… | ⑥ 거절하고 화면에 그리지 않는다 | 자동 시험 | B | 시험: services/ops-svc/test/analysis-answer.test.ts |
| A-T30 | ⑦ | 분석 도우미의 경계(추천 적용 2026-12-30, ADR-0669):… | ⑦ 429이고 고정한 차트는 보인다 | 자동 시험 | B | 시험: services/ops-svc/test-int/analysis-ai-providers.int.test.ts, services/ops-svc/test/analysis-answer.test.ts 외 2곳 |
| A-T30 | ⑧ | 분석 도우미의 경계(추천 적용 2026-12-30, ADR-0669):… | ⑧와 같이 거절하고 실행하지 않는다 | 자동 시험 | B | 시험: services/ops-svc/test/analysis-questions.test.ts, services/ops-svc/test/analysis-sql.test.ts |
| A-T30 | ⑨ | 분석 도우미의 경계(추천 적용 2026-12-30, ADR-0669):… | ⑨ 넘긴 회차의 줄만 나오고, 회차 목록이 비면 한 줄도 나오지 않는다 | 자동 시험 | B | 시험: services/ops-svc/test-int/analysis-assistant.int.test.ts, services/ops-svc/test/analysis-questions.test.ts 외 1곳 |
| A-T30 | ⑩ | 분석 도우미의 경계(추천 적용 2026-12-30, ADR-0669):… | ⑩와 같이 거절하고 실행하지 않는다 | 자동 시험 | B | 시험: services/ops-svc/test/analysis-questions.test.ts, services/ops-svc/test/analysis-sql.test.ts |
| A-T30 | ⑪ | 분석 도우미의 경계(추천 적용 2026-12-30, ADR-0669):… | ⑪ 통과한다 | 자동 시험 | B | 시험: services/ops-svc/test/analysis-answer.test.ts |
| A-T30 | ⑫ | 분석 도우미의 경계(추천 적용 2026-12-30, ADR-0669):… | ⑫ 서버가 고른 그림과 숫자가 나오고 결론 문장은 없다 | 자동 시험 | B | 시험: services/ops-svc/test-int/analysis-ai-providers.int.test.ts, services/ops-svc/test/analysis-answer.test.ts 외 1곳 |
| A-T30 | ⑬ | 분석 도우미의 경계(추천 적용 2026-12-30, ADR-0669):… | ⑬ 120초 [가정] 뒤 실패로 보이고 저절로 다시 돌지 않는다 | 자동 시험 | B | 시험: services/ops-svc/test/analysis-questions.test.ts |
| A-T30 | ⑭ | 분석 도우미의 경계(추천 적용 2026-12-30, ADR-0669):… | ⑭ AI 호출과 질의가 끊기고 그 뒤에 답이 저장되지 않는다 | 자동 시험 | B | 시험: services/ops-svc/test-int/analysis-ai-providers.int.test.ts, services/ops-svc/test/analysis-questions.test.ts 외 1곳 |
| A-T30 | ⑮ | 분석 도우미의 경계(추천 적용 2026-12-30, ADR-0669):… | ⑮ SQL이 필요한 질문만 '답할 수 없음'과 대신 볼 지표가 나오고, 지표 질문은 그대로 답한다. DeepSeek에 SQL을 시키지 않는다 | 자동 시험 | B | 시험: apps/console-host/src/widgets/analysis-assistant/ui/assistant.test.mjs… |
| A-T30 | ⑯ | 분석 도우미의 경계(추천 적용 2026-12-30, ADR-0669):… | ⑯ 답을 읽지 않고 버리며, Claude를 부른 수가 모두 합쳐 둘을 넘지 않는다. `refusal`이면 다시 부르지 않는다 | 자동 시험 | B | 시험: services/ops-svc/test-int/analysis-ai-providers.int.test.ts, services/ops-svc/test/analysis-answer.test.ts 외 1곳 |
| A-T30 | ⑰ | 분석 도우미의 경계(추천 적용 2026-12-30, ADR-0669):… | ⑰ Claude에 보낸 글에 앞 질문의 결과 숫자, 회차 번호, 운영자의 이름이 없다 | 자동 시험 | B | 시험: services/ops-svc/test/analysis-answer.test.ts, services/ops-svc/test/analysis-questions.test.ts |
| A-T30 | ⑱ | 분석 도우미의 경계(추천 적용 2026-12-30, ADR-0669):… | ⑱ 한 번만 고치게 하고, 돌려준 글에는 오류의 종류와 Claude가 쓴 칸 이름만 있다. ClickHouse의 오류 글은 서버 기록에만 있다 | 자동 시험 | B | 시험: services/ops-svc/test/analysis-questions.test.ts, services/ops-svc/test/analysis-sql.test.ts |
| A-T30 | ⑲ | 분석 도우미의 경계(추천 적용 2026-12-30, ADR-0669):… | ⑲ 실행하지 않고 한 번 고치게 한다. 또 틀리면 실제 이름을 선택지로 되묻는다 | 자동 시험 | B | 시험: services/ops-svc/test/analysis-questions.test.ts, services/ops-svc/test/analysis-sql.test.ts |
| A-T30 | ⑳ | 분석 도우미의 경계(추천 적용 2026-12-30, ADR-0669):… | ⑳ "조건에 맞는 기록이 없습니다"와 건 조건이 나오고 AI를 더 부르지 않는다 ㉑ 거절하고, 화면에는 서버가 적은 글만 나온다 | 자동 시험 | B | 시험: apps/console-host/src/widgets/analysis-assistant/ui/assistant.test.mjs… |
| A-T31 | — | 분석 도우미의 답(추천 적용 2026-12-30, ADR-0669):… | 숫자가 데이터베이스 결과와 같고, 지표 고르기가 기준(§8.6.10)을 넘고, 조회 SQL 작성은 시범 80%·정식 90% 기준에 견준다. 시범에서는 확인한… | 자동 시험 | B | 시험: apps/console-host/src/pages/dashboard/ui/live/report/report-flows.test.mjs… |
| A-T32 | — | 날짜를 한국 시각으로 끊기(추천 적용 2026-12-30): 한국 시각… | F8·F9·F15의 날짜가 모두 한국 날짜다. 매일 실행이 넣는 전날 범위가 겹치거나 비지 않는다. 공연 전날 판매율(지표 7)이 한국 날짜로 센 정답과 같고… | 자동 시험 | B | 시험: services/ops-svc/test/funnel-baseline.test.ts, tools/ci/warehouse-dates.test.mjs 외 1곳 |
| A-T33 | ① | 도우미 전용 뷰(추천 적용 2026-12-30, ADR-0669): ①… | ① 뷰의 합이 공연 리포트의 값과 같다 | 자동 시험 | B | 시험: data/tests_int/test_assistant_views.py |
| A-T33 | ② | 도우미 전용 뷰(추천 적용 2026-12-30, ADR-0669): ①… | ② 뷰의 합이 공연 리포트의 값과 같다 | 자동 시험 | B | 시험: data/tests_int/test_assistant_views.py |
| A-T33 | ③ | 도우미 전용 뷰(추천 적용 2026-12-30, ADR-0669): ①… | ③ 뷰의 합이 공연 리포트의 값과 같다 | 자동 시험 | B | 시험: data/tests_int/test_assistant_views.py |
| A-T33 | ④ | 도우미 전용 뷰(추천 적용 2026-12-30, ADR-0669): ①… | ④ 그 칸이 비어 있다 | 자동 시험 | B | 시험: data/tests_int/test_assistant_views.py |
| A-T33 | ⑤ | 도우미 전용 뷰(추천 적용 2026-12-30, ADR-0669): ①… | ⑤ 값이 없고 `source_ok`가 거짓이다 | 자동 시험 | B | 시험: data/tests_int/test_assistant_views.py |
| A-T33 | ⑥ | 도우미 전용 뷰(추천 적용 2026-12-30, ADR-0669): ①… | ⑥ 원래 표는 권한 오류이고, 전용 뷰는 넘긴 회차의 줄만 나온다 | 자동 시험 | B | 시험: data/tests_int/test_assistant_views.py, services/ops-svc/test-int/analysis-assistant.int.test.ts 외 1곳 |
| A-T33 | ⑦ | 도우미 전용 뷰(추천 적용 2026-12-30, ADR-0669): ①… | ⑦ 행 정책이 그대로 걸려 있다 | 자동 시험 | B | 시험: data/tests_int/test_assistant_views.py, services/ops-svc/test-int/analysis-assistant.int.test.ts |
| A-T33 | ⑧ | 도우미 전용 뷰(추천 적용 2026-12-30, ADR-0669): ①… | ⑧ 목록에 없는 값은 경고이고, 나머지 셋은 CI가 실패한다 | 자동 시험 | B | 시험: data/tests_int/test_assistant_views.py, tools/ci/assistant-guide.test.mjs |
| A-T34 | — | 등급 하나 4석인 회차들: 유보석을 처음부터 둔 회차, 매진 전과 매진… | 팔 수 있는 좌석이 처음 모두 나간 분이 매진 시각이다. 나중에 풀어도 바뀌지 않는다. 판을 두 번 더하지 않는다. 기록이 없고 좌석이 남았으면 리포트와 파트너… | 자동 시험 | B | 시험: apps/partner/src/_pages/settlement/live-settlement.test.mjs, data/tests_int/test_tier_sold_out.py 외 2곳 |

## docs/security/asvs/analytics.md

| 항목 | 세부 | 제목 | 판정 기준 앞부분 | 상태 | 등급 | 근거 |
| --- | --- | --- | --- | --- | --- | --- |
| v5.0.0-1.1.1 | — | L2 | 입력은 그 형식으로 인코딩된 데이터가 기대될 때만 정규 형식으로 한 번만 디코딩(이스케이프 해제 포함)하고, 검증·정화 같은 다음 처리보다 먼저 한다. | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-1.1.2 | — | L2 | 출력 인코딩·이스케이프는 그 값을 쓰는 해석기 바로 앞의 마지막 단계에서 하거나 해석기가 직접 한다. | 자동 시험 | B | 시험: services/ops-svc/test/event-report-domain.test.ts |
| v5.0.0-1.2.1 | — | L1 | HTTP 응답·HTML·XML 출력은 문맥(HTML 요소·속성·주석, CSS, HTTP 헤더)에 맞게 인코딩해 메시지·문서 구조가 바뀌지 않게 한다. | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-1.2.2 | — | L1 | URL을 동적으로 만들 때 신뢰하지 않는 값을 문맥에 맞게 인코딩하고 안전한 프로토콜만 허용한다(`javascript:`·`data:` 금지). | ID만 | B | 다른 곳 시험: apps/console-host/src/pages/investigations/model/investigations.test.mjs… |
| v5.0.0-1.2.3 | — | L1 | JavaScript·JSON을 동적으로 만들 때 인코딩·이스케이프해 구조가 바뀌지 않게 한다. | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-1.2.4 | — | L1 | 데이터 조회·DB 쿼리는 파라미터 쿼리, ORM 등으로 SQL 등 DB 주입을 막는다(저장 프로시저 포함). | 자동 시험 | B | 시험: services/close-runner/test/close-runner.test.ts, services/ops-svc/test/report-adapters.test.ts |
| v5.0.0-1.2.5 | — | L1 | OS 명령 주입을 막고 OS 호출은 파라미터화하거나 명령줄 인코딩을 쓴다. | 자동 시험 | B | 시험: services/close-runner/test/close-runner.test.ts |
| v5.0.0-1.2.6 | — | L2 | LDAP 주입을 막는다. | 해당 없음 | B | 해당 없음(LDAP을 쓰지 않는다) |
| v5.0.0-1.2.7 | — | L2 | XPath 주입을 쿼리 파라미터화·사전 컴파일로 막는다. | 해당 없음 | B | 해당 없음(XPath를 쓰지 않는다) |
| v5.0.0-1.2.8 | — | L2 | LaTeX 처리기를 안전하게 설정하고(`--shell-escape` 금지) 명령 허용 목록을 쓴다. | 해당 없음 | B | 해당 없음(LaTeX을 쓰지 않는다. 리포트는 Markdown·JSON이다) |
| v5.0.0-1.2.9 | — | L2 | 정규식의 특수 문자를 이스케이프해 메타 문자로 해석되지 않게 한다. | 해당 없음 | B | 해당 없음(사용자 입력으로 정규식을 만들지 않는다) |
| v5.0.0-1.3.1 | — | L1 | WYSIWYG 편집기 등에서 오는 신뢰하지 않는 HTML 입력은 모두 잘 알려진 안전한 HTML 정화 라이브러리나 프레임워크 기능으로 정화한다. | 해당 없음 | B | 해당 없음(HTML 입력을 받지 않는다. 결정 기록은 일반 텍스트다) |
| v5.0.0-1.3.2 | — | L1 | `eval()` 같은 동적 코드 실행을 피하고, 불가피하면 사용자 입력을 실행 전에 정화한다. | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-1.3.3 | — | L2 | 위험할 수 있는 문맥에 넘기는 데이터는 그 문맥에 안전한 문자만 허용하고 너무 긴 입력을 자르는 등 미리 정화한다. | 자동 시험 | B | 시험: services/ops-svc/test/decision-record-http.test.ts |
| v5.0.0-1.3.4 | — | L2 | 사용자가 준 SVG는 애플리케이션에 안전한 태그·속성만 담도록 검증하거나 정화한다(`script`·`foreignObject` 제외). | 해당 없음 | B | 해당 없음(사용자 SVG를 받지 않는다. 차트는 데이터로 그린다) |
| v5.0.0-1.3.5 | — | L2 | 사용자가 넣은 Markdown·CSS·XSL·BBCode 같은 스크립트·표현식 템플릿 내용을 정화하거나 끈다. | 자동 시험 | B | 시험: services/ops-svc/test/event-report-domain.test.ts, services/ops-svc/test/source-rules.test.ts |
| v5.0.0-1.3.6 | — | L2 | 다른 서비스를 부르는 데 쓰기 전에 신뢰하지 않는 값을 프로토콜·도메인·경로·포트 허용 목록과 대조하고 위험할 수 있는 문자를 정화해 SSRF를 막는다. | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-1.3.7 | — | L2 | 신뢰하지 않는 입력으로 템플릿을 만들지 않아 템플릿 주입을 막고, 불가피하면 템플릿에 넣는 신뢰하지 않는 입력을 정화하거나 엄격히 검증한다. | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-1.3.8 | — | L2 | JNDI 조회에 넣기 전에 입력을 정화하고 JNDI를 안전하게 설정한다. | 해당 없음 | B | 해당 없음: 데이터 작업(스트림 작업자·dbt 프로젝트)에 Java 코드가 없다(스트림 작업자는 TypeScript, ADR-0099) |
| v5.0.0-1.3.9 | — | L2 | memcache로 보내기 전에 내용을 정화한다. | 해당 없음 | B | 해당 없음(memcache를 쓰지 않는다) |
| v5.0.0-1.3.10 | — | L2 | 예상과 다르거나 악의적으로 해석될 수 있는 형식 문자열은 처리 전에 정화한다. | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-1.3.11 | — | L2 | 메일 시스템에 넘기기 전에 사용자 입력을 정화해 SMTP·IMAP 주입을 막는다. | 해당 없음 | B | 해당 없음(분석 기능은 메일을 보내지 않는다. 마감 알림은 관제 알림 경로로 간다) |
| v5.0.0-1.4.1 | — | L2 | 메모리 안전한 문자열·메모리 복사·포인터 연산으로 스택·버퍼·힙 오버플로를 찾아내거나 막는다. | 해당 없음 | B | 해당 없음(메모리 관리 언어(TypeScript(Node.js), dbt를 돌리는 Python, SQL)만 쓰고, 네이티브 확장을 작성하지 않는다) |
| v5.0.0-1.4.2 | — | L2 | 부호·범위·입력 검증으로 정수 오버플로를 막는다. | 자동 시험 | B | 시험: tools/ci/ops-data-path.test.mjs |
| v5.0.0-1.4.3 | — | L2 | 할당한 메모리와 자원을 해제하고 해제된 참조를 지워 use-after-free를 막는다. | 해당 없음 | B | 해당 없음(메모리 관리 언어만 쓴다) |
| v5.0.0-1.5.1 | — | L1 | XML 파서를 제한적으로 설정하고 외부 엔터티 해석 같은 위험 기능을 꺼 XXE를 막는다. | 해당 없음 | B | 해당 없음(XML을 처리하지 않는다. 수집 파일은 JSON·CSV·Parquet이다) |
| v5.0.0-1.5.2 | — | L2 | 신뢰하지 않는 데이터의 역직렬화는 허용 객체 타입 목록 등으로 안전하게 처리하고, 안전하지 않다고 알려진 방식은 쓰지 않는다. | 자동 시험 | B | 시험: services/analytics-ingest/test/ingest.test.ts |
| v5.0.0-2.1.1 | — | L1 | 데이터 항목이 기대 구조에 맞는지 확인하는 입력 검증 규칙을 문서에 정의한다. | 자동 시험 | B | 시험: services/ops-svc/test/security-documents.test.ts |
| v5.0.0-2.1.2 | — | L2 | 여러 데이터 항목을 함께 볼 때의 논리적·문맥적 일관성을 검증하는 방법을 문서에 정의한다. | 자동 시험 | B | 시험: services/ops-svc/test/security-documents.test.ts |
| v5.0.0-2.1.3 | — | L2 | 사용자별·시스템 전체의 업무 로직 한도와 검증 기대값을 문서화한다. | 자동 시험 | B | 시험: services/ops-svc/test/security-documents.test.ts |
| v5.0.0-2.2.1 | — | L1 | 입력이 업무·기능 기대를 만족하는지 허용 목록(값·패턴·범위)이나 미리 정한 규칙의 기대 구조·논리 한도로 검증하고, L1은 업무·보안 결정에 쓰는 입력에… | 자동 시험 | B | 시험: services/analytics-ingest/test/ingest.test.ts |
| v5.0.0-2.2.2 | — | L1 | 입력 검증을 신뢰할 수 있는 서비스 계층에서 강제하고 클라이언트 검증에 의존하지 않는다. | 자동 시험 | B | 시험: services/ops-svc/test/contract-surface.test.ts |
| v5.0.0-2.2.3 | — | L2 | 관련 데이터 항목의 조합이 미리 정한 규칙에 맞는지 확인한다. | 자동 시험 | B | 시험: tools/ci/ops-data-path.test.mjs |
| v5.0.0-2.3.1 | — | L1 | 같은 사용자의 업무 흐름을 정해진 순서대로만 처리하고 단계를 건너뛰지 못하게 한다. | 자동 시험 | B | 시험: services/close-runner/test/close-runner.test.ts |
| v5.0.0-2.3.2 | — | L2 | 문서화된 업무 로직 한도를 구현해 악용을 막는다. | ID만 | B | 다른 곳 시험: apps/console-host/src/pages/cs-inbox/review-panel.test.mjs, apps/console-host/src/pages/notices/model/home-layo… |
| v5.0.0-2.3.3 | — | L2 | 업무 로직 수준의 트랜잭션으로 작업이 전부 성공하거나 이전의 올바른 상태로 되돌아가게 한다. | 자동 시험 | B | 시험: services/close-runner/test/close-runner.test.ts |
| v5.0.0-2.3.4 | — | L2 | 한정 수량 자원이 로직 조작으로 이중 예약되지 않도록 업무 수준 잠금을 쓴다. | 해당 없음 | B | 해당 없음(분석 기능은 한정 자원을 예약하지 않는다) |
| v5.0.0-2.4.1 | — | L2 | 데이터 유출, 쓰레기 데이터, 할당량 소진, 레이트 리밋 위반, 서비스 거부, 비싼 자원 남용으로 이어지는 과도한 호출을 막는 자동화 방지 통제를 둔다. | 자동 시험 | B | 시험: deploy/gateways/test/limits-errors.test.mjs |
| v5.0.0-3.2.1 | — | L1 | API 응답·사용자가 올린 파일 등이 잘못된 문맥(HTML 등)으로 그려지지 않게 한다(`Sec-Fetch-*`, CSP sandbox… | 자동 시험 | B | 시험: services/ops-svc/test/event-report-http.test.ts |
| v5.0.0-3.2.2 | — | L1 | HTML이 아니라 글로 보일 내용은 `textContent` 같은 안전한 렌더링 함수로 다룬다. | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-3.3.1 | — | L1 | 쿠키에 `Secure`를 두고, `__Host-`를 쓰지 않으면 이름에 `__Secure-` 접두사를 붙인다. | 자동 시험 | B | 시험: services/identity-svc/test/admin-login-http.test.ts |
| v5.0.0-3.3.2 | — | L2 | 쿠키마다 목적에 맞는 `SameSite`를 둬 CSRF 같은 공격 노출을 줄인다. | 자동 시험 | B | 시험: services/identity-svc/test/admin-login-http.test.ts |
| v5.0.0-3.3.3 | — | L2 | 다른 호스트와 공유하도록 설계한 쿠키가 아니면 이름에 `__Host-` 접두사를 쓴다. | 자동 시험 | B | 시험: services/identity-svc/test/admin-login-http.test.ts |
| v5.0.0-3.3.4 | — | L2 | 스크립트가 읽을 필요 없는 쿠키(세션 토큰 등)는 `HttpOnly`이고 그 값은 `Set-Cookie`로만 보낸다. | 자동 시험 | B | 시험: services/identity-svc/test/admin-login-http.test.ts |
| v5.0.0-3.4.1 | — | L1 | 모든 응답에 HSTS를 둔다(최대 기간 1년 이상, L2부터 하위 도메인 포함). | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs, tools/ci/platform-security.test.mjs |
| v5.0.0-3.4.2 | — | L1 | CORS `Access-Control-Allow-Origin`은 고정 값으로 두거나 요청의 `Origin`을 신뢰 출처 허용 목록과 대조해 정하고, `*`을… | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-3.4.3 | — | L2 | HTTP 응답에 CSP를 둬 브라우저가 신뢰한 콘텐츠·자원만 싣고 실행하게 하고, 최소한 `object-src 'none'`·`base-uri 'none'`과… | 자동 시험 | B | 시험: packages/config/headers/headers.test.mjs |
| v5.0.0-3.4.4 | — | L2 | 모든 응답에 `X-Content-Type-Options: nosniff`를 둔다. | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs, tools/ci/platform-security.test.mjs |
| v5.0.0-3.4.5 | — | L2 | 리퍼러 정책을 둬 URL 경로·쿼리 같은 기술적 민감 데이터가 `Referer` 헤더로 제3자 서비스에 새지 않게 한다. | 자동 시험 | B | 시험: packages/config/headers/headers.test.mjs |
| v5.0.0-3.4.6 | — | L2 | 모든 HTTP 응답에 CSP `frame-ancestors`를 둬 기본적으로 끼워 넣을 수 없게 하고, 필요한 자원만 끼워 넣기를… | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs, tools/ci/platform-security.test.mjs |
| v5.0.0-3.5.1 | — | L1 | CORS 사전 요청에 기대지 않는다면 민감 기능 요청이 애플리케이션에서 왔는지 확인한다(위조 방지 토큰, safelisted가 아닌 헤더 요구 등). | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-3.5.2 | — | L1 | CORS 사전 요청에 기댄다면 사전 요청을 일으키지 않는 요청으로 그 기능을 부를 수 없게 한다(`Origin`·`Content-Type` 확인 등). | 자동 시험 | B | 시험: services/ops-svc/test/contract-surface.test.ts |
| v5.0.0-3.5.3 | — | L1 | 민감 기능은 GET·HEAD·OPTIONS 같은 안전 메서드가 아닌 POST·PUT·PATCH·DELETE 같은 메서드로 부르거나, `Sec-Fetch-*`… | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-3.5.4 | — | L2 | 서로 다른 애플리케이션을 다른 호스트 이름에 둬 동일 출처 정책의 제한을 쓴다. | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-3.5.5 | — | L2 | `postMessage`로 받은 메시지는 출처를 믿을 수 없거나 형식이 틀리면 버린다. | 해당 없음 | B | 해당 없음(이 범위의 화면은 `postMessage`로 메시지를 받지 않는다) |
| v5.0.0-3.7.1 | — | L2 | 지원이 끝났거나 안전하지 않은 클라이언트 기술(플러그인, Flash 등)을 쓰지 않는다. | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-3.7.2 | — | L2 | 애플리케이션이 통제하지 않는 다른 호스트로 자동 이동시킬 때는 허용 목록에 있는 곳으로만 보낸다. | 해당 없음 | B | 해당 없음(다른 호스트로 자동 이동시키는 흐름이 없다. 리포트 안 링크는 사용자가 누르는 링크이고, 서버가 허용 경로 목록으로 만든다(1.2.2)) |
| v5.0.0-4.1.1 | — | L1 | 본문이 있는 모든 HTTP 응답에 실제 내용과 맞는 `Content-Type`을 두고, 텍스트·XML처럼 IANA 미디어 타입이 정하는 경우 안전한 문자… | 자동 시험 | B | 시험: services/ops-svc/test/contract-surface.test.ts, services/ops-svc/test/event-report-http.test.ts |
| v5.0.0-4.1.2 | — | L2 | 브라우저로 직접 여는 사용자 화면만 HTTP에서 HTTPS로 자동 리디렉션하고, 그 밖의 서비스·엔드포인트는 리디렉션하지 않는다. | 자동 시험 | B | 시험: tools/ci/ops-edge-surface.test.mjs |
| v5.0.0-4.1.3 | — | L2 | 로드밸런서·프록시·BFF 같은 중간 계층이 넣어 애플리케이션이 쓰는 헤더(`X-Real-IP`·`X-Forwarded-*`·`X-User-ID` 등)는 최종… | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-4.2.1 | — | L2 | 로드밸런서·방화벽 등 모든 구성요소가 HTTP 버전에 맞게 메시지 경계를 정해 요청 밀반입을 막는다(HTTP/1.x는 `Transfer-Encoding`이… | 자동 시험 | B | 시험: tools/ci/ops-edge-surface.test.mjs |
| v5.0.0-4.3.1 | — | L2 | 허용 쿼리 목록, 깊이·개수 제한, 쿼리 비용 분석 가운데 하나 이상으로 비싼 중첩 쿼리에 의한 GraphQL·데이터 계층 표현식 서비스 거부를 막는다. | 해당 없음 | B | 해당 없음: 관제 콘솔은 GraphQL을 쓰지 않는다(2026-10-28 ADR-0100). 분석 지표 조회는 위젯 키별 REST 경로라 임의 쿼리를 받지 않는다 |
| v5.0.0-4.3.2 | — | L2 | GraphQL을 외부에 공개하는 경우가 아니면 운영 환경에서 인트로스펙션을 끈다. | 해당 없음 | B | 해당 없음(GraphQL 미사용, ADR-0100) |
| v5.0.0-4.4.1 | — | L1 | 모든 WebSocket 연결에 WSS를 쓴다. | 해당 없음 | B | 해당 없음: 관제 콘솔의 실시간 지표는 WebSocket이 아니라 HTTPS(TLS) 위의 SSE 위젯 흐름이다(ADR-0100) |
| v5.0.0-4.4.2 | — | L2 | WebSocket 첫 HTTP 핸드셰이크에서 `Origin`을 허용 출처 목록과 대조한다. | 해당 없음 | B | 해당 없음(WebSocket 미사용. SSE 흐름의 `Origin`은 gw-ops가 관제 콘솔 출처와 대조한다, ADR-0100) |
| v5.0.0-4.4.3 | — | L2 | 표준 세션 관리를 쓸 수 없으면 세션 관리 요구사항을 따르는 전용 토큰을 쓴다. | 해당 없음 | B | 해당 없음(관리 세션 쿠키를 그대로 쓰고, 전용 WebSocket 토큰을 만들지 않는다) |
| v5.0.0-4.4.4 | — | L2 | 전용 WebSocket 세션 토큰은 인증된 HTTPS 세션으로 처음 받거나 검증한다. | 해당 없음 | B | 해당 없음(4.4.3과 같다) |
| v5.0.0-5.1.1 | — | L2 | 업로드 기능마다 허용 파일 형식·확장자·최대 크기(풀린 크기 포함)와, 최종 사용자가 내려받아 처리해도 안전하게 만드는 방법(악성 파일을 찾았을 때의 동작… | 해당 없음 | B | 해당 없음(사용자 파일 업로드가 없다. 내부 서비스가 수집 버킷에 쓰는 파일의 형식·크기는 analytics §3.2에 정했다) |
| v5.0.0-5.2.1 | — | L1 | 성능 저하나 서비스 거부 없이 처리할 수 있는 크기의 파일만 받는다. | 자동 시험 | B | 시험: services/close-runner/test/close-runner.test.ts, services/close-runner/test/s3-intake.test.ts |
| v5.0.0-5.2.2 | — | L1 | 단독이든 zip 같은 압축 파일 안이든 받는 파일의 확장자가 기대한 것인지와 내용이 그 형식과 맞는지(매직 바이트, 이미지 다시 쓰기 등) 검증하고, L1은… | 자동 시험 | B | 시험: services/close-runner/test/close-runner.test.ts |
| v5.0.0-5.2.3 | — | L2 | 압축 파일은 풀기 전에 풀린 크기와 파일 수 상한을 확인한다. | ID만 | B | 다른 곳 시험: tools/perf-ledger/human-data.test.mjs (영역: 아직 코드가 없다) |
| v5.0.0-5.3.1 | — | L1 | 신뢰하지 않는 입력으로 올라오거나 만들어져 공개 폴더에 저장된 파일은 HTTP 요청으로 직접 열어도 서버 쪽 코드로 실행되지 않게 한다. | ID만 | B | 다른 곳 시험: services/core-svc/test-int/image-store-s3.int.test.ts, services/core-svc/test-int/seatmap-import.int.test.ts 외… |
| v5.0.0-5.3.2 | — | L1 | 파일 작업 경로는 사용자가 보낸 파일 이름 대신 내부에서 만들거나 믿을 수 있는 값으로 만들고, 사용자 파일 이름·메타데이터를 써야 하면 엄격히 검증·정화해… | ID만 | B | 다른 곳 시험: services/core-svc/test-int/image-store-s3.int.test.ts, services/core-svc/test-int/image-worker.int.test.ts 외… |
| v5.0.0-5.4.1 | — | L2 | JSON·JSONP·URL 파라미터에 담긴 것을 포함해 사용자가 보낸 파일 이름은 검증하거나 무시하고, 응답의 `Content-Disposition`에 파일… | 자동 시험 | B | 시험: services/ops-svc/test/event-report-http.test.ts |
| v5.0.0-5.4.2 | — | L2 | 내주는 파일 이름을 인코딩·정화해 문서 구조를 지키고 주입을 막는다. | 자동 시험 | B | 시험: services/ops-svc/test/event-report-http.test.ts |
| v5.0.0-5.4.3 | — | L2 | 신뢰하지 않는 출처의 파일은 백신으로 검사해 알려진 악성 파일을 내려주지 않는다. | 해당 없음 | B | 해당 없음(신뢰하지 않는 출처의 파일을 내려주지 않는다. 리포트는 서버가 만든 파일이다) |
| v5.0.0-8.1.1 | — | L1 | 인가 문서에 호출자 권한과 자원 속성에 따라 기능 수준·데이터 수준 접근을 제한하는 규칙을 정한다. | 자동 시험 | B | 시험: services/ops-svc/test/security-documents.test.ts |
| v5.0.0-8.1.2 | — | L2 | 인가 문서에 호출자 권한과 자원 속성(상태 등)에 따라 필드 수준 읽기·쓰기 접근을 제한하는 규칙을 정한다. | 자동 시험 | B | 시험: services/ops-svc/test/security-documents.test.ts |
| v5.0.0-8.2.1 | — | L1 | 기능 접근을 명시적 권한이 있는 호출자로 제한한다. | 자동 시험 | B | 시험: services/ops-svc/test/contract-surface.test.ts |
| v5.0.0-8.2.2 | — | L1 | 데이터 접근을 그 데이터 항목에 명시적 권한이 있는 호출자로 제한해 IDOR·BOLA를 막는다. | 자동 시험 | B | 시험: services/ops-svc/test/partner-reports.test.ts |
| v5.0.0-8.2.3 | — | L2 | 필드 수준 접근을 그 필드에 명시적 권한이 있는 호출자로 제한해 BOPLA를 막는다. | 자동 시험 | B | 시험: services/ops-svc/test/partner-reports.test.ts |
| v5.0.0-8.3.1 | — | L1 | 인가 규칙을 신뢰할 수 있는 서비스 계층에서 강제하고 클라이언트 쪽 제어에 기대지 않는다. | 자동 시험 | B | 시험: services/ops-svc/test/contract-surface.test.ts |
| v5.0.0-8.4.1 | — | L2 | 다중 테넌트 애플리케이션은 테넌트 사이 통제로 호출자의 작업이 상호작용 권한이 없는 테넌트에 영향을 주지 않게 한다. | 자동 시험 | B | 시험: services/ops-svc/test/partner-reports.test.ts |
| v5.0.0-11.1.1 | — | L2 | NIST SP 800-57 같은 키 관리 표준을 따르는 키 관리 정책과 키 수명 주기를 문서로 두고, 키를 필요 이상의 주체와 공유하지 않는다(공유 비밀은 두… | 자동 시험 | B | 시험: services/ops-svc/test/security-documents.test.ts |
| v5.0.0-11.1.2 | — | L2 | 애플리케이션이 쓰는 모든 암호 키·알고리즘·인증서의 암호 목록을 만들어 정기적으로 갱신하고, 키마다 쓸 수 있는 곳과 없는 곳, 보호할 수 있는 데이터와 없는… | 자동 시험 | B | 시험: services/ops-svc/test/security-documents.test.ts |
| v5.0.0-11.2.1 | — | L2 | 업계에서 검증된 암호 구현(라이브러리, 하드웨어 가속 구현)을 쓴다. | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-11.2.2 | — | L2 | 난수·인증 암호화·MAC·해시 알고리즘, 키 길이, 라운드, 암호와 운용 모드를 언제든 바꿀 수 있고 키·비밀번호 교체와 데이터 재암호화도 할 수 있게… | 자동 시험 | B | 시험: services/analytics-ingest/test/ingest.test.ts |
| v5.0.0-11.2.3 | — | L2 | 모든 암호 기본 요소가 최소 128비트 보안 강도를 갖는다. | 자동 시험 | B | 시험: services/analytics-ingest/test/ingest.test.ts, services/ops-svc/test/source-rules.test.ts |
| v5.0.0-11.3.1 | — | L1 | ECB 같은 안전하지 않은 블록 모드와 PKCS#1 v1.5 같은 약한 패딩을 쓰지 않는다. | 해당 없음 | B | 해당 없음(애플리케이션 계층 암호화가 없다. 저장 암호화는 저장소 암호화 KMS 키로 한다) |
| v5.0.0-11.3.2 | — | L1 | AES-GCM처럼 승인된 암호와 운용 모드만 쓴다. | 해당 없음 | B | 해당 없음(11.3.1과 같다) |
| v5.0.0-11.3.3 | — | L2 | 암호화한 데이터를 인증 암호화(또는 승인된 암호와 MAC의 조합)로 무단 변경에서 보호한다. | 해당 없음 | B | 해당 없음(11.3.1과 같다) |
| v5.0.0-11.4.1 | — | L1 | 서명·HMAC·KDF·난수 생성 등 일반 암호 용도에는 승인된 해시 함수만 쓰고 MD5 같은 금지 함수는 쓰지 않는다. | 자동 시험 | B | 시험: services/analytics-ingest/test/ingest.test.ts, services/ops-svc/test/source-rules.test.ts |
| v5.0.0-11.4.2 | — | L2 | 비밀번호는 현재 권고 파라미터를 적용한 승인된 비밀번호 해시 함수로 저장한다. | 해당 없음 | B | 해당 없음(비밀번호를 다루지 않는다) |
| v5.0.0-11.4.3 | — | L2 | 서명·데이터 인증·무결성에 쓰는 해시는 충돌 저항성과 알맞은 출력 길이를 갖추고, 출력은 충돌 저항이 필요하면 256비트 이상, 제2 역상 저항만 필요하면… | 자동 시험 | B | 시험: services/analytics-ingest/test/ingest.test.ts |
| v5.0.0-11.4.4 | — | L2 | 비밀번호에서 비밀 키를 만들 때 키 스트레칭 파라미터가 있는 승인된 KDF를 쓰고, 그 파라미터는 무차별 대입으로 키가 뚫리지 않게 보안과 성능을 맞춰 정한다. | 해당 없음 | B | 해당 없음(비밀번호 기반 키 파생이 없다) |
| v5.0.0-11.5.1 | — | L2 | 추측되면 안 되는 모든 난수와 문자열은 CSPRNG로 만들고 128비트 이상의 엔트로피를 갖는다(UUID는 이 조건을 만족하지 않는다). | 해당 없음 | B | 해당 없음(리포트·결정 기록은 인증된 API로만 내려주고, 추측할 수 없는 링크(서명 URL)를 쓰지 않는다) |
| v5.0.0-11.6.1 | — | L2 | 키 생성·시드 생성과 디지털 서명 생성·검증에는 승인된 알고리즘과 운용 모드만 쓰고, 알려진 공격에 약한 키(페르마 인수분해에 약한 RSA 키 등)를 만들지… | 자동 시험 | B | 시험: tools/ci/ops-data-path.test.mjs |
| v5.0.0-12.1.1 | — | L1 | TLS 1.2와 1.3처럼 권장되는 최신 버전만 켜고 가장 최신 버전을 우선한다. | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs, tools/ci/ops-edge-surface.test.mjs |
| v5.0.0-12.1.2 | — | L2 | 권장 암호 스위트만 켜고 가장 강한 스위트를 우선하며, L3는 순방향 비밀성을 주는 스위트만 지원한다. | 자동 시험 | B | 시험: tools/ci/ops-edge-surface.test.mjs |
| v5.0.0-12.1.3 | — | L2 | mTLS 클라이언트 인증서가 신뢰된 것인지 확인한 뒤에만 그 신원으로 인증·인가한다. | 자동 시험 | B | 시험: tools/ci/ops-data-path.test.mjs |
| v5.0.0-12.2.1 | — | L1 | 클라이언트와 외부에 노출된 HTTP 서비스 사이의 모든 연결에 TLS를 쓰고, 안전하지 않거나 암호화되지 않은 통신으로 돌아가지 않는다. | 자동 시험 | B | 시험: tools/ci/ops-edge-surface.test.mjs |
| v5.0.0-12.2.2 | — | L1 | 외부에 노출된 서비스는 공인 TLS 인증서를 쓴다. | 자동 시험 | B | 시험: tools/ci/ops-edge-surface.test.mjs |
| v5.0.0-12.3.1 | — | L2 | 애플리케이션에 들어오고 나가는 모든 연결(모니터링·관리 도구, 원격 접속, 미들웨어, DB, 파트너 시스템, 외부 API 등)에 TLS 같은 암호화 프로토콜을… | 자동 시험 | B | 시험: tools/ci/ops-data-path.test.mjs |
| v5.0.0-12.3.2 | — | L2 | TLS 클라이언트가 서버 인증서를 검증한 뒤 통신한다. | 자동 시험 | B | 시험: tools/ci/ops-data-path.test.mjs |
| v5.0.0-12.3.3 | — | L2 | 애플리케이션 안 내부 HTTP 서비스 사이의 모든 연결에 TLS 같은 전송 암호화를 쓰고, 안전하지 않거나 암호화되지 않은 통신으로 돌아가지 않는다. | 자동 시험 | B | 시험: deploy/platform/mesh/test/mesh-policies.test.mjs |
| v5.0.0-12.3.4 | — | L2 | 내부 서비스 사이 TLS는 신뢰한 인증서를 쓰고, 내부 발급·자체 서명 인증서를 쓰면 받는 서비스가 지정한 내부 CA와 지정한 자체 서명 인증서만 신뢰하게 한다. | 자동 시험 | B | 시험: tools/ci/ops-data-path.test.mjs |
| v5.0.0-13.1.1 | — | L2 | 애플리케이션의 통신 필요(의존하는 외부 서비스, 사용자가 외부 위치를 줄 수 있는 경우 포함)를 모두 문서화한다. | 자동 시험 | B | 시험: services/ops-svc/test/security-documents.test.ts |
| v5.0.0-13.2.1 | — | L2 | 표준 사용자 세션을 쓰지 않는 백엔드 구성 요소 사이 통신을 개별 서비스 계정·단기 토큰·인증서로 인증하고, 바뀌지 않는 비밀번호·API 키를 쓰지 않는다. | 자동 시험 | B | 시험: tools/ci/ops-data-path.test.mjs |
| v5.0.0-13.2.2 | — | L2 | 백엔드 통신을 최소 권한 계정으로 한다. | 자동 시험 | B | 시험: data/tests_int/test_analytics_access.py |
| v5.0.0-13.2.3 | — | L2 | 서비스 인증에 기본 자격 증명을 쓰지 않는다. | 자동 시험 | B | 시험: tools/ci/ops-data-path.test.mjs |
| v5.0.0-13.2.4 | — | L2 | 애플리케이션이 통신할 수 있는 외부 자원의 허용 목록을 정의한다. | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-13.2.5 | — | L2 | 서버가 요청을 보내거나 자원을 불러올 수 있는 대상의 허용 목록을 설정한다. | ID만 | B | 다른 곳 시험: services/core-svc/test-int/seatmap-import.int.test.ts, services/core-svc/test/https-transport.test.ts 외 6곳… |
| v5.0.0-13.3.1 | — | L2 | 키 보관소 같은 비밀 관리 도구로 백엔드 비밀을 안전하게 만들고 저장·접근 통제·폐기하며, 소스 코드와 빌드 산출물에 비밀을 넣지 않고, L3는 HSM 같은… | 자동 시험 | B | 시험: tools/ci/ops-data-path.test.mjs |
| v5.0.0-13.3.2 | — | L2 | 비밀 자산 접근은 최소 권한 원칙을 따른다. | 자동 시험 | B | 시험: tools/ci/ops-data-path.test.mjs |
| v5.0.0-13.4.1 | — | L1 | 배포물에 `.git`·`.svn` 같은 소스 관리 메타데이터가 없거나, 있어도 외부와 애플리케이션 모두 접근할 수 없다. | 자동 시험 | B | 시험: tools/ci/image-smoke.test.mjs |
| v5.0.0-13.4.2 | — | L2 | 운영 환경의 모든 구성요소에서 디버그 모드를 끈다. | 자동 시험 | B | 시험: packages/platform/test/problem.test.ts |
| v5.0.0-13.4.3 | — | L2 | 의도한 경우가 아니면 웹 서버가 디렉터리 목록을 보여 주지 않는다. | ID만 | B | 다른 곳 시험: deploy/workloads/test/workloads.test.mjs, services/payment-svc/test/settlement-security-baseline.test.ts 외 2곳… |
| v5.0.0-13.4.4 | — | L2 | 운영 환경에서 HTTP TRACE 메서드를 지원하지 않는다. | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-13.4.5 | — | L2 | 내부 API 문서와 모니터링 엔드포인트는 의도한 경우가 아니면 노출하지 않는다. | 자동 시험 | B | 시험: tools/ci/ops-data-path.test.mjs |
| v5.0.0-14.1.1 | — | L2 | 애플리케이션이 만들고 처리하는 민감 데이터를 Base64·JWT 본문처럼 인코딩만 된 것까지 모두 찾아, 따라야 할 데이터 보호·개인정보 법규와 표준을 반영한… | 자동 시험 | B | 시험: services/ops-svc/test/security-documents.test.ts |
| v5.0.0-14.1.2 | — | L2 | 보호 등급마다 암호화, 무결성 검증, 보존, 로그 기록 방식과 로그 속 민감 데이터 접근 통제, DB 수준 암호화, 개인정보 보호 기술 같은 보호 요구사항을… | 자동 시험 | B | 시험: services/ops-svc/test/security-documents.test.ts |
| v5.0.0-14.2.1 | — | L1 | 민감 데이터는 HTTP 본문이나 헤더로만 서버에 보내고 URL·쿼리 문자열에 넣지 않는다. | 자동 시험 | B | 시험: services/ops-svc/test/contract-surface.test.ts |
| v5.0.0-14.2.2 | — | L2 | 민감 데이터가 로드밸런서·애플리케이션 캐시 같은 서버 구성요소에 캐시되지 않게 하거나 사용 뒤 안전하게 지운다. | 자동 시험 | B | 시험: services/ops-svc/test/contract-surface.test.ts |
| v5.0.0-14.2.3 | — | L2 | 정의된 민감 데이터를 신뢰하지 않는 제3자(사용자 추적 도구 등)에게 보내지 않는다. | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-14.2.4 | — | L2 | 보호 등급 문서에 정한 대로 암호화, 무결성 검증, 보존, 로그 기록 방식과 로그 속 민감 데이터 접근 통제, 개인정보 보호 기술을 구현한다. | 자동 시험 | B | 시험: tools/ci/ops-data-path.test.mjs |
| v5.0.0-14.3.1 | — | L1 | 클라이언트나 세션이 끝나면 브라우저 DOM 같은 클라이언트 저장소에서 인증 뒤 받은 데이터를 지우고, 서버에 연결되지 않을 때도 클라이언트가 스스로 지울 수… | ID만 | B | 다른 곳 시험: apps/console-host/src/pages/investigation-case/model/investigation-case.test.mjs… |
| v5.0.0-14.3.2 | — | L2 | 민감 데이터가 브라우저에 캐시되지 않게 `Cache-Control: no-store` 등 캐시 방지 헤더를 둔다. | 자동 시험 | B | 시험: services/ops-svc/test/contract-surface.test.ts |
| v5.0.0-14.3.3 | — | L2 | 브라우저 저장소(localStorage, sessionStorage, IndexedDB, 쿠키)에 세션 토큰 말고는 민감 데이터를 두지 않는다. | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-15.1.1 | — | L1 | 취약한 서드파티 구성요소와 라이브러리 갱신의 위험 기반 조치 기한을 문서에 정한다. | 자동 시험 | B | 시험: tools/ci/audit-locks.test.mjs, tools/ci/vuln-deadline.test.mjs |
| v5.0.0-15.1.2 | — | L2 | 모든 서드파티 라이브러리의 목록(SBOM)을 유지하고, 미리 정한 믿을 수 있고 계속 관리되는 저장소에서 오는지 확인한다. | 자동 시험 | B | 시험: tools/ci/sbom-find.test.mjs |
| v5.0.0-15.1.3 | — | L2 | 시간이 오래 걸리거나 자원을 많이 쓰는 기능을 문서에 밝히고, 그 남용으로 가용성을 잃지 않는 방법과 응답 만들기가 호출자의 시간 초과보다 길어지지 않게 하는… | 자동 시험 | B | 시험: services/ops-svc/test/security-documents.test.ts |
| v5.0.0-15.2.1 | — | L1 | 문서에 정한 갱신·조치 기한을 넘긴 구성요소가 없다. | 자동 시험 | B | 시험: tools/ci/audit-locks.test.mjs |
| v5.0.0-15.2.2 | — | L2 | 시간이 오래 걸리거나 자원을 많이 쓰는 기능에 문서대로 가용성 방어를 구현한다. | 자동 시험 | B | 시험: tools/ci/ops-data-path.test.mjs |
| v5.0.0-15.2.3 | — | L2 | 운영 환경에는 필요한 기능만 두고 시험 코드·예제·개발 기능을 노출하지 않는다. | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-15.3.1 | — | L1 | 데이터 객체에서 필요한 필드만 돌려준다. | 자동 시험 | B | 시험: services/ops-svc/test/partner-reports.test.ts |
| v5.0.0-15.3.2 | — | L2 | 백엔드가 외부 URL을 부를 때 의도하지 않은 리디렉션을 따라가지 않는다. | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-15.3.3 | — | L2 | 컨트롤러·액션마다 허용 필드를 제한해 대량 할당 공격을 막는다. | 자동 시험 | B | 시험: services/ops-svc/test/contract-surface.test.ts |
| v5.0.0-15.3.4 | — | L2 | 모든 프록시·미들웨어가 사용자의 원래 IP를 최종 사용자가 조작할 수 없는 신뢰 필드로 넘기고, 애플리케이션·웹 서버는 그 값을 로그와 레이트 리밋 같은 보안… | 자동 시험 | B | 시험: deploy/gateways/test/gateways.test.mjs |
| v5.0.0-15.3.5 | — | L2 | 변수 타입을 확인하고 엄격한 동등·비교 연산을 써서 타입 혼동을 막는다. | 자동 시험 | B | 시험: services/ops-svc/test/source-rules.test.ts |
| v5.0.0-15.3.6 | — | L2 | 프로토타입 오염을 막도록 JavaScript를 작성한다(객체 리터럴 대신 `Set`·`Map` 등). | 자동 시험 | B | 시험: services/ops-svc/test/contract-surface.test.ts |
| v5.0.0-15.3.7 | — | L2 | HTTP 파라미터 오염 공격을 막는다. | 자동 시험 | B | 시험: services/ops-svc/test/contract-surface.test.ts |
| v5.0.0-16.1.1 | — | L2 | 기술 스택의 계층마다 어떤 이벤트를 어떤 형식으로 기록하는지, 로그를 어디에 두고 어디에 쓰는지, 접근을 어떻게 통제하는지, 얼마나 보관하는지를 적은 로그… | 자동 시험 | B | 시험: services/ops-svc/test/security-documents.test.ts |
| v5.0.0-16.2.1 | — | L2 | 로그 항목에 언제, 어디서, 누가, 무엇을 같은 조사용 메타데이터를 넣는다. | 자동 시험 | B | 시험: services/close-runner/test/close-runner.test.ts, services/ops-svc/test/statistics-log-http.test.ts |
| v5.0.0-16.2.2 | — | L2 | 로그 구성요소의 시각을 동기화하고 UTC 또는 시간대 오프셋을 쓴다. | 자동 시험 | B | 시험: packages/platform/test/request-log.test.ts |
| v5.0.0-16.2.3 | — | L2 | 로그 목록에 적힌 파일과 서비스로만 로그를 저장·전송한다. | 자동 시험 | B | 시험: tools/ci/ops-data-path.test.mjs |
| v5.0.0-16.2.4 | — | L2 | 쓰고 있는 로그 처리기가 로그를 읽고 서로 연관 지을 수 있게 하고, 되도록 공통 로그 형식을 쓴다. | 자동 시험 | B | 시험: packages/platform/test/request-log.test.ts |
| v5.0.0-16.2.5 | — | L2 | 민감 데이터는 보호 등급에 따라 로그에 남긴다(자격 증명·결제 정보는 남기지 않고, 일부는 해시·마스킹). | ID만 | B | 다른 곳 시험: loadtest/test/before090.test.mjs, loadtest/test/lib.test.mjs 외 121곳 (영역: 아직 코드가 없다) |
| v5.0.0-16.3.1 | — | L2 | 성공·실패를 포함한 모든 인증 작업을 기록하고, 인증 방식이나 쓴 인증 요소 같은 메타데이터도 남긴다. | 자동 시험 | B | 시험: services/identity-svc/test/legal-access-log.test.ts |
| v5.0.0-16.3.2 | — | L2 | 실패한 인가 시도를 기록하고, L3는 민감 데이터 접근을 포함한 모든 인가 결정을 그 데이터는 빼고 기록한다. | 자동 시험 | B | 시험: services/ops-svc/test/contract-surface.test.ts |
| v5.0.0-16.3.3 | — | L2 | 문서화한 보안 이벤트와 보안 통제를 우회하려는 시도를 기록한다. | 자동 시험 | B | 시험: deploy/platform/observability/test/analytics-ingest.test.mjs |
| v5.0.0-16.3.4 | — | L2 | 예상하지 못한 오류와 보안 통제 실패를 기록한다. | 자동 시험 | B | 시험: deploy/platform/observability/test/analytics-ingest.test.mjs |
| v5.0.0-16.4.1 | — | L2 | 모든 로그 구성요소가 로그 주입을 막도록 데이터를 인코딩한다. | 자동 시험 | B | 시험: packages/platform/test/request-log.test.ts |
| v5.0.0-16.4.2 | — | L2 | 로그를 권한 없는 접근과 수정에서 보호한다. | ID만 | B | 다른 곳 시험: services/ops-svc/test-int/access-log-retention.int.test.ts, services/ops-svc/test-int/audit-chain-mac.int.test… |
| v5.0.0-16.4.3 | — | L2 | 로그를 분석·탐지·경보용으로 논리적으로 분리된 시스템에 안전하게 보낸다. | 자동 시험 | B | 시험: tools/ci/ops-data-path.test.mjs |
| v5.0.0-16.5.1 | — | L2 | 예상하지 못한 오류나 보안상 민감한 오류에는 일반 메시지를 돌려주고 내부 정보를 드러내지 않는다. | 자동 시험 | B | 시험: packages/platform/test/problem.test.ts |
| v5.0.0-16.5.2 | — | L2 | 외부 자원 접근이 실패해도 안전하게 동작한다. | 자동 시험 | B | 시험: services/analytics-ingest/test/ingest.test.ts |
| v5.0.0-16.5.3 | — | L2 | 예외가 나도 안전하게 실패하고, 검증 오류가 있는데도 거래를 처리하는 fail-open을 막는다. | 자동 시험 | B | 시험: services/analytics-ingest/test/ingest.test.ts |
| v5.0.0-8.3.3 | — | L3 | 객체 접근은 대신 호출하는 서비스가 아니라 원래 요청한 주체의 권한으로 판정한다. | 자동 시험 | B | 시험: services/ops-svc/test/partner-reports.test.ts |
| v5.0.0-13.1.3 | — | L3 | 쓰는 외부 시스템·서비스마다 자원 관리 전략(해제 절차, 시간 초과, 실패 처리, 재시도 횟수·간격·백오프)을 문서에 정하고, 동기 HTTP 요청에는 짧은 시간… | 자동 시험 | B | 시험: services/ops-svc/test/security-documents.test.ts |
| v5.0.0-14.2.6 | — | L3 | 기능에 필요한 최소한의 민감 데이터만 돌려주고, 전체가 필요하면 사용자가 일부러 볼 때가 아니면 화면에서 가린다. | 자동 시험 | B | 시험: services/ops-svc/test/partner-reports.test.ts |
| v5.0.0-14.2.7 | — | L3 | 민감 정보에 보존 등급을 매기고, 쓸모없어진 데이터를 정한 일정이나 상황에 따라 자동으로 지운다. | 자동 시험 | B | 시험: tools/ci/ops-data-path.test.mjs |

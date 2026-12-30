# ADR-0664: 회차 기준 자료를 core-svc가 써서 분석 마감이 실제로 돌게 하고, 로컬에서도 같은 길을 돌린다

- **상태**: 채택(2026-12-30, 추천 적용)
- **관련**: [ADR-0052](0052-analytics-medallion-star-schema-close-stages.md), [ADR-0526](0526-research-export-silver-mapping-and-fraud-summary-producer.md), [ADR-0645](0645-seat-sale-and-payment-events-in-avro.md), docs/features/analytics.md §3.2·§4
- **관련 ID**: F-04-3, F-04-6, F-04-7, OPS-200, OPS-240, OPS-250, A-T7, A-T17

## 맥락

분석 저장소는 적재기·dbt 모델·마감 실행기·리포트까지 코드가 있었지만, 이어서 돌려 본 적이 없었다. 로컬의 실제 기록으로 돌리자 넷이 막혔다. 모두 운영에서도 막히는 것이다.

1. 마감할 회차를 알려 주는 기준 자료(`ref-event/`·`ref-seat-map/`)를 쓰는 코드가 없었다. 마감할 회차가 늘 0개다.
2. `trade.purchase-sessions`·`trade.settlements`·`control.settings`는 JSON으로 나오는데 적재기는 Avro만 읽어 모두 거절했다. 입장에서 구매까지의 전환과 정산 대조가 빈다. 부정 예매 조사 저장소(`inv-ingest`)도 구매 세션을 놓쳤다.
3. 마감 계정(`an_transform`)에 `CREATE DATABASE` 권한이 없어 첫 문장에서 멈췄다. 통합 시험은 관리자 계정으로 돌아 잡지 못했다.
4. dbt가 접속할 때 `default` 데이터베이스를 만들려고 해 같은 까닭으로 멈췄다.

## 결정

1. **core-svc 릴레이의 리더가 10분마다 기준 자료를 쓴다.** 오픈 30분 전부터 공연 14일 [가정] 뒤까지의 승인된 회차가 대상이다. 회차 파일은 이름에 내용의 해시를 넣어 바뀔 때만 새로 생기고, 좌석 파일은 좌석맵 판마다 하나다(두 번 실으면 좌석 수가 두 배로 세어진다). 이미 있는 이름은 덮지 않는다.
2. **적재기가 JSON 토픽 셋도 읽는다.** 계약 스키마대로 옮기고 필수 칸이 없으면 거절한다. 발행 쪽이 Avro로 옮기면 목록에서 지운다. 구매 세션은 좌석 핫패스가 내므로 이번에 발행 쪽을 바꾸지 않는다.
3. **마감 계정에 자기 층 셋의 `CREATE DATABASE`만 더하고**, dbt의 접속 기본값을 `staging`으로 바꾼다.
4. **로컬 서버가 같은 길을 돌린다.** 적재기를 함께 띄우고 마감 실행기를 1분마다 부른다. 리포트는 폴더에 둔다(`PEAKET_ANALYTICS_REPORT_DIR`, local·ci만). core DB에서 좌석 수를 바로 옮기던 로컬 전용 길은 지운다.

## 결과와 남는 것

- 2026-12-30 로컬의 실제 기록으로 회차 20개를 마감했다. 실시간 숫자와 골드의 대조가 돌고, 관제 대시보드 [종료 후] 탭에 리포트가 나온다.
- 배포에는 릴레이 역할의 수집 버킷 쓰기(`ref-event/`·`ref-seat-map/`)와 `PEAKET_ANALYTICS_INTAKE_BUCKET`이 더 필요하다.
- 아직 원천이 없는 것: CS·비용·SLO·운영 명령(docs/features/analytics.md §3.2 '아직 만들지 않은 브론즈 표 넷'). 이 지표들은 '아직 값이 없는 지표'로 보인다.
- 로컬에서는 홀드 시도(`telemetry.purchase`)와 티켓 사건(`trade.tickets`)이 나오지 않아 첫 홀드·발권 수가 0이다.

# ADR-0644: 로컬도 실시간 판매 표를 채우고, 부정 예매 조치의 판매 시작 시각은 판매 설정에서 읽는다

- **상태**: 채택(2026-12-28, 소유자 지시. 세부는 추천 적용). 결정 2는 같은 날 [ADR-0645](0645-seat-sale-and-payment-events-in-avro.md)로 끝났다(두 서비스가 사건을 내고 로컬의 옮기기를 지움)
- **관련**: SCR-026, SCR-027, FR-026, [ADR-0357](0357-producer-avro-encoder-schema-ids-startup-check-telemetry-topics.md) 결정 9, docs/features/control-tower.md §11, tools/local/README.md

## 맥락

로컬에는 실시간 집계 저장소(ClickHouse)가 없어 파트너의 판매 현황과 부정 예매 조치가 늘 503이었다. 잇는 동안 서버에도 빈 곳이 있는 것을 찾았다.

- purchase-svc가 좌석 판매 사건(`SeatEvent` SOLD 등)을 내지 않고, payment-svc의 결제 사건은 아직 JSON이라 실시간 표를 채우는 ops-rt가 읽지 못한다. 저장소를 이어도 표가 팔린 것이 0석으로 보인다. 운영도 같다.
- 부정 예매 조치는 야간 집계 표에서 판매 시작 시각 하나만 읽느라, 야간 집계가 없으면 통째로 503이었다.

## 결정

1. **로컬 서버가 ClickHouse와 ops-rt를 함께 띄운다.** 표와 사용자는 `data/clickhouse`의 원본 SQL을 쓴다.
2. **좌석 판매 사건이 생길 때까지 로컬만 20초마다 DB의 실제 판매·결제·좌석 수를 실시간 표에 옮긴다**(`tools/local/dev-clickhouse.mjs`). 지어낸 값은 없다. 두 서비스가 사건을 내면 이 길을 지운다. 남기면 두 번 센다.
3. **부정 예매 조치의 판매 시작 시각은 core 판매 설정에서 읽는다.** 소속을 확인할 때 이미 받는 값이다. 운영에서도 야간 집계를 기다리지 않는다.

## 결과와 남는 것

- 판매 요약은 야간 집계(dbt)가 필요해 로컬에서는 회차가 끝난 뒤 503이다.

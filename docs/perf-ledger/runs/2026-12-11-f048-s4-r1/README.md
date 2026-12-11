# F-04-8 S4 실행 `2026-12-11-f048-s4-r1`

- **때·무대**: 2026-12-11 09:02:01~09:34:38 KST. Windows PC 한 대(Docker 29.8.1, CPU 32논리, RAM 31.7GB), Kafka 1대·ClickHouse 1대·호스트 Node 작업자. 다른 kind·컨테이너·부하 없음. `docker` 잠금(`lane-measure-f08`).
- **명령**: `node loadtest/analytics/run.mjs hot --hot-rate 4500 --duration 1800 --background-events 11 --partitions 12 --workers 2 --run-id 2026-12-11-f048-s4-r1 --out .cache/f048/2026-12-11-f048-s4-r1`.
- **결과**: 하네스 판정 **invalid**. 입력 17,010,000건(좌석 11,340,000·주문 5,670,000, 핫 5,400,000·2,700,000), 발생기 실패 0, 누락률 0%.
  - 핫 파티션 밀림 p95 3,856.7ms(5초 [가정] 안), 밀린 건수 p95 11,490.
  - 관제 신선도 p95 3,685ms, 완전한 1분 창 30개 가운데 창 29(18,432ms)·30(20,440ms)이 5초 초과(drain 구간, 표본 27·11).
  - 호스트 CPU p95 39.7%, ClickHouse CPU p95 139.3%, 조회 p95 29.6ms.
  - 정확성 차이: 브론즈 주문 5,666,404(기대 5,670,000, -3,596), 브론즈 주문 금액 73,662,952,000(기대 73,710,000,000, -47,048,000).
- **무효 사유**: ① 인기 회차 조건 불일치 — 토픽·파티션 실제 오프셋이 계획보다 미세하게 많다(`trade.seats` 파티션 0 +66 등 21사유). ② drain 창 신선도 초과. ③ 브론즈 주문 정확성 차이. **ST-T17 통과를 주장하지 않는다.**
- **원자료**: 이 폴더에는 `run.json`·`report.json`·`verify.json`·`freshness.jsonl`·`bench.json`·`infra.json`·`admin-calls.ndjson`을 보존했다. 사람이 읽는 `report.md`는 표 사이 빈 줄이 없어 문서 점검 표 규칙에 걸리므로 `.cache/f048/2026-12-11-f048-s4-r1/report.md` 원본에만 둔다. 상세 해석은 `docs/review/measurements/F-04-8.md` §12.

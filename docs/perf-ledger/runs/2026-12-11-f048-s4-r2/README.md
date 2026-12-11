# F-04-8 S4 실행 `2026-12-11-f048-s4-r2`

- **때·무대**: 2026-12-11 09:39:54~10:16:36 KST. Windows PC 한 대(Docker 29.8.1, CPU 32논리, RAM 31.7GB), Kafka 1대·ClickHouse 1대·호스트 Node 작업자. 다른 kind·컨테이너·부하 없음. `docker` 잠금(`lane-measure-f08`). r1이 무효라 계획의 "무효면 1회 더" 규칙으로 같은 조건에서 한 번 더 쟀다.
- **명령**: `node loadtest/analytics/run.mjs hot --hot-rate 4500 --duration 1800 --background-events 11 --partitions 12 --workers 2 --run-id 2026-12-11-f048-s4-r2 --out .cache/f048/2026-12-11-f048-s4-r2`.
- **결과**: 하네스 판정 **invalid**. 입력 17,010,000건, 발생기 실패 0, 누락률 0%. 인기 회차 조건은 계획과 정확히 맞았다(`hotCondition.valid: true`).
  - 핫 파티션 밀림 p95 **381,878.8ms(약 381.9초)**, 밀린 건수 p95 907,054.
  - 관제 신선도 p95 5,434ms(1분 창 33개 가운데 9개가 5,758~8,584ms), 브론즈 신선도 p95 83,706ms.
  - 관제 소비자 밀림 290,420건이 남아 따라잡기 실패.
  - 정확성 차이: 관제 판매 좌석 11,051,580(기대 11,340,000, -288,420, 핫 회차 5,111,580 대 5,400,000).
  - 호스트 CPU p95 55.9%, ClickHouse CPU p95 199.3%, 조회 p95 45.7ms.
- **판정**: 30분 동안 관제 소비자가 핫 파티션을 따라가지 못해 **무효**다. r1과 달리 조건 불일치가 아니므로 "핫 입력 9,450건/초를 30분 유지하면 이 PC의 관제 소비가 따라오지 못한다"는 제품 신호로 읽는다. **ST-T17 통과·미달을 단정하지 않는다.**
- **원자료**: 이 폴더에는 `run.json`·`report.json`·`verify.json`·`freshness.jsonl`·`bench.json`·`infra.json`·`admin-calls.ndjson`을 보존했다. 사람이 읽는 `report.md`는 표 사이 빈 줄이 없어 문서 점검 표 규칙에 걸리므로 `.cache/f048/2026-12-11-f048-s4-r2/report.md` 원본에만 둔다. 상세 해석은 `docs/review/measurements/F-04-8.md` §12.

-- peaket:no-transaction
-- 스캔 ID만의 유일 색인을 지운다(ADR-0588). 파티션 표의 유일 색인은 나누는 칸(event_id)을 담아야 해서 달 파티션에는 둘 수 없고, DEFAULT에만 남기면 규칙이 둘이 된다.
-- 같은 스캔은 늘 같은 회차로 올라오므로(기록에 회차가 적혀 있다) 기본 키 (event_id, id)가 다시 올리기를 막는다.
DROP INDEX CONCURRENTLY IF EXISTS scan_event_id_key;

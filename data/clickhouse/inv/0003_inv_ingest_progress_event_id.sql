-- 기존 inv.inv_ingest_progress에 event_id를 더하고 정렬 키를 (topic, partition, event_id)로 바꾼다(F-04-10 ADR-0397).
-- 0001은 새 클러스터용 모양이고, 이 파일은 이미 표가 있는 클러스터를 같은 모양으로 올린다.
-- 새 칸은 DEFAULT 없이 더해야 ClickHouse 24.12가 정렬 키 식에 쓸 수 있다(기존 행은 빈 문자열로 읽힌다).
ALTER TABLE inv.inv_ingest_progress ON CLUSTER '{cluster}'
  ADD COLUMN IF NOT EXISTS event_id String,
  MODIFY ORDER BY (topic, partition, event_id);

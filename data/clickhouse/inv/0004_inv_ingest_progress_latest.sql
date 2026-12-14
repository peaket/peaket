-- 적재 진행 표가 병합 뒤에도 가장 늦은 행을 남기게 하고, 읽은 데까지의 시각 read_to를 더한다(FIX-inv-progress-2026-12-14, ADR-0464).
-- 0001은 새 클러스터용 모양이고, 이 파일은 이미 표가 있는 클러스터를 같은 모양으로 올린다. 이전 실행기가 매번 다시 돌리므로 다시 돌려도 같다.
-- 3471292800000은 2080-01-01의 밀리초다. 새 식의 값은 옛 식으로 만든 어떤 값보다도 커서, 옛 행이 남아 있어도 새 행이 이긴다.
-- 옛 행의 read_to는 1970년으로 읽힌다(아직 못 읽은 것으로 본다). 이 파일을 먼저 돌리고 inv-ingest, inv-forensics 차례로 배포한다.
ALTER TABLE inv.inv_ingest_progress ON CLUSTER '{cluster}'
  ADD COLUMN IF NOT EXISTS read_to DateTime64(3) DEFAULT toDateTime64(0, 3) AFTER ingested_at,
  MODIFY COLUMN ingest_rank DEFAULT bitNot(toUInt64(3471292800000 - toUnixTimestamp64Milli(ingested_at)));

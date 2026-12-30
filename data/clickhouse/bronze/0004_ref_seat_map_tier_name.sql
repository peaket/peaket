-- 회차 좌석 배치에 등급 이름을 더한다(docs/features/analytics.md §3.2, ADR-0670). 이 칸 전에 실은 회차는 빈 글이고 읽는 쪽이 등급 코드를 보인다.
ALTER TABLE bronze.brz_ref_seat_map ON CLUSTER '{cluster}' ADD COLUMN IF NOT EXISTS tier_name String DEFAULT '' AFTER tier_id;

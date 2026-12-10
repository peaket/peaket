-- peaket:no-transaction
-- F-07-16 kopis_report의 아직 보내지 못한 날 부분 인덱스(ADR-0433 결정 6 연속 실패 일수, docs/data.md kopis_report, R-T16).
-- 정비 일이 깨어날 때마다 DrizzleKopisReportStore.unsentDatesThrough가 status <> 'SENT' and report_date <= 기준일을 최근 날부터 읽는다(아래 한도 없음).
-- 보낸 줄이 대부분이라 보내지 못한 줄만 담는 부분 인덱스다. 표는 0076이 만들고, 인덱스는 트랜잭션 밖에서 CONCURRENTLY로 만든다
-- (docs/devops.md §7.2 '트랜잭션 밖 단계'·§7.3 Squawk require-concurrent-index-creation). IF NOT EXISTS라 다시 돌려도 같은 결과다.
-- 다만 CONCURRENTLY가 도중에 실패해 INVALID 인덱스가 남으면 IF NOT EXISTS가 그것을 건너뛰므로, 그때는 DROP INDEX CONCURRENTLY로 지운 뒤 다시 돌린다.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "kopis_report_unsent_idx" ON "kopis_report" USING btree ("report_date") WHERE "kopis_report"."status" <> 'SENT';

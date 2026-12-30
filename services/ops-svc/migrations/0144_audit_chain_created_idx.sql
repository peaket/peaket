-- peaket:no-transaction
-- 감사 원장을 기간으로 거꾸로 읽는 인덱스(ADR-0679). 늘 쓰는 표라 쓰기를 막지 않게 트랜잭션 밖에서 만든다.
-- 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다(docs/devops.md §7.2).
DROP INDEX CONCURRENTLY IF EXISTS audit_chain_created_idx;
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS audit_chain_created_idx ON audit_chain (created_at, seq);

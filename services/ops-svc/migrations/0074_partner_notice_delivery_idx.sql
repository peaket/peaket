-- peaket:no-transaction
-- 0073이 NOT VALID로 더한 전달 상태 검사를 옛 줄까지 검증한다. 훑는 동안 공지 넣기를 막지 않는다(SHARE UPDATE EXCLUSIVE).
ALTER TABLE partner_notice VALIDATE CONSTRAINT partner_notice_delivery_status_check;
--> statement-breakpoint
-- 넘기지 못한 공지만 받치는 부분 인덱스(ADR-0518 결정 1). 잡기 차례는 다음 볼 시각(빈 값 먼저) → 보낸 시각이다.
-- 끊겨 INVALID 인덱스가 남은 채 다시 돌면 IF NOT EXISTS가 그것을 건너뛰므로 먼저 지운다(docs/devops.md §7.2).
DROP INDEX CONCURRENTLY IF EXISTS partner_notice_delivery_due_idx;
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS partner_notice_delivery_due_idx ON partner_notice (delivery_next_at NULLS FIRST, sent_at) WHERE delivery_status = 'PENDING';

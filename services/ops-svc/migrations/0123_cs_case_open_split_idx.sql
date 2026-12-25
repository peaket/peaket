-- peaket:no-transaction
-- 공제 차액(DEDUCTION_GAP)을 뺀 열린 건 유일 인덱스(소유자 결정 D25-8 라6, docs/features/transfer-refund.md §5, R-T38 ④). 쓰기를 막지 않게 트랜잭션 밖에서 만든다(docs/devops.md §7.2).
-- 조건은 0117 함수와 앱의 ON CONFLICT와 같다. 옛 인덱스(cs_case_open_key)보다 좁아 겹친 행 때문에 실패하지 않는다.
-- 만들다 끊기면 쓸 수 없는(INVALID) 인덱스가 남고 IF NOT EXISTS가 그것을 건너뛴다. 실행기는 성공한 파일만 적으므로, 앞 문장은 끊긴 뒤 다시 돌 때만 무언가를 지운다.
DROP INDEX CONCURRENTLY IF EXISTS cs_case_open_split_key;
--> statement-breakpoint
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS cs_case_open_split_key ON cs_case (kind, target_ref)
  WHERE status <> 'RESOLVED' AND kind <> 'SETTLEMENT_ADJUSTMENT_SUGGESTED' AND category <> 'DEDUCTION_GAP';

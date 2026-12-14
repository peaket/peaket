-- 옛 지급 승인 표(payout_approval)와 공용 승인 표의 대조(F-06-3-s2b2, ADR-0465, RB-24 '지급 승인 옛 표 삭제').
-- 읽기만 한다. 다른 행마다 승인 ID와 갈래를 준다. 0행이면 두 표가 같다.
--   SHARED_MISSING 공용 승인 행이 없거나 지급 종류가 아님, OLD_MISSING 옛 표에 없음, DETAIL_MISSING 지급 고유 값 행이 없음,
--   VALUE 열아홉 칸이나 target_ref 가운데 하나라도 다름, VOTE_MISSING 승인으로 넘어간 행인데 그 승인자의 투표가 없음(따로 센다)
-- 앞의 네 갈래는 승인마다 처음 맞는 하나만 준다.
WITH ids AS (
  SELECT id FROM payout_approval
  UNION SELECT id FROM approval_request WHERE kind = 'PAYOUT_BATCH'
  UNION SELECT approval_id FROM payout_batch_approval
), rows_differ AS (
  SELECT ids.id AS approval_id,
         CASE
           WHEN r.id IS NULL THEN 'SHARED_MISSING'
           WHEN o.id IS NULL THEN 'OLD_MISSING'
           WHEN d.approval_id IS NULL THEN 'DETAIL_MISSING'
           WHEN r.target_ref IS DISTINCT FROM o.batch_id::text
             OR (d.batch_id, d.pg, d.pg_store, d.payout_date, r.amount, d.statement_count, r.status, r.requested_by, r.requester_role,
                 r.approver_id, r.reason_text, d.failure, r.created_at, r.updated_at, d.approved_at, d.executed_at, r.version, d.payee_digest)
                IS DISTINCT FROM
                (o.batch_id, o.pg, o.pg_store, o.payout_date, o.amount, o.statement_count, o.status, o.requester_id, o.requester_role,
                 o.approver_id, o.reason_text, o.failure, o.created_at, o.updated_at, o.approved_at, o.executed_at, o.version, o.payee_digest)
             THEN 'VALUE'
         END AS difference
    FROM ids
    LEFT JOIN payout_approval o ON o.id = ids.id
    LEFT JOIN approval_request r ON r.id = ids.id AND r.kind = 'PAYOUT_BATCH'
    LEFT JOIN payout_batch_approval d ON d.approval_id = ids.id
)
SELECT approval_id, difference FROM rows_differ WHERE difference IS NOT NULL
UNION ALL
SELECT o.id, 'VOTE_MISSING'
  FROM payout_approval o
 WHERE o.status IN ('APPROVED', 'EXECUTING', 'DONE', 'FAILED')
   AND o.approver_id IS NOT NULL AND o.approved_at IS NOT NULL
   AND NOT EXISTS (SELECT 1 FROM approval_vote v WHERE v.request_id = o.id AND v.approver_id = o.approver_id)
 ORDER BY 1, 2;

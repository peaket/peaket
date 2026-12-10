-- F-06-3-s2b 1단계: 지급 승인을 공용 승인 표(approval_request·approval_vote)로 읽고 쓰되,
-- N-1 호환·되돌리기를 위해 옛 payout_approval은 같은 트랜잭션의 그림자로 계속 쓴다.
-- 지급 고유 값(묶음·결제사·지급일·지문·실패 사유·승인·실행 시각)만 자식 표 payout_batch_approval에 둔다.
-- 정본: docs/features/settlement.md §5.1·§10, docs/data.md approval_request·approval_vote·payout_batch_approval,
-- docs/devops.md §7.1(확장→이전→축소), docs/review/plans/F-06-3-s2b.md §3, ADR-0345.
-- 옛 표는 이름·칸·행을 바꾸지 않는다. 2단계(축소)는 S2b-2다.

-- ── 사전 점검 ─────────────────────────────────────────────────────────────
-- 잘못된 옛 행이 있으면 조용히 건너뛰지 않고 P0001로 멈춘다. 파일 전체가 한 트랜잭션이라
-- 자식 표·트리거·backfill·적용 기록이 모두 되돌아가고 N-1 앱은 그대로 돈다.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM payout_approval
    WHERE approver_id IS NOT NULL AND approver_id = requester_id
  ) THEN
    RAISE EXCEPTION 'payout_approval 사전 점검 실패: approver_id가 requester_id와 같은 행이 있다. 요청자 본인 승인은 공용 approval_vote의 CHECK(approver_id <> requester_id)를 깬다';
  END IF;
  IF EXISTS (
    SELECT 1 FROM payout_approval
    WHERE status IN ('PENDING_APPROVAL', 'APPROVED', 'EXECUTING')
    GROUP BY batch_id
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'payout_approval 사전 점검 실패: 같은 batch_id에 활성 승인(PENDING_APPROVAL·APPROVED·EXECUTING)이 둘 이상이다';
  END IF;
  IF EXISTS (
    SELECT 1
      FROM payout_approval p
      JOIN approval_request r ON r.id = p.id
     WHERE r.kind <> 'PAYOUT_BATCH'
  ) THEN
    RAISE EXCEPTION 'payout_approval 사전 점검 실패: 같은 ID의 approval_request가 다른 kind다. 지급 미러가 다른 승인 종류를 덮지 않는다';
  END IF;
  IF EXISTS (
    SELECT 1 FROM payout_approval
    WHERE status NOT IN ('PENDING_APPROVAL', 'APPROVED', 'REJECTED', 'EXECUTING', 'DONE', 'FAILED', 'EXPIRED')
  ) THEN
    RAISE EXCEPTION 'payout_approval 사전 점검 실패: 공용 approval_request CHECK에 없는 status가 있다';
  END IF;
END $$;

-- ── 지급 고유 값 자식 표 ──────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS payout_batch_approval (
  approval_id uuid PRIMARY KEY REFERENCES approval_request (id),
  batch_id uuid NOT NULL,
  pg text NOT NULL,
  pg_store text NOT NULL,
  payout_date date NOT NULL,
  statement_count integer NOT NULL,
  payee_digest text,
  failure text,
  approved_at timestamp with time zone,
  executed_at timestamp with time zone,
  CONSTRAINT payout_batch_approval_pg_check CHECK (pg IN ('TOSS', 'PORTONE')),
  CONSTRAINT payout_batch_approval_pg_store_check CHECK (pg_store IN ('STANDARD', 'ESCROW')),
  CONSTRAINT payout_batch_approval_statement_count_check CHECK (statement_count >= 0),
  CONSTRAINT payout_batch_approval_payee_digest_check CHECK (payee_digest IS NULL OR payee_digest ~ '^[0-9a-f]{64}$')
);
CREATE INDEX IF NOT EXISTS payout_batch_approval_batch_idx ON payout_batch_approval (batch_id);
-- 지급 목록·15시 만료가 status로 좁혀 읽는다. 새 표/기존 표 모두 작아 트랜잭션 안 색인으로 만든다.
CREATE INDEX IF NOT EXISTS approval_request_payout_idx ON approval_request (status, created_at) WHERE kind = 'PAYOUT_BATCH';

-- 지급일 전 영업일 15:00 KST(주말만 뺀다). 앱의 approvalDueAt과 같은 값이고, 값은 이 함수 하나에만 둔다.
CREATE OR REPLACE FUNCTION ops_payout_approval_due_at(payout_date date) RETURNS timestamp with time zone
LANGUAGE sql IMMUTABLE AS $$
  SELECT (((CASE
    WHEN EXTRACT(ISODOW FROM payout_date) = 1 THEN payout_date - 3
    WHEN EXTRACT(ISODOW FROM payout_date) = 7 THEN payout_date - 2
    ELSE payout_date - 1
  END)::date + time '15:00') AT TIME ZONE 'Asia/Seoul')
$$;

-- ── 옛 표 → 공용 표 미러 ──────────────────────────────────────────────────
-- N-1 파드와 되돌리기 창의 쓰기를 공용 표로 따라잡는다. 새 코드는 옛 표에 먼저 쓰고
-- 이 트리거가 같은 트랜잭션에서 공용 표를 같은 판으로 맞춘 뒤 공용 전용 칸을 확정한다.
CREATE OR REPLACE FUNCTION payout_approval_mirror() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- 같은 ID의 다른 승인 종류가 있으면 덮지 않는다.
    IF EXISTS (SELECT 1 FROM approval_request WHERE id = NEW.id AND kind <> 'PAYOUT_BATCH') THEN
      RAISE EXCEPTION 'payout_approval 미러 ID가 다른 승인 종류와 겹친다: %', NEW.id USING ERRCODE = '23505';
    END IF;
    INSERT INTO approval_request (
      id, kind, target_ref, amount, reason_code, reason_text, requested_by, requester_role,
      required_approvals, status, close_reason, due_at, approver_id, created_at, updated_at, version
    ) VALUES (
      NEW.id, 'PAYOUT_BATCH', NEW.batch_id::text, NEW.amount, 'PAYOUT_BATCH', NEW.reason_text,
      NEW.requester_id, NEW.requester_role, 2, NEW.status,
      CASE WHEN NEW.status IN ('FAILED', 'EXPIRED') THEN NEW.failure ELSE NULL END,
      ops_payout_approval_due_at(NEW.payout_date), NEW.approver_id,
      NEW.created_at, NEW.updated_at, NEW.version
    )
    ON CONFLICT (id) DO UPDATE SET
      target_ref = EXCLUDED.target_ref, amount = EXCLUDED.amount, reason_code = EXCLUDED.reason_code,
      reason_text = EXCLUDED.reason_text, requested_by = EXCLUDED.requested_by,
      requester_role = EXCLUDED.requester_role, required_approvals = EXCLUDED.required_approvals,
      status = EXCLUDED.status, close_reason = EXCLUDED.close_reason, due_at = EXCLUDED.due_at,
      approver_id = EXCLUDED.approver_id, updated_at = EXCLUDED.updated_at, version = EXCLUDED.version
    WHERE approval_request.kind = 'PAYOUT_BATCH';
    IF NOT FOUND THEN
      RAISE EXCEPTION 'payout_approval 미러 ID가 다른 승인 종류와 겹친다: %', NEW.id USING ERRCODE = '23505';
    END IF;

    INSERT INTO payout_batch_approval (
      approval_id, batch_id, pg, pg_store, payout_date, statement_count, payee_digest,
      failure, approved_at, executed_at
    ) VALUES (
      NEW.id, NEW.batch_id, NEW.pg, NEW.pg_store, NEW.payout_date, NEW.statement_count,
      NEW.payee_digest, NEW.failure, NEW.approved_at, NEW.executed_at
    )
    ON CONFLICT (approval_id) DO UPDATE SET
      pg = EXCLUDED.pg, pg_store = EXCLUDED.pg_store, payout_date = EXCLUDED.payout_date,
      statement_count = EXCLUDED.statement_count, payee_digest = EXCLUDED.payee_digest,
      failure = EXCLUDED.failure, approved_at = EXCLUDED.approved_at, executed_at = EXCLUDED.executed_at;
    RETURN NEW;
  END IF;

  -- 옛 표의 version CAS가 이미 이겼다. 공용 표가 그 직전 판이어야 한다. 아니면 조용히 덮지 않고 되돌린다.
  UPDATE approval_request
     SET status = NEW.status,
         close_reason = CASE WHEN NEW.status IN ('FAILED', 'EXPIRED') THEN NEW.failure ELSE NULL END,
         approver_id = NEW.approver_id,
         updated_at = NEW.updated_at,
         version = NEW.version
   WHERE id = NEW.id AND kind = 'PAYOUT_BATCH' AND version = NEW.version - 1;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'payout_approval 미러 판이 맞지 않는다: %', NEW.id USING ERRCODE = '40001';
  END IF;

  UPDATE payout_batch_approval
     SET pg = NEW.pg, pg_store = NEW.pg_store, payout_date = NEW.payout_date,
         statement_count = NEW.statement_count, payee_digest = NEW.payee_digest,
         failure = NEW.failure, approved_at = NEW.approved_at, executed_at = NEW.executed_at
   WHERE approval_id = NEW.id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'payout_approval 미러 상세가 없다: %', NEW.id USING ERRCODE = '40001';
  END IF;

  -- 승인으로 넘어간 때만 투표를 넣는다. 반려·만료·실패, 그리고 실패 뒤 반려는 투표가 아니다.
  IF OLD.status IN ('PENDING_APPROVAL', 'FAILED') AND NEW.status = 'EXECUTING'
     AND NEW.approver_id IS NOT NULL AND NEW.approved_at IS NOT NULL THEN
    INSERT INTO approval_vote (request_id, approver_id, requester_id, approved_at, reason)
    VALUES (NEW.id, NEW.approver_id, NEW.requester_id, NEW.approved_at, NULL)
    ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS payout_approval_mirror_trg ON payout_approval;
CREATE TRIGGER payout_approval_mirror_trg
AFTER INSERT OR UPDATE ON payout_approval
FOR EACH ROW EXECUTE FUNCTION payout_approval_mirror();

-- ── 기존 행 backfill ──────────────────────────────────────────────────────
-- 트리거를 먼저 만들어 옛 표를 잠근 뒤 같은 트랜잭션에서 읽으므로 그 사이 N-1 쓰기가 빠지지 않는다.
INSERT INTO approval_request (
  id, kind, target_ref, amount, reason_code, reason_text, requested_by, requester_role,
  required_approvals, status, close_reason, due_at, approver_id, created_at, updated_at, version
)
SELECT id, 'PAYOUT_BATCH', batch_id::text, amount, 'PAYOUT_BATCH', reason_text,
       requester_id, requester_role, 2, status,
       CASE WHEN status IN ('FAILED', 'EXPIRED') THEN failure ELSE NULL END,
       ops_payout_approval_due_at(payout_date), approver_id, created_at, updated_at, version
  FROM payout_approval
ON CONFLICT (id) DO NOTHING;

INSERT INTO payout_batch_approval (
  approval_id, batch_id, pg, pg_store, payout_date, statement_count, payee_digest,
  failure, approved_at, executed_at
)
SELECT id, batch_id, pg, pg_store, payout_date, statement_count, payee_digest,
       failure, approved_at, executed_at
  FROM payout_approval
ON CONFLICT (approval_id) DO NOTHING;

-- 승인임이 확실한 상태에만 투표를 넣는다. REJECTED는 옛 표의 approver_id가 반려자로 덮여 있어
-- 승인자로 넣으면 거짓이 된다(옛 행의 원 승인자는 복원할 수 없다, 계획 §3.4).
INSERT INTO approval_vote (request_id, approver_id, requester_id, approved_at, reason)
SELECT id, approver_id, requester_id, approved_at, NULL
  FROM payout_approval
 WHERE status IN ('EXECUTING', 'DONE', 'FAILED', 'APPROVED')
   AND approver_id IS NOT NULL AND approved_at IS NOT NULL
ON CONFLICT DO NOTHING;

-- ── 뒤 점검 ───────────────────────────────────────────────────────────────
-- 옛 행 수 = 공용 PAYOUT_BATCH 수 = 자식 표 수, 투표 수 = 승인 상태 옛 행 수여야 한다.
DO $$
DECLARE
  legacy_count bigint;
  request_count bigint;
  detail_count bigint;
  vote_count bigint;
  expected_votes bigint;
BEGIN
  SELECT count(*) INTO legacy_count FROM payout_approval;
  SELECT count(*) INTO request_count FROM approval_request WHERE kind = 'PAYOUT_BATCH';
  SELECT count(*) INTO detail_count FROM payout_batch_approval;
  IF legacy_count <> request_count OR legacy_count <> detail_count THEN
    RAISE EXCEPTION 'payout_approval backfill 수가 맞지 않는다: 옛 표 %, 공용 승인 %, 자식 표 %', legacy_count, request_count, detail_count;
  END IF;

  SELECT count(*) INTO vote_count
    FROM approval_vote v
    JOIN approval_request r ON r.id = v.request_id
   WHERE r.kind = 'PAYOUT_BATCH';
  SELECT count(*) INTO expected_votes
    FROM payout_approval
   WHERE status IN ('EXECUTING', 'DONE', 'FAILED', 'APPROVED')
     AND approver_id IS NOT NULL AND approved_at IS NOT NULL;
  IF vote_count <> expected_votes THEN
    RAISE EXCEPTION 'payout_approval 투표 backfill 수가 맞지 않는다: 투표 %, 기대 %', vote_count, expected_votes;
  END IF;
END $$;

GRANT SELECT, INSERT, UPDATE ON payout_batch_approval TO ops_app;
GRANT EXECUTE ON FUNCTION ops_payout_approval_due_at(date) TO ops_app;
GRANT EXECUTE ON FUNCTION payout_approval_mirror() TO ops_app;

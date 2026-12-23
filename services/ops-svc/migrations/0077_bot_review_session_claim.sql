-- BOT-080: 표본 검토의 세션 단위 선점과 보낸 라벨의 의도 기록(FR-049, ADR-0529).
-- 두 배치(PASSED_SAMPLE·HUMAN_BASELINE)에 같은 세션이 함께 들 수 있어, 표본이 아니라 세션(회차 × 판정 사건 키)마다 한 줄로 잠근다.
-- 줄은 판정하는 동안에만 있다. 판정 행을 쓰는 트랜잭션이 함께 지운다.
-- verdict부터 request_hash까지는 ApplyLabel을 부르기 전에 적는 의도다. 결과를 모르고 끝나면 남아, 다음 요청이 같은 건 ID·라벨로 이어 보낸다.
-- 0020의 bot_review_sample.judgement_claim·judgement_claim_expires_at은 이제 쓰지 않는다. 옛 판 파드가 읽으므로 칸은 남긴다.
CREATE TABLE IF NOT EXISTS bot_review_session_claim (
  event_id uuid NOT NULL,
  verdict_event_key uuid NOT NULL,
  -- 의도가 있으면 그 라벨의 건 ID(source_ref)다. 표본이 지워지면(보존 끝) 함께 지운다
  sample_id uuid NOT NULL REFERENCES bot_review_sample (id) ON DELETE CASCADE,
  claim_id uuid,
  claim_expires_at timestamp with time zone,
  verdict text,
  evidence_kinds text[],
  -- 이어 끝낼 때 처음 검토자의 처리자 증명과 멱등 기록에 쓴다. idempotency_record와 같은 값이고 판정이 끝나면 지워진다
  account_ref text,
  idempotency_key uuid,
  request_hash bytea,
  PRIMARY KEY (event_id, verdict_event_key),
  CONSTRAINT bot_review_session_claim_pair_check CHECK ((claim_id IS NULL) = (claim_expires_at IS NULL)),
  CONSTRAINT bot_review_session_claim_verdict_check CHECK (verdict IN ('HUMAN', 'BOT')),
  CONSTRAINT bot_review_session_claim_intent_check CHECK (num_nonnulls(verdict, evidence_kinds, account_ref, idempotency_key, request_hash) IN (0, 5)),
  -- 선점도 의도도 없는 줄은 남기지 않는다
  CONSTRAINT bot_review_session_claim_used_check CHECK (claim_id IS NOT NULL OR verdict IS NOT NULL)
);
--> statement-breakpoint
-- 표본을 지울 때의 연쇄 삭제가 이 색인을 탄다
CREATE INDEX IF NOT EXISTS bot_review_session_claim_sample_idx ON bot_review_session_claim (sample_id);
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON bot_review_session_claim TO ops_app;

-- 분석 도우미의 대화, 질문과 답, 고정한 차트, 설정(ADR-0669·0714·0715, docs/features/analytics.md §8.6.9, F-04-29).
CREATE TABLE IF NOT EXISTS analysis_conversation (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  last_asked_at timestamptz NOT NULL
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS analysis_conversation_owner_idx ON analysis_conversation (owner_id, last_asked_at DESC);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS analysis_conversation_last_asked_idx ON analysis_conversation (last_asked_at);
--> statement-breakpoint
-- 질문 글은 개인정보 모양을 가린 것이고, 결과 표는 집계라 사람 단위 줄이 없다. 물은 날에서 90일 뒤 지운다
CREATE TABLE IF NOT EXISTS analysis_question (
  id uuid PRIMARY KEY,
  conversation_id uuid NOT NULL REFERENCES analysis_conversation (id) ON DELETE CASCADE,
  asked_by uuid NOT NULL,
  asked_at timestamptz NOT NULL,
  event_id uuid NOT NULL,
  question_text text NOT NULL,
  status text NOT NULL,
  step text,
  is_pilot boolean NOT NULL,
  ai_version text NOT NULL,
  route text,
  calculation jsonb,
  answer jsonb,
  ask_back jsonb,
  cannot_answer jsonb,
  run_notes jsonb,
  router_cost_micros integer DEFAULT 0 NOT NULL,
  sql_cost_micros integer DEFAULT 0 NOT NULL,
  feedback text,
  expected_answer text,
  expected_at timestamptz,
  expected_by uuid,
  verdict text,
  verdict_at timestamptz,
  verdict_by uuid,
  finished_at timestamptz,
  CONSTRAINT analysis_question_text_check CHECK (char_length(question_text) BETWEEN 1 AND 600),
  CONSTRAINT analysis_question_status_check CHECK (status IN ('RUNNING', 'ANSWERED', 'ASK_BACK', 'CANNOT_ANSWER', 'UNAVAILABLE', 'FAILED', 'CANCELLED')),
  CONSTRAINT analysis_question_finished_check CHECK ((status = 'RUNNING') = (finished_at IS NULL)),
  CONSTRAINT analysis_question_answer_check CHECK ((status = 'ANSWERED') = (answer IS NOT NULL) AND (status = 'ANSWERED') = (route IS NOT NULL)),
  CONSTRAINT analysis_question_route_check CHECK (route IN ('METRIC', 'SQL')),
  CONSTRAINT analysis_question_feedback_check CHECK (feedback IN ('GOOD', 'BAD')),
  CONSTRAINT analysis_question_expected_check CHECK ((expected_answer IS NULL) = (expected_at IS NULL) AND (expected_answer IS NULL) = (expected_by IS NULL)),
  CONSTRAINT analysis_question_verdict_check CHECK (verdict IN ('CORRECT', 'WRONG', 'UNKNOWN') AND (verdict IS NULL) = (verdict_at IS NULL) AND (verdict IS NULL) = (verdict_by IS NULL)),
  -- 정답을 먼저 적은 답만 맞고 틀림을 정한다
  CONSTRAINT analysis_question_expected_first_check CHECK (verdict IS NULL OR verdict = 'UNKNOWN' OR (expected_at IS NOT NULL AND expected_at <= verdict_at)),
  CONSTRAINT analysis_question_cost_check CHECK (router_cost_micros >= 0 AND sql_cost_micros >= 0)
);
--> statement-breakpoint
-- 계정마다 도는 질문은 하나다
CREATE UNIQUE INDEX IF NOT EXISTS analysis_question_running_uq ON analysis_question (asked_by) WHERE status = 'RUNNING';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS analysis_question_conversation_idx ON analysis_question (conversation_id, asked_at DESC, id DESC);
--> statement-breakpoint
-- 계정마다 하루 횟수를 센다
CREATE INDEX IF NOT EXISTS analysis_question_asker_idx ON analysis_question (asked_by, asked_at);
--> statement-breakpoint
-- 한 달 사용료를 더하고 90일이 지난 것을 지운다
CREATE INDEX IF NOT EXISTS analysis_question_asked_idx ON analysis_question (asked_at);
--> statement-breakpoint
-- 확인할 답과 확인한 답
CREATE INDEX IF NOT EXISTS analysis_question_review_idx ON analysis_question (asked_at DESC, id DESC) WHERE route = 'SQL';
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS analysis_question_verdict_idx ON analysis_question (ai_version, verdict_at DESC) WHERE verdict IN ('CORRECT', 'WRONG');
--> statement-breakpoint
-- 고정한 차트는 계산하는 방법과 그림만 담는다. 결론과 설명은 다른 회차에서 틀릴 수 있어 담지 않는다
CREATE TABLE IF NOT EXISTS analysis_pin (
  id uuid PRIMARY KEY,
  owner_id uuid NOT NULL,
  title text NOT NULL,
  calculation jsonb NOT NULL,
  block jsonb NOT NULL,
  needs_check boolean NOT NULL,
  created_at timestamptz NOT NULL,
  CONSTRAINT analysis_pin_title_check CHECK (char_length(title) BETWEEN 1 AND 40)
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS analysis_pin_owner_idx ON analysis_pin (owner_id, created_at DESC);
--> statement-breakpoint
-- 켜고 끄기, 시범 대상, 확인 담당자, 정답 질문의 결과. 한 줄뿐이고 처음에는 꺼져 있다
CREATE TABLE IF NOT EXISTS analysis_setting (
  id integer PRIMARY KEY,
  version integer NOT NULL,
  enabled boolean NOT NULL,
  sql_mode text NOT NULL,
  stopped_reason text,
  pilot_members uuid[] DEFAULT '{}'::uuid[] NOT NULL,
  reviewers uuid[] DEFAULT '{}'::uuid[] NOT NULL,
  evaluation jsonb,
  changed_at timestamptz,
  CONSTRAINT analysis_setting_single_check CHECK (id = 1),
  CONSTRAINT analysis_setting_mode_check CHECK (sql_mode IN ('OFF', 'PILOT', 'GENERAL')),
  CONSTRAINT analysis_setting_stopped_check CHECK (stopped_reason IS NULL OR (stopped_reason = 'WRONG_ANSWERS' AND sql_mode = 'OFF'))
);
--> statement-breakpoint
INSERT INTO analysis_setting (id, version, enabled, sql_mode) VALUES (1, 1, false, 'OFF') ON CONFLICT (id) DO NOTHING;
--> statement-breakpoint
-- 0015의 기본 권한을 되돌리고 필요한 것만 준다. 질문을 지우는 것은 90일이 지났을 때뿐이라 릴레이의 정비 역할이 한다
REVOKE ALL ON analysis_conversation, analysis_question, analysis_pin, analysis_setting FROM ops_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (last_asked_at) ON analysis_conversation TO ops_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (status, step, route, calculation, answer, ask_back, cannot_answer, run_notes, router_cost_micros, sql_cost_micros, feedback, expected_answer, expected_at, expected_by, verdict, verdict_at, verdict_by, finished_at) ON analysis_question TO ops_app;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON analysis_pin TO ops_app;
--> statement-breakpoint
GRANT SELECT, UPDATE (version, enabled, sql_mode, stopped_reason, pilot_members, reviewers, evaluation, changed_at) ON analysis_setting TO ops_app;
--> statement-breakpoint
GRANT SELECT (id, last_asked_at), DELETE ON analysis_conversation TO ops_maintenance;
--> statement-breakpoint
GRANT SELECT (id, conversation_id, asked_at), DELETE ON analysis_question TO ops_maintenance;

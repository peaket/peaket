-- LCH-090 잔여 ③(ADR-0416): 수요 예측 줄 demand_forecast(docs/data.md demand_forecast, ADR-0078 결정 1).
-- 계산 자리는 정본대로 ops-svc다. 계기 SALE_REVIEW(화면 조회)·DAILY(매일 09:00 KST)·T_MINUS_30(오픈 30분 전) 줄을 쌓는다.
-- T_MINUS_30 줄이 오픈 30분 전 구독 수의 원본이다(오픈 알림 신청은 오픈 뒤 지워진다, notify §2). 회차당 한 줄만 둔다.
-- event_id는 core 논리 DB라 외래키가 없다. 구독 수는 core가 넘긴 회차별 수이고 계정은 두지 않는다.
CREATE TABLE IF NOT EXISTS demand_forecast (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL,
  computed_at timestamptz NOT NULL,
  trigger text NOT NULL CHECK (trigger IN ('SALE_REVIEW', 'DAILY', 'T_MINUS_30')),
  subscribers integer NOT NULL CHECK (subscribers >= 0),
  ratio_median numeric NOT NULL CHECK (ratio_median >= 0),
  ratio_upper numeric NOT NULL CHECK (ratio_upper >= ratio_median),
  sample_count integer NOT NULL CHECK (sample_count >= 0),
  expected_median integer NOT NULL CHECK (expected_median >= 0),
  expected_upper integer NOT NULL CHECK (expected_upper >= expected_median),
  suggested_scale text NOT NULL CHECK (suggested_scale IN ('LARGE', 'MEDIUM', 'SMALL'))
);
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS demand_forecast_event_idx ON demand_forecast (event_id, computed_at DESC);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS demand_forecast_t_minus_30_uq ON demand_forecast (event_id) WHERE trigger = 'T_MINUS_30';
--> statement-breakpoint
-- 줄은 쌓기만 한다(T-30분 예측을 덮어쓰지 않는다, ADR-0078 '사후 대조'). 기본 권한(0015)이 준 UPDATE·DELETE를 거둔다
GRANT SELECT, INSERT ON demand_forecast TO ops_app;
--> statement-breakpoint
REVOKE UPDATE, DELETE ON demand_forecast FROM ops_app;

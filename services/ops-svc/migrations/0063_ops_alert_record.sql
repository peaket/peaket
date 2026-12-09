-- peaket:no-transaction
-- F-01-11-s5(OPS-140, ADR-0145 결정 9): Alertmanager 경보 기록 표 ops_alert_record(docs/data.md ops_alert_record).
-- alert_id는 Alertmanager 경보 지문이다. (alert_id, starts_at) 유일, alert_id마다 FIRING 행 하나(부분 유일 색인).
-- 새 starts_at이 오면 앞 FIRING 행을 RESOLVED로 닫는다(store가 같은 트랜잭션에서 한다). status·severity는 정한 값만 받는다.
-- 알림 트리거: 넣을 때·status나 folded_under가 바뀔 때만 ops_push_event(kind alert)에 한 줄. 본문은 목록 REST(alertBodyOf)와 같은 칸·같은 값이다
-- (0029 트리거와 같은 규칙, docs/data.md ops_push_event, ADR-0100 결정 2).
CREATE TABLE IF NOT EXISTS ops_alert_record (
  id uuid PRIMARY KEY,
  alert_id text NOT NULL,
  status text NOT NULL,
  severity text NOT NULL,
  kind text NOT NULL,
  event_id uuid,
  journey text,
  dependency text,
  title text NOT NULL,
  runbook_url text,
  dashboard_url text,
  explore_url text,
  folded_under text,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz,
  received_at timestamptz NOT NULL,
  CONSTRAINT ops_alert_record_status_check CHECK (status IN ('FIRING', 'RESOLVED')),
  CONSTRAINT ops_alert_record_severity_check CHECK (severity IN ('SEV1', 'SEV2', 'SEV3')),
  CONSTRAINT ops_alert_record_alert_starts_key UNIQUE (alert_id, starts_at)
);
--> statement-breakpoint
-- 지문마다 FIRING 행은 하나다. RESOLVED 행은 여러 개 둘 수 있다. 동시 색인은 표를 잠그지 않는 대신 트랜잭션 밖(no-transaction 파일)에서만 돈다
CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS ops_alert_record_one_firing ON ops_alert_record (alert_id) WHERE status = 'FIRING';
--> statement-breakpoint
-- 목록(F-03-3 GET /v1/ops/alerts)과 '사라진 FIRING 풀기'가 읽는 길
CREATE INDEX CONCURRENTLY IF NOT EXISTS ops_alert_record_event_idx ON ops_alert_record (event_id, starts_at DESC);
--> statement-breakpoint
CREATE INDEX CONCURRENTLY IF NOT EXISTS ops_alert_record_status_idx ON ops_alert_record (status, ends_at DESC, starts_at DESC);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION ops_push_alert_record_event() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_journey text := CASE WHEN NEW.journey IN ('detail', 'queue_entry', 'queue_state', 'hold', 'seat_status', 'payment_accept', 'payment_confirm')
                         THEN NEW.journey END;
BEGIN
  INSERT INTO public.ops_push_event (kind, event_id, roles, body) VALUES (
    'alert',
    NEW.event_id,
    'viewer,operator,commander',
    jsonb_strip_nulls(jsonb_build_object(
      'alertId', NEW.alert_id,
      'status', CASE WHEN NEW.status = 'FIRING' THEN 'firing' ELSE 'resolved' END,
      'startsAt', to_char(NEW.starts_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'endsAt', to_char(NEW.ends_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'severity', NEW.severity,
      'title', NEW.title,
      'kind', CASE WHEN NEW.kind IN ('slo', 'cause', 'invariant', 'control', 'hygiene', 'legal', 'field', 'change', 'security', 'flow') THEN NEW.kind ELSE 'hygiene' END,
      'sourceKind', NEW.kind,
      'eventId', NEW.event_id,
      'journey', v_journey,
      'dependency', NEW.dependency,
      'foldedUnder', NEW.folded_under,
      'runbookUrl', NEW.runbook_url,
      'dashboardUrl', NEW.dashboard_url,
      'exploreUrl', NEW.explore_url
    ))
  );
  RETURN NULL;
END
$$;
REVOKE ALL ON FUNCTION ops_push_alert_record_event() FROM PUBLIC;
--> statement-breakpoint
DROP TRIGGER IF EXISTS ops_alert_record_push_event ON ops_alert_record;
DROP TRIGGER IF EXISTS ops_alert_record_push_event_insert ON ops_alert_record;
DROP TRIGGER IF EXISTS ops_alert_record_push_event_update ON ops_alert_record;
--> statement-breakpoint
-- 합친 트리거는 PostgreSQL이 만들지 못한다: TG_OP는 트리거 함수 안의 변수라 CREATE TRIGGER의 WHEN 식에 없고,
-- INSERT 행에는 OLD가 없다. 그래서 넣을 때는 WHEN 없이 늘, 바꿀 때는 두 칸이 실제로 바뀔 때만 알림 줄을 남긴다
CREATE TRIGGER ops_alert_record_push_event_insert
AFTER INSERT ON ops_alert_record
FOR EACH ROW
EXECUTE FUNCTION ops_push_alert_record_event();
--> statement-breakpoint
CREATE TRIGGER ops_alert_record_push_event_update
AFTER UPDATE OF status, folded_under ON ops_alert_record
FOR EACH ROW
WHEN (OLD.status IS DISTINCT FROM NEW.status OR OLD.folded_under IS DISTINCT FROM NEW.folded_under)
EXECUTE FUNCTION ops_push_alert_record_event();
--> statement-breakpoint
-- 응용은 넣기·풀기·접기만 한다(지우기는 13개월 정비 작업 몫, 다음 묶음). 파트너 역할은 이 표를 못 본다.
GRANT SELECT, INSERT, UPDATE ON ops_alert_record TO ops_app;
REVOKE ALL ON ops_alert_record FROM ops_partner;

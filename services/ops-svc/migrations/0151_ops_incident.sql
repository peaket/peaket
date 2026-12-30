-- 인시던트 선언(POL-022, C-T34, ADR-0704, docs/data.md ops_incident). 선언할 일은 저장하지 않는다: 선언 기준에 든 명령 가운데 이 표에 없는 것이 할 일이다.
-- 명령 하나에 선언 하나다. 포스트모템 초안은 읽을 때마다 명령과 경보에서 만들어 저장하지 않는다.
CREATE TABLE ops_incident (
  id uuid PRIMARY KEY,
  event_id uuid,
  command_id uuid REFERENCES ops_command (id),
  summary text NOT NULL,
  detection_path text NOT NULL,
  occurred_at timestamptz NOT NULL,
  noticed_at timestamptz NOT NULL,
  first_alert_at timestamptz,
  declared_by uuid NOT NULL,
  declared_at timestamptz NOT NULL,
  -- IncidentDeclared 경보를 Alertmanager에 보낸 때. 비어 있으면 보낼 것이 남아 있다
  alert_sent_at timestamptz,
  CONSTRAINT ops_incident_summary_check CHECK (char_length(summary) BETWEEN 1 AND 500),
  CONSTRAINT ops_incident_detection_check CHECK (detection_path IN ('ALERT', 'HUMAN', 'EXTERNAL'))
);
--> statement-breakpoint
CREATE UNIQUE INDEX ops_incident_command_key ON ops_incident (command_id) WHERE command_id IS NOT NULL;
--> statement-breakpoint
CREATE INDEX ops_incident_occurred_idx ON ops_incident (occurred_at DESC, id DESC);
--> statement-breakpoint
CREATE INDEX ops_incident_unsent_idx ON ops_incident (declared_at) WHERE alert_sent_at IS NULL;
--> statement-breakpoint
-- 선언은 고치거나 지우지 않는다. 앱이 바꾸는 칸은 경보를 보낸 때뿐이다(0015의 기본 권한을 되돌리고 칸 단위로 준다)
REVOKE ALL ON ops_incident FROM ops_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE (alert_sent_at) ON ops_incident TO ops_app;

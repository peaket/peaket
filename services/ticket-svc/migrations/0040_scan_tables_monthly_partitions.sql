-- 입장 스캔 기록과 스캐너 변경분을 회차를 만든 달(event_id 범위)로 나눈다(소유자 결정 D25-16, ADR-0588, docs/data.md §2 '파티션 표 규칙').
-- 지금 표를 이름만 바꿔 새 부모의 DEFAULT 파티션으로 붙인다. 행을 옮기지 않아 잃는 행이 없고, 표 크기와 상관없이 바로 끝난다.
-- 맞는 달이 없는 행(미리 만들지 못한 달, UUIDv7이 아닌 회차 ID)은 DEFAULT에 들어가므로 스캔 저장은 파티션이 없다는 까닭으로 실패하지 않는다.
-- 달 파티션은 마이그레이션 직후 훅과 정비 일이 0041의 함수로 만들고, 그 달의 행을 DEFAULT에서 옮긴다.
-- 표 이름과 칸은 그대로라 앞선 판의 앱도 이 표로 돈다. 그래서 되돌리기 하한은 바로 앞 파일이다.
-- peaket:rollback-floor 0031_event_entry_time.sql
ALTER TABLE scan_event RENAME TO scan_event_default;
ALTER INDEX scan_event_pkey RENAME TO scan_event_default_pkey;
ALTER INDEX scan_event_ticket_time_idx RENAME TO scan_event_default_ticket_time_idx;
CREATE TABLE scan_event (LIKE scan_event_default INCLUDING DEFAULTS INCLUDING CONSTRAINTS, PRIMARY KEY (event_id, id)) PARTITION BY RANGE (event_id);
CREATE INDEX scan_event_ticket_time_idx ON scan_event (event_id, ticket_id, scanned_at_device, device_seq);
ALTER TABLE scan_event ATTACH PARTITION scan_event_default DEFAULT;

ALTER TABLE scanner_change RENAME TO scanner_change_default;
ALTER INDEX scanner_change_pkey RENAME TO scanner_change_default_pkey;
ALTER INDEX scanner_change_event_kind_seq_idx RENAME TO scanner_change_default_event_kind_seq_idx;
CREATE TABLE scanner_change (LIKE scanner_change_default INCLUDING DEFAULTS INCLUDING CONSTRAINTS, PRIMARY KEY (event_id, seq)) PARTITION BY RANGE (event_id);
CREATE INDEX scanner_change_event_kind_seq_idx ON scanner_change (event_id, kind, seq DESC);
ALTER TABLE scanner_change ATTACH PARTITION scanner_change_default DEFAULT;

-- 분쟁·수사로 기한이 지나도 지우지 않을 회차의 입장 기록(core retention.record_hold와 같은 사유)
CREATE TABLE entry_record_hold (
  event_id uuid PRIMARY KEY,
  reason text NOT NULL,
  held_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT entry_record_hold_reason_check CHECK (reason IN ('DISPUTE', 'INVESTIGATION'))
);

-- 권한은 실행 끝의 db/roles.sql이 주지만, 그 사이에도 앱이 저장할 수 있게 새 부모의 권한을 같은 트랜잭션에서 준다
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ticket_app') THEN
    GRANT SELECT, INSERT, UPDATE ON scan_event TO "ticket_app";
    GRANT SELECT, INSERT ON scanner_change TO "ticket_app";
  END IF;
  -- 옛 표에 있던 권한은 조각에 남길 까닭이 없다. 부모로만 읽고 쓴다. 앱 역할이 표 주인인 데모에서는 거두지 않는다
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ticket_app') AND NOT pg_has_role('ticket_app', (SELECT relowner FROM pg_class WHERE oid = 'scan_event_default'::regclass), 'USAGE') THEN
    REVOKE ALL ON scan_event_default, scanner_change_default FROM "ticket_app";
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ticket_maintenance') THEN
    REVOKE ALL ON scan_event_default, scanner_change_default FROM "ticket_maintenance";
  END IF;
END $$;

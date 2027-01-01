-- 관제 화면의 command 사건이 상태가 바뀔 때만 나가, 켜 둔 화면이 멈춘 채 둔 까닭과 다른 사람이 늘린 만료를 몰랐다(ADR-0721, ADR-0360 결정 1).
-- 상태가 그대로여도 만료나 까닭이 바뀌면 command 한 줄을 쓴다. 승인 대기 알림(approval)은 전처럼 상태가 바뀔 때만 쓴다
CREATE OR REPLACE FUNCTION ops_push_command_event() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  v_body jsonb;
  v_state_changed boolean := TG_OP = 'INSERT';
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_state_changed := OLD.state IS DISTINCT FROM NEW.state;
    IF NOT v_state_changed AND OLD.expires_at IS NOT DISTINCT FROM NEW.expires_at AND OLD.release_hold IS NOT DISTINCT FROM NEW.release_hold THEN
      RETURN NULL;
    END IF;
  END IF;
  v_body := jsonb_strip_nulls(jsonb_build_object(
    'commandId', NEW.id,
    'type', NEW.type,
    'state', NEW.state,
    'eventId', NEW.event_id,
    'approvalExpiresAt', NEW.approval_expires_at
  ));
  INSERT INTO public.ops_push_event (kind, event_id, roles, body) VALUES ('command', NEW.event_id, 'viewer,operator,commander', v_body);
  IF v_state_changed AND NEW.state IN ('PENDING_APPROVAL', 'REVERT_PENDING') THEN
    INSERT INTO public.ops_push_event (kind, event_id, roles, body) VALUES ('approval', NEW.event_id, 'operator,commander', v_body);
  END IF;
  RETURN NULL;
END
$$;
CREATE OR REPLACE TRIGGER ops_command_push_event AFTER INSERT OR UPDATE OF state, expires_at, release_hold ON ops_command FOR EACH ROW EXECUTE FUNCTION ops_push_command_event();

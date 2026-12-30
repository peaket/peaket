-- 회차마다 가상계좌를 받을지 정한다(POL-014, ADR-0696, docs/data.md event.virtual_account_allowed).
-- 상수 기본값이라 표를 다시 쓰지 않는다. 이미 있던 회차는 지금처럼 받는다.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
ALTER TABLE "event" ADD COLUMN "virtual_account_allowed" boolean DEFAULT true NOT NULL;
--> statement-breakpoint
-- 파트너는 승인 전 회차를 바로 고치고, 관제는 승인할 때 변경분을 옮긴다. 승인된 회차는 아래 트리거가 파트너의 바로 고치기를 막는다
GRANT UPDATE ("virtual_account_allowed") ON "event" TO core_partner, core_ops;
--> statement-breakpoint
-- 등록 뒤 공연 설명·기획사·안내 사항 고치기(ADR-0696). 재승인 대상이 아니라 공개본을 바로 고친다
GRANT UPDATE ("description", "description_doc", "kopis_fields") ON "production" TO core_partner;
--> statement-breakpoint
-- 0008의 함수에 가상계좌 칸만 더한다
CREATE OR REPLACE FUNCTION partner_approved_sale_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  approved boolean;
BEGIN
  IF (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) OR NOT pg_has_role(current_user, 'core_partner', 'MEMBER') THEN
    RETURN NEW;
  END IF;
  IF TG_TABLE_NAME = 'production' THEN
    approved := OLD.sale_approved_at IS NOT NULL;
    IF approved AND NEW.sale_policy IS DISTINCT FROM OLD.sale_policy THEN
      RAISE EXCEPTION '승인 이력이 있는 공연의 판매 정책은 변경분에만 둔다' USING ERRCODE = '42501';
    END IF;
  ELSE
    SELECT p.sale_approved_at IS NOT NULL INTO approved FROM public.production p WHERE p.id = OLD.production_id;
    IF approved AND (NEW.open_at, NEW.lobby_minutes, NEW.entry_opens_at, NEW.starts_at, NEW.ends_at, NEW.lobby_shuffle, NEW.open_batch, NEW.seat_assignment, NEW.per_person_limit, NEW.virtual_account_allowed)
      IS DISTINCT FROM (OLD.open_at, OLD.lobby_minutes, OLD.entry_opens_at, OLD.starts_at, OLD.ends_at, OLD.lobby_shuffle, OLD.open_batch, OLD.seat_assignment, OLD.per_person_limit, OLD.virtual_account_allowed) THEN
      RAISE EXCEPTION '승인 이력이 있는 공연의 회차는 변경분에만 고친다' USING ERRCODE = '42501';
    END IF;
  END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
DROP TRIGGER event_partner_approved_guard ON event;
--> statement-breakpoint
CREATE TRIGGER event_partner_approved_guard BEFORE UPDATE OF open_at, lobby_minutes, entry_opens_at, starts_at, ends_at, lobby_shuffle, open_batch, seat_assignment, per_person_limit, virtual_account_allowed ON event FOR EACH ROW EXECUTE FUNCTION partner_approved_sale_guard();

-- 후기 작성자·근거 주문과 가림을 푼 시각을 뒤에 덮어쓰지 못하게 한다(ADR-0583 결정 2).
-- 칸 권한으로는 '비었을 때만 채운다'와 '파기할 때만 끊는다'를 가르지 못한다. 앱·정비 역할과 표 주인 모두에게 같은 규칙을 건다.
CREATE FUNCTION public.review_author_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $peaket$
BEGIN
  -- 파기(docs/data.md §2 '후기 파기')는 지운 후기의 두 참조를 후기 자신의 ID로 바꾼다. 그 밖의 바꾸기는 없다
  IF NEW.status = 'DELETED' AND NEW.account_id = NEW.id AND NEW.basis_order_id = NEW.id THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = '후기의 작성자와 근거 주문은 바꿀 수 없다';
END;
$peaket$;
--> statement-breakpoint
CREATE TRIGGER "review_author_guard" BEFORE UPDATE ON "review" FOR EACH ROW
  WHEN (OLD.account_id IS DISTINCT FROM NEW.account_id OR OLD.basis_order_id IS DISTINCT FROM NEW.basis_order_id)
  EXECUTE FUNCTION public.review_author_guard();
--> statement-breakpoint
CREATE FUNCTION public.takedown_action_restored_guard() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $peaket$
BEGIN
  RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = '가림을 푼 시각은 한 번만 적는다';
END;
$peaket$;
--> statement-breakpoint
CREATE TRIGGER "takedown_action_restored_guard" BEFORE UPDATE ON "takedown_action" FOR EACH ROW
  WHEN (OLD.restored_at IS NOT NULL AND OLD.restored_at IS DISTINCT FROM NEW.restored_at)
  EXECUTE FUNCTION public.takedown_action_restored_guard();

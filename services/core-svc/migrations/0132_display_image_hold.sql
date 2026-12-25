-- 팬에게 보인 뒤 지운 그림을 표시 기록과 같은 기간 남긴다(ADR-0581 결정 5, 소유자 결정 D25-13, docs/data.md display_image_hold).
-- 지우는 길이 여럿(상세 이미지 지우기, 포스터 바꾸기)이라 이미지 행이 지워질 때 DB가 적는다. 표시에 한 번도 쓰이지 않은 그림은 적지 않는다.
-- 이 표에 있는 그림의 파일은 이미지 정리가 지우지 않고 비공개 자리(hidden/production/…)로 옮긴다.
CREATE TABLE "display_image_hold" (
	"image_id" uuid PRIMARY KEY NOT NULL,
	"production_id" uuid NOT NULL,
	"promoter_id" uuid NOT NULL,
	"removed_at" timestamp with time zone DEFAULT clock_timestamp() NOT NULL,
	"hidden_at" timestamp with time zone
);
--> statement-breakpoint
-- 남아 있는 판본이 그 그림을 가리키는가. 공연 표시와, 같은 판매자의 상품 표시(고시 항목의 대표 사진 주소)를 본다
CREATE FUNCTION public.display_image_in_revision(p_image uuid, p_production uuid, p_promoter uuid) RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $peaket$
  SELECT EXISTS (
    SELECT 1 FROM public.production_revision r
    WHERE r.production_id = p_production AND r.content -> 'images' @> jsonb_build_array(jsonb_build_object('imageId', p_image))
  ) OR EXISTS (
    SELECT 1 FROM public.product p JOIN public.product_revision r ON r.product_id = p.id
    WHERE p.promoter_id = p_promoter AND strpos(r.content -> 'attributes' ->> 'imageUrl', '/production/' || p_image::text) > 0
  )
$peaket$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.display_image_in_revision(uuid, uuid, uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.display_image_in_revision(uuid, uuid, uuid) TO core_maintenance;
--> statement-breakpoint
CREATE FUNCTION public.display_image_removed() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $peaket$
BEGIN
  IF public.display_image_in_revision(OLD.id, OLD.production_id, OLD.promoter_id) THEN
    INSERT INTO public.display_image_hold (image_id, production_id, promoter_id) VALUES (OLD.id, OLD.production_id, OLD.promoter_id) ON CONFLICT DO NOTHING;
  END IF;
  RETURN NULL;
END;
$peaket$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.display_image_removed() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER "production_image_display_hold" AFTER DELETE ON "production_image" FOR EACH ROW EXECUTE FUNCTION public.display_image_removed();
--> statement-breakpoint
-- 판본이 가리키는 동안에는 누구도 이 줄을 지우지 못한다. 고치기는 옮긴 시각을 한 번 적는 것뿐이다
CREATE FUNCTION public.display_image_hold_keep() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $peaket$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.hidden_at IS NULL AND NEW.hidden_at IS NOT NULL AND to_jsonb(NEW) - 'hidden_at' = to_jsonb(OLD) - 'hidden_at' THEN
      RETURN NEW;
    END IF;
  ELSIF TG_OP = 'DELETE' THEN
    IF NOT public.display_image_in_revision(OLD.image_id, OLD.production_id, OLD.promoter_id) THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = '표시 기록이 가리키는 그림은 지우지 못한다';
END;
$peaket$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.display_image_hold_keep() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER "display_image_hold_keep" BEFORE UPDATE OR DELETE ON "display_image_hold" FOR EACH ROW EXECUTE FUNCTION public.display_image_hold_keep();
--> statement-breakpoint
CREATE TRIGGER "display_image_hold_no_truncate" BEFORE TRUNCATE ON "display_image_hold" FOR EACH STATEMENT EXECUTE FUNCTION public.display_image_hold_keep();
--> statement-breakpoint
REVOKE ALL ON "display_image_hold" FROM core_app, core_partner;
--> statement-breakpoint
GRANT SELECT ON "display_image_hold" TO core_app, core_ops, core_maintenance;
--> statement-breakpoint
GRANT UPDATE ("hidden_at"), DELETE ON "display_image_hold" TO core_maintenance;

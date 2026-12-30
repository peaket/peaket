-- 팬에게 보인 상품 사진을 바꾸거나 상품을 지울 때도 표시 기록과 같은 기간 남긴다(ADR-0581 결정 5, ADR-0674 결정 9).
-- 공연 이미지는 행이 지워질 때 적지만(0132) 상품 사진은 속성의 주소라 주소가 바뀔 때 적는다. production_id 자리에는 상품 ID를 적는다.
SET LOCAL lock_timeout = '3s';
--> statement-breakpoint
CREATE FUNCTION public.product_image_removed() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $peaket$
DECLARE
  v_image uuid := substring(OLD.attributes ->> 'imageUrl' from '/production/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})')::uuid;
BEGIN
  IF v_image IS NOT NULL AND public.display_image_in_revision(v_image, OLD.id, OLD.promoter_id) THEN
    INSERT INTO public.display_image_hold (image_id, production_id, promoter_id) VALUES (v_image, OLD.id, OLD.promoter_id) ON CONFLICT DO NOTHING;
  END IF;
  RETURN NULL;
END;
$peaket$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.product_image_removed() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER "product_image_display_hold" AFTER UPDATE OF "attributes" ON "product" FOR EACH ROW
  WHEN (OLD.attributes ->> 'imageUrl' IS DISTINCT FROM NEW.attributes ->> 'imageUrl')
  EXECUTE FUNCTION public.product_image_removed();

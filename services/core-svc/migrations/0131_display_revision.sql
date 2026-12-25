-- 팬에게 보인 공연·상품 표시의 판본(ADR-0581, 전자상거래법 제6조 제1항, 같은 법 시행령 제6조 제1항 제1호, docs/data.md production_revision·product_revision).
-- 표시는 승인·파트너의 고치기·판매자 정보 변경·이미지·공연장 이름처럼 여러 길로 바뀐다. 앱 코드마다 적으면 한 곳을 빠뜨리므로 표가 바뀔 때 DB가 적는다.
-- 미룬 제약 트리거라 한 트랜잭션에서 여러 줄을 고쳐도 커밋할 때의 최종 표시만 본다. 내용이 같으면 새 판본을 만들지 않는다.
CREATE TABLE "production_revision" (
	"production_id" uuid NOT NULL,
	"revision_no" integer NOT NULL,
	"content" jsonb NOT NULL,
	"shown_from" timestamp with time zone NOT NULL,
	"shown_to" timestamp with time zone,
	CONSTRAINT "production_revision_pk" PRIMARY KEY ("production_id", "revision_no"),
	CONSTRAINT "production_revision_no_check" CHECK ("revision_no" >= 1),
	CONSTRAINT "production_revision_shown_check" CHECK ("shown_to" is null or "shown_to" >= "shown_from")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "production_revision_open_uq" ON "production_revision" USING btree ("production_id") WHERE "shown_to" is null;
--> statement-breakpoint
CREATE INDEX "production_revision_shown_to_idx" ON "production_revision" USING btree ("shown_to") WHERE "shown_to" is not null;
--> statement-breakpoint
CREATE TABLE "product_revision" (
	"product_id" uuid NOT NULL,
	"revision_no" integer NOT NULL,
	"content" jsonb NOT NULL,
	"shown_from" timestamp with time zone NOT NULL,
	"shown_to" timestamp with time zone,
	CONSTRAINT "product_revision_pk" PRIMARY KEY ("product_id", "revision_no"),
	CONSTRAINT "product_revision_no_check" CHECK ("revision_no" >= 1),
	CONSTRAINT "product_revision_shown_check" CHECK ("shown_to" is null or "shown_to" >= "shown_from")
);
--> statement-breakpoint
CREATE UNIQUE INDEX "product_revision_open_uq" ON "product_revision" USING btree ("product_id") WHERE "shown_to" is null;
--> statement-breakpoint
CREATE INDEX "product_revision_shown_to_idx" ON "product_revision" USING btree ("shown_to") WHERE "shown_to" is not null;
--> statement-breakpoint
-- 보인 기간이 끝나고 6개월이 지나기 전에는 누구도 지우지 못한다. 고치기는 끝난 시각을 한 번 적는 것뿐이다
CREATE FUNCTION public.display_revision_keep() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog, pg_temp
AS $peaket$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF OLD.shown_to IS NULL AND NEW.shown_to IS NOT NULL AND to_jsonb(NEW) - 'shown_to' = to_jsonb(OLD) - 'shown_to' THEN
      RETURN NEW;
    END IF;
  ELSIF TG_OP = 'DELETE' THEN
    IF OLD.shown_to <= clock_timestamp() - interval '6 months' THEN
      RETURN OLD;
    END IF;
  END IF;
  RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = '표시 기록은 고치지 못하고, 보인 기간이 끝난 뒤 6개월 동안 지우지 못한다';
END;
$peaket$;
--> statement-breakpoint
CREATE TRIGGER "production_revision_keep" BEFORE UPDATE OR DELETE ON "production_revision" FOR EACH ROW EXECUTE FUNCTION public.display_revision_keep();
--> statement-breakpoint
CREATE TRIGGER "production_revision_no_truncate" BEFORE TRUNCATE ON "production_revision" FOR EACH STATEMENT EXECUTE FUNCTION public.display_revision_keep();
--> statement-breakpoint
GRANT SELECT ON "production_revision" TO core_ops, core_maintenance;
--> statement-breakpoint
GRANT DELETE ON "production_revision" TO core_maintenance;
--> statement-breakpoint
CREATE TRIGGER "product_revision_keep" BEFORE UPDATE OR DELETE ON "product_revision" FOR EACH ROW EXECUTE FUNCTION public.display_revision_keep();
--> statement-breakpoint
CREATE TRIGGER "product_revision_no_truncate" BEFORE TRUNCATE ON "product_revision" FOR EACH STATEMENT EXECUTE FUNCTION public.display_revision_keep();
--> statement-breakpoint
GRANT SELECT ON "product_revision" TO core_ops, core_maintenance;
--> statement-breakpoint
GRANT DELETE ON "product_revision" TO core_maintenance;
--> statement-breakpoint
-- 팬에게 보이는 공연 표시. 한 번도 승인되지 않았거나 판매 중지된 공연은 보이지 않으므로 NULL이다.
-- 재승인 대기 변경분(pending_revision·pending_layout)은 아직 보이지 않아 넣지 않는다
CREATE FUNCTION public.production_display_content(p_id uuid) RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
SET timezone = 'UTC'
AS $peaket$
  SELECT jsonb_build_object(
    'title', p.title, 'genre', p.genre, 'ageRating', p.age_rating, 'runningMinutes', p.running_minutes,
    'description', p.description, 'descriptionDoc', p.description_doc, 'kopisFields', p.kopis_fields,
    -- 취소 규정과 판매 단계. 비어 있으면 화면은 정본의 기본 취소 규정(POL-032)을 보인다
    'salePolicy', p.sale_policy,
    'place', (SELECT jsonb_build_object('name', pl.name, 'address', pl.address, 'region', pl.region) FROM public.place pl WHERE pl.id = p.place_id),
    'artists', (SELECT coalesce(jsonb_agg(a.name ORDER BY pa.sort_order, a.id), '[]') FROM public.production_artist pa JOIN public.artist a ON a.id = pa.artist_id WHERE pa.production_id = p.id),
    'images', (SELECT coalesce(jsonb_agg(jsonb_build_object('imageId', i.id, 'kind', i.kind, 'alt', i.alt, 'order', i.display_order) ORDER BY i.kind, i.display_order, i.id), '[]') FROM public.production_image i WHERE i.production_id = p.id),
    'events', (SELECT coalesce(jsonb_agg(jsonb_build_object('eventId', e.id, 'status', e.status, 'openAt', e.open_at, 'entryOpensAt', e.entry_opens_at, 'startsAt', e.starts_at, 'endsAt', e.ends_at,
        'seatAssignment', e.seat_assignment, 'perPersonLimit', e.per_person_limit, 'reentryAllowed', e.reentry_allowed) ORDER BY e.starts_at, e.id), '[]') FROM public.event e WHERE e.production_id = p.id),
    'prices', (SELECT coalesce(jsonb_agg(jsonb_build_object('tierId', t.tier_id, 'name', t.name, 'price', t.price) ORDER BY t.display_order), '[]')
      FROM public.price_tier t WHERE t.venue_id IN (SELECT e.venue_id FROM public.event e WHERE e.production_id = p.id)),
    'seller', (SELECT jsonb_build_object('legalName', s.legal_name, 'representative', s.representative, 'address', s.address, 'phone', s.phone, 'email', s.email,
        'businessRegNo', s.business_reg_no, 'mailOrderReportNo', s.mail_order_report_no, 'exemptionBasis', s.exemption_basis) FROM public.promoter s WHERE s.id = p.promoter_id)
  )
  FROM public.production p
  WHERE p.id = p_id AND p.sale_approved_at IS NOT NULL AND p.sale_review <> 'SUSPENDED'
$peaket$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.production_display_content(uuid) FROM PUBLIC;
--> statement-breakpoint
-- 팬에게 보이는 상품 표시. 게시한 상품만이다. 종류별 고시 항목은 attributes에 있다
CREATE FUNCTION public.product_display_content(p_id uuid) RETURNS jsonb
LANGUAGE sql
STABLE
SET search_path = pg_catalog, pg_temp
SET timezone = 'UTC'
AS $peaket$
  SELECT jsonb_build_object(
    'name', p.name, 'type', p.type, 'schemaVersion', p.schema_version, 'attributes', p.attributes,
    'price', p.price, 'shippingFee', p.shipping_fee, 'returnShippingFee', p.return_shipping_fee, 'returnAddress', p.return_address,
    'limitedQty', p.limited_qty, 'transferable', p.transferable, 'ticketLinked', p.ticket_linked, 'linkedEventId', p.linked_event_id,
    'fulfillments', to_jsonb(p.fulfillments), 'saleStartsAt', p.sale_starts_at, 'saleEndsAt', p.sale_ends_at,
    'seller', (SELECT jsonb_build_object('legalName', s.legal_name, 'representative', s.representative, 'address', s.address, 'phone', s.phone, 'email', s.email,
        'businessRegNo', s.business_reg_no, 'mailOrderReportNo', s.mail_order_report_no, 'exemptionBasis', s.exemption_basis) FROM public.promoter s WHERE s.id = p.promoter_id)
  )
  FROM public.product p
  WHERE p.id = p_id AND p.status = 'PUBLISHED'
$peaket$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.product_display_content(uuid) FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION public.record_production_revision(p_id uuid) RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET timezone = 'UTC'
AS $peaket$
DECLARE
  v_content jsonb;
  v_open public.production_revision%ROWTYPE;
  v_now timestamptz;
BEGIN
  -- 같은 표시를 고치는 트랜잭션 둘이 커밋 직전에 겹치면 한 줄로 선다. 잠근 뒤의 문장은 앞 커밋을 본다
  PERFORM pg_advisory_xact_lock(hashtextextended('production_revision:' || p_id::text, 0));
  v_content := public.production_display_content(p_id);
  SELECT * INTO v_open FROM public.production_revision WHERE production_id = p_id AND shown_to IS NULL;
  IF v_open.content IS NOT DISTINCT FROM v_content THEN
    RETURN;
  END IF;
  v_now := clock_timestamp();
  IF v_open.content IS NOT NULL THEN
    UPDATE public.production_revision SET shown_to = v_now WHERE production_id = p_id AND shown_to IS NULL;
  END IF;
  IF v_content IS NOT NULL THEN
    INSERT INTO public.production_revision (production_id, revision_no, content, shown_from)
    SELECT p_id, coalesce(max(revision_no), 0) + 1, v_content, v_now FROM public.production_revision WHERE production_id = p_id;
  END IF;
END;
$peaket$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_production_revision(uuid) FROM PUBLIC;
--> statement-breakpoint
CREATE FUNCTION public.record_product_revision(p_id uuid) RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
SET timezone = 'UTC'
AS $peaket$
DECLARE
  v_content jsonb;
  v_open public.product_revision%ROWTYPE;
  v_now timestamptz;
BEGIN
  -- 같은 표시를 고치는 트랜잭션 둘이 커밋 직전에 겹치면 한 줄로 선다. 잠근 뒤의 문장은 앞 커밋을 본다
  PERFORM pg_advisory_xact_lock(hashtextextended('product_revision:' || p_id::text, 0));
  v_content := public.product_display_content(p_id);
  SELECT * INTO v_open FROM public.product_revision WHERE product_id = p_id AND shown_to IS NULL;
  IF v_open.content IS NOT DISTINCT FROM v_content THEN
    RETURN;
  END IF;
  v_now := clock_timestamp();
  IF v_open.content IS NOT NULL THEN
    UPDATE public.product_revision SET shown_to = v_now WHERE product_id = p_id AND shown_to IS NULL;
  END IF;
  IF v_content IS NOT NULL THEN
    INSERT INTO public.product_revision (product_id, revision_no, content, shown_from)
    SELECT p_id, coalesce(max(revision_no), 0) + 1, v_content, v_now FROM public.product_revision WHERE product_id = p_id;
  END IF;
END;
$peaket$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.record_product_revision(uuid) FROM PUBLIC;
--> statement-breakpoint
-- 바뀐 줄이 어느 표시에 드는지 찾아 적는다. 판매자·공연장·아티스트 이름은 여러 표시에 함께 든다(ID 차례로 돌아 잠금 차례를 맞춘다)
CREATE FUNCTION public.display_revision_changed() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $peaket$
DECLARE
  v_row jsonb;
  v_id uuid;
BEGIN
  v_row := CASE WHEN TG_OP = 'DELETE' THEN to_jsonb(OLD) ELSE to_jsonb(NEW) END;
  IF TG_TABLE_NAME = 'product' THEN
    PERFORM public.record_product_revision((v_row ->> 'id')::uuid);
    RETURN NULL;
  END IF;
  FOR v_id IN
    SELECT p.id FROM public.production p
    WHERE p.sale_approved_at IS NOT NULL AND CASE TG_TABLE_NAME
      WHEN 'production' THEN p.id = (v_row ->> 'id')::uuid
      WHEN 'event' THEN p.id = (v_row ->> 'production_id')::uuid
      WHEN 'production_image' THEN p.id = (v_row ->> 'production_id')::uuid
      WHEN 'production_artist' THEN p.id = (v_row ->> 'production_id')::uuid
      WHEN 'price_tier' THEN p.id IN (SELECT e.production_id FROM public.event e WHERE e.venue_id = (v_row ->> 'venue_id')::uuid)
      WHEN 'promoter' THEN p.promoter_id = (v_row ->> 'id')::uuid
      WHEN 'place' THEN p.place_id = (v_row ->> 'id')::uuid
      WHEN 'artist' THEN p.id IN (SELECT pa.production_id FROM public.production_artist pa WHERE pa.artist_id = (v_row ->> 'id')::uuid)
      ELSE false END
    ORDER BY p.id
  LOOP
    PERFORM public.record_production_revision(v_id);
  END LOOP;
  IF TG_TABLE_NAME = 'promoter' THEN
    FOR v_id IN SELECT p.id FROM public.product p WHERE p.promoter_id = (v_row ->> 'id')::uuid AND p.status = 'PUBLISHED' ORDER BY p.id LOOP
      PERFORM public.record_product_revision(v_id);
    END LOOP;
  END IF;
  RETURN NULL;
END;
$peaket$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.display_revision_changed() FROM PUBLIC;
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "production_display_revision" AFTER INSERT OR UPDATE ON "production" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.display_revision_changed();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "event_display_revision" AFTER INSERT OR UPDATE OR DELETE ON "event" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.display_revision_changed();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "price_tier_display_revision" AFTER INSERT OR UPDATE OR DELETE ON "price_tier" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.display_revision_changed();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "production_image_display_revision" AFTER INSERT OR UPDATE OR DELETE ON "production_image" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.display_revision_changed();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "production_artist_display_revision" AFTER INSERT OR UPDATE OR DELETE ON "production_artist" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.display_revision_changed();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "product_display_revision" AFTER INSERT OR UPDATE OR DELETE ON "product" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.display_revision_changed();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "promoter_display_revision" AFTER UPDATE OF legal_name, representative, address, phone, email, business_reg_no, mail_order_report_no, exemption_basis ON "promoter" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.display_revision_changed();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "place_display_revision" AFTER UPDATE OF name, address, region ON "place" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.display_revision_changed();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER "artist_display_revision" AFTER UPDATE OF name ON "artist" DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION public.display_revision_changed();
--> statement-breakpoint
-- 이미 팬에게 보이는 표시의 첫 판본. 그 앞의 표시는 남아 있지 않다
SELECT public.record_production_revision(p.id) FROM public.production p WHERE p.sale_approved_at IS NOT NULL ORDER BY p.id;
--> statement-breakpoint
SELECT public.record_product_revision(p.id) FROM public.product p WHERE p.status = 'PUBLISHED' ORDER BY p.id;

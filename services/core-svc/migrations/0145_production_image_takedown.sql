-- 관제가 공연 그림 한 장을 내리고 되돌리며, 법적 요청으로 판매를 중지한 공연의 그림을 비공개 자리로 옮긴다(ADR-0582 결정 5·6, 소유자 결정 D25-17·18, docs/data.md production_image·production_image_takedown).
-- taken_down_at은 관제가 내린 때(NULL이면 보인다)이고, location은 파일이 있는 자리다(0128 review_image.location과 같은 뜻).
ALTER TABLE "production_image" ADD COLUMN "taken_down_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "production_image" ADD COLUMN "location" text DEFAULT 'PUBLIC' NOT NULL;
--> statement-breakpoint
ALTER TABLE "production_image" ADD CONSTRAINT "production_image_location_check" CHECK ("location" in ('PUBLIC', 'PRIVATE')) NOT VALID;
--> statement-breakpoint
-- 조치 기록. 파트너가 그림을 지워도 남도록 production_image를 외래 키로 잇지 않는다
CREATE TABLE "production_image_takedown" (
	"id" uuid PRIMARY KEY NOT NULL,
	"image_id" uuid NOT NULL,
	"production_id" uuid NOT NULL,
	"image_kind" text NOT NULL,
	"basis" text NOT NULL,
	"reason" text NOT NULL,
	"taken_down_at" timestamp with time zone NOT NULL,
	"taken_down_by" uuid NOT NULL,
	"restored_at" timestamp with time zone,
	"restored_by" uuid,
	"restore_reason" text,
	CONSTRAINT "production_image_takedown_kind_check" CHECK ("image_kind" in ('POSTER', 'DETAIL')),
	CONSTRAINT "production_image_takedown_basis_check" CHECK ("basis" in ('LEGAL_REPORT', 'RIGHTS', 'POLICY')),
	CONSTRAINT "production_image_takedown_reason_check" CHECK (char_length("reason") between 1 and 500 and ("restore_reason" is null or char_length("restore_reason") between 1 and 500)),
	CONSTRAINT "production_image_takedown_restored_check" CHECK (("restored_at" is null) = ("restored_by" is null) and ("restored_at" is null) = ("restore_reason" is null))
);
--> statement-breakpoint
CREATE UNIQUE INDEX "production_image_takedown_active_uq" ON "production_image_takedown" USING btree ("image_id") WHERE "restored_at" is null;
--> statement-breakpoint
CREATE INDEX "production_image_takedown_production_idx" ON "production_image_takedown" USING btree ("production_id","taken_down_at");
--> statement-breakpoint
REVOKE ALL ON "production_image_takedown" FROM core_app, core_partner;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ("restored_at", "restored_by", "restore_reason") ON "production_image_takedown" TO core_ops;
--> statement-breakpoint
-- 비공개 자리의 그림을 관제가 열어 본 기록. 고치거나 지우는 권한은 아무에게도 주지 않는다
CREATE TABLE "production_image_view" (
	"id" uuid PRIMARY KEY NOT NULL,
	"image_id" uuid NOT NULL,
	"production_id" uuid NOT NULL,
	"viewed_by" uuid NOT NULL,
	"viewed_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
CREATE INDEX "production_image_view_image_idx" ON "production_image_view" USING btree ("image_id","viewed_at");
--> statement-breakpoint
REVOKE ALL ON "production_image_view" FROM core_app, core_partner;
--> statement-breakpoint
GRANT SELECT, INSERT ON "production_image_view" TO core_ops;
--> statement-breakpoint
GRANT SELECT, UPDATE ("taken_down_at", "location") ON "production_image" TO core_ops;
--> statement-breakpoint
CREATE POLICY "production_image_ops" ON "production_image" FOR ALL TO core_ops USING (true) WITH CHECK (true);
--> statement-breakpoint
-- 정비 일이 자리가 어긋난 그림을 다시 옮긴다
GRANT SELECT, UPDATE ("location") ON "production_image" TO core_maintenance;
--> statement-breakpoint
CREATE POLICY "production_image_maintenance" ON "production_image" FOR ALL TO core_maintenance USING (true) WITH CHECK (true);
--> statement-breakpoint
GRANT SELECT ("sale_review", "suspension_reason_code") ON "production" TO core_maintenance;
--> statement-breakpoint
-- 아래 세 함수는 내린 그림을 빼는 조건만 더했다: 검색 원천(0055), 파트너의 포스터 동기화(0023), 표시 판본(0131)
CREATE OR REPLACE FUNCTION search_document_source_at(p_at timestamptz, p_ids uuid[] DEFAULT NULL)
RETURNS TABLE (
  production_id uuid,
  representative_event_id uuid,
  title text,
  genre text,
  place_id uuid,
  place_name text,
  artist_ids jsonb,
  artists jsonb,
  aliases text[],
  alias_terms jsonb,
  period_start date,
  period_end date,
  next_open_at timestamptz,
  next_open_event_id uuid,
  sale_status text,
  sale_ends_at timestamptz,
  min_price integer,
  interest integer,
  poster_image_id uuid,
  poster_alt text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
SELECT
  p."id",
  (SELECT r."id" FROM (
     SELECT e2."id", e2."open_at", e2."starts_at",
       CASE
         WHEN e2."open_at" <= p_at AND e2."starts_at" - interval '24 hours' > p_at THEN 0
         WHEN e2."open_at" > p_at THEN 1
         WHEN e2."starts_at" <= p_at THEN 2
         ELSE 3 END AS grp
     FROM "event" e2
     WHERE e2."production_id" = p."id" AND e2."status" <> 'CANCELLED') r
   ORDER BY r.grp,
     CASE r.grp WHEN 0 THEN r."starts_at" WHEN 1 THEN r."open_at" WHEN 3 THEN r."starts_at" END ASC,
     CASE r.grp WHEN 2 THEN r."starts_at" END DESC,
     r."id"
   LIMIT 1),
  p."title"::text,
  p."genre"::text,
  p."place_id",
  pl."name"::text,
  COALESCE(jsonb_agg(DISTINCT a."id"::text) FILTER (WHERE a."id" IS NOT NULL), '[]'::jsonb),
  COALESCE(jsonb_agg(DISTINCT jsonb_build_object('artistId', a."id", 'name', a."name")) FILTER (WHERE a."id" IS NOT NULL), '[]'::jsonb),
  COALESCE(array_agg(DISTINCT sa."alias"::text) FILTER (WHERE sa."alias" IS NOT NULL), ARRAY[]::text[]),
  COALESCE(jsonb_agg(DISTINCT jsonb_build_object('id', sa."id", 'alias', sa."alias")) FILTER (WHERE sa."id" IS NOT NULL), '[]'::jsonb),
  MIN(e."starts_at" AT TIME ZONE 'Asia/Seoul')::date,
  MAX(e."ends_at" AT TIME ZONE 'Asia/Seoul')::date,
  MIN(e."open_at") FILTER (WHERE e."open_at" > p_at),
  (SELECT e3."id" FROM "event" e3
   WHERE e3."production_id" = p."id" AND e3."status" <> 'CANCELLED' AND e3."open_at" > p_at
   ORDER BY e3."open_at", e3."id" LIMIT 1),
  CASE
    WHEN EXISTS (
      SELECT 1 FROM "event" e4
      LEFT JOIN "event_sale_state" s4 ON s4."event_id" = e4."id"
      WHERE e4."production_id" = p."id" AND e4."status" <> 'CANCELLED'
        AND COALESCE(s4."status",
          CASE WHEN e4."open_at" <= p_at AND e4."starts_at" - interval '24 hours' > p_at THEN 'ON_SALE'
               WHEN e4."open_at" > p_at THEN 'UPCOMING'
               ELSE 'ENDED' END) = 'ON_SALE') THEN 'ON_SALE'
    WHEN EXISTS (
      SELECT 1 FROM "event" e5
      LEFT JOIN "event_sale_state" s5 ON s5."event_id" = e5."id"
      WHERE e5."production_id" = p."id" AND e5."status" <> 'CANCELLED'
        AND COALESCE(s5."status",
          CASE WHEN e5."open_at" <= p_at AND e5."starts_at" - interval '24 hours' > p_at THEN 'ON_SALE'
               WHEN e5."open_at" > p_at THEN 'UPCOMING'
               ELSE 'ENDED' END) = 'ALL_HELD') THEN 'ALL_HELD'
    WHEN EXISTS (
      SELECT 1 FROM "event" e6
      LEFT JOIN "event_sale_state" s6 ON s6."event_id" = e6."id"
      WHERE e6."production_id" = p."id" AND e6."status" <> 'CANCELLED'
        AND COALESCE(s6."status",
          CASE WHEN e6."open_at" <= p_at AND e6."starts_at" - interval '24 hours' > p_at THEN 'ON_SALE'
               WHEN e6."open_at" > p_at THEN 'UPCOMING'
               ELSE 'ENDED' END) = 'UPCOMING') THEN 'UPCOMING'
    WHEN EXISTS (
      SELECT 1 FROM "event" e7
      LEFT JOIN "event_sale_state" s7 ON s7."event_id" = e7."id"
      WHERE e7."production_id" = p."id" AND e7."status" <> 'CANCELLED'
        AND COALESCE(s7."status",
          CASE WHEN e7."open_at" <= p_at AND e7."starts_at" - interval '24 hours' > p_at THEN 'ON_SALE'
               WHEN e7."open_at" > p_at THEN 'UPCOMING'
               ELSE 'ENDED' END) = 'SOLD_OUT') THEN 'SOLD_OUT'
    ELSE 'ENDED' END,
  MAX(e."starts_at") - interval '24 hours',
  NULL::integer,
  (SELECT count(*)::integer FROM "wish" w WHERE w."production_id" = p."id"),
  (SELECT pi."id" FROM "production_image" pi
   WHERE pi."production_id" = p."id" AND pi."kind" = 'POSTER' AND pi."taken_down_at" IS NULL
   ORDER BY pi."display_order", pi."id" LIMIT 1),
  (SELECT pi."alt"::text FROM "production_image" pi
   WHERE pi."production_id" = p."id" AND pi."kind" = 'POSTER' AND pi."taken_down_at" IS NULL
   ORDER BY pi."display_order", pi."id" LIMIT 1)
FROM "production" p
LEFT JOIN "place" pl ON pl."id" = p."place_id"
LEFT JOIN "production_artist" pa ON pa."production_id" = p."id"
LEFT JOIN "artist" a ON a."id" = pa."artist_id"
LEFT JOIN "search_alias" sa ON sa."target_kind" = 'PRODUCTION' AND sa."target_id" = p."id" AND sa."removed_at" IS NULL
LEFT JOIN "event" e ON e."production_id" = p."id" AND e."status" <> 'CANCELLED'
WHERE p."sale_approved_at" IS NOT NULL AND p."sale_review" <> 'SUSPENDED'
  AND (p_ids IS NULL OR p."id" = ANY (p_ids))
GROUP BY p."id", p."title", p."genre", p."place_id", pl."name"
HAVING count(e."id") > 0
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION search_sync_poster(p_production_id uuid)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_owner uuid;
  v_tenant uuid;
  v_image uuid;
  v_alt text;
  v_version bigint;
BEGIN
  SELECT p."promoter_id" INTO v_owner FROM "production" p WHERE p."id" = p_production_id;
  v_tenant := nullif(current_setting('app.tenant_id', true), '')::uuid;
  IF v_owner IS NULL OR v_tenant IS NULL OR v_owner <> v_tenant THEN
    RAISE EXCEPTION '그 공연의 검색 포스터를 고칠 권한이 없다' USING ERRCODE = '42501';
  END IF;
  SELECT pi."id", pi."alt"::text INTO v_image, v_alt FROM "production_image" pi
  WHERE pi."production_id" = p_production_id AND pi."kind" = 'POSTER' AND pi."taken_down_at" IS NULL
  ORDER BY pi."display_order", pi."id" LIMIT 1;
  IF NOT EXISTS (SELECT 1 FROM "search_document" d WHERE d."production_id" = p_production_id
      AND (d."poster_image_id", d."poster_alt") IS DISTINCT FROM (v_image, v_alt)) THEN
    RETURN NULL;
  END IF;
  UPDATE "search_version" SET "version" = "version" + 1, "updated_at" = now() WHERE "id" = 1 RETURNING "version" INTO v_version;
  UPDATE "search_document" SET "poster_image_id" = v_image, "poster_alt" = v_alt, "updated_version" = v_version WHERE "production_id" = p_production_id;
  RETURN v_version;
END
$$;
--> statement-breakpoint
CREATE OR REPLACE FUNCTION public.production_display_content(p_id uuid) RETURNS jsonb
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
    'images', (SELECT coalesce(jsonb_agg(jsonb_build_object('imageId', i.id, 'kind', i.kind, 'alt', i.alt, 'order', i.display_order) ORDER BY i.kind, i.display_order, i.id), '[]') FROM public.production_image i WHERE i.production_id = p.id AND i.taken_down_at IS NULL),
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
-- 파트너 알림함에 그림 내림·되돌림 종류를 더한다. 검증은 0146이 한다
ALTER TABLE "partner_inbox" DROP CONSTRAINT IF EXISTS "partner_inbox_kind_check";
--> statement-breakpoint
ALTER TABLE "partner_inbox" ADD CONSTRAINT "partner_inbox_kind_check" CHECK ("kind" in ('SALE_REVIEW_APPROVED', 'SALE_REVIEW_REJECTED', 'SELLER_CHANGE_DECIDED', 'WEBHOOK_DELIVERY_FAILED', 'WEBHOOK_DISABLED', 'PAYOUT_POSTPONED', 'SETTLEMENT_NOTIFIED', 'PAYOUT_COMPLETED', 'EVENT_CANCELLATION_DECIDED', 'URGENT_NOTICE', 'PRODUCTION_IMAGE_TAKEN_DOWN', 'PRODUCTION_IMAGE_RESTORED')) NOT VALID;

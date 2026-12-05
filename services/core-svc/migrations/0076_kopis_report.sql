-- F-07-16 공연예술통합전산망 1일 전송 기록(ADR-0433 결정 4, docs/data.md kopis_report, docs/features/transfer-refund.md §2.4, R-T16 ⑪).
-- 1) 회차·날짜마다 한 줄(기본 키 report_date, event_id). 첫 시도 결과로 행을 만들고 성공이면 SENT, 실패면 RETRYING, 하루 넘김(D+2 00:00 KST)이면 FAILED다.
--    payload_hash는 대사가 끝난 원장 합의 대조 해시(SHA-256 소문자 16진 64자, ADR-0433 결정 3), last_error는 오류 코드만(64자 [가정]).
-- 2) 쓰기·읽기는 정비 역할(core_maintenance, relay 프로세스의 정비 일 kopis-report)만 한다. 0004의 기본 권한(새 표 SELECT를 core_app에 준다)을 거둔다.
-- 3) 공연 쪽 항목(10개 항목 가운데 원장이 아닌 것, 계획 §3.5)은 정의자 권한 함수 kopis_event_facts로만 읽는다.
--    판매자·출연진·가격 등급 표는 행 보안이 켜져 있고 정비 역할 정책이 없다. 정책을 더하는 대신 필요한 칸만 돌려주는 함수를 정비 역할에만 연다(0004 public_open_times와 같은 꼴).
-- 4) 온세일 미루기 일정(catalog 판매 오픈 목록 listOnsaleOpens)이 읽는 회차 규모 칸 하나를 정비 역할에 더 준다(ADR-0433 결정 7).
CREATE TABLE "kopis_report" (
	"report_date" date NOT NULL,
	"event_id" uuid NOT NULL,
	"payload_hash" text NOT NULL,
	"status" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"sent_at" timestamp with time zone,
	"first_failed_at" timestamp with time zone,
	"last_error" text,
	"overdue_raised_at" timestamp with time zone,
	"onsale_deferred_since" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "kopis_report_pk" PRIMARY KEY ("report_date", "event_id"),
	CONSTRAINT "kopis_report_event_id_fk" FOREIGN KEY ("event_id") REFERENCES "event"("id"),
	CONSTRAINT "kopis_report_hash_check" CHECK ("payload_hash" ~ '^[0-9a-f]{64}$'),
	CONSTRAINT "kopis_report_status_check" CHECK ("status" in ('SENT', 'FAILED', 'RETRYING')),
	CONSTRAINT "kopis_report_attempts_check" CHECK ("attempts" >= 0),
	CONSTRAINT "kopis_report_last_error_check" CHECK ("last_error" is null or char_length("last_error") between 1 and 64)
);
--> statement-breakpoint
-- 아직 보내지 못한 날(연속 실패 일수 지표)을 날짜 차례로 찾는다. 보낸 줄이 대부분이라 부분 인덱스다
CREATE INDEX "kopis_report_unsent_idx" ON "kopis_report" ("report_date") WHERE "status" <> 'SENT';
--> statement-breakpoint
REVOKE ALL ON "kopis_report" FROM core_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "kopis_report" TO core_maintenance;
--> statement-breakpoint
GRANT SELECT ("scale") ON "event" TO core_maintenance;
--> statement-breakpoint
-- 회차마다 공연 쪽 항목 한 줄. 기간은 그 공연의 취소하지 않은 회차 시작의 KST 날짜 최소·최대(모두 취소면 그 회차 날짜),
-- 출연진은 보이는 순서, 가격 등급은 회차 배치본의 보이는 순서다. 모르는 회차는 줄이 없다
CREATE FUNCTION kopis_event_facts(p_event_ids uuid[])
RETURNS TABLE (
  event_id uuid,
  title text,
  genre text,
  period_start text,
  period_end text,
  place_name text,
  starts_at timestamptz,
  age_rating text,
  cast_names jsonb,
  producer text,
  promoter_name text,
  tiers jsonb,
  notice text
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT
    e.id,
    p.title,
    p.genre,
    to_char(coalesce(period.first_at, e.starts_at) AT TIME ZONE 'Asia/Seoul', 'YYYY-MM-DD'),
    to_char(coalesce(period.last_at, e.starts_at) AT TIME ZONE 'Asia/Seoul', 'YYYY-MM-DD'),
    pl.name,
    e.starts_at,
    p.age_rating,
    coalesce((
      SELECT jsonb_agg(a.name ORDER BY pa.sort_order, a.id)
      FROM public.production_artist pa
      JOIN public.artist a ON a.id = pa.artist_id
      WHERE pa.production_id = p.id
    ), '[]'::jsonb),
    nullif(p.kopis_fields ->> 'producer', ''),
    pr.legal_name,
    coalesce((
      SELECT jsonb_agg(jsonb_build_object('name', pt.name, 'price', pt.price) ORDER BY pt.display_order, pt.tier_id)
      FROM public.price_tier pt
      WHERE pt.venue_id = e.venue_id
    ), '[]'::jsonb),
    nullif(p.kopis_fields ->> 'notice', '')
  FROM public.event e
  JOIN public.production p ON p.id = e.production_id
  JOIN public.place pl ON pl.id = p.place_id
  JOIN public.promoter pr ON pr.id = p.promoter_id
  CROSS JOIN LATERAL (
    SELECT min(x.starts_at) AS first_at, max(x.starts_at) AS last_at
    FROM public.event x
    WHERE x.production_id = p.id AND x.status <> 'CANCELLED'
  ) period
  WHERE e.id = ANY (p_event_ids)
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION kopis_event_facts(uuid[]) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION kopis_event_facts(uuid[]) TO core_maintenance;

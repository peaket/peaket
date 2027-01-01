-- 매표소 기록 속 직원 계정 ID를 회차가 끝난 뒤 1년에 비운다(ADR-0719 결정 6, docs/data.md §6). 직원에게 받는 동의 글이 1년만 보관한다고 약속한다.
-- 비우는 칸은 셋이다: 판매의 담당자, 판매 기록의 한 사람, 초대권을 뽑은 기록의 한 사람. 시각·금액·좌석·기기·결제는 그대로 둔다.
-- 켜기·끄기와 유보석·초대권을 만든 사람은 기획사 관리자라 비우지 않는다. 배상을 접수한 관리 계정(compensation.received_by)도 접수와 송금을 나눈 증거라 남긴다.
ALTER TABLE "walkup_sale" ALTER COLUMN "seller_account_id" DROP NOT NULL;
--> statement-breakpoint
-- 비울 회차. 회차가 끝나는 시각은 이 DB에 없다(core-svc가 안다). 직원은 입장 3시간 전부터 종료 2시간 뒤까지만 일할 수 있으므로 직원이 남긴 마지막 기록부터 센다.
-- 연기한 회차는 바뀐 시작도 지나야 한다. 시스템이 나중에 남긴 기록(환불 결과 등)은 세지 않는다.
-- 보전 표시를 거는 쪽(retention.order_hold)과 겹치지 않게 그 표를 먼저 잠근다. 잠금은 부른 트랜잭션이 끝날 때까지 간다
CREATE FUNCTION public.peaket_box_office_staff_due()
RETURNS SETOF uuid
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $peaket$
  LOCK TABLE retention.order_hold IN SHARE MODE;
  SELECT e.event_id
  FROM (
    SELECT s.event_id FROM public.walkup_sale s WHERE s.seller_account_id IS NOT NULL
    UNION
    SELECT v.event_id FROM public.walkup_sale_event v WHERE v.actor_account_id IS NOT NULL AND v.kind NOT IN ('ENABLED', 'DISABLED')
    UNION
    SELECT r.event_id FROM public.seat_reservation_event r WHERE r.actor_account_id IS NOT NULL AND r.kind IN ('PRINTED', 'REISSUED')
  ) e
  WHERE greatest(
      (SELECT max(s.created_at) FROM public.walkup_sale s WHERE s.event_id = e.event_id),
      (SELECT max(v.occurred_at) FROM public.walkup_sale_event v WHERE v.event_id = e.event_id AND v.device_id IS NOT NULL AND v.kind NOT IN ('ENABLED', 'DISABLED')),
      (SELECT max(r.occurred_at) FROM public.seat_reservation_event r WHERE r.event_id = e.event_id AND r.kind IN ('PRINTED', 'REISSUED')),
      (SELECT max(c.postponed_to) FROM public.event_cancellation_request c WHERE c.event_id = e.event_id AND c.kind = 'POSTPONE' AND c.status <> 'REJECTED')
    ) AT TIME ZONE 'Asia/Seoul' + interval '1 year' <= now() AT TIME ZONE 'Asia/Seoul'
    AND NOT EXISTS (SELECT 1 FROM public.walkup_sale s WHERE s.event_id = e.event_id AND (s.status IN ('HELD', 'COLLECTING') OR s.next_check_at IS NOT NULL OR s.refund_status IN ('PENDING', 'FAILED')))
    AND NOT EXISTS (SELECT 1 FROM public.compensation p WHERE p.event_id = e.event_id AND p.received_by IS NOT NULL AND p.status <> 'PAID')
    AND NOT EXISTS (SELECT 1 FROM public.event_cancellation_request c WHERE c.event_id = e.event_id AND c.status NOT IN ('COMPLETED', 'REJECTED'))
    AND NOT EXISTS (SELECT 1 FROM retention.order_hold h JOIN public.purchase_order o ON o.id = h.order_id WHERE o.event_id = e.event_id)
$peaket$;
--> statement-breakpoint
-- 부르는 쪽의 판단을 믿지 않는다: 지금도 비울 때가 된 회차만 비운다. 세 표를 한 문장으로 비우고, 비운 회차 ID를 한 번씩 돌려준다
CREATE FUNCTION public.peaket_box_office_staff_clear(p_events uuid[])
RETURNS SETOF uuid
LANGUAGE sql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $peaket$
  WITH due AS MATERIALIZED (SELECT d.event_id FROM public.peaket_box_office_staff_due() AS d(event_id) WHERE d.event_id = ANY (p_events)),
  sales AS (
    UPDATE public.walkup_sale s SET seller_account_id = NULL WHERE s.seller_account_id IS NOT NULL AND s.event_id IN (SELECT event_id FROM due) RETURNING s.event_id),
  sale_log AS (
    UPDATE public.walkup_sale_event v SET actor_account_id = NULL
    WHERE v.actor_account_id IS NOT NULL AND v.kind NOT IN ('ENABLED', 'DISABLED') AND v.event_id IN (SELECT event_id FROM due) RETURNING v.event_id),
  invitation_log AS (
    UPDATE public.seat_reservation_event r SET actor_account_id = NULL
    WHERE r.actor_account_id IS NOT NULL AND r.kind IN ('PRINTED', 'REISSUED') AND r.event_id IN (SELECT event_id FROM due) RETURNING r.event_id)
  SELECT event_id FROM sales UNION SELECT event_id FROM sale_log UNION SELECT event_id FROM invitation_log
$peaket$;
--> statement-breakpoint
-- 정비 역할은 Outbox에 파기 기록만 적는다(ADR-0555). 다른 네 서비스의 함수와 '허용 대상' 부분만 다르다(tools/ci/erasure-record-function.test.mjs)
CREATE FUNCTION public.peaket_erasure_record(p_id uuid, p_record jsonb, p_headers jsonb)
RETURNS void
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $peaket$
DECLARE
  v_kind text;
  v_shape text;
  v_uuid constant text := '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$';
BEGIN
  IF p_id IS NULL OR jsonb_typeof(p_record) IS DISTINCT FROM 'object' OR jsonb_typeof(p_headers) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '파기 기록의 꼴이 틀렸다';
  END IF;
  IF (SELECT array_agg(k ORDER BY k) FROM jsonb_object_keys(p_record) AS k) IS DISTINCT FROM ARRAY['basis', 'erasedAt', 'eventKey', 'refKind', 'refs', 'service', 'tables', 'target'] THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '파기 기록의 칸이 다르다';
  END IF;

  SELECT a.kind, a.shape INTO v_kind, v_shape
  FROM (VALUES
    -- 허용 대상 시작(대상, ID 종류, ID 꼴)
    ('box-office-staff', 'ROW', '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$')
    -- 허용 대상 끝
  ) AS a(target, kind, shape)
  WHERE a.target = p_record ->> 'target';
  IF NOT FOUND OR p_record ->> 'service' IS DISTINCT FROM 'purchase-svc' OR p_record ->> 'basis' IS DISTINCT FROM 'RETENTION_EXPIRED' OR p_record ->> 'refKind' IS DISTINCT FROM v_kind THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '정비가 적을 수 있는 파기 기록이 아니다';
  END IF;

  -- 오류 글에 받은 값을 싣지 않는다(ID가 들 수 있다)
  IF jsonb_typeof(p_record -> 'refs') IS DISTINCT FROM 'array' OR jsonb_array_length(p_record -> 'refs') NOT BETWEEN 1 AND 1000
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_record -> 'refs') AS r(v) WHERE jsonb_typeof(r.v) <> 'string' OR (r.v #>> '{}') !~ v_shape)
    OR coalesce(p_record ->> 'eventKey', '') !~ v_uuid
    OR coalesce(p_record ->> 'erasedAt', '') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
    OR jsonb_typeof(p_record -> 'tables') IS DISTINCT FROM 'array' OR jsonb_array_length(p_record -> 'tables') NOT BETWEEN 1 AND 20
    OR EXISTS (SELECT 1 FROM jsonb_array_elements(p_record -> 'tables') AS t(v)
      WHERE jsonb_typeof(t.v) <> 'object' OR coalesce(t.v ->> 'table', '') !~ '^[a-z_][a-z0-9_.]{0,80}$' OR coalesce(t.v ->> 'method', '') NOT IN ('DELETE', 'CLEAR', 'DROP_PARTITION'))
    OR EXISTS (SELECT 1 FROM jsonb_each(p_headers) AS h(k, v) WHERE h.k NOT IN ('traceparent', 'tracestate', 'baggage') OR jsonb_typeof(h.v) <> 'string') THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = '파기 기록의 값이 꼴에 맞지 않는다';
  END IF;

  INSERT INTO public.outbox (id, topic, msg_key, payload, headers)
  VALUES (p_id, 'audit.data-erased', 'purchase-svc:' || (p_record ->> 'target'), convert_to(p_record::text, 'UTF8'), p_headers);
END;
$peaket$;
--> statement-breakpoint
-- 만들기와 같은 트랜잭션에서 거둔다. 새 함수는 모두에게 실행이 열려 있다
REVOKE ALL ON FUNCTION public.peaket_box_office_staff_due(), public.peaket_box_office_staff_clear(uuid[]) FROM PUBLIC;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.peaket_erasure_record(uuid, jsonb, jsonb) FROM PUBLIC;

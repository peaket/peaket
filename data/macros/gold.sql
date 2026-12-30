{# 골드 공통(analytics §5): 판 번호·만든 시각 칸, 회차 오픈 시각, 오픈 기준 분(T-10~T+60은 1분, 그 뒤는 10분 묶음) #}
{% macro gold_cols() -%}
  {{ run_id() }} as run_id, now64(3) as built_at
{%- endmacro %}

{# 날짜는 한국 시각으로 끊는다(analytics §5.2, A-T32). 서버 시간대가 UTC라 시간대 없이 toDate를 쓰면 0시~9시가 전날이 된다.
   모델은 시각을 날짜로 바꿀 때 이 매크로만 쓴다(tools/ci/warehouse-dates.test.mjs) #}
{% macro kst_date(ts) -%}
  toDate({{ ts }}, 'Asia/Seoul')
{%- endmacro %}

{% macro kst_today() -%}
  toDate(now(), 'Asia/Seoul')
{%- endmacro %}

{# 회차마다 오픈 시각과 오픈 날(기준 자료가 없으면 사건에서 가장 이른 날) #}
{% macro open_of() -%}
  -- 별칭을 열 이름과 다르게 둔다(같으면 뒤 식의 open_at이 집계 별칭으로 읽혀 184 오류)
  select event_id, any(open_at) as ev_open_at, {{ kst_date('any(open_at)') }} as open_day
  from {{ ref('stg_ref_event') }} where {{ event_filter() }} group by event_id
{%- endmacro %}

{# 확정된 판매의 좌석 줄: 온라인은 주문 확정, 매표소는 좌석 판매(주문 사건이 없다, ADR-0670). 결제사는 같은 주문의 승인 결제에서 온다.
   결제는 됐지만 발권하지 못해 돌려준 주문(COMPENSATED)은 좌석 0석으로 금액만 넣는다. 정산서의 판매 대금이 승인된 결제를 모두 세고, 돌려준 돈은 환급에 따로 적기 때문이다 #}
{% macro sold_seat_rows() -%}
  select s.event_id as event_id, s.at as at, s.tier_id as tier_id, s.section_id as section_id, ifNull(p.pg, '') as pg, s.seats as seats, s.price as price, s.order_ref as order_ref
  from (
      select event_id, occurred_at as at, item.2 as tier_id, item.3 as section_id, toUInt8(type = 'CONFIRMED') as seats, item.4 as price, order_ref
      from {{ ref('slv_order') }} array join items as item
      where {{ event_filter() }} and type in ('CONFIRMED', 'COMPENSATED')
      union all
      select event_id, occurred_at, tier_id, section_id, toUInt8(1), price, order_ref
      from {{ ref('slv_seat_change') }}
      where {{ event_filter() }} and type = 'SOLD' and sale_channel = 'WALKUP'
  ) as s
  left join (
      select event_id, order_ref, any(pg) as pg from {{ ref('slv_payment_attempt') }}
      where {{ event_filter() }} and type = 'APPROVED' group by event_id, order_ref
  ) as p on p.event_id = s.event_id and p.order_ref = s.order_ref
{%- endmacro %}

{% macro open_minute(ts, open_at) -%}
  multiIf(
    dateDiff('minute', {{ open_at }}, {{ ts }}) <= 60, toInt32(dateDiff('minute', {{ open_at }}, {{ ts }})),
    toInt32(60 + intDiv(dateDiff('minute', {{ open_at }}, {{ ts }}) - 60, 10) * 10)
  )
{%- endmacro %}

{# 기준 자료가 없는 회차(기본값 1970)면 사건 시각으로 대신한다 #}
{% macro or_event_time(open_col, ts) -%}
  if(toYear({{ open_col }}) < 2000, {{ ts }}, {{ open_col }})
{%- endmacro %}

{# 작은 칸 합치기(analytics §5.2 끝 줄·§11): 세션(건) 수가 기준 미만이면 '기타' #}
{% macro small_cell(label, n) -%}
  if({{ n }} < {{ var('small_cell_min') }}, '기타', {{ label }})
{%- endmacro %}

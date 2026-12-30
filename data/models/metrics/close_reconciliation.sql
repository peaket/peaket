{{ config(order_by='(event_id, run_id)', partition_by='toYYYYMM(open_date)', ttl='open_date + INTERVAL 2 YEAR') }}
-- 마감 실행기가 견준 차이(analytics §4.4·§8.2 10, ADR-0703): 회차 × 판 한 줄. 견주지 못했거나 견줄 때가 아니면 NULL이다(0은 차이가 없다는 뜻이다).
--   seats·sales_won: 실시간 표 − 확정 집계. funnel_ratio: 구매 단계 가운데 가장 크게 어긋난 비율(R2에서 얼린 뒤에는 견주지 않는다)
--   settlement_won: 정산서와 다른 금액의 합(판매 대금은 결제사마다, 환급은 회차로 견준 차이의 절댓값, R3만)
select event_id, {{ reconciled('seats', 'Int64') }} as seats, {{ reconciled('sales_won', 'Int64') }} as sales_won,
       {{ reconciled('funnel_ratio', 'Float64') }} as funnel_ratio, {{ reconciled('settlement_won', 'Int64') }} as settlement_won,
       open_date, {{ gold_cols() }}
-- 새 별칭 run_id가 where의 run_id를 가리지 않게 원천을 안쪽 질의로 거른다(macros/close.sql의 까닭과 같다)
from (select event_id, open_date from {{ ref('dim_event') }} where {{ this_run() }})

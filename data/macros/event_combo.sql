{# 사건의 짝이 맞지 않는 줄(asvs analytics 2.2.3, 'event_combo'): 확정 주문에 결제 승인이, 판매된 좌석에 그 좌석을 산 확정 주문이, 발권에 확정 주문이 있어야 한다.
   매표소 판매는 주문 사건이 없어 좌석 판매 사건이 확정 주문의 자리를 맡고, 같은 판매 번호의 결제 승인이 있어야 한다(ADR-0670).
   0원 주문은 결제가 없어 뺀다. 원시는 적재 뒤 90일에 지워져 짝의 한쪽만 남을 수 있으므로 80일 [가정](close-runner CARRY_DAYS) 안에 실린 줄만 본다. #}
{% macro event_combo_rows() -%}
{%- set walkup -%}
select event_id, order_ref from {{ ref('slv_seat_change') }} where {{ event_filter() }} and type = 'SOLD' and sale_channel = 'WALKUP'
{%- endset -%}
select event_id, 'order_without_payment' as kind, order_ref as ref
from {{ ref('slv_order') }}
where {{ event_filter() }} and type = 'CONFIRMED' and amount > 0 and source_loaded_at >= now() - INTERVAL 80 DAY
  and (event_id, order_ref) not in (select event_id, order_ref from {{ ref('slv_payment_attempt') }} where {{ event_filter() }} and type = 'APPROVED')
union all
select event_id, 'order_without_payment', order_ref
from {{ ref('slv_seat_change') }}
where {{ event_filter() }} and type = 'SOLD' and sale_channel = 'WALKUP' and price > 0 and source_loaded_at >= now() - INTERVAL 80 DAY
  and (event_id, order_ref) not in (select event_id, order_ref from {{ ref('slv_payment_attempt') }} where {{ event_filter() }} and type = 'APPROVED')
group by event_id, order_ref
union all
select event_id, 'sold_seat_without_order', seat_id
from {{ ref('slv_seat_change') }}
where {{ event_filter() }} and type = 'SOLD' and sale_channel != 'WALKUP' and source_loaded_at >= now() - INTERVAL 80 DAY
  and (event_id, seat_id) not in (select event_id, item.1 from {{ ref('slv_order') }} array join items as item where {{ event_filter() }} and type = 'CONFIRMED')
union all
select event_id, 'ticket_without_order', order_ref
from {{ ref('slv_ticket') }}
where {{ event_filter() }} and type = 'ISSUED' and source_loaded_at >= now() - INTERVAL 80 DAY
  and (event_id, order_ref) not in (select event_id, order_ref from {{ ref('slv_order') }} where {{ event_filter() }} and type = 'CONFIRMED' union all {{ walkup }})
{%- endmacro %}

{# 이미 만든 실버·골드 표에 뒤늦게 더한 칸. dbt는 있는 표의 칸을 바꾸지 않아 실행 앞(on-run-start)에 여기서 더한다. 표가 없으면 모델이 새 칸까지 만든다.
   골드는 칸의 자리로 값을 넣으므로 after가 모델의 차례와 같아야 한다. dbt의 on_schema_change는 맨 뒤에 붙여 값이 뒤바뀐다.
   새 칸은 모델에서 gold_cols() 앞에 두고, 여기에 한 줄 더한다 #}
{% macro add_new_columns() -%}
  {%- set columns = [
    {'schema': 'silver', 'table': 'slv_seat_change', 'column': 'sale_channel', 'type': 'String', 'after': 'expires_at'},
    {'schema': 'silver', 'table': 'slv_seat_change', 'column': 'order_ref', 'type': 'String', 'after': 'sale_channel'},
    {'schema': 'silver', 'table': 'slv_seat_change', 'column': 'price', 'type': 'Int64', 'after': 'order_ref'},
    {'schema': 'silver', 'table': 'slv_seat_change', 'column': 'refund_amount', 'type': 'Int64', 'after': 'price'},
    {'schema': 'silver', 'table': 'slv_order', 'column': 'refund_reason', 'type': 'String', 'after': 'refund_amount'},
    {'schema': 'silver', 'table': 'slv_settlement', 'column': 'pg_store', 'type': 'String', 'after': 'pg'},
    {'schema': 'silver', 'table': 'slv_trust_label', 'column': 'paired_event_key', 'type': 'String', 'after': 'review_batch'},
    {'schema': 'silver', 'table': 'slv_purchase_session', 'column': 'admission_ref', 'type': 'String', 'after': 'purchase_session_ref'},
    {'schema': 'silver', 'table': 'slv_purchase_session', 'column': 'queue_entry_ref', 'type': 'String', 'after': 'tickets'},
    {'schema': 'silver', 'table': 'slv_purchase_session', 'column': 'bot_class', 'type': 'String', 'after': 'queue_entry_ref'},
    {'schema': 'gold', 'table': 'fct_hold_attempt', 'column': 'auto_result', 'type': 'String', 'after': 'result'},
    {'schema': 'silver', 'table': 'slv_ticket', 'column': 'admission', 'type': 'String', 'after': 'scanned_at'},
    {'schema': 'gold', 'table': 'fct_event_summary', 'column': 'invitations_issued', 'type': 'Int64', 'after': 'tickets_issued'},
    {'schema': 'gold', 'table': 'dim_tier', 'column': 'tier_name', 'type': 'String', 'after': 'tier_rank'},
  ] -%}
  {%- if execute -%}
    {%- for c in columns if adapter.get_relation(database=none, schema=c.schema, identifier=c.table) -%}
      {%- do run_query('ALTER TABLE ' ~ c.schema ~ '.' ~ c.table ~ ' ADD COLUMN IF NOT EXISTS ' ~ c.column ~ ' ' ~ c.type ~ ' AFTER ' ~ c.after) -%}
    {%- endfor -%}
  {%- endif -%}
  SELECT 1
{%- endmacro %}

{{ config(materialized='view', sql_security='definer', definer='an_assistant_owner') }}
-- 회차 × 오픈 뒤 분 × 결제사 × 수단 × 결과 × 실패 까닭(analytics §8.6.3)
select ev.event_id as event_id, ev.event_label as event_label, {{ named('ev.close_stage', assistant_words('close_stage')) }} as close_stage,
       f.open_minute as open_minute, {{ minute_width('f.open_minute') }} as minute_width,
       {{ named('f.pg', assistant_words('pg')) }} as pg_name, {{ named('f.pay_method', assistant_words('pay_method')) }} as pay_method_name,
       {{ named('f.result', assistant_words('payment_result')) }} as result_name, {{ named('f.failure_category', assistant_words('failure')) }} as failure_name,
       f.attempts as attempts, f.amount as amount
from ({{ assistant_events() }}) as ev
inner join (select * from {{ ref('fct_payment_attempt') }} where {{ current_run() }}) as f on f.event_id = ev.event_id

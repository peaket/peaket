{{ config(materialized='view') }}
-- 분 단위 흐름(analytics §8.2, ADR-0666, F-04-25): 현재 판의 회차 × 오픈 기준 분. 원천은 F1.
-- 오픈 60분 전보다 앞선 분은 −61 한 줄, 60분 뒤는 61 한 줄로 모은다. 몰린 때를 보는 표라 그 밖의 분은 합계만 있으면 된다. 줄의 합은 회차 전체와 같다.
-- 추가 검증으로 보낸 수는 사람에 대한 판단이라 1~4건인 분은 수를 비우고 challenged_hidden을 1로 둔다(§11 '작은 칸 합치기'와 같은 문턱)
select event_id, minute as open_minute, entries, admissions, approved,
       if(sent between 1 and {{ var('small_cell_min') }} - 1, NULL, CAST(sent AS Nullable(UInt64))) as challenged,
       toUInt8(sent between 1 and {{ var('small_cell_min') }} - 1) as challenged_hidden
from (
    select event_id, toInt32(least(greatest(open_minute, -61), 61)) as minute,
           sum(f.entries) as entries, sum(f.admissions) as admissions, sum(f.payments_approved) as approved, sum(f.challenged) as sent
    from {{ ref('fct_onsale_minute') }} as f where {{ current_run('f') }}
    group by event_id, minute
)

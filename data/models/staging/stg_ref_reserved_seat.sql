-- 회차의 유보석이 바뀐 기록(analytics §3.2 brz_ref_reserved_seat, ADR-0720). 회차마다 마지막 판만 고르고, 같은 판이 두 번 실렸어도 한 번만 센다
select distinct r.event_id as event_id, r.tier_id as tier_id, r.changed_at as changed_at, r.change as change
from {{ source('bronze', 'brz_ref_reserved_seat') }} as r
inner join (
    select event_id, max(revision) as last_revision from {{ source('bronze', 'brz_ref_reserved_seat') }} where {{ event_filter() }} group by event_id
) as last on last.event_id = r.event_id and last.last_revision = r.revision
where {{ event_filter('r.event_id') }}

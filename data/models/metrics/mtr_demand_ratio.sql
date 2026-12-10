{{ config(materialized='view') }}
-- 수요 예측 비율 원천(analytics §6.3 끝 문단, ADR-0078 결정 1, ADR-0416 결정 4): 회차별 오픈 30분 전 구독 수와 실제 진입 인원, 최근 2년.
-- ops-svc(an_ops_reader, gold.* 읽기)가 이 회차를 빼고 구독 수가 0.5~2배인 지난 회차를 읽어 '실제 진입 ÷ 오픈 30분 전 구독 수'를 낸다.
-- 현재 판(gold.current_run)만, 구독 수가 0인 회차와 기준 자료가 없어 오픈 시각을 모르는 회차는 뺀다. 사람 단위 행은 없다
select event_id, open_at, subscribers_30m, entrants
from {{ ref('fct_demand_forecast') }}
where {{ current_run() }}
  and subscribers_30m > 0
  and toYear(open_at) >= 2000
  and open_at >= now64(3) - INTERVAL 2 YEAR

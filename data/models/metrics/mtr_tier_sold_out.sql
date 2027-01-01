{{ config(materialized='view') }}
-- 등급별 매진 시각(지표 6, analytics §6.3, F-04-5, ADR-0720): 현재 판의 등급마다 유보석을 뺀 좌석이 처음 모두 나간 오픈 기준 분(없으면 NULL).
-- reserved_known이 0이면 유보석 기록이 없는 옛 회차라, NULL은 '매진되지 않음'이 아니라 '셀 수 없음'이다.
-- 공연 리포트 판매 곡선과 파트너 판매 요약(partner_sales_gold, F-04-7)의 '매진 시각'이 읽는다
{{ tier_sold_out(current_run()) }}

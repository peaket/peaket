-- 분석 저장소의 표 단위 읽기 권한(docs/features/analytics.md §11, OPS-210).
-- 적용 차례: 0001_users.sql → dbt build → 이 파일 → 0003_silver_access.sql.
-- 표·뷰가 생기기 전에는 GRANT가 실패하므로 0001과 나눴다. dbt build 뒤에 한 번 돌린다.

-- 파트너 판매 요약: 자기 테넌트 뷰 하나만 읽는다(테넌트 거르기는 서버가 강제한다).
GRANT SELECT ON gold.partner_sales_gold TO an_partner_reader;

-- 장르별 랭킹 게시 잡: gold.mtr_genre_ranking_daily 뷰 하나만 읽는다.
-- 그 뷰는 장르 랭킹 기능(F-04-5)이 동결되어 아직 없다. 뷰가 생기면 아래 줄의 주석을 풀어 이 파일에 더한다.
-- GRANT SELECT ON gold.mtr_genre_ranking_daily TO an_ranking_reader;

-- 관제 실시간 읽기의 잔여석 계산: 회차 기준 자료(개인정보 없음)만 브론즈에서 더 읽는다.
GRANT SELECT ON bronze.brz_ref_seat_map TO an_rt_reader;

-- 포렌식 리플레이 연구 갈래 내보내기: 실버 7표만 읽는다(trust.behavior_raw·inv는 읽지 않는다).
GRANT SELECT ON silver.slv_queue_entry TO an_forensic_reader;
GRANT SELECT ON silver.slv_purchase_session TO an_forensic_reader;
GRANT SELECT ON silver.slv_hold_attempt TO an_forensic_reader;
GRANT SELECT ON silver.slv_seat_change TO an_forensic_reader;
GRANT SELECT ON silver.slv_payment_attempt TO an_forensic_reader;
GRANT SELECT ON silver.slv_ticket TO an_forensic_reader;
GRANT SELECT ON silver.slv_trust_label TO an_forensic_reader;

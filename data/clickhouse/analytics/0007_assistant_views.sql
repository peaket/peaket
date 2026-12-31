-- 분석 도우미 전용 뷰 열하나의 읽기 권한과 행 정책(docs/features/analytics.md §8.6.3, ADR-0669 결정 3·9, F-04-32).
-- 적용 차례: 0006_assistant_users.sql → dbt build → 이 파일. 뷰가 생기기 전에는 GRANT가 실패한다. 다시 적용해도 같다.
-- 행 정책은 서버가 넘긴 회차(SQL_event_ids, 쉼표로 이은 UUID)의 줄만 보이게 한다. dbt가 뷰를 다시 만들어도 남는다.
-- 정책은 사용자 이름이 아니라 만들 때의 사용자에 묶인다. an_assistant_reader에게만 걸면, 사용자를 지웠다 다시 만들 때
-- 정책이 풀려 모든 회차가 보인다(2026-12-31 24.12에서 확인). 그래서 뷰를 만들고 검사하는 an_transform만 빼고 모두에게 건다.
GRANT SELECT ON gold.ast_event TO an_assistant_reader;
CREATE ROW POLICY OR REPLACE assistant_events ON gold.ast_event USING has(splitByChar(',', getSetting('SQL_event_ids')), event_id) TO ALL EXCEPT an_transform;
GRANT SELECT ON gold.ast_metric TO an_assistant_reader;
CREATE ROW POLICY OR REPLACE assistant_events ON gold.ast_metric USING has(splitByChar(',', getSetting('SQL_event_ids')), event_id) TO ALL EXCEPT an_transform;
GRANT SELECT ON gold.ast_tier TO an_assistant_reader;
CREATE ROW POLICY OR REPLACE assistant_events ON gold.ast_tier USING has(splitByChar(',', getSetting('SQL_event_ids')), event_id) TO ALL EXCEPT an_transform;
GRANT SELECT ON gold.ast_section TO an_assistant_reader;
CREATE ROW POLICY OR REPLACE assistant_events ON gold.ast_section USING has(splitByChar(',', getSetting('SQL_event_ids')), event_id) TO ALL EXCEPT an_transform;
GRANT SELECT ON gold.ast_sales_minute TO an_assistant_reader;
CREATE ROW POLICY OR REPLACE assistant_events ON gold.ast_sales_minute USING has(splitByChar(',', getSetting('SQL_event_ids')), event_id) TO ALL EXCEPT an_transform;
GRANT SELECT ON gold.ast_sales_daily TO an_assistant_reader;
CREATE ROW POLICY OR REPLACE assistant_events ON gold.ast_sales_daily USING has(splitByChar(',', getSetting('SQL_event_ids')), event_id) TO ALL EXCEPT an_transform;
GRANT SELECT ON gold.ast_refund_daily TO an_assistant_reader;
CREATE ROW POLICY OR REPLACE assistant_events ON gold.ast_refund_daily USING has(splitByChar(',', getSetting('SQL_event_ids')), event_id) TO ALL EXCEPT an_transform;
GRANT SELECT ON gold.ast_flow_minute TO an_assistant_reader;
CREATE ROW POLICY OR REPLACE assistant_events ON gold.ast_flow_minute USING has(splitByChar(',', getSetting('SQL_event_ids')), event_id) TO ALL EXCEPT an_transform;
GRANT SELECT ON gold.ast_stage TO an_assistant_reader;
CREATE ROW POLICY OR REPLACE assistant_events ON gold.ast_stage USING has(splitByChar(',', getSetting('SQL_event_ids')), event_id) TO ALL EXCEPT an_transform;
GRANT SELECT ON gold.ast_payment TO an_assistant_reader;
CREATE ROW POLICY OR REPLACE assistant_events ON gold.ast_payment USING has(splitByChar(',', getSetting('SQL_event_ids')), event_id) TO ALL EXCEPT an_transform;
GRANT SELECT ON gold.ast_entry TO an_assistant_reader;
CREATE ROW POLICY OR REPLACE assistant_events ON gold.ast_entry USING has(splitByChar(',', getSetting('SQL_event_ids')), event_id) TO ALL EXCEPT an_transform;

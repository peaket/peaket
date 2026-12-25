-- 파기 작업 inv-partition-purge가 기한이 지난 회차를 찾게 회차 ID와 기한 두 칸만 읽게 한다(docs/data.md '부정 예매 사후 조사의 표' DB 사용자, ST-T24).
-- 0002는 지우기(ALTER TABLE)만 줘서, 지울 회차를 찾는 첫 질의부터 거절됐다. 계정·IP 같은 다른 칸은 여전히 읽지 못한다.
GRANT SELECT(event_id, retain_until) ON inv.inv_request TO inv_purger;
GRANT SELECT(event_id, retain_until) ON inv.inv_step TO inv_purger;
GRANT SELECT(event_id, retain_until) ON inv.inv_behavior TO inv_purger;
GRANT SELECT(event_id, retain_until) ON inv.inv_link TO inv_purger;

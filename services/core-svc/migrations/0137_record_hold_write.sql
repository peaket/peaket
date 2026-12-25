-- 관제가 굿즈 주문·소명에 보전 표시를 걸고 푼다(ADR-0586, docs/data.md §6). 0103은 읽기만 주었다.
-- 고치기는 사유 칸만이다. 표시를 다른 기록으로 옮기거나 건 때를 바꾸지 못한다.
GRANT INSERT, UPDATE ("reason"), DELETE ON "retention"."record_hold" TO "core_app";

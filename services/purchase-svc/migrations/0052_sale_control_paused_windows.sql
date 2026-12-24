-- 최근에 끝난 판매 일시정지 구간 [시작 ms, 끝 ms]의 목록(ADR-0546, docs/data.md sale_control).
-- 정지가 풀릴 때 한 구간을 더하고 1시간 [가정]이 지난 구간은 버린다. 구매 세션 TTL에 정지와 겹친 시간을 돌려줄 때 읽는다.
-- 기본값이 상수라 표를 다시 쓰지 않는다.
ALTER TABLE "sale_control" ADD COLUMN "paused_windows" jsonb DEFAULT '[]'::jsonb NOT NULL;

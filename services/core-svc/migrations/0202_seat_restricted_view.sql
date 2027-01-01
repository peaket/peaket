-- 좌석맵의 '시야 제한'(ADR-0720 결정 1). 이미 저장한 좌석은 모두 표시가 없다.
-- 기본값이 있는 칸 더하기는 표를 다시 쓰지 않는다. 옛 파드는 이 칸을 읽지 않고, 넣을 때 기본값이 들어간다.
ALTER TABLE "seat" ADD COLUMN IF NOT EXISTS "restricted_view" boolean DEFAULT false NOT NULL;

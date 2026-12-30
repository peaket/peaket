-- 발권하지 못해 돌려준 주문의 좌석을 다시 판다(ADR-0675, docs/data.md order_compensation). 회차 취소의 보상은 다시 팔 회차가 없어 빼고 고른다.
-- 이미 끝난 옛 보상도 칸이 비어 있어 첫 바퀴에 좌석이 돌아간다.
ALTER TABLE "order_compensation" ADD COLUMN "seats_returned_at" timestamp with time zone;

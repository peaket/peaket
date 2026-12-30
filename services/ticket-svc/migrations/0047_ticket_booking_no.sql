-- 결제자의 월렛에 보일 예매번호(purchase_order.booking_no, ADR-0388). 발권 때 복사하고, 옛 표와 종이 표는 비워 둔다.
-- 빈 칸을 더하기만 해서 표를 훑거나 오래 잠그지 않는다(docs/devops.md §7.2).
ALTER TABLE ticket ADD COLUMN IF NOT EXISTS booking_no text;

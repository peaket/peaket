-- 판매 승인이 같은 트랜잭션에서 명단의 잠금·파기 시각과 사본 번호를 다시 적는다(ADR-0583 결정 1, ADR-0261 결정 7·9).
-- 관제 역할은 명단을 읽기만 했다. 그 칸 셋만 고치게 하고 이름·파일 해시·올린 사람·구성원은 열지 않는다.
GRANT UPDATE ("locked_at", "destroy_due_at", "copy_seq") ON "sale_eligibility_list" TO core_ops;
--> statement-breakpoint
GRANT USAGE ON SEQUENCE "sale_eligibility_copy_seq" TO core_ops;
--> statement-breakpoint
CREATE POLICY "sale_eligibility_list_ops_update" ON "sale_eligibility_list" FOR UPDATE TO core_ops USING (true) WITH CHECK (true);

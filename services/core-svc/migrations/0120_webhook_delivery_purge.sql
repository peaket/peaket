-- 파트너 웹훅 발송 원장의 보존(docs/data.md §6: 성공·최종 실패 뒤 30일 [가정], ADR-0564).
-- 사건을 만드는 쪽이 생겨 표가 처음으로 쌓인다. 정비 역할이 끝난 행만 골라 지울 수 있게 두 칸만 읽히고 삭제를 연다. 본문은 읽지 못한다.
GRANT SELECT ("id", "finished_at"), DELETE ON "webhook_delivery" TO core_maintenance;
--> statement-breakpoint
CREATE POLICY "webhook_delivery_maintenance_read" ON "webhook_delivery" FOR SELECT TO core_maintenance
  USING ("finished_at" IS NOT NULL);
--> statement-breakpoint
CREATE POLICY "webhook_delivery_maintenance_delete" ON "webhook_delivery" FOR DELETE TO core_maintenance
  USING ("finished_at" IS NOT NULL);

-- 지급 건을 처음 보낸 요청의 멱등키와 시각(ADR-0568, docs/features/settlement.md §5.2). 답을 모르면 이 요청 그대로만 다시 보낸다.
-- 빈 칸을 더하는 일이라 표를 훑지 않는다(docs/devops.md §7.2). 토스 지급대행은 켠 적이 없어 옛 행을 채울 것이 없다.
ALTER TABLE "payout" ADD COLUMN "send_key" text;
--> statement-breakpoint
ALTER TABLE "payout" ADD COLUMN "sent_at" timestamp with time zone;

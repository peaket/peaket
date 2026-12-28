-- 단말기가 마지막으로 카드를 거절한 시각(ADR-0648, docs/features/box-office.md §5). 거절은 판매를 끝내지 않아 상태를 바꾸지 않고 시각만 둔다.
ALTER TABLE "walkup_sale" ADD COLUMN "card_declined_at" timestamp with time zone;

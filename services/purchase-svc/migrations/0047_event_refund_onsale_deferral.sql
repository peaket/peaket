-- 회차 취소·연기 일괄 환불의 온세일 윈도우 미룸(GAT-120 잔여, ADR-0404, ADR-0069 결정 10, docs/devops.md §8.2 '배경 작업 미루기').
-- 표 정의는 src/modules/refund/adapters/db/schema.ts다. 앞 스냅샷(0043~0045)을 drizzle-kit이 읽지 못해 SQL과 스냅샷 meta/0047_snapshot.json을 손으로 맞췄다(감독이 준 번호 0047).
-- onsale_deferred_since는 미룸을 시작한 시각(이어진 창 동안 70분 상한을 여기서 센다), onsale_deferred_until은 새 묶음을 다시 볼 시각이다.
-- 진행률 쓰기는 이 두 칸을 건드리지 않는다. 운영에 나가기 전이라 트랜잭션 안에서 만든다(docs/devops.md §7.2).
ALTER TABLE "event_cancellation_request" ADD COLUMN "onsale_deferred_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "event_cancellation_request" ADD COLUMN "onsale_deferred_until" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "event_cancellation_request" ADD CONSTRAINT "event_cancellation_onsale_deferral_check" CHECK (("event_cancellation_request"."onsale_deferred_since" is null) = ("event_cancellation_request"."onsale_deferred_until" is null));

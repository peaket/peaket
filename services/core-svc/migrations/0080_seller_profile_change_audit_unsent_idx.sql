-- peaket:no-transaction
-- F-07-9-audit 판매자 정보 결정의 아직 보내지 못한 감사 기록 부분 인덱스(docs/data.md seller_profile_change, J-T43 ⑦).
-- core relay 재전송 고리(seller-change-audit-send)와 지표 seller_change_audit_unsent_oldest_seconds가 미전송 결정을 결정 시각 차례로 읽는다
-- (DrizzlePromoterStore.listUnsentSellerChangeAudits·sellerChangeAuditBacklog). 보낸 행이 대부분이라 미전송만 담는다. 칸은 0079가 더한다.
-- 트랜잭션 밖에서 CONCURRENTLY로 만든다(docs/devops.md §7.2 '트랜잭션 밖 단계'·§7.3). IF NOT EXISTS라 다시 돌려도 같은 결과다.
-- 다만 CONCURRENTLY가 도중에 실패해 INVALID 인덱스가 남으면 IF NOT EXISTS가 그것을 건너뛰므로, 그때는 DROP INDEX CONCURRENTLY로 지운 뒤 다시 돌린다.
CREATE INDEX CONCURRENTLY IF NOT EXISTS "seller_profile_change_audit_unsent_idx" ON "seller_profile_change" USING btree ("decided_at") WHERE "seller_profile_change"."decided_at" is not null and "seller_profile_change"."audit_sent_at" is null and "seller_profile_change"."audit_failed_at" is null;

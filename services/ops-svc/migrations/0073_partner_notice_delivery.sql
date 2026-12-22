-- 파트너 긴급 공지를 core-svc로 넘기는 표시(SCR-068, ADR-0518 결정 1·8, docs/data.md partner_notice).
-- delivery_status: PENDING(보내는 중) → DELIVERED(core-svc가 받았다고 답함) 또는 NOT_DELIVERED(24시간 [가정] 안에 넘기지 못해 끝냄).
-- delivery_next_at: 다시 보내는 고리가 그 행을 잡은 뒤 다음에 볼 시각(파드 여럿이 같은 공지를 겹쳐 보내지 않게 한다).
-- 이미 저장된 공지는 전달된 적이 없으므로 NOT_DELIVERED다(옛 공지가 새로 뜨지 않게). 상수 기본값이라 표를 다시 쓰지 않는다.
ALTER TABLE partner_notice ADD COLUMN IF NOT EXISTS delivery_status text NOT NULL DEFAULT 'NOT_DELIVERED';
--> statement-breakpoint
-- 그 뒤에 넣는 행은 PENDING에서 시작한다. 이 칸을 모르는 옛 판의 파드가 넣은 공지도 새 파드의 고리가 넘긴다. 칸 더하기와 같은 트랜잭션이라 그 사이에 들어온 행이 없다.
ALTER TABLE partner_notice ALTER COLUMN delivery_status SET DEFAULT 'PENDING';
--> statement-breakpoint
ALTER TABLE partner_notice ADD COLUMN IF NOT EXISTS delivery_next_at timestamptz;
--> statement-breakpoint
-- 표를 잠그고 훑지 않게 NOT VALID로 더한다. 검증은 0074가 따로 한다(docs/devops.md §7.2).
ALTER TABLE partner_notice DROP CONSTRAINT IF EXISTS partner_notice_delivery_status_check;
--> statement-breakpoint
ALTER TABLE partner_notice ADD CONSTRAINT partner_notice_delivery_status_check CHECK (delivery_status in ('PENDING', 'DELIVERED', 'NOT_DELIVERED')) NOT VALID;

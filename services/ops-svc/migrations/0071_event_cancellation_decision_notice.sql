-- 회차 취소 판정을 파트너 알림으로 보내는 표시(SCR-062, ADR-0517 결정 3·6, docs/data.md event_cancellation_request, transfer-refund §5).
-- decision_notice_sent_at: core-svc가 판정 알림(POST /internal/v1/notify/event-cancellation-decisions)을 받았다고 답한 시각. 비어 있으면 1분 [가정]마다 다시 보낸다.
-- decision_notice_next_at: 다시 보내는 고리가 그 행을 잡은 뒤 다음에 볼 시각(파드 여럿이 같은 행을 겹쳐 보내지 않게 한다. 4xx는 10분 [가정] 뒤로 미룬다).
-- 두 칸 다 빈 값 허용이라 표를 다시 쓰지 않는다. 옛 판의 코드는 이 칸을 모르고, 보낼 대상은 요청의 상태로 고르므로 함께 돌아도 된다.
ALTER TABLE event_cancellation_request ADD COLUMN IF NOT EXISTS decision_notice_sent_at timestamptz;
--> statement-breakpoint
ALTER TABLE event_cancellation_request ADD COLUMN IF NOT EXISTS decision_notice_next_at timestamptz;
--> statement-breakpoint
-- 이미 끝난 판정은 보낸 것으로 적고 시작한다(옛 일이 새 알림으로 뜨지 않게). 칸 더하기와 같은 트랜잭션이라 그 사이에 끝나는 요청이 없다.
-- 일괄 환불 시작의 답을 아직 못 받은 확정(refund_job_state 빔)은 끝난 것이 아니므로 빼고, 끝난 뒤 보낸다. 요청은 하루 몇 건이라 한 번에 고친다.
UPDATE event_cancellation_request SET decision_notice_sent_at = now()
 WHERE decision_notice_sent_at IS NULL
   AND (status = 'REJECTED' OR (refund_job_state IS NOT NULL AND status IN ('APPROVED', 'RUNNING', 'PAUSED', 'REFUND_WINDOW', 'COMPLETED')));

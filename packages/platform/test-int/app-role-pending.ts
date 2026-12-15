// 아직 앱 역할로 돌지 못해 슈퍼유저로 도는 통합 시험 파일과 까닭(F-09-2, BAS-060 FAG ⑦, 계획 docs/review/plans/FIX-app-role-grants-2026-12-14.md §3.4).
// 이 목록은 줄기만 한다. 새 시험 파일을 더하지 않는다. 서비스 문장의 권한이 빠진 것은 여기에 적지 않고 db/roles.sql을 고친다.
// 이름은 저장소 뿌리에서 본 경로다.
// 2026-12-16 CI 첫 실제 실행에서 드러난 파일들이다. 모두 시험만 쓰는 표·시퀀스·트리거·test_hooks 스키마를 서비스 연결로
// 만지거나, 검증하려고 서비스 연결로 Outbox·감사 표를 직접 읽거나 시험 정리로 지우기 권한 밖 행을 지우는 경우다.
// 서비스 문장에 권한이 빠진 탓이 아니다(그런 것은 db/roles.sql에서 고친다).
export const PENDING: Readonly<Record<string, string>> = {
  'services/identity-svc/test-int/device-approval.int.test.ts': '시험이 서비스 연결로 Outbox를 읽고 scanner_session 행을 지운다(앱 역할은 지우기 권한이 없다)',
  'services/identity-svc/test-int/device-sessions.int.test.ts': '시험이 서비스 연결로 Outbox를 직접 읽는다(앱 역할은 Outbox 넣기만 한다)',
  'services/identity-svc/test-int/link-proposal.int.test.ts': '시험이 서비스 연결로 Outbox를 직접 읽는다(앱 역할은 Outbox 넣기만 한다)',
  'services/identity-svc/test-int/login-methods.int.test.ts': '시험이 서비스 연결로 Outbox를 직접 읽는다(앱 역할은 Outbox 넣기만 한다)',
  'services/identity-svc/test-int/merge.int.test.ts': '시험이 서비스 연결로 Outbox를 직접 읽는다(앱 역할은 Outbox 넣기만 한다)',
  'services/identity-svc/test-int/partner-account-security.int.test.ts': '시험이 서비스 연결로 Outbox를 직접 읽는다(앱 역할은 Outbox 넣기만 한다)',
  'services/identity-svc/test-int/scanner-sessions-self.int.test.ts': '시험이 서비스 연결로 Outbox를 직접 읽는다(앱 역할은 Outbox 넣기만 한다)',
  'services/identity-svc/test-int/session-store.int.test.ts': '시험이 서비스 연결로 Outbox를 직접 읽는다(앱 역할은 Outbox 넣기만 한다)',
  'services/identity-svc/test-int/staff-invitations.int.test.ts': '시험이 서비스 연결로 Outbox를 읽고 0036 마이그레이션 SQL을 다시 적용한다',
  'services/identity-svc/test-int/staff-screens-wiring.int.test.ts': '시험이 서비스 연결로 Outbox를 직접 읽는다(앱 역할은 Outbox 넣기만 한다)',
  'services/identity-svc/test-int/verification-keys.int.test.ts': '시험이 서비스 연결로 Outbox를 직접 읽는다(앱 역할은 Outbox 넣기만 한다)',
  'services/identity-svc/test-int/withdrawal-participant.int.test.ts': '시험이 서비스 연결로 Outbox를 직접 읽는다(앱 역할은 Outbox 넣기만 한다)',
  'services/identity-svc/test-int/withdrawal.int.test.ts': '시험이 서비스 연결로 Outbox를 직접 읽는다(앱 역할은 Outbox 넣기만 한다)',

  'services/payment-svc/test-int/compensation-transfer.int.test.ts': '시험이 서비스 연결로 settlement_statement_audit을 직접 읽는다',
  'services/payment-svc/test-int/payment-cancel-refund-account.int.test.ts': '시험이 만든 장애 주입 시퀀스 m47_payment_finish_seq를 서비스 연결 트리거가 읽는다',
  'services/payment-svc/test-int/payment-confirm-runner.int.test.ts': '시험이 test_hooks 스키마 트리거로 장애를 주입해 서비스 역할이 test_hooks에 닿지 못한다',
  'services/payment-svc/test-int/payment-grpc.int.test.ts': '시험이 test_hooks 스키마 트리거로 장애를 주입해 서비스 역할이 test_hooks에 닿지 못한다',
  'services/payment-svc/test-int/payment-unknown-resolver.int.test.ts': '시험이 test_hooks 스키마 트리거로 장애를 주입해 서비스 역할이 test_hooks에 닿지 못한다',
  'services/payment-svc/test-int/payment-webhook.int.test.ts': '시험이 test_hooks 스키마 트리거로 장애를 주입하고 정비용 웹훅 기록 지우기를 서비스 연결로 돌린다',
  'services/payment-svc/test-int/settlement-a1v.int.test.ts': '시험이 서비스 연결로 settlement_statement_audit을 직접 읽는다',
  'services/payment-svc/test-int/settlement-cancel-race.int.test.ts': '시험이 서비스 연결로 Outbox와 payout_retry_audit을 직접 읽는다',
  'services/payment-svc/test-int/settlement-expiry.int.test.ts': '시험이 서비스 연결로 Outbox·payout_batch_audit·peaket_migration을 직접 읽는다',
  'services/payment-svc/test-int/settlement-flow.int.test.ts': '시험이 test_hooks 스키마 트리거로 장애를 주입해 서비스 역할이 test_hooks에 닿지 못한다',
  'services/payment-svc/test-int/settlement-portone.int.test.ts': '시험이 test_hooks 스키마 트리거로 장애를 주입해 서비스 역할이 test_hooks에 닿지 못한다',
  'services/payment-svc/test-int/settlement-recalculation.int.test.ts': '시험이 서비스 연결로 Outbox를 직접 읽는다(앱 역할은 Outbox 넣기만 한다)',
  'services/payment-svc/test-int/settlement-release-race.int.test.ts': '시험이 서비스 연결로 payout_batch_audit을 직접 읽는다',
  'services/payment-svc/test-int/settlement-toss-payout.int.test.ts': '시험이 서비스 연결로 Outbox와 payout_retry_audit을 직접 읽는다',
  'services/payment-svc/test-int/settlement.int.test.ts': '시험이 서비스 연결로 payout_batch_audit을 직접 읽는다',

  'services/purchase-svc/test-int/cancellation.int.test.ts': '시험이 서비스 연결로 Outbox를 읽고 장애 주입 시퀀스 m47_purchase_finish_seq를 쓴다',
  'services/purchase-svc/test-int/compensation-records.int.test.ts': '시험이 서비스 연결로 order_item을 지우고 장애 주입 시퀀스 f078_late_compensation_hits를 쓴다',
  'services/purchase-svc/test-int/event-cancel-r-t24.int.test.ts': '시험이 서비스 연결로 Outbox를 직접 읽는다(앱 역할은 Outbox 넣기만 한다)',
  'services/purchase-svc/test-int/order-expiry.int.test.ts': '시험이 만든 감사 표 expiry_audit 트리거가 서비스 역할의 쓰기를 막는다',
  'services/purchase-svc/test-int/payment-model.int.test.ts': '시험의 결제 모델이 서비스 연결로 Outbox를 직접 읽는다',
  'services/purchase-svc/test-int/payment-results.int.test.ts': '시험이 만든 감사 표 pr_audit 트리거가 서비스 역할의 쓰기를 막는다',
  'services/purchase-svc/test-int/priority-grant-sync-cursor.int.test.ts': '시험이 서비스 연결로 priority_grant 행을 지운다(앱 역할은 지우기 권한이 없다)',
  'services/purchase-svc/test-int/refund-account.int.test.ts': '시험이 서비스 연결로 Outbox를 직접 읽는다(앱 역할은 Outbox 넣기만 한다)',
  'services/purchase-svc/test-int/saga-db.int.test.ts': '시험이 만든 감사 표 saga_audit 트리거가 서비스 역할의 쓰기를 막는다',
  'services/purchase-svc/test-int/seat-model.int.test.ts': '시험이 만든 느린 넣기 표 mbt_slow_insert와 트리거가 서비스 역할의 쓰기를 막는다',
  'services/purchase-svc/test-int/ticket-issue.int.test.ts': '시험이 만든 감사 표 ti_audit 트리거가 서비스 역할의 쓰기를 막는다',

  'services/ticket-svc/test-int/booth-reissue.int.test.ts': '시험이 만든 장애 주입 표 f0512_change_fault를 서비스 연결로 읽고 쓴다',
  'services/ticket-svc/test-int/entry-close.int.test.ts': '시험이 만든 장애 주입 표 f056_hold_target·f056_fault_target을 서비스 연결로 만진다',
  'services/ticket-svc/test-int/scanner-f054.int.test.ts': '시험이 만든 장애 주입 시퀀스 f054_policy_fault_seq를 서비스 연결 트리거가 읽는다',
  'services/ticket-svc/test-int/scanner-f055.int.test.ts': '시험이 만든 장애 주입 표·시퀀스 f055_fault_target·f055_fault_seq를 서비스 연결 트리거가 읽는다',
  'services/ticket-svc/test-int/scanner-fraud-lock.int.test.ts': '시험이 서비스 연결로 Outbox를 직접 읽는다(앱 역할은 Outbox 넣기만 한다)',
  'services/ticket-svc/test-int/scanner-shift.int.test.ts': '시험이 만든 account·staff_assignment·scanner_session 표를 서비스 연결로 넣고 읽는다',
  'services/ticket-svc/test-int/scanner.int.test.ts': '시험이 만든 account·staff_assignment·scanner_session 표를 서비스 연결로 넣고 읽는다',
  'services/ticket-svc/test-int/ticket-event-outbox.int.test.ts': '시험이 서비스 연결로 Outbox를 직접 읽는다(앱 역할은 Outbox 넣기만 한다)',
  'services/ticket-svc/test-int/transfer-f0511.int.test.ts': '시험이 서비스 연결로 Outbox를 직접 읽는다(앱 역할은 Outbox 넣기만 한다)',
};

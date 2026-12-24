// payment-svc 릴레이가 도는 payment 표 보존 지우기(F-01-11 OPS-140, docs/observability.md §5, docs/data.md §2 '큰 원장 표의 보존 삭제').
// 나누지 않는 원장 표 하나(payment)와 그 자식 셋을 5년(윤년을 넉넉히 더한 5×366일) 뒤 정비 시간에 지운다.
// 지운 뒤 maintenance_retention_incomplete·maintenance_retention_overdue_seconds를 {service, table}로 낸다(retentionTask).
import { type Clock, type Database, type MaintenanceMetrics, type MaintenanceTask, recordErasure, retentionTask, type RetentionSpec } from '@peaket/platform';

/**
 * 법정 5년보다 짧아지지 않게 잡은 보수적 상한 [가정]. 달력 5년은 윤년에 따라 1,826~1,827일이라
 * 5×365일은 윤년에 하루 일찍 지울 수 있다. 소유자가 달력 기준을 원하면 이 상수만 바꾼다(계획 §7 열린 질문 1).
 */
export const PAYMENT_RETENTION_MS = 5 * 366 * 24 * 60 * 60 * 1000;

/** payment와 부모를 가리키는 자식 셋. 자식은 부모보다 먼저 지운다(retentionTask의 deleteExpiredRows 순서) */
export const PAYMENT_RETENTION_SPEC: RetentionSpec = {
  table: 'payment',
  children: [
    { table: 'payment_event', column: 'payment_id' },
    { table: 'payment_confirm_job', column: 'payment_id' },
    { table: 'payment_cancel', column: 'payment_id' },
  ],
  retentionMs: PAYMENT_RETENTION_MS,
};

/**
 * payment 보존 지우기 일 하나. 정비 역할 연결(PEAKET_MAINTENANCE_DATABASE_URL, PgBouncer를 거치지 않는다)로 돈다.
 * 지운 결과는 릴레이 프로세스의 MaintenanceMetrics에 {service: 'payment-svc', table: 'payment'}로 적힌다.
 */
export function paymentRetentionTasks(database: Database, clock: Clock, metrics: MaintenanceMetrics): MaintenanceTask[] {
  return [retentionTask(database, clock, PAYMENT_RETENTION_SPEC, {
      metrics,
      // 지운 결제 ID를 같은 트랜잭션에서 파기 기록으로 남긴다(ADR-0555)
      onDeleted: (tx, ids) => recordErasure(tx, clock, { service: 'payment-svc', target: 'payment', basis: 'RETENTION_EXPIRED', refs: ids, erasedAt: clock.now() }, 'function'),
    })];
}

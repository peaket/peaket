// 공연예술통합전산망 1일 전송이 읽는 payment 대사 완료 원장(F-07-16 G-1, ADR-0434 결정 1·4·5).
// payment-svc는 표 수를 모르므로 금액·건수·대사 상태만 준다. 표 수는 purchase-svc가 준다.
import type { PgName } from './payment-gateway.js';

/** 그날 결제사 하나의 대사 실행 상태(reconciliation_run.status) */
export type ReconciledLedgerRunStatus = 'RUNNING' | 'DONE' | 'FAILED';

/** 회차 하나의 그날 payment 원장 합. 금액 단위는 원이다 */
export interface ReconciledLedgerEvent {
  eventId: string;
  approvedCount: number;
  approvedAmount: number;
  refundedCount: number;
  refundedAmount: number;
}

export type ReconciledLedgerDay =
  | { reconciled: true; events: ReconciledLedgerEvent[] }
  | { reconciled: false };

/** payment DB 읽기 포트. 날짜는 KST YYYY-MM-DD다 */
export interface ReconciledLedgerReader {
  /** 그날 결제사별 대사 실행 상태. 행이 없는 결제사는 맵에 없다 */
  runsFor(reportDate: string): Promise<ReadonlyMap<PgName, ReconciledLedgerRunStatus>>;
  /** 그날 승인·환급을 회차별로 합친다. eventId 오름차순이 아니어도 된다(유스케이스가 정렬한다) */
  totals(reportDate: string): Promise<readonly ReconciledLedgerEvent[]>;
}

/** KST 날짜 모양(YYYY-MM-DD)이고 실제 달력에 있는 날인가. 시각·시간대가 붙은 값은 받지 않는다 */
export function isKstDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number) as [number, number, number];
  const at = new Date(Date.UTC(y, m - 1, d));
  return at.getUTCFullYear() === y && at.getUTCMonth() === m - 1 && at.getUTCDate() === d;
}

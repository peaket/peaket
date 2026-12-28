// SCR-049 확인 요청 전에 보이는 정산서(d5 §7.10 ③): 지금 확정돼 묶일 것과, 보류·이의로 빠지는 것.
import type { StatementRow } from './settlement-payout';

export interface RequestPreview {
  included: readonly StatementRow[];
  excluded: readonly StatementRow[];
  includedAmount: number;
}

const EXCLUDED: ReadonlySet<string> = new Set(['HELD', 'DISPUTED', 'NOTIFIED', 'CALCULATED']);

/** 이미 다른 묶음에 든 정산서는 이번 요청과 관계없다. 확정 전(이의 기한 중)인 것도 이번에는 빠진다 */
export function requestPreview(statements: readonly StatementRow[]): RequestPreview {
  const free = statements.filter((s) => s.payoutBatchId === null);
  const included = free.filter((s) => s.status === 'CONFIRMED');
  return { included, excluded: free.filter((s) => EXCLUDED.has(s.status)), includedAmount: included.reduce((sum, s) => sum + s.payoutAmount, 0) };
}

// 지급에 쓸 수 있는 결제사 잔액(settlement §5.1·§5.3·§6). 묶음 만들기와 잔액 부족 보류의 다시 판정이 같은 값을 본다.
import { type Pg, type PgStore, SettlementProblem } from '../domain/settlement.js';
import { portoneLedgerBalance } from './portone-payouts.js';
import type { SettlementDeps } from './settlement-deps.js';

export type PayoutBalanceDeps = Pick<SettlementDeps, 'store' | 'pgBalance' | 'portone'>;

/** 지급 묶음 총액과 견줄 결제사 잔액. 견줄 원천이 없으면 available은 undefined. 잔액 원천이 답하지 않으면 503을 던진다 */
export async function availablePayoutBalance(
  d: PayoutBalanceDeps,
  input: { pg: Pg; pgStore: PgStore; portoneBalance?: { amount: number; observedAt: string } | undefined },
  now: Date,
): Promise<{ available: number | undefined; portoneLedger: number | undefined; tossAvailable: number | undefined }> {
  let tossBalance: { availableAmount: number; pendingAmount: number } | undefined;
  if (input.pg === 'TOSS' && d.pgBalance) {
    try {
      tossBalance = await d.pgBalance.available({ pg: 'TOSS', pgStore: input.pgStore });
    } catch {
      // 잔액을 읽지 못하면 지급 묶음을 만들지 않는다(settlement §5.1). 정산서 상태도 바꾸지 않는다.
      throw new SettlementProblem('pg-balance-unavailable', 503, '결제사 잔액을 확인할 수 없습니다');
    }
  }
  // 포트원은 operator 입력값과 이체 원장 계산값 가운데 작은 값으로 판정한다(F-07-7 I-15 (a), ADR-0370 결정 8 ③). 원장을 읽지 못하면 묶음을 만들지 않는다
  let portoneLedger: number | undefined;
  if (input.pg === 'PORTONE' && d.portone) {
    try {
      portoneLedger = await portoneLedgerBalance(d.portone, now);
    } catch {
      throw new SettlementProblem('pg-balance-unavailable', 503, '결제사 잔액을 확인할 수 없습니다');
    }
  }
  // 토스는 결제사에 이미 예약된 끝나지 않은 지급을 더해 견준다(settlement §5.1·§6, ADR-0369 결정 7)
  const reserved = input.pg === 'TOSS' && tossBalance ? await d.store.sumUnfinishedTossPayouts(input.pgStore) : 0;
  const operatorBalance = input.portoneBalance?.amount;
  const portoneAvailable = operatorBalance === undefined ? undefined : portoneLedger === undefined ? operatorBalance : Math.min(operatorBalance, portoneLedger);
  const available = input.pg === 'PORTONE' ? portoneAvailable : tossBalance === undefined ? undefined : tossBalance.availableAmount - reserved;
  return { available, portoneLedger, tossAvailable: tossBalance?.availableAmount };
}

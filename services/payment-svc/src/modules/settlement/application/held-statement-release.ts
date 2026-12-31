// 사유가 풀린 보류를 다시 확정하고, 지급일을 놓친 확정 정산서를 다음 지급일로 옮긴다(docs/planning/03 §2.12 T8, settlement §5.1·§6, ADR-0673).
// 정산 일꾼이 30분 [가정]마다 부른다. 여기서 풀지 않으면 파트너는 돈을 받지 못한 채 남는다.
import { ProblemError } from '@peaket/platform';
import { earliestPayoutDate } from '../domain/bank-calendar.js';
import { kstDateKey } from '../domain/business-calendar.js';
import { payoutEvent, type Pg, PG_STORES, type PgStore, SettlementProblem, type StatementRecord } from '../domain/settlement.js';
import type { EventRecalculations } from './event-recalculation.js';
import { availablePayoutBalance } from './payout-balance.js';
import { payoutHoldReason, sum, suspendedEventIds } from './payout-batch-rules.js';
import type { SettlementDeps } from './settlement-deps.js';
import type { StatementConfirmation } from './statement-confirmation.js';
import { holidaysOf, statementAudit } from './statement-transitions.js';

export type HeldStatementReleaseDeps = Pick<SettlementDeps, 'store' | 'saleSuspensions' | 'pgBalance' | 'portone' | 'clock' | 'holidays'>;

export class HeldStatementRelease {
  constructor(
    private readonly d: HeldStatementReleaseDeps,
    private readonly confirmation: Pick<StatementConfirmation, 'reconfirmStatement'>,
    private readonly recalculations: () => Pick<EventRecalculations, 'pendingFor'>,
  ) {}

  /** 지급 묶음이 다시 보류하지 않을 정산서만 푼다. 그래서 풀렸다가 다시 보류되기를 되풀이하지 않는다 */
  async releaseResolvedHolds(limit = 500): Promise<{ released: number }> {
    const now = new Date(this.d.clock.now());
    const held = await this.d.store.listStatements({ status: 'HELD', limit });
    const suspended = await suspendedEventIds(this.d.saleSuspensions, held);
    const payable: StatementRecord[] = [];
    for (const s of held) {
      const reason = await payoutHoldReason(this.d.store, s, { recalculationPending: (await this.recalculations().pendingFor(s)) !== undefined, suspended, now });
      if (reason === undefined) payable.push(s);
    }
    const funded = await this.#withoutShortBalance(payable, now);
    let released = 0;
    for (const s of funded) if (await this.#reconfirm(s)) released += 1;
    return { released };
  }

  /** 잔액이 모자라 보류한 정산서는 같은 상점의 것을 모두 줄 만큼 잔액이 찼을 때만 남긴다(묶음의 잔액 판정과 같다) */
  async #withoutShortBalance(statements: readonly StatementRecord[], now: Date): Promise<StatementRecord[]> {
    const funded = statements.filter((s) => s.holdReason !== 'BALANCE');
    const short = statements.filter((s) => s.holdReason === 'BALANCE');
    for (const pg of ['TOSS', 'PORTONE'] as const) {
      for (const pgStore of PG_STORES) {
        const rows = short.filter((s) => s.pg === pg && s.pgStore === pgStore);
        if (rows.length > 0 && (await this.#isFunded({ pg, pgStore }, rows, now))) funded.push(...rows);
      }
    }
    return funded;
  }

  async #isFunded({ pg, pgStore }: { pg: Pg; pgStore: PgStore }, rows: readonly StatementRecord[], now: Date): Promise<boolean> {
    const balance = await availablePayoutBalance(this.d, { pg, pgStore }, now);
    const available = pg === 'PORTONE' ? balance.portoneLedger : balance.available;
    // 잔액을 읽을 길이 없으면(포트원 플랫폼 꺼짐) 하루 뒤 다시 묶음에 넣어 operator가 적는 잔액으로 판정한다
    if (available === undefined) return rows.every((s) => kstDateKey(s.updatedAt) < kstDateKey(now));
    return available >= sum(rows.map((s) => ({ amount: s.payoutAmount })));
  }

  async #reconfirm(s: StatementRecord): Promise<boolean> {
    try {
      await this.confirmation.reconfirmStatement(s.statementId, { actor: 'system', reason: 'hold-resolved', evidence: { balanceConfirmed: true, saleResumed: true } });
      return true;
    } catch (e) {
      // 사유가 덜 풀렸거나 다른 전이가 먼저 썼다. 다음 점검이 다시 본다
      if ((e instanceof ProblemError || e instanceof SettlementProblem) && e.status === 409) return false;
      throw e;
    }
  }

  /** 지급일이 오늘이거나 지났는데 어느 묶음에도 들지 못한 확정 정산서의 지급일을 옮기고 새 지급일을 알린다(ADR-0682 결정 4). 묶음은 지급일이 꼭 맞는 정산서만 모은다 */
  async movePastPayoutDates(limit = 500): Promise<{ moved: number }> {
    const now = new Date(this.d.clock.now());
    const payoutDate = earliestPayoutDate(now, holidaysOf(this.d));
    let moved = 0;
    for (const s of await this.d.store.listMissedPayouts(kstDateKey(now), limit)) {
      const audit = statementAudit(this.d.clock, s.statementId, 'CONFIRMED', 'CONFIRMED', 'payout-date-moved', 'system', now);
      const written = await this.d.store.transitionStatement({ statementId: s.statementId, from: ['CONFIRMED'], to: 'CONFIRMED', set: { payoutDate }, expect: { unbatched: true }, updatedAt: now, audits: [audit], events: [{ ...payoutEvent({ ...s, payoutDate, updatedAt: now }, 'PAYOUT_HELD', s.payoutAmount, now, audit.auditId), postponedTo: payoutDate }] });
      if (written) moved += 1;
    }
    return { moved };
  }
}

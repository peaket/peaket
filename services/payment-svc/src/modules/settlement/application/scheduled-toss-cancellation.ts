// 이미 접수된 토스 예약지급의 취소와 다시 시도(settlement §5.2·§12, ADR-0370 결정 6, F-07-7 I-06).
import { payoutEvent, type PayoutRecord, type PgStore, type StatementRecord } from '../domain/settlement.js';
import { caseOf } from './case-request.js';
import { kstDateOf } from './portone-payouts.js';
import type { SettlementDeps } from './settlement-deps.js';
import { errorReason } from './settlement-problems.js';
import { statementAudit } from './statement-transitions.js';

export type ScheduledTossCancellationDeps = Pick<SettlementDeps, 'store' | 'clock' | 'log' | 'tossTransport'>;

export class ScheduledTossCancellation {
  constructor(private readonly d: ScheduledTossCancellationDeps) {}

  #now(): Date {
    return new Date(this.d.clock.now());
  }

  /**
   * 이미 접수된 토스 예약지급 취소(F-07-7 I-06, ADR-0370 결정 6, settlement §5.2·§12). 그 파트너(·상점)의 SCHEDULED 토스 정산서 가운데 지급일 ≤ payoutDateThrough이고
   * 살아 있는 지급 건이 모두 REQUESTED인 것만 지급 건마다 취소를 부른다. 모두 취소되면 지급 건 CANCELED·T10 HELD·PAYOUT_HELD를 한 쓰기에,
   * 일부만 취소되면 취소된 것만 CANCELED로 쓰고 정산서는 그대로 두며 CS PAYOUT_ERROR(사건 키 payout-cancel:{정산서 ID})다.
   */
  async cancelScheduledTossPayouts(input: {
    promoterId: string;
    pgStore?: PgStore;
    /** RECALCULATION: 회차 취소·연기 다시 계산(F-07-8, T10의 보류 사유도 RECALCULATION) */
    reason: 'KYC' | 'ACCOUNT_CHANGE' | 'RECALCULATION';
    payoutDateThrough?: string;
    /** 주면 그 정산서만(F-07-8) */
    statementIds?: readonly string[];
  }): Promise<{ cancelled: number; waiting: number }> {
    const toss = this.d.tossTransport;
    const targets = (await this.d.store.listStatementsOfPromoter(input.promoterId, 'TOSS', ['SCHEDULED'])).filter(
      (s) =>
        (input.pgStore === undefined || s.pgStore === input.pgStore) &&
        (input.payoutDateThrough === undefined || (s.payoutDate !== null && s.payoutDate <= input.payoutDateThrough)) &&
        (input.statementIds === undefined || input.statementIds.includes(s.statementId)) &&
        s.payoutBatchId !== null,
    );
    let cancelled = 0;
    let waiting = 0;
    for (const s of targets) {
      const live = (await this.d.store.listPayouts(s.payoutBatchId!)).filter((p) => p.statementId === s.statementId && p.status !== 'CANCELED' && p.status !== 'FAILED');
      if (live.length === 0) continue;
      if (live.some((p) => p.status !== 'REQUESTED' || p.pgPayoutId === null)) {
        waiting += 1;
        continue;
      }
      if (!toss) continue;
      const done: PayoutRecord[] = [];
      for (const p of live) {
        try {
          await toss.cancelPayout(s.pgStore, p.pgPayoutId!);
          done.push(p);
        } catch (e) {
          this.d.log?.payoutJobFailed?.({ job: 'scheduled-payout-cancel', pgStore: s.pgStore, reason: errorReason(e), at: this.#now() });
        }
      }
      if (done.length === 0) continue;
      const now = this.#now();
      const payoutUpdates = done.map((p) => ({ payoutId: p.payoutId, from: ['REQUESTED'] as PayoutRecord['status'][], set: { status: 'CANCELED' as const, updatedAt: now } }));
      if (done.length < live.length) {
        await this.d.store.writePayoutChanges({ payoutUpdates, caseRequests: [caseOf('PAYOUT_ERROR', s.statementId, `payout-cancel:${s.statementId}`, now)] });
        continue;
      }
      const audit = statementAudit(this.d.clock, s.statementId, 'SCHEDULED', 'HELD', `scheduled-payout-cancelled:${input.reason}`, 'system', now);
      const held: StatementRecord = { ...s, status: 'HELD', holdReason: input.reason, updatedAt: now };
      const res = await this.d.store.writePayoutChanges({
        payoutUpdates,
        transitions: [{ statementId: s.statementId, from: ['SCHEDULED'], to: 'HELD', set: { holdReason: input.reason }, expect: { noLivePayout: true }, updatedAt: now, audits: [audit], events: [payoutEvent(held, 'PAYOUT_HELD', s.payoutAmount, now, audit.auditId)] }],
      });
      if (res.ok) {
        cancelled += 1;
        continue;
      }
      // 취소하는 사이 실패한 조각이 다시 보내졌다(ADR-0466): 정산서는 두고 취소한 것만 한 건씩 적는다. 적지 않으면 다음 바퀴가 같은 예약을 또 취소하려다 실패한다
      for (const update of payoutUpdates) await this.d.store.writePayoutChanges({ payoutUpdates: [update] });
      waiting += 1;
    }
    return { cancelled, waiting };
  }

  /**
   * 계좌 변경 뒤 예약지급 취소 다시 시도(F-07-7 계획 §5.1 (하) 3, 정리 목록 C-10). 계좌 변경 때의 취소 호출이 실패하거나 응답이 없으면
   * 보류 기간 안의 REQUESTED 토스 예약지급이 남는다. 정산 일꾼 30분 tick이 보류가 아직 끝나지 않은 파트너의 SCHEDULED 토스 정산서를 다시 찾아 취소를 다시 시도한다.
   * 이미 취소된 정산서는 HELD라 다시 잡히지 않는다
   */
  async retryAccountChangeCancellations(limit = 500): Promise<{ promoters: number; cancelled: number }> {
    if (!this.d.tossTransport) return { promoters: 0, cancelled: 0 };
    const now = this.d.clock.now();
    const scheduled = await this.d.store.listStatements({ status: 'SCHEDULED', pg: 'TOSS', limit });
    let promoters = 0;
    let cancelled = 0;
    for (const promoterId of new Set(scheduled.map((s) => s.promoterId))) {
      const account = await this.d.store.findPayoutAccount(promoterId);
      if (!account || account.holdUntil.getTime() <= now) continue;
      promoters += 1;
      const out = await this.cancelScheduledTossPayouts({ promoterId, reason: 'ACCOUNT_CHANGE', payoutDateThrough: kstDateOf(account.holdUntil) });
      cancelled += out.cancelled;
    }
    return { promoters, cancelled };
  }
}

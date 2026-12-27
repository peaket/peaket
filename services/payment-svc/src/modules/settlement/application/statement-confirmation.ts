// 정산서 확정: 이의 기간이 끝난 자동 확정(T5)과 보류를 푸는 다시 확정(T8). 지급액이 0 이하면 이월까지 간다(T6, ADR-0368 결정 10).
import { ProblemError } from '@peaket/platform';
import { type PayoutAccountRecord, type PortonePartnerRecord, SettlementProblem, type StatementRecord, type StatementView, statementView } from '../domain/settlement.js';
import type { EventRecalculations } from './event-recalculation.js';
import type { SettlementDeps } from './settlement-deps.js';
import { guard, notFound, stateConflict } from './settlement-problems.js';
import { confirmTransition } from './statement-transitions.js';

/** 포트원 파트너 계좌 대조 불일치(F-07-7 I-14, ADR-0370 결정 8 ②): 증빙만으로는 풀지 않는다. 마지막 대조가 MATCHED이고 그 대조가 마지막 계좌 변경 뒤이며 보류가 끝났을 때만 */
const partnerAccountReconciled = (partner: PortonePartnerRecord, account: PayoutAccountRecord | undefined, now: Date): boolean =>
  account !== undefined &&
  partner.lastAccountCheck === 'MATCHED' &&
  partner.lastAccountCheckedAt !== null &&
  partner.lastAccountCheckedAt.getTime() >= account.changedAt.getTime() &&
  account.holdUntil.getTime() <= now.getTime() &&
  account.agencySyncPending !== true;

export type StatementConfirmationDeps = Pick<SettlementDeps, 'store' | 'saleSuspensions' | 'clock'>;

export class StatementConfirmation {
  constructor(
    private readonly d: StatementConfirmationDeps,
    /** 다시 계산 대기 확인. 의존을 처음 쓸 때 만들도록 함수로 받는다 */
    private readonly recalculations: () => Pick<EventRecalculations, 'pendingFor'>,
  ) {}

  #now(): Date {
    return new Date(this.d.clock.now());
  }

  async confirmDue(statementId: string): Promise<StatementView> {
    return guard(async () => {
      const s = await this.d.store.findStatementById(statementId);
      if (!s) throw notFound();
      const now = this.#now();
      if (s.status === 'NOTIFIED' && (!s.disputeDueAt || now.getTime() >= s.disputeDueAt.getTime())) {
        // 기한 시각부터 확정한다. 이의와 겹치면 조건부 전이로 하나만 이긴다(J-T35 ⑥)
        const { transition, next } = confirmTransition(this.d.clock, s, now, { from: ['NOTIFIED'], reason: 'dispute-window-ended', actor: 'system', ...(s.disputeDueAt ? { expect: { disputeDueAtOrBefore: now } } : {}) });
        if (!(await this.d.store.transitionStatement(transition))) throw stateConflict();
        return statementView(next);
      }
      return statementView(s);
    });
  }

  /**
   * HELD를 정본이 허용한 사유·증빙으로 다시 CONFIRMED로 푼다(T8, A2-05, A1V-03·04). 지급액이 0 이하면 같은 트랜잭션에서 CARRIED_OVER까지 간다(T6).
   * DISPUTED는 다시 확정하지 않는다. 이의는 기각이나 이의 인정 조정 적용으로만 푼다(ADR-0368 결정 6).
   * PAID·SCHEDULED·SUPERSEDED는 이미 지급 흐름에 들어갔거나 끝났으므로 건드리지 않는다.
   */
  async reconfirmStatement(
    statementId: string,
    o: { actor?: string; reason?: string; evidence?: { balanceConfirmed?: boolean; saleResumed?: boolean; accountReconciled?: boolean } } = {},
  ): Promise<StatementView> {
    // 다시 계산 대기 보류는 풀지 않는다(새 판으로 대신한다, ADR-0380 결정 4). 이름 그대로의 SettlementProblem 409이고 내부 경로가 같은 이름의 Problem으로 바꾼다
    const pre = await this.d.store.findStatementById(statementId);
    if (pre?.status === 'HELD' && pre.holdReason === 'RECALCULATION' && (await this.recalculations().pendingFor(pre))) {
      throw new SettlementProblem('statement-recalculation-pending', 409, '회차 취소 다시 계산을 기다리는 정산서입니다');
    }
    return guard(async () => {
      const s = await this.d.store.findStatementById(statementId);
      if (!s) throw notFound();
      if (s.status === 'CONFIRMED') return statementView(s);
      if (s.status !== 'HELD') throw new SettlementProblem('settlement-not-reconfirmable', 409, '보류 상태의 정산서만 다시 확정할 수 있습니다');
      const now = this.#now();
      await this.#assertHoldResolved(s, o.evidence, now);
      const { transition, next } = confirmTransition(this.d.clock, s, now, { from: ['HELD'], reason: o.reason ?? s.holdReason ?? 'reconfirm', actor: o.actor ?? 'system' });
      if (!(await this.d.store.transitionStatement(transition))) throw stateConflict();
      return statementView(next);
    });
  }

  /** 보류 사유마다 정본이 허용한 상태·증빙이 갖춰졌는지 본다. 아니면 409이고 보류를 유지한다 */
  async #assertHoldResolved(s: StatementRecord, evidence: { balanceConfirmed?: boolean; saleResumed?: boolean; accountReconciled?: boolean } | undefined, now: Date): Promise<void> {
    switch (s.holdReason) {
      case 'KYC': {
        const kyc = await this.d.store.findKyc(s.promoterId);
        if (!(kyc?.status === 'VERIFIED' && kyc.businessVerified && kyc.representativeVerified)) throw new SettlementProblem('payout-kyc-required', 409, 'KYC 확인이 끝나지 않아 다시 확정할 수 없습니다');
        return;
      }
      case 'ACCOUNT_CHANGE': {
        const account = await this.d.store.findPayoutAccount(s.promoterId);
        // 결제사 수정 대기가 남았으면 보류가 끝나도 풀지 않는다(F-07-7 ADR-0370 결정 5)
        if (account && (account.holdUntil.getTime() > now.getTime() || account.agencySyncPending === true)) throw new SettlementProblem('payout-account-change-hold', 409, '정산 계좌 변경 보류 중이라 다시 확정할 수 없습니다');
        return;
      }
      case 'ACCOUNT_MISMATCH':
        return this.#assertAccountReconciled(s, evidence?.accountReconciled === true, now);
      case 'RECALCULATION':
        // 다시 계산 대기 중에는 풀지 않는다(새 판으로 대신한다, ADR-0380 결정 4). 대기가 끝났으면(겹친 완료가 먼저 끝냄) 다른 보류처럼 다시 확정한다
        if (await this.recalculations().pendingFor(s)) throw new SettlementProblem('statement-recalculation-pending', 409, '회차 취소 다시 계산을 기다리는 정산서입니다');
        return;
      case 'BALANCE':
        if (evidence?.balanceConfirmed !== true) throw new SettlementProblem('payout-balance-unconfirmed', 409, '잔액 확인 증빙이 없어 다시 확정할 수 없습니다');
        return;
      case 'SALE_SUSPENDED':
        return this.#assertSaleResumed(s, evidence?.saleResumed === true);
      default:
        throw new SettlementProblem('settlement-not-reconfirmable', 409, '보류 사유를 확인할 수 없어 다시 확정할 수 없습니다');
    }
  }

  /** ACCOUNT_MISMATCH 보류: 포트원 파트너는 계좌 대조 결과로만, 그 밖은 증빙이나 예금주 확인으로 푼다 */
  async #assertAccountReconciled(s: StatementRecord, reconciledByEvidence: boolean, now: Date): Promise<void> {
    const account = await this.d.store.findPayoutAccount(s.promoterId);
    const partner = s.pg === 'PORTONE' ? await this.d.store.findPortonePartner(s.promoterId) : undefined;
    if (partner) {
      if (!partnerAccountReconciled(partner, account, now)) throw new SettlementProblem('payout-account-change-hold', 409, '포트원 파트너 계좌 대조가 맞고 계좌 변경 보류가 끝나야 다시 확정할 수 있습니다');
      return;
    }
    const holderVerified = Boolean(account && account.holderVerified && account.holdUntil.getTime() <= now.getTime());
    if (!reconciledByEvidence && !holderVerified) throw new SettlementProblem('payout-account-mismatch', 409, '계좌 대조가 확인되지 않아 다시 확정할 수 없습니다');
  }

  /** SALE_SUSPENDED 보류: 증빙 플래그만 믿지 않고 core의 지금 판매 승인 상태를 다시 본다. 답하지 않으면 보류를 유지한다 */
  async #assertSaleResumed(s: StatementRecord, resumedByEvidence: boolean): Promise<void> {
    if (!resumedByEvidence) throw new SettlementProblem('settlement-sale-not-resumed', 409, '판매 재개 확인이 없어 다시 확정할 수 없습니다');
    if (s.eventId === null) throw new SettlementProblem('settlement-sale-not-resumed', 409, '회차를 알 수 없어 판매 재개를 확인할 수 없습니다');
    const suspended = await this.d.saleSuspensions.listSuspended([s.eventId]);
    if (suspended.has(s.eventId)) throw new SettlementProblem('settlement-sale-still-suspended', 409, '판매 중지가 아직 풀리지 않았습니다');
  }

  /**
   * 이의 기간이 끝난 NOTIFIED 정산서를 자동 확정한다(T5, M1-F3). 정산 일꾼이 30분 [가정]마다 부른다.
   * DISPUTED·HELD·기한 전 NOTIFIED는 대상이 아니다. 다른 전이가 먼저 쓴 정산서(409)는 건너뛴다.
   */
  async confirmDueStatements(limit = 100): Promise<{ confirmed: number; items: StatementView[] }> {
    return guard(async () => {
      const due = await this.d.store.listDueConfirmation(this.#now(), limit);
      const items: StatementView[] = [];
      for (const s of due) {
        try {
          items.push(await this.confirmDue(s.statementId));
        } catch (e) {
          if (e instanceof ProblemError && e.status === 409) continue;
          throw e;
        }
      }
      return { confirmed: items.filter((s) => s.status === 'CONFIRMED' || s.status === 'CARRIED_OVER').length, items };
    });
  }
}

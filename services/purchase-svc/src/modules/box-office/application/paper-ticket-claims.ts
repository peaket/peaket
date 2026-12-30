// 종이 표를 산 사람의 요청을 CS가 접수한다(ADR-0691, docs/features/box-office.md §6.5): 연기된 회차의 전액 환불과 회차 취소의 배상.
// 환불은 산 카드로만 간다. 배상은 계좌로 가므로 표를 확인한 사람과 계좌를 넣는 사람이 달라야 한다.
import type { Clock } from '@peaket/platform';
import { compensationAmount } from '../../refund/index.js';
import { availableClaims, type CardReceipt, type CompensableCancellation, type PaperClaim, type PaperCompensation, receiptMatches } from '../domain/paper-claim.js';
import type { CompensationSender, PaperCompensations, PayoutAccount, WalkupSaleStore } from '../domain/ports.js';
import { BoxOfficeProblem } from '../domain/problems.js';
import type { EventPostponement, WalkupSale, WalkupSeat } from '../domain/walkup-sale.js';
import type { WalkupSales } from './walkup-sales.js';

export interface PaperTicketClaimsDeps {
  readonly store: Pick<WalkupSaleStore, 'findByTicket' | 'postponement'>;
  readonly sales: Pick<WalkupSales, 'refundPostponed'>;
  readonly compensations: PaperCompensations;
  readonly sender: CompensationSender;
  readonly clock: Clock;
}

export interface PaperTicketRecord {
  readonly seat: WalkupSeat;
  readonly sale: WalkupSale;
  readonly postponement?: EventPostponement;
  readonly cancellation?: CompensableCancellation;
  readonly compensation?: PaperCompensation;
  readonly claims: readonly PaperClaim[];
}

export class PaperTicketClaims {
  constructor(private readonly d: PaperTicketClaimsDeps) {}

  /** 다시 뽑아 무효가 된 옛 표 번호와 없는 번호는 같은 not-found다 */
  async look(ticketId: string): Promise<PaperTicketRecord> {
    const sale = await this.d.store.findByTicket(ticketId);
    const seat = sale?.seats.find((s) => s.ticketId === ticketId);
    if (!sale || !seat) throw new BoxOfficeProblem('not-found');
    const [postponement, cancellation, compensation] = await Promise.all([this.d.store.postponement(sale.eventId), this.d.compensations.compensableCancellation(sale.eventId), this.d.compensations.ofSale(sale.saleId)]);
    const known = { sale, ...(postponement ? { postponement } : {}), ...(cancellation ? { cancellation } : {}), ...(compensation ? { compensation } : {}) };
    return { seat, ...known, claims: availableClaims({ ...known, nowMs: this.d.clock.now() }) };
  }

  /** 한 번에 산 표를 모두 무효로 하고 산 카드로 전액 돌려준다. 이미 접수했으면 그 결과를 준다 */
  async refundPostponed(q: { ticketId: string; receipt: CardReceipt; receivedBy: string }): Promise<PaperTicketRecord> {
    const record = await this.#withReceipt(q);
    if (record.sale.cancellation?.reason === 'EVENT_POSTPONED') return record;
    if (!record.claims.includes('POSTPONEMENT_REFUND')) throw new BoxOfficeProblem('paper-claim-not-available');
    await this.d.sales.refundPostponed(record.sale, q.receivedBy);
    return this.look(q.ticketId);
  }

  /** 배상을 접수한다. 돈은 다른 사람이 계좌를 넣을 때 나간다. 이미 접수했으면 그 배상을 준다 */
  async claimCompensation(q: { ticketId: string; receipt: CardReceipt; receivedBy: string }): Promise<PaperCompensation> {
    const { sale, cancellation, compensation, claims } = await this.#withReceipt(q);
    if (compensation) return compensation;
    if (!cancellation || !claims.includes('CANCELLATION_COMPENSATION')) throw new BoxOfficeProblem('paper-claim-not-available');
    return this.d.compensations.create({
      requestId: cancellation.requestId,
      saleId: sale.saleId,
      eventId: sale.eventId,
      baseAmount: sale.amount,
      amount: compensationAmount(sale.amount, cancellation.fault),
      receivedBy: q.receivedBy,
      nowMs: this.d.clock.now(),
    });
  }

  async sendCompensation(q: { compensationId: string; account: PayoutAccount; sentBy: string }): Promise<PaperCompensation> {
    const compensation = await this.d.compensations.find(q.compensationId);
    if (!compensation) throw new BoxOfficeProblem('not-found');
    if (compensation.receivedBy === q.sentBy) throw new BoxOfficeProblem('approval-self-not-allowed');
    if (compensation.status !== 'ACCOUNT_PENDING') throw new BoxOfficeProblem('compensation-not-account-pending');
    const sent = await this.d.sender.send({ compensation, account: q.account });
    await this.d.compensations.saveTransfer({ ...sent, compensationId: q.compensationId, nowMs: this.d.clock.now() });
    if (sent.status === 'FAILED') throw new BoxOfficeProblem('compensation-transfer-failed');
    return { ...compensation, status: sent.status, accountLast4: sent.accountLast4 };
  }

  async #withReceipt(q: { ticketId: string; receipt: CardReceipt }): Promise<PaperTicketRecord> {
    const record = await this.look(q.ticketId);
    if (!receiptMatches(record.sale, q.receipt)) throw new BoxOfficeProblem('paper-receipt-mismatch');
    return record;
  }
}

// CS가 종이 표를 접수하는 쓰임새(ADR-0691, docs/features/box-office.md §6.5). 누가 무엇을 맡겼는지 감사 체인에 먼저 남기고 purchase-svc에 맡긴다.
// 감사 기록을 쓰지 못하면 돈이 움직이는 일을 시작하지 않는다.
import { type Clock, ProblemError } from '@peaket/platform';
import type { AuditChain } from '../../audit/index.js';
import { type ReceiveCaseRequested, WALKUP_COMPENSATION_CATEGORY } from '../../cases/index.js';
import { type ApprovalReauthVerifier, type OpsActor, ReauthUnavailable } from '../../payouts/index.js';
import type { BoxOfficeClaims, CardReceipt, PaperTicket, PaperTicketCompensation, PayoutAccount } from '../domain/paper-ticket.js';

export interface PaperTicketDeskDeps {
  readonly claims: BoxOfficeClaims;
  readonly cases: Pick<ReceiveCaseRequested, 'handle'>;
  readonly audit: AuditChain;
  readonly reauth: ApprovalReauthVerifier;
  readonly clock: Clock;
}

export class PaperTicketDesk {
  constructor(private readonly d: PaperTicketDeskDeps) {}

  look(ticketId: string): Promise<PaperTicket> {
    return this.d.claims.look(ticketId);
  }

  async refundPostponed(q: { ticketId: string; receipt: CardReceipt }, actor: OpsActor): Promise<PaperTicket> {
    await this.#record('PAPER_TICKET_REFUND_REQUESTED', q.ticketId, actor, { receiptAmount: q.receipt.amount });
    return this.d.claims.refundPostponed({ ...q, receivedBy: actor.accountId });
  }

  /** 배상을 접수하고, 계좌를 넣을 CS 책임자가 볼 '배상 대기' 건을 연다. 다시 접수해도 배상과 건은 하나다 */
  async claimCompensation(q: { ticketId: string; receipt: CardReceipt }, actor: OpsActor): Promise<PaperTicketCompensation> {
    await this.#record('PAPER_TICKET_COMPENSATION_CLAIMED', q.ticketId, actor, { receiptAmount: q.receipt.amount });
    const compensation = await this.d.claims.claimCompensation({ ...q, receivedBy: actor.accountId });
    if (compensation.status === 'ACCOUNT_PENDING') await this.#openCase(compensation.compensationId);
    return compensation;
  }

  /** 접수한 사람이 아닌지는 purchase-svc가 본다(접수한 사람을 그쪽이 안다) */
  async sendCompensation(q: { compensationId: string; account: PayoutAccount }, actor: OpsActor, reauthToken: string | undefined): Promise<PaperTicketCompensation> {
    await this.#assertReauthenticated(actor, reauthToken);
    await this.#record('PAPER_TICKET_COMPENSATION_SENT', q.compensationId, actor, {});
    return this.d.claims.sendCompensation({ ...q, sentBy: actor.accountId });
  }

  async #openCase(compensationId: string): Promise<void> {
    const nowMs = this.d.clock.now();
    await this.d.cases.handle({ eventKey: `walkup-compensation:${compensationId}`, kind: 'COMPENSATION_PENDING', sourceId: compensationId, category: WALKUP_COMPENSATION_CATEGORY, createdAt: new Date(nowMs).toISOString() }, nowMs);
  }

  async #assertReauthenticated(actor: OpsActor, token: string | undefined): Promise<void> {
    let verified: Awaited<ReturnType<ApprovalReauthVerifier['verify']>>;
    try {
      verified = await this.d.reauth.verify(token, { sessionId: actor.sessionId, act: 'APPROVAL' });
    } catch (e) {
      if (e instanceof ReauthUnavailable) throw new ProblemError({ type: 'reauth-unavailable', status: 503, title: '재인증 검증기를 쓸 수 없습니다', retryAfterSeconds: 5 });
      throw e;
    }
    if (verified.accountId !== actor.accountId || !verified.factors.includes('passkey')) throw new ProblemError({ type: 'reauth-required', status: 403, title: '다시 인증해 주세요' });
  }

  #record(recordType: string, recordId: string, actor: OpsActor, facts: Record<string, unknown>): Promise<unknown> {
    return this.d.audit.append({ recordType, recordId, payload: { actorId: actor.accountId, actorRole: actor.role, ...facts }, nowMs: this.d.clock.now() });
  }
}

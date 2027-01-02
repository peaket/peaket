// 초대권의 종이 표를 만들고, 현장 스태프에게 뽑아 준다(ADR-0712 결정 2·3, docs/features/reserved-seats.md §5.2).
import type { Clock } from '@peaket/platform';
import { type PaperTicketPrint, type PaperTickets, PaperTicketsUnavailable } from '../../box-office/index.js';
import { type Invitation, type InvitationStaff, issueRetryDelayMs } from '../domain/invitation.js';
import type { InvitationStore, ReservedSeatCatalog, ReservedSeatLogger } from '../domain/ports.js';
import { ReservedSeatProblem } from '../domain/problems.js';

export class InvitationTickets {
  constructor(
    private readonly d: {
      readonly invitations: InvitationStore;
      readonly catalog: Pick<ReservedSeatCatalog, 'event' | 'restrictedViewSeatIds'>;
      readonly tickets: PaperTickets;
      readonly clock: Clock;
      readonly logger: ReservedSeatLogger;
    },
  ) {}

  /** ISSUING인 초대권의 표를 만든다. 티켓 서비스가 답하지 않으면 다음 시각만 정하고 그대로 돌려준다 */
  async issue(invitation: Invitation): Promise<Invitation> {
    const { invitationId, eventId, issueGeneration: generation } = invitation;
    try {
      const { ticketId } = await this.#sign(invitation);
      await this.d.invitations.saveTicket({ invitationId, generation, ticketId, nowMs: this.d.clock.now() });
    } catch (err) {
      if (!(err instanceof PaperTicketsUnavailable)) throw err;
      this.d.logger.warn({ kind: 'invitation-issue', invitationId, attempts: invitation.checkAttempts }, '초대권의 표를 만들지 못했다. 다시 한다');
      await this.d.invitations.scheduleIssue(invitationId, this.d.clock.now() + issueRetryDelayMs(invitation.checkAttempts));
    }
    return (await this.d.invitations.find({ eventId, invitationId })) ?? invitation;
  }

  async list(staff: InvitationStaff): Promise<Invitation[]> {
    return this.d.invitations.active(staff.eventId);
  }

  /** 처음 인쇄를 마치기 전까지 표에 찍을 값을 준다(부를 때마다 새로 서명한다) */
  async print(invitationId: string, staff: InvitationStaff): Promise<PaperTicketPrint> {
    const invitation = await this.#mine(invitationId, staff);
    if (invitation.status !== 'ISSUED' || invitation.printedAtMs !== undefined) throw new ReservedSeatProblem('invitation-state-conflict');
    return this.#printOf(invitation);
  }

  async confirmPrint(invitationId: string, staff: InvitationStaff): Promise<Invitation> {
    await this.#mine(invitationId, staff);
    if (!(await this.d.invitations.confirmPrint({ invitationId, actor: staff, nowMs: this.d.clock.now() }))) throw new ReservedSeatProblem('invitation-state-conflict');
    return this.#mine(invitationId, staff);
  }

  /** 앞 표를 무효로 하고 새 표를 만든다(현장 책임자). 인쇄를 확인하기 전에 다시 부르면 같은 표를 준다 */
  async reissue(invitationId: string, staff: InvitationStaff, reason: string): Promise<PaperTicketPrint> {
    let invitation = await this.#mine(invitationId, staff);
    if (invitation.status === 'ISSUED' && invitation.printedAtMs !== undefined) {
      await this.#voidPrinted(invitation, staff, reason);
      invitation = await this.#mine(invitationId, staff);
    }
    // 앞 다시 뽑기가 발권에서 멈췄으면 세대를 또 올리지 않고 그 발권을 잇는다
    if (invitation.status === 'ISSUING') invitation = await this.issue(invitation);
    if (invitation.status === 'ISSUING') throw new ReservedSeatProblem('dependency-unavailable');
    if (invitation.status !== 'ISSUED') throw new ReservedSeatProblem('invitation-state-conflict');
    return this.#printOf(invitation);
  }

  async #voidPrinted({ invitationId, eventId, issueGeneration: generation }: Invitation, staff: InvitationStaff, reason: string): Promise<void> {
    if ((await answered(this.d.tickets.voidUnlessEntered({ saleId: invitationId, eventId, generation }))) === 'ENTERED') throw new ReservedSeatProblem('invitation-state-conflict', { detail: '이미 입장한 표입니다' });
    if (!(await this.d.invitations.nextGeneration({ invitationId, from: generation, detail: reason, actor: staff, nowMs: this.d.clock.now() }))) throw new ReservedSeatProblem('invitation-state-conflict');
  }

  async #printOf(invitation: Invitation): Promise<PaperTicketPrint> {
    const { seatId, label, tierName, gateZone } = invitation.spot;
    const ticket = await answered(this.#sign(invitation));
    const restricted = await this.d.catalog.restrictedViewSeatIds(invitation.eventId, [seatId]);
    return { ...ticket, label, tierName, gateZone, price: 0, ...(restricted.has(seatId) ? { restrictedView: true } : {}) };
  }

  /** 초대권과 세대로 멱등하다. @throws PaperTicketsUnavailable */
  async #sign({ invitationId, eventId, issueGeneration: generation, spot }: Invitation) {
    const event = await this.d.catalog.event(eventId);
    if (!event) throw new PaperTicketsUnavailable(new Error('회차 설정을 읽지 못했다'));
    const [ticket] = await this.d.tickets.issue({ saleId: invitationId, eventId, generation, seats: [spot], eventStartsAtMs: event.eventStartsAtMs, invitation: true });
    if (!ticket) throw new PaperTicketsUnavailable(new Error('초대권의 표가 오지 않았다'));
    return ticket;
  }

  /** 없는 초대권과 다른 회차의 초대권은 같은 not-found다 */
  async #mine(invitationId: string, staff: InvitationStaff): Promise<Invitation> {
    const invitation = await this.d.invitations.find({ eventId: staff.eventId, invitationId });
    if (!invitation) throw new ReservedSeatProblem('not-found');
    return invitation;
  }
}

/** 티켓 서비스가 답하지 않으면 요청한 사람에게 알린다 */
async function answered<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (err) {
    if (err instanceof PaperTicketsUnavailable) throw new ReservedSeatProblem('dependency-unavailable');
    throw err;
  }
}

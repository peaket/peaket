// 파트너 관리자가 초대권을 발행하고 거두고 본다(ADR-0712, docs/features/reserved-seats.md §5·§6).
import { type Clock, uuidv7 } from '@peaket/platform';
import type { EventOwners, PaperTickets } from '../../box-office/index.js';
import { type InvitationViewer, invitationListAccess } from '../domain/invitation-access.js';
import { canReclaim, type Invitation, invitationLimitOf, personalDataKeptUntil, type Recipient } from '../domain/invitation.js';
import type { InvitationRefusal, InvitationStore, ReservedSeatCatalog } from '../domain/ports.js';
import { ReservedSeatProblem, type ReservedSeatProblemType } from '../domain/problems.js';
import type { ReservationActor } from '../domain/reserved-seat.js';
import type { InvitationTickets } from './invitation-tickets.js';
import { sellableSeatsOf } from './reserved-seat-board.js';
import type { SeatEvents } from './seat-events.js';

const REFUSALS: Readonly<Record<InvitationRefusal, ReservedSeatProblemType>> = { GONE: 'reserved-seat-state-conflict', INVITED: 'reserved-seat-invited', NOT_INVITABLE: 'invitation-not-allowed', LIMIT: 'invitation-limit-exceeded' };

export class Invitations {
  constructor(
    private readonly d: {
      readonly events: SeatEvents;
      readonly invitations: InvitationStore;
      readonly catalog: Pick<ReservedSeatCatalog, 'tiers'>;
      readonly owners: Pick<EventOwners, 'eventInfo'>;
      readonly issuing: InvitationTickets;
      readonly tickets: Pick<PaperTickets, 'voidUnlessEntered'>;
      readonly clock: Clock;
    },
  ) {}

  /** 유보석마다 한 장. 티켓 서비스가 답하지 않은 초대권은 ISSUING으로 돌려주고 실행기가 마저 만든다 */
  async issue(q: { eventId: string; tenantId: string; reservationIds: readonly string[]; recipient: Recipient; actor: ReservationActor }): Promise<Invitation[]> {
    const { eventId, recipient, actor } = q;
    const event = await this.d.events.changeable(eventId, q.tenantId);
    const [tiers, info] = await Promise.all([this.d.catalog.tiers(eventId), this.d.owners.eventInfo(eventId)]);
    const created = await this.d.invitations.create({
      eventId,
      invitations: q.reservationIds.map((reservationId) => ({ invitationId: uuidv7(this.d.clock), reservationId })),
      recipient,
      limit: invitationLimitOf(sellableSeatsOf(tiers)),
      personalDataUntilMs: personalDataKeptUntil(info?.endsAtMs ?? event.eventStartsAtMs),
      actor,
      nowMs: this.d.clock.now(),
    });
    if (typeof created === 'string') throw new ReservedSeatProblem(REFUSALS[created]);
    return Promise.all(created.map((invitation) => this.d.issuing.issue(invitation)));
  }

  /** 표를 먼저 무효로 하고 끝낸다. 그 사이에 멈추면 다시 거두면 이어진다(무효는 되풀이해도 같다) */
  async reclaim(q: { eventId: string; tenantId: string; invitationId: string; actor: ReservationActor }): Promise<Invitation> {
    const event = await this.d.events.owned(q.eventId, q.tenantId);
    const invitation = await this.d.invitations.find(q);
    if (!invitation) throw new ReservedSeatProblem('not-found');
    if (invitation.status === 'RECLAIMED') return invitation;
    if (!canReclaim(invitation, event, this.d.clock.now())) throw new ReservedSeatProblem('invitation-not-reclaimable');
    const { invitationId, eventId, issueGeneration: generation } = invitation;
    if ((await this.d.tickets.voidUnlessEntered({ saleId: invitationId, eventId, generation })) === 'ENTERED') throw new ReservedSeatProblem('invitation-not-reclaimable', { detail: '이미 입장한 표입니다' });
    if (!(await this.d.invitations.end({ invitationId, generation, status: 'RECLAIMED', actor: q.actor, nowMs: this.d.clock.now() }))) throw new ReservedSeatProblem('invitation-not-reclaimable');
    return (await this.d.invitations.find(q)) ?? invitation;
  }

  /** 손님의 이름이 보이므로 볼 때마다 접속기록을 남긴다. 한 회차의 수에 상한이 있어 나누지 않는다 */
  async list(eventId: string, viewer: InvitationViewer): Promise<Invitation[]> {
    await this.d.events.owned(eventId, viewer.promoterId);
    const nowMs = this.d.clock.now();
    return this.d.invitations.listRecorded(eventId, (count) => invitationListAccess({ eventKey: uuidv7(this.d.clock), viewer, eventId, pageLimit: Math.max(1, count), count, nowMs }));
  }
}

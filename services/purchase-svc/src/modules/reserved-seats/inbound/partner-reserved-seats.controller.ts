// 받는 층: 파트너 콘솔의 유보석과 초대권(openapi /v1/partner/events/{eventId}/reserved-seats·reservable-seats·invitations, SCR-075, ADR-0710~0712).
// 테넌트는 세션의 값만 쓰고, 회차 소유는 core-svc의 판매자로 확인한다. 남의 회차와 없는 회차는 같은 404다.
// 다시 보낸 요청은 좌석과 초대권의 상태가 막으므로(이미 유보함, 이미 풂, 이미 초대함) 멱등 키를 받지 않는다.
import { isIP } from 'node:net';
import { Controller, ForbiddenException, Get, HttpCode, Post, Put, Req } from '@nestjs/common';
import {
  CreatePartnerEventInvitationCancellationBody,
  CreatePartnerEventInvitationCancellationParams,
  CreatePartnerEventInvitationCancellationResponse,
  CreatePartnerEventInvitationsBody,
  CreatePartnerEventInvitationsParams,
  CreatePartnerEventInvitationsResponse,
  CreatePartnerEventReservedSeatReleaseBody,
  CreatePartnerEventReservedSeatReleaseParams,
  CreatePartnerEventReservedSeatReleaseResponse,
  CreatePartnerEventReservedSeatsBody,
  CreatePartnerEventReservedSeatsParams,
  CreatePartnerEventReservedSeatsResponse,
  GetPartnerEventReservedSeatsParams,
  GetPartnerEventReservedSeatsResponse,
  ListPartnerEventInvitationsParams,
  ListPartnerEventInvitationsResponse,
  ListPartnerEventReservableSeatsParams,
  ListPartnerEventReservableSeatsQueryParams,
  ListPartnerEventReservableSeatsResponse,
  PutPartnerEventReservedSeatScheduleBody,
  PutPartnerEventReservedSeatScheduleParams,
  PutPartnerEventReservedSeatScheduleResponse,
} from '@peaket/contracts/openapi/partner';
import { ContractBody, ContractParams, ContractQuery, ContractRouteSchema, CurrentPrincipal, type Principal, RequestValidationError, Roles } from '@peaket/platform';
import type { FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { Invitations } from '../application/invitations.js';
import { ManageReservedSeats } from '../application/release-seats.js';
import { ReserveSeats } from '../application/reserve-seats.js';
import { ReservedSeatBoard } from '../application/reserved-seat-board.js';
import type { Recipient } from '../domain/invitation.js';
import { answered } from './problem.js';
import { boardView, invitationView, reservableSeatView, reservedSeatView } from './views.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** 표와 화면에 찍히는 글에 줄바꿈 같은 제어 글자가 섞이지 않게 한다 */
const CONTROL_CHARS = /\p{Cc}/u;

const VIEWERS: ['partner_admin', 'partner_member'] = ['partner_admin', 'partner_member'];
const ADMIN: ['partner_admin'] = ['partner_admin'];

@Controller('v1/partner/events/:eventId')
export class PartnerReservedSeatsController {
  constructor(
    private readonly board: ReservedSeatBoard,
    private readonly reserve: ReserveSeats,
    private readonly manage: ManageReservedSeats,
  ) {}

  @Get('reserved-seats')
  @Roles(VIEWERS)
  @ContractRouteSchema({ params: GetPartnerEventReservedSeatsParams, responses: { 200: GetPartnerEventReservedSeatsResponse } })
  async view(@ContractParams(GetPartnerEventReservedSeatsParams) p: z.output<typeof GetPartnerEventReservedSeatsParams>, @CurrentPrincipal() me: Principal) {
    return boardView(await answered(this.board.view(uuidOf(p.eventId), tenantOf(me))));
  }

  @Get('reservable-seats')
  @Roles(VIEWERS)
  @ContractRouteSchema({ params: ListPartnerEventReservableSeatsParams, query: ListPartnerEventReservableSeatsQueryParams, responses: { 200: ListPartnerEventReservableSeatsResponse } })
  async seats(
    @ContractParams(ListPartnerEventReservableSeatsParams) p: z.output<typeof ListPartnerEventReservableSeatsParams>,
    @ContractQuery(ListPartnerEventReservableSeatsQueryParams) q: z.output<typeof ListPartnerEventReservableSeatsQueryParams>,
    @CurrentPrincipal() me: Principal,
  ) {
    return { items: (await answered(this.board.sectionSeats(uuidOf(p.eventId), tenantOf(me), q.sectionId))).map(reservableSeatView) };
  }

  @Post('reserved-seats')
  @HttpCode(201)
  @Roles(ADMIN)
  @ContractRouteSchema({ params: CreatePartnerEventReservedSeatsParams, body: CreatePartnerEventReservedSeatsBody, responses: { 201: CreatePartnerEventReservedSeatsResponse } })
  async create(
    @ContractParams(CreatePartnerEventReservedSeatsParams) p: z.output<typeof CreatePartnerEventReservedSeatsParams>,
    @ContractBody(CreatePartnerEventReservedSeatsBody) body: z.output<typeof CreatePartnerEventReservedSeatsBody>,
    @CurrentPrincipal() me: Principal,
  ) {
    const seats = await answered(
      this.reserve.run({
        eventId: uuidOf(p.eventId),
        tenantId: tenantOf(me),
        actor: { accountId: me.accountId },
        seatIds: distinctOf(body.seatIds),
        reason: body.reason,
        ...(body.note !== undefined ? { note: lineOf(body.note) } : {}),
        ...(body.releaseAt !== undefined ? { releaseAtMs: Date.parse(body.releaseAt) } : {}),
      }),
    );
    return { items: seats.map(reservedSeatView) };
  }

  @Post('reserved-seat-releases')
  @HttpCode(200)
  @Roles(ADMIN)
  @ContractRouteSchema({ params: CreatePartnerEventReservedSeatReleaseParams, body: CreatePartnerEventReservedSeatReleaseBody, responses: { 200: CreatePartnerEventReservedSeatReleaseResponse } })
  async release(
    @ContractParams(CreatePartnerEventReservedSeatReleaseParams) p: z.output<typeof CreatePartnerEventReservedSeatReleaseParams>,
    @ContractBody(CreatePartnerEventReservedSeatReleaseBody) body: z.output<typeof CreatePartnerEventReservedSeatReleaseBody>,
    @CurrentPrincipal() me: Principal,
  ) {
    return { releasedCount: await answered(this.manage.release({ eventId: uuidOf(p.eventId), tenantId: tenantOf(me), reservationIds: distinctOf(body.reservationIds), actor: { accountId: me.accountId } })) };
  }

  @Put('reserved-seat-schedule')
  @HttpCode(200)
  @Roles(ADMIN)
  @ContractRouteSchema({ params: PutPartnerEventReservedSeatScheduleParams, body: PutPartnerEventReservedSeatScheduleBody, responses: { 200: PutPartnerEventReservedSeatScheduleResponse } })
  async schedule(
    @ContractParams(PutPartnerEventReservedSeatScheduleParams) p: z.output<typeof PutPartnerEventReservedSeatScheduleParams>,
    @ContractBody(PutPartnerEventReservedSeatScheduleBody) body: z.output<typeof PutPartnerEventReservedSeatScheduleBody>,
    @CurrentPrincipal() me: Principal,
  ) {
    const seats = await answered(
      this.manage.reschedule({
        eventId: uuidOf(p.eventId),
        tenantId: tenantOf(me),
        reservationIds: distinctOf(body.reservationIds),
        actor: { accountId: me.accountId },
        ...(body.releaseAt !== null ? { releaseAtMs: Date.parse(body.releaseAt) } : {}),
      }),
    );
    return { items: seats.map(reservedSeatView) };
  }
}

@Controller('v1/partner/events/:eventId')
export class PartnerInvitationsController {
  constructor(private readonly invitations: Invitations) {}

  @Get('invitations')
  @Roles(ADMIN)
  @ContractRouteSchema({ params: ListPartnerEventInvitationsParams, responses: { 200: ListPartnerEventInvitationsResponse } })
  async list(@ContractParams(ListPartnerEventInvitationsParams) p: z.output<typeof ListPartnerEventInvitationsParams>, @CurrentPrincipal() me: Principal, @Req() request: FastifyRequest) {
    const viewer = { accountId: me.accountId, role: me.role ?? '', promoterId: tenantOf(me), clientIp: clientIpOf(request) };
    return { items: (await answered(this.invitations.list(uuidOf(p.eventId), viewer))).map(invitationView) };
  }

  @Post('invitations')
  @HttpCode(201)
  @Roles(ADMIN)
  @ContractRouteSchema({ params: CreatePartnerEventInvitationsParams, body: CreatePartnerEventInvitationsBody, responses: { 201: CreatePartnerEventInvitationsResponse } })
  async issue(
    @ContractParams(CreatePartnerEventInvitationsParams) p: z.output<typeof CreatePartnerEventInvitationsParams>,
    @ContractBody(CreatePartnerEventInvitationsBody) body: z.output<typeof CreatePartnerEventInvitationsBody>,
    @CurrentPrincipal() me: Principal,
  ) {
    const recipient: Recipient = { name: lineOf(body.recipientName), ...(body.recipientPhoneLast4 !== undefined ? { phoneLast4: body.recipientPhoneLast4 } : {}) };
    const issued = await answered(this.invitations.issue({ eventId: uuidOf(p.eventId), tenantId: tenantOf(me), reservationIds: distinctOf(body.reservationIds), recipient, actor: { accountId: me.accountId } }));
    return { items: issued.map(invitationView) };
  }

  @Post('invitation-cancellations')
  @HttpCode(200)
  @Roles(ADMIN)
  @ContractRouteSchema({ params: CreatePartnerEventInvitationCancellationParams, body: CreatePartnerEventInvitationCancellationBody, responses: { 200: CreatePartnerEventInvitationCancellationResponse } })
  async reclaim(
    @ContractParams(CreatePartnerEventInvitationCancellationParams) p: z.output<typeof CreatePartnerEventInvitationCancellationParams>,
    @ContractBody(CreatePartnerEventInvitationCancellationBody) body: z.output<typeof CreatePartnerEventInvitationCancellationBody>,
    @CurrentPrincipal() me: Principal,
  ) {
    return invitationView(await answered(this.invitations.reclaim({ eventId: uuidOf(p.eventId), tenantId: tenantOf(me), invitationId: uuidOf(body.invitationId), actor: { accountId: me.accountId } })));
  }
}

function uuidOf(raw: string): string {
  if (!UUID.test(raw)) throw new RequestValidationError('번호가 올바르지 않습니다');
  return raw;
}

function distinctOf(ids: readonly string[]): string[] {
  const distinct = new Set(ids.map((id) => uuidOf(id.toLowerCase())));
  if (distinct.size !== ids.length) throw new RequestValidationError('같은 좌석이 두 번 있습니다', [{ pointer: '#/seatIds', code: 'duplicate' }]);
  return [...distinct];
}

function lineOf(raw: string): string {
  const text = raw.trim();
  if (text === '' || CONTROL_CHARS.test(text)) throw new RequestValidationError('빈 글이거나 쓸 수 없는 글자가 있습니다');
  return text;
}

function tenantOf(me: Principal): string {
  if (!me.tenantId) throw new ForbiddenException();
  return me.tenantId;
}

/** 접속기록의 접속지. 게이트웨이가 하나로 다시 쓴 x-forwarded-for를 쓰고, 모양이 아니면 연결 상대 주소다(core-svc export의 clientIpOf와 같은 규칙) */
function clientIpOf(request: Pick<FastifyRequest, 'headers' | 'socket'>): string {
  const header = request.headers['x-forwarded-for'];
  const forwarded = (Array.isArray(header) ? header[0] : header)?.trim();
  return forwarded && isIP(forwarded) ? forwarded : (request.socket?.remoteAddress ?? '');
}

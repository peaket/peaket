// 받는 층: 제한 중인 계정의 목록과 CS 책임자의 풀기(openapi listOpsBookingRestrictions·createOpsBookingRestrictionLift, SCR-045 ⑦, POL-038 ⑤, ADR-0679).
import { Controller, Get, Header, Headers, HttpCode, Inject, Post } from '@nestjs/common';
import { CreateOpsBookingRestrictionLiftBody, CreateOpsBookingRestrictionLiftParams, CreateOpsBookingRestrictionLiftResponse, ListOpsBookingRestrictionsQueryParams, ListOpsBookingRestrictionsResponse } from '@peaket/contracts/openapi/ops';
import { CLOCK, ContractBody, ContractParams, ContractQuery, ContractRouteSchema, CurrentPrincipal, ProblemError, Roles, type Clock, type Principal } from '@peaket/platform';
import { z } from 'zod';
import { AbuseRestrictions } from '../application/abuse-restrictions.js';
import { ABUSE_RESTRICTION_REASON_CODE, type ActiveRestrictionPosition, type ActiveRestrictionReader, type ActiveRestrictionRow } from '../domain/abuse-restriction.js';

export const ACTIVE_RESTRICTIONS = Symbol('ops.ACTIVE_RESTRICTIONS');

const DEFAULT_PAGE = 50;
/** 네 자리 연도의 끝. 이보다 뒤의 시각은 DB가 읽지 못한다 */
const MAX_TIME_MS = Date.UTC(9999, 11, 31);
const Position = z.tuple([z.int().min(0).max(MAX_TIME_MS), z.uuid()]);

const encodeCursor = ({ startsAtMs, restrictionId }: ActiveRestrictionPosition): string => Buffer.from(JSON.stringify([startsAtMs, restrictionId]), 'utf8').toString('base64url');

function decodeCursor(raw: string): ActiveRestrictionPosition {
  try {
    const [startsAtMs, restrictionId] = Position.parse(JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')));
    return { startsAtMs, restrictionId };
  } catch {
    throw new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다', detail: '커서를 읽지 못했습니다' });
  }
}

const iso = (ms: number): string => new Date(ms).toISOString();
const viewOf = (r: ActiveRestrictionRow) => ({
  restrictionId: r.restrictionId,
  accountId: r.accountId,
  reason: r.reasonCode === ABUSE_RESTRICTION_REASON_CODE ? ('ABUSE' as const) : ('FRAUD' as const),
  startsAt: iso(r.startsAtMs),
  endsAt: iso(r.endsAtMs),
  appealDueAt: iso(r.appealDueAtMs),
});

@Controller('v1/ops/booking-restrictions')
export class BookingRestrictionsController {
  constructor(
    @Inject(ACTIVE_RESTRICTIONS) private readonly restrictions: ActiveRestrictionReader,
    private readonly abuse: AbuseRestrictions,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @Roles(['operator', 'commander', 'cs_agent', 'cs_lead'])
  @ContractRouteSchema({ query: ListOpsBookingRestrictionsQueryParams, responses: { 200: ListOpsBookingRestrictionsResponse } })
  async list(@ContractQuery(ListOpsBookingRestrictionsQueryParams) query: z.output<typeof ListOpsBookingRestrictionsQueryParams>) {
    const limit = query.limit ?? DEFAULT_PAGE;
    const found = await this.restrictions.activeRestrictions({ nowMs: this.clock.now(), ...(query.cursor === undefined ? {} : { after: decodeCursor(query.cursor) }), limit: limit + 1 });
    const page = found.slice(0, limit);
    const last = page.at(-1);
    return { items: page.map(viewOf), nextCursor: found.length > limit && last ? encodeCursor(last) : null };
  }

  @Post(':restrictionId/lifts')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Roles(['cs_lead'])
  @ContractRouteSchema({ params: CreateOpsBookingRestrictionLiftParams, body: CreateOpsBookingRestrictionLiftBody, responses: { 200: CreateOpsBookingRestrictionLiftResponse } })
  async lift(
    @ContractParams(CreateOpsBookingRestrictionLiftParams) { restrictionId }: z.output<typeof CreateOpsBookingRestrictionLiftParams>,
    @ContractBody(CreateOpsBookingRestrictionLiftBody) { reason }: z.output<typeof CreateOpsBookingRestrictionLiftBody>,
    @Headers('x-reauth-token') reauthToken: string | undefined,
    @CurrentPrincipal() me: Principal,
  ) {
    const state = await this.abuse.liftDirectly({ restrictionId: restrictionId.toLowerCase(), reason, actor: { accountId: me.accountId, role: me.role ?? 'viewer', sessionId: me.sessionId }, reauthToken });
    return { restrictionId, state };
  }
}

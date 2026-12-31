// 받는 층: 관제 회차 고르기(openapi listOpsEvents, ADR-0650)와 회차 규모 올리기(openapi POST /v1/ops/events/{eventId}/scale-changes, ADR-0078 결정 1, POL-030).
// 올리기는 operator 이상, 간격 예외는 재인증한 commander만 쓴다. 수요 예측 조회(GET …/demand-forecast)는 ops-svc가 받는다(ADR-0416 결정 1).
import { Controller, Get, Header, HttpCode, Post, Req } from '@nestjs/common';
import { CreateOpsEventExtraOpenCancellationBody, CreateOpsEventExtraOpenCancellationResponse, CreateOpsEventOpenDelayBody, CreateOpsEventOpenDelayResponse, CreateOpsEventScaleChangeBody, GetOpsEventDemandForecastParams, ListOpsEventsQueryParams } from '@peaket/contracts/openapi/ops';
import { ContractBody, ContractParams, ContractQuery, ContractRouteSchema, CurrentPrincipal, type Principal, Roles } from '@peaket/platform';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { CancelExtraOpenByOps } from '../application/cancel-extra-open.js';
import { ChangeEventScale } from '../application/change-event-scale.js';
import { DelayEventOpen } from '../application/delay-event-open.js';
import { ListOpsEvents } from '../application/list-ops-events.js';
import { extraOpenView } from './partner-extra-open.controller.js';

const ScaleChangeResponse = z.object({ applied: z.literal(true) }).strict();
const EventItem = z
  .object({
    eventId: z.string(),
    productionId: z.string(),
    title: z.string(),
    promoterName: z.string(),
    placeName: z.string().nullable(),
    openAt: z.string(),
    extraOpenAt: z.string().optional(),
    saleEndsAt: z.string(),
    startsAt: z.string(),
    status: z.enum(['SCHEDULED', 'CANCELLED', 'POSTPONED']),
    scale: z.enum(['LARGE', 'MEDIUM', 'SMALL']),
  })
  .strict();
const EventList = z.object({ items: z.array(EventItem), hasMore: z.boolean() }).strict();

@Controller('v1/ops/events')
export class OpsEventController {
  constructor(
    private readonly scaleChange: ChangeEventScale,
    private readonly events: ListOpsEvents,
    private readonly openDelay: DelayEventOpen,
    private readonly extraOpen: CancelExtraOpenByOps,
  ) {}

  @Get()
  @Header('cache-control', 'no-store')
  @ContractRouteSchema({ responses: { 200: EventList } })
  @Roles(['viewer', 'operator', 'commander', 'cs_agent', 'cs_lead'])
  async list(@ContractQuery(ListOpsEventsQueryParams) query: z.output<typeof ListOpsEventsQueryParams>) {
    return this.events.run(query);
  }

  @Post(':eventId/scale-changes')
  @ContractRouteSchema({ responses: { 200: ScaleChangeResponse } })
  @Roles(['operator', 'commander'])
  @HttpCode(200)
  async scale(@ContractParams(GetOpsEventDemandForecastParams) params: z.output<typeof GetOpsEventDemandForecastParams>, @ContractBody(CreateOpsEventScaleChangeBody) body: z.output<typeof CreateOpsEventScaleChangeBody>, @CurrentPrincipal() me: Principal, @Req() request: FastifyRequest): Promise<{ applied: true }> {
    const token = request.headers['x-reauth-token'];
    return this.scaleChange.run({
      eventId: params.eventId,
      scale: body.scale,
      reason: body.reason,
      intervalException: body.intervalException,
      role: me.role,
      accountId: me.accountId,
      sessionId: me.sessionId,
      reauthToken: typeof token === 'string' ? token : undefined,
    });
  }

  /** 오픈 미루기(ADR-0706). 늘 다시 인증한 commander만 한다 */
  @Post(':eventId/open-delays')
  @ContractRouteSchema({ responses: { 200: CreateOpsEventOpenDelayResponse } })
  @Roles(['commander'])
  @HttpCode(200)
  async delay(
    @ContractParams(GetOpsEventDemandForecastParams) { eventId }: z.output<typeof GetOpsEventDemandForecastParams>,
    @ContractBody(CreateOpsEventOpenDelayBody) body: z.output<typeof CreateOpsEventOpenDelayBody>,
    @CurrentPrincipal() me: Principal,
    @Req() request: FastifyRequest,
  ) {
    const token = request.headers['x-reauth-token'];
    return this.openDelay.run({ ...body, openAt: new Date(body.openAt), eventId, accountId: me.accountId, sessionId: me.sessionId, reauthToken: typeof token === 'string' ? token : undefined });
  }

  /** 파트너가 정한 추가 오픈 취소(ADR-0707). 늘 다시 인증한 commander만 한다 */
  @Post(':eventId/extra-open-cancellations')
  @ContractRouteSchema({ responses: { 200: CreateOpsEventExtraOpenCancellationResponse } })
  @Roles(['commander'])
  @HttpCode(200)
  async cancelExtraOpen(
    @ContractParams(GetOpsEventDemandForecastParams) { eventId }: z.output<typeof GetOpsEventDemandForecastParams>,
    @ContractBody(CreateOpsEventExtraOpenCancellationBody) { reason }: z.output<typeof CreateOpsEventExtraOpenCancellationBody>,
    @CurrentPrincipal() me: Principal,
    @Req() request: FastifyRequest,
  ) {
    const token = request.headers['x-reauth-token'];
    return extraOpenView(await this.extraOpen.run({ eventId, reason, accountId: me.accountId, sessionId: me.sessionId, reauthToken: typeof token === 'string' ? token : undefined }));
  }
}

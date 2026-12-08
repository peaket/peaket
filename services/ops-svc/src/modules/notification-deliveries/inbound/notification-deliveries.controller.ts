// 받는 층: SCR-045 알림 미도달 건 목록·다시 보내기(openapi listOpsNotificationDeliveries·createOpsNotificationResend, notify §4.10.1, ADR-0389).
// 목록은 CS 담당자·operator·commander가 읽고(viewer는 403), 다시 보내기는 cs_lead만 한다.
// 쓰기는 쿠키 인증이므로 X-Requested-With(비-safelisted 머리, 사전 요청을 강제한다)와 X-Reauth-Token(act OPS_COMMAND, 패스키)을 요구한다.
// Idempotency-Key는 필수이고, 사유 1~200자 밖은 422 invalid-reason이다. 응답은 늘 Cache-Control: no-store다.
// F-06-9-queue [CS 건 다시 열기](createOpsNotificationCsCaseRetry)는 cs_agent·cs_lead, X-Requested-With만 요구하고 본문·재인증·Idempotency-Key가 없다.
import { Body, Controller, Get, Header, Headers, HttpCode, Inject, Optional, Param, Post, Req } from '@nestjs/common';
import {
  CreateOpsNotificationCsCaseRetryResponse,
  CreateOpsNotificationResendResponse,
  ListOpsNotificationDeliveriesQueryParams,
  ListOpsNotificationDeliveriesResponse,
} from '@peaket/contracts/openapi/ops';
import { ContractQuery, ContractRouteSchema, CurrentPrincipal, parseIdempotencyKey, idempotencyKeyInvalid, ProblemError, Roles, type Principal } from '@peaket/platform';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { NotificationDeliveries } from '../application/notification-deliveries.js';
import { ReauthUnavailable, type ApprovalReauthVerifier } from '../../payouts/index.js';

export const NOTIFICATION_DELIVERIES_REAUTH = Symbol.for('peaket.ops.notification-deliveries-reauth');

/** 본문은 reason 하나만 받는다. 사유의 빈 글·1~200자 밖은 유스케이스가 422로 본다 */
const ResendBody = z.object({ reason: z.unknown().optional() }).strict();

const actorOf = (me: Principal) => ({ accountId: me.accountId, role: me.role ?? 'viewer', sessionId: me.sessionId });
const one = (v: string | string[] | undefined): string | undefined => (typeof v === 'string' ? v : undefined);

const reauthRequired = () => new ProblemError({ type: 'reauth-required', status: 403, title: '다시 인증해 주세요' });
const reauthUnavailable = () => new ProblemError({ type: 'reauth-unavailable', status: 503, title: '재인증 검증기를 쓸 수 없습니다', retryAfterSeconds: 5 });
const invalidRequest = (title: string) => new ProblemError({ type: 'invalid-request', status: 400, title });
const deliveryNotFound = () => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다', detail: '알림 배송을 찾을 수 없습니다' });

/** 쿠키 인증 쓰기의 X-Requested-With(비-safelisted 머리, 사전 요청을 강제한다, ASVS 3.5.1). 없거나 비면 400 */
function requireRequestedWith(request: FastifyRequest): void {
  const requestedWith = request.headers['x-requested-with'];
  if (typeof requestedWith !== 'string' || requestedWith.trim() === '') throw invalidRequest('X-Requested-With 머리가 없습니다');
}

/** 배송 ID는 UUID만. 틀리면 없는 배송과 같은 404다 */
function deliveryIdOf(raw: string): string {
  const deliveryId = raw.toLowerCase();
  if (!z.uuid().safeParse(deliveryId).success) throw deliveryNotFound();
  return deliveryId;
}

@Controller('v1/ops/notification-deliveries')
export class NotificationDeliveriesController {
  constructor(
    private readonly deliveries: NotificationDeliveries,
    @Optional() @Inject(NOTIFICATION_DELIVERIES_REAUTH) private readonly reauth?: ApprovalReauthVerifier,
  ) {}

  @Get()
  @Header('Cache-Control', 'private, no-store')
  @Roles(['operator', 'commander', 'cs_agent', 'cs_lead'])
  @ContractRouteSchema({ query: ListOpsNotificationDeliveriesQueryParams, responses: { 200: ListOpsNotificationDeliveriesResponse } })
  async list(
    @ContractQuery(ListOpsNotificationDeliveriesQueryParams) query: z.output<typeof ListOpsNotificationDeliveriesQueryParams>,
    @CurrentPrincipal() me: Principal,
  ) {
    return this.deliveries.list(actorOf(me), {
      ...(query.status !== undefined ? { status: query.status } : {}),
      ...(query.cursor !== undefined ? { cursor: query.cursor } : {}),
      ...(query.limit !== undefined ? { limit: query.limit } : {}),
    });
  }

  @Post(':deliveryId/resends')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  @Roles(['cs_lead'])
  @ContractRouteSchema({ responses: { 202: CreateOpsNotificationResendResponse } })
  async resend(
    @Param('deliveryId') deliveryIdRaw: string,
    @Req() request: FastifyRequest,
    @Body() body: unknown,
    @CurrentPrincipal() me: Principal,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
  ): Promise<z.output<typeof CreateOpsNotificationResendResponse>> {
    requireRequestedWith(request);
    const key = parseIdempotencyKey(idempotencyKey);
    if (!key) throw idempotencyKeyInvalid();
    const parsed = ResendBody.safeParse(body ?? {});
    if (!parsed.success) throw new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });
    await this.#verifyReauth(me, request);
    return this.deliveries.resend(actorOf(me), deliveryIdOf(deliveryIdRaw), key, parsed.data.reason);
  }

  @Post(':deliveryId/cs-case-retries')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  @Roles(['cs_agent', 'cs_lead'])
  @ContractRouteSchema({ responses: { 202: CreateOpsNotificationCsCaseRetryResponse } })
  async retryCsCase(@Param('deliveryId') deliveryIdRaw: string, @Req() request: FastifyRequest, @CurrentPrincipal() me: Principal): Promise<z.output<typeof CreateOpsNotificationCsCaseRetryResponse>> {
    requireRequestedWith(request);
    return this.deliveries.requeueCsCase(actorOf(me), deliveryIdOf(deliveryIdRaw));
  }

  /** X-Reauth-Token(act=OPS_COMMAND, 패스키, 그 세션)을 본다. 막히면 감사·CS 건을 쓰지 않는다 */
  async #verifyReauth(me: Principal, request: FastifyRequest): Promise<void> {
    const token = one(request.headers['x-reauth-token'] as string | string[] | undefined);
    if (token === undefined || token === '') throw reauthRequired();
    if (!this.reauth) throw reauthUnavailable();
    try {
      const v = await this.reauth.verify(token, { sessionId: me.sessionId, act: 'OPS_COMMAND' });
      if (v.accountId !== me.accountId) throw reauthRequired();
    } catch (e) {
      if (e instanceof ProblemError) throw e;
      if (e instanceof ReauthUnavailable) throw reauthUnavailable();
      throw reauthRequired();
    }
  }
}

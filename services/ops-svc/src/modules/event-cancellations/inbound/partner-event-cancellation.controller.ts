// 받는 층: 파트너 회차 취소·연기 요청과 상태(openapi /v1/partner/events/{eventId}/cancellation, BAT-420 GAT-110 P, R-T36, SCR-044 서버).
// gw-partner가 이 경로만 ops-svc로 보낸다. 소속은 세션 테넌트와 core 판매 설정의 promoterId로만 보고(본문·쿼리의 promoterId는 쓰지 않는다),
// 없는 회차·판매 승인 전 회차·다른 파트너 회차는 같은 404다(authz-matrix §4.1).
import { type CanActivate, Controller, type ExecutionContext, Get, Header, HttpCode, Inject, Injectable, Post, UseGuards } from '@nestjs/common';
import { ContractBody, ContractParams, ContractRouteSchema, CurrentPrincipal, IdempotencyRequest, Idempotent, PLATFORM_LOGGER, type PlatformLogger, type Principal, ProblemError, Roles, currentPrincipal } from '@peaket/platform';
import { z } from 'zod';
import { EventCancellations, type PartnerActor } from '../application/event-cancellations.js';
import { FAULTS, KINDS, PartnerStatus, View, fail } from './views.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const Params = z.object({ eventId: z.string().min(1) });
// 길이·연기 일시 규칙은 유스케이스가 본다(400 invalid-body·422 postponement-date-invalid가 한 곳에서 나오게)
const PartnerBody = z
  .object({
    kind: z.enum(KINDS),
    reason: z.string(),
    faultOpinion: z.enum(FAULTS).optional(),
    evidenceRef: z.string().optional(),
    newStartsAt: z.string().optional(),
  })
  .strict();

/** 세션 테넌트가 없으면 소속을 확인할 수 없다(503, core·payment 파트너 경로와 같다) */
const partnerActorOf = (me: Principal): PartnerActor => {
  if (!me.tenantId) throw new ProblemError({ type: 'authz-unavailable', status: 503, title: '권한을 확인하지 못했습니다' });
  return { accountId: me.accountId, sessionId: me.sessionId, role: me.role ?? 'partner_member', tenantId: me.tenantId };
};

/**
 * 파트너 관리자만 요청을 쓴다(RV-02, openapi createPartnerEventCancellation 403).
 * 전역 역할 가드는 ForbiddenException을 about:blank로 답해 화면이 실무자 문구·버튼 끔을 고를 수 없다.
 * 그래서 이 경로의 역할 실패는 집안의 다른 파트너 관리자 경로와 같은 Problem type partner-admin-required로 답한다
 * (ProblemError type은 케밥 표기만 받는다, guidelines §2·§64. 화면은 partner_member 별칭도 함께 받는다).
 * 거절한 시도는 보안 로그에 남긴다(ASVS v5.0.0-16.3.2). 본문은 싣지 않고, 누가 했는지는 같은 traceId의 요청 줄에 있는 가명으로 잇는다.
 */
@Injectable()
export class PartnerAdminGuard implements CanActivate {
  constructor(@Inject(PLATFORM_LOGGER) private readonly logger: PlatformLogger) {}

  canActivate(context: ExecutionContext): boolean {
    const me = currentPrincipal();
    if (me?.role === 'partner_admin') return true;
    const eventId = context.switchToHttp().getRequest<{ params?: { eventId?: string } }>().params?.eventId;
    this.logger.warn(
      { security: 'partner_event_cancellation_authz_denied', role: me?.role ?? 'unknown', reason: 'partner-admin-required', ...(eventId !== undefined && UUID.test(eventId) ? { eventId } : {}) },
      '파트너 회차 취소 요청 권한 시도 실패(ASVS 16.3.2)',
    );
    throw new ProblemError({ type: 'partner-admin-required', status: 403, title: '파트너 관리자만 할 수 있습니다' });
  }
}

@Controller('v1/partner/events')
export class PartnerEventCancellationController {
  constructor(private readonly cancellations: EventCancellations) {}

  @Post(':eventId/cancellation')
  @HttpCode(202)
  // 역할 가드는 partner_member를 통과시키고 PartnerAdminGuard가 partner-admin-required Problem으로 답한다(RV-02)
  @Roles(['partner_admin', 'partner_member'])
  @UseGuards(PartnerAdminGuard)
  @Idempotent({ operation: 'CREATE_PARTNER_EVENT_CANCELLATION' })
  // 본문은 @ContractBody만 본다. 여기 body를 적으면 Fastify가 가드보다 먼저 검사해, 권한 없는 사람이 403이 아니라 400을 받고 거절 기록도 남지 않는다
  @ContractRouteSchema({ params: Params, responses: { 202: View } })
  async request(
    @ContractParams(Params) params: z.output<typeof Params>,
    @ContractBody(PartnerBody) body: z.output<typeof PartnerBody>,
    @CurrentPrincipal() me: Principal,
    @IdempotencyRequest() idem: IdempotencyRequest,
  ) {
    const actor = partnerActorOf(me);
    try {
      return await this.cancellations.requestByPartner(params.eventId, body, actor, idem);
    } catch (err) {
      return fail(err);
    }
  }

  @Get(':eventId/cancellation')
  @Header('Cache-Control', 'no-store')
  @Roles(['partner_admin', 'partner_member'])
  @ContractRouteSchema({ params: Params, responses: { 200: PartnerStatus } })
  async status(@ContractParams(Params) params: z.output<typeof Params>, @CurrentPrincipal() me: Principal) {
    const actor = partnerActorOf(me);
    try {
      return await this.cancellations.partnerStatus(params.eventId, actor.tenantId);
    } catch (err) {
      return fail(err);
    }
  }
}

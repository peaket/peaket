// F-06-9 CS 처리함 알림 미도달 건 목록의 core-svc 내부 입구(GET /internal/v1/notify/deliveries, notify §4.10.1, ADR-0389).
// public 관제 API는 ops-svc가 권한·감사·화면을 맡고 이 경로를 부른다(내부 토큰, ops-svc 신원만).
// 응답의 받는 사람은 가린 값뿐이고 원문 이메일·전화번호는 싣지 않는다. Cache-Control: no-store.
// F-06-9-queue: POST /internal/v1/notify/cs-case-jobs/{deliveryId}/requeue는 DEAD 대기열 행을 되돌린다(notify §4.10.1).
// 202 {status:"PENDING", result}(되돌림·이미 처리 중), 409 notification-cs-case-already-open(DONE), 404(형식·없는 행)다.
import { Controller, Get, Header, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ContractRouteSchema, InternalTokenGuard, ProblemError, Roles } from '@peaket/platform';
import { z } from 'zod';
import {
  NotificationCsCaseRequeueResponse,
  NotificationDeliveries,
  NotificationDeliveryPageSchema,
  NotifyDeliveryListProblem,
  type NotificationCsCaseRequeueView,
  type NotificationDeliveryPageView,
} from '../application/notification-deliveries.js';

const notFound = () => new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다', detail: 'CS 건 열기 대기열 기록이 없습니다' });

@Controller('internal/v1/notify')
@Roles(['public'])
@UseGuards(InternalTokenGuard)
export class InternalNotifyDeliveriesController {
  constructor(private readonly deliveries: NotificationDeliveries) {}

  @Get('deliveries')
  @Header('Cache-Control', 'no-store')
  @ContractRouteSchema({ responses: { 200: NotificationDeliveryPageSchema } })
  async list(@Query() q: Record<string, string | string[] | undefined>): Promise<NotificationDeliveryPageView> {
    const one = (v: string | string[] | undefined): string | undefined => (typeof v === 'string' ? v : undefined);
    const limitRaw = one(q.limit);
    const limit = limitRaw === undefined || limitRaw === '' ? undefined : Number(limitRaw);
    try {
      return await this.deliveries.list({ status: one(q.status), limit, cursor: one(q.cursor) });
    } catch (e) {
      if (e instanceof NotifyDeliveryListProblem) {
        throw new ProblemError({ type: e.code === 'INVALID_CURSOR' ? 'invalid-cursor' : 'invalid-query', status: 400, title: e.message });
      }
      throw e;
    }
  }

  @Post('cs-case-jobs/:deliveryId/requeue')
  @HttpCode(202)
  @Header('Cache-Control', 'no-store')
  @ContractRouteSchema({ responses: { 202: NotificationCsCaseRequeueResponse } })
  async requeueCsCase(@Param('deliveryId') deliveryIdRaw: string): Promise<NotificationCsCaseRequeueView> {
    const deliveryId = deliveryIdRaw.toLowerCase();
    if (!z.uuid().safeParse(deliveryId).success) throw notFound();
    const result = await this.deliveries.requeueCsCase(deliveryId);
    if (result === 'NOT_FOUND') throw notFound();
    if (result === 'ALREADY_DONE') throw new ProblemError({ type: 'notification-cs-case-already-open', status: 409, title: '이미 CS 건이 열렸습니다' });
    return { status: 'PENDING', result };
  }
}

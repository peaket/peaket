// F-06-9 CS 처리함 알림 미도달 건 목록의 core-svc 내부 입구(GET /internal/v1/notify/deliveries, notify §4.10.1, ADR-0389).
// public 관제 API는 ops-svc가 권한·감사·화면을 맡고 이 경로를 부른다(내부 토큰, ops-svc 신원만).
// 응답의 받는 사람은 가린 값뿐이고 원문 이메일·전화번호는 싣지 않는다. Cache-Control: no-store.
import { Controller, Get, Header, Query, UseGuards } from '@nestjs/common';
import { ContractRouteSchema, InternalTokenGuard, ProblemError, Roles } from '@peaket/platform';
import { NotificationDeliveries, NotificationDeliveryPageSchema, NotifyDeliveryListProblem, type NotificationDeliveryPageView } from '../application/notification-deliveries.js';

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
}

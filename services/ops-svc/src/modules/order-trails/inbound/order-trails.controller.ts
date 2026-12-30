// 받는 층: 주문 하나가 겪은 일(openapi getOpsOrderTrail, SCR-031 ③, control-tower §7, ADR-0679). 이름·연락처·결제 참조는 원천이 주지 않는다.
import { Controller, Get, Header, Inject } from '@nestjs/common';
import { GetOpsOrderTrailParams, GetOpsOrderTrailResponse } from '@peaket/contracts/openapi/ops';
import { ContractParams, ContractRouteSchema, ProblemError, Roles } from '@peaket/platform';
import type { z } from 'zod';
import type { OrderTrail, OrderTrails } from '../application/order-trail.js';
import { ORDER_TRAILS } from '../tokens.js';

@Controller('v1/ops/order-trails')
export class OrderTrailsController {
  constructor(@Inject(ORDER_TRAILS) private readonly trails: OrderTrails) {}

  @Get(':orderRef')
  @Header('Cache-Control', 'no-store')
  @Roles(['viewer', 'operator', 'commander', 'cs_agent', 'cs_lead'])
  @ContractRouteSchema({ params: GetOpsOrderTrailParams, responses: { 200: GetOpsOrderTrailResponse } })
  async get(@ContractParams(GetOpsOrderTrailParams) { orderRef }: z.output<typeof GetOpsOrderTrailParams>): Promise<OrderTrail> {
    let trail: OrderTrail | undefined;
    try {
      trail = await this.trails.find(orderRef);
    } catch {
      throw new ProblemError({ type: 'order-trail-unavailable', status: 503, title: '주문 이력을 지금 읽지 못했습니다' });
    }
    if (!trail) throw new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
    return trail;
  }
}

// 주문 승인 근거 내부 HTTP(F-06-3 IR-03). 내부 토큰 뒤에서 ops-svc·identity-svc가 읽는다.
import { Controller, Get, Param, Res, UseGuards } from '@nestjs/common';
import { ContractRouteSchema, InternalTokenGuard, ProblemError, Roles } from '@peaket/platform';
import { z } from 'zod';
import type { FastifyReply } from 'fastify';
import { ApprovalBasisOrders } from '../application/approval-basis.js';

/**
 * ops-svc의 재량 면제 판정과 identity-svc의 미성년 나이 판정이 읽는 승인 근거를 돌려준다.
 * 좌석·연락처·카드·계좌는 싣지 않는다. 주문·결제 상태가 나가므로 캐시하지 않는다(cache-control: no-store).
 * 없는 주문은 두 경로 모두 404 하나로 답한다(승인 근거의 유무를 나누어 알리지 않는다).
 */
@Controller('internal/v1/orders')
@UseGuards(InternalTokenGuard)
export class InternalApprovalBasisController {
  constructor(private readonly basis: ApprovalBasisOrders) {}

  @Get(':orderId/approval-basis')
  @Roles(['public'])
  @ContractRouteSchema({ responses: { 200: z.record(z.string(), z.unknown()) } })
  async approvalBasis(@Param('orderId') orderId: string, @Res({ passthrough: true }) reply: FastifyReply) {
    void reply.header('cache-control', 'no-store');
    const out = await this.basis.basis(orderId);
    if (!out) throw new ProblemError({ type: 'order-not-found', status: 404, title: '주문을 찾지 못했습니다' });
    return out;
  }

  @Get(':orderId/minor-contract-basis')
  @Roles(['public'])
  @ContractRouteSchema({ responses: { 200: z.record(z.string(), z.unknown()) } })
  async minorContractBasis(@Param('orderId') orderId: string, @Res({ passthrough: true }) reply: FastifyReply) {
    void reply.header('cache-control', 'no-store');
    const out = await this.basis.minorContractBasis(orderId);
    if (!out) throw new ProblemError({ type: 'order-not-found', status: 404, title: '주문을 찾지 못했습니다' });
    return out;
  }
}

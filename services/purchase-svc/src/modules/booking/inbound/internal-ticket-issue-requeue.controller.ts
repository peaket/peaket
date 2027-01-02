// CS '다시 발권' 내부 HTTP(F-06-3 T3). ops-svc만 내부 토큰으로 부른다.
// 발권 큐 행의 next_attempt_at을 지금으로 당긴다. 주문이 APPROVED가 아니면 409, 행이 없으면 404다.
import { Controller, HttpCode, Inject, Param, Post, UseGuards } from '@nestjs/common';
import { ContractRouteSchema, InternalTokenGuard, ProblemError, Roles } from '@peaket/platform';
import { z } from 'zod';
import type { TicketIssueRequeue } from '../domain/ports.js';

export const TICKET_ISSUE_REQUEUE = Symbol('TICKET_ISSUE_REQUEUE');

const Response = z.object({ status: z.literal('REQUEUED') });

@Controller('internal/v1/orders')
@UseGuards(InternalTokenGuard)
export class InternalTicketIssueRequeueController {
  constructor(@Inject(TICKET_ISSUE_REQUEUE) private readonly requeue: TicketIssueRequeue) {}

  @Post(':orderId/ticket-issue-requeue')
  @HttpCode(202)
  @Roles(['public'])
  @ContractRouteSchema({ responses: { 202: Response } })
  async requeueOrder(@Param('orderId') orderId: string): Promise<z.output<typeof Response>> {
    const result = await this.requeue.requeue(orderId);
    if (result === 'not-found') throw new ProblemError({ type: 'order-not-found' });
    if (result === 'not-approved') throw new ProblemError({ type: 'ticket-issue-not-approved' });
    return { status: 'REQUEUED' };
  }
}

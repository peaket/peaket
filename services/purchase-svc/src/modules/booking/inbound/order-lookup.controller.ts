// F-04-15 core-svc support → purchase-svc 내부 HTTP: 예매번호로 그 계정의 주문을 확인한다.
// 내부 토큰이 없거나 틀리면 401, accountId가 없거나 틀리면 400, 없는 주문·남의 주문·모양이 틀린 예매번호는 모두 404다.
// 응답은 주문 번호·회차·상태·등급별 매수와 표시용 공연명·시각뿐이고 이름·전화번호·좌석 ID는 싣지 않는다.
import { type CanActivate, Controller, type ExecutionContext, Get, Inject, Injectable, Optional, Param, Query, Res, UnauthorizedException, UseGuards } from '@nestjs/common';
import { ContractRouteSchema, constantTimeEqual, INTERNAL_TOKEN, INTERNAL_TOKEN_REQUIRED, ProblemError, Roles } from '@peaket/platform';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { SaleConfigs } from '../domain/ports.js';
import type { OrderLookupReader } from '../domain/ports.js';

export const ORDER_LOOKUP_READER = Symbol.for('peaket.booking.order-lookup-reader');
export const ORDER_LOOKUP_CONFIGS = Symbol.for('peaket.booking.order-lookup-configs');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const OrderLookupResponse = z.object({
  orderId: z.string().uuid(),
  bookingNo: z.string(),
  eventId: z.string().uuid(),
  status: z.string(),
  itemCount: z.number().int().nonnegative(),
  eventTitle: z.string().optional(),
  eventStartsAt: z.string().optional(),
  tiers: z.array(z.object({ tierName: z.string(), quantity: z.number().int().positive() })).optional(),
});

/** notice-view와 같은 내부 토큰 가드(운영에서 토큰이 없으면 시작을 막는다) */
@Injectable()
export class OrderLookupTokenGuard implements CanActivate {
  constructor(
    @Optional() @Inject(INTERNAL_TOKEN) private readonly expected?: string,
    @Optional() @Inject(INTERNAL_TOKEN_REQUIRED) private readonly required = false,
  ) {}

  onModuleInit(): void {
    if (this.required && !this.expected) throw new Error('PEAKET_INTERNAL_TOKEN이 없다(관련 주문 확인 내부 HTTP 공유 토큰이 운영에서 꼭 필요하다)');
  }

  canActivate(context: ExecutionContext): boolean {
    if (!this.expected) return !this.required;
    const request = context.switchToHttp().getRequest<FastifyRequest>();
    const got = request.headers['x-peaket-internal-token'];
    const value = Array.isArray(got) ? got[0] : got;
    if (typeof value !== 'string' || !constantTimeEqual(value, this.expected)) throw new UnauthorizedException();
    return true;
  }
}

@Controller('internal/v1/orders')
@UseGuards(OrderLookupTokenGuard)
export class OrderLookupController {
  constructor(
    @Optional() @Inject(ORDER_LOOKUP_READER) private readonly reader?: OrderLookupReader,
    @Optional() @Inject(ORDER_LOOKUP_CONFIGS) private readonly configs?: SaleConfigs,
  ) {}

  @Get('by-number/:orderRef')
  @Roles(['public'])
  @ContractRouteSchema({ responses: { 200: OrderLookupResponse } })
  async lookup(@Param('orderRef') orderRef: string, @Query('accountId') accountId: string | undefined, @Res({ passthrough: true }) reply: FastifyReply) {
    void reply.header('cache-control', 'no-store');
    if (!accountId || !UUID.test(accountId)) throw new ProblemError({ type: 'invalid-query', status: 400, title: 'accountId가 필요합니다' });
    // 모양이 틀린 예매번호도 '없는 주문'과 같은 404로 답한다(코어는 404를 422 order-ref-invalid로 바꾼다).
    const found = await this.reader?.findByNumber(orderRef, accountId);
    if (!found) throw new ProblemError({ type: 'not-found', status: 404, title: '주문을 찾을 수 없습니다' });

    const config = this.configs ? await this.configs.get(found.eventId).catch(() => undefined) : undefined;
    const tierNames = config?.tierNames ?? {};
    return {
      orderId: found.orderId,
      bookingNo: found.bookingNo,
      eventId: found.eventId,
      status: found.status,
      itemCount: found.itemCount,
      ...(config?.title ? { eventTitle: config.title } : {}),
      ...(config?.startsAtMs !== undefined ? { eventStartsAt: new Date(config.startsAtMs).toISOString() } : {}),
      ...(found.tiers.length > 0 ? { tiers: found.tiers.map((t) => ({ tierName: tierNames[t.tierId] ?? t.tierId, quantity: t.quantity })) } : {}),
    };
  }
}

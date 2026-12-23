// 받는 층: 상품 정산서 원천(payment-svc 내부 호출, settlement §4.5). 같은 PEAKET_INTERNAL_TOKEN을 쓴다.
// GET internal/v1/shop/product-settlement-items?from=YYYY-MM-DD&to=YYYY-MM-DD.
// 두 날짜는 정산 기준일 범위이고 둘 다 필수다. 형식이 틀리면 400으로 거절한다.
// 응답은 from·to와 정산 항목 배열(items)이며, 금액·수수료율은 payment-svc가 정산서를 만들 때 그대로 쓴다.
// 배송비(shipping)만은 어느 줄이 실을지 payment-svc가 다시 정한다(ADR-0525 결정 4).
// GET internal/v1/shop/product-settlement-awaiting?promoterId=UUID는 한 판매자의 '정산 대기' 금액 원천이다(ADR-0525 결정 1).
import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { ContractRouteSchema, InternalTokenGuard, ProblemError, Roles } from '@peaket/platform';
import { z } from 'zod';
import { MerchSettlements } from '../application/merch-settlements.js';

const ItemSchema = z
  .object({
    itemId: z.string(),
    orderId: z.string(),
    promoterId: z.string(),
    eventId: z.string().nullable(),
    pg: z.enum(['TOSS', 'PORTONE']),
    pgStore: z.enum(['STANDARD', 'ESCROW']),
    productId: z.string(),
    productName: z.string(),
    quantity: z.number(),
    grossAmount: z.number(),
    refundedAmount: z.number(),
    commissionRateBp: z.number(),
    basisDate: z.string(),
    returnStatus: z.string(),
    eventEndsAt: z.string().nullable(),
    shipping: z.object({ orderFee: z.number(), included: z.number() }),
  })
  .passthrough();
const ProductSettlementResponse = z.object({ from: z.string(), to: z.string(), items: z.array(ItemSchema) });
const AwaitingQuery = z.object({ promoterId: z.uuid() });
const AwaitingResponse = z.object({
  orders: z.array(z.object({ orderId: z.string(), shippingFee: z.number(), items: z.array(z.object({ itemId: z.string(), amount: z.number() })) })),
});
const invalidQuery = () => new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다' });

@Controller('internal/v1/shop')
@Roles(['public'])
@UseGuards(InternalTokenGuard)
export class InternalMerchSettlementController {
  constructor(private readonly settlements: MerchSettlements) {}

  @Get('product-settlement-items')
  @ContractRouteSchema({ responses: { 200: ProductSettlementResponse } })
  async list(@Query('from') from?: string, @Query('to') to?: string) {
    if (!from || !to || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) {
      throw invalidQuery();
    }
    try {
      return await this.settlements.list({ from, to });
    } catch (e) {
      if (e instanceof Error && e.name === 'MerchProblem') {
        const p = e as Error & { type: string; status: number; title: string };
        throw new ProblemError({ type: p.type, status: p.status, title: p.title });
      }
      throw e;
    }
  }

  @Get('product-settlement-awaiting')
  @ContractRouteSchema({ responses: { 200: AwaitingResponse } })
  async awaiting(@Query('promoterId') promoterId?: string) {
    const query = AwaitingQuery.safeParse({ promoterId });
    if (!query.success) throw invalidQuery();
    return this.settlements.unsettled(query.data.promoterId.toLowerCase());
  }
}

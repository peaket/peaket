// 받는 층: 상품 정산서 원천(payment-svc 내부 호출, settlement §4.5). 같은 PEAKET_INTERNAL_TOKEN을 쓴다.
// GET internal/v1/shop/product-settlement-items?from=YYYY-MM-DD&to=YYYY-MM-DD.
// 두 날짜는 정산 기준일 범위다. from이 없으면 to까지의 항목 가운데 아직 정산서에 들지 않은 것 전부다(ADR-0538 결정 1). 형식이 틀리면 400으로 거절한다.
// 응답은 from·to와 정산 항목 배열(items)이며, 금액·수수료율은 payment-svc가 정산서를 만들 때 그대로 쓴다.
// 배송비(shipping)만은 어느 줄이 실을지 payment-svc가 다시 정한다(ADR-0525 결정 4).
// GET internal/v1/shop/product-settlement-awaiting?promoterId=UUID는 한 판매자의 '정산 대기' 금액 원천이다(ADR-0525 결정 1).
// POST internal/v1/shop/product-settlement-marks는 정산서에 든 항목을 표시한다. GET internal/v1/shop/product-settlement-refunds?at=&refundId=&limit=는 계산 뒤 환급의 원천이다(ADR-0538).
// GET internal/v1/shop/product-settlement-return-fees?to=는 판매자에게 줄 반품 배송비다(ADR-0539).
import { Body, Controller, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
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
    shipping: z.object({ orderFee: z.number(), included: z.number(), refunded: z.number() }),
  })
  .passthrough();
const ProductSettlementResponse = z.object({ from: z.string().optional(), to: z.string(), items: z.array(ItemSchema) });
const AwaitingQuery = z.object({ promoterId: z.uuid() });
const AwaitingResponse = z.object({
  orders: z.array(z.object({ orderId: z.string(), shippingFee: z.number(), items: z.array(z.object({ itemId: z.string(), amount: z.number() })) })),
});
/** 204는 본문이 없다 */
const NoBody = z.object({}).strict();
const MarksBody = z.strictObject({ statementId: z.uuid(), itemIds: z.array(z.uuid()).max(1_000), returnFeeRefundIds: z.array(z.uuid()).max(1_000).optional() }).refine((b) => b.itemIds.length + (b.returnFeeRefundIds?.length ?? 0) > 0);
const ReturnFeesResponse = z.object({ fees: z.array(z.object({ refundId: z.string(), promoterId: z.string(), pg: z.enum(['TOSS', 'PORTONE']), pgStore: z.enum(['STANDARD', 'ESCROW']), amount: z.number() })) });
const RefundsQuery = z.object({ at: z.iso.datetime(), refundId: z.uuid(), limit: z.coerce.number().int().min(1).max(500) });
const RefundsResponse = z.object({
  refunds: z.array(z.object({ refundId: z.string(), orderId: z.string(), refundedAt: z.string() })),
  orders: z.array(z.object({ orderId: z.string(), shippingRefunded: z.number(), items: z.array(z.object({ itemId: z.string(), commissionRateBp: z.number(), refundedAmount: z.number() })) })),
});
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const invalidQuery = () => new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다' });

@Controller('internal/v1/shop')
@Roles(['public'])
@UseGuards(InternalTokenGuard)
export class InternalMerchSettlementController {
  constructor(private readonly settlements: MerchSettlements) {}

  @Get('product-settlement-items')
  @ContractRouteSchema({ responses: { 200: ProductSettlementResponse } })
  async list(@Query('from') from?: string, @Query('to') to?: string) {
    if (!to || !DATE.test(to) || (from !== undefined && !DATE.test(from))) throw invalidQuery();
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

  @Post('product-settlement-marks')
  @HttpCode(204)
  @ContractRouteSchema({ responses: { 204: NoBody } })
  async mark(@Body() body: unknown): Promise<void> {
    const parsed = MarksBody.safeParse(body);
    if (!parsed.success) throw new ProblemError({ type: 'invalid-body', status: 400, title: '요청 본문이 올바르지 않습니다' });
    await this.settlements.markSettled(parsed.data.statementId, parsed.data.itemIds, parsed.data.returnFeeRefundIds);
  }

  @Get('product-settlement-return-fees')
  @ContractRouteSchema({ responses: { 200: ReturnFeesResponse } })
  async returnFees(@Query('to') to?: string) {
    if (!to || !DATE.test(to)) throw invalidQuery();
    return this.settlements.returnFees(to);
  }

  @Get('product-settlement-refunds')
  @ContractRouteSchema({ responses: { 200: RefundsResponse } })
  async refunds(@Query() raw: Record<string, unknown>) {
    const query = RefundsQuery.safeParse(raw);
    if (!query.success) throw invalidQuery();
    const page = await this.settlements.refunded({ at: new Date(query.data.at), refundId: query.data.refundId.toLowerCase() }, query.data.limit);
    return { refunds: page.refunds.map((r) => ({ ...r, refundedAt: r.refundedAt.toISOString() })), orders: page.orders };
  }
}

// core-svc shop 상품 정산 원천 HTTP 클라이언트(/internal/v1/shop/product-settlement-items, …-awaiting, …-marks, …-refunds).
import { createExternalHttpClient, ProblemError, type ExternalHttpClient } from '@peaket/platform';
import { z } from 'zod';
import type { ProductSettlementSource } from '../domain/ports.js';
import type { AwaitingProductOrder, ProductReturnFee, ProductSettlementItem, RefundedProductOrderPage } from '../domain/settlement.js';

/** 화면의 목록이 이 답을 기다린다. 한도를 넘으면 금액 없이 목록을 준다(MV-05, ADR-0525 결정 3) */
const AWAITING_TIMEOUT_MS = 2_000;
const Won = z.number().int().nonnegative();
const AwaitingResponse = z.object({ orders: z.array(z.object({ orderId: z.uuid(), shippingFee: Won, items: z.array(z.object({ itemId: z.uuid(), amount: z.number().int() })) })) });
const RefundsResponse = z.object({
  refunds: z.array(z.object({ refundId: z.uuid(), refundedAt: z.iso.datetime().transform((at) => new Date(at)) })),
  orders: z.array(z.object({ orderId: z.uuid(), shippingRefunded: Won, items: z.array(z.object({ itemId: z.uuid(), commissionRateBp: z.number().int().min(0).max(10_000), refundedAmount: Won })) })),
});
const ReturnFeesResponse = z.object({ fees: z.array(z.object({ refundId: z.uuid(), promoterId: z.uuid(), pg: z.enum(['TOSS', 'PORTONE']), pgStore: z.enum(['STANDARD', 'ESCROW']), amount: Won })) });
/** core가 한 요청에 받는 항목 수 */
const MARKS_PER_REQUEST = 1_000;

const unavailable = () => new ProblemError({ type: 'product-settlement-source-unavailable', status: 503, title: '상품 정산 원천을 읽을 수 없습니다' });

export class HttpProductSettlementSource implements ProductSettlementSource {
  readonly #client: Pick<ExternalHttpClient, 'request'>;
  constructor(
    baseUrl: string,
    private readonly internalToken?: string,
  ) {
    this.#client = createExternalHttpClient({ provider: 'core-svc', baseUrl, timeoutCapMs: 5_000 });
  }

  async listUnsettledItems(through: string): Promise<ProductSettlementItem[]> {
    const res = await this.#client.request({
      method: 'GET',
      path: '/internal/v1/shop/product-settlement-items',
      query: { to: through },
      headers: this.#headers(),
      timeoutCapMs: 5_000,
    });
    if (!res.ok) throw unavailable();
    return ((await res.json()) as { items: ProductSettlementItem[] }).items;
  }

  async listAwaitingOrders(promoterId: string): Promise<AwaitingProductOrder[]> {
    const res = await this.#client.request({
      method: 'GET',
      path: '/internal/v1/shop/product-settlement-awaiting',
      query: { promoterId },
      headers: this.#headers(),
      timeoutCapMs: AWAITING_TIMEOUT_MS,
    });
    if (!res.ok) throw unavailable();
    const body = AwaitingResponse.safeParse(await res.json());
    if (!body.success) throw unavailable();
    return body.data.orders;
  }

  async listReturnFees(through: string): Promise<ProductReturnFee[]> {
    const res = await this.#client.request({ method: 'GET', path: '/internal/v1/shop/product-settlement-return-fees', query: { to: through }, headers: this.#headers(), timeoutCapMs: 5_000 });
    if (!res.ok) throw unavailable();
    const body = ReturnFeesResponse.safeParse(await res.json());
    if (!body.success) throw unavailable();
    return body.data.fees;
  }

  async markSettled(statementId: string, itemIds: readonly string[], returnFeeRefundIds: readonly string[] = []): Promise<void> {
    for (let i = 0; i < Math.max(itemIds.length, returnFeeRefundIds.length); i += MARKS_PER_REQUEST) {
      const res = await this.#client.request({
        method: 'POST',
        path: '/internal/v1/shop/product-settlement-marks',
        headers: { 'content-type': 'application/json', ...this.#headers() },
        body: JSON.stringify({
          statementId,
          itemIds: itemIds.slice(i, i + MARKS_PER_REQUEST),
          ...(returnFeeRefundIds.length > 0 ? { returnFeeRefundIds: returnFeeRefundIds.slice(i, i + MARKS_PER_REQUEST) } : {}),
        }),
        timeoutCapMs: 5_000,
      });
      if (!res.ok) throw unavailable();
    }
  }

  async listRefundedOrders(after: { at: Date; refundId: string }, limit: number): Promise<RefundedProductOrderPage> {
    const res = await this.#client.request({
      method: 'GET',
      path: '/internal/v1/shop/product-settlement-refunds',
      query: { at: after.at.toISOString(), refundId: after.refundId, limit: String(limit) },
      headers: this.#headers(),
      timeoutCapMs: 5_000,
    });
    if (!res.ok) throw unavailable();
    const body = RefundsResponse.safeParse(await res.json());
    if (!body.success) throw unavailable();
    return body.data;
  }

  #headers(): Record<string, string> {
    return this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {};
  }
}

/** 원천 주소가 없는 개발·시험 조립. 상품 정산 계산은 503이다. */
export class UnavailableProductSettlementSource implements ProductSettlementSource {
  async listUnsettledItems(): Promise<ProductSettlementItem[]> {
    throw unavailable();
  }
}

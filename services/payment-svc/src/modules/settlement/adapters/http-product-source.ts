// core-svc shop 상품 정산 원천 HTTP 클라이언트(GET /internal/v1/shop/product-settlement-items, …/product-settlement-awaiting).
import { createExternalHttpClient, ProblemError, type ExternalHttpClient } from '@peaket/platform';
import { z } from 'zod';
import type { ProductSettlementSource } from '../domain/ports.js';
import type { AwaitingProductOrder, ProductSettlementItem } from '../domain/settlement.js';

/** 화면의 목록이 이 답을 기다린다. 한도를 넘으면 금액 없이 목록을 준다(MV-05, ADR-0525 결정 3) */
const AWAITING_TIMEOUT_MS = 2_000;
const Won = z.number().int().nonnegative();
const AwaitingResponse = z.object({ orders: z.array(z.object({ orderId: z.uuid(), shippingFee: Won, items: z.array(z.object({ itemId: z.uuid(), amount: z.number().int() })) })) });

const unavailable = () => new ProblemError({ type: 'product-settlement-source-unavailable', status: 503, title: '상품 정산 원천을 읽을 수 없습니다' });

export class HttpProductSettlementSource implements ProductSettlementSource {
  readonly #client: Pick<ExternalHttpClient, 'request'>;
  constructor(
    baseUrl: string,
    private readonly internalToken?: string,
  ) {
    this.#client = createExternalHttpClient({ provider: 'core-svc', baseUrl, timeoutCapMs: 5_000 });
  }

  async listProductItems(from: string, to: string): Promise<ProductSettlementItem[]> {
    const res = await this.#client.request({
      method: 'GET',
      path: '/internal/v1/shop/product-settlement-items',
      query: { from, to },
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

  #headers(): Record<string, string> {
    return this.internalToken ? { 'x-peaket-internal-token': this.internalToken } : {};
  }
}

/** 원천 주소가 없는 개발·시험 조립. 상품 정산 계산은 503이다. */
export class UnavailableProductSettlementSource implements ProductSettlementSource {
  async listProductItems(): Promise<ProductSettlementItem[]> {
    throw unavailable();
  }
}

// 받는 층: 팬 굿즈 상품 목록·상세(openapi listShopProducts·getShopProduct, FR-015, SCR-015).
// 공개 경로라 인증을 받지 않고, 계약 밖 쿼리는 400으로 닫는다(type·linkedEventId만 받는다, guidelines §11).
// 상세는 계약이 적은 공개 캐시(Cache-Control: public, max-age=0, s-maxage=5)를 쓴다.
import { Controller, Get, Res } from '@nestjs/common';
import { GetShopProductParams, GetShopProductResponse, ListShopProductsQueryParams, ListShopProductsResponse } from '@peaket/contracts/openapi/shop';
import { ContractParams, ContractQuery, ContractRouteSchema, Roles } from '@peaket/platform';
import type { FastifyReply } from 'fastify';
import type { z } from 'zod';
import { ShopProducts } from '../application/shop-products.js';

/** 계약 getShopProduct의 Cache-Control(가정: 남은 수량이 늦어 브라우저가 다시 읽는다) */
export const SHOP_PRODUCT_CACHE = 'public, max-age=0, s-maxage=5';

/** 목록 쿼리는 계약 칸만 받는다. 모르는 이름이 오면 400이다(예약 이름 q·sort·page·fields와 겹치지 않게, guidelines §11) */
const ListQuery = ListShopProductsQueryParams.strict();

@Controller('v1/shop/products')
export class ShopProductController {
  constructor(private readonly products: ShopProducts) {}

  @Get()
  @ContractRouteSchema({ query: ListQuery, responses: { 200: ListShopProductsResponse } })
  @Roles(['public'])
  async list(@ContractQuery(ListQuery) q: z.output<typeof ListQuery>) {
    return this.products.list({
      limit: q.limit ?? 20,
      ...(q.cursor !== undefined ? { cursor: q.cursor } : {}),
      ...(q.type !== undefined ? { type: q.type } : {}),
      ...(q.linkedEventId !== undefined ? { linkedEventId: q.linkedEventId } : {}),
    });
  }

  @Get(':productId')
  @ContractRouteSchema({ responses: { 200: GetShopProductResponse } })
  @Roles(['public'])
  async get(@ContractParams(GetShopProductParams) p: z.output<typeof GetShopProductParams>, @Res({ passthrough: true }) reply: FastifyReply) {
    const body = await this.products.get(p.productId);
    void reply.header('cache-control', SHOP_PRODUCT_CACHE);
    return body;
  }
}

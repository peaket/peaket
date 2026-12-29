// 받는 층: 관제가 공연 그림을 보고 한 장을 내리거나 되돌린다(openapi listOpsProductions·listOpsProductionImages·createOpsProductionImageView·createOpsProductionImageTakedown·createOpsProductionImageRestoration, ADR-0582 결정 6).
// 조치는 후기 가림과 같은 cs_agent·cs_lead만 한다. 비공개 자리의 그림은 열 때마다 기록하고 준다. 판매 승인을 보는 operator·commander는 읽기만 한다. 감사 기록은 production_image_takedown이 갖는다.
import { Controller, Get, Header, HttpCode, Post } from '@nestjs/common';
import { CreateOpsProductionImageRestorationBody, CreateOpsProductionImageTakedownBody, ListOpsProductionsQueryParams } from '@peaket/contracts/openapi/ops';
import { ContractBody, ContractParams, ContractQuery, ContractRouteSchema, CurrentPrincipal, type Principal, Roles } from '@peaket/platform';
import { z } from 'zod';
import { ModerateProductionImage } from '../application/moderate-production-image.js';
import { IMAGE_TAKEDOWN_BASES } from '../domain/production-image-moderation.js';

const ProductionParams = z.object({ productionId: z.string() }).strict();
const ImageParams = z.object({ imageId: z.string() }).strict();
const Moderated = z.object({ takenDown: z.boolean() }).strict();
const Takedown = z
  .object({
    takedownId: z.string(),
    basis: z.enum(IMAGE_TAKEDOWN_BASES),
    reason: z.string(),
    takenDownAt: z.string(),
    takenDownBy: z.string(),
    restoredAt: z.string().nullable(),
    restoredBy: z.string().nullable(),
    restoreReason: z.string().nullable(),
  })
  .strict();
const Images = z
  .object({
    productionId: z.string(),
    title: z.string(),
    images: z.array(
      z.object({ imageId: z.string(), kind: z.enum(['POSTER', 'DETAIL']), alt: z.string(), order: z.number().int(), takenDownAt: z.string().nullable(), hidden: z.boolean(), preview: z.string().nullable(), enlarged: z.string().nullable(), takedowns: z.array(Takedown) }).strict(),
    ),
  })
  .strict();

const Opened = z.object({ image: z.string().nullable() }).strict();
const Found = z
  .object({
    items: z.array(z.object({ productionId: z.string(), title: z.string(), promoterName: z.string(), saleReview: z.enum(['DRAFT', 'SUBMITTED', 'APPROVED', 'REJECTED', 'SUSPENDED']), takenDownCount: z.number().int() }).strict()),
    hasMore: z.boolean(),
  })
  .strict();

@Controller('v1/ops/productions')
export class OpsProductionImageController {
  constructor(private readonly images: ModerateProductionImage) {}

  @Get()
  @Header('cache-control', 'no-store')
  @ContractRouteSchema({ responses: { 200: Found } })
  @Roles(['operator', 'commander', 'cs_agent', 'cs_lead'])
  async search(@ContractQuery(ListOpsProductionsQueryParams) query: z.output<typeof ListOpsProductionsQueryParams>) {
    return this.images.search(query.q.trim());
  }

  @Get(':productionId/images')
  @Header('cache-control', 'no-store')
  @ContractRouteSchema({ responses: { 200: Images } })
  @Roles(['operator', 'commander', 'cs_agent', 'cs_lead'])
  async list(@ContractParams(ProductionParams) params: z.output<typeof ProductionParams>) {
    return this.images.list(params.productionId.toLowerCase());
  }
}

@Controller('v1/ops/production-images')
export class OpsProductionImageModerationController {
  constructor(private readonly images: ModerateProductionImage) {}

  @Post(':imageId/views')
  @HttpCode(200)
  @Header('cache-control', 'no-store')
  @ContractRouteSchema({ responses: { 200: Opened } })
  @Roles(['operator', 'commander', 'cs_agent', 'cs_lead'])
  async open(@ContractParams(ImageParams) params: z.output<typeof ImageParams>, @CurrentPrincipal() me: Principal): Promise<{ image: string | null }> {
    return this.images.open({ imageId: params.imageId.toLowerCase(), by: me.accountId });
  }

  @Post(':imageId/takedown')
  @HttpCode(200)
  @Header('cache-control', 'no-store')
  @ContractRouteSchema({ responses: { 200: Moderated } })
  @Roles(['cs_agent', 'cs_lead'])
  async takeDown(
    @ContractParams(ImageParams) params: z.output<typeof ImageParams>,
    @ContractBody(CreateOpsProductionImageTakedownBody) body: z.output<typeof CreateOpsProductionImageTakedownBody>,
    @CurrentPrincipal() me: Principal,
  ): Promise<{ takenDown: boolean }> {
    return this.images.run({ imageId: params.imageId.toLowerCase(), by: me.accountId, moderation: { action: 'TAKE_DOWN', basis: body.basis, reason: body.reason.trim() } });
  }

  @Post(':imageId/restoration')
  @HttpCode(200)
  @Header('cache-control', 'no-store')
  @ContractRouteSchema({ responses: { 200: Moderated } })
  @Roles(['cs_agent', 'cs_lead'])
  async restore(
    @ContractParams(ImageParams) params: z.output<typeof ImageParams>,
    @ContractBody(CreateOpsProductionImageRestorationBody) body: z.output<typeof CreateOpsProductionImageRestorationBody>,
    @CurrentPrincipal() me: Principal,
  ): Promise<{ takenDown: boolean }> {
    return this.images.run({ imageId: params.imageId.toLowerCase(), by: me.accountId, moderation: { action: 'RESTORE', reason: body.reason.trim() } });
  }
}

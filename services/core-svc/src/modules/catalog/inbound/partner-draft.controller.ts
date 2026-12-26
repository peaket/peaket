// 받는 층: 내 계정의 임시저장(openapi listPartnerDrafts·getPartnerDraft·putPartnerDraft·deletePartnerDraft, ADR-0607).
// 계정과 판매자는 플랫폼 인증 가드가 identity에서 받은 값만 쓴다(본문에 소유·판·시각 칸이 없다). 응답은 모두 Cache-Control: no-store다(모듈의 미들웨어가 단다).
// 본문이 커서 좌석맵 저장과 같은 칸막이를 본문을 읽기 전에 잡는다(ADR-0260 결정 11).
import { Controller, Delete, Get, Header, HttpCode, Post, Put, Req, Res } from '@nestjs/common';
import { CreatePartnerProductionDraftImageBody, CreatePartnerProductionDraftImageResponse, GetPartnerDraftImageResponse, GetPartnerDraftResponse, ListPartnerDraftsResponse, PutPartnerDraftImageResponse, PutPartnerDraftResponse } from '@peaket/contracts/openapi/partner';
import { PartnerDraftPut } from '@peaket/contracts/openapi/model';
import { AcceptMultipart, BodyLimit, ContractBody, ContractParams, ContractRouteSchema, CurrentPrincipal, type Principal, Roles, RouteDeadline } from '@peaket/platform';
import type { FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { type PartnerDraftImageView, type PartnerDraftOpened, PartnerDrafts, type PartnerDraftSaved, type PartnerDraftSummary } from '../application/partner-drafts.js';
import { imageTooLarge } from '../application/problems.js';
import { ProductionImages, type ProductionImageView } from '../application/production-images.js';
import type { DraftOwner } from '../domain/partner-draft.js';
import { IMAGE_ENVELOPE_BYTES, IMAGE_MAX_BYTES, PARTNER_MULTIPART_BULKHEAD, UPLOAD_ROUTE_DEADLINE_MS } from '../domain/production-image.js';
import { LAYOUT_ROUTE_DEADLINE_MS, LAYOUT_SAVE_BULKHEAD, LAYOUT_SAVE_MAX_BYTES, layoutEtag } from '../domain/seatmap-layout.js';
import { readUploadForm, requireXRequestedWith } from './multipart.js';
import { ProductionParams, tenantOf } from './partner-production.controller.js';

const NoBody = z.object({}).strict();
const DraftParams = z.object({ draftId: z.uuid() }).strict();
const DraftImageParams = z.object({ draftId: z.uuid(), imageKey: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/) }).strict();
const ownerOf = (me: Principal): DraftOwner => ({ accountId: me.accountId, promoterId: tenantOf(me) });

@Controller('v1/partner/drafts')
export class PartnerDraftController {
  constructor(private readonly drafts: PartnerDrafts) {}

  @Get()
  @ContractRouteSchema({ responses: { 200: ListPartnerDraftsResponse } })
  @Roles(['partner_admin', 'partner_member'])
  async list(@CurrentPrincipal() me: Principal): Promise<{ items: PartnerDraftSummary[] }> {
    return { items: await this.drafts.list(ownerOf(me)) };
  }

  @Get(':draftId')
  @ContractRouteSchema({ responses: { 200: GetPartnerDraftResponse } })
  @Roles(['partner_admin', 'partner_member'])
  async open(@ContractParams(DraftParams) params: z.output<typeof DraftParams>, @CurrentPrincipal() me: Principal, @Res({ passthrough: true }) reply: FastifyReply): Promise<PartnerDraftOpened> {
    const out = await this.drafts.open(ownerOf(me), params.draftId.toLowerCase());
    void reply.header('etag', layoutEtag(out.version));
    return out;
  }

  @Put(':draftId')
  @ContractRouteSchema({ responses: { 200: PutPartnerDraftResponse } })
  @Roles(['partner_admin', 'partner_member'])
  @RouteDeadline(LAYOUT_ROUTE_DEADLINE_MS)
  @BodyLimit(LAYOUT_SAVE_MAX_BYTES, { bulkhead: LAYOUT_SAVE_BULKHEAD })
  async save(
    @ContractParams(DraftParams) params: z.output<typeof DraftParams>,
    @ContractBody(PartnerDraftPut) body: z.output<typeof PartnerDraftPut>,
    @CurrentPrincipal() me: Principal,
    @Req() request: FastifyRequest,
    @Res({ passthrough: true }) reply: FastifyReply,
  ): Promise<PartnerDraftSaved> {
    const ifMatch = request.headers['if-match'];
    const out = await this.drafts.save({
      owner: ownerOf(me),
      draftId: params.draftId.toLowerCase(),
      ifMatch: typeof ifMatch === 'string' ? ifMatch : undefined,
      title: body.title,
      step: body.step,
      productionId: body.productionId?.toLowerCase(),
      content: body.content,
    });
    void reply.header('etag', layoutEtag(out.version));
    return out;
  }

  @Delete(':draftId')
  @HttpCode(204)
  @ContractRouteSchema({ responses: { 204: NoBody } })
  @Roles(['partner_admin', 'partner_member'])
  async remove(@ContractParams(DraftParams) params: z.output<typeof DraftParams>, @CurrentPrincipal() me: Principal): Promise<void> {
    await this.drafts.remove(ownerOf(me), params.draftId.toLowerCase());
  }

  @Get(':draftId/images/:imageKey')
  @ContractRouteSchema({ responses: { 200: GetPartnerDraftImageResponse } })
  @Header('content-type', 'image/webp')
  @Roles(['partner_admin', 'partner_member'])
  async image(@ContractParams(DraftImageParams) params: z.output<typeof DraftImageParams>, @CurrentPrincipal() me: Principal): Promise<Buffer> {
    return Buffer.from(await this.drafts.previewImage(ownerOf(me), params.draftId.toLowerCase(), params.imageKey));
  }

  @Put(':draftId/images/:imageKey')
  @ContractRouteSchema({ responses: { 200: PutPartnerDraftImageResponse } })
  @Roles(['partner_admin', 'partner_member'])
  @RouteDeadline(UPLOAD_ROUTE_DEADLINE_MS)
  @AcceptMultipart({ maxBytes: IMAGE_MAX_BYTES + IMAGE_ENVELOPE_BYTES, tooLarge: imageTooLarge, bulkhead: PARTNER_MULTIPART_BULKHEAD })
  async putImage(@ContractParams(DraftImageParams) params: z.output<typeof DraftImageParams>, @CurrentPrincipal() me: Principal, @Req() request: FastifyRequest): Promise<PartnerDraftImageView> {
    requireXRequestedWith(request);
    return this.drafts.putImage({ owner: ownerOf(me), draftId: params.draftId.toLowerCase(), imageKey: params.imageKey, form: await readUploadForm(request) });
  }
}

/** 등록한 공연으로 초안의 이미지를 옮긴다(openapi createPartnerProductionDraftImage, ADR-0607 결정 6·8) */
@Controller('v1/partner/productions/:productionId/draft-images')
export class PartnerProductionDraftImageController {
  constructor(
    private readonly drafts: PartnerDrafts,
    private readonly images: ProductionImages,
  ) {}

  @Post()
  @HttpCode(201)
  @ContractRouteSchema({ responses: { 201: CreatePartnerProductionDraftImageResponse } })
  @Roles(['partner_admin', 'partner_member'])
  async create(
    @ContractParams(ProductionParams) params: z.output<typeof ProductionParams>,
    @ContractBody(CreatePartnerProductionDraftImageBody) body: z.output<typeof CreatePartnerProductionDraftImageBody>,
    @CurrentPrincipal() me: Principal,
  ): Promise<ProductionImageView> {
    const productionId = params.productionId.toLowerCase();
    await this.images.authorize(productionId, { tenantId: tenantOf(me), accountId: me.accountId }, 'upload');
    return this.drafts.attachImage({ owner: ownerOf(me), draftId: body.draftId.toLowerCase(), imageKey: body.imageKey, productionId, alt: body.alt, order: body.order });
  }
}

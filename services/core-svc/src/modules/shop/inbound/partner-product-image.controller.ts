// 받는 층: 상품 사진 올리기·지우기(openapi putPartnerProductImage·deletePartnerProductImage, ADR-0674 결정 9).
// 본문 상한·동시 처리 칸막이·시간 상한은 공연 이미지 올리기와 같다(ADR-0257). 다른 파트너의 상품은 없는 상품과 같은 404다.
import { Controller, Delete, HttpCode, Put, Req, Res } from '@nestjs/common';
import { DeletePartnerProductImageParams, DeletePartnerProductImageResponse, PutPartnerProductImageParams, PutPartnerProductImageResponse } from '@peaket/contracts/openapi/partner';
import { AcceptMultipart, ContractParams, ContractRouteSchema, CurrentPrincipal, type Principal, Roles, RouteDeadline } from '@peaket/platform';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { z } from 'zod';
import { altValid, imageSpecInvalid, imageTooLarge, IMAGE_ENVELOPE_BYTES, IMAGE_MAX_BYTES, PARTNER_MULTIPART_BULKHEAD, readUploadForm, requireXRequestedWith, strictFields, tenantOf, UPLOAD_ROUTE_DEADLINE_MS, type UploadedFile } from '../../catalog/index.js';
import { type PictureOwner, ProductPicture } from '../application/product-picture.js';
import { productEtag } from '../domain/product.js';

const ownerOf = (me: Principal): PictureOwner => ({ tenantId: tenantOf(me), accountId: me.accountId });
const ifMatchOf = (request: FastifyRequest): string | undefined => (typeof request.headers['if-match'] === 'string' ? request.headers['if-match'] : undefined);

@Controller('v1/partner/products')
export class PartnerProductImageController {
  constructor(private readonly picture: ProductPicture<UploadedFile>) {}

  @Put(':productId/image')
  @HttpCode(200)
  @ContractRouteSchema({ params: PutPartnerProductImageParams, responses: { 200: PutPartnerProductImageResponse } })
  @Roles(['partner_admin', 'partner_member'])
  @RouteDeadline(UPLOAD_ROUTE_DEADLINE_MS)
  @AcceptMultipart({ maxBytes: IMAGE_MAX_BYTES + IMAGE_ENVELOPE_BYTES, tooLarge: imageTooLarge, bulkhead: PARTNER_MULTIPART_BULKHEAD })
  async put(@ContractParams(PutPartnerProductImageParams) params: z.output<typeof PutPartnerProductImageParams>, @CurrentPrincipal() me: Principal, @Req() request: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply) {
    requireXRequestedWith(request);
    const { file, values } = strictFields(await readUploadForm(request), ['alt'], []);
    const alt = values.get('alt')!.trim();
    if (!altValid(alt)) throw imageSpecInvalid('ALT_INVALID');
    const out = await this.picture.replace({ who: ownerOf(me), productId: params.productId.toLowerCase(), ifMatch: ifMatchOf(request), file, alt });
    void reply.header('etag', productEtag(out.version));
    return out;
  }

  @Delete(':productId/image')
  @HttpCode(200)
  @ContractRouteSchema({ params: DeletePartnerProductImageParams, responses: { 200: DeletePartnerProductImageResponse } })
  @Roles(['partner_admin', 'partner_member'])
  async remove(@ContractParams(DeletePartnerProductImageParams) params: z.output<typeof DeletePartnerProductImageParams>, @CurrentPrincipal() me: Principal, @Req() request: FastifyRequest, @Res({ passthrough: true }) reply: FastifyReply) {
    const out = await this.picture.remove({ who: ownerOf(me), productId: params.productId.toLowerCase(), ifMatch: ifMatchOf(request) });
    void reply.header('etag', productEtag(out.version));
    return out;
  }
}

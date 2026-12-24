// 받는 층: 홈 배너 이미지 올리기(openapi createOpsHomeLayoutBannerImage, SCR-068 [홈 구성], ADR-0062 결정 38·ADR-0148 결정 7).
// operator·commander만 한다. multipart는 Content-Type이 safelisted라 X-Requested-With를 함께 요구한다.
// 201은 imageId와 미리보기 주소, 형식 아님 415, 10MB 초과 413, 규격(가로 1,240×400px 이상) 미달·악성 422, 처리 실패 503이다.
import { Controller, Header, HttpCode, Post, Req } from '@nestjs/common';
import { AcceptMultipart, ContractRouteSchema, CurrentPrincipal, ProblemError, type Principal, RequestValidationError, Roles } from '@peaket/platform';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { HomeBannerImages } from '../application/home-banner-images.js';
import { HOME_BANNER_IMAGE_ENVELOPE_BYTES, HOME_BANNER_IMAGE_MAX_BYTES, HOME_BANNER_MULTIPART_BULKHEAD } from '../domain/banner-image.js';
import { HomeBannerImageOff, HomeBannerImageRejected, HomeBannerImageUnavailable } from '../domain/ports.js';
import { readBannerUploadForm, requireXRequestedWith } from './banner-multipart.js';

const tooLarge = (): ProblemError => new ProblemError({ type: 'home-banner-image-too-large', status: 413, title: '배너 이미지는 10MB까지 올릴 수 있습니다' });
const typeUnsupported = (): ProblemError => new ProblemError({ type: 'home-banner-image-type-unsupported', status: 415, title: 'JPEG·PNG·WebP 이미지만 올릴 수 있습니다' });
const specInvalid = (reason: string): ProblemError =>
  new ProblemError({ type: 'home-banner-image-spec-invalid', status: 422, title: '가로 1,240×400px 이상 이미지만 배너로 쓸 수 있습니다', detail: reason });
const unavailable = (retryAfterSeconds = 30): ProblemError =>
  new ProblemError({ type: 'dependency-unavailable', status: 503, title: '의존 서비스를 잠시 쓸 수 없습니다', detail: 'home-banner-image-unavailable', retryAfterSeconds });

/** 계약 201(openapi createOpsHomeLayoutBannerImage). 지금 계약에 응답 스키마가 없어 이 모듈의 닫힌 스키마다 */
const BannerImageResponse = z.object({ imageId: z.string(), previewUrl: z.string() }).strict();

@Controller('v1/ops/home-layout/banner-images')
export class HomeBannerImagesController {
  constructor(private readonly images: HomeBannerImages) {}

  @Post()
  @HttpCode(201)
  @Header('Cache-Control', 'no-store')
  @Roles(['operator', 'commander'])
  @AcceptMultipart({ maxBytes: HOME_BANNER_IMAGE_MAX_BYTES + HOME_BANNER_IMAGE_ENVELOPE_BYTES, tooLarge, bulkhead: HOME_BANNER_MULTIPART_BULKHEAD })
  @ContractRouteSchema({ responses: { 201: BannerImageResponse } })
  async upload(@CurrentPrincipal() me: Principal, @Req() request: FastifyRequest): Promise<z.output<typeof BannerImageResponse>> {
    requireXRequestedWith(request);
    const form = await readBannerUploadForm(request);
    const file = form.files.find((f) => f.field === 'file');
    if (!file || form.files.length !== 1 || form.fields.length > 0) throw new RequestValidationError('file 칸 하나만 보내야 한다');
    try {
      const out = await this.images.upload({ bytes: file.bytes, contentType: file.type, fileName: file.name }, { accountId: me.accountId });
      return { imageId: out.imageId, previewUrl: out.previewUrl };
    } catch (e) {
      if (e instanceof HomeBannerImageRejected) {
        if (e.reason === 'TYPE') throw typeUnsupported();
        if (e.reason === 'TOO_LARGE') throw tooLarge();
        throw specInvalid(e.reason);
      }
      if (e instanceof HomeBannerImageOff) throw new ProblemError({ type: 'feature-off', status: 409, title: '아직 열지 않은 기능입니다' });
      if (e instanceof HomeBannerImageUnavailable) throw unavailable(e.retryAfterSeconds);
      throw e;
    }
  }
}

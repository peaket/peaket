// 받는 층: 홈 배너 원본을 격리 버킷(개발은 폴더)에 넣는 내부 경로(proto CreateBannerUploadResponse.upload_url).
// ops-svc만 내부 토큰으로 부른다. 이 주소는 브라우저에 주지 않는다(ADR-0148 결정 7).
// 본문은 multipart/form-data의 file 칸 하나이고 상한은 공연 이미지와 같다(10MB + 봉투). 형식·용량은 유스케이스가 다시 본다.
import { Controller, HttpCode, Param, Post, Req, UseGuards } from '@nestjs/common';
import { AcceptMultipart, ContractRouteSchema, ProblemError, RequestValidationError, Roles } from '@peaket/platform';
import type { FastifyRequest } from 'fastify';
import { z } from 'zod';
import { BannerUploadInvalid, BannerUploads } from '../application/banner-uploads.js';
import { IMAGE_ENVELOPE_BYTES, IMAGE_MAX_BYTES } from '../domain/production-image.js';
import { InternalToken401Guard } from './internal-sale-config.controller.js';
import { readUploadForm } from './multipart.js';

const NoBody = z.object({}).strict();
const tooLarge = (): ProblemError => new ProblemError({ type: 'home-banner-image-too-large' });

/** 내부 올리기 경로의 오류. ops-svc는 2xx가 아니면 '잠시 뒤 다시'(503)로 안내한다 */
function problemOf(e: BannerUploadInvalid): ProblemError {
  if (e.problem === 'TOO_LARGE') return tooLarge();
  if (e.problem === 'TYPE_UNSUPPORTED') return new ProblemError({ type: 'home-banner-image-type-unsupported' });
  if (e.problem === 'EXPIRED') return new ProblemError({ type: 'home-banner-upload-expired' });
  if (e.problem === 'NOT_READY') return new ProblemError({ type: 'home-banner-upload-not-ready' });
  return new ProblemError({ type: 'home-banner-upload-not-found' });
}

@Controller('internal/v1/banner-uploads')
@UseGuards(InternalToken401Guard)
export class BannerUploadController {
  constructor(private readonly uploads: BannerUploads) {}

  @Post(':imageId')
  @HttpCode(204)
  @Roles(['public'])
  @AcceptMultipart({ maxBytes: IMAGE_MAX_BYTES + IMAGE_ENVELOPE_BYTES, tooLarge, bulkhead: { name: 'ops-home-banner-upload', limit: 4, retryAfterSeconds: 10 } })
  @ContractRouteSchema({ responses: { 204: NoBody } })
  async upload(@Param('imageId') imageId: string, @Req() request: FastifyRequest): Promise<void> {
    const form = await readUploadForm(request);
    const file = form.files.find((f) => f.field === 'file');
    if (!file || form.files.length !== 1 || form.fields.length > 0) throw new RequestValidationError('file 칸 하나만 보내야 한다');
    try {
      await this.uploads.receiveUpload({ imageId, bytes: await file.bytes(), contentType: file.type, fileName: file.name });
    } catch (e) {
      if (e instanceof BannerUploadInvalid) throw problemOf(e);
      throw e;
    }
  }
}

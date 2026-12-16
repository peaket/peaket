// POST /internal/v1/home-cache/revalidate — 운영 배너·테마 저장 뒤 홈 피드 캐시 무효화(HOT-305).
// 본문이 없고 204로 답한다. 부르는 쪽은 홈 레이아웃을 저장한 ops 경로이고, 캐시가 비워지면
// 다음 홈 조회가 저장소에서 새로 읽어 채운다. 캐시가 이미 비어 있어도 성공이다(멱등).
import { Controller, HttpCode, Post, Res, UseGuards } from '@nestjs/common';
import type { FastifyReply } from 'fastify';
import { ContractRouteSchema, Roles } from '@peaket/platform';
import { z } from 'zod';
import { HomeCacheInvalidator } from '../application/home-cache.js';
import { InternalToken401Guard } from './internal-sale-config.controller.js';

const NoBody = z.object({}).strict();

@Controller('internal/v1/home-cache')
@UseGuards(InternalToken401Guard)
export class InternalHomeCacheController {
  constructor(private readonly homeCache: HomeCacheInvalidator) {}

  @Post('revalidate')
  @HttpCode(204)
  @Roles(['public'])
  @ContractRouteSchema({ responses: { 204: NoBody } })
  async revalidate(@Res({ passthrough: true }) reply: FastifyReply): Promise<void> {
    void reply.header('cache-control', 'no-store');
    await this.homeCache.invalidate('HOME_LAYOUT_SAVED');
  }
}

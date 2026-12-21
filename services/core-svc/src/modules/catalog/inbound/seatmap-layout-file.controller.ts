// 받는 층: 팬 좌석맵 파일 공개 경로(openapi GET /v1/events/{eventId}/seatmap-layouts/{layoutVersion}.json).
// 운영 www 배포의 정적 파일(S3/CDN, ADR-0063)과 같은 모양을 로컬 데모에서 core-svc의 공개 파일 저장소로 읽어 준다.
// 인증 없음, 게시한 판만(1 ~ 2^32 − 1의 정수.json), 없거나 틀린 꼴은 404다.
import { Controller, Get, Inject, Param, Res } from '@nestjs/common';
import { GetEventSeatmapLayoutResponse } from '@peaket/contracts/openapi/seats';
import { ContractRouteSchema, Roles } from '@peaket/platform';
import type { FastifyReply } from 'fastify';
import { notFound } from '../application/problems.js';
import { fanFileKey } from '../domain/seatmap-layout.js';
import { PUBLIC_FILE_STORE, type PublicFileStore } from '../domain/seatmap-ports.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FILE = /^([1-9]\d{0,9})\.json$/;
const U32_MAX = 4_294_967_295;

@Controller('v1/events')
export class SeatmapLayoutFileController {
  constructor(@Inject(PUBLIC_FILE_STORE) private readonly files: PublicFileStore) {}

  @Get(':eventId/seatmap-layouts/:file')
  @ContractRouteSchema({ responses: { 200: GetEventSeatmapLayoutResponse } })
  @Roles(['public'])
  async get(@Param('eventId') eventId: string, @Param('file') file: string, @Res({ passthrough: true }) reply: FastifyReply): Promise<Buffer> {
    const m = FILE.exec(file);
    if (!UUID.test(eventId) || !m) throw notFound();
    const version = Number(m[1]);
    if (version > U32_MAX) throw notFound();
    const found = await this.files.get(fanFileKey(eventId, version));
    if (!found) throw notFound();
    void reply.header('content-type', found.contentType);
    void reply.header('cache-control', found.cacheControl);
    return Buffer.from(found.bytes);
  }
}

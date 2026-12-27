// 받는 층: purchase-svc가 승인된 좌석맵을 읽는 내부 HTTP 경로 둘(ADR-0610 결정 1·2). 판매 설정 읽기와 같은 클러스터 안 경로다.
// 회차가 없거나 승인 전이거나 게시 전이면 모두 같은 404다. 응답은 no-store다.
import { Controller, Get, Header, Inject, Param, Res, UseGuards } from '@nestjs/common';
import { ContractRouteSchema, Roles } from '@peaket/platform';
import type { FastifyReply } from 'fastify';
import { z } from 'zod';
import { notFound } from '../application/problems.js';
import { SEAT_LAYOUT_READER, type SeatLayoutReader, type SeatLayoutVersion } from '../domain/purchase-seat-layout.js';
import { InternalToken401Guard } from './internal-sale-config.controller.js';

/** 문서의 바깥 모양. 안쪽은 구매 서버의 검사기가 본다(Buffer로 보내므로 직렬화에는 쓰지 않는다) */
const DocumentResponse = z.object({ perAccountLimit: z.number(), saleEndsAt: z.string(), saleOpensAt: z.string(), layout: z.object({ layoutVersion: z.number() }).passthrough() }).passthrough();
const VersionResponse = z.object({ layoutVersion: z.number(), rev: z.number() }).strict();

@Controller('internal/v1/events')
@UseGuards(InternalToken401Guard)
@Roles(['public'])
export class InternalSeatLayoutController {
  constructor(@Inject(SEAT_LAYOUT_READER) private readonly layouts: SeatLayoutReader) {}

  @Get(':eventId/seat-layout/version')
  @Header('Cache-Control', 'no-store')
  @ContractRouteSchema({ responses: { 200: VersionResponse } })
  async version(@Param('eventId') eventId: string): Promise<SeatLayoutVersion> {
    const found = await this.layouts.version(eventId);
    if (!found) throw notFound();
    return found;
  }

  /** 좌석이 5만 개일 수 있어 응답 스키마로 다시 훑지 않게 만든 JSON 글을 Buffer로 보낸다 */
  @Get(':eventId/seat-layout')
  @Header('Cache-Control', 'no-store')
  @ContractRouteSchema({ responses: { 200: DocumentResponse } })
  async document(@Param('eventId') eventId: string, @Res({ passthrough: true }) reply: FastifyReply): Promise<Buffer> {
    const found = await this.layouts.document(eventId);
    if (found === undefined) throw notFound();
    void reply.header('content-type', 'application/json; charset=utf-8');
    return Buffer.from(found, 'utf8');
  }
}

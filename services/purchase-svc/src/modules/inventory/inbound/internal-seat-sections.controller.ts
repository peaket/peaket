// purchase-svc 내부 HTTP: realtime-gw가 지금 파는 좌석맵 판의 구역 수를 읽는다(ADR-0610 결정 8, seat-hold §7 '구역 수').
// 클러스터 안에서만 열고 InternalTokenGuard로 서비스 사이 토큰을 본다. 판이 없거나 읽지 못한 회차는 404다.
import { Controller, Get, Header, Inject, Param, UseGuards } from '@nestjs/common';
import { ContractRouteSchema, InternalTokenGuard, ProblemError, Roles } from '@peaket/platform';
import { z } from 'zod';
import { SEAT_MAP, type SeatMapVersion, type SeatMapVersions } from '../domain/ports.js';

const SeatSectionsView = z.object({ layoutVersion: z.number().int(), sectionCount: z.number().int() }).strict();

@Controller('internal/v1/events')
@Roles(['public'])
@UseGuards(InternalTokenGuard)
export class InternalSeatSectionsController {
  constructor(@Inject(SEAT_MAP) private readonly seatMap: Partial<SeatMapVersions>) {}

  @Get(':eventId/seat-sections')
  @Header('Cache-Control', 'no-store')
  @ContractRouteSchema({ responses: { 200: SeatSectionsView } })
  async get(@Param('eventId') eventId: string): Promise<SeatMapVersion> {
    const found = await this.seatMap.version?.(eventId);
    if (!found) throw new ProblemError({ type: 'not-found', status: 404, title: '찾을 수 없습니다' });
    return found;
  }
}

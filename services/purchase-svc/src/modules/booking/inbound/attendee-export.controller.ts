// 받는 층: core-svc export가 예매자 명단을 읽는 내부 HTTP(A2-03). 결제 완료·SOLD 좌석만 돌려준다.
import { BadRequestException, Controller, Get, Inject, Param, Query, UseGuards } from '@nestjs/common';
import { ContractRouteSchema, InternalTokenGuard, Roles } from '@peaket/platform';
import { z } from 'zod';

export const ATTENDEE_READER = Symbol('purchase.AttendeeReader');

const QuerySchema = z.object({ limit: z.coerce.number().int().min(1).max(1000).default(100), cursor: z.string().min(1).max(200).optional() }).strict();
const Seat = z.object({ seatLabel: z.string(), tier: z.string() });
const Page = z.object({
  items: z.array(z.object({ orderId: z.uuid(), eventId: z.uuid(), buyerName: z.string(), buyerPhone: z.string(), seats: z.array(Seat), ticketCount: z.number().int() })),
  nextCursor: z.string().nullable(),
  bookingCount: z.number().int(),
  ticketCount: z.number().int(),
});

type PageView = z.output<typeof Page>;
interface AttendeeReader {
  list(eventId: string, limit: number, cursor?: string): Promise<PageView>;
}

/**
 * core-svc export가 파트너에게 내줄 예매자 명단을 읽는 내부 경로다.
 * 결제 완료(CONFIRMED·PARTIALLY_REFUNDED) 주문과 아직 SOLD인 좌석만 주고, limit은 1~1,000(기본 100), cursor는 다음 쪽을 가리킨다.
 * 이름·전화번호 원문이 나가므로 내부 토큰 가드 뒤에서만 연다. 응답 캐시 금지는 AppModule의 공통 미들웨어가 맡는다.
 */
@Controller('internal/v1/events')
@Roles(['public'])
@UseGuards(InternalTokenGuard)
export class AttendeeExportController {
  constructor(@Inject(ATTENDEE_READER) private readonly reader: AttendeeReader) {}

  @Get(':eventId/attendees')
  @ContractRouteSchema({ responses: { 200: Page } })
  async list(@Param('eventId') eventId: string, @Query() raw: unknown) {
    const q = QuerySchema.safeParse(raw);
    if (!q.success) throw new BadRequestException('조회 조건이 올바르지 않습니다');
    return this.reader.list(eventId, q.data.limit, q.data.cursor);
  }
}

// 받는 층: 회차의 좌석 쓰임을 다른 서비스가 읽는 내부 경로(ADR-0713 결정 6, docs/api/guidelines.md §8.1). ops-svc와 core-svc가 부른다.
// 파트너에게 보여도 되는지는 부르는 쪽이 본다. 좌석 번호와 사람은 싣지 않는다.
import { Controller, Get, Header, Query, UseGuards } from '@nestjs/common';
import { ContractRouteSchema, InternalTokenGuard, ProblemError, Roles } from '@peaket/platform';
import { z } from 'zod';
import { ReadSeatUsage, type SeatUsage } from '../application/read-seat-usage.js';

/** 한 번에 묻는 회차 수 [가정] */
const EVENTS_MAX = 50;
const EventIds = z.string().transform((v) => v.split(',')).pipe(z.array(z.uuid()).min(1).max(EVENTS_MAX));
const Count = z.number().int().nonnegative();
const Answer = z.object({ items: z.array(z.object({ eventId: z.uuid(), totalSeats: Count, soldSeats: Count, reserved: z.array(z.object({ sectionId: z.string(), tierId: z.string(), seats: Count }).strict()) }).strict()) }).strict();

const Changes = z.object({ items: z.array(z.object({ eventId: z.uuid(), revision: Count, changes: z.array(z.object({ tierId: z.string(), at: z.iso.datetime(), change: z.number().int() }).strict()) }).strict()) }).strict();

@Controller('internal/v1/seat-usage')
@UseGuards(InternalTokenGuard)
@Roles(['public'])
export class InternalSeatUsageController {
  constructor(private readonly usage: ReadSeatUsage) {}

  @Get()
  @Header('Cache-Control', 'no-store')
  @ContractRouteSchema({ responses: { 200: Answer } })
  async read(@Query('eventIds') raw: unknown): Promise<{ items: SeatUsage[] }> {
    return { items: await this.usage.run(eventIdsOf(raw)) };
  }

  @Get('reserved-changes')
  @Header('Cache-Control', 'no-store')
  @ContractRouteSchema({ responses: { 200: Changes } })
  async changes(@Query('eventIds') raw: unknown): Promise<z.input<typeof Changes>> {
    const items = await this.usage.changes(eventIdsOf(raw));
    return { items: items.map(({ eventId, revision, changes }) => ({ eventId, revision, changes: changes.map(({ tierId, atMs, change }) => ({ tierId, at: new Date(atMs).toISOString(), change })) })) };
  }
}

function eventIdsOf(raw: unknown): string[] {
  const eventIds = EventIds.safeParse(raw);
  if (!eventIds.success) throw new ProblemError({ type: 'invalid-query', status: 400, title: '목록 조건이 올바르지 않습니다' });
  return eventIds.data.map((id) => id.toLowerCase());
}

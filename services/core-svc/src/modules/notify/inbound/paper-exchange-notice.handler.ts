// trade.tickets에서 모바일 표를 종이로 바꾼 것만 골라 예매자에게 알리는 소비자 처리기(ADR-0722, docs/features/notify.md §4.22).
// 사건은 표마다 하나지만 한 번에 바꾼 표는 시각이 같다. 그 시각을 알림을 가르는 값으로 써서 한 번 바꾸기에 한 통만 간다.
// 모양이 틀린 값은 bad로 돌려주고 handle이 던진다(플랫폼이 5회 뒤 보류).
import { TicketEvent } from '@peaket/contracts/asyncapi';
import { type ConsumedMessage, isTransientError, type KeyedHandler } from '@peaket/platform';
import type { EventValueReader } from '@peaket/platform/avro';
import type { NotificationIntake } from '../application/notification-intake.js';

const Exchanged = TicketEvent.pick({ orderId: true, eventId: true, accountId: true, occurredAt: true, eventKey: true });

export type PaperExchangeRecord =
  | { kind: 'exchanged'; orderId: string; eventId: string; accountId: string; exchangedAtMs: number; eventKey: string }
  | { kind: 'skip'; key: string }
  | { kind: 'bad'; key: string; error: string };

export class PaperExchangeNoticeHandler implements KeyedHandler<PaperExchangeRecord> {
  constructor(
    private readonly intake: Pick<NotificationIntake, 'tradeEvent'>,
    private readonly reader: Pick<EventValueReader, 'read'>,
  ) {}

  /** @throws SchemaUnavailableError 레지스트리에 닿지 못함(그 파티션을 멈추고 다시 받는다) */
  async decode(m: ConsumedMessage): Promise<PaperExchangeRecord> {
    const bad = (error: string): PaperExchangeRecord => ({ kind: 'bad', key: `bad:${m.key ?? ''}`, error });
    if (m.value === null) return bad('trade.tickets 사건의 값이 없다');
    let value: Record<string, unknown>;
    try {
      value = await this.reader.read(m.value);
    } catch (err) {
      if (isTransientError(err)) throw err;
      return bad('trade.tickets 사건의 값을 읽지 못했다');
    }
    if (value.type !== 'EXCHANGED_TO_PAPER') return { kind: 'skip', key: `skip:${m.key ?? ''}` };
    const parsed = Exchanged.safeParse(value);
    if (!parsed.success) return bad('TicketEvent 계약 모양이 아니다');
    const { occurredAt, ...facts } = parsed.data;
    const exchangedAtMs = Date.parse(occurredAt);
    return Number.isFinite(exchangedAtMs) ? { kind: 'exchanged', ...facts, exchangedAtMs } : bad('바꾼 시각을 읽지 못했다');
  }

  /** 한 예매의 표를 차례로 처리한다 */
  keyOf(r: PaperExchangeRecord): string {
    return r.kind === 'exchanged' ? r.orderId : r.key;
  }

  eventKeyOf(r: PaperExchangeRecord): string | undefined {
    return r.kind === 'exchanged' ? r.eventKey : undefined;
  }

  /** @throws RangeError 모양이 틀린 값 */
  async handle(r: PaperExchangeRecord): Promise<void> {
    if (r.kind === 'bad') throw new RangeError(r.error);
    if (r.kind === 'skip') return;
    const { orderId, eventId, accountId, exchangedAtMs } = r;
    await this.intake.tradeEvent({ type: 'TICKET_EXCHANGED_TO_PAPER', orderId, eventId, accountId, eventKey: String(exchangedAtMs), occurredAtMs: exchangedAtMs });
  }
}

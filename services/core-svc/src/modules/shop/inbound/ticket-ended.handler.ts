// trade.tickets에서 취소·무효가 된 표만 골라 그 표의 부가 상품을 환급하는 소비자 처리기(ADR-0674 결정 6, docs/streaming.md §2.6 'core-svc 소비자').
// 업무 키는 티켓 ID, 중복 제거 키는 eventKey다. 발권·양도·입장 스캔 사건은 건너뛴다.
// 모양이 틀린 값은 bad로 돌려주고 handle이 던진다(플랫폼이 5회 뒤 보류). Kafka 구독 실행은 src/consumers가 맡는다.
import { TicketEvent } from '@peaket/contracts/asyncapi';
import { type ConsumedMessage, isTransientError, type KeyedHandler } from '@peaket/platform';
import type { EventValueReader } from '@peaket/platform/avro';
import type { MerchLinkedCancel } from '../application/merch-linked-cancel.js';

export const TICKETS_TOPIC = 'trade.tickets';
const ENDED: ReadonlySet<unknown> = new Set(['REFUNDED', 'VOIDED']);
const TicketEnded = TicketEvent.pick({ ticketId: true, type: true, occurredAt: true, eventKey: true });

export type TicketEndedRecord = { kind: 'ended'; ticketId: string; occurredAtMs: number; eventKey: string } | { kind: 'skip'; key: string } | { kind: 'bad'; key: string; error: string };

export class TicketEndedHandler implements KeyedHandler<TicketEndedRecord> {
  constructor(
    private readonly addons: Pick<MerchLinkedCancel, 'ticketCancelled'>,
    private readonly reader: EventValueReader,
  ) {}

  /** @throws SchemaUnavailableError 레지스트리에 닿지 못함(그 파티션을 멈추고 다시 받는다) */
  async decode(m: ConsumedMessage): Promise<TicketEndedRecord> {
    const bad = (error: string): TicketEndedRecord => ({ kind: 'bad', key: `bad:${m.key ?? ''}`, error });
    if (m.value === null) return bad('trade.tickets 사건의 값이 없다');
    let value: Record<string, unknown>;
    try {
      value = await this.reader.read(m.value);
    } catch (err) {
      if (isTransientError(err)) throw err;
      return bad('trade.tickets 사건의 값을 읽지 못했다');
    }
    if (!ENDED.has(value.type)) return { kind: 'skip', key: `skip:${m.key ?? ''}` };
    const parsed = TicketEnded.safeParse(value);
    if (!parsed.success) return bad('TicketEvent 계약 모양이 아니다');
    return { kind: 'ended', ticketId: parsed.data.ticketId, occurredAtMs: Date.parse(parsed.data.occurredAt), eventKey: parsed.data.eventKey };
  }

  keyOf(r: TicketEndedRecord): string {
    return r.kind === 'ended' ? r.ticketId : r.key;
  }

  eventKeyOf(r: TicketEndedRecord): string | undefined {
    return r.kind === 'ended' ? r.eventKey : undefined;
  }

  async handle(r: TicketEndedRecord): Promise<void> {
    if (r.kind === 'bad') throw new RangeError(r.error);
    if (r.kind === 'ended') await this.addons.ticketCancelled(r.ticketId, r.occurredAtMs);
  }
}

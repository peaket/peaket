// trade.tickets 사건을 부가 상품 환급(shop)과 종이 교환 알림(notify)에 함께 넘긴다. 두 모듈은 서로를 모르므로 여기서 잇는다.
// 한 사건은 많아야 한쪽의 일이고, 다른 쪽은 건너뛴다.
import type { ConsumedMessage, KeyedHandler } from '@peaket/platform';
import type { PaperExchangeNoticeHandler, PaperExchangeRecord } from '../modules/notify/index.js';
import type { TicketEndedHandler, TicketEndedRecord } from '../modules/shop/index.js';

export interface TicketEventRecord {
  readonly ended: TicketEndedRecord;
  readonly exchanged: PaperExchangeRecord;
}

export class TicketEventsHandler implements KeyedHandler<TicketEventRecord> {
  constructor(
    private readonly endedTickets: TicketEndedHandler,
    private readonly paperExchanges: PaperExchangeNoticeHandler,
  ) {}

  async decode(m: ConsumedMessage): Promise<TicketEventRecord> {
    const [ended, exchanged] = await Promise.all([this.endedTickets.decode(m), this.paperExchanges.decode(m)]);
    return { ended, exchanged };
  }

  keyOf({ ended, exchanged }: TicketEventRecord): string {
    return exchanged.kind === 'skip' ? this.endedTickets.keyOf(ended) : this.paperExchanges.keyOf(exchanged);
  }

  eventKeyOf({ ended, exchanged }: TicketEventRecord): string | undefined {
    return this.paperExchanges.eventKeyOf(exchanged) ?? this.endedTickets.eventKeyOf(ended);
  }

  async handle({ ended, exchanged }: TicketEventRecord): Promise<void> {
    await this.endedTickets.handle(ended);
    await this.paperExchanges.handle(exchanged);
  }
}

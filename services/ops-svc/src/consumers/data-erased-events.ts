// ops-svc Kafka 소비자: audit.data-erased(개인정보 파기 기록, ADR-0555, FR-044).
// S3 Object Lock 사본을 먼저 쓰고 ops DB erasure_record에 넣는다. 둘 다 eventKey로 한 번만 남아 다시 받아도 같다.
// 계약 모양이 아니거나 다시 지울 수 없는 대상이면 던져 5회 뒤 held_event로 간다(모르는 기록을 조용히 버리지 않는다).
import type { Clock, ConsumedMessage, ErasureRecord, KeyedHandler } from '@peaket/platform';
import { DATA_ERASED_TOPIC } from '@peaket/platform';
import { type DrizzleErasureRecordStore, type ErasureCopies, readErasure } from '../modules/erasure/index.js';

export { DATA_ERASED_TOPIC };

export type DataErasedEvent = { kind: 'record'; record: ErasureRecord } | { kind: 'bad'; key: string; error: string };

export class DataErasedEventsHandler implements KeyedHandler<DataErasedEvent> {
  constructor(
    private readonly store: Pick<DrizzleErasureRecordStore, 'add'>,
    private readonly copies: Pick<ErasureCopies, 'add'> | undefined,
    private readonly clock: Clock,
  ) {}

  decode(m: ConsumedMessage): DataErasedEvent {
    try {
      return { kind: 'record', record: readErasure(JSON.parse(m.value?.toString('utf8') ?? '')) };
    } catch (err) {
      // JSON 오류 글은 값의 조각을 싣는다. 우리가 만든 RangeError의 글만 옮긴다
      return { kind: 'bad', key: `bad:${m.topic}:${m.partition}:${m.offset}`, error: err instanceof RangeError ? err.message : '파기 기록을 읽지 못했다' };
    }
  }

  keyOf(e: DataErasedEvent): string {
    return e.kind === 'record' ? e.record.eventKey : e.key;
  }

  eventKeyOf(e: DataErasedEvent): string | undefined {
    return e.kind === 'record' ? e.record.eventKey : undefined;
  }

  async handle(e: DataErasedEvent): Promise<void> {
    if (e.kind === 'bad') throw new RangeError(e.error);
    await this.copies?.add(e.record);
    await this.store.add(e.record, this.clock.now());
  }
}

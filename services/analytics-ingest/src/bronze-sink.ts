// 브론즈 싱크(docs/streaming.md §6.1 단계 '가명 처리 → 금지 필드 제거 → 나누기 → 삽입 → 거절 기록', §2.4, OPS-200·OPS-205, F-04-3).
// 묶음 하나를 ① 사건 브론즈 표마다 ② 적재 거절 기록 brz_rejected ③ 커버리지 위치 brz_offset 차례로 쓴다. 모두 성공해야 돌아가고, 그 뒤에
// 실행기가 '끝 오프셋 + 1'을 커밋한다. 회차 키를 얻지 못하면(EventKeyUnavailable) 아무것도 쓰지 않고 던져 그 파티션을 멈추고 다시 시도한다.
// 거절 레코드는 원문 없이 위치만 남긴다(§6.3). 건너뛴 레코드(심장 박동·1초 집계·점검 회차·회차 없는 상품 결제)도 위치는 brz_offset에 남겨
// 커버리지 대조(analytics §7)가 빈 구간으로 보지 않게 한다(추천 적용 2026-11-23, F-04-3 계획).
import type { BatchRecord, BatchSink, ClosedBatch } from '@peaket/platform';
import type { ClickHouseHttp } from './clickhouse.js';
import { EventKeyUnavailable, type EventPseudonymizer } from './pseudonym.js';
import { BRONZE_TABLES, SKIPPED_RECORDS, bronzePayloadOf, eventIdOf, isBronzeRecord, occurredAtOf, type BronzeRecord, type BronzeTable } from './records.js';

/** 실행기가 넘기는 값: 레코드 이름 마지막 조각, Kafka 키, 스키마 ID, 읽은 값 */
export interface DecodedEvent {
  readonly record: string;
  readonly key: string | null;
  readonly schemaId: number;
  readonly value: Readonly<Record<string, unknown>>;
}

export type Outcome = 'LOADED' | 'REJECTED' | 'SKIPPED';

export interface BronzeSignals {
  forbidden(record: string, field: string): void;
  loaded(table: string, n: number): void;
  rejected(n: number): void;
  /** 회차 키를 얻지 못해 묶음을 쓰지 않고 멈췄다(analytics §16, SEV2) */
  keyUnavailable?(): void;
}

/** 브론즈 표에 싣는 레코드인가(건너뛰는 레코드와 모르는 레코드를 뺀다) */
const isLoadable = (record: string): record is BronzeRecord => isBronzeRecord(record) && !SKIPPED_RECORDS.has(record);

const iso = (ms: number) => new Date(ms).toISOString();

export class BronzeSink implements BatchSink<DecodedEvent> {
  readonly table = 'bronze';

  constructor(
    private readonly ch: Pick<ClickHouseHttp, 'insert'>,
    private readonly pseudonyms: EventPseudonymizer,
    private readonly probeEvents: ReadonlySet<string>,
    private readonly o: { tokenPrefix?: string; signals?: BronzeSignals } = {},
  ) {}

  /**
   * 묶음 하나를 사건 표들 → 거절 기록 → 커버리지 위치 순으로 쓴다.
   * 하나라도 실패하면 던져 실행기가 커밋하지 않게 한다(다음 실행이 같은 묶음을 다시 보낸다).
   */
  async write(batch: ClosedBatch<DecodedEvent>): Promise<void> {
    const token = this.o.tokenPrefix ? `${this.o.tokenPrefix}:${batch.dedupToken}` : batch.dedupToken;
    const offsets: Record<string, string | number>[] = [];
    const pos = (offset: string, outcome: Outcome, reason = '') => offsets.push({ topic: batch.topic, partition: batch.partition, offset, outcome, reason });

    await this.#prepareEventKeys(batch);

    const rows = new Map<BronzeTable, Record<string, unknown>[]>();
    for (const r of batch.records) {
      const { record, value: v } = r.value;
      if (!isLoadable(record)) {
        pos(r.offset, 'SKIPPED', SKIPPED_RECORDS.has(record) ? record : `UNLOADED_RECORD:${record}`);
        continue;
      }
      const eventId = eventIdOf(record, v);
      if (eventId && this.#isProbe(eventId)) {
        pos(r.offset, 'SKIPPED', 'PROBE_EVENT');
        continue;
      }
      // 회차가 없는 상품 결제는 회차 분석 대상이 아니고 회차 가명을 만들 수 없다(추천 적용 2026-11-23)
      if (!eventId && record === 'PaymentEvent') {
        pos(r.offset, 'SKIPPED', 'NO_EVENT');
        continue;
      }
      const table = BRONZE_TABLES[record];
      const list = rows.get(table) ?? [];
      list.push(this.#bronzeRow(batch, r, record, eventId));
      rows.set(table, list);
      pos(r.offset, 'LOADED');
    }
    const rejected = batch.rejected.map((x) => ({ topic: x.topic, partition: x.partition, offset: x.offset, kafka_ts: iso(Number(x.kafkaTs)), schema_id: x.schemaId, error_class: x.reason }));
    for (const x of batch.rejected) pos(x.offset, 'REJECTED', x.reason);

    for (const [table, list] of rows) {
      await this.ch.insert(table, list, token);
      this.o.signals?.loaded(table, list.length);
    }
    if (rejected.length) {
      await this.ch.insert('bronze.brz_rejected', rejected, token);
      this.o.signals?.rejected(rejected.length);
    }
    if (offsets.length) await this.ch.insert('bronze.brz_offset', offsets, token);
  }

  #isProbe(eventId: string): boolean {
    return this.probeEvents.has(eventId.toLowerCase());
  }

  /** 회차 키를 먼저 모두 준비한다(하나라도 못 얻으면 아무것도 쓰지 않는다, fail-closed) */
  async #prepareEventKeys(batch: ClosedBatch<DecodedEvent>): Promise<void> {
    const loadable = batch.records.filter((r) => isLoadable(r.value.record));
    const events = new Set<string>();
    for (const r of loadable) {
      const e = eventIdOf(r.value.record, r.value.value);
      if (e) events.add(e);
    }
    try {
      await Promise.all([...events].filter((e) => !this.#isProbe(e)).map((e) => this.pseudonyms.prepare(e)));
    } catch (err) {
      if (err instanceof EventKeyUnavailable) this.o.signals?.keyUnavailable?.();
      throw err;
    }
  }

  /** 사건 하나의 브론즈 행. 칸 차례는 재현성 약속이다. 지운 금지 필드는 신호로 센다 */
  #bronzeRow(batch: ClosedBatch<DecodedEvent>, r: BatchRecord<DecodedEvent>, record: BronzeRecord, eventId: string): Record<string, unknown> {
    const v = r.value.value;
    const pseudonymize = eventId ? this.pseudonyms.forEvent(eventId) : () => '';
    const b = bronzePayloadOf(record, v, pseudonymize);
    for (const f of b.forbidden) this.o.signals?.forbidden(record, f);
    return {
      event_id: eventId,
      // eventKey가 없는 레코드는 0 UUID로 채운다(빈 값을 남기지 않는다)
      event_key: typeof v.eventKey === 'string' ? v.eventKey : '00000000-0000-0000-0000-000000000000',
      record,
      occurred_at: iso(occurredAtOf(record, v, Number(r.timestamp))),
      key_version: this.pseudonyms.version,
      schema_id: r.value.schemaId,
      payload: JSON.stringify(b.payload),
      kafka_topic: batch.topic,
      kafka_partition: batch.partition,
      kafka_offset: r.offset,
      kafka_ts: iso(Number(r.timestamp)),
    };
  }
}

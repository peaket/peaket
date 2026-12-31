// inv 싱크(docs/streaming.md §6.4 단계 '나누기 → 삽입 → 진행 위치', §2.4, LCH-240, F-04-10).
// 묶음 하나를 표마다 INSERT 한 번으로 쓴 뒤 적재 진행 표를 쓴다. 모두 성공해야 돌아가고, 그 뒤 실행기가 '끝 오프셋 + 1'을 커밋한다.
// 적어도 한 번 전달로 같은 사건이 다시 와도 표의 ReplacingMergeTree 정렬 키가 같아 늘지 않는다.
import type { BatchSink, ClosedBatch } from '@peaket/platform';
import type { ClickHouseHttp } from './clickhouse.js';
import { accountIdsOf, invRowKey, mapEvent, type AsnTable, type InvRow } from './records.js';
import type { BatchRefResolver } from './refs.js';
import type { RetentionMode } from './retention.js';
import { INV_TABLES, type InvTable } from './tables.js';

/** 실행기가 넘기는 값: 레코드 이름 마지막 조각, Kafka 키, 스키마 ID(JSON은 null), 읽은 값 */
export interface DecodedInvEvent {
  readonly record: string;
  readonly key: string | null;
  readonly schemaId: number | null;
  readonly value: Readonly<Record<string, unknown>>;
}

export interface InvSignals {
  loaded(table: string, n: number): void;
  skipped(reason: string): void;
  rejected(reason: string): void;
  eventDateMissing(n: number): void;
  /** 조사 요청에 온 정해 두지 않은 칸의 수. 이름과 값은 넘기지 않는다 */
  unknownRequestFields(n: number): void;
}

export interface InvSinkOptions {
  readonly clickhouse: Pick<ClickHouseHttp, 'insert'>;
  readonly clock: () => number;
  readonly eventDates: ReadonlyMap<string, string>;
  readonly retention: RetentionMode;
  readonly asnTable: AsnTable;
  readonly refs?: BatchRefResolver;
  readonly signals?: InvSignals;
}

/**
 * 묶음에서 읽은 가장 늦은 Kafka 시각(§6.4 '적재 진행의 시각', ADR-0464 결정 3). 싣지 못하거나 읽지 못한 레코드도 읽은 것이다.
 * 보낸 쪽 시계의 값이라 작업자 시계(ingestedAt)보다 늦거나 0 이하인 값은 모르는 시각으로 본다. 하나도 없으면 undefined다.
 * ingestedAt으로 잘라 쓰지 않는다. 밀린 작업자가 '지금까지 읽었다'고 적어 기록을 일찍 고정하게 된다.
 */
function readToOf(batch: ClosedBatch<DecodedInvEvent>, ingestedAt: number): number | undefined {
  let latest: number | undefined;
  for (const text of [...batch.records.map((r) => r.timestamp), ...batch.rejected.map((r) => r.kafkaTs)]) {
    const at = Number(text);
    if (at > 0 && at <= ingestedAt && (latest === undefined || at > latest)) latest = at;
  }
  return latest;
}

export class InvSink implements BatchSink<DecodedInvEvent> {
  readonly table = 'inv';

  constructor(private readonly o: InvSinkOptions) {}

  /**
   * 묶음 하나를 표별로 한 번씩 쓰고, 마지막에 진행 표를 쓴다.
   * 진행 표까지 성공해야 돌아가므로 실행기는 그 뒤에만 오프셋을 커밋한다.
   */
  async write(batch: ClosedBatch<DecodedInvEvent>): Promise<void> {
    const ingestedAt = this.o.clock();
    // 계정 연결 값은 묶음의 계정을 모아 한 번에 묻는다(500개 묶음·10분 캐시는 BatchRefResolver가 맡는다)
    const accounts = [...new Set(batch.records.flatMap((r) => accountIdsOf(r.value.record, r.value.value)))];
    const resolved = this.o.refs && accounts.length ? await this.o.refs.resolve(accounts) : new Map();
    const rows = new Map<InvTable, InvRow[]>();
    const seen = new Set<string>();
    const eventIds = new Set<string>();
    let unknownFields = 0;
    for (const r of batch.records) {
      // 진행 표는 회차 단위로도 읽는다(고정 대기는 그 회차의 토픽들이 따라왔는지 본다). 사건의 회차 ID를 모은다.
      const eventId = r.value.value.eventId;
      if (typeof eventId === 'string' && eventId.length > 0 && eventId.length <= 64) eventIds.add(eventId);
      const mapped = mapEvent(r.value.record, r.value.value, {
        ingestedAt,
        eventDates: this.o.eventDates,
        retention: this.o.retention,
        asnTable: this.o.asnTable,
        ...(resolved.size ? { refs: resolved } : {}),
      });
      unknownFields += mapped.unknownFields ?? 0;
      if (mapped.outcome === 'REJECTED') {
        this.o.signals?.rejected(mapped.reason ?? 'REJECTED');
        if (mapped.reason === 'EVENT_DATE_MISSING') this.o.signals?.eventDateMissing(1);
        continue;
      }
      if (mapped.outcome === 'SKIPPED') {
        this.o.signals?.skipped(mapped.reason ?? 'SKIPPED');
        continue;
      }
      for (const item of mapped.rows) {
        const key = `${item.table}|${invRowKey(item.table, item.row)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const list = rows.get(item.table) ?? [];
        list.push(item);
        rows.set(item.table, list);
      }
    }
    for (const table of INV_TABLES) {
      const list = rows.get(table);
      if (!list?.length) continue;
      await this.o.clickhouse.insert(table, list.map((x) => x.row), batch.dedupToken);
      this.o.signals?.loaded(table, list.length);
    }
    const offset = String(BigInt(batch.lastOffset) + 1n);
    const ingestedIso = new Date(ingestedAt).toISOString();
    const readTo = readToOf(batch, ingestedAt);
    // event_id 빈 행은 그 토픽·파티션 전체의 진행, 회차 행은 그 회차의 토픽별 진행이다.
    const progress = [...[...eventIds].sort(), ''].map((eventId) => ({
      topic: batch.topic,
      partition: batch.partition,
      event_id: eventId,
      offset,
      ingested_at: ingestedIso,
      ...(readTo === undefined ? {} : { read_to: new Date(readTo).toISOString() }),
    }));
    await this.o.clickhouse.insert('inv.inv_ingest_progress', progress, `${batch.dedupToken}:progress`);
    // 쓰기가 실패하면 실행기가 같은 묶음을 다시 보낸다. 다 쓴 뒤에 알려야 다시 쓴 만큼 부풀지 않는다.
    if (unknownFields > 0) this.o.signals?.unknownRequestFields(unknownFields);
  }
}

// 재평가 원시 표 적재 어댑터(F-04-21-trust). trust_raw_writer로 trust.behavior_raw에 INSERT만 한다.
// 행은 계약 features를 글(JSON)로 보존하고, 여정 ID 칸은 싣지 않는다(docs/streaming.md §5.4).
// 날짜는 ClickHouse best_effort가 읽는 ISO 글로 바꾼다(ops-rt rows.ts와 같은 꼴).
import type { BehaviorRawRow, BehaviorRawSink } from '../domain/ports.js';
import type { ClickHouseHttp } from '../clickhouse.js';

/** 표 이름(stream_insert_seconds의 table 라벨과 같다) */
export const TRUST_RAW_TABLE = 'trust.behavior_raw';

/** 원시 행 하나를 표의 칸 이름(뱀 꼴)으로 옮긴다 */
export function rawRowOf(r: BehaviorRawRow): Record<string, unknown> {
  return {
    event_id: r.eventId,
    event_key: r.eventKey,
    pid: r.pid,
    device_ref: r.deviceRef,
    ref_missing: r.refMissing,
    screen: r.screen,
    net_class: r.netClass,
    asn: r.asn,
    features_json: r.featuresJson,
    ts: new Date(r.tsMs).toISOString(),
    received_at: new Date(r.receivedAtMs).toISOString(),
    kafka_partition: r.partition,
    kafka_offset: r.offset,
  };
}

export class ClickHouseBehaviorRawSink implements BehaviorRawSink {
  constructor(private readonly ch: Pick<ClickHouseHttp, 'insert'>) {}

  async insert(rows: readonly BehaviorRawRow[], token: string): Promise<void> {
    if (rows.length === 0) return;
    await this.ch.insert(TRUST_RAW_TABLE, rows.map(rawRowOf), token);
  }
}

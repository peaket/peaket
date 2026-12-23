// 연구 원천 Arrow IPC 파일 쓰기(docs/features/forensic-replay.md §4.2: 열 16개, 몸통 압축·사전 열 없음, 메타데이터 키).
// 값을 싣는 열은 부르는 쪽이 주고, 연구 원천에서 비우는 여섯 열(entropy·net_type·asn·device_group·member·post_seat)은 여기서 고정 값으로 만든다.
// 그래서 원천 질의가 바뀌어도 이 파일로는 그 열에 값이 실리지 않는다.
import { Field, Float32, Int32, RecordBatch, Schema, Struct, Table, Uint16, Uint32, Uint8, makeData, tableToIPC, type Data } from 'apache-arrow';

export interface ResearchEventColumns {
  readonly t_ms: Int32Array;
  readonly kind: Uint8Array;
  readonly seat: Uint32Array;
  readonly section: Uint16Array;
  readonly session: Uint32Array;
  readonly result: Uint8Array;
  readonly retry: Uint8Array;
  readonly latency_ms: Uint16Array;
  readonly first_hold_ms: Uint32Array;
  readonly bot_tier: Uint8Array;
}

export interface ResearchFileMeta {
  readonly seatCount: number;
  readonly sectionCount: number;
  readonly saleStartMs: number;
  readonly eventId: string;
  readonly windowFromMs: number;
  readonly windowToMs: number;
}

export function encodeResearchFile(meta: ResearchFileMeta, c: ResearchEventColumns): Uint8Array {
  const length = c.t_ms.length;
  for (const values of Object.values(c) as ArrayLike<number>[]) if (values.length !== length) throw new RangeError('열마다 행 수가 다르다');
  const base = { length, nullCount: 0 };
  const int32 = (data: Int32Array): Data => makeData({ ...base, type: new Int32(), data });
  const uint8 = (data: Uint8Array): Data => makeData({ ...base, type: new Uint8(), data });
  const uint16 = (data: Uint16Array): Data => makeData({ ...base, type: new Uint16(), data });
  const uint32 = (data: Uint32Array): Data => makeData({ ...base, type: new Uint32(), data });
  const columns: [string, Data][] = [
    ['t_ms', int32(c.t_ms)],
    ['kind', uint8(c.kind)],
    ['seat', uint32(c.seat)],
    ['section', uint16(c.section)],
    ['session', uint32(c.session)],
    ['result', uint8(c.result)],
    ['retry', uint8(c.retry)],
    ['latency_ms', uint16(c.latency_ms)],
    ['first_hold_ms', uint32(c.first_hold_ms)],
    ['entropy', makeData({ ...base, type: new Float32(), data: new Float32Array(length).fill(Number.NaN) })],
    ['net_type', uint8(new Uint8Array(length))],
    ['asn', uint32(new Uint32Array(length))],
    ['device_group', uint32(new Uint32Array(length))],
    ['bot_tier', uint8(c.bot_tier)],
    ['member', uint8(new Uint8Array(length))],
    ['post_seat', uint8(new Uint8Array(length))],
  ];
  const fields = columns.map(([name, data]) => new Field(name, data.type, false));
  const metadata = new Map([
    ['schema', 'peaket-forensics-v2'],
    ['source', 'RESEARCH'],
    ['seatCount', String(meta.seatCount)],
    ['sectionCount', String(meta.sectionCount)],
    ['saleStart', new Date(meta.saleStartMs).toISOString()],
    ['eventId', meta.eventId],
    ['windowFromMs', String(meta.windowFromMs)],
    ['windowToMs', String(meta.windowToMs)],
  ]);
  const struct = makeData({ type: new Struct(fields), length, nullCount: 0, children: columns.map(([, data]) => data) });
  return tableToIPC(new Table([new RecordBatch(new Schema(fields, metadata), struct)]), 'file');
}

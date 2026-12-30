// 아직 JSON으로 나오는 토픽을 Avro로 읽은 것과 같은 모양으로 돌려주는 읽개(ADR-0664, 남은 토픽 목록은 ADR-0645 '결과와 남는 것').
// 발행하는 서비스가 그 토픽을 Avro로 옮기면 JSON_TOPIC_RECORDS에서 그 줄을 지운다.
// 계약 스키마의 칸만 옮긴다: 시각 글은 밀리초로 바꾸고, 비어도 되는 칸은 null로 채운다. 꼭 있어야 할 칸이 없으면 거절이다.
import type { AvroReader } from './avro-reader.js';

interface AvroField {
  readonly name: string;
  readonly type: unknown;
  readonly default?: unknown;
}

const JSON_OBJECT_START = 0x7b;
/** JSON 사건의 스키마 번호 자리. 레지스트리의 번호는 1부터다 */
const JSON_SCHEMA_ID = 0;
/** 토픽마다 올 수 있는 레코드. 여럿이면 꼭 있어야 할 칸으로 가린다 */
const JSON_TOPIC_RECORDS: Readonly<Record<string, readonly string[]>> = {
  'trade.purchase-sessions': ['peaket.trade.PurchaseSessionStarted', 'peaket.trade.PurchaseSessionEnded'],
  'trade.settlements': ['peaket.trade.SettlementEvent'],
  'control.settings': ['peaket.control.SettingChanged'],
};

const branches = (type: unknown): readonly unknown[] => (Array.isArray(type) ? type : [type]);
const isTimestamp = (type: unknown): boolean => branches(type).some((t) => (t as { logicalType?: string } | null)?.logicalType === 'timestamp-millis');
const isOptional = (field: AvroField): boolean => field.default !== undefined || branches(field.type).includes('null');

function readRecord(fields: readonly AvroField[], source: Record<string, unknown>): Record<string, unknown> | null {
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    const raw = source[field.name] ?? field.default ?? null;
    if (raw === null && !isOptional(field)) return null;
    out[field.name] = isTimestamp(field.type) && typeof raw === 'string' ? Date.parse(raw) : raw;
    if (Number.isNaN(out[field.name])) return null;
  }
  return out;
}

function parseObject(bytes: Uint8Array): Record<string, unknown> | null {
  try {
    return JSON.parse(Buffer.from(bytes).toString('utf8')) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/** Avro 읽개에 JSON 토픽 읽기를 더한다. schemas는 레코드 전체 이름 → 계약 스키마(@peaket/contracts/avro)다 */
export function withJsonTopics(reader: AvroReader, schemas: Readonly<Record<string, unknown>>): AvroReader {
  return {
    async decode(topic, bytes) {
      const records = JSON_TOPIC_RECORDS[topic];
      // Avro 값의 첫 바이트는 0이라 JSON 객체와 겹치지 않는다
      if (!records || bytes[0] !== JSON_OBJECT_START) return reader.decode(topic, bytes);
      const source = parseObject(bytes);
      for (const recordName of source ? records : []) {
        const value = readRecord((schemas[recordName] as { fields: AvroField[] }).fields, source!);
        if (value) return { kind: 'record', schemaId: JSON_SCHEMA_ID, recordName, value, unrecognized: [] };
      }
      return { kind: 'rejected', schemaId: null, reason: 'DESERIALIZE' };
    },
  };
}

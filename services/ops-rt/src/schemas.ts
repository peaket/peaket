// 작업자가 빌드된 계약 판의 읽기 스키마(docs/api/avro/peaket, ADR-0165). 이미지에는 그 폴더를 함께 싣는다.
// 같은 토픽에 실리는 다른 레코드(EventSaleChanged·QueueEntryRecord)도 읽기 스키마에 넣는다: 그래야 그 레코드의 모르는 열거 기호도
// 바르게 UNRECOGNIZED로 읽고(§2.6), 행으로 바꿀 때 건너뛴다.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { UnknownSchemaError, type SchemaSource } from '@peaket/platform/avro';

/** ops-rt가 읽는 토픽 일곱에 실리는 레코드 */
export const OPS_RT_RECORDS = [
  'trade/SeatEvent',
  'trade/EventSaleChanged',
  'trade/OrderEvent',
  'trade/PaymentEvent',
  'trade/TicketEvent',
  'telemetry/QueueAggregate',
  'telemetry/QueueEntryRecord',
  'telemetry/PipelinePulse',
  'telemetry/HoldAttempt',
  'telemetry/TrustVerdict',
] as const;

export function loadReaderSchemas(avroDir: string, names: readonly string[] = OPS_RT_RECORDS): unknown[] {
  return names.map((n) => JSON.parse(readFileSync(join(avroDir, 'peaket', `${n}.avsc`), 'utf8')) as unknown);
}

/**
 * 레지스트리가 없는 local·ci의 스키마 원천(analytics-ingest·trust-reassess의 localSchemaSource와 같은 규칙, ADR-0357 결정 4).
 * 고정 스키마 ID 목록(주제 '<토픽>-<레코드 전체 이름>' → ID)을 거꾸로 찾아 계약 판 스키마를 준다. 읽기 스키마에 없는 ID는 UnknownSchemaError다
 */
export function localSchemaSource(ids: Readonly<Record<string, number>>, readerSchemas: readonly unknown[]): SchemaSource {
  const byName = new Map(readerSchemas.map((s) => [fullNameOf(s), s]));
  const byId = new Map<number, unknown>();
  for (const [subject, id] of Object.entries(ids)) {
    const schema = byName.get(subject.slice(subject.lastIndexOf('-') + 1));
    if (schema !== undefined) byId.set(id, schema);
  }
  return {
    async byId(id) {
      const schema = byId.get(id);
      if (schema === undefined) throw new UnknownSchemaError(`모르는 스키마 ID ${id}`);
      return schema;
    },
  };
}

const fullNameOf = (schema: unknown): string => {
  const { namespace, name } = schema as { namespace: string; name: string };
  return `${namespace}.${name}`;
};

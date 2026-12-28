// 레지스트리가 없는 local·ci에서 고정 스키마 ID로 읽는 길(ADR-0357 결정 4, OPS-160, F-04-1).
import avsc from 'avsc';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import { encodeConfluent, UnknownSchemaError } from '@peaket/platform/avro';
import { createAvroReader } from '@peaket/platform/stream-worker';
import { loadOpsRtConfig } from '../src/main.js';
import { loadReaderSchemas, localSchemaSource } from '../src/schemas.js';

const readerSchemas = loadReaderSchemas(fileURLToPath(new URL('../../../docs/api/avro', import.meta.url)));
const PULSE_ID = 15;
const source = localSchemaSource({ 'telemetry.queue-peaket.telemetry.PipelinePulse': PULSE_ID, 'telemetry.behavior-peaket.telemetry.BehaviorSignal': 12 }, readerSchemas);

describe('OPS-160 로컬 고정 스키마 ID', () => {
  test('OPS-160 로컬 스키마 ① 목록의 ID로 쓴 레코드를 읽는다', async () => {
    const schema = readerSchemas.find((s) => (s as { name: string }).name === 'PipelinePulse');
    const pulse = { topic: 'telemetry.queue', partition: 0, producedAt: 1_798_455_366_000, kind: 'PULSE' };
    const bytes = encodeConfluent(PULSE_ID, avsc.Type.forSchema(schema as avsc.Schema).toBuffer(pulse));

    const out = await createAvroReader({ source, readerSchemas }).decode('telemetry.queue', bytes);

    expect(out).toMatchObject({ kind: 'record', schemaId: PULSE_ID, recordName: 'peaket.telemetry.PipelinePulse', value: { topic: 'telemetry.queue', partition: 0, kind: 'PULSE' } });
  });

  test('OPS-160 로컬 스키마 ② 목록에 없는 ID와 읽지 않는 레코드의 ID는 모르는 스키마다', async () => {
    await expect(source.byId(99)).rejects.toBeInstanceOf(UnknownSchemaError);
    await expect(source.byId(12)).rejects.toBeInstanceOf(UnknownSchemaError);
  });
});

describe('OPS-160 스키마를 찾는 곳의 설정', () => {
  const base = { PEAKET_KAFKA_BROKERS: 'trade.test:9092', PEAKET_TELEMETRY_KAFKA_BROKERS: 'telemetry.test:9092', PEAKET_RT_CLICKHOUSE_URL: 'http://clickhouse.test:8123' };

  test('OPS-160 로컬 스키마 ③ local은 스키마 ID 파일만으로 시작한다', () => {
    expect(loadOpsRtConfig({ ...base, PEAKET_ENV: 'local', PEAKET_SCHEMA_IDS_FILE: '/ids.json' }).registryUrl).toBeUndefined();
  });

  test('OPS-160 로컬 스키마 ④ 운영은 스키마 ID 파일이 있어도 레지스트리 주소가 없으면 시작하지 않는다', () => {
    expect(() => loadOpsRtConfig({ ...base, PEAKET_ENV: 'prod', PEAKET_SCHEMA_IDS_FILE: '/ids.json' })).toThrow('ops-rt 설정이 비었다: PEAKET_SCHEMA_REGISTRY_URL');
  });

  test('OPS-160 로컬 스키마 ⑤ local이라도 둘 다 없으면 시작하지 않는다', () => {
    expect(() => loadOpsRtConfig({ ...base, PEAKET_ENV: 'local' })).toThrow('ops-rt 설정이 비었다: PEAKET_SCHEMA_REGISTRY_URL');
  });
});

// 서비스 소비자의 Avro 값 읽개(ADR-0645, docs/streaming.md §2.6): asyncapi 모양으로 옮기기, 실패 나눔(보류할 오류와 다시 할 오류),
// 옛 JSON 값 받기, 쓴 쪽 스키마를 찾는 곳 고르기. 바이트는 공용 인코더로 만든다.
import { describe, expect, test } from 'vitest';
import { avroSchemas, localSchemaIds } from '@peaket/contracts/avro';
import { createAvroEncoder } from '../src/avro-encoder.js';
import { SchemaUnavailableError, UnknownSchemaError, type SchemaSource } from '../src/avro-reader.js';
import { PlatformConfigError } from '../src/config.js';
import { consumerSchemaSource, eventValueReader, fixedSchemaSource } from '../src/event-value-reader.js';
import { isTransientError } from '../src/keyed-consumer.js';

const TOPIC = 'trade.seats';
const SALE = 'peaket.trade.EventSaleChanged';
const SEAT = 'peaket.trade.SeatEvent';
const contract = { schemas: avroSchemas, localSchemaIds };
const encoder = createAvroEncoder({ schemaIds: localSchemaIds, schemas: avroSchemas, produces: [SALE, SEAT].map((record) => ({ topic: TOPIC, record })) });
const local = consumerSchemaSource({ PEAKET_ENV: 'local' }, contract);
const readerOf = (o: { schemas?: SchemaSource; records?: string[]; acceptsLegacyJson?: boolean } = {}) =>
  eventValueReader({ topic: TOPIC, records: o.records ?? [SALE, SEAT], contract, schemas: o.schemas ?? local, ...(o.acceptsLegacyJson ? { acceptsLegacyJson: true } : {}) });

const sold = { eventId: 'e1', seatId: 's1', tierId: 'R', sectionId: 'A', type: 'SOLD', occurredAt: '2026-12-28T03:00:00.000Z', eventKey: '0190f3a1-7c2e-7a00-8000-000000000001' };
const seatBytes = () => encoder.encode(TOPIC, SEAT, sold);

describe('F-04-2 서비스 소비자의 Avro 값 읽개', () => {
  test('F-04-2 값은 asyncapi 모양이다: 시각은 ISO 글이고 비어 있는 칸은 없다', async () => {
    expect(await readerOf().read(seatBytes())).toEqual(sold);
  });

  test('F-04-2 한 토픽의 두 레코드를 모두 읽고, 받지 않는 레코드는 보류할 오류다', async () => {
    const changed = { eventId: 'e1', status: 'ON_SALE', available: 3, held: 0, paying: 1, soldOutTiers: ['S'], version: 2, changedAt: '2026-12-28T03:00:00.000Z', eventKey: sold.eventKey };
    expect(await readerOf().read(encoder.encode(TOPIC, SALE, changed))).toEqual(changed);
    const err = await readerOf({ records: [SALE] }).read(seatBytes()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect(isTransientError(err)).toBe(false);
  });

  test('F-04-2 모르는 스키마 ID는 보류할 오류이고, 레지스트리에 닿지 못한 것은 다시 할 오류다', async () => {
    const unknown = await readerOf({ schemas: { byId: () => Promise.reject(new UnknownSchemaError('404')) } }).read(seatBytes()).catch((e: unknown) => e);
    expect(isTransientError(unknown)).toBe(false);
    const down = await readerOf({ schemas: { byId: () => Promise.reject(new SchemaUnavailableError('down')) } }).read(seatBytes()).catch((e: unknown) => e);
    expect(isTransientError(down)).toBe(true);
  });

  test('F-04-2 옛 JSON 값은 받기로 한 토픽만 읽고, 깨진 JSON의 오류 글에 사건 값을 싣지 않는다', async () => {
    const json = Buffer.from(JSON.stringify(sold));
    expect(await readerOf({ acceptsLegacyJson: true }).read(json)).toEqual(sold);
    await expect(readerOf().read(json)).rejects.toThrow('DESERIALIZE');
    const err = await readerOf({ acceptsLegacyJson: true }).read(Buffer.from('{"accountId":"secret-1",')).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).not.toContain('secret-1');
  });

  test('F-04-2 레지스트리 주소가 없으면 local·ci만 고정 번호로 읽는다. 표에 없는 번호는 404와 같다', async () => {
    for (const env of [{}, { PEAKET_ENV: 'prod' }, { PEAKET_ENV: 'demo' }]) expect(() => consumerSchemaSource(env, contract)).toThrow(PlatformConfigError);
    expect(() => consumerSchemaSource({ PEAKET_ENV: 'prod', PEAKET_SCHEMA_REGISTRY_URL: 'https://registry.example', PEAKET_SCHEMA_REGISTRY_USER: 'u' }, contract)).toThrow(PlatformConfigError);
    await expect(fixedSchemaSource({ [`${TOPIC}-${SEAT}`]: 7 }, avroSchemas).byId(8)).rejects.toBeInstanceOf(UnknownSchemaError);
  });
});

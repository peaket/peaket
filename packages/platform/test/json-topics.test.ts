// A-T17 JSON으로 나오는 토픽 읽기(ADR-0664). 계약 스키마는 저장소의 .avsc를 그대로 읽는다.
import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { withJsonTopics } from '../src/json-topics.js';

const RECORDS = ['peaket.trade.PurchaseSessionStarted', 'peaket.trade.PurchaseSessionEnded', 'peaket.trade.SettlementEvent', 'peaket.control.SettingChanged'];
const schemaOf = (record: string): unknown => JSON.parse(readFileSync(new URL(`../../../docs/api/avro/${record.replaceAll('.', '/')}.avsc`, import.meta.url), 'utf8'));
const avro = { decode: async () => ({ kind: 'rejected', schemaId: 7, reason: 'UNKNOWN_SCHEMA' }) as const };
const reader = withJsonTopics(avro, Object.fromEntries(RECORDS.map((record) => [record, schemaOf(record)])));
const read = (topic: string, value: unknown) => reader.decode(topic, Buffer.from(typeof value === 'string' ? value : JSON.stringify(value)));

const SESSION = { eventId: 'e0000003-0000-4000-8000-000000000003', purchaseSessionId: 'ps-1', admissionJti: 'ps-1', eventKey: '7d964e29-4ab1-8956-9cbb-6ea2958ee4ad' };
const STARTED = { ...SESSION, journeyId: '01a2c227-017b-723d-bca1-ece50549cfdf', startedAt: '2026-12-29T14:14:28.087Z', maxStayUntil: '2026-12-29T14:59:28.000Z' };
const REJECTED = { kind: 'rejected', schemaId: null, reason: 'DESERIALIZE' };

test('A-T17 구매 세션의 시작과 끝을 가려 시각을 밀리초로 옮긴다', async () => {
  expect(await read('trade.purchase-sessions', { ...STARTED, extra: '계약에 없는 칸' })).toEqual({
    kind: 'record', schemaId: 0, recordName: 'peaket.trade.PurchaseSessionStarted', unrecognized: [],
    value: { ...STARTED, startedAt: Date.parse(STARTED.startedAt), maxStayUntil: Date.parse(STARTED.maxStayUntil) },
  });
  expect(await read('trade.purchase-sessions', { ...SESSION, reason: 'LEFT', endedAt: '2026-12-29T14:14:28.778Z' })).toMatchObject({ recordName: 'peaket.trade.PurchaseSessionEnded', value: { reason: 'LEFT' } });
});

test('A-T17 꼭 있어야 할 칸이 없거나 시각이 틀리거나 JSON이 깨졌으면 거절한다', async () => {
  expect(await read('trade.purchase-sessions', SESSION)).toEqual(REJECTED);
  expect(await read('trade.purchase-sessions', { ...STARTED, startedAt: '어제' })).toEqual(REJECTED);
  expect(await read('trade.purchase-sessions', '{"eventId":')).toEqual(REJECTED);
});

test('A-T17 Avro 값과 JSON을 받기로 하지 않은 토픽은 Avro 읽개가 그대로 맡는다', async () => {
  expect(await read('trade.seats', STARTED)).toMatchObject({ schemaId: 7 });
  expect(await reader.decode('trade.purchase-sessions', Buffer.from([0, 0, 0, 0, 1]))).toMatchObject({ schemaId: 7 });
});

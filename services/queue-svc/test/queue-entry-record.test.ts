// OPS-190 QueueEntryRecord 값·식 단위 시험(ADR-0398, asyncapi QueueEntryRecord).
import { createAvroEncoder } from '@peaket/platform/avro';
import { avroSchemas, localSchemaIds } from '@peaket/contracts/avro';
import { describe, expect, test } from 'vitest';
import { countUtf8, decodeProduced } from '../../../packages/platform/test/produced-avro.js';
import {
  encodeQueueEntryMeta,
  parseQueueEntryMeta,
  queueEntryIdOf,
  queueEntryRecordOf,
  verifyRouteOf,
  type QueueEntryEnd,
  type QueueEntryEndReason,
  type QueueEntryMeta,
} from '../src/modules/entry-record/domain/queue-entry-record.js';

const meta: QueueEntryMeta = {
  eventId: '0190f3a1-7c2e-7a00-8000-000000000301',
  queueEntryId: queueEntryIdOf({
    eventId: '0190f3a1-7c2e-7a00-8000-000000000301',
    pid: '0190f3a1-7c2e-7a00-8000-000000000302',
    requestId: '0190f3a1-7c2e-7a00-8000-000000000303',
  }),
  pid: '0190f3a1-7c2e-7a00-8000-000000000302',
  journeyId: '0190f3a1-7c2e-7a00-8000-000000000304',
  number: 42,
  entryMode: 'AFTER_OPEN',
  enteredAtMs: Date.parse('2026-12-03T10:00:00.000Z'),
  tokenHash: 'a'.repeat(64),
  verificationRequired: false,
};

describe('OPS-190 QueueEntryRecord 값', () => {
  test('OPS-190 ① queueEntryId는 같은 회차·사람·진입 요청이면 로비·묶음·번호를 거쳐도 같다', () => {
    const id = queueEntryIdOf({ eventId: meta.eventId, pid: meta.pid, requestId: '0190f3a1-7c2e-7a00-8000-000000000303' });
    expect(id).toBe(meta.queueEntryId);
    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  test('OPS-190 ② entrymeta는 칸 일곱을 그대로 왕복하고, 번호 없는 로비는 null이다', () => {
    expect(parseQueueEntryMeta(meta.eventId, meta.queueEntryId, encodeQueueEntryMeta(meta))).toEqual(meta);
    const lobby = { ...meta, number: null, entryMode: 'LOBBY' as const };
    expect(parseQueueEntryMeta(meta.eventId, meta.queueEntryId, encodeQueueEntryMeta(lobby))).toEqual(lobby);
  });

  test('OPS-190 ③ 검증 경로는 필요 없으면 DIRECT, PASSED·BLOCKED·그 밖을 가른다', () => {
    expect(verifyRouteOf({ verificationRequired: false }, undefined)).toBe('DIRECT');
    expect(verifyRouteOf({ verificationRequired: true }, 'PASSED')).toBe('CHALLENGE_PASSED');
    expect(verifyRouteOf({ verificationRequired: true }, 'BLOCKED')).toBe('BLOCKED');
    expect(verifyRouteOf({ verificationRequired: true }, 'VERIFYING')).toBe('CHALLENGE_FAILED');
    expect(verifyRouteOf({ verificationRequired: true }, undefined)).toBe('CHALLENGE_FAILED');
  });

  test('OPS-190 ④ 일곱 종료 사유와 입장 확정의 칸을 정확히 채운다', () => {
    const at = Date.parse('2026-12-03T10:10:00.000Z');
    const admitted = queueEntryRecordOf(meta, { atMs: at, reason: null, admissionJti: 'jti-1', firstEtaSec: 12, turnAtMs: at - 1_000 });
    expect(admitted).toEqual({
      eventId: meta.eventId,
      queueEntryId: meta.queueEntryId,
      journeyId: meta.journeyId,
      pid: meta.pid,
      number: 42,
      entryMode: 'AFTER_OPEN',
      enteredAt: meta.enteredAtMs,
      firstEtaSec: 12,
      turnAt: at - 1_000,
      admittedAt: at,
      admissionJti: 'jti-1',
      removedAt: null,
      removeReason: null,
      verifyRoute: 'DIRECT',
      eventKey: meta.queueEntryId,
    });

    const reasons: QueueEntryEndReason[] = ['LEFT', 'NO_CONFIRM', 'BLOCKED', 'DUPLICATE', 'SALE_END', 'SOLD_OUT'];
    for (const reason of reasons) {
      const record = queueEntryRecordOf(meta, { atMs: at, reason, turnAtMs: at - 2_000 });
      expect(record, reason).toMatchObject({ removeReason: reason, removedAt: at, admittedAt: null, admissionJti: null, firstEtaSec: null, eventKey: meta.queueEntryId });
    }
  });

  test('OPS-190 ⑤ 실제 Avro 코덱이 ADMITTED와 일곱 종료 사유를 계약 판 바이트로 만든다', () => {
    const encoder = createAvroEncoder({
      schemaIds: localSchemaIds,
      schemas: avroSchemas,
      produces: [{ topic: 'telemetry.queue', record: 'peaket.telemetry.QueueEntryRecord' }],
    });
    const at = Date.parse('2026-12-03T10:10:00.000Z');
    const records = [queueEntryRecordOf(meta, { atMs: at, reason: null, admissionJti: 'jti-1', firstEtaSec: 12, turnAtMs: at - 1_000 })];
    for (const reason of ['LEFT', 'NO_CONFIRM', 'BLOCKED', 'DUPLICATE', 'SALE_END', 'SOLD_OUT'] as const) records.push(queueEntryRecordOf(meta, { atMs: at, reason }));
    for (const record of records) {
      const bytes = encoder.encode('telemetry.queue', 'peaket.telemetry.QueueEntryRecord', record as unknown as Record<string, unknown>);
      expect(bytes[0], String(record.removeReason)).toBe(0);
      expect(bytes.length).toBeGreaterThan(5);
    }
  });
});

// A-T26 ④ 공통 판정(docs/features/analytics.md): 앞 다섯 바이트·필수 칸·UNRECOGNIZED 없음·계약 밖 값 없음. 일곱 종료 사유(ADR-0398)를 사유 표 하나로 돌린다.
describe('A-T26 ④ QueueEntryRecord 계약 판 바이트(OPS-190 ⑦)', () => {
  const RECORD = 'peaket.telemetry.QueueEntryRecord';
  const TOPIC = 'telemetry.queue';
  const encoder = createAvroEncoder({ schemaIds: localSchemaIds, schemas: avroSchemas, produces: [{ topic: TOPIC, record: RECORD }] });
  const at = Date.parse('2026-12-03T10:10:00.000Z');
  const turnAt = at - 1_000;
  const REMOVE_REASONS = ['UNRECOGNIZED', 'NO_CONFIRM', 'LEFT', 'BLOCKED', 'SALE_END', 'DUPLICATE', 'SOLD_OUT'];
  const ROUTES = ['UNRECOGNIZED', 'DIRECT', 'CHALLENGE_PASSED', 'CHALLENGE_FAILED', 'BLOCKED'];

  type Case = { name: string; meta: QueueEntryMeta; end: QueueEntryEnd; route: string };
  const cases: Case[] = [
    { name: 'ADMITTED', meta, end: { atMs: at, reason: null, admissionJti: 'jti-1', firstEtaSec: 12, turnAtMs: turnAt }, route: 'DIRECT' },
    {
      name: 'LEFT',
      meta: { ...meta, number: null, entryMode: 'LOBBY', verificationRequired: true },
      end: { atMs: at, reason: 'LEFT', verifyState: 'PASSED' },
      route: 'CHALLENGE_PASSED',
    },
    { name: 'NO_CONFIRM', meta, end: { atMs: at, reason: 'NO_CONFIRM', turnAtMs: turnAt }, route: 'DIRECT' },
    { name: 'BLOCKED', meta: { ...meta, verificationRequired: true }, end: { atMs: at, reason: 'BLOCKED', verifyState: 'BLOCKED' }, route: 'BLOCKED' },
    { name: 'DUPLICATE', meta: { ...meta, verificationRequired: true }, end: { atMs: at, reason: 'DUPLICATE', verifyState: 'VERIFYING' }, route: 'CHALLENGE_FAILED' },
    { name: 'SALE_END', meta, end: { atMs: at, reason: 'SALE_END' }, route: 'DIRECT' },
    { name: 'SOLD_OUT', meta, end: { atMs: at, reason: 'SOLD_OUT' }, route: 'DIRECT' },
  ];
  const bytesOf = (c: Case): Uint8Array => encoder.encode(TOPIC, RECORD, queueEntryRecordOf(c.meta, c.end) as unknown as Record<string, unknown>);

  test('A-T26 ④ QueueEntryRecord는 일곱 종료 사유마다 공통 판정을 만족한다(OPS-190 ⑦)', () => {
    expect(cases).toHaveLength(7);
    expect(new Set(cases.map((c) => c.name)).size).toBe(7);
    const id = localSchemaIds[`${TOPIC}-${RECORD}`];
    expect(id).toBeGreaterThan(0);
    for (const c of cases) {
      const bytes = bytesOf(c);
      expect([...bytes.subarray(0, 5)], c.name).toEqual([0, (id! >>> 24) & 255, (id! >>> 16) & 255, (id! >>> 8) & 255, id! & 255]);
      const out = decodeProduced(bytes, RECORD);
      expect(out.schemaId, c.name).toBe(id);
      expect(out.violations, c.name).toEqual([]);
      expect(['LOBBY', 'AFTER_OPEN'], c.name).toContain(out.value.entryMode);
      expect(ROUTES.slice(1), c.name).toContain(out.value.verifyRoute);
      if (c.end.reason === null) expect(out.value.removeReason, c.name).toBeNull();
      else expect(REMOVE_REASONS.slice(1), c.name).toContain(out.value.removeReason);
    }
  });

  test('OPS-190 ⑦ 푼 값이 계약 판과 같다', () => {
    expect(cases).toHaveLength(7);
    for (const c of cases) {
      const input = queueEntryRecordOf(c.meta, c.end);
      const { value } = decodeProduced(bytesOf(c), RECORD);
      expect(value, c.name).toEqual({ ...input });
      expect(value.verifyRoute, c.name).toBe(c.route);
      expect(value.enteredAt, c.name).toBe(c.meta.enteredAtMs);
      expect(value.number, c.name).toBe(c.meta.number);
      expect(value.entryMode, c.name).toBe(c.meta.entryMode);
      expect(value.eventKey, c.name).toBe(c.meta.queueEntryId);
      if (c.end.reason === null) {
        expect(value, c.name).toMatchObject({ admittedAt: at, admissionJti: 'jti-1', firstEtaSec: 12, turnAt, removedAt: null, removeReason: null });
      } else {
        expect(value, c.name).toMatchObject({ removedAt: at, removeReason: c.end.reason, admittedAt: null, admissionJti: null, firstEtaSec: null });
        expect(value.turnAt, c.name).toBe(c.end.turnAtMs ?? null);
      }
    }
    // 번호 있는 대기와 번호 없는 로비를 각각 본다
    expect(cases.some((c) => c.meta.number === 42 && c.meta.entryMode === 'AFTER_OPEN')).toBe(true);
    expect(cases.some((c) => c.meta.number === null && c.meta.entryMode === 'LOBBY')).toBe(true);
    // 계약에 든 검증 경로 넷을 모두 지났다
    expect(new Set(cases.map((c) => c.route))).toEqual(new Set(['DIRECT', 'CHALLENGE_PASSED', 'CHALLENGE_FAILED', 'BLOCKED']));
  });

  test('A-T26 ④ QueueEntryRecord 바이트에는 계약에 없는 칸의 값이 없다', () => {
    expect(cases).toHaveLength(7);
    for (const c of cases) {
      const bytes = bytesOf(c);
      expect(countUtf8(bytes, c.meta.tokenHash), c.name).toBe(0);
      // 짝 통과: 계약 안 값은 바이트에 한 번씩 나온다(센 방법이 값을 놓치지 않는다)
      expect(countUtf8(bytes, c.meta.pid), c.name).toBe(1);
      expect(countUtf8(bytes, c.meta.eventId), c.name).toBe(1);
      expect(countUtf8(bytes, c.meta.queueEntryId), c.name).toBeGreaterThanOrEqual(1);
    }
    // 입력에 계약 밖 칸을 얹어도 인코더가 싣지 않는다
    const extra = { ...queueEntryRecordOf(meta, { atMs: at, reason: 'LEFT' }), tokenHash: 'b'.repeat(64), verificationRequired: true };
    const bytes = encoder.encode(TOPIC, RECORD, extra as unknown as Record<string, unknown>);
    expect(countUtf8(bytes, 'b'.repeat(64))).toBe(0);
    expect(decodeProduced(bytes, RECORD).value).not.toHaveProperty('tokenHash');
    expect(countUtf8(encoder.encode(TOPIC, RECORD, { ...extra, pid: 'c'.repeat(64) } as unknown as Record<string, unknown>), 'c'.repeat(64))).toBe(1);
  });

  test('A-T26 ④ 같은 대기표의 끝 기록을 다시 만들면 eventKey와 바이트가 같다', () => {
    expect(cases).toHaveLength(7);
    for (const c of cases) {
      const a = bytesOf(c);
      const b = bytesOf(c);
      expect(Buffer.from(a).equals(Buffer.from(b)), c.name).toBe(true);
      expect(decodeProduced(a, RECORD).value.eventKey, c.name).toBe(meta.queueEntryId);
    }
    expect(meta.queueEntryId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(new Set(cases.filter((c) => c.meta.queueEntryId === meta.queueEntryId).map((c) => decodeProduced(bytesOf(c), RECORD).value.eventKey))).toEqual(new Set([meta.queueEntryId]));
  });
});

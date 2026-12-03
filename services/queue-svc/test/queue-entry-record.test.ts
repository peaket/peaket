// OPS-190 QueueEntryRecord 값·식 단위 시험(ADR-0398, asyncapi QueueEntryRecord).
import { createAvroEncoder } from '@peaket/platform/avro';
import { avroSchemas, localSchemaIds } from '@peaket/contracts/avro';
import { describe, expect, test } from 'vitest';
import {
  encodeQueueEntryMeta,
  parseQueueEntryMeta,
  queueEntryIdOf,
  queueEntryRecordOf,
  verifyRouteOf,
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

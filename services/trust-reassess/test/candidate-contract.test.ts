// F-04-21-trust 후보 계약 시험 — 이미 있는 TrustCandidate(asyncapi·Zod·Avro)를 그대로 채우는지 본다.
// 이 슬라이스는 docs/api/asyncapi.yaml을 고치지 않으므로 생성물도 그대로다(계획 §3).
// 정본: docs/api/asyncapi.yaml TrustCandidate(646~658행), docs/streaming.md §5.4, ADR-0071.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { avroSchemas, localSchemaIds } from '../../../packages/contracts/src/gen/avro/index.js';
import { telemetryTrustCandidate } from '../../../packages/contracts/src/gen/avro/peaket-telemetry-TrustCandidate.js';
import { TrustCandidate } from '../../../packages/contracts/src/gen/asyncapi/model/trustCandidate.zod.js';
import { decodeConfluent } from '../../../packages/platform/src/avro.js';
import { createAvroEncoder } from '../../../packages/platform/src/avro-encoder.js';
import { createAvroReader } from '../../../packages/platform/src/avro-reader.js';

const EVENT = '0b8f6f3e-1111-4c2a-9d0e-000000000001';
const EVENT_KEY = 'b2d9544b-ea3f-88ae-93f9-40e8920e4384';
const TOPIC = 'telemetry.trust-candidates';
const RECORD = 'peaket.telemetry.TrustCandidate';
const SUBJECT = `${TOPIC}-${RECORD}`;

const CANDIDATE = {
  eventId: EVENT,
  pid: 'pid-0001',
  pattern: 'DEVICE_SHARE',
  evidenceCount: 5,
  windowStart: '2026-11-23T10:00:00+09:00',
  detectedAt: '2026-11-23T10:00:00.123+09:00',
  eventKey: EVENT_KEY,
} as const;

describe('F-04-21-trust 후보 계약', () => {
  test('F-04-21 ⑨ [ASVS v5.0.0-2.4.1] TrustCandidate 계약(Zod·Avro)을 그대로 채운다', async () => {
    // 1. Zod: 필수 칸·열거·UUID·ISO(+오프셋) 형식
    expect(TrustCandidate.safeParse(CANDIDATE).success).toBe(true);
    const bad = [
      { ...CANDIDATE, pattern: 'DEVICE_SHARE_X' },
      { ...CANDIDATE, evidenceCount: 1.5 },
      { ...CANDIDATE, eventKey: 'not-a-uuid' },
      { ...CANDIDATE, windowStart: '2026-11-23T10:00:00' },
      { ...CANDIDATE, detectedAt: '2026-11-23' },
      { ...CANDIDATE, eventId: undefined },
    ];
    for (const message of bad) expect(TrustCandidate.safeParse(message).success, JSON.stringify(message)).toBe(false);

    // 2. Avro: 로컬 고정 스키마 ID, Confluent 머리, 계약 칸 그대로 왕복
    expect(localSchemaIds[SUBJECT]).toBeGreaterThan(0);
    const encoder = createAvroEncoder({ schemaIds: localSchemaIds, schemas: avroSchemas, produces: [{ topic: TOPIC, record: RECORD }] });
    const bytes = encoder.encode(TOPIC, RECORD, CANDIDATE);
    expect(decodeConfluent(bytes).schemaId).toBe(localSchemaIds[SUBJECT]);

    const reader = createAvroReader({
      source: {
        byId: async (id: number) => {
          if (id !== localSchemaIds[SUBJECT]) throw new Error(`이 시험은 스키마 하나만 읽는다: ${id}`);
          return telemetryTrustCandidate;
        },
      },
      readerSchemas: [telemetryTrustCandidate],
    });
    const out = await reader.decode(TOPIC, bytes);
    expect(out.kind).toBe('record');
    if (out.kind !== 'record') return;
    expect(out.recordName).toBe(RECORD);
    expect(out.value).toMatchObject({
      eventId: EVENT,
      pid: 'pid-0001',
      pattern: 'DEVICE_SHARE',
      evidenceCount: 5,
      eventKey: EVENT_KEY,
    });
    // Avro timestamp-millis는 ISO 글을 유닉스 밀리초로 바꾼다.
    expect((out.value as Record<string, unknown>).windowStart).toBe(Date.parse(CANDIDATE.windowStart));
    expect((out.value as Record<string, unknown>).detectedAt).toBe(Date.parse(CANDIDATE.detectedAt));

    // 3. asyncapi를 고치지 않았다: 필수 칸 목록이 그대로다.
    const asyncapi = readFileSync(new URL('../../../docs/api/asyncapi.yaml', import.meta.url), 'utf8');
    expect(asyncapi).toContain('required: [eventId, pid, pattern, evidenceCount, windowStart, detectedAt, eventKey]');
  });
});

// GAT-180 ENTRY_SCANNED·ENTRY_CLOSED Outbox 값(계약 docs/api/avro/peaket/trade/TicketEvent.avsc, asyncapi TicketEvent).
// 같은 사건은 같은 eventKey를 쓰고, ENTRY_SCANNED 거부만 reason을 싣는다. ENTRY_CLOSED는 회차 사건이라 티켓 칸을 빈 값으로 둔다.
import { createAvroEncoder } from '@peaket/platform/avro';
import { avroSchemas, localSchemaIds } from '@peaket/contracts/avro';
import { describe, expect, test } from 'vitest';
import { ticketEventCodec } from '../src/modules/ticket/adapters/ticket-event-codec.js';
import { TicketEventOutbox, ticketEventKeyOf } from '../src/modules/ticket/index.js';

const json = { encode: (message: object) => new TextEncoder().encode(JSON.stringify(message)) };

const scan = {
  scanId: '0190f3a1-7c2e-7a00-8000-000000000101',
  ticketId: '0190f3a1-7c2e-7a00-8000-000000000102',
  eventId: '0190f3a1-7c2e-7a00-8000-000000000103',
  orderId: '0190f3a1-7c2e-7a00-8000-000000000104',
  accountId: '0190f3a1-7c2e-7a00-8000-000000000105',
  scanResult: 'PASS' as const,
  gateZone: '동문',
  direction: 'IN' as const,
  scannedAtMs: Date.parse('2026-12-03T10:00:00.000Z'),
  occurredAtMs: Date.parse('2026-12-03T10:00:01.000Z'),
};

describe('GAT-180 TicketEvent Outbox 값', () => {
  test('GAT-180 ① ENTRY_SCANNED는 스캔 ID로 같은 eventKey를 만들고 PASS에는 reason이 없다', () => {
    const outbox = new TicketEventOutbox({ codec: json });
    const first = outbox.entryScanned(scan);
    const again = outbox.entryScanned(scan);
    expect(first).toHaveLength(1);
    expect(first[0]!.topic).toBe('trade.tickets');
    expect(first[0]!.key).toBe(scan.eventId);
    expect(first[0]!.payload).toEqual(again[0]!.payload);
    const body = JSON.parse(new TextDecoder().decode(first[0]!.payload)) as Record<string, unknown>;
    expect(body).toEqual({
      ticketId: scan.ticketId,
      eventId: scan.eventId,
      orderId: scan.orderId,
      accountId: scan.accountId,
      type: 'ENTRY_SCANNED',
      scanId: scan.scanId,
      scanResult: 'PASS',
      reason: null,
      gateZone: '동문',
      direction: 'IN',
      scannedAt: scan.scannedAtMs,
      occurredAt: scan.occurredAtMs,
      eventKey: ticketEventKeyOf('ENTRY_SCANNED', scan.scanId),
    });
    expect(body.eventKey).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });

  test('GAT-180 ② ENTRY_SCANNED 거부는 사유를 싣고, ENTRY_CLOSED는 티켓 칸을 빈 값·스캔 칸을 null로 둔다', () => {
    const outbox = new TicketEventOutbox({ codec: json });
    const rejected = JSON.parse(
      new TextDecoder().decode(outbox.entryScanned({ ...scan, scanResult: 'REJECT', reason: 'TICKET_CANCELLED' })[0]!.payload),
    ) as Record<string, unknown>;
    expect(rejected).toMatchObject({ type: 'ENTRY_SCANNED', scanResult: 'REJECT', reason: 'TICKET_CANCELLED' });

    const closed = outbox.entryClosed({ eventId: scan.eventId, closedAtMs: scan.occurredAtMs })[0]!;
    expect(closed.topic).toBe('trade.tickets');
    expect(closed.key).toBe(scan.eventId);
    const body = JSON.parse(new TextDecoder().decode(closed.payload)) as Record<string, unknown>;
    expect(body).toEqual({
      ticketId: '',
      eventId: scan.eventId,
      orderId: '',
      accountId: '',
      type: 'ENTRY_CLOSED',
      scanId: null,
      scanResult: null,
      reason: null,
      gateZone: null,
      direction: null,
      scannedAt: null,
      occurredAt: scan.occurredAtMs,
      eventKey: ticketEventKeyOf('ENTRY_CLOSED', scan.eventId),
    });
  });

  test('GAT-180 ⑥ 실제 Avro 코덱이 ENTRY_SCANNED·ENTRY_CLOSED를 계약 판 바이트로 만든다', () => {
    const codec = ticketEventCodec(
      createAvroEncoder({ schemaIds: localSchemaIds, schemas: avroSchemas, produces: [{ topic: 'trade.tickets', record: 'peaket.trade.TicketEvent' }] }),
    );
    const outbox = new TicketEventOutbox({ codec });
    for (const message of [...outbox.entryScanned(scan), ...outbox.entryClosed({ eventId: scan.eventId, closedAtMs: scan.occurredAtMs })]) {
      // Confluent 형식: 매직 0 + 스키마 ID 4바이트 + Avro 값
      expect(message.payload[0]).toBe(0);
      expect(message.payload.length).toBeGreaterThan(5);
    }
  });
});

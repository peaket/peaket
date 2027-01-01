// GAT-180 ENTRY_SCANNED·ENTRY_CLOSED Outbox 값(계약 docs/api/avro/peaket/trade/TicketEvent.avsc, asyncapi TicketEvent).
// 같은 사건은 같은 eventKey를 쓰고, ENTRY_SCANNED 거부만 reason을 싣는다. ENTRY_CLOSED는 회차 사건이라 티켓 칸을 빈 값으로 둔다.
import { createAvroEncoder } from '@peaket/platform/avro';
import { avroSchemas, localSchemaIds } from '@peaket/contracts/avro';
import type { Database, DbTransaction } from '@peaket/platform';
import { drizzle } from 'drizzle-orm/pg-proxy';
import { describe, expect, test } from 'vitest';
import { decodeProduced } from '../../../packages/platform/test/produced-avro.js';
import { DrizzleTicketStore } from '../src/modules/ticket/adapters/db/drizzle-ticket-store.js';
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

describe('F-04-23 발권과 무효를 분석이 셀 수 있게 알린다(ADR-0670)', () => {
  const EVENT = '0190f3a1-7c2e-7a00-8000-000000000201';
  const ORDER = '0190f3a1-7c2e-7a00-8000-000000000202';
  const ACCOUNT = '0190f3a1-7c2e-7a00-8000-000000000203';
  const AT = Date.parse('2026-12-30T01:00:00.000Z');
  const ticketId = (n: number) => `0190f3a1-7c2e-7a00-8000-00000000030${n}`;
  const codec = ticketEventCodec(createAvroEncoder({ schemaIds: localSchemaIds, schemas: avroSchemas, produces: [{ topic: 'trade.tickets', record: 'peaket.trade.TicketEvent' }] }));

  const candidate = (n: number, paper: boolean) => ({
    ticketId: ticketId(n), orderId: ORDER, eventId: EVENT, seatId: ticketId(n + 4), gateZone: '동문', status: 'ISSUED' as const, issueGeneration: 1, qrPayload: 'q', keyHash: 'k', transferPending: false, version: 1, issuedAtMs: AT,
    ...(paper ? { paper: true as const, accountId: null, payerAccountId: null } : { accountId: ACCOUNT, payerAccountId: ACCOUNT }),
  });

  /** 보낸 문장을 적는 대역. 표를 읽는 문장에는 rows를, 나머지에는 answer의 줄을 준다 */
  function store(answer: (text: string) => unknown[][]) {
    const sent: { text: string; params: unknown[] }[] = [];
    const tx = drizzle(async (text, params) => {
      sent.push({ text, params });
      return { rows: answer(text) };
    });
    const database = { transaction: (fn: (t: DbTransaction) => Promise<unknown>) => fn(tx as unknown as DbTransaction) } as unknown as Database;
    /** Outbox INSERT의 행(칸 다섯: id·topic·msg_key·payload·headers) */
    const events = () =>
      sent
        .filter((s) => s.text.startsWith('insert into "outbox"'))
        .flatMap((s) => Array.from({ length: s.params.length / 5 }, (_, i) => decodeProduced(s.params[i * 5 + 3] as Buffer, 'peaket.trade.TicketEvent')));
    return { sent, events, tickets: new DrizzleTicketStore({ database, outboxCodec: codec }) };
  }
  const issueInput = { orderId: ORDER, eventId: EVENT, issueGeneration: 1, fingerprint: 'f', eventStartsAtMs: AT + 1, nowMs: AT };

  test.each([['앱 표', false, ACCOUNT], ['종이 표(주인 계정이 없어 빈 글)', true, '']] as const)('F-04-23 발권 ① %s: 표마다 ISSUED 하나를 마지막 문장으로 낸다', async (_name, paper, accountId) => {
    const s = store((text) => (text.startsWith('insert into "ticket_issue" ') ? [[ORDER]] : text.includes('from "ticket_issue_guard"') ? [[null]] : []));
    const input = paper ? { ...issueInput, paper: true as const } : { ...issueInput, payerAccountId: ACCOUNT };
    const issued = await s.tickets.issue(input as never, [candidate(1, paper), candidate(2, paper)] as never);
    expect(issued.replayed).toBe(false);
    expect(s.sent.at(-1)!.text).toMatch(/^insert into "outbox"/);
    expect(s.events().map((e) => e.violations)).toEqual([[], []]);
    expect(s.events().map((e) => e.value)).toMatchObject([1, 2].map((n) => ({ type: 'ISSUED', ticketId: ticketId(n), eventId: EVENT, orderId: ORDER, accountId, occurredAt: AT, eventKey: ticketEventKeyOf('ISSUED', ticketId(n)) })));
  });

  test('F-04-23 발권 ② 같은 발권을 다시 부르면 사건을 또 내지 않는다', async () => {
    const s = store((text) => (text.includes('from "ticket_issue_guard"') ? [[null]] : text.includes('from "ticket_issue"') ? [[ORDER, 1, EVENT, ACCOUNT, 'f', new Date(AT)]] : []));
    // 견줄 지문이 다르면 던지고, 어느 쪽이든 Outbox에 쓰지 않는다
    await s.tickets.issue({ ...issueInput, payerAccountId: ACCOUNT } as never, [candidate(1, false)] as never).catch(() => undefined);
    expect(s.events()).toEqual([]);
  });

  test('RS-T17 ④ 초대권의 발권과 무효에는 초대 표시가 있고, 유료 표에는 없다', () => {
    const outbox = new TicketEventOutbox({ codec });
    const admissionOf = (type: 'ISSUED' | 'VOIDED', invitation: boolean) =>
      decodeProduced(outbox.lifecycle(type, [{ ticketId: ticketId(1), eventId: EVENT, orderId: ORDER, accountId: null, invitation }], AT)[0]!.payload, 'peaket.trade.TicketEvent').value.admission;
    expect([admissionOf('ISSUED', true), admissionOf('VOIDED', true)]).toEqual(['INVITATION', 'INVITATION']);
    expect(admissionOf('ISSUED', false)).toBeNull();
  });

  test('BX-T29 ③ 종이로 바꾼 사건은 계약 판의 값으로 표마다 하나이고, 같은 표의 사건 키는 늘 같다', () => {
    const outbox = new TicketEventOutbox({ codec });
    const messages = outbox.exchangedToPaper([1, 2].map((n) => ({ ticketId: ticketId(n), eventId: EVENT, orderId: ORDER, accountId: ACCOUNT })), AT);
    const decoded = messages.map((m) => decodeProduced(m.payload, 'peaket.trade.TicketEvent'));
    expect(decoded.map((d) => d.violations)).toEqual([[], []]);
    expect(decoded.map((d) => d.value)).toMatchObject([1, 2].map((n) => ({ type: 'EXCHANGED_TO_PAPER', ticketId: ticketId(n), eventId: EVENT, orderId: ORDER, accountId: ACCOUNT, occurredAt: AT, eventKey: ticketEventKeyOf('EXCHANGED_TO_PAPER', ticketId(n)) })));
  });

  test('F-04-23 무효 ③ 발권과 무효의 사건 키는 다르고, 같은 표의 같은 사건은 늘 같다', () => {
    const outbox = new TicketEventOutbox({ codec });
    const one = { ticketId: ticketId(1), eventId: EVENT, orderId: ORDER, accountId: null };
    const keyOf = (type: 'ISSUED' | 'VOIDED', atMs: number) => decodeProduced(outbox.lifecycle(type, [one], atMs)[0]!.payload, 'peaket.trade.TicketEvent').value.eventKey;
    expect(keyOf('VOIDED', AT)).toBe(keyOf('VOIDED', AT + 1));
    expect(keyOf('VOIDED', AT)).not.toBe(keyOf('ISSUED', AT));
  });
});

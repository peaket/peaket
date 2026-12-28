// 표가 팔리면 실시간 표의 숫자가 되는지: purchase-svc와 payment-svc의 운영 코덱이 만든 바이트를 ops-rt가 읽는 길 그대로 행으로 바꾼다(ADR-0645, docs/streaming.md §4.2·§4.3).
// 마지막 셈은 뷰 rt.v_cumulative(data/clickhouse/rt/0002_rt_views.sql)의 규칙(eventKey마다 한 줄, 좌석마다 마지막 상태)을 옮겨 적은 것이다.
// 진짜 SQL로 두 번 받은 사건을 세는 것은 test-int의 ST-T1·ST-T10이 본다.
import { fileURLToPath } from 'node:url';
import { createAvroReader } from '@peaket/platform/stream-worker';
import { createAvroEncoder, readSchemaIdsFile } from '@peaket/platform/avro';
import { describe, expect, test } from 'vitest';
import { buildPaymentEvent } from '../../payment-svc/src/modules/payment/domain/confirm-runner.js';
import { paymentEventCodecFromEnv } from '../../payment-svc/src/modules/payment/adapters/payment-events.js';
import { avroTradeEventCodec, SEAT_TOPIC_PRODUCES } from '../../purchase-svc/src/modules/inventory/adapters/trade-events.js';
import { OutboxSeatSaleEvents } from '../../purchase-svc/src/modules/inventory/adapters/seat-sale-events.js';
import { recordShortName, rowsOf, type RtRow } from '../src/rows.js';
import { loadReaderSchemas, localSchemaSource } from '../src/schemas.js';

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));
const IDS = readSchemaIdsFile({ PEAKET_SCHEMA_IDS_FILE: at('../../../packages/contracts/src/gen/avro/local-schema-ids.json') });
const readerSchemas = loadReaderSchemas(at('../../../docs/api/avro'));
const contractSchemas = Object.fromEntries((readerSchemas as { namespace: string; name: string }[]).map((s) => [`${s.namespace}.${s.name}`, s]));
const reader = createAvroReader({ source: localSchemaSource(IDS, readerSchemas), readerSchemas });

const NOW = Date.UTC(2026, 11, 28, 3, 0, 0);
const EVENT = '0190f3a1-7c2e-7a00-8000-0000000000e1';
const seats = [{ seatId: 's1', tierId: 'R', sectionId: 'A' }, { seatId: 's2', tierId: 'S', sectionId: 'B' }];
const seatEvents = new OutboxSeatSaleEvents({ clock: { now: () => NOW, monotonicMs: () => 0 }, codec: avroTradeEventCodec(createAvroEncoder({ schemaIds: IDS, schemas: contractSchemas, produces: SEAT_TOPIC_PRODUCES })) });
const paymentCodec = paymentEventCodecFromEnv({ PEAKET_ENV: 'local' });

type Produced = { topic: string; value: Uint8Array };
const seatChange = (type: 'PENDING' | 'SOLD' | 'AVAILABLE' | 'RETURNED', which = seats): Produced[] =>
  seatEvents.messages({ type, eventId: EVENT, seats: which, occurredAtMs: NOW }).map((m) => ({ topic: m.topic, value: m.payload }));
const payment = (finish: Parameters<typeof buildPaymentEvent>[0]['finish'], seq: number): Produced => ({
  topic: 'trade.payments',
  value: paymentCodec.encode(buildPaymentEvent({ target: { paymentId: 'p1', orderId: 'o1', eventId: EVENT, attemptNo: 1, pg: 'TOSS', amount: 154_000 }, finish, seq, nowMs: NOW })),
});
const APPROVED = { status: 'APPROVED', result: 'APPROVED', approvedAtMs: NOW } as const;

/** Kafka에 실린 차례대로 ops-rt가 만드는 원시 행 */
async function rowsFrom(events: readonly Produced[]): Promise<RtRow[]> {
  const rows: RtRow[] = [];
  for (const [offset, e] of events.entries()) {
    const out = await reader.decode(e.topic, e.value);
    if (out.kind !== 'record') throw new Error(`ops-rt가 거절했다: ${out.reason}`);
    const value = { record: recordShortName(out.recordName), key: EVENT, value: out.value as Record<string, unknown> };
    rows.push(...rowsOf({ topic: e.topic, partition: 0, offset: String(offset), timestamp: String(NOW), value }, new Set()).map((r) => r.row));
  }
  return rows;
}

/** 뷰의 sold_seats·sales_amount */
function totals(rows: readonly RtRow[]) {
  const firstByKey = new Map<string, RtRow>();
  for (const r of [...rows].sort((a, b) => Number(a.kafka_offset) - Number(b.kafka_offset))) if (!firstByKey.has(String(r.event_key))) firstByKey.set(String(r.event_key), r);
  const events = [...firstByKey.values()];
  const lastOfSeat = new Map(events.filter((r) => r.source === 'SEAT').map((r) => [r.seat_id, r.type]));
  const won = (type: string) => events.filter((r) => r.source === 'PAYMENT' && r.type === type).reduce((sum, r) => sum + Number(r.amount), 0);
  return { soldSeats: [...lastOfSeat.values()].filter((t) => t === 'SOLD').length, salesAmount: won('APPROVED') - won('DEPOSIT_REVERSED') };
}

describe('F-04-1 실제 생산자 바이트로 실시간 판매를 센다', () => {
  const sale = () => [...seatChange('PENDING'), ...seatChange('SOLD'), payment(APPROVED, 2)];

  test('F-04-1 ST-T10 두 자리를 팔면 판매 2석과 결제 금액이 된다', async () => {
    expect(totals(await rowsFrom(sale()))).toEqual({ soldSeats: 2, salesAmount: 154_000 });
  });

  test('F-04-1 ST-T1 모든 사건을 두 번 받아도 한 번만 센다', async () => {
    const events = sale();
    const rows = await rowsFrom([...events, ...events]);
    expect(rows).toHaveLength(events.length * 2);
    expect(totals(rows)).toEqual({ soldSeats: 2, salesAmount: 154_000 });
  });

  test('F-04-1 ST-T10 한 자리를 취소하면 좌석만 줄고, 늦게 다시 온 옛 SOLD가 되살리지 않는다', async () => {
    const events = sale();
    expect(totals(await rowsFrom([...events, ...seatChange('RETURNED', [seats[0]!]), ...events]))).toEqual({ soldSeats: 1, salesAmount: 154_000 });
  });

  test('F-04-1 ST-T10 입금이 되돌려지면 좌석과 금액이 함께 빠지고, 다시 입금되면 돌아온다', async () => {
    const reversed = [...sale(), ...seatChange('PENDING'), payment({ status: 'AWAITING_DEPOSIT', result: 'WAITING_FOR_DEPOSIT', reversed: true }, 3)];
    expect(totals(await rowsFrom(reversed))).toEqual({ soldSeats: 0, salesAmount: 0 });
    expect(totals(await rowsFrom([...reversed, ...seatChange('SOLD'), payment(APPROVED, 4)]))).toEqual({ soldSeats: 2, salesAmount: 154_000 });
  });

  test('F-04-1 승인에 실패해 예약을 지운 좌석은 팔린 것으로 세지 않는다', async () => {
    const failed = [...seatChange('PENDING'), ...seatChange('AVAILABLE'), payment({ status: 'FAILED', failureCategory: 'CARD_DECLINED' }, 2)];
    expect(totals(await rowsFrom(failed))).toEqual({ soldSeats: 0, salesAmount: 0 });
  });
});

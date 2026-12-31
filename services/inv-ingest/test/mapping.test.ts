// inv-ingest 매핑 시험(docs/streaming.md §6.4·§10 ST-T21, docs/data.md '부정 예매 사후 조사의 표', F-04-10).
// [ASVS v5.0.0-1.4.2] 정수·범위, [ASVS v5.0.0-1.5.2] JSON 허용 목록, [ASVS v5.0.0-2.2.1] 입력 허용 목록.
import { InvestigationRequest } from '@peaket/contracts/asyncapi';
import { describe, expect, test } from 'vitest';
import { InvSink, type DecodedInvEvent } from '../src/sink.js';
import { REQUEST_FIELDS, invRowKey, mapEvent, type InvContext } from '../src/records.js';
import type { InvestigationRefs } from '../src/refs.js';

const ms = (iso: string) => Date.parse(iso);
const EVENT_ID = '11111111-1111-7111-8111-111111111111';
const JOURNEY = '22222222-2222-7222-8222-222222222222';
const INGESTED = '2026-12-01T10:00:00.000Z';
/** 원래 IP가 든 표는 공연일 + 30일, 단계와 연결은 + 1년(ADR-0668) */
const RETAIN_RAW = '2026-12-31T00:00:00.000Z';
const RETAIN_KEPT = '2027-12-01T00:00:00.000Z';

const ctx: InvContext = {
  ingestedAt: ms(INGESTED),
  eventDates: new Map([[EVENT_ID, '2026-12-01']]),
  retention: 'split',
  asnTable: { version: 1, hosting: [16509], proxy: [9009] },
};

const queue = (over: Record<string, unknown> = {}) => ({
  eventId: EVENT_ID,
  queueEntryId: 'q-1',
  journeyId: JOURNEY,
  pid: 'pid-1',
  number: 1,
  entryMode: 'LOBBY',
  enteredAt: ms('2026-12-01T09:00:00.000Z'),
  firstEtaSec: null,
  turnAt: null,
  admittedAt: ms('2026-12-01T09:00:03.000Z'),
  admissionJti: 'jti-1',
  removedAt: null,
  removeReason: null,
  verifyRoute: 'DIRECT',
  eventKey: '33333333-3333-7333-8333-333333333331',
  ...over,
});
const hold = (over: Record<string, unknown> = {}) => ({
  eventId: EVENT_ID,
  purchaseSessionId: 'ps-1',
  journeyId: JOURNEY,
  mode: 'PICK',
  tierId: 'tier-1',
  sectionId: 'sec-1',
  seatIds: ['seat-1', 'seat-2'],
  result: 'HELD',
  autoResult: null,
  heldAt: ms('2026-12-01T09:00:05.000Z'),
  firstHeldInSession: true,
  retryNo: 0,
  latencyMs: 12,
  occurredAt: ms('2026-12-01T09:00:05.000Z'),
  eventKey: '33333333-3333-7333-8333-333333333332',
  ...over,
});
const seat = (over: Record<string, unknown> = {}) => ({
  eventId: EVENT_ID,
  seatId: 'seat-1',
  tierId: 'tier-1',
  sectionId: 'sec-1',
  type: 'RELEASED',
  fencingToken: null,
  sectionVersion: null,
  seatEpoch: null,
  holdId: null,
  holdKind: null,
  purchaseSessionId: 'ps-1',
  priorityGrantId: null,
  accountId: 'acct-1',
  expiresAt: null,
  occurredAt: ms('2026-12-01T09:00:07.000Z'),
  eventKey: '33333333-3333-7333-8333-333333333333',
  holdLimit: null,
  ...over,
});
const payment = (over: Record<string, unknown> = {}) => ({
  eventId: EVENT_ID,
  orderId: 'order-1',
  pg: 'TOSS',
  type: 'APPROVED',
  amount: 100_000,
  payMethodCategory: 'CARD',
  paymentMethodRef: 'k1.pay-abc',
  cardBin: '433028',
  refMissing: false,
  result: 'APPROVED',
  failureCategory: null,
  attemptNo: 1,
  latencyMs: 80,
  occurredAt: ms('2026-12-01T09:00:09.000Z'),
  eventSeq: 1,
  eventKey: '33333333-3333-7333-8333-333333333334',
  depositDueAt: null,
  orderKind: 'TICKET',
  ...over,
});
const order = (over: Record<string, unknown> = {}) => ({
  eventId: EVENT_ID,
  orderId: 'order-1',
  accountId: 'acct-1',
  type: 'CREATED',
  amount: 200_000,
  refundAmount: null,
  fanNoticeReason: null,
  postponedTo: null,
  refundWindowClosesAt: null,
  seatIds: ['seat-1', 'seat-2'],
  purchaseSessionId: 'ps-1',
  journeyId: JOURNEY,
  contactRef: 'k1.contact-xyz',
  refMissing: false,
  items: [],
  seatAssignment: 'PICK',
  firstInStage: true,
  occurredAt: ms('2026-12-01T09:00:10.000Z'),
  eventKey: '33333333-3333-7333-8333-333333333335',
  ...over,
});
const ticket = (over: Record<string, unknown> = {}) => ({
  ticketId: 'ticket-1',
  eventId: EVENT_ID,
  orderId: 'order-1',
  accountId: 'acct-1',
  type: 'TRANSFER_ACCEPTED',
  scanId: null,
  scanResult: null,
  reason: null,
  gateZone: null,
  direction: null,
  scannedAt: null,
  occurredAt: ms('2026-12-01T09:00:12.000Z'),
  eventKey: '33333333-3333-7333-8333-333333333336',
  ...over,
});
const request = (over: Record<string, unknown> = {}) => ({
  ts: '2026-12-01T09:00:00.000Z',
  requestId: 'req-1',
  gateway: 'GW_QUEUE',
  routeKind: 'QUEUE_ENTRY',
  status: 200,
  ip: '203.0.113.7',
  eventId: EVENT_ID,
  accountId: 'acct-1',
  pid: 'pid-1',
  asn: 16509,
  ja4: 't13d1516h2_8daaf6152771_b186095e22b6',
  edgeBotLabels: ['bot:verified'],
  ...over,
});
const behavior = (over: Record<string, unknown> = {}) => ({
  pid: 'pid-1',
  deviceRef: 'k1.device-abc',
  refMissing: false,
  eventId: EVENT_ID,
  journeyId: JOURNEY,
  screen: 'SEAT',
  netClass: 'OTHER',
  asn: 64500,
  features: { v: 1, windowMs: 1000, pointerMoves: 12, pointerEntropy: 1.5, inputIntervalMeanMs: 120, inputIntervalStdMs: 10, scrollEvents: 2, scrollDistancePx: 300 },
  ts: ms('2026-12-01T09:00:13.000Z'),
  eventKey: '33333333-3333-7333-8333-333333333337',
  ...over,
});
const verdict = (over: Record<string, unknown> = {}) => ({
  eventId: EVENT_ID,
  queueEntryId: 'q-1',
  pid: 'pid-1',
  journeyId: JOURNEY,
  deviceRef: 'k1.device-abc',
  refMissing: false,
  category: 'PASS',
  action: 'ALLOW',
  source: 'REALTIME',
  shadow: false,
  reviewBatch: null,
  appliedVerdict: null,
  pairedEventKey: null,
  occurredAt: ms('2026-12-01T09:00:14.000Z'),
  eventKey: '33333333-3333-7333-8333-333333333338',
  ...over,
});

const map = (record: string, value: Record<string, unknown>, c = ctx) => mapEvent(record, value, c);
const rowsOf = (record: string, value: Record<string, unknown>) => map(record, value).rows;

describe('inv 적재 매핑', () => {
  test('ST-T21 ① 한 여정의 단계가 차례대로 남고 같은 묶음을 다시 보내도 늘지 않는다', () => {
    const events: [string, Record<string, unknown>][] = [
      ['QueueEntryRecord', queue()],
      ['HoldAttempt', hold()],
      ['SeatEvent', seat()],
      ['PaymentEvent', payment()],
      ['OrderEvent', order()],
      ['OrderEvent', order({ type: 'CONFIRMED', occurredAt: ms('2026-12-01T09:00:11.000Z'), eventKey: '33333333-3333-7333-8333-333333333339' })],
      ['TicketEvent', ticket()],
    ];
    const steps = events.flatMap(([r, v]) => rowsOf(r, v).filter((x) => x.table === 'inv.inv_step'));
    expect(steps.map((s) => s.row.step)).toEqual(['QUEUE_ENTER', 'ADMIT', 'HOLD_TRY', 'HOLD_END', 'PAY_TRY', 'ORDER', 'SALE', 'TRANSFER']);
    expect(steps.map((s) => s.row.source_key)).toEqual([
      '33333333-3333-7333-8333-333333333331:QUEUE_ENTER',
      '33333333-3333-7333-8333-333333333331:ADMIT',
      '33333333-3333-7333-8333-333333333332:HOLD_TRY',
      '33333333-3333-7333-8333-333333333333:HOLD_END',
      '33333333-3333-7333-8333-333333333334:PAY_TRY',
      '33333333-3333-7333-8333-333333333335:ORDER',
      '33333333-3333-7333-8333-333333333339:SALE',
      '33333333-3333-7333-8333-333333333336:TRANSFER',
    ]);
    // 같은 묶음을 한 번 더 매핑해도 정렬 키가 같다(ReplacingMergeTree가 지운다)
    const again = events.flatMap(([r, v]) => rowsOf(r, v));
    expect(again.map((x) => invRowKey(x.table, x.row))).toEqual(events.flatMap(([r, v]) => rowsOf(r, v)).map((x) => invRowKey(x.table, x.row)));
    expect(new Set(steps.map((s) => s.row.source_key)).size).toBe(steps.length);
  });

  test('O-T43 ④ 입장 스캔은 티켓마다 여정 단계 ENTRY_SCAN 한 건으로 남고, 다시 온 같은 스캔은 늘지 않는다', () => {
    const scan = (n: number, over: Record<string, unknown> = {}) =>
      ticket({
        ticketId: `ticket-${n}`,
        accountId: n === 3 ? 'acct-recipient' : 'acct-1',
        type: 'ENTRY_SCANNED',
        scanId: `scan-${n}`,
        scanResult: 'PASS',
        gateZone: 'A',
        direction: 'IN',
        scannedAt: ms('2026-12-01T09:30:00.000Z') + n,
        occurredAt: ms('2026-12-01T09:30:00.000Z') + n,
        eventKey: `33333333-3333-7333-8333-33333333334${n}`,
        ...over,
      });
    // 결제자 보유 둘과 받은 사람 보유 하나(O-T43의 표 셋), 비행기 모드 단말이 다시 올린 첫 스캔 하나
    const mapped = [scan(1), scan(2), scan(3), scan(1)].map((e) => map('TicketEvent', e));
    expect(mapped.map((m) => m.outcome)).toEqual(['LOADED', 'LOADED', 'LOADED', 'LOADED']);
    const rows = mapped.flatMap((m) => m.rows);
    expect(rows).toHaveLength(4);
    expect(rows.slice(0, 3).map((x) => [x.table, x.row.step, x.row.ticket_id, x.row.account_id, x.row.order_id])).toEqual([
      ['inv.inv_step', 'ENTRY_SCAN', 'ticket-1', 'acct-1', 'order-1'],
      ['inv.inv_step', 'ENTRY_SCAN', 'ticket-2', 'acct-1', 'order-1'],
      ['inv.inv_step', 'ENTRY_SCAN', 'ticket-3', 'acct-recipient', 'order-1'],
    ]);
    // 정렬 키가 같은 줄은 ReplacingMergeTree가 하나로 합친다
    expect(new Set(rows.map((x) => invRowKey(x.table, x.row))).size).toBe(3);
    // 잠금 여부와 사건 ID는 스캔 사건에 없고, 실어 보내도 행에 남지 않는다
    const locked = map('TicketEvent', scan(1, { transferLocked: true, caseId: 'case-9' })).rows;
    expect(locked).toEqual([mapped[0]!.rows[0]]);
  });

  test('ST-T21 ② 홀드 행에 좌석·잡은 시각, 결제 행에 결제 수단 연결값·BIN이 있다', () => {
    const [holdRow] = rowsOf('HoldAttempt', hold());
    expect(holdRow).toMatchObject({
      table: 'inv.inv_step',
      row: {
        step: 'HOLD_TRY',
        seat_ids: ['seat-1', 'seat-2'],
        held_at: '2026-12-01T09:00:05.000Z',
        result: 'HELD',
        purchase_session_id: 'ps-1',
        journey_id: JOURNEY,
        ingested_at: INGESTED,
        retain_until: RETAIN_KEPT,
      },
    });
    const [payRow] = rowsOf('PaymentEvent', payment());
    expect(payRow!.row).toMatchObject({
      step: 'PAY_TRY',
      order_id: 'order-1',
      payment_method_ref: 'k1.pay-abc',
      card_bin: '433028',
      result: 'APPROVED',
    });
    // 좌석 없는 홀드 시도는 빈 배열, held_at 없음은 빈 글
    const [none] = rowsOf('HoldAttempt', hold({ seatIds: null, heldAt: null, result: 'CONFLICT' }));
    expect(none!.row).toMatchObject({ seat_ids: [], held_at: '', result: 'CONFLICT' });
  });

  test('ST-T21 ③ 대기열 경로 요청은 여정이 비어도 회차·pid로 이어 읽힌다', () => {
    const rows = rowsOf('InvestigationRequest', request());
    const req = rows.find((r) => r.table === 'inv.inv_request')!;
    expect(req.row).toMatchObject({
      request_id: 'req-1',
      event_id: EVENT_ID,
      journey_id: '',
      pid: 'pid-1',
      account_id: 'acct-1',
      ip: '::ffff:203.0.113.7',
      asn: 16509,
      net_class: 'HOSTING',
      ja4: 't13d1516h2_8daaf6152771_b186095e22b6',
      edge_bot_labels: ['bot:verified'],
      device_ref: '',
      retain_until: RETAIN_RAW,
    });
    const link = rows.find((r) => r.table === 'inv.inv_link' && r.row.kind === 'PID')!;
    expect(link.row).toMatchObject({ event_id: EVENT_ID, kind: 'PID', value: 'pid-1', pid: 'pid-1', account_id: 'acct-1', journey_id: '' });
  });

  test('ST-T21 ④ inv_link에 계정·연락처·기기 가명이 남고 빈 값은 행을 만들지 않는다', () => {
    const created = rowsOf('OrderEvent', order());
    expect(created.filter((r) => r.table === 'inv.inv_link').map((r) => [r.row.kind, r.row.value])).toEqual([
      ['ACCOUNT', 'acct-1'],
      ['CONTACT', 'k1.contact-xyz'],
    ]);
    const verdictLinks = rowsOf('TrustVerdict', verdict()).filter((r) => r.table === 'inv.inv_link');
    expect(verdictLinks.map((r) => [r.row.kind, r.row.value])).toEqual([
      ['PID', 'pid-1'],
      ['DEVICE', 'k1.device-abc'],
    ]);
    // refMissing이면 연결 행을 만들지 않고 ref_missing만 남긴다
    const missing = rowsOf('OrderEvent', order({ refMissing: true, contactRef: null }));
    expect(missing.filter((r) => r.table === 'inv.inv_link').map((r) => r.row.kind)).toEqual(['ACCOUNT']);
    expect((missing.find((r) => r.table === 'inv.inv_step')!.row as Record<string, unknown>).ref_missing).toBe(1);
    // 빈 값은 행을 만들지 않는다
    const empty = rowsOf('TrustVerdict', verdict({ pid: null, deviceRef: null }));
    expect(empty.filter((r) => r.table === 'inv.inv_link')).toHaveLength(0);
  });

  test('ST-T21 ⑫ 본인확인 충돌은 두 계정 ID를 정렬한 쌍 키로 남고 방향·중복에 흔들리지 않는다', () => {
    const a = 'acct-a';
    const b = 'acct-b';
    const at = ms('2026-11-30T08:00:00.000Z');
    const later = ms('2026-12-01T08:00:00.000Z');
    const refs = new Map<string, InvestigationRefs>([
      [
        a,
        {
          accountId: a,
          contactRefs: [],
          deviceRefs: [],
          identityConflicts: [
            { otherAccountId: b, attemptedAt: later },
            { otherAccountId: b, attemptedAt: at },
            { otherAccountId: b, attemptedAt: at },
            { otherAccountId: a, attemptedAt: at },
            { otherAccountId: '', attemptedAt: at },
            { otherAccountId: b, attemptedAt: Number.NaN },
          ],
        },
      ],
      [b, { accountId: b, contactRefs: [], deviceRefs: [], identityConflicts: [{ otherAccountId: a, attemptedAt: at }] }],
    ]);
    const withRefs: InvContext = { ...ctx, refs };
    const conflicts = (record: string, value: Record<string, unknown>) =>
      map(record, value, withRefs)
        .rows.filter((r) => r.table === 'inv.inv_link' && r.row.kind === 'IDENTITY_CONFLICT')
        .map((r) => r.row);

    // A→B와 B→A가 같은 쌍 키를 쓰고, 계정 칸만 각자다. 중복·자기 자신·빈 값·틀린 시각은 줄어든다.
    expect(conflicts('InvestigationRequest', request({ accountId: a, requestId: 'req-a' }))).toEqual([
      {
        event_id: EVENT_ID,
        kind: 'IDENTITY_CONFLICT',
        value: `${a}:${b}`,
        account_id: a,
        pid: '',
        journey_id: '',
        source: 'identity',
        first_seen_at: new Date(at).toISOString(),
        last_seen_at: new Date(at).toISOString(),
        ingested_at: INGESTED,
        retain_until: RETAIN_KEPT,
        ingest_rank: expect.any(String),
      },
    ]);
    expect(conflicts('InvestigationRequest', request({ accountId: b, requestId: 'req-b' }))).toEqual([
      expect.objectContaining({ kind: 'IDENTITY_CONFLICT', value: `${a}:${b}`, account_id: b, journey_id: '', first_seen_at: new Date(at).toISOString() }),
    ]);
    // 주문 사건도 같은 연결 값을 남긴다
    expect(conflicts('OrderEvent', order({ accountId: a }))).toEqual([expect.objectContaining({ value: `${a}:${b}`, account_id: a })]);
    // 같은 입력을 다시 매핑해도 같은 행이다(정렬 키가 같다)
    expect(invRowKey('inv.inv_link', conflicts('InvestigationRequest', request({ accountId: a, requestId: 'req-a' }))[0]!)).toBe(`${EVENT_ID}|IDENTITY_CONFLICT|${a}:${b}|${a}||`);
  });

  test('ST-T21 ⑤ 건너뛰는 사건도 진행 위치를 남긴다', async () => {
    const inserts: { table: string; rows: readonly Record<string, unknown>[]; token: string }[] = [];
    const ch = { insert: async (table: string, rows: readonly Record<string, unknown>[], token: string) => void inserts.push({ table, rows, token }) };
    const sink = new InvSink({ clickhouse: ch, clock: () => ms(INGESTED), eventDates: ctx.eventDates, retention: 'split', asnTable: ctx.asnTable });
    const records: DecodedInvEvent[] = [
      { record: 'PipelinePulse', key: null, schemaId: 1, value: {} },
      { record: 'QueueAggregate', key: null, schemaId: 1, value: {} },
      { record: 'PaymentEvent', key: null, schemaId: 1, value: payment({ eventId: null }) },
      { record: 'InvestigationRequest', key: null, schemaId: null, value: request({ eventId: undefined }) },
    ];
    // 건너뛰어도 읽은 것이라 그 시각까지 읽었다고 적는다(ADR-0464 결정 3)
    const readAt = ms(INGESTED) - 30_000;
    await sink.write({ topic: 'telemetry.purchase', partition: 3, firstOffset: '10', lastOffset: '13', dedupToken: 'telemetry.purchase:3:10:13', records: records.map((value, i) => ({ topic: 'telemetry.purchase', partition: 3, offset: String(10 + i), timestamp: String(readAt + i), value })), rejected: [] });
    const progress = inserts.find((i) => i.table === 'inv.inv_ingest_progress')!;
    expect(progress.rows).toEqual([{ topic: 'telemetry.purchase', partition: 3, event_id: '', offset: '14', ingested_at: INGESTED, read_to: new Date(readAt + 3).toISOString() }]);
    expect(inserts.some((i) => i.table.startsWith('inv.inv_step'))).toBe(false);
  });

  test('ST-T21 ⑥ 같은 사건이 다시 와도 표마다 정렬 키가 같다', () => {
    const row = (table: Parameters<typeof invRowKey>[0], r: Record<string, unknown>) => invRowKey(table, r);
    expect(row('inv.inv_request', rowsOf('InvestigationRequest', request())[0]!.row)).toBe(`${EVENT_ID}|req-1`);
    expect(row('inv.inv_step', rowsOf('HoldAttempt', hold())[0]!.row)).toBe(`${EVENT_ID}|33333333-3333-7333-8333-333333333332:HOLD_TRY`);
    expect(row('inv.inv_behavior', rowsOf('BehaviorSignal', behavior())[0]!.row)).toBe(`${EVENT_ID}|33333333-3333-7333-8333-333333333337`);
    expect(row('inv.inv_link', rowsOf('TrustVerdict', verdict())[1]!.row)).toBe(`${EVENT_ID}|DEVICE|k1.device-abc||pid-1|${JOURNEY}`);
  });

  test('ST-T21 ⑦ 정수·범위 밖 사건은 그 사건만 버린다', () => {
    expect(map('InvestigationRequest', request({ status: 99 }))).toMatchObject({ outcome: 'REJECTED', reason: 'BAD_STATUS' });
    expect(map('InvestigationRequest', request({ asn: -1 }))).toMatchObject({ outcome: 'REJECTED', reason: 'BAD_ASN' });
    expect(map('InvestigationRequest', request({ ip: 'not-an-ip' }))).toMatchObject({ outcome: 'REJECTED', reason: 'BAD_IP' });
    const labels = Array.from({ length: 33 }, (_, i) => `l${i}`);
    expect(map('InvestigationRequest', request({ edgeBotLabels: labels }))).toMatchObject({ outcome: 'REJECTED', reason: 'BAD_LABELS' });
    expect(map('HoldAttempt', hold({ latencyMs: -1 }))).toMatchObject({ outcome: 'REJECTED', reason: 'BAD_LATENCY' });
    expect(map('InvestigationRequest', request({ asn: 0, ip: '2001:db8::1' })).rows[0]!.row).toMatchObject({ net_class: 'OTHER', ip: '2001:db8::1' });
    // 요청 ID가 128자를 넘으면 빈 값으로 저장하지 않고 그 사건을 버린다(빈 request_id는 정렬 키 충돌을 만든다)
    expect(map('InvestigationRequest', request({ requestId: 'r'.repeat(129) }))).toMatchObject({ outcome: 'REJECTED', reason: 'MISSING_FIELD' });
    // 좌석 ID는 1~64자다
    expect(map('HoldAttempt', hold({ seatIds: ['s'.repeat(65)] }))).toMatchObject({ outcome: 'REJECTED', reason: 'BAD_SEAT_IDS' });
    expect(map('HoldAttempt', hold({ seatIds: ['s'.repeat(64)] })).outcome).toBe('LOADED');
    // ECMAScript Date 범위를 넘는 사건 시각은 던지지 않고 그 사건만 버린다
    expect(() => map('HoldAttempt', hold({ occurredAt: 8_640_000_000_000_001 }))).not.toThrow();
    expect(map('HoldAttempt', hold({ occurredAt: 8_640_000_000_000_001 }))).toMatchObject({ outcome: 'REJECTED' });
    // verify_route는 DIRECT·CHALLENGE_*·BLOCKED만 받는다(경로 종류 값을 그대로 받지 않는다)
    expect(rowsOf('QueueEntryRecord', queue({ verifyRoute: 'DIRECT' }))[0]!.row).toMatchObject({ verify_route: 'DIRECT' });
    expect(rowsOf('QueueEntryRecord', queue({ verifyRoute: 'HOLD' }))[0]!.row).toMatchObject({ verify_route: '' });
  });

  test('ST-T21 ⑦ 행동 요약의 정수·실수 칸이 표 범위를 넘으면 그 사건만 버린다', () => {
    // UInt16·UInt32 칸에 음수·범위 밖 값이 가면 ClickHouse가 INSERT를 거절해 파티션이 영원히 다시 시도한다
    expect(map('BehaviorSignal', behavior({ features: { ...behavior().features, v: -1 } }))).toMatchObject({ outcome: 'REJECTED', reason: 'BAD_FEATURES' });
    expect(map('BehaviorSignal', behavior({ features: { ...behavior().features, v: 65_536 } }))).toMatchObject({ outcome: 'REJECTED', reason: 'BAD_FEATURES' });
    expect(map('BehaviorSignal', behavior({ features: { ...behavior().features, windowMs: -1 } }))).toMatchObject({ outcome: 'REJECTED', reason: 'BAD_FEATURES' });
    expect(map('BehaviorSignal', behavior({ features: { ...behavior().features, pointerMoves: 4_294_967_296 } }))).toMatchObject({
      outcome: 'REJECTED',
      reason: 'BAD_FEATURES',
    });
    expect(map('BehaviorSignal', behavior({ features: { ...behavior().features, scrollEvents: 1.5 } }))).toMatchObject({ outcome: 'REJECTED', reason: 'BAD_FEATURES' });
    expect(map('BehaviorSignal', behavior({ features: { ...behavior().features, inputIntervalMeanMs: Number.NaN } }))).toMatchObject({
      outcome: 'REJECTED',
      reason: 'BAD_FEATURES',
    });
    // 없는 칸은 0, pointerEntropy는 Nullable이라 NaN을 NULL로 둔다
    const [row] = map('BehaviorSignal', behavior({ features: { v: 1, windowMs: 1000, pointerEntropy: Number.NaN } })).rows;
    expect(row!.row).toMatchObject({ v: 1, window_ms: 1000, pointer_entropy: null, pointer_moves: 0, scroll_events: 0 });
    expect(map('BehaviorSignal', behavior({ features: null })).outcome).toBe('LOADED');
  });

  test('ST-T21 ⑧ investigation.requests는 정한 칸만 받고 모르는 칸·__proto__를 버린다', () => {
    const unknown = JSON.parse('{"ts":"2026-12-01T09:00:00.000Z","requestId":"r2","gateway":"GW_FAN","routeKind":"HOLD","status":200,"ip":"198.51.100.1","eventId":"' + EVENT_ID + '","pid":"pid-1","extra":"x"}') as Record<string, unknown>;
    expect(map('InvestigationRequest', unknown)).toMatchObject({ outcome: 'LOADED' });
    expect(map('InvestigationRequest', unknown).rows[0]!.row).not.toHaveProperty('extra');
    const proto = JSON.parse('{"ts":"2026-12-01T09:00:00.000Z","requestId":"r3","gateway":"GW_FAN","routeKind":"HOLD","status":200,"ip":"198.51.100.1","__proto__":{"polluted":true}}') as Record<string, unknown>;
    expect(map('InvestigationRequest', proto)).toMatchObject({ outcome: 'REJECTED', reason: 'BAD_JSON' });
    expect(map('InvestigationRequest', request({ gateway: 'GW_OPS' }))).toMatchObject({ outcome: 'REJECTED', reason: 'BAD_GATEWAY' });
    expect(map('InvestigationRequest', request({ routeKind: 'UNKNOWN' }))).toMatchObject({ outcome: 'REJECTED', reason: 'BAD_ROUTE' });
    const { ip: _ip, ...missingIp } = request();
    expect(map('InvestigationRequest', missingIp)).toMatchObject({ outcome: 'REJECTED', reason: 'MISSING_FIELD' });
  });

  // ---- ⑬ 정해 두지 않은 칸(F-04-10-unknown-fields, docs/streaming.md §6.4 '정해 두지 않은 칸'). 이름과 값은 남기지 않고 수만 센다 ----

  /** 칸을 JSON 글로 더해 보낸 요청. `__proto__`도 JSON.parse는 보통 칸으로 만든다 */
  const sent = (base: Record<string, unknown>, extraJson = ''): Record<string, unknown> => JSON.parse(`${JSON.stringify(base).slice(0, -1)}${extraJson ? `,${extraJson}` : ''}}`) as Record<string, unknown>;

  test('[ASVS v5.0.0-1.5.2] ST-T21 ⑬-1 정한 칸 목록이 계약과 같다', () => {
    expect([...REQUEST_FIELDS].sort()).toEqual(Object.keys(InvestigationRequest.shape).sort());
    // 계약의 13칸이 다 든 요청은 모르는 칸이 0이다
    const full = request({ journeyId: JOURNEY });
    expect(Object.keys(full)).toHaveLength(13);
    expect(InvestigationRequest.safeParse(full).success).toBe(true);
    expect(map('InvestigationRequest', full)).toMatchObject({ outcome: 'LOADED', unknownFields: 0 });
  });

  test('[ASVS v5.0.0-1.5.2] ST-T21 ⑬-2 정해 두지 않은 칸은 저장하지 않고 수만 센다', () => {
    const plain = map('InvestigationRequest', sent(request()));
    const two = map('InvestigationRequest', sent(request(), '"extra":"x","cookie":"c"'));
    expect(two).toMatchObject({ outcome: 'LOADED', unknownFields: 2 });
    expect(two.rows).toEqual(plain.rows);
    // 값이 객체여도 맨 바깥 칸 하나로 센다
    expect(map('InvestigationRequest', sent(request(), '"extra":{"a":1,"b":2,"c":3}'))).toMatchObject({ outcome: 'LOADED', unknownFields: 1 });
    // 대소문자가 다르면 정한 칸이 아니다
    expect(map('InvestigationRequest', sent(request(), '"PID":"pid-x"'))).toMatchObject({ outcome: 'LOADED', unknownFields: 1 });
  });

  test('[ASVS v5.0.0-1.5.2] ST-T21 ⑬-3 객체가 원래 가진 이름도 정해 두지 않은 칸으로 센다', () => {
    expect(map('InvestigationRequest', sent(request(), '"toString":"x","hasOwnProperty":"y"'))).toMatchObject({ outcome: 'LOADED', unknownFields: 2 });
  });

  test('[ASVS v5.0.0-1.5.2] ST-T21 ⑬-4 __proto__·constructor는 거절하고 세지 않는다', () => {
    for (const extra of ['"__proto__":{"polluted":true}', '"constructor":{"x":1}']) {
      for (const body of [extra, `"extra":"x",${extra}`]) {
        const out = map('InvestigationRequest', sent(request(), body));
        expect(out, body).toMatchObject({ outcome: 'REJECTED', reason: 'BAD_JSON', rows: [] });
        expect(out.unknownFields ?? 0, body).toBe(0);
      }
    }
  });

  test('[ASVS v5.0.0-1.5.2] ST-T21 ⑬-5 거절하거나 건너뛴 요청의 칸도 센다', () => {
    const { ip: _ip, ...noIp } = request();
    const { eventId: _eventId, ...noEvent } = request();
    expect(map('InvestigationRequest', sent(noIp, '"clientIp":"203.0.113.7"'))).toMatchObject({ outcome: 'REJECTED', reason: 'MISSING_FIELD', unknownFields: 1 });
    expect(map('InvestigationRequest', sent(noEvent, '"extra":"x"'))).toMatchObject({ outcome: 'SKIPPED', reason: 'NO_EVENT', unknownFields: 1 });
    // 뒤쪽 검사에서 거절돼도 센다(앞 검사에만 붙인 구현을 가른다)
    expect(map('InvestigationRequest', sent(request({ status: 99 }), '"extra":"x"'))).toMatchObject({ outcome: 'REJECTED', reason: 'BAD_STATUS', unknownFields: 1 });
    expect(map('InvestigationRequest', sent(request({ eventId: '44444444-4444-7444-8444-444444444444' }), '"extra":"x"'))).toMatchObject({ outcome: 'REJECTED', reason: 'EVENT_DATE_MISSING', unknownFields: 1 });
    // 객체가 아닌 본문은 0이다(배열·글자의 자리 번호를 칸으로 세지 않는다)
    for (const body of ['["a","b","c"]', '"abc"']) {
      const out = map('InvestigationRequest', JSON.parse(body));
      expect(out, body).toMatchObject({ outcome: 'REJECTED', reason: 'MISSING_FIELD' });
      expect(out.unknownFields ?? 0, body).toBe(0);
    }
    // Avro 토픽의 레코드는 세지 않는다
    const avro = map('OrderEvent', order({ extra: 'x' }));
    expect(avro.outcome).toBe('LOADED');
    expect(avro.unknownFields ?? 0).toBe(0);
  });
});

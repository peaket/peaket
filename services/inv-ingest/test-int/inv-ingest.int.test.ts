// inv-ingest를 실제 Kafka(한 대가 두 클러스터 자리)·실제 ClickHouse로 돌린다(F-04-10 빠른 길, docs/streaming.md §6.4).
// 표 DDL·파기(ST-T24 ⑤)·한 여정 적재와 다시 보낸 묶음(ST-T21 ⑩)을 본다.
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import avsc from 'avsc';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { avroSchemas, localSchemaIds } from '../../../packages/contracts/src/gen/avro/index.js';
import { encodeConfluent } from '../../../packages/platform/src/avro.js';
import { createKafkaProducer, type KafkaProducer } from '../../../packages/platform/src/stream-worker.js';
import { startKafka, type KafkaContainer } from '../../../packages/platform/test-int/containers.js';
import { ClickHouseHttp } from '../src/clickhouse.js';
import { INGEST_LAG_SQL, type LagRow } from '../src/lag.js';
import { migrateInv, migrationStatements } from '../src/migrate.js';
import { followPerformanceDates, purgeExpired } from '../src/purge.js';
import { runPurge } from '../src/purge-job.js';
import { STORED_TABLES } from '../src/tables.js';
import { invGroupId, localSchemaSource, startInvIngest } from '../src/worker.js';
import { CH_PASSWORD, CH_USER, startClickHouse, type ClickHouseContainer } from './clickhouse.js';

const SVC = fileURLToPath(new URL('..', import.meta.url));
const EVENT_ID = '11111111-1111-7111-8111-111111111111';
const JOURNEY = '22222222-2222-7222-8222-222222222222';
const T0 = Date.parse('2026-12-01T09:00:00.000Z');
const iso = (n: number) => new Date(T0 + n).toISOString();
// 적재 시각과 공연일은 실제 시각에서 만든다. 진행 표의 TTL(ingested_at + 30일)과 표 넷의 TTL(retain_until + 30일)이 시험 도중 행을 지우지 않게 한다.
// 요청·사건의 업무 시각(T0)은 TTL에 쓰이지 않아 고정해도 된다.
const EVENT_DATE = new Date().toISOString().slice(0, 10);

const TOPICS: Record<string, number> = {
  'investigation.requests': 1,
  'telemetry.queue': 1,
  'telemetry.purchase': 1,
  'telemetry.behavior': 1,
  'telemetry.trust-verdicts': 1,
  'trade.purchase-sessions': 1,
  'trade.seats': 1,
  'trade.orders': 1,
  'trade.payments': 1,
  'trade.tickets': 1,
};

const types = new Map<string, avsc.Type>();
const typeOf = (full: string) => {
  let t = types.get(full);
  if (!t) types.set(full, (t = avsc.Type.forSchema(avroSchemas[full] as avsc.Schema)));
  return t;
};
/** 스키마 칸을 모두 채운다. 시험이 준 값이 없으면 Avro 형에 맞는 빈 값(null·0·'')을 넣는다 */
function fill(fields: { name: string; type: unknown }[], v: Record<string, unknown>): Record<string, unknown> {
  const blank = (t: unknown): unknown => {
    if (Array.isArray(t)) return t.includes('null') ? null : blank(t[0]);
    if (typeof t === 'string') return { string: '', long: 0, int: 0, boolean: false, double: 0 }[t] ?? null;
    const o = t as { type: string; symbols?: string[]; logicalType?: string; fields?: { name: string; type: unknown }[] };
    if (o.type === 'enum') return o.symbols!.find((s) => s !== 'UNRECOGNIZED');
    if (o.type === 'array') return [];
    if (o.type === 'record') return fill(o.fields!, {});
    if (o.logicalType === 'uuid') return randomUUID();
    return blank(o.type);
  };
  return Object.fromEntries(fields.map((f) => [f.name, f.name in v ? v[f.name] : blank(f.type)]));
}
/** 계약의 고정 스키마 ID로 Confluent 형식 바이트를 만든다(레지스트리 없이 읽는 local·ci와 같다) */
const encode = (topic: string, full: string, v: Record<string, unknown>) => {
  const id = localSchemaIds[`${topic}-${full}`];
  if (!id) throw new Error(`고정 ID 없음 ${topic}-${full}`);
  const fields = (avroSchemas[full] as { fields: { name: string; type: unknown }[] }).fields;
  return encodeConfluent(id, typeOf(full).toBuffer(fill(fields, v)));
};

let kafka: KafkaContainer;
let ch: ClickHouseContainer;
let producer: KafkaProducer;
let run: ReturnType<typeof startInvIngest>;

const n = async (sql: string) => Number((await ch.rows<{ c: string }>(sql))[0]!.c);
/** 토픽마다 보낸 건수(파티션이 하나라 다 읽은 뒤의 커밋 위치와 같다) */
const sent = new Map<string, number>();
const send = async (topic: string, values: Buffer[]) => {
  sent.set(topic, (sent.get(topic) ?? 0) + values.length);
  for (let i = 0; i < values.length; i += 100) await producer.send({ topic, messages: values.slice(i, i + 100).map((value) => ({ key: null, value })) });
};
/** 조건이 참이 될 때까지 300ms 간격으로 다시 본다. ms를 넘으면 기다리던 대상 이름과 함께 던진다 */
const waitFor = async (cond: () => Promise<boolean>, what: string, ms = 90_000) => {
  const end = Date.now() + ms;
  while (!(await cond().catch(() => false))) {
    if (Date.now() > end) throw new Error(`${what}이(가) ${ms}ms 안에 오지 않았다`);
    await new Promise((r) => setTimeout(r, 300));
  }
};

beforeAll(async () => {
  kafka = await startKafka();
  ch = await startClickHouse();
  for (const [topic, partitions] of Object.entries(TOPICS)) await kafka.createTopic(topic, partitions);
  producer = createKafkaProducer({ brokers: kafka.brokers, clientId: 'f0410-producer', kind: 'default' });
  await producer.connect();
  const http = new ClickHouseHttp({ baseUrl: ch.url, user: CH_USER, password: CH_PASSWORD });
  await migrateInv((sql) => http.exec(sql), fileURLToPath(new URL('../../../data/clickhouse/inv', import.meta.url)), 'single');
  run = startInvIngest({
    env: 'ci',
    pod: 'inv-ingest-it',
    tradeBrokers: kafka.brokers,
    telemetryBrokers: kafka.brokers,
    schemas: localSchemaSource(),
    clickhouse: http,
    eventDates: new Map([[EVENT_ID, EVENT_DATE]]),
    asnTable: { version: 1, hosting: [16509], proxy: [9009] },
    clock: () => Date.now(),
  });
  await run.started;
}, 300_000);

afterAll(async () => {
  await run?.stop().catch(() => {});
  await producer?.disconnect().catch(() => {});
  kafka?.stop();
  ch?.stop();
});

test('ST-T21 ⑩ 실제 Kafka·ClickHouse에서 한 여정과 다시 보낸 묶음이 표 넷에 남는다', async () => {
  const events: [string, string, Record<string, unknown>][] = [
    ['telemetry.queue', 'peaket.telemetry.QueueEntryRecord', { eventId: EVENT_ID, queueEntryId: 'q-1', journeyId: JOURNEY, pid: 'pid-1', entryMode: 'LOBBY', enteredAt: T0, admittedAt: T0 + 3_000, admissionJti: 'jti-1', verifyRoute: 'DIRECT', eventKey: '33333333-3333-7333-8333-333333333331' }],
    ['telemetry.purchase', 'peaket.telemetry.HoldAttempt', { eventId: EVENT_ID, purchaseSessionId: 'ps-1', journeyId: JOURNEY, mode: 'PICK', tierId: 'tier-1', sectionId: 'sec-1', seatIds: ['seat-1', 'seat-2'], result: 'HELD', heldAt: T0 + 5_000, retryNo: 0, latencyMs: 12, occurredAt: T0 + 5_000, eventKey: '33333333-3333-7333-8333-333333333332' }],
    ['trade.seats', 'peaket.trade.SeatEvent', { eventId: EVENT_ID, seatId: 'seat-1', tierId: 'tier-1', sectionId: 'sec-1', type: 'RELEASED', purchaseSessionId: 'ps-1', accountId: 'acct-1', occurredAt: T0 + 7_000, eventKey: '33333333-3333-7333-8333-333333333333' }],
    ['trade.payments', 'peaket.trade.PaymentEvent', { eventId: EVENT_ID, orderId: 'order-1', pg: 'TOSS', type: 'APPROVED', amount: 100_000, paymentMethodRef: 'k1.pay-abc', cardBin: '433028', result: 'APPROVED', attemptNo: 1, latencyMs: 80, occurredAt: T0 + 9_000, eventSeq: 1, eventKey: '33333333-3333-7333-8333-333333333334' }],
    ['trade.orders', 'peaket.trade.OrderEvent', { eventId: EVENT_ID, orderId: 'order-1', accountId: 'acct-1', type: 'CREATED', amount: 200_000, seatIds: ['seat-1', 'seat-2'], purchaseSessionId: 'ps-1', journeyId: JOURNEY, contactRef: 'k1.contact-xyz', occurredAt: T0 + 10_000, eventKey: '33333333-3333-7333-8333-333333333335' }],
    ['trade.orders', 'peaket.trade.OrderEvent', { eventId: EVENT_ID, orderId: 'order-1', accountId: 'acct-1', type: 'CONFIRMED', amount: 200_000, seatIds: ['seat-1', 'seat-2'], purchaseSessionId: 'ps-1', journeyId: JOURNEY, contactRef: 'k1.contact-xyz', occurredAt: T0 + 11_000, eventKey: '33333333-3333-7333-8333-333333333339' }],
    ['trade.tickets', 'peaket.trade.TicketEvent', { ticketId: 'ticket-1', eventId: EVENT_ID, orderId: 'order-1', accountId: 'acct-1', type: 'TRANSFER_ACCEPTED', occurredAt: T0 + 12_000, eventKey: '33333333-3333-7333-8333-333333333336' }],
    ['telemetry.behavior', 'peaket.telemetry.BehaviorSignal', { pid: 'pid-1', deviceRef: 'k1.device-abc', eventId: EVENT_ID, journeyId: JOURNEY, screen: 'SEAT', netClass: 'OTHER', asn: 64500, features: { v: 1, windowMs: 1000, pointerMoves: 12, pointerEntropy: 1.5 }, ts: T0 + 13_000, eventKey: '33333333-3333-7333-8333-333333333337' }],
    ['telemetry.trust-verdicts', 'peaket.telemetry.TrustVerdict', { eventId: EVENT_ID, queueEntryId: 'q-1', pid: 'pid-1', journeyId: JOURNEY, deviceRef: 'k1.device-abc', category: 'PASS', action: 'ALLOW', source: 'REALTIME', occurredAt: T0 + 14_000, eventKey: '33333333-3333-7333-8333-333333333338' }],
  ];
  // 같은 사건을 두 번 보낸다(적어도 한 번 전달)
  for (const [topic, full, value] of events) {
    const bytes = encode(topic, full, value);
    await send(topic, [bytes, bytes]);
  }
  await send('investigation.requests', [
    Buffer.from(JSON.stringify({ ts: iso(0), requestId: 'req-1', gateway: 'GW_QUEUE', routeKind: 'QUEUE_ENTRY', status: 200, ip: '203.0.113.7', eventId: EVENT_ID, accountId: 'acct-1', pid: 'pid-1', asn: 16509 })),
    Buffer.from(JSON.stringify({ ts: iso(0), requestId: 'req-1', gateway: 'GW_QUEUE', routeKind: 'QUEUE_ENTRY', status: 200, ip: '203.0.113.7', eventId: EVENT_ID, accountId: 'acct-1', pid: 'pid-1', asn: 16509 })),
  ]);

  await waitFor(async () => (await n(`SELECT count() c FROM inv.inv_step FINAL WHERE event_id = '${EVENT_ID}'`)) >= 8, 'inv_step 8단계');
  await waitFor(async () => (await n(`SELECT count() c FROM inv.inv_request FINAL WHERE event_id = '${EVENT_ID}'`)) >= 1, 'inv_request 1건');
  const steps = await ch.rows<{ step: string }>(`SELECT step FROM inv.inv_step FINAL WHERE event_id = '${EVENT_ID}' ORDER BY ts`);
  expect(steps.map((s) => s.step)).toEqual(['QUEUE_ENTER', 'ADMIT', 'HOLD_TRY', 'HOLD_END', 'PAY_TRY', 'ORDER', 'SALE', 'TRANSFER']);
  expect(await n(`SELECT count() c FROM inv.inv_step FINAL WHERE event_id = '${EVENT_ID}'`)).toBe(8);
  expect(await n(`SELECT count() c FROM inv.inv_request FINAL WHERE event_id = '${EVENT_ID}'`)).toBe(1);
  const req = (await ch.rows<Record<string, unknown>>(`SELECT request_id, journey_id, pid, ip, net_class FROM inv.inv_request FINAL WHERE event_id = '${EVENT_ID}'`))[0]!;
  expect(req).toMatchObject({ request_id: 'req-1', journey_id: '', pid: 'pid-1', ip: '::ffff:203.0.113.7', net_class: 'HOSTING' });
  expect(await n(`SELECT count() c FROM inv.inv_behavior FINAL WHERE event_id = '${EVENT_ID}'`)).toBe(1);
  const kinds = await ch.rows<{ kind: string }>(`SELECT kind FROM inv.inv_link FINAL WHERE event_id = '${EVENT_ID}' ORDER BY kind`);
  expect(new Set(kinds.map((k) => k.kind))).toEqual(new Set(['ACCOUNT', 'CONTACT', 'DEVICE', 'PID']));
  expect(await n(`SELECT count() c FROM inv.inv_ingest_progress`)).toBeGreaterThanOrEqual(9);
  // 적재 진행은 회차·토픽 단위 행을 함께 쓴다(F-04-11 ingestProgressAt)
  expect(await n(`SELECT count() c FROM inv.inv_ingest_progress FINAL WHERE event_id = '${EVENT_ID}'`)).toBeGreaterThan(0);
  // 홀드 행에 좌석·잡은 시각, 결제 행에 결제 수단 연결값·BIN
  const rows = await ch.rows<Record<string, unknown>>(`SELECT step, seat_ids, held_at, payment_method_ref, card_bin FROM inv.inv_step FINAL WHERE event_id = '${EVENT_ID}'`);
  expect(rows.find((r) => r.step === 'HOLD_TRY')).toMatchObject({ seat_ids: ['seat-1', 'seat-2'], held_at: '2026-12-01T09:00:05.000Z' });
  expect(rows.find((r) => r.step === 'PAY_TRY')).toMatchObject({ payment_method_ref: 'k1.pay-abc', card_bin: '433028' });
}, 120_000);

test('ST-T24 ⑤ 실제 ClickHouse에서 지난 회차 파티션이 지워지고 날짜가 바뀐 회차는 남는다 [ASVS v5.0.0-14.2.7]', async () => {
  const oldId = 'aaaaaaaa-aaaa-7aaa-8aaa-aaaaaaaaaaaa';
  const movedId = 'bbbbbbbb-bbbb-7bbb-8bbb-bbbbbbbbbbbb';
  // TTL(retain_until + 30일)이 백그라운드 병합에서 먼저 지우지 않도록 보존 끝을 실제 시계 기준으로 만든다.
  // 고정 날짜를 쓰면 그 날짜의 TTL이 지난 뒤 이 시험이 시간에 따라 실패한다(2026-12-02 재현).
  const purgeNow = Date.now();
  const oldRetain = new Date(purgeNow - 86_400_000).toISOString();
  const movedRetain = new Date(purgeNow + 40 * 86_400_000).toISOString();
  // JSONEachRow로 두 회차를 넣는다. 표의 칸을 모두 채운다
  for (const [eventId, retain] of [
    [oldId, oldRetain],
    [movedId, movedRetain],
  ] as const) {
    await ch.query(
      `INSERT INTO inv.inv_request (ts, ingested_at, request_id, event_id, gateway, route_kind, status, ip, asn, net_class, ja4, edge_bot_labels, device_ref, pid, account_id, journey_id, retain_until, ingest_rank) SETTINGS date_time_input_format = 'best_effort' FORMAT JSONEachRow\n` +
        JSON.stringify({ ts: iso(0), ingested_at: iso(0), request_id: `r-${eventId}`, event_id: eventId, gateway: 'GW_QUEUE', route_kind: 'QUEUE_ENTRY', status: 200, ip: '::ffff:203.0.113.9', asn: 1, net_class: 'OTHER', ja4: '', edge_bot_labels: [], device_ref: '', pid: 'pid-9', account_id: 'acct-9', journey_id: '', retain_until: retain, ingest_rank: '1' }) +
        '\n',
    );
  }
  const logs: unknown[] = [];
  const dropped = await purgeExpired({ clickhouse: { rows: (sql, p) => ch.rows(sql, p), exec: (sql, p) => ch.query(sql, p).then(() => undefined) }, now: purgeNow, log: (l) => logs.push(l) });
  expect(dropped.map((d) => d.eventId)).toContain(oldId);
  expect(dropped.find((d) => d.eventId === oldId)).toMatchObject({
    result: 'DROPPED',
    tables: [
      { table: 'inv.inv_request', rows: 1, result: 'DROPPED' },
      { table: 'inv.inv_step', rows: 0, result: 'DROPPED' },
      { table: 'inv.inv_behavior', rows: 0, result: 'DROPPED' },
      { table: 'inv.inv_link', rows: 0, result: 'DROPPED' },
      { table: 'inv.inv_request_reduced', rows: 0, result: 'DROPPED' },
    ],
  });
  expect(dropped.find((d) => d.eventId === movedId)).toBeUndefined();
  expect(await n(`SELECT count() c FROM inv.inv_request FINAL WHERE event_id = '${oldId}'`)).toBe(0);
  expect(await n(`SELECT count() c FROM inv.inv_request FINAL WHERE event_id = '${movedId}'`)).toBe(1);
  // 표마다 사건 줄이 남는다(지난 회차 4줄)
  expect(logs.length).toBeGreaterThanOrEqual(4);
  const partition = await ch.rows<{ partition: string }>(`SELECT partition FROM system.parts WHERE database = 'inv' AND table = 'inv_request' AND active AND partition = '${oldId}'`);
  expect(partition).toHaveLength(0);
}, 120_000);

const retainUntil = async (admin: ClickHouseHttp, eventId: string) =>
  new Date(Number((await admin.rows<{ ms: string }>(`SELECT toUnixTimestamp64Milli(max(retain_until)) ms FROM inv.inv_request WHERE event_id = '${eventId}'`))[0]!.ms)).toISOString();

test('ST-T24 ⑧ 실제 ClickHouse에서 사용자 권한이 최소 권한이다', async () => {
  const admin = new ClickHouseHttp({ baseUrl: ch.url, user: CH_USER, password: CH_PASSWORD });
  // 비밀번호 자리표시자를 채워 사용자·프로필·권한을 만든다
  await migrateInv((sql) => admin.exec(sql), fileURLToPath(new URL('../../../data/clickhouse/inv', import.meta.url)), 'single', {
    inv_ingest_password: 'Ingest-Pa55word',
    inv_reader_password: 'Reader-Pa55word',
    inv_reducer_password: 'Reducer-Pa55word',
    inv_purger_password: 'Purger-Pa55word',
  });
  const ingest = new ClickHouseHttp({ baseUrl: ch.url, user: 'inv_ingest', password: 'Ingest-Pa55word' });
  const reader = new ClickHouseHttp({ baseUrl: ch.url, user: 'inv_reader', password: 'Reader-Pa55word' });
  const purger = new ClickHouseHttp({ baseUrl: ch.url, user: 'inv_purger', password: 'Purger-Pa55word' });

  // inv_ingest: 넣기만. 읽기는 거절된다
  await ingest.exec(
    `INSERT INTO inv.inv_ingest_progress (topic, partition, offset, ingested_at) SETTINGS date_time_input_format = 'best_effort' FORMAT JSONEachRow\n` +
      `${JSON.stringify({ topic: 'diag', partition: 0, offset: '1', ingested_at: '2026-12-01T09:00:00.000Z' })}\n`,
  );
  await expect(ingest.exec('SELECT count() FROM inv.inv_request')).rejects.toThrow(/Not enough privileges|ACCESS_DENIED/);

  // inv_reader: 읽기만. 넣기는 거절되고 프로필이 읽기 전용이다
  expect(Number((await reader.rows<{ c: string }>('SELECT count() c FROM inv.inv_ingest_progress'))[0]!.c)).toBeGreaterThanOrEqual(0);
  await expect(
    reader.exec(
      `INSERT INTO inv.inv_ingest_progress (topic, partition, offset, ingested_at) SETTINGS date_time_input_format = 'best_effort' FORMAT JSONEachRow\n` +
        `${JSON.stringify({ topic: 'diag', partition: 0, offset: '2', ingested_at: '2026-12-01T09:00:00.000Z' })}\n`,
    ),
  ).rejects.toThrow(/Not enough privileges|ACCESS_DENIED|readonly/);

  // inv_purger: 회차 ID와 기한 두 칸 읽기, 회차 파티션 지우기만. 다른 칸은 거절된다
  for (const column of ['ip', 'account_id', '*']) await expect(purger.exec(`SELECT ${column} FROM inv.inv_request`), column).rejects.toThrow(/Not enough privileges|ACCESS_DENIED/);
  await expect(purger.exec("INSERT INTO inv.inv_ingest_progress (topic) VALUES ('x')")).rejects.toThrow(/Not enough privileges|ACCESS_DENIED/);
  const dropId = 'cccccccc-cccc-7ccc-8ccc-cccccccccccc';
  await admin.exec(
    `INSERT INTO inv.inv_request (ts, ingested_at, request_id, event_id, gateway, route_kind, status, ip, asn, net_class, ja4, edge_bot_labels, device_ref, pid, account_id, journey_id, retain_until, ingest_rank) SETTINGS date_time_input_format = 'best_effort' FORMAT JSONEachRow\n` +
      `${JSON.stringify({ ts: iso(0), ingested_at: iso(0), request_id: 'r-drop', event_id: dropId, gateway: 'GW_QUEUE', route_kind: 'QUEUE_ENTRY', status: 200, ip: '::ffff:203.0.113.9', asn: 1, net_class: 'OTHER', ja4: '', edge_bot_labels: [], device_ref: '', pid: 'pid-9', account_id: 'acct-9', journey_id: '', retain_until: new Date(Date.now() + 365 * 86_400_000).toISOString(), ingest_rank: '1' })}\n`,
  );
  // 운영과 같은 자격으로 파기 작업 전체를 돈다: 찾기 → 지우기 → 다시 보기
  const later = Date.parse(await retainUntil(admin, dropId)) + 1;
  const count = () => n(`SELECT count() c FROM inv.inv_request FINAL WHERE event_id = '${dropId}'`);
  await runPurge({ clickhouse: purger, mode: 'all-30-days', now: () => later - 1, log: () => undefined });
  expect(await count()).toBe(1);
  // 연기된 회차는 같은 자격으로 기한을 고쳐 남긴다(ADR-0627). 다시 앞당기면 그 기한에 지운다
  const dayOf = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const other = async (id: string, date: string) => (id === dropId ? date : null);
  const postponed = await runPurge({ clickhouse: purger, mode: 'all-30-days', dateOf: (id) => other(id, dayOf(later)), now: () => later, log: () => undefined });
  expect(postponed).toMatchObject({ moved: 1, undated: 0 });
  expect(await count()).toBe(1);
  const done = await runPurge({ clickhouse: purger, mode: 'all-30-days', dateOf: (id) => other(id, dayOf(later - 60 * 86_400_000)), now: () => later, log: () => undefined });
  expect(done).toMatchObject({ failed: 0, left: 0 });
  expect(done.events).toBeGreaterThan(0);
  expect(await count()).toBe(0);
  // 다른 데이터베이스에는 권한이 없다
  await admin.exec('CREATE DATABASE IF NOT EXISTS it_other');
  await admin.exec('CREATE TABLE IF NOT EXISTS it_other.t (x UInt8) ENGINE = Memory');
  await expect(purger.exec('SELECT count() FROM it_other.t')).rejects.toThrow(/Not enough privileges|ACCESS_DENIED/);
}, 120_000);

test('ST-T24 ⑳ 공연 날짜가 바뀌어 기한을 고치면 ClickHouse가 저절로 지우는 때도 다섯 표 모두 새 기한을 따른다', async () => {
  const [postponed, advanced] = [randomUUID(), randomUUID()];
  const now = Date.now();
  const daysFrom = (days: number) => new Date(now + days * 86_400_000).toISOString();
  for (const table of STORED_TABLES)
    for (const eventId of [postponed, advanced])
      await ch.query(`INSERT INTO ${table} (event_id, retain_until) SETTINGS date_time_input_format = 'best_effort' FORMAT JSONEachRow\n${JSON.stringify({ event_id: eventId, retain_until: daysFrom(10) })}\n`);
  // 앞당긴 회차는 1년 두는 표까지 기한이 지나도록 400일 전 공연으로 고친다
  const dates: Record<string, string> = { [postponed]: daysFrom(60).slice(0, 10), [advanced]: daysFrom(-400).slice(0, 10) };
  const moved = await followPerformanceDates({ clickhouse: { rows: (sql, p) => ch.rows(sql, p), exec: (sql) => ch.query(`${sql} SETTINGS mutations_sync = 2`) }, dateOf: async (id) => dates[id] ?? null, mode: 'split' });
  expect([...moved.moved].sort()).toEqual([postponed, advanced].sort());

  for (const table of STORED_TABLES) {
    // ClickHouse는 묶음에 적힌 이 시각으로 저절로 지울 때를 정한다. 새 공연일에서 원래 IP가 든 두 표는 30일, 나머지는 1년이고 거기에 30일이 더 붙는다
    const keptDays = ['inv.inv_request', 'inv.inv_behavior'].includes(table) ? 30 : 365;
    const parts = await ch.rows<{ day: string }>(`SELECT toString(toDate(delete_ttl_info_max)) AS day FROM system.parts WHERE concat(database, '.', table) = '${table}' AND partition = '${postponed}' AND active AND rows > 0`);
    expect(parts, table).toEqual([{ day: daysFrom(60 + keptDays + 30).slice(0, 10) }]);
    // 병합을 기다리지 않고 바로 시킨다
    for (const eventId of [postponed, advanced]) await ch.query(`OPTIMIZE TABLE ${table} PARTITION '${eventId}' FINAL`);
    expect(await ch.rows(`SELECT event_id FROM ${table} WHERE event_id IN ('${postponed}', '${advanced}')`), table).toEqual([{ event_id: postponed }]);
  }
}, 120_000);

test('[ASVS v5.0.0-1.5.2] ST-T21 ⑬-9 객체가 아닌 조사 요청이 섞여도 실제 Kafka에서 나머지가 실리고 파티션이 멈추지 않는다', async () => {
  const body = (requestId: string, over: Record<string, unknown> = {}) =>
    Buffer.from(JSON.stringify({ ts: iso(0), requestId, gateway: 'GW_QUEUE', routeKind: 'QUEUE_ENTRY', status: 200, ip: '203.0.113.7', eventId: EVENT_ID, pid: 'pid-body', ...over }));
  // 실행기는 쓰기가 성공한 묶음만 '끝 오프셋 + 1'로 커밋한다(§2.4). 파티션이 멈추면 커밋 위치가 더 나아가지 않는다
  const committedAll = async () => (await kafka.groupOffsets(invGroupId('ci'), 'investigation.requests')).get(0) === sent.get('investigation.requests');
  // 한 묶음에 섞이게 한 번에 보낸다. 모르는 칸이 든 요청도 실린다(⑬-2)
  const values = [body('req-body-1'), Buffer.from('null'), Buffer.from('[]'), Buffer.from('7'), Buffer.from('"abc"'), body('req-body-2', { extra: 'leak-value' })];
  await send('investigation.requests', values);
  await waitFor(committedAll, '조사 요청의 커밋 위치');
  // 다음 묶음도 이어서 실린다(파티션이 멈추지 않았다)
  await send('investigation.requests', [body('req-body-3')]);
  await waitFor(committedAll, '다음 조사 요청의 커밋 위치');
  const rows = await ch.rows<{ request_id: string }>(`SELECT request_id FROM inv.inv_request FINAL WHERE startsWith(request_id, 'req-body-') ORDER BY request_id`);
  expect(rows.map((r) => r.request_id)).toEqual(['req-body-1', 'req-body-2', 'req-body-3']);
}, 120_000);

// 적재 진행 표(docs/data.md '적재 진행 표', ADR-0464). 시각은 실제 시계에서 만들어 TTL(30일)이 시험 행을 지우지 않게 하고,
// 어제의 정해진 시각을 써서 날짜 파티션이 시험 도중 갈리지 않게 한다.
const DAY = 86_400_000;
const YESTERDAY_10 = Math.floor(Date.now() / DAY) * DAY - DAY + 10 * 3_600_000;
const insertProgress = (table: string, row: Record<string, unknown>) =>
  ch.query(`INSERT INTO ${table} SETTINGS date_time_input_format = 'best_effort' FORMAT JSONEachRow\n${JSON.stringify(row)}\n`);

test('ST-T21 ⑭-3 옛 표를 이전한 뒤 병합해도 가장 늦은 행이 남고 두 번 돌려도 같다', async () => {
  // 돌고 있는 작업자의 표를 건드리지 않게 데이터베이스 이름만 바꾼 사본에서 본다
  const stmts = migrationStatements(fileURLToPath(new URL('../../../data/clickhouse/inv', import.meta.url)), 'single').filter((s) => s.includes('inv.inv_ingest_progress'));
  const into = (db: string, s: string) => s.replaceAll('inv.inv_ingest_progress', `${db}.inv_ingest_progress`);
  await ch.query('CREATE DATABASE inv_old');
  await ch.query('CREATE DATABASE inv_new');
  // 2026-12-14 전의 0001이 만들던 표다. 병합 뒤 가장 이른 행이 남는다
  await ch.query(
    `CREATE TABLE inv_old.inv_ingest_progress (topic LowCardinality(String), partition UInt32, event_id String, offset UInt64, ingested_at DateTime64(3),
       ingest_rank UInt64 DEFAULT bitNot(toUInt64(toUnixTimestamp64Milli(ingested_at))))
     ENGINE = ReplacingMergeTree(ingest_rank) PARTITION BY toYYYYMMDD(ingested_at) ORDER BY (topic, partition, event_id)
     TTL toDateTime(ingested_at) + INTERVAL 30 DAY SETTINGS non_replicated_deduplication_window = 1000`,
  );
  const row = (offset: number, at: number, over: Record<string, unknown> = {}) => ({ topic: 'trade.orders', partition: 0, event_id: '', offset: String(offset), ingested_at: new Date(at).toISOString(), ...over });
  const read = async (final = '') =>
    (await ch.rows<{ o: string; at: string; r: string }>(
      `SELECT toString(offset) o, toString(toUnixTimestamp64Milli(ingested_at)) at, toString(toUnixTimestamp64Milli(read_to)) r FROM inv_old.inv_ingest_progress ${final} ORDER BY offset`,
    )).map((x) => [Number(x.o), Number(x.at), Number(x.r)]);
  // 옛 행 셋: 하나는 하루 앞 파티션, 둘은 새 행과 같은 날이다. 병합이 끼어들어도 결과가 같다
  await insertProgress('inv_old.inv_ingest_progress', row(1, YESTERDAY_10 - DAY));
  await insertProgress('inv_old.inv_ingest_progress', row(2, YESTERDAY_10));
  await insertProgress('inv_old.inv_ingest_progress', row(3, YESTERDAY_10 + 60_000));

  // 이전 실행기는 모든 파일을 매번 다시 돌린다
  for (const s of [...stmts, ...stmts]) await ch.query(into('inv_old', s));
  const old = await read();
  expect(old.map((r) => r[0])).toContain(1);
  expect(old.map((r) => r[2])).toEqual(old.map(() => 0));

  const last = YESTERDAY_10 + 180_000;
  await insertProgress('inv_old.inv_ingest_progress', row(4, YESTERDAY_10 + 120_000, { read_to: new Date(YESTERDAY_10 + 1_000).toISOString() }));
  await insertProgress('inv_old.inv_ingest_progress', row(5, last, { read_to: new Date(YESTERDAY_10 + 2_000).toISOString() }));
  await ch.query('OPTIMIZE TABLE inv_old.inv_ingest_progress FINAL');
  expect(await read()).toEqual([
    [1, YESTERDAY_10 - DAY, 0],
    [5, last, YESTERDAY_10 + 2_000],
  ]);
  expect(await read('FINAL')).toEqual([[5, last, YESTERDAY_10 + 2_000]]);

  // 이미 있던 표와 0001이 새로 만든 표의 모양이 같다
  await ch.query(into('inv_new', stmts.find((s) => s.startsWith('CREATE TABLE'))!));
  const shape = async (db: string) => ({
    columns: await ch.rows(`SELECT name, type, default_kind, default_expression FROM system.columns WHERE database = '${db}' AND table = 'inv_ingest_progress' ORDER BY position`),
    table: await ch.rows(`SELECT engine_full FROM system.tables WHERE database = '${db}' AND name = 'inv_ingest_progress'`),
  });
  const fresh = await shape('inv_new');
  expect(fresh.columns.map((c) => c.name)).toEqual(['topic', 'partition', 'event_id', 'offset', 'ingested_at', 'read_to', 'ingest_rank']);
  expect(await shape('inv_old')).toEqual(fresh);
}, 120_000);

test('ST-T21 ⑭-4 적재 지연은 병합 전과 뒤가 같다', async () => {
  // 작업자는 파티션 0만 쓴다. 다른 번호를 써서 섞이지 않게 한다
  const at = [YESTERDAY_10, YESTERDAY_10 + 60_000, YESTERDAY_10 + 120_000];
  const stored = () => n(`SELECT count() c FROM inv.inv_ingest_progress WHERE topic = 'trade.orders' AND partition = 7`);
  const lag = async () => (await ch.rows<LagRow>(INGEST_LAG_SQL)).filter((r) => r.topic === 'trade.orders' && r.partition === '7').map((r) => Number(r.at_ms));
  await ch.query('SYSTEM STOP MERGES inv.inv_ingest_progress');
  try {
    for (const [i, ms] of at.entries()) {
      await insertProgress('inv.inv_ingest_progress', { topic: 'trade.orders', partition: 7, event_id: '', offset: String(i + 1), ingested_at: new Date(ms).toISOString() });
    }
    expect(await stored()).toBe(3);
    expect(await lag()).toEqual([at[2]]);
  } finally {
    await ch.query('SYSTEM START MERGES inv.inv_ingest_progress');
  }
  await ch.query('OPTIMIZE TABLE inv.inv_ingest_progress FINAL');
  expect(await stored()).toBe(1);
  expect(await lag()).toEqual([at[2]]);
}, 120_000);

test('ST-T21 ⑭-2 실제 Kafka 레코드의 시각이 진행 행의 read_to에 남는다', async () => {
  // 넣을 때 모르는 칸은 조용히 버린다(input_format_skip_unknown_fields). 표와 작업자의 칸 이름·꼴이 어긋나면 여기서만 드러난다
  const readAt = Math.floor(Date.now() / 1000) * 1000 - 7_200_000 + 123;
  const topic = 'telemetry.behavior';
  const value = encode(topic, 'peaket.telemetry.BehaviorSignal', { pid: 'pid-read-to', deviceRef: 'k1.device-read-to', eventId: EVENT_ID, journeyId: JOURNEY, screen: 'SEAT', netClass: 'OTHER', asn: 64500, features: { v: 1, windowMs: 1000, pointerMoves: 3, pointerEntropy: 0.5 }, ts: readAt, eventKey: '33333333-3333-7333-8333-333333333340' });
  await producer.send({ topic, messages: [{ key: null, value, timestamp: String(readAt) }] });
  sent.set(topic, (sent.get(topic) ?? 0) + 1);
  await waitFor(async () => (await kafka.groupOffsets(invGroupId('ci'), topic)).get(0) === sent.get(topic), '행동 신호의 커밋 위치');
  const rows = await ch.rows<{ event_id: string; r: string }>(
    `SELECT event_id, toString(toUnixTimestamp64Milli(read_to)) r FROM inv.inv_ingest_progress FINAL WHERE topic = '${topic}' AND partition = 0 AND event_id IN ('', '${EVENT_ID}') ORDER BY event_id`,
  );
  expect(rows.map((r) => [r.event_id, Number(r.r)])).toEqual([
    ['', readAt],
    [EVENT_ID, readAt],
  ]);
}, 120_000);

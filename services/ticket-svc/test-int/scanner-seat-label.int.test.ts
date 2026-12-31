// F-05-12 O-T2 ② 실제 PostgreSQL·gRPC 좌석 이름: 발권 요청의 seat_labels를 ticket.seat_label에 저장하고
// 스캐너 회차 목록·이상 표시가 coalesce(seat_label, seat_id)를 준다. 이름 없는 옛 행은 seatId로 물러난다.
// 정본: docs/features/offline-gate.md §9.1 '좌석 이름', docs/data.md ticket.seat_label, docs/api/proto ticket.proto IssueTicketsRequest.seat_labels,
//       openapi ScannerPackageTicket·GateFlag, docs/review/plans/F-05-12.md §3 결정 5.
import { randomUUID } from 'node:crypto';
import * as grpc from '@grpc/grpc-js';
import { createDatabase, fakeClock, type Database } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateTicket } from '../scripts/migrate.mjs';
import { startGrpcServer } from '../src/grpc-server.js';
import { DrizzleScannerGateStore } from '../src/modules/scanner/adapters/db/drizzle-scanner-gate-store.js';
import { DrizzleTicketStore } from '../src/modules/ticket/adapters/db/drizzle-ticket-store.js';
import { TicketService } from '../src/modules/ticket/application/ticket-service.js';
import { ticketPackage, ticketServiceHandlers } from '../src/modules/ticket/inbound/ticket.grpc.js';
import { startPostgres, type PostgresContainer } from './postgres.js';

const NOW = Date.parse('2026-11-26T03:00:00.000Z');
const EVENT = '0190f3a1-7c2e-7a00-8000-00000000f001';
const ACCOUNT = '0190f3a1-7c2e-7a00-8000-00000000f002';
const SEAT_A = '0190f3a1-7c2e-7a00-8000-00000000f003';
const SEAT_B = '0190f3a1-7c2e-7a00-8000-00000000f004';
const LABEL_A = 'R구역 12열 7번';

interface Client {
  IssueTickets(req: Record<string, unknown>, cb: (err: grpc.ServiceError | null, res: { tickets: { ticket_id: string; seat_id: string }[] }) => void): void;
  ListFraudTickets(req: { event_id: string; seat_labels: readonly string[] }, cb: (err: grpc.ServiceError | null, res: { tickets: FraudTicket[] }) => void): void;
}
interface FraudTicket {
  ticket_id: string;
  payer_account_id: string;
  holder_account_id: string;
  status: string;
  entry_recorded: boolean;
  seat_label: string;
}
let pg: PostgresContainer;
let database: Database;
let server: Awaited<ReturnType<typeof startGrpcServer>>;
let client: Client;
let gate: DrizzleScannerGateStore;

const call = <T>(fn: (cb: (err: grpc.ServiceError | null, res: T) => void) => void): Promise<T> => new Promise((res, rej) => fn((err, r) => (err ? rej(err) : res(r))));

beforeAll(async () => {
  pg = await startPostgres();
  await migrateTicket(pg.url);
  database = createDatabase({ url: pg.url, applicationName: 'ticket-svc-f0512-seat-int', max: 6 });
  gate = new DrizzleScannerGateStore(database);
  const ticket = new TicketService({ store: new DrizzleTicketStore({ database, changes: gate }), clock: fakeClock({ now: NOW }) });
  server = await startGrpcServer({
    host: '127.0.0.1',
    port: 0,
    services: [{ definition: ticketPackage().TicketService.service, handlers: ticketServiceHandlers({ ticket, nowMs: () => NOW }, () => undefined) }],
  });
  client = new (ticketPackage().TicketService)(`127.0.0.1:${server.port}`, grpc.credentials.createInsecure()) as unknown as Client;
}, 120_000);
afterAll(async () => {
  await server?.close().catch(() => {});
  await database?.close().catch(() => {});
  pg?.stop();
});

describe('O-T2 ② 실제 PostgreSQL 좌석 이름 스냅샷', () => {
  test('O-T2 ② IssueTickets의 seat_labels를 ticket.seat_label에 저장하고 package·flags가 그 이름을 주며, 없으면 seat_id로 물러난다', async () => {
    const orderA = randomUUID();
    const first = await call<{ tickets: { ticket_id: string; seat_id: string }[] }>((cb) =>
      client.IssueTickets({ order_id: orderA, event_id: EVENT, payer_account_id: ACCOUNT, seat_ids: [SEAT_A], seat_labels: [LABEL_A], booking_no: '2026101400123', issue_generation: 0 }, cb),
    );
    expect(first.tickets).toHaveLength(1);
    const ticketA = first.tickets[0]!.ticket_id;
    const rowA = await database.pool.query<{ seat_label: string | null; booking_no: string | null }>('select seat_label, booking_no from ticket where id = $1', [ticketA]);
    expect(rowA.rows[0]).toEqual({ seat_label: LABEL_A, booking_no: '2026101400123' });

    // 이름을 주지 않은 발권(옛 클라이언트·좌석맵 읽기 실패)은 NULL로 두고 읽을 때 seat_id로 물러난다
    const second = await call<{ tickets: { ticket_id: string; seat_id: string }[] }>((cb) =>
      client.IssueTickets({ order_id: randomUUID(), event_id: EVENT, payer_account_id: ACCOUNT, seat_ids: [SEAT_B], issue_generation: 0 }, cb),
    );
    const ticketB = second.tickets[0]!.ticket_id;
    const rowB = await database.pool.query<{ seat_label: string | null }>('select seat_label from ticket where id = $1', [ticketB]);
    expect(rowB.rows[0]!.seat_label).toBeNull();

    const pkg = await gate.package({ eventId: EVENT, nowMs: NOW });
    const labels = Object.fromEntries(pkg.tickets.map((t) => [t.ticketId, t.seatLabel]));
    expect(labels[ticketA]).toBe(LABEL_A);
    expect(labels[ticketB]).toBe(SEAT_B);

    // 이상 표시도 같은 이름을 준다(seat_id를 seatLabel 자리에 넣지 않는다, TR-10)
    const flagId = randomUUID();
    await database.pool.query(
      `insert into gate_flag (id, event_id, ticket_id, kind, awareness, status, created_at) values ($1, $2, $3, 'DUPLICATE', 'CONCURRENT', 'OPEN', $4)`,
      [flagId, EVENT, ticketA, new Date(NOW)],
    );
    const flags = await gate.listFlags({ eventId: EVENT, limit: 50 });
    expect(flags.items.find((f) => f.flagId === flagId)?.seatLabel).toBe(LABEL_A);
  });
});

describe('O-T3 실제 PostgreSQL 게이트 구역 복사(ADR-0524)', () => {
  test('O-T3 IssueTickets의 gate_zones가 ticket.gate_zone에 남고, 스캐너 회차 목록의 티켓과 구역 선택지로 나간다', async () => {
    const event = randomUUID();
    const [east, west, none] = [randomUUID(), randomUUID(), randomUUID()];
    const issued = await call<{ tickets: { ticket_id: string; seat_id: string }[] }>((cb) =>
      client.IssueTickets({ order_id: randomUUID(), event_id: event, payer_account_id: ACCOUNT, seat_ids: [west, none, east], gate_zones: ['서문', '', '동문'], issue_generation: 0 }, cb),
    );
    const seatOf = new Map(issued.tickets.map((x) => [x.ticket_id, x.seat_id]));
    const pkg = await gate.package({ eventId: event, nowMs: NOW });
    expect(Object.fromEntries(pkg.tickets.map((x) => [seatOf.get(x.ticketId), x.gateZone]))).toEqual({ [east]: '동문', [west]: '서문', [none]: '' });
    expect([...pkg.gateZones].sort()).toEqual(['동문', '서문']);
  });
});

describe('FX-T19 게시물이 말하는 좌석의 표 찾기(ListFraudTickets seat_labels, ADR-0619)', () => {
  const seated = async (eventId: string, label: string | null, o: { status?: string; holder?: string; paper?: boolean } = {}) => {
    const [ticketId, payer] = [randomUUID(), randomUUID()];
    await database.pool.query(
      `insert into ticket (id, account_id, payer_account_id, order_id, event_id, seat_id, seat_label, gate_zone, status, issue_generation, qr_payload, key_hash, created_at, paper)
       values ($1, $2, $3, $4, $5, $6, $7, '동문', $8, 0, 'qr', 'hash', now(), $9)`,
      [ticketId, o.paper ? null : (o.holder ?? payer), o.paper ? null : payer, randomUUID(), eventId, randomUUID(), label, o.status ?? 'ACTIVE', o.paper ?? false],
    );
    return { ticketId, payer };
  };
  const find = (eventId: string, labels: readonly string[]) => call<{ tickets: FraudTicket[] }>((cb) => client.ListFraudTickets({ event_id: eventId, seat_labels: labels }, cb)).then((r) => r.tickets);

  test('FX-T19 빈칸의 종류와 영문 대소문자가 달라도 같은 좌석의 표를 찾고, 다른 회차·다른 좌석·이름 없는 표·종이 표는 찾지 않는다', async () => {
    const [eventId, otherEvent, holder] = [randomUUID(), randomUUID(), randomUUID()];
    const plain = await seated(eventId, 'a구역 3열 14번', { holder });
    // 좌석 이름은 기획사가 적은 글이라 전각 빈칸이나 줄바꿈 없는 빈칸이 섞일 수 있다
    const odd = await seated(eventId, 'A\u3000구역\u00a03열\t14번', { status: 'REFUNDED' });
    await seated(eventId, 'A구역 3열 140번');
    await seated(eventId, null);
    await seated(eventId, 'A구역 3열 14번', { paper: true });
    await seated(otherEvent, 'A구역 3열 14번');

    const found = await find(eventId, ['A구역 3열 14번', 'B구역 1열 1번']);
    expect(new Map(found.map((t) => [t.ticket_id, [t.payer_account_id, t.holder_account_id, t.status, t.seat_label]]))).toEqual(
      new Map([
        [plain.ticketId, [plain.payer, holder, 'TICKET_STATUS_ACTIVE', 'a구역 3열 14번']],
        [odd.ticketId, [odd.payer, odd.payer, 'TICKET_STATUS_REFUNDED', 'A\u3000구역\u00a03열\t14번']],
      ]),
    );
  });

  test('FX-T19 표가 5만 장인 회차에서도 이름 스무 개를 ops-svc가 기다리는 5초 안에 찾는다', async () => {
    const eventId = randomUUID();
    await database.pool.query(
      `insert into ticket (id, account_id, payer_account_id, order_id, event_id, seat_id, seat_label, gate_zone, status, issue_generation, qr_payload, key_hash, created_at)
       select gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), gen_random_uuid(), $1, gen_random_uuid(), format('%s구역 %s열 %s번', chr(65 + n / 5000), n % 5000 / 100 + 1, n % 100 + 1), '동문', 'ACTIVE', 0, 'qr', 'hash', now()
         from generate_series(0, 49999) n`,
      [eventId],
    );
    const labels = Array.from({ length: 20 }, (_, n) => `J구역 50열 ${n + 81}번`);
    const startedAt = performance.now();
    const found = await find(eventId, labels);
    const elapsedMs = performance.now() - startedAt;
    console.log(`FX-T19 표 5만 장에서 좌석 이름 20개: ${Math.round(elapsedMs)}ms`);
    expect(found.map((t) => t.seat_label).sort()).toEqual([...labels].sort());
    expect(elapsedMs).toBeLessThan(5_000);
  });
});

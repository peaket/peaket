// ticket-svc GetOrderTransfers 실제 PostgreSQL·실제 gRPC 서버 시험(N-T47, ADR-0680, docs/features/notify.md §4.19).
// 부르는 쪽은 core-svc notify가 운영에서 쓰는 GrpcOrderTransfers다(서비스 사이 계약을 함께 본다).
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { createDatabase, fakeClock, type Database } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { migrateTicket } from '../scripts/migrate.mjs';
import { startGrpcServer } from '../src/grpc-server.js';
import { DrizzleTicketStore } from '../src/modules/ticket/adapters/db/drizzle-ticket-store.js';
import { TicketService } from '../src/modules/ticket/application/ticket-service.js';
import { ticketPackage, ticketServiceHandlers } from '../src/modules/ticket/inbound/ticket.grpc.js';
import { DrizzleOrderTransferReads, GetOrderTransfers } from '../src/modules/ticket/index.js';
import { GrpcOrderTransfers } from '../../core-svc/src/modules/notify/adapters/grpc-order-transfers.js';
import { startPostgres, type PostgresContainer } from './postgres.js';

const NOW = Date.parse('2026-12-30T03:00:00.000Z');

let pg: PostgresContainer;
let database: Database;
let service: TicketService;
let server: Awaited<ReturnType<typeof startGrpcServer>>;
let reader: GrpcOrderTransfers;

/** 결제자 한 사람이 산 세 좌석 */
async function order() {
  const orderId = randomUUID();
  const seatIds = [randomUUID(), randomUUID(), randomUUID()];
  const payerAccountId = randomUUID();
  // 발권은 좌석 차례를 지키지 않으므로 좌석마다의 표를 좌석 ID로 찾는다
  const { tickets } = await service.issue({ orderId, eventId: randomUUID(), payerAccountId, seatIds, issueGeneration: 0 });
  return { orderId, seatIds, payerAccountId, ticketIds: seatIds.map((seatId) => tickets.find((t) => t.seatId === seatId)!.ticketId) };
}
const give = (ticketId: string, accountId: string) => database.pool.query('update ticket set account_id = $2 where id = $1', [ticketId, accountId]);
const offer = (ticketId: string, from: string, status: string, reason: string | null) =>
  database.pool.query(
    `insert into transfer_offer (id, ticket_id, from_account_id, to_account_id, status, withdraw_reason, expires_at, created_at) values ($1, $2, $3, $4, $5, $6, $7, $7)`,
    [randomUUID(), ticketId, from, randomUUID(), status, reason, new Date(NOW)],
  );

beforeAll(async () => {
  pg = await startPostgres();
  database = createDatabase({ url: pg.url, applicationName: 'ticket-svc-order-transfers-int', max: 4 });
  await migrateTicket(pg.url);
  service = new TicketService({ store: new DrizzleTicketStore({ database }), clock: fakeClock({ now: NOW }) });
  const useCases = { ticket: service, orderTransfers: new GetOrderTransfers(new DrizzleOrderTransferReads(database)) };
  server = await startGrpcServer({ host: '127.0.0.1', port: 0, services: [{ definition: ticketPackage().TicketService.service, handlers: ticketServiceHandlers(useCases, () => undefined) }] });
  reader = new GrpcOrderTransfers(`127.0.0.1:${server.port}`);
});

afterAll(async () => {
  reader?.close();
  await server?.close();
  await database?.close();
  pg?.stop();
});

describe('GetOrderTransfers [PostgreSQL·gRPC]', () => {
  test('N-T47 ① 물은 좌석의 표를 양도받은 사람을 한 번씩만 주고, 이미 환급된 표의 보유자도 준다', async () => {
    const o = await order();
    expect(await reader.read({ orderId: o.orderId, seatIds: o.seatIds, change: 'CANCELLED' })).toEqual({ holderAccountIds: [], withdrawnOffers: 0 });
    const friend = randomUUID();
    const other = randomUUID();
    await give(o.ticketIds[0]!, friend);
    await give(o.ticketIds[1]!, friend);
    await give(o.ticketIds[2]!, other);
    // 알림보다 환급이 먼저 끝난 표
    await database.pool.query("update ticket set status = 'REFUNDED' where id = $1", [o.ticketIds[0]]);
    expect((await reader.read({ orderId: o.orderId, seatIds: o.seatIds, change: 'CANCELLED' })).holderAccountIds).toEqual([friend, other].sort());
    // 이번 취소의 대상이 아닌 좌석은 보지 않는다
    expect((await reader.read({ orderId: o.orderId, seatIds: [o.seatIds[2]!], change: 'CANCELLED' })).holderAccountIds).toEqual([other]);
  });

  test('N-T47 ② 무효가 되어 다시 발권한 옛 표의 보유자는 주지 않는다', async () => {
    const o = await order();
    await give(o.ticketIds[0]!, randomUUID());
    await database.pool.query("update ticket set status = 'VOIDED' where id = $1", [o.ticketIds[0]]);
    expect((await reader.read({ orderId: o.orderId, seatIds: o.seatIds, change: 'CANCELLED' })).holderAccountIds).toEqual([]);
  });

  test('N-T47 ③ 거둔 양도 요청은 이번 일로 거둔 것과 아직 열린 것만 센다', async () => {
    const o = await order();
    await offer(o.ticketIds[0]!, o.payerAccountId, 'WITHDRAWN', 'EVENT_CANCELLED');
    await offer(o.ticketIds[0]!, o.payerAccountId, 'WITHDRAWN', 'SENDER');
    await offer(o.ticketIds[1]!, o.payerAccountId, 'WITHDRAWN', 'EVENT_POSTPONED');
    await offer(o.ticketIds[2]!, o.payerAccountId, 'OFFERED', null);
    expect((await reader.read({ orderId: o.orderId, seatIds: o.seatIds, change: 'CANCELLED' })).withdrawnOffers).toBe(2);
    expect((await reader.read({ orderId: o.orderId, seatIds: o.seatIds, change: 'POSTPONED' })).withdrawnOffers).toBe(2);
  });

  test('N-T47 ④ 좌석이 없거나 ID 모양이 틀리면 INVALID_ARGUMENT다', async () => {
    await expect(reader.read({ orderId: randomUUID(), seatIds: [], change: 'CANCELLED' })).rejects.toThrow('INVALID_ARGUMENT');
    await expect(reader.read({ orderId: 'order-1', seatIds: [randomUUID()], change: 'CANCELLED' })).rejects.toThrow('INVALID_ARGUMENT');
  });
});

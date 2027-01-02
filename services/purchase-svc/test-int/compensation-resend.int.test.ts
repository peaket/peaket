// R-T47 ④ 송금을 쓸 수 없어 503을 받은 배상에 계좌를 다시 넣는 길(ADR-0652). 두 서비스를 실제 gRPC와 실제 PostgreSQL 둘로 잇는다.
// 받는 쪽은 payment-svc 원본의 처리기·쓰임새·저장소이고, 지급대행은 운영과 같은 가짜 어댑터를 환경 값만 바꿔 쓴다(송금 설정이 없는 서버 → 켠 서버로 다시 띄움).
// 미수금 쓰기만 기록하는 대역이다(실제 표는 payment-svc test-int/compensation-transfer.int.test.ts가 본다).
import { randomUUID } from 'node:crypto';
import * as grpc from '@grpc/grpc-js';
import { createDatabase, ensureOutboxPartitions, fakeClock, type Database } from '@peaket/platform';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { migratePayment } from '../../payment-svc/scripts/migrate.mjs';
import { CompensationTransfers, DrizzleCompensationTransfers, FakeCompensationTransfer, compensationTransferHandlers, compensationTransferPackage } from '../../payment-svc/src/modules/compensation/index.js';
import { migratePurchase } from '../scripts/migrate.mjs';
import { DrizzleOrderStore, eventOfOrder } from '../src/modules/booking/index.js';
import { GrpcCompensationTransfer } from '../src/modules/refund/adapters/grpc-compensation-transfer.js';
import { RefreshCompensationTransfers } from '../src/modules/refund/application/refresh-compensation-transfers.js';
import { DrizzleCompensations, HttpRefundFailureNotice, RequestCompensationAccount } from '../src/modules/refund/index.js';
import { type PostgresContainer, startPostgres } from './postgres.js';

const NOW = Date.parse('2027-01-02T03:00:00.000Z');
const clock = fakeClock({ now: NOW });
const PROMOTER = randomUUID();
const stages: PostgresContainer[] = [];
let purchase: Database;
let payment: Database;

beforeAll(async () => {
  stages.push(...(await Promise.all([startPostgres(), startPostgres()])));
  await migratePurchase(stages[0]!.url);
  await migratePayment(stages[1]!.url);
  purchase = createDatabase({ url: stages[0]!.url, max: 4, applicationName: 'compensation-resend-purchase' });
  payment = createDatabase({ url: stages[1]!.url, max: 4, applicationName: 'compensation-resend-payment' });
  await ensureOutboxPartitions(purchase, clock);
}, 240_000);

afterAll(async () => {
  await Promise.allSettled([purchase?.close(), payment?.close()]);
  for (const s of stages) s.stop();
});

/** payment-svc의 배상 송금 서버 하나. 환경 값이 송금을 쓸 수 있는지 정한다 */
async function paymentServer(env: Record<string, string>) {
  const receivables: { compensationId: string; amount: number }[] = [];
  const receivableId = randomUUID();
  const transfers = new CompensationTransfers(new FakeCompensationTransfer(env), new DrizzleCompensationTransfers({ database: payment, clock }), {
    recordCompensationAdvance: async ({ compensationId, amount }) => {
      receivables.push({ compensationId, amount });
      return { receivableId };
    },
  });
  const server = new grpc.Server();
  server.addService(compensationTransferPackage().CompensationTransferService.service, compensationTransferHandlers(transfers));
  const port = await new Promise<number>((resolve, reject) => server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (e, p) => (e ? reject(e) : resolve(p))));
  const client = new GrpcCompensationTransfer({ address: `127.0.0.1:${port}` });
  return {
    transfers,
    client,
    receivables,
    receivableId,
    close: () => {
      client.close();
      server.forceShutdown();
    },
  };
}

/** 계좌를 기다리는 배상 한 건(확정된 주문과 함께) */
async function pendingCompensation() {
  const [id, orderId, accountId, eventId] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const at = new Date(NOW - 3_600_000);
  await purchase.pool.query(
    `with o as (
       insert into purchase_order (id, account_id, event_id, status, amount, event_seq, idempotency_key, consent_version, seat_assignment, created_at, hold_id, purchase_session_id)
       values ($1, $2, $3, 'CONFIRMED', 66000, 1, $4, 'v1', 'PICK', $5, $6, $7))
     insert into order_event (order_id, seq, from_status, to_status, cause, actor, occurred_at) values ($1, 1, null, 'CONFIRMED', 'T1', 'test', $5)`,
    [orderId, accountId, eventId, `idem-${orderId}`, at, randomUUID(), randomUUID()],
  );
  await purchase.pool.query(
    `insert into compensation (id, event_cancellation_request_id, order_id, event_id, account_id, promoter_id, base_amount, amount, status, created_at, updated_at)
     values ($1, $2, $3, $4, $5, $6, 66000, 6600, 'ACCOUNT_PENDING', $7, $7)`,
    [id, randomUUID(), orderId, eventId, accountId, PROMOTER, at],
  );
  return { id, accountId };
}

test('R-T47 ④ 송금 설정이 없어 503을 받은 배상에 계좌를 다시 넣으면 접수되고, 지급이 끝나면 두 DB의 미수금 번호가 같다', async () => {
  const c = await pendingCompensation();
  const cases = { opened: 0, open: async () => void (cases.opened += 1) };
  const enter = (transfer: GrpcCompensationTransfer, accountNumber: string) =>
    new RequestCompensationAccount({ store: new DrizzleCompensations(purchase), transfer, promoters: { promoterOf: async () => PROMOTER }, notice: cases, nowMs: () => clock.now() }).run({
      accountId: c.accountId,
      compensationId: c.id,
      account: { bankCode: '88', accountNumber, holderName: '김배상' },
      reauthToken: undefined,
      idempotencyKey: randomUUID(),
    });
  const row = async () => (await purchase.pool.query('select status, account_last4, transfer_id, receivable_id from compensation where id = $1', [c.id])).rows[0] as Record<string, string | null>;

  const off = await paymentServer({});
  try {
    await expect(enter(off.client, '110111111111')).rejects.toMatchObject({ name: 'CompensationTransferUnavailable' });
    expect(await row()).toMatchObject({ status: 'ACCOUNT_PENDING', transfer_id: null });
  } finally {
    off.close();
  }

  const on = await paymentServer({ PEAKET_COMPENSATION_TRANSFER_MODE: 'fake' });
  try {
    await enter(on.client, '110222222222');
    expect(await row()).toMatchObject({ status: 'REQUESTED', account_last4: '2222' });

    await on.transfers.refreshRequested();
    const refresher = new RefreshCompensationTransfers({ store: new DrizzleCompensations(purchase, new DrizzleOrderStore({ clock })), transfer: on.client, cases, clock });
    expect(await refresher.run()).toMatchObject({ paid: 1 });
    expect(await row()).toMatchObject({ status: 'PAID', account_last4: '2222', receivable_id: on.receivableId });
    const paid = await payment.pool.query('select status, account_last4, receivable_id::text, amount::int from compensation_transfer where compensation_id = $1', [c.id]);
    expect(paid.rows).toEqual([{ status: 'PAID', account_last4: '2222', receivable_id: on.receivableId, amount: 6_600 }]);
    expect(on.receivables).toEqual([{ compensationId: c.id, amount: 6_600 }]);
    expect(cases.opened).toBe(0);
  } finally {
    on.close();
  }
}, 60_000);

test('ADR-0726 CS 건에 실을 회차는 그 주문에서 읽고, 없는 주문이거나 DB에 닿지 못하면 비운 채 건을 연다', async () => {
  await pendingCompensation();
  const [order] = (await purchase.pool.query('select id, event_id from purchase_order limit 1')).rows as { id: string; event_id: string }[];
  const bodies: Record<string, unknown>[] = [];
  const ops = {
    request: async ({ body }: { body?: unknown }) => {
      bodies.push(JSON.parse(String(body)) as Record<string, unknown>);
      return new Response(JSON.stringify({ accepted: true }), { status: 202 });
    },
  };
  const errors: unknown[] = [];
  const open = (database: Pick<Database, 'db'>, orderId: string) =>
    new HttpRefundFailureNotice(ops, 'tok', eventOfOrder(database, (e) => errors.push(e))).open({ cancellationId: randomUUID(), orderId, attempts: 3, lastError: 'DECLINED', nowMs: NOW });
  await open(purchase, order!.id);
  await open(purchase, randomUUID());
  const closed = createDatabase({ url: stages[0]!.url, max: 1, applicationName: 'compensation-resend-closed' });
  await closed.close();
  await open(closed, order!.id);
  expect(bodies.map((b) => b.eventId)).toEqual([order!.event_id, undefined, undefined]);
  expect(bodies.map((b) => b.kind)).toEqual(['REFUND_FAILED', 'REFUND_FAILED', 'REFUND_FAILED']);
  expect(errors).toHaveLength(1);
});

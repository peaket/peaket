// 표 여러 장 취소(ADR-0672): 차례·부분 실패·고정 취소 ID·시간 한도와, HTTP가 재인증 토큰을 한 번만 쓰는지 본다.
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import { createService, fakeClock, PROBLEM_TYPE_BASE } from '@peaket/platform';
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { MemoryPurchaseSessions } from '../src/modules/inventory/index.js';
import { CancelTickets, START_WINDOW_MS } from '../src/modules/refund/application/cancel-tickets.js';
import type { CancelTicketInput } from '../src/modules/refund/application/cancel-ticket.js';
import { type CancellationOrderView, type CancelTicketResult, type TicketCancelAnswer, WeekendBusinessCalendar } from '../src/modules/refund/index.js';

const NOW = Date.parse('2026-11-13T10:00:00+09:00');
const ACCOUNT = randomUUID();
const [A, B, C] = [randomUUID(), randomUUID(), randomUUID()] as [string, string, string];
const accepted = (cancellationId: string, refundAmount = 30_000): CancelTicketResult => ({ status: 'ACCEPTED', cancellationId, refundAmount, refundAfterEntryClose: false });

describe('여러 장 취소의 차례(ADR-0672)', () => {
  const run = async (answer: (i: CancelTicketInput) => Promise<CancelTicketResult>, tickets = [A, B, C], now = () => NOW) => {
    const calls: CancelTicketInput[] = [];
    const cancel = { execute: async (i: CancelTicketInput) => (calls.push(i), answer(i)) };
    const outcomes = await new CancelTickets({ cancel, now }).execute({ accountId: ACCOUNT, requestId: 'request-1', tickets: tickets.map((ticketId) => ({ ticketId, expectedRefundAmount: 30_000 })) });
    return { calls, outcomes };
  };

  test('FR-047 고른 차례대로 하나씩 취소하고, 앞의 취소가 끝나기 전에 다음을 시작하지 않는다', async () => {
    let running = 0;
    const { calls, outcomes } = await run(async (i) => {
      running += 1;
      expect(running).toBe(1);
      await new Promise((resolve) => setImmediate(resolve));
      running -= 1;
      return accepted(i.cancellationId);
    });
    expect(calls.map((c) => c.ticketId)).toEqual([A, B, C]);
    expect(calls[0]).toMatchObject({ accountId: ACCOUNT, reason: 'USER', expectedRefundAmount: 30_000 });
    expect(outcomes.map((o) => o.result.status)).toEqual(['ACCEPTED', 'ACCEPTED', 'ACCEPTED']);
  });

  test('FR-047 한 장이 거절되거나 오류로 멈춰도 나머지는 이어 간다', async () => {
    const { outcomes } = await run(async (i) => {
      if (i.ticketId === A) return { status: 'TRANSFER_PENDING' };
      if (i.ticketId === B) throw new Error('연결 끊김');
      return accepted(i.cancellationId);
    });
    expect(outcomes.map((o) => [o.ticketId, o.result.status])).toEqual([[A, 'TRANSFER_PENDING'], [B, 'FAILED'], [C, 'ACCEPTED']]);
  });

  test('FR-047 취소 ID는 요청 키와 표로 정해져, 같은 요청을 다시 보내도 같고 표마다 다르다', async () => {
    const idsOf = async () => (await run(async (i) => accepted(i.cancellationId))).calls.map((c) => c.cancellationId);
    const first = await idsOf();
    expect(await idsOf()).toEqual(first);
    expect(new Set(first).size).toBe(3);
  });

  test('FR-047 시간이 다 되면 남은 표를 시작하지 않는다', async () => {
    let now = NOW;
    const { calls, outcomes } = await run(
      async (i) => {
        now += START_WINDOW_MS;
        return accepted(i.cancellationId);
      },
      [A, B],
      () => now,
    );
    expect(calls).toHaveLength(1);
    expect(outcomes.map((o) => o.result.status)).toEqual(['ACCEPTED', 'NOT_ATTEMPTED']);
  });
});

describe('POST /v1/ticket-cancellations', () => {
  const SOMEONE_ELSES: string = randomUUID();
  const viewOf = (ticketId: string): CancellationOrderView => ({
    orderId: randomUUID(),
    eventId: randomUUID(),
    ticketId,
    seatId: randomUUID(),
    payerAccountId: ticketId === SOMEONE_ELSES ? randomUUID() : ACCOUNT,
    ticketPrice: 33_333,
    bookedAtMs: Date.parse('2026-11-01T10:00:00+09:00'),
    saleEndsAtMs: Date.parse('2026-11-19T19:00:00+09:00'),
    entryOpensAtMs: Date.parse('2026-11-20T18:00:00+09:00'),
    orderStatus: 'CONFIRMED',
  });
  const answers = new Map<string, TicketCancelAnswer>();
  const reauths: unknown[] = [];
  let created: string[] = [];
  let reauthPasses = true;
  const sessions = new MemoryPurchaseSessions();
  let svc: Awaited<ReturnType<typeof createService>>;

  beforeAll(async () => {
    svc = await createService({
      name: 'purchase-svc',
      module: AppModule.register({
        memory: true,
        sessions,
        refund: {
          orders: { findByTicket: async (id) => ([A, B, SOMEONE_ELSES].includes(id) ? viewOf(id) : undefined), findCancellation: async () => undefined },
          tickets: { cancel: async (q) => answers.get(q.ticketIds[0]!) ?? 'REFUND_NOW' },
          payments: { cancel: async () => 'CANCELLED' },
          writes: {
            create: async (q) => (created.push(q.ticketId), { status: 'CREATED' }),
            updateStatus: async () => undefined,
            scheduleRefundRetry: async () => undefined,
            markRefundFailed: async () => undefined,
            dueRefunds: async () => [],
          },
          calendar: new WeekendBusinessCalendar(),
          reauth: { verify: async (token, claims) => (reauths.push({ token, act: claims.act, op: claims.op }), reauthPasses) },
        },
      }),
      purchaseSessions: sessions,
      env: { PEAKET_ENV: 'ci' },
      clock: fakeClock({ now: NOW }),
      logDestination: new Writable({ write: (_chunk, _encoding, done) => done() }),
    });
  });
  beforeEach(() => {
    answers.clear();
    reauths.length = 0;
    created = [];
    reauthPasses = true;
  });
  afterAll(async () => {
    await svc?.close();
  });

  const post = async (body: unknown) => {
    const headers = { 'x-user-id': ACCOUNT, 'x-session-id': randomUUID(), 'x-user-aud': 'fan', 'x-user-scope': 'ticket:buy', 'content-type': 'application/json', 'idempotency-key': randomUUID(), 'x-reauth-token': 'one-token' };
    const r = await svc.http.inject({ method: 'POST', url: '/v1/ticket-cancellations', headers, payload: JSON.stringify(body) });
    return { status: r.statusCode, body: JSON.parse(r.payload) as { results?: Record<string, unknown>[]; type?: string } };
  };

  test('FR-047 [ASVS v5.0.0-8.2.2] 토큰 하나로 표마다 결과를 주고, 남의 표와 양도 요청 중인 표만 거절한다', async () => {
    answers.set(B, 'TRANSFER_PENDING');
    const r = await post({ tickets: [{ ticketId: A, expectedRefundAmount: 30_000 }, { ticketId: B }, { ticketId: SOMEONE_ELSES }, { ticketId: C }] });
    expect(r.status).toBe(202);
    expect(r.body.results).toEqual([
      { ticketId: A, cancellation: { cancellationId: expect.any(String), status: 'REFUNDED', refundAmount: 30_000 } },
      { ticketId: B, problem: 'transfer-pending' },
      { ticketId: SOMEONE_ELSES, problem: 'not-payer' },
      { ticketId: C, problem: 'not-found' },
    ]);
    expect(created).toEqual([A]);
    expect(reauths).toEqual([{ token: 'one-token', act: 'FAN_SENSITIVE', op: 'TICKET_CANCEL' }]);
  });

  test('FR-047 재인증이 거절되면 아무 표도 취소하지 않는다', async () => {
    reauthPasses = false;
    const r = await post({ tickets: [{ ticketId: A }, { ticketId: B }] });
    expect([r.status, r.body.type]).toEqual([403, `${PROBLEM_TYPE_BASE}reauth-required`]);
    expect(created).toEqual([]);
  });

  test('FR-047 환불 계좌가 있으면 높은 등급의 재인증을 요구한다', async () => {
    const refundAccount = { bankCode: '88', accountNumber: '110-123-456789', holderName: '홍길동' };
    expect((await post({ tickets: [{ ticketId: A }], refundAccount })).status).toBe(202);
    expect(reauths).toEqual([{ token: 'one-token', act: 'FAN_HIGH_RISK', op: 'TICKET_CANCEL_REFUND_ACCOUNT' }]);
  });

  test.each([
    ['빈 목록', { tickets: [] }],
    ['같은 표 두 번', { tickets: [{ ticketId: A }, { ticketId: A.toUpperCase() }] }],
    ['11장', { tickets: Array.from({ length: 11 }, () => ({ ticketId: randomUUID() })) }],
    ['틀린 계좌', { tickets: [{ ticketId: A }], refundAccount: { bankCode: '1', accountNumber: 'x', holderName: '' } }],
  ])('FR-047 %s은 토큰을 쓰지 않고 400으로 거절한다', async (_name, body) => {
    expect((await post(body)).status).toBe(400);
    expect(reauths).toEqual([]);
  });
});

// 공연예술통합전산망이 읽는 실제 원장 어댑터(R-T16 ⑰·⑱, F-07-16 G-1, ADR-0434 결정 3·7·8).
// payment는 대사 상태·금액·건수를, purchase는 표 수를 준다. 한쪽이 실패하거나 payment가 PENDING이면
// 그날은 보내지 않는다(PENDING). 두 응답의 회차 합집합을 만들고 없는 숫자는 0으로 채운다.
import { fakeClock, type Database } from '@peaket/platform';
import { describe, expect, test } from 'vitest';
import { assembleKopisWiring, GrpcReconciledLedger, type ReconciledLedgerClients } from '../src/modules/kopis/index.js';
import { coreMaintenanceTasks } from '../src/maintenance-tasks.js';

const E1 = '0193a5f0-0000-7000-8000-0000000000e1';
const E2 = '0193a5f0-0000-7000-8000-0000000000e2';
const E3 = '0193a5f0-0000-7000-8000-0000000000e3';

const paymentEvent = (eventId: string, approvedCount: number, approvedAmount: number, refundedCount = 0, refundedAmount = 0) => ({
  event_id: eventId,
  approved_count: approvedCount,
  approved_amount: approvedAmount,
  refunded_count: refundedCount,
  refunded_amount: refundedAmount,
});
const ticketEvent = (eventId: string, soldCount: number, refundedCount = 0) => ({
  event_id: eventId,
  sold_count: soldCount,
  refunded_count: refundedCount,
});

class FakeClients implements ReconciledLedgerClients {
  paymentState: { reconciled: boolean; events: unknown[] } = { reconciled: true, events: [] };
  purchaseState: { events: unknown[] } = { events: [] };
  paymentError: Error | undefined;
  purchaseError: Error | undefined;
  calls: string[] = [];
  paymentClosed = false;
  purchaseClosed = false;

  readonly payment = {
    getReconciledLedgerDay: async (req: { report_date: string }) => {
      this.calls.push(`payment:${req.report_date}`);
      if (this.paymentError) throw this.paymentError;
      return this.paymentState;
    },
    close: () => {
      this.paymentClosed = true;
    },
  };

  readonly purchase = {
    getDailyTicketCounts: async (req: { report_date: string }) => {
      this.calls.push(`purchase:${req.report_date}`);
      if (this.purchaseError) throw this.purchaseError;
      return this.purchaseState;
    },
    close: () => {
      this.purchaseClosed = true;
    },
  };
}

const ledgerOf = (clients: ReconciledLedgerClients, warns: object[] = []) =>
  new GrpcReconciledLedger({
    paymentAddress: 'payment-svc:50051',
    purchaseAddress: 'purchase-svc:50051',
    clients,
    log: { warn: (o) => void warns.push(o) },
  });

describe('R-T16 ⑰ 실제 원장 어댑터', () => {
  test('R-T16 ⑰ 두 응답의 회차 합집합을 만들고 없는 숫자는 0으로 채운다', async () => {
    const clients = new FakeClients();
    clients.paymentState = {
      reconciled: true,
      events: [paymentEvent(E2, 1, 10_000), paymentEvent(E1, 2, 30_000, 1, 5_000)],
    };
    clients.purchaseState = { events: [ticketEvent(E1, 4, 1), ticketEvent(E3, 2)] };

    expect(await ledgerOf(clients).day('2026-12-01')).toEqual({
      status: 'RECONCILED',
      events: [
        { eventId: E1, approvedCount: 2, ticketCount: 4, approvedAmount: 30_000, refundedCount: 1, refundedTicketCount: 1, refundedAmount: 5_000 },
        { eventId: E2, approvedCount: 1, ticketCount: 0, approvedAmount: 10_000, refundedCount: 0, refundedTicketCount: 0, refundedAmount: 0 },
        { eventId: E3, approvedCount: 0, ticketCount: 2, approvedAmount: 0, refundedCount: 0, refundedTicketCount: 0, refundedAmount: 0 },
      ],
    });
    expect(clients.calls).toEqual(['payment:2026-12-01', 'purchase:2026-12-01']);
  });

  test('RS-T17 ⑤ 초대권은 발행한 수와 거둔 수를 따로 싣고 유료 장수와 금액에는 더하지 않는다. 초대권만 있는 회차도 나온다', async () => {
    const clients = new FakeClients();
    clients.paymentState = { reconciled: true, events: [paymentEvent(E1, 1, 10_000)] };
    clients.purchaseState = { events: [{ ...ticketEvent(E1, 1), invitation_issued_count: 3, invitation_ended_count: 1 }, { ...ticketEvent(E2, 0), invitation_issued_count: 2 }] };
    const day = await ledgerOf(clients).day('2026-12-01');
    expect(day.status === 'RECONCILED' && day.events.map((e) => [e.eventId, e.ticketCount, e.approvedAmount, e.invitations])).toEqual([
      [E1, 1, 10_000, { issued: 3, ended: 1 }],
      [E2, 0, 0, { issued: 2, ended: 0 }],
    ]);
  });

  test('R-T16 ⑰ payment가 PENDING이면 purchase를 부르지 않고 PENDING이다', async () => {
    const clients = new FakeClients();
    clients.paymentState = { reconciled: false, events: [] };
    clients.purchaseState = { events: [ticketEvent(E1, 1)] };

    expect(await ledgerOf(clients).day('2026-12-01')).toEqual({ status: 'PENDING' });
    expect(clients.calls).toEqual(['payment:2026-12-01']);
  });

  test('R-T16 ⑰ purchase 호출이 실패하면 PENDING이고 개인정보 없는 경고 한 줄만 남긴다', async () => {
    const clients = new FakeClients();
    clients.paymentState = { reconciled: true, events: [paymentEvent(E1, 1, 10_000)] };
    clients.purchaseError = new Error('unavailable');
    const warns: object[] = [];

    expect(await ledgerOf(clients, warns).day('2026-12-01')).toEqual({ status: 'PENDING' });
    expect(clients.calls).toEqual(['payment:2026-12-01', 'purchase:2026-12-01']);
    expect(warns).toEqual([{ kind: 'kopis-ledger-unavailable', dependency: 'purchase-svc', code: 'UNKNOWN' }]);
    expect(JSON.stringify(warns)).not.toContain(E1);
    expect(JSON.stringify(warns)).not.toContain('10000');
  });

  test('R-T16 ⑰ payment 호출이 실패하면 PENDING이고 purchase를 부르지 않는다', async () => {
    const clients = new FakeClients();
    clients.paymentError = new Error('deadline');
    const warns: object[] = [];

    expect(await ledgerOf(clients, warns).day('2026-12-01')).toEqual({ status: 'PENDING' });
    expect(clients.calls).toEqual(['payment:2026-12-01']);
    expect(warns).toEqual([{ kind: 'kopis-ledger-unavailable', dependency: 'payment-svc', code: 'UNKNOWN' }]);
  });

  test('R-T16 ⑰ 응답에는 회차 ID와 숫자만 싣는다', async () => {
    const clients = new FakeClients();
    clients.paymentState = {
      reconciled: true,
      events: [{ ...paymentEvent(E1, 1, 10_000), account_id: 'should-not-be-used', buyer_phone: '010' }],
    };
    clients.purchaseState = { events: [{ ...ticketEvent(E1, 1), account_id: 'should-not-be-used' }] };

    const day = await ledgerOf(clients).day('2026-12-01');
    expect(JSON.stringify(day)).not.toContain('should-not-be-used');
    expect(JSON.stringify(day)).not.toContain('010');
  });

  test('R-T16 ⑰ close는 payment·purchase 두 클라이언트를 모두 닫는다', () => {
    const clients = new FakeClients();
    ledgerOf(clients).close();
    expect(clients.paymentClosed).toBe(true);
    expect(clients.purchaseClosed).toBe(true);
  });
});

describe('R-T16 ⑱ 실제 원장 어댑터 조립', () => {
  const baseEnv = {
    PEAKET_KOPIS_URL: 'http://kopis-simulator:8080',
    PEAKET_PAYMENT_GRPC_ADDR: 'payment-svc:50051',
    PEAKET_PURCHASE_GRPC_ADDR: 'purchase-svc:50051',
  } as NodeJS.ProcessEnv;
  const log = { warn: () => undefined };

  test.each(['PEAKET_KOPIS_URL', 'PEAKET_PAYMENT_GRPC_ADDR', 'PEAKET_PURCHASE_GRPC_ADDR'] as const)(
    'R-T16 ⑱ %s가 없으면 조립하지 않는다',
    (key) => {
      const env = { ...baseEnv };
      delete env[key];
      expect(assembleKopisWiring(env, { log })).toBeUndefined();
    },
  );

  test('R-T16 ⑱ 세 주소가 모두 있으면 ledger와 gateway를 만들고 close를 준다', () => {
    const clients = new FakeClients();
    const built = assembleKopisWiring(baseEnv, { log, clients });
    expect(built?.wiring.ledger).toBeInstanceOf(GrpcReconciledLedger);
    expect(typeof built?.wiring.gateway.send).toBe('function');
    built?.close();
    expect(clients.paymentClosed).toBe(true);
    expect(clients.purchaseClosed).toBe(true);
  });

  test('R-T16 ⑱ 연결이 없으면 kopis-report 일이 없고, 연결을 주면 그 일이 든다', () => {
    // type-escape: 조립만 보고 DB를 부르지 않는다(정비 일을 돌리지 않음). test/kopis-assembly.test.ts와 같은 꼴이다
    const fakeDb = { db: { execute: async () => ({ rows: [] }) }, transaction: async () => undefined } as unknown as Database;
    const clock = fakeClock({ now: Date.parse('2026-12-05T10:00:00+09:00') });
    const without = coreMaintenanceTasks(fakeDb, clock, { PEAKET_ENV: 'local' }).tasks.map((t) => t.name);
    expect(without).not.toContain('kopis-report');

    const built = assembleKopisWiring(baseEnv, { log, clients: new FakeClients() })!;
    const withKopis = coreMaintenanceTasks(fakeDb, clock, { PEAKET_ENV: 'local' }, { kopis: built.wiring }).tasks;
    expect(withKopis.filter((t) => t.name === 'kopis-report').map((t) => t.when)).toEqual(['daily']);
  });
});

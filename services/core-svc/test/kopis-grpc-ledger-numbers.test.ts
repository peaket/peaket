// TR-13: core 원장 어댑터가 잘못된 숫자 응답을 PENDING과 한 줄 경고로 닫는다(단위, 가짜 gRPC 클라이언트).
import { describe, expect, test } from 'vitest';
import { GrpcReconciledLedger, type ReconciledLedgerClients } from '../src/modules/kopis/index.js';

const E1 = '0193a5f0-0000-7000-8000-0000000000e1';
const paymentRow = (over: Record<string, unknown> = {}) => ({ event_id: E1, approved_count: '1', approved_amount: '100', refunded_count: '0', refunded_amount: '0', ...over });
const ticketRow = (over: Record<string, unknown> = {}) => ({ event_id: E1, sold_count: '1', refunded_count: '0', ...over });

const clientsOf = (paymentEvents: readonly unknown[], ticketEvents: readonly unknown[]): ReconciledLedgerClients => ({
  payment: { getReconciledLedgerDay: async () => ({ reconciled: true, events: [...paymentEvents] }), close: () => undefined },
  purchase: { getDailyTicketCounts: async () => ({ events: [...ticketEvents] }), close: () => undefined },
});
const dayOf = async (paymentEvents: readonly unknown[], ticketEvents: readonly unknown[]) => {
  const warns: object[] = [];
  const ledger = new GrpcReconciledLedger({
    paymentAddress: 'payment-svc:50051',
    purchaseAddress: 'purchase-svc:50051',
    clients: clientsOf(paymentEvents, ticketEvents),
    log: { warn: (o) => void warns.push(o) },
  });
  return { day: await ledger.day('2026-12-01'), warns };
};

describe('R-T16 ⑰ 원장 응답 숫자 범위가 틀리면 PENDING으로 닫는다', () => {
  test.each([
    ['payment approved_count=-1', [paymentRow({ approved_count: '-1' })], []],
    ['payment approved_amount=9007199254740992', [paymentRow({ approved_amount: '9007199254740992' })], []],
    ['ticket sold_count=-1', [paymentRow()], [ticketRow({ sold_count: '-1' })]],
    ['ticket refunded_count=9007199254740992', [paymentRow()], [ticketRow({ refunded_count: '9007199254740992' })]],
  ] as const)('R-T16 ⑰ %s이면 PENDING이고 응답 경고 한 줄이다', async (_label, paymentEvents, ticketEvents) => {
    const { day, warns } = await dayOf(paymentEvents, ticketEvents);
    expect(day).toEqual({ status: 'PENDING' });
    expect(warns).toEqual([{ kind: 'kopis-ledger-unavailable', dependency: 'response', code: 'UNKNOWN' }]);
  });
});

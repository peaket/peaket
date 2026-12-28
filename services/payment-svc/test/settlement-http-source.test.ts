// 상품 정산 원천 HTTP 클라이언트 시험(A2-01, F-07-5, docs/features/settlement.md, docs/data.md settlement_statement·statement_source). 가짜 core HTTP가 200을 주고 실제 정산서가 계산되는지, 그 주의 마지막 날만 query로 보내는지 본다(ADR-0538 결정 1).
import 'reflect-metadata';
import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { fakeClock } from '@peaket/platform';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { HttpProductSettlementSource, MemoryReauthVerifier, MemorySettlementStore, ManualPortonePayoutGateway, Settlements, UnavailableTossPayoutGateway } from '../src/modules/settlement/index.js';
import { noApprovals, noSaleSuspensions } from './settlement-support.js';

const NOW = new Date('2026-11-14T00:00:00.000Z');
const A = randomUUID();

describe('A2-01 상품 정산 원천 HTTP', () => {
  let server: Server;
  let baseUrl: string;
  const seen: string[] = [];

  beforeAll(async () => {
    server = createServer((req, res) => {
      seen.push(req.url ?? '');
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (url.pathname === '/internal/v1/shop/product-settlement-return-fees') {
        res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ fees: [{ refundId: randomUUID(), promoterId: A, pg: 'TOSS', pgStore: 'STANDARD', amount: 3_000 }] }));
        return;
      }
      if (url.pathname !== '/internal/v1/shop/product-settlement-items' || !url.searchParams.get('to')) {
        res.writeHead(422, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ type: 'invalid-query' }));
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          items: [
            {
              itemId: randomUUID(),
              orderId: randomUUID(),
              promoterId: A,
              eventId: null,
              pg: 'TOSS',
              pgStore: 'STANDARD',
              productId: randomUUID(),
              productName: '응원봉',
              quantity: 2,
              grossAmount: 30_000,
              refundedAmount: 0,
              commissionRateBp: 1000,
              basisDate: '2026-11-09',
              returnStatus: 'DELIVERED',
              eventEndsAt: null,
            },
          ],
        }),
      );
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('주소를 읽지 못했다');
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  });

  test('정산 주의 마지막 날을 query로 보내고 200 원천으로 상품 정산서를 계산한다', async () => {
    const store = new MemorySettlementStore();
    store.kycs.set(A, { promoterId: A, status: 'VERIFIED', businessVerified: true, representativeVerified: true, verifiedAt: NOW, source: 'MANUAL', updatedAt: NOW });
    const settlements = new Settlements({
      store,
      payments: { listEventPayments: async () => [] },
      products: new HttpProductSettlementSource(baseUrl, 'internal-test-token'),
      eventCommission: { rateBp: async () => 1000 },
      approvals: noApprovals,
      saleSuspensions: noSaleSuspensions,
      gateways: [new ManualPortonePayoutGateway(), new UnavailableTossPayoutGateway()],
      reauth: new MemoryReauthVerifier(),
      clock: fakeClock({ now: NOW.getTime() }),
    });
    const out = await settlements.calculateProduct({ periodStart: '2026-11-09', periodEnd: '2026-11-15' });
    expect(out.created).toBe(1);
    expect(out.items[0]).toMatchObject({ kind: 'PRODUCT', grossAmount: 30_000, returnFeeAmount: 3_000, payoutAmount: 29_700, status: 'NOTIFIED' });
    // 항목과 반품 배송비를 함께 묻고(차례는 정하지 않는다), 실은 항목을 한 번 알린다. 알리기가 422로 실패해도 정산서는 그대로다
    expect(seen.slice(0, 2).sort()).toEqual(['/internal/v1/shop/product-settlement-items?to=2026-11-15', '/internal/v1/shop/product-settlement-return-fees?to=2026-11-15']);
    expect(seen.slice(2)).toEqual(['/internal/v1/shop/product-settlement-marks']);
  });
});

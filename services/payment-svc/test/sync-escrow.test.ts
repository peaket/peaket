// 결제대금예치 거래 맞추기(P-T91, ADR-0632). 흉내 결제사의 예치 경로를 토스 어댑터가 실제 HTTP로 부른다. 실제 토스 서버는 부르지 않는다.
import { randomUUID } from 'node:crypto';
import { buildSimulatorApp } from '@peaket/pg-simulator';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { StaticPaymentGateways } from '../src/modules/payment/adapters/pg/payment-gateways.js';
import { TossPaymentGateway } from '../src/modules/payment/adapters/pg/toss-gateway.js';
import { SyncEscrow } from '../src/modules/payment/application/sync-escrow.js';
import type { PaymentDetailRow } from '../src/modules/payment/domain/confirm-command.js';
import { type EscrowDelivery, type EscrowShipment, EscrowUnavailable, planDeliveries } from '../src/modules/payment/domain/escrow.js';

const SECRET = `sim_sk_${randomUUID()}`;
const app = buildSimulatorApp({ secretKey: SECRET, sleep: async () => undefined });
const auth = { authorization: `Basic ${Buffer.from(`${SECRET}:`).toString('base64')}`, 'content-type': 'application/json' };
let baseUrl = '';
beforeAll(async () => {
  baseUrl = await app.listen({ port: 0, host: '127.0.0.1' });
});
afterAll(() => app.close());

const [CAP, TEE] = [randomUUID(), randomUUID()];
const shipment = (productRef: string, trackingNumber: string, carrier = 'HANJIN'): EscrowShipment => ({ shipmentId: `item-${trackingNumber}`, productRef, carrier, trackingNumber, shippedAtMs: Date.parse('2026-12-28T01:00:00Z') });

/** 승인된 결제 하나. products가 있으면 구매자가 예치를 골랐다 */
async function paid(products?: string[]) {
  const orderId = randomUUID();
  const control = async (path: string, body: object = {}) => {
    const r = await app.inject({ method: 'POST', url: path, headers: auth, payload: body });
    expect(r.statusCode, `${path} ${r.payload}`).toBeLessThan(300);
    return r.payload ? r.json() : undefined;
  };
  const { paymentKey } = await control('/sim/authenticate', { orderId, amount: 30_000, ...(products ? { escrowProducts: products.map((id) => ({ id, name: '상품', quantity: 1 })) } : {}) });
  await control('/v1/payments/confirm', { paymentKey, orderId, amount: 30_000 });
  const row: PaymentDetailRow = { paymentId: randomUUID(), orderId, pg: 'TOSS', paymentRef: paymentKey, status: 'APPROVED', amount: 30_000, cancelledAmount: 0 };
  const posts: string[] = [];
  const counted: typeof fetch = (url, init) => {
    if (init?.method === 'POST') posts.push(new URL(String(url)).pathname.replace(/dlv_.*/, ':id'));
    return fetch(url, init);
  };
  const gateways = new StaticPaymentGateways([new TossPaymentGateway({ baseUrl, secretKey: SECRET, clientKey: 'sim_ck_x', fetch: counted })]);
  const sync = (shipments: EscrowShipment[] = [], over: Partial<PaymentDetailRow> = {}) => new SyncEscrow({ reader: { getDetail: async () => ({ ...row, ...over }) }, gateways, guards: { of: () => undefined } }).execute({ orderId, shipments });
  return { sync, posts, event: (e: string) => control(`/sim/escrows/${paymentKey}/${e}`), paymentKey };
}

describe('P-T91 결제대금예치 거래 맞추기', () => {
  test('P-T91 ① 예치를 고르지 않은 결제는 NOT_USED이고 송장을 보내지 않는다', async () => {
    const p = await paid();
    expect(await p.sync([shipment(CAP, '111122223333')])).toEqual({ state: 'NOT_USED', confirmedAtMs: undefined, shipments: [] });
    expect(p.posts).toEqual([]);
  });

  test('P-T91 ② 송장을 한 번만 등록하고, 바뀌면 고친다. 배송이 끝난 뒤에는 고치지 않고 끝난 때를 돌려준다', async () => {
    const p = await paid([CAP, TEE]);
    const first = shipment(CAP, '111122223333');
    expect(await p.sync([first])).toMatchObject({ state: 'IN_PROGRESS', shipments: [{ shipmentId: first.shipmentId, completedAtMs: undefined, rejectedCode: undefined }] });
    await p.sync([first]);
    expect(p.posts).toEqual(['/v2/deliveries']);
    await p.sync([shipment(CAP, '999922223333'), shipment(TEE, '444455556666', 'LOGEN')]);
    expect(p.posts.slice(1).sort()).toEqual(['/v2/deliveries', '/v2/deliveries/:id']);
    await p.event('delivered');
    const done = await p.sync([shipment(CAP, '000022223333')]);
    expect(done.shipments[0]!.completedAtMs).toBeGreaterThan(0);
    expect(p.posts).toHaveLength(3);
  });

  test('P-T91 ③ 구매 확정과 취소 신청을 읽고, 끝난 거래에는 송장을 보내지 않는다', async () => {
    const p = await paid([CAP]);
    await p.event('confirmed');
    const a = await p.sync([shipment(CAP, '111122223333')]);
    expect(a.state).toBe('CONFIRMED');
    expect(a.confirmedAtMs).toBeGreaterThan(Date.now() - 60_000);
    const q = await paid([CAP]);
    await q.event('cancel-requested');
    expect((await q.sync([shipment(CAP, '111122223333')])).state).toBe('CANCEL_REQUESTED');
    expect([...p.posts, ...q.posts]).toEqual([]);
  });

  test('P-T91 ④ 결제사가 모르는 택배사는 거절된 까닭을 돌려주고 나머지는 등록한다', async () => {
    const p = await paid([CAP, TEE]);
    const a = await p.sync([shipment(CAP, '111122223333', 'MOON'), shipment(TEE, '444455556666', 'POST')]);
    expect(a.shipments.map((s) => s.rejectedCode)).toEqual(['UNKNOWN_CARRIER', undefined]);
  });

  test('P-T91 ⑤ 결제 전이거나 결제사의 답을 읽지 못하면 UNAVAILABLE이다. 틀린 주문 ID와 21개는 입력 오류다', async () => {
    const p = await paid([CAP]);
    await expect(p.sync([], { status: 'AWAITING_DEPOSIT' })).rejects.toBeInstanceOf(EscrowUnavailable);
    await expect(p.sync([], { paymentRef: 'tsim_none' })).rejects.toMatchObject({ code: 'UNAVAILABLE' });
    await expect(p.sync(Array.from({ length: 21 }, (_, n) => shipment(CAP, `1000000000${n}`)))).rejects.toMatchObject({ code: 'INVALID_ARGUMENT' });
  });

  test('P-T91 ⑥ 같은 상품을 두 줄 샀으면 송장이 같은 것끼리 먼저 짝짓고, 남은 줄은 등록하지 않은 상품에 짝짓는다', () => {
    const products = [{ id: 'e1', ref: CAP }, { id: 'e2', ref: CAP }];
    const sent: EscrowDelivery = { deliveryId: 'd1', productId: 'e1', carrier: 'HANJIN', trackingNumber: '222222222222', completedAtMs: undefined };
    const plans = planDeliveries(products, [sent], [shipment(CAP, '111111111111'), shipment(CAP, '222222222222'), shipment(TEE, '333333333333')]);
    expect(plans.map((x) => [x.shipment.trackingNumber, x.productId, x.delivery?.deliveryId])).toEqual([['222222222222', 'e1', 'd1'], ['111111111111', 'e2', undefined]]);
  });
});

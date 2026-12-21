// 굿즈 택배 받는 분 연락처는 주문한 계정에 등록한 휴대폰 번호다(P-T82 ①~④, ADR-0503).
// 계정 번호 포트(MemoryAccountPhones)를 켠 쓰임새로, 본문 번호를 쓰지 않는지·번호가 없거나 답이 없을 때 주문을 만들지 않는지 본다.
import { randomBytes, randomUUID } from 'node:crypto';
import { fakeClock, type IdempotencyRequest } from '@peaket/platform';
import { beforeEach, describe, expect, test } from 'vitest';
import {
  accountPhoneOf,
  CreateMerchOrder,
  type CreateShopOrderInput,
  MemoryAccountPhones,
  MemoryHeldTickets,
  MemoryMerchStock,
  MemoryProductStore,
  MemoryShopOrderStore,
  type ProductRecord,
  ShopProblem,
} from '../src/modules/shop/index.js';

const DAY = 86_400_000;
const T0 = Date.parse('2026-12-21T03:00:00.000Z');
const CONSENT = '2026-12-21';
const ME = randomUUID();

function harness(withPhones: boolean) {
  const clock = fakeClock({ now: T0 });
  const products = new MemoryProductStore();
  const store = new MemoryShopOrderStore(products);
  const phones = new MemoryAccountPhones();
  const create = new CreateMerchOrder({ store, stock: new MemoryMerchStock(), held: new MemoryHeldTickets(), clock, consentVersion: CONSENT, ...(withPhones ? { accountPhones: phones } : {}) });
  return { products, store, phones, create };
}

let h: ReturnType<typeof harness>;
beforeEach(() => {
  h = harness(true);
});

const once = (): IdempotencyRequest => ({ accountRef: ME, operation: 'CREATE_MERCH_ORDER', key: randomUUID(), requestHash: randomBytes(32) });

function deliveryBody(recipientPhone?: string): CreateShopOrderInput {
  const p: ProductRecord = {
    productId: randomUUID(),
    promoterId: randomUUID(),
    type: 'MERCH',
    name: '연락처 굿즈',
    status: 'PUBLISHED',
    price: 12_300,
    shippingFee: 3_000,
    returnShippingFee: 3_000,
    returnAddress: '서울특별시 마포구 월드컵로 1',
    limitedQty: null,
    stock: null,
    transferable: false,
    ticketLinked: false,
    linkedEventId: null,
    fulfillments: ['DELIVERY'],
    saleStartsAt: null,
    saleEndsAt: null,
    commissionRateBp: 1000,
    attributes: {},
    schemaVersion: 1,
    version: 1,
    publishedAt: new Date(T0 - DAY),
    updatedAt: new Date(T0 - DAY),
  };
  h.products.rows.set(p.productId, p);
  return {
    fulfillment: 'DELIVERY',
    items: [{ productId: p.productId, quantity: 1 }],
    delivery: { recipientName: '김받음', ...(recipientPhone === undefined ? {} : { recipientPhone }), postalCode: '04001', address: '서울특별시 마포구 월드컵로 1', addressDetail: '101호' },
    consents: { provisionToSeller: true, consentVersion: CONSENT },
  };
}

async function problemType(p: Promise<unknown>): Promise<string> {
  const e = await p.then(
    () => undefined,
    (err: unknown) => err,
  );
  if (!(e instanceof ShopProblem)) throw new Error(`ShopProblem 거절을 기대했다: ${String(e)}`);
  return `${e.status} ${e.type}`;
}

describe('P-T82 택배 받는 분 연락처는 계정 등록 번호다(ADR-0503)', () => {
  test('P-T82 ① 계정 번호가 있으면 본문 번호 대신 계정 번호(숫자만)로 주문한다', async () => {
    h.phones.phones.set(ME, '010-2468-1357');
    const { orderId } = await h.create.shop(ME, deliveryBody('01099999999'), once());
    expect(h.store.orders.get(orderId)?.recipientPhone).toBe('01024681357');
  });

  test('P-T82 ② 본문에 번호가 없어도 계정 번호로 주문한다(화면은 번호를 보내지 않는다)', async () => {
    h.phones.phones.set(ME, '01024681357');
    const { orderId } = await h.create.shop(ME, deliveryBody(), once());
    expect(h.store.orders.get(orderId)?.recipientPhone).toBe('01024681357');
  });

  test('P-T82 ③ 계정 번호가 없으면 422 contact-required, 답이 없으면 503 contact-unavailable이고 주문이 없다', async () => {
    expect(await problemType(h.create.shop(ME, deliveryBody('01099999999'), once()))).toBe('422 contact-required');
    h.phones.unavailable = true;
    expect(await problemType(h.create.shop(ME, deliveryBody(), once()))).toBe('503 contact-unavailable');
    expect(h.store.orders.size).toBe(0);
  });

  test('P-T82 ④ BatchGetRecipients 답은 ACTIVE·탈퇴 유예이고 번호가 있을 때만 번호이고, 병합·없는 계정·빈 번호는 없음이다', () => {
    const row = (status: string, phone: string) => ({ recipients: [{ account_id: ME, status, phone }] });
    expect(accountPhoneOf(row('RECIPIENT_STATUS_ACTIVE', '01011112222'), ME)).toEqual({ status: 'OK', phone: '01011112222' });
    expect(accountPhoneOf(row('RECIPIENT_STATUS_WITHDRAWAL_PENDING', '01011112222'), ME)).toEqual({ status: 'OK', phone: '01011112222' });
    expect(accountPhoneOf(row('RECIPIENT_STATUS_MERGED', '01011112222'), ME)).toEqual({ status: 'NONE' });
    expect(accountPhoneOf(row('RECIPIENT_STATUS_ACTIVE', ''), ME)).toEqual({ status: 'NONE' });
    expect(accountPhoneOf({ recipients: [] }, ME)).toEqual({ status: 'NONE' });
  });
});

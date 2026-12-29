// F-06-5 굿즈 주문 합치기(ADR-0396 결정 6). core 내부 HTTP 매핑, 티켓+굿즈 목록 커서, 주문번호 찾기 fallback을 본다.
// 값은 모두 가짜 계정·가짜 주문이다.
import { describe, expect, test } from 'vitest';
import { CompositeFanAccountSource } from '../src/modules/fan-lookup/adapters/fan-account-source.js';
import { CompositeFanOrderSource } from '../src/modules/fan-lookup/adapters/composite-fan-orders.js';
import { HttpCoreFanOrders } from '../src/modules/fan-lookup/adapters/http-core-fan-orders.js';
import { decodeCursor, type FanDetail, type FanOrder, type FanPage } from '../src/modules/fan-lookup/domain/fan-lookup.js';
import type { FanOrderSource } from '../src/modules/fan-lookup/domain/ports.js';
import type { IdentityFans } from '../src/modules/fan-lookup/adapters/grpc-identity-fans.js';

const A = '0194f065-0000-7000-8000-0000000000aa';
const B = '0194f065-0000-7000-8000-0000000000bb';
const T1 = '0194f065-0000-7000-8000-000000000011';
const M1 = '0194f065-0000-7000-8000-000000000022';
const TOKEN = 'ops-internal-token';

const order = (over: Partial<FanOrder>): FanOrder => ({
  orderId: T1,
  orderNo: '2026120300001',
  reservationNo: '2026120300001',
  kind: 'TICKET',
  eventId: 'event-1',
  title: '가짜 공연',
  status: 'CONFIRMED',
  amount: 120_000,
  orderedAt: '2026-12-03T01:00:00.000Z',
  buyerNameMasked: '김**트',
  buyerPhoneMasked: '****5678',
  ...over,
});

function clientOf(answer: () => Response) {
  const seen: Record<string, unknown>[] = [];
  return {
    seen,
    client: {
      async request(r: Record<string, unknown>) {
        seen.push(r);
        return answer();
      },
    },
  };
}

const detail = (accountId: string): FanDetail => ({
  accountId,
  memberCode: 'PK7-42Q9',
  nickname: '가온',
  status: 'ACTIVE',
  nameMasked: '김**트',
  phoneMasked: '****5678',
  emailMasked: 'f**@example.test',
  identityVerifiedAt: null,
  loginProviders: [],
  mergeHistory: [],
  bookingRestriction: null,
  selfRequestCaseIds: [],
});

function identityOf(): IdentityFans {
  return {
    find: async () => undefined,
    search: async () => [],
    detail: async (accountId) => (accountId === A || accountId === B ? { view: detail(accountId), accountIds: [A, B], mergedIntoAccountId: null } : undefined),
    unmask: async () => ({ kind: 'not-found' }),
  };
}

describe('ADR-0396 ops 굿즈 주문 합치기', () => {
  test('ADR-0396 core 내부 HTTP는 주문번호로 계정을 찾고, 목록을 FanOrder로 바꾼다', async () => {
    const byNumber = clientOf(() => new Response(JSON.stringify({ accountId: A }), { status: 200 }));
    const core = new HttpCoreFanOrders(byNumber.client as never, TOKEN);
    expect(await core.accountOf('M261203000001')).toBe(A);
    expect(byNumber.seen[0]).toMatchObject({ method: 'GET', path: '/internal/v1/fans/by-number/{orderNumber}', params: { orderNumber: 'M261203000001' }, headers: { 'x-peaket-internal-token': TOKEN } });

    const list = clientOf(
      () =>
        new Response(
          JSON.stringify({
            items: [{ orderId: M1, orderNumber: 'M261203000001', fulfillment: 'DELIVERY', status: 'PAID', amount: 15_300, orderedAt: '2026-12-03T02:00:00.000Z', itemCount: 2, title: '공식 응원봉' }],
            nextCursor: '1764727200000|' + M1,
          }),
          { status: 200 },
        ),
    );
    const page = await new HttpCoreFanOrders(list.client as never, TOKEN).page([A, B], { after: null, limit: 5 });
    expect(page.items[0]).toMatchObject({ orderId: M1, orderNo: 'M261203000001', kind: 'MERCH', title: '공식 응원봉', buyerNameMasked: null, buyerPhoneMasked: null });
    expect(list.seen[0]).toMatchObject({ method: 'GET', path: '/internal/v1/fans/orders', query: { accountIds: `${A},${B}`, limit: 5 } });
    expect(decodeCursor(page.nextCursor ?? undefined)).toBe('1764727200000|' + M1);
  });

  test('ADR-0396 티켓과 굿즈 목록을 주문 시각 내림차순으로 섞고, 같은 커서를 두 원천에 넘긴다', async () => {
    const seen: unknown[] = [];
    const source = (rows: FanOrder[]): FanOrderSource => ({
      async page(_ids, q): Promise<FanPage<FanOrder>> {
        seen.push(q);
        const visible = q.after === null ? rows : rows.filter((r) => `${Date.parse(r.orderedAt)}|${r.orderId}` < q.after!);
        return { items: visible, nextCursor: null };
      },
    });
    const ticket = order({ orderId: T1, orderedAt: '2026-12-03T01:00:00.000Z' });
    const merch = order({ orderId: M1, kind: 'MERCH', orderNo: 'M261203000001', reservationNo: null, eventId: null, title: '공식 응원봉', orderedAt: '2026-12-03T02:00:00.000Z' });
    const composite = new CompositeFanOrderSource([source([ticket]), source([merch])]);
    const first = await composite.page([A], { after: null, limit: 1 });
    expect(first.items.map((i) => i.orderId)).toEqual([M1]);
    expect(decodeCursor(first.nextCursor ?? undefined)).toBe(`${Date.parse(merch.orderedAt)}|${M1}`);
    expect(seen).toEqual([
      { after: null, limit: 1 },
      { after: null, limit: 1 },
    ]);

    const nextAfter = decodeCursor(first.nextCursor ?? undefined)!;
    const second = await composite.page([A], { after: nextAfter, limit: 1 });
    expect(second.items.map((i) => i.orderId)).toEqual([T1]);
  });

  test('ADR-0396 주문번호 찾기는 티켓 404면 굿즈를 보고, 둘 다 없으면 404다', async () => {
    const purchase = {
      accountOf: async (ref: string) => (ref === '2026120300001' ? A : undefined),
      page: async () => ({ items: [], nextCursor: null }),
      unmaskOrder: async () => undefined,
    };
    const merch = {
      accountOf: async (ref: string) => (ref === 'M261203000001' ? B : undefined),
      page: async () => ({ items: [], nextCursor: null }),
    };
    const accounts = new CompositeFanAccountSource({ identity: identityOf(), orders: purchase, merch });
    expect((await accounts.find({ orderNo: 'M261203000001' }))?.accountId).toBe(B);
    expect(await accounts.find({ orderNo: 'M261203999999' })).toBeUndefined();

    // 티켓 원천이 죽어도 굿즈가 찾으면 답한다
    const down = new CompositeFanAccountSource({
      identity: identityOf(),
      orders: { ...purchase, accountOf: async () => { throw new Error('purchase down'); } },
      merch,
    });
    expect((await down.find({ orderNo: 'M261203000001' }))?.accountId).toBe(B);
  });
});

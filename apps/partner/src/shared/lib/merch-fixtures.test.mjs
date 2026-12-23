// 상품 화면 시험의 서버 대역이 계약과 같은 꼴이고 서버와 같은 차례로 거절하는가(계획 FEAT-partner-merch-screens-2026-12-23 §5).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { contractOf } from './render.test.auth.mjs';
import { ARRIVE, CREATE, cp949, csv, IMPORT, itemId, itemOf, ITEMS, merchServer, orderId, PICKUP, pickupItem, PRODUCTIONS, productOf, PRODUCTS, range, returning, SHIP, statementOf, STATEMENTS, STATS, summaryOf } from './render.test.merch.mjs';

const KEY = (n) => `00000000-0000-4000-8000-00000000000${n}`;
const read = (path, search = '') => ({ path, query: search, headers: {} });
const write = (path, body, headers = {}) => ({ path, query: '', body: JSON.stringify(body), headers });
const upload = async (text, key) => {
  const form = new FormData();
  form.append('file', new File([text], '송장.csv'));
  const res = new Response(form);
  return { path: '/v1/partner/merch-shipment-imports', query: '', body: await res.arrayBuffer(), headers: { 'content-type': res.headers.get('content-type'), 'x-requested-with': 'x', 'idempotency-key': key } };
};
const nameOf = async (res) => (await res.json()).type?.split('/').at(-1);

test('MS 준비 ① 대역의 답 여섯이 계약과 같다', async () => {
  const { table } = merchServer({ items: [itemOf(1), returning(2), pickupItem(3)], products: [productOf(1)], statements: [statementOf(1)] });
  for (const [route, name] of [[ITEMS, 'PartnerMerchOrderItemPage'], [PRODUCTS, 'PartnerProductPage'], [STATS, 'PartnerMerchOrderStatsPage'], [PRODUCTIONS, 'PartnerProductionPage'], [STATEMENTS, 'ListPartnerProductSettlements200']]) {
    (await contractOf(name)).parse(await (await table[route](read(route.split(' ')[1]))).json());
  }
  (await contractOf('PartnerProductDetail')).parse(productOf(1));
  (await contractOf('PartnerProductSummary')).parse(summaryOf(productOf(1)));
});

test('MS 준비 ② 멱등 키: 같은 본문이면 처음 답, 본문이 다르면 422, 새 키면 상태를 다시 본다(409). 거절한 요청의 키는 남지 않는다', async () => {
  const { table, db } = merchServer({ items: [pickupItem(1)], vouchers: { a: orderId(1), b: orderId(9) } });
  const ask = (voucherToken, n) => table[PICKUP](write('/v1/partner/merch-pickups', { voucherToken }, { 'idempotency-key': KEY(n) }));
  assert.equal((await ask('b', 1)).status, 404);
  const first = await (await ask('a', 1)).json();
  assert.deepEqual(await (await ask('a', 1)).json(), first);
  assert.equal(await nameOf(await ask('b', 1)), 'idempotency-key-reused');
  assert.equal(await nameOf(await ask('a', 2)), 'merch-item-state-conflict');
  assert.equal(db.items[0].version, 4);
  assert.equal((await table[PICKUP](write('/v1/partner/merch-pickups', { voucherToken: 'a' }))).status, 400);
});

test('MS 준비 ③ 송장 한 건은 없음 404, 상태 409, 판 412의 차례로 거절하고, 맞으면 판을 올린다', async () => {
  const { table, db } = merchServer({ items: [itemOf(1), itemOf(2, { status: 'DELIVERED' })] });
  const put = (n, version) => table[SHIP(itemId(n))](write('x', { carrier: 'CJ', trackingNo: '6880-0000-0001' }, { 'if-match': `"${version}"` }));
  assert.equal(await nameOf(await put(2, 1)), 'merch-item-state-conflict');
  assert.equal((await put(1, 2)).status, 412);
  assert.equal((await (await put(1, 3)).json()).version, 4);
  assert.equal(db.items[0].status, 'SHIPPED');
});

test('MS 준비 ④ 송장 파일은 줄마다 판정하고, 지문은 파일의 내용이다. CP949 그대로면 422다', async () => {
  const { table } = merchServer({ items: [itemOf(1), itemOf(2, { status: 'LOCKED' })] });
  const row = (n) => `${itemId(n)},CJ,6880-0000-0001`;
  const text = csv(row(1), row(2), row(3), row(1), 'x,CJ,1');
  const result = await (await table[IMPORT](await upload(text, KEY(1)))).json();
  assert.deepEqual(result, { totalRows: 5, appliedCount: 1, failedRows: [[3, itemId(2), 'STATE_CONFLICT'], [4, itemId(3), 'NOT_FOUND'], [5, itemId(1), 'DUPLICATE_IN_FILE'], [6, null, 'INVALID_FORMAT']].map(([row_, id, reason]) => ({ row: row_, itemId: id, reason })) });
  assert.deepEqual(await (await table[IMPORT](await upload(text, KEY(1)))).json(), result);
  assert.equal(await nameOf(await table[IMPORT](await upload(csv(row(1)), KEY(1)))), 'idempotency-key-reused');
  const refused = await table[IMPORT](await upload(cp949(csv(`${itemId(1)},한진,6880-0000-0001`)), KEY(2)));
  assert.deepEqual([refused.status, (await refused.json()).detail], [422, 'UTF-8이 아닙니다']);
  assert.equal((await table[IMPORT](await upload(csv(...range(5001, row)), KEY(3)))).status, 422);
});

test('MS 준비 ⑤ 쪽은 커서로 이어지고, 상품은 쪽을 나눈 뒤 상태로 거른다. 상품 만들기는 같은 키면 처음 상품이고 본문이 다르면 422다', async () => {
  const { table, db } = merchServer({ items: range(120, itemOf), products: [...range(20, productOf), productOf(21, { status: 'HIDDEN' })] });
  const first = await (await table[ITEMS](read('x', '?limit=100'))).json();
  const second = await (await table[ITEMS](read('x', `?limit=100&cursor=${encodeURIComponent(first.nextCursor)}`))).json();
  assert.deepEqual([first.items.length, second.items.length, second.nextCursor], [100, 20, null]);
  const hidden = await (await table[PRODUCTS](read('x', '?status=HIDDEN'))).json();
  assert.equal(hidden.items.length, 0);
  assert.ok(hidden.nextCursor);
  const body = { type: 'MERCH', name: '응원봉', price: 1, ticketLinked: false, fulfillments: ['PICKUP'], status: 'DRAFT' };
  const create = async (n, over = {}) => {
    const answer = await table[CREATE](write('/v1/partner/products', { ...body, ...over }, { 'idempotency-key': KEY(n) }));
    return [answer.status, answer.status === 201 ? (await answer.json()).productId : null];
  };
  const made = await create(1);
  assert.equal(made[0], 201);
  assert.deepEqual(await create(1), made);
  assert.deepEqual(await create(1, { price: 2 }), [422, null]);
  assert.equal(db.products.length, 22);
  assert.equal((await create(2))[0], 201);
  assert.equal(db.products.length, 23);
});

test('MS 준비 ⑥ 반품 확인은 되풀이하면 처음 답이고, 새 키로 또 보내면 409다', async () => {
  const { table } = merchServer({ items: [returning(1)] });
  const ask = (n) => table[ARRIVE(itemId(1))](write(`/${itemId(1)}`, undefined, { 'idempotency-key': KEY(n) }));
  assert.equal((await (await ask(1)).json()).status, 'RETURN_RECEIVED');
  assert.equal((await ask(1)).status, 200);
  assert.equal((await ask(2)).status, 409);
});

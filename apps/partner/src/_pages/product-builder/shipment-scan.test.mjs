// 송장 스캔 등록(SCR-023 [배송·반품 처리], d5 §6.6, ADR-0649, openapi putPartnerMerchOrderShipment).
// 콘솔의 /products?tab=ship을 실제로 열고 스캐너처럼 글자를 이어 친 뒤 Enter를 누른다. 송장이 엉뚱한 주문에 붙는 길과, 잘못 찍은 것이 조용히 지나가는 길을 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { held, offline } from '../../shared/lib/render.test.harness.mjs';
import { says } from '../../shared/lib/render.test.auth.mjs';
import { choose, inMain, select, waitAlert } from '../../shared/lib/render.test.event.mjs';
import {
  alertsShown, button, buttons, callsOf, doneSaid, FORBIDDEN, itemId, itemOf, ITEMS, lost, openMerch, orderId, orderNumber, pickupItem, queries, ready, SHIP_ORDER, squash, textOf, thing,
} from '../../shared/lib/render.test.merch.mjs';

const OPEN = '바코드로 등록';
const CODE = 'scan-code';
/** 송장 번호. n마다 다르다 */
const NO = (n) => `6880${String(n).padStart(8, '0')}`;
/** 주문 1은 상품이 둘이다(항목 1과 11) */
const TWO = [itemOf(1), itemOf(11, { orderId: orderId(1), orderNumber: orderNumber(1) })];

class FakeTone {
  constructor(context, { frequency }) {
    this.frequency = frequency;
    this.context = context;
  }
  connect(next) {
    return next;
  }
  start() {
    this.context.heard.push(this.frequency > 500 ? '높음' : '낮음');
  }
  stop() {}
}
/** 울린 소리를 적는 소리 장치. 브라우저에만 있는 것이라 대역을 둔다 */
const heard = [];
globalThis.AudioContext = class {
  state = 'running';
  currentTime = 0;
  heard = heard;
};
globalThis.OscillatorNode = FakeTone;
globalThis.GainNode = class {
  connect() {}
};

async function openScan(t, items = [...TWO, itemOf(2), itemOf(3)], { carrier = 'CJ대한통운', ...options } = {}) {
  heard.length = 0;
  const s = await openMerch(t, 'ship', { items, ...options });
  await ready(s);
  await s.click(button(s, OPEN));
  if (carrier) {
    await choose(s, select(s, '택배사', s.shown((n) => n.getAttribute('id') === 'scan-desk')[0]), carrier);
    await s.click(scanBox(s));
    scanBox(s).focus();
  }
  return s;
}
const scanBox = (s) => s.shown((n) => n.getAttribute('id') === CODE)[0];
/** 스캐너: 초점이 있는 칸에 글자를 이어 치고 Enter를 누른다 */
async function scan(s, ...codes) {
  for (const code of codes) {
    await s.type(code);
    await s.key('Enter');
  }
  await s.settle();
}
const shipments = (s, n) => callsOf(s, SHIP_ORDER(orderId(n))).map((c) => JSON.parse(c.body));
const trackings = (s) => Object.fromEntries(s.db.items.map((x) => [x.itemId, x.trackingNo]).filter(([, no]) => no !== null));
const recent = (s) => inMain(s, (n) => n.tag === 'li' && n.closest('ul[aria-label="방금 등록한 송장"]') !== null).map((n) => squash(textOf(n)));

/* ---------- MS-22 이어 찍기 ---------- */

test('MS-22 ① 주문서와 송장을 차례로 찍으면 그 주문의 보낼 상품 모두에 등록하고, 바로 다음 주문을 받는다', async (t) => {
  const s = await openScan(t);
  await scan(s, orderNumber(1), NO(1));
  assert.deepEqual(shipments(s, 1), [{ carrier: 'CJ', trackingNo: NO(1), items: [{ itemId: itemId(1), version: 3 }, { itemId: itemId(11), version: 3 }], sharedBox: false }]);
  assert.match(doneSaid(s), new RegExp(`${orderNumber(1)}의 송장을 등록했습니다`));
  assert.equal(s.focused(), scanBox(s), '다음 주문을 바로 찍을 수 없다');
  await scan(s, orderNumber(2), NO(2));
  assert.deepEqual(trackings(s), { [itemId(1)]: NO(1), [itemId(11)]: NO(1), [itemId(2)]: NO(2) });
  assert.deepEqual(heard, ['높음', '높음']);
  assert.equal(recent(s).length, 2);
  assert.match(recent(s)[0], new RegExp(`${orderNumber(2)}.*CJ대한통운 ${NO(2)}.*${thing(2)}`));
});

test('MS-22 ② 앞의 것을 처리하는 동안 찍은 것도 차례로 처리한다', async (t) => {
  const s = await openScan(t);
  const slow = held(s.real[SHIP_ORDER(orderId(1))]);
  s.server.routes[SHIP_ORDER(orderId(1))] = slow;
  await scan(s, orderNumber(1), NO(1));
  await scan(s, orderNumber(2), NO(2));
  assert.deepEqual(shipments(s, 2), [], '앞의 것이 끝나기 전에 보냈다');
  slow.release();
  await s.until(() => s.db.items[2].trackingNo !== null, '뒤에 찍은 주문');
  assert.deepEqual(trackings(s), { [itemId(1)]: NO(1), [itemId(11)]: NO(1), [itemId(2)]: NO(2) });
});

test('MS-22 ③ 앞의 것이 잘못되면 그사이 찍은 것을 버리고, 앞 주문도 놓아 다음 송장이 붙지 않는다', async (t) => {
  const s = await openScan(t, [itemOf(1, { status: 'SHIPPED', trackingCarrier: 'CJ', trackingNo: NO(1) }), itemOf(2), itemOf(3)]);
  const slow = held(s.real[SHIP_ORDER(orderId(2))]);
  s.server.routes[SHIP_ORDER(orderId(2))] = slow;
  await scan(s, orderNumber(2), NO(1));
  await scan(s, orderNumber(3), NO(3));
  slow.release();
  await waitAlert(s, /그사이 찍은 2개는 처리하지 않았습니다/);
  await scan(s, NO(3));
  assert.match(alertsShown(s), /송장을 먼저 찍었습니다/);
  assert.deepEqual(trackings(s), { [itemId(1)]: NO(1) });
  assert.match(s.shownText(), new RegExp(`다시 찍을 주문 1건 ${orderNumber(2)}`));
});

test('MS-22 ④ 한글 자판으로 찍힌 주문 번호를 되살린다. 옛 주문 번호(16진수)는 소문자로 찍혀도 찾는다', async (t) => {
  const old = 'M0194F065ABCD';
  const s = await openScan(t, [itemOf(1), itemOf(2, { orderNumber: old })]);
  await scan(s, `ㅡ${orderNumber(1).slice(1)}`, NO(1), old.toLowerCase(), NO(2));
  assert.deepEqual(trackings(s), { [itemId(1)]: NO(1), [itemId(2)]: NO(2) });
});

test('MS-22 ⑤ 등록하면 잠시 뒤 위의 목록을 다시 읽는다', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const s = await openScan(t);
  const lists = () => queries(s, ITEMS).filter((q) => q.orderNumber === undefined).length;
  const before = lists();
  await scan(s, orderNumber(1), NO(1), orderNumber(2), NO(2));
  assert.equal(lists(), before, '찍을 때마다 목록을 읽는다');
  t.mock.timers.tick(1500);
  await s.until(() => lists() === before + 1, '목록 다시 읽기');
});

/* ---------- MS-23 잘못 찍음 ---------- */

for (const [n, what, items, codes, words] of [
  ['①', '없는 주문', undefined, [orderNumber(77)], /없는 주문입니다/],
  ['②', '이미 보낸 주문', [itemOf(1, { status: 'SHIPPED', trackingCarrier: 'HANJIN', trackingNo: NO(9) })], [orderNumber(1)], new RegExp(`이미 송장을 등록한 주문입니다\\(${orderNumber(1)}, 한진택배 ${NO(9)}\\)`)],
  ['③', '취소된 주문', [itemOf(1, { status: 'CANCELLED' })], [orderNumber(1)], /보낼 상품이 없는 주문/],
  ['④', '현장 수령 주문', [pickupItem(1)], [orderNumber(1)], /택배로 보내는 주문이 아닙니다/],
  ['⑤', '송장부터 찍음', undefined, [NO(1)], /송장을 먼저 찍었습니다/],
  ['⑥', '다른 바코드', undefined, ['https://x.example/a'], /주문 번호도 송장 번호도 아닙니다/],
  ['⑦', '한글이 섞인 글자', undefined, ['ㅁㅠ12345678'], /영문으로 바꾼 뒤/],
]) {
  test(`MS-23 ${n} ${what}: 낮은 소리 두 번과 글로 막고 아무것도 등록하지 않는다`, async (t) => {
    const s = await openScan(t, items);
    const before = trackings(s);
    await scan(s, ...codes);
    assert.match(alertsShown(s), words);
    assert.deepEqual(heard, ['낮음', '낮음']);
    assert.deepEqual(trackings(s), before);
    assert.equal(s.server.calls.filter((c) => c.method === 'PUT').length, 0);
    assert.equal(scanBox(s).value, '', '잘못 찍은 글자가 남아 다음 글자가 이어 붙는다');
  });
}

test('MS-23 ⑧ 송장을 기다리는데 다른 주문서를 찍으면 앞 주문은 등록하지 않고 남기며, 송장은 뒤의 주문에 붙는다', async (t) => {
  const s = await openScan(t);
  await scan(s, orderNumber(1), orderNumber(2));
  assert.match(alertsShown(s), new RegExp(`앞 주문\\(${orderNumber(1)}\\)의 송장을 등록하지 않고 지나갔습니다`));
  assert.deepEqual(heard, ['낮음', '낮음']);
  await scan(s, NO(2));
  assert.deepEqual(trackings(s), { [itemId(2)]: NO(2) });
  assert.match(s.shownText(), new RegExp(`다시 찍을 주문 1건 ${orderNumber(1)}`));
  await scan(s, orderNumber(1), NO(1));
  assert.doesNotMatch(s.shownText(), /다시 찍을 주문/);
});

test('MS-23 ⑨ 없는 주문을 찍은 뒤의 송장은 앞에 찍어 둔 주문에 붙지 않는다', async (t) => {
  const s = await openScan(t);
  await scan(s, orderNumber(1), orderNumber(77), NO(7));
  assert.deepEqual(trackings(s), {});
  assert.match(alertsShown(s), /송장을 먼저 찍었습니다/);
});

test('MS-23 ⑩ 다른 주문에 쓴 송장이면 그 주문 번호를 알리고, 맞는 송장을 찍으면 이어서 등록한다', async (t) => {
  const s = await openScan(t);
  await scan(s, orderNumber(1), NO(1), orderNumber(2), NO(1));
  assert.match(alertsShown(s), new RegExp(`이미 주문 ${orderNumber(1)}에 등록한 송장입니다`));
  assert.equal(s.db.items[2].trackingNo, null);
  await scan(s, NO(2));
  assert.equal(s.db.items[2].trackingNo, NO(2));
  assert.equal(buttons(s, '한 상자에 함께 보냈습니다').length, 0);
});

test('MS-23 ⑪ 두 주문을 한 상자로 보냈다고 하면 같은 송장으로 등록한다', async (t) => {
  const s = await openScan(t);
  await scan(s, orderNumber(1), NO(1), orderNumber(2), NO(1));
  await s.click(button(s, '한 상자에 함께 보냈습니다'));
  await s.until(() => s.db.items[2].trackingNo === NO(1), '합포장');
  assert.equal(shipments(s, 2).at(-1).sharedBox, true);
  assert.equal(s.focused(), scanBox(s));
});

test('MS-23 ⑫ 택배사를 고르지 않으면 등록하지 않고, 고른 뒤 송장만 다시 찍으면 된다', async (t) => {
  const s = await openScan(t, undefined, { carrier: null });
  await scan(s, orderNumber(1), NO(1));
  assert.match(alertsShown(s), /택배사를 고른 뒤/);
  await choose(s, select(s, '택배사', s.shown((n) => n.getAttribute('id') === 'scan-desk')[0]), '한진택배');
  await s.click(scanBox(s));
  await scan(s, NO(1));
  assert.equal(s.db.items[0].trackingCarrier, 'HANJIN');
});

/* ---------- MS-24 나눠 보내기와 고치기 ---------- */

test('MS-24 ① 이 상자에 없는 상품을 빼면 고른 상품에만 붙고, 주문서를 다시 찍으면 남은 상품만 나온다', async (t) => {
  const s = await openScan(t);
  await scan(s, orderNumber(1));
  const checks = () => s.shown((n) => n.tag === 'input' && n.getAttribute('type') === 'checkbox');
  assert.deepEqual(checks().map((n) => n.props.checked), [true, true]);
  await s.check(checks()[1], false);
  await scan(s, NO(1));
  assert.deepEqual(trackings(s), { [itemId(1)]: NO(1) });
  assert.match(doneSaid(s), /남은 상품 1가지/);
  assert.match(s.shownText(), new RegExp(`다시 찍을 주문 1건 ${orderNumber(1)}`));
  await scan(s, orderNumber(1), NO(2));
  assert.deepEqual(trackings(s), { [itemId(1)]: NO(1), [itemId(11)]: NO(2) });
  assert.doesNotMatch(s.shownText(), /다시 찍을 주문/);
});

test('MS-24 ② 방금 등록한 송장을 목록에서 고친다. 그 상자의 상품만 바뀐다', async (t) => {
  const s = await openScan(t);
  await scan(s, orderNumber(1), NO(1), orderNumber(2), NO(2));
  await s.click(button(s, `${orderNumber(1)} 송장 고치기`));
  await says(s, '송장을 바꿀 주문');
  assert.equal(s.focused(), scanBox(s));
  await scan(s, NO(8));
  assert.deepEqual(trackings(s), { [itemId(1)]: NO(8), [itemId(11)]: NO(8), [itemId(2)]: NO(2) });
  assert.equal(recent(s).length, 2, '고친 상자가 두 번 보인다');
  assert.match(recent(s)[0], new RegExp(NO(8)));
});

test('MS-24 ③ 이미 보낸 주문을 찍으면 그 자리에서 송장을 고칠 수 있다', async (t) => {
  const s = await openScan(t, [itemOf(1, { status: 'SHIPPED', trackingCarrier: 'CJ', trackingNo: NO(9) })]);
  await scan(s, orderNumber(1));
  await s.click(button(s, `${orderNumber(1)} 송장 고치기`));
  await says(s, '송장을 바꿀 주문');
  await scan(s, NO(1));
  assert.deepEqual(trackings(s), { [itemId(1)]: NO(1) });
});

test('MS-24 ④ 상자마다 송장이 다른 주문은 어느 상자를 고칠지 사람이 고르기 전에는 바꾸지 않는다', async (t) => {
  const boxes = [1, 11].map((n) => itemOf(n, { orderId: orderId(1), orderNumber: orderNumber(1), status: 'SHIPPED', trackingCarrier: 'CJ', trackingNo: NO(n) }));
  const s = await openScan(t, boxes);
  await scan(s, orderNumber(1));
  await s.click(button(s, `${orderNumber(1)} 송장 고치기`));
  await says(s, '송장을 바꿀 주문');
  await scan(s, NO(5));
  assert.match(alertsShown(s), /상품을 고른 뒤/);
  assert.deepEqual(trackings(s), { [itemId(1)]: NO(1), [itemId(11)]: NO(11) });
});

/* ---------- MS-25 실패 ---------- */

test('MS-25 ① 서버는 등록했는데 답을 잃으면 안 됐다고 하지 않고, 같은 송장을 다시 찍으면 성공으로 끝난다', async (t) => {
  const s = await openScan(t);
  s.server.routes[SHIP_ORDER(orderId(1))] = lost(s.real[SHIP_ORDER(orderId(1))]);
  await scan(s, orderNumber(1), NO(1));
  await waitAlert(s, /이미 등록됐을 수 있습니다/);
  s.server.routes[SHIP_ORDER(orderId(1))] = s.real[SHIP_ORDER(orderId(1))];
  await scan(s, NO(1));
  await says(s, '등록했습니다');
  assert.deepEqual(s.db.items.slice(0, 2).map((x) => x.version), [4, 4], '두 번 등록됐다');
});

test('MS-25 ② 답을 잃고 다른 주문으로 넘어가면 앞 주문을 다시 찍을 주문으로 남긴다', async (t) => {
  const s = await openScan(t);
  s.server.routes[SHIP_ORDER(orderId(1))] = offline;
  await scan(s, orderNumber(1), NO(1));
  await waitAlert(s, /결과를 받지 못했습니다/);
  await scan(s, orderNumber(2), NO(2));
  assert.match(s.shownText(), new RegExp(`다시 찍을 주문 1건 ${orderNumber(1)}`));
  assert.equal(s.db.items[2].trackingNo, NO(2));
});

test('MS-25 ③ 그사이 다른 사람이 같은 주문을 등록했으면 덮지 않고 주문서부터 다시 찍게 한다', async (t) => {
  const s = await openScan(t);
  await scan(s, orderNumber(2));
  Object.assign(s.db.items[2], { status: 'SHIPPED', trackingCarrier: 'CJ', trackingNo: NO(9), version: 4 });
  await scan(s, NO(2));
  assert.match(alertsShown(s), /그사이 주문\(M\d+\)이 바뀌었습니다/);
  assert.equal(s.db.items[2].trackingNo, NO(9));
  await scan(s, NO(2));
  assert.match(alertsShown(s), /송장을 먼저 찍었습니다/);
});

test('MS-25 ④ 주문을 불러오지 못하거나 권한이 없으면 까닭을 알리고, 송장이 와도 등록하지 않는다', async (t) => {
  const s = await openScan(t);
  for (const [answer, words] of [[offline, /주문을 불러오지 못했습니다/], [FORBIDDEN, /권한이 없습니다/]]) {
    s.server.routes[ITEMS] = answer;
    await scan(s, orderNumber(1));
    await waitAlert(s, words);
  }
  await scan(s, NO(1));
  assert.deepEqual(trackings(s), {});
});

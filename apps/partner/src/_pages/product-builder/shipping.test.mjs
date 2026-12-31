// 배송·반품 처리의 목록과 한 건 처리(SCR-023, d5 §6.6, POL-016·037). 계획 FEAT-partner-merch-screens-2026-12-23 MS-08~MS-11, MS-17, MS-18.
// 콘솔의 /products?tab=ship을 실제로 연다. 다른 주문에 송장이 들어가는 길과, 처리됐는데 안 됐다고 하는 길을 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flat, held, offline, optionsOf, status } from '../../shared/lib/render.test.harness.mjs';
import { dialog, fieldName, goOn, says } from '../../shared/lib/render.test.auth.mjs';
import { askedFirst, cancelDialog, choose, chosenValue, inMain, isDead, select, shownChoice, waitAlert } from '../../shared/lib/render.test.event.mjs';
import {
  AGAIN, alertsShown, ARRIVE, bigScreenNotices, button, buttons, callsOf, complaint, csv, dialogs, distinctKeys, doneSaid, FORBIDDEN, fields, field, fileOf, frameHasList, IMPORT, isOff, itemId, itemOf, ITEMS, keysOf, listed, LOSSES, MORE, nameOf, openMerch, orderNumber, PHONE, pickupItem, queries, range, RAW, readAll, ready, REJECT, returning, rowButton, SHIP, squash, STALE, STATE_CONFLICT, TABLET, textOf, thing,
} from '../../shared/lib/render.test.merch.mjs';

const MANY = 120;
const NUMBER = '송장 번호';
const SEND = '송장 등록하기';
const open = async (t, options = {}) => {
  const s = await openMerch(t, 'ship', { items: range(5, itemOf), ...options });
  await ready(s);
  return s;
};
const orderSelect = (s) => select(s, /^주문/);
/** 처음에 골라져 있을 수 있는 것이 아닌 택배사 */
const pickCarrier = (s) => choose(s, select(s, /^택배사/), '한진택배');
/** 이 줄의 [송장 등록]을 눌러 고르고 택배사와 번호를 적는다 */
async function writeInvoice(s, n, number) {
  await s.click(rowButton(s, n, /^송장 등록$/));
  assert.equal(chosenValue(orderSelect(s)), itemId(n));
  await pickCarrier(s);
  await s.change(field(s, NUMBER), number);
}
/** 보낸 송장: 항목, 판, 택배사, 번호 */
const puts = (s) => s.server.calls.filter((c) => c.method === 'PUT').map((c) => [c.path.split('/').at(-2), c.headers['if-match'], JSON.parse(c.body).carrier, JSON.parse(c.body).trackingNo]);
const pressInvoice = async (s) => {
  const [go] = buttons(s, SEND);
  if (go) await s.click(go);
};
const reasonRadios = (s) => s.shown((n) => n.tag === 'input' && n.getAttribute('type') === 'radio' && dialog(s).contains(n));
const chosen = (s) => reasonRadios(s).filter((n) => n.props.checked === true).length;
const evidence = (s) => field(s, /근거/, dialog(s));
const rejectGo = (s) => button(s, /거절하기/, dialog(s));
async function writeRejection(s, n, words = '포장이 뜯기고 얼룩이 있습니다', reason = 0) {
  await s.click(rowButton(s, n, /^거절$/));
  await s.check(reasonRadios(s)[reason]);
  await s.change(evidence(s), words);
}
async function confirmReturn(s, n) {
  await askedFirst(s, rowButton(s, n, /도착 확인/));
  await goOn(s);
}

/* ---------- MS-08 이어 보기 ---------- */

test('MS-08 ① 배송 목록은 다음 쪽이 있으면 [ 더 보기 ]로 같은 조건을 이어 끝까지 읽는다', async (t) => {
  const s = await open(t, { items: [...range(MANY, itemOf), pickupItem(500)] });
  await s.change(select(s, '상태'), 'READY');
  await s.change(select(s, '수령 방식'), 'DELIVERY');
  await ready(s);
  const first = listed(s);
  assert.ok(first.length < MANY);
  assert.equal(buttons(s, MORE).length, 1);
  const from = queries(s, ITEMS).length - 1;
  await readAll(s);
  assert.deepEqual(listed(s), range(MANY, (n) => n));
  const [start, ...next] = queries(s, ITEMS).slice(from);
  assert.deepEqual([start.status, start.fulfillment, start.cursor], ['READY', 'DELIVERY', undefined]);
  for (const q of next) assert.deepEqual({ ...q, cursor: undefined }, { ...start, cursor: undefined });
});

test('MS-08 ② 두 번 눌러도 한 번만 가고, 읽는 동안 앞 목록이 남는다', async (t) => {
  const s = await open(t, { items: range(MANY, itemOf) });
  const first = listed(s);
  const answer = held(s.real[ITEMS]);
  s.server.routes[ITEMS] = answer;
  const more = button(s, MORE);
  await Promise.all([s.click(more), s.click(more)]);
  for (const b of buttons(s, MORE)) await s.click(b);
  assert.equal(queries(s, ITEMS).length, 2);
  assert.deepEqual(listed(s), first);
  answer.release();
  await s.until(() => listed(s).length > first.length, '이어 붙임');
});

test('MS-08 ③ 더 읽기에 실패하면 앞 목록이 남고, 다시 누르면 같은 자리에서 잇는다', async (t) => {
  const s = await open(t, { items: range(MANY, itemOf) });
  const first = listed(s);
  s.server.routes[ITEMS] = status(500);
  await s.click(button(s, MORE));
  await waitAlert(s, /./, '실패');
  assert.deepEqual(listed(s), first);
  s.server.routes[ITEMS] = s.real[ITEMS];
  await s.click(buttons(s, /더 보기|다시/).at(-1));
  await s.until(() => listed(s).length > first.length, '이어 붙임');
  assert.equal(alertsShown(s), '');
  const [, failed, again] = queries(s, ITEMS);
  assert.deepEqual(again, failed);
});

test('MS-08 ④ 조건이 바뀌면 앞 조건의 늦은 답을 버리고, 겹쳐 온 줄은 한 번만 보인다', async (t) => {
  const s = await open(t, { items: [...range(MANY, itemOf), ...range(MANY, (n) => returning(n), 201)] });
  const late = held(s.real[ITEMS]);
  s.server.routes[ITEMS] = late;
  await s.click(button(s, MORE));
  s.server.routes[ITEMS] = s.real[ITEMS];
  await s.change(select(s, '상태'), 'RETURN_REQUESTED');
  await s.until(() => listed(s)[0] === 201, '새 조건');
  late.release();
  await s.settle();
  assert.ok(listed(s).every((n) => n > 200), '앞 조건의 줄이 섞였다');
  // 새 주문이 앞에 끼어 쪽이 밀리면 앞에서 본 줄이 또 온다
  s.server.routes[ITEMS] = async (req) => {
    const page = await (await s.real[ITEMS](req)).json();
    const again = s.db.items.find((x) => x.productName === thing(201));
    return new Response(JSON.stringify({ ...page, items: [again, ...page.items] }), { headers: { 'content-type': 'application/json' } });
  };
  await readAll(s);
  assert.deepEqual(listed(s), range(MANY, (n) => n, 201));
});

/* ---------- MS-09 처리한 뒤 ---------- */

const NUM = '6880-0000-0123';
const LAST = 118;
const ACTIONS = {
  '송장 등록': { make: itemOf, route: SHIP, did: /송장/, act: async (s) => (await writeInvoice(s, LAST, NUM), pressInvoice(s)), after: 'SHIPPED' },
  '반품 도착 확인': { make: returning, route: ARRIVE, did: /도착/, act: (s) => confirmReturn(s, LAST), after: 'RETURN_RECEIVED' },
  '반품 거절': { make: returning, route: REJECT, did: /거절/, act: async (s) => (await writeRejection(s, LAST), s.click(rejectGo(s))), after: 'DISPUTED' },
  '송장 파일': {
    make: itemOf, did: /반영/, after: 'SHIPPED',
    act: async (s) => {
      const input = () => inMain(s, (n) => n.tag === 'input' && n.getAttribute('type') === 'file');
      if (input().length === 0) await s.click(button(s, '파일로 여러 건 등록'));
      await s.attach(input()[0], fileOf(csv(`${itemId(LAST)},CJ,${NUM}`)));
      await s.until(() => !isOff(button(s, '파일 등록하기')), '파일 읽기');
      await s.click(button(s, '파일 등록하기'));
    },
  },
};
for (const [i, [what, { make, act, did, after }]] of Object.entries(ACTIONS).entries()) {
  test(`MS-09 ①-${i + 1} ${what} 뒤에 보던 만큼 다시 읽고, 그동안 목록이 사라지지 않는다`, async (t) => {
    const s = await open(t, { items: range(MANY, make) });
    await readAll(s);
    const before = queries(s, ITEMS).length;
    const start = s.frames.length;
    // 다시 읽는 답을 붙잡아 둔다. 답이 바로 오면 잠깐 사라지는 것을 보지 못한다
    const answer = held(s.real[ITEMS]);
    s.server.routes[ITEMS] = answer;
    await act(s);
    await s.until(() => queries(s, ITEMS).length > before && did.test(doneSaid(s) || s.shownText()), '처리와 다시 읽기');
    await s.settle();
    assert.deepEqual(listed(s), range(MANY, (n) => n), '다시 읽는 동안 목록이 사라졌다');
    answer.release();
    await s.until(() => queries(s, ITEMS).length > before + 1, '둘째 쪽');
    await s.settle();
    assert.equal(s.db.items[LAST - 1].status, after);
    assert.deepEqual(listed(s), range(MANY, (n) => n), '보던 줄이 줄었다');
    assert.ok(s.frames.slice(start).every(frameHasList), '다시 읽는 동안 목록이 사라졌다');
    assert.equal(buttons(s, MORE).length, 0);
    const [row] = inMain(s, (n) => ['tr', 'li'].includes(n.tag) && textOf(n).includes(thing(LAST)));
    assert.match(textOf(row), { SHIPPED: /배송 중/, RETURN_RECEIVED: /도착 확인/, DISPUTED: /분쟁/ }[after], '새 상태가 아니다');
    assert.equal(alertsShown(s), '');
  });

  test(`MS-09 ②-${i + 1} ${what}은(는) 됐는데 다시 읽기가 실패하면, 됐다고 알리고 목록에만 실패를 보인다`, async (t) => {
    const s = await open(t, { items: range(MANY, make) });
    await readAll(s);
    s.server.routes[ITEMS] = status(500);
    await act(s);
    await waitAlert(s, /목록|불러오|읽/, '목록 실패');
    await s.settle();
    assert.match(doneSaid(s) || s.shownText(), did);
    assert.doesNotMatch(s.shownText(), /(등록|확인|거절|처리)하지 못했/);
    const writes = s.server.writes().length;
    s.server.routes[ITEMS] = s.real[ITEMS];
    await s.click(buttons(s, AGAIN).find((b) => /불러오|읽/.test(nameOf(b))) ?? buttons(s, AGAIN)[0]);
    await s.until(() => alertsShown(s) === '' && listed(s).length > 0, '목록');
    assert.equal(s.server.writes().length, writes, '목록을 다시 읽으려다 또 처리했다');
  });
}

test('MS-09 ④ 처리한 뒤 다시 읽다가 뒤쪽만 실패하면, 목록이 말없이 줄지 않는다', async (t) => {
  const s = await open(t, { items: range(MANY, itemOf) });
  await readAll(s);
  await writeInvoice(s, 7, NUM);
  s.server.routes[ITEMS] = (req) => (new URLSearchParams(req.query).has('cursor') ? status(500)() : s.real[ITEMS](req));
  await pressInvoice(s);
  await s.until(() => doneSaid(s) !== '', '성공');
  await s.settle();
  assert.ok(alertsShown(s) !== '' || buttons(s, MORE).length > 0, `${MANY}줄이던 목록이 ${listed(s).length}줄로 말없이 줄었다`);
  // 되면 끝까지 다시 볼 수 있다
  s.server.routes[ITEMS] = s.real[ITEMS];
  const again = buttons(s, AGAIN).find((b) => b.tag === 'button' && /불러오|읽/.test(nameOf(b)));
  if (again) await s.click(again);
  await s.settle();
  await readAll(s);
  assert.deepEqual(listed(s), range(MANY, (n) => n));
  assert.equal(alertsShown(s), '');
});

test('MS-09 ③ 상태로 거른 목록에서는 처리한 줄만 빠지고 나머지는 보던 그대로다', async (t) => {
  const s = await open(t, { items: range(MANY, itemOf) });
  await s.change(select(s, '상태'), 'READY');
  await ready(s);
  await readAll(s);
  await writeInvoice(s, 7, NUM);
  await pressInvoice(s);
  await s.until(() => !listed(s).includes(7), '처리한 줄');
  await s.settle();
  assert.deepEqual(listed(s), range(MANY, (n) => n).filter((n) => n !== 7));
});

/* ---------- MS-10 송장 한 건 ---------- */

test('MS-10 ① 고른 주문의 판과 고른 택배사로 그 주문에만 보내고, 끝나면 적던 번호를 비운다', async (t) => {
  const s = await open(t);
  await writeInvoice(s, 3, NUM);
  await pressInvoice(s);
  await s.until(() => doneSaid(s) !== '', '성공');
  assert.deepEqual(puts(s), [[itemId(3), '"3"', 'HANJIN', NUM]]);
  assert.equal(field(s, NUMBER).value, '');
});

test('MS-10 ② 412면 다른 사람이 먼저 고쳤다고 알리고 다시 읽는다. 적던 번호는 남고, 다시 누르면 새 판으로 같은 주문에 간다', async (t) => {
  const s = await open(t);
  await writeInvoice(s, 3, NUM);
  Object.assign(s.db.items[2], { version: 9, status: 'SHIPPED', trackingCarrier: 'POST', trackingNo: '99990000111' });
  await pressInvoice(s);
  await waitAlert(s, /먼저 고쳤/, '412');
  await says(s, '99990000111', '다른 사람이 넣은 송장');
  assert.equal(field(s, NUMBER).value, NUM);
  assert.equal(chosenValue(orderSelect(s)), itemId(3));
  assert.equal(shownChoice(select(s, /^택배사/)), '한진택배');
  assert.equal(puts(s).length, 1, '묻지 않고 덮어썼다');
  await pressInvoice(s);
  await s.until(() => s.db.items[2].trackingNo === NUM, '다시 등록');
  assert.deepEqual(puts(s)[1], [itemId(3), '"9"', 'HANJIN', NUM]);
});

test('MS-10 ③ 409면 상태가 바뀌었다고 알리고 적던 번호는 남는다. 그 주문이 고를 것에서 빠져도 다른 주문에 보내지 않는다', async (t) => {
  const s = await open(t);
  await writeInvoice(s, 3, NUM);
  Object.assign(s.db.items[2], { version: 4, status: 'DELIVERED', trackingCarrier: 'POST', trackingNo: '99990000111' });
  await pressInvoice(s);
  await waitAlert(s, /상태/, '409');
  await s.settle();
  assert.equal(field(s, NUMBER).value, NUM);
  await pressInvoice(s);
  assert.deepEqual(puts(s).filter(([id]) => id !== itemId(3)), [], '다른 주문에 송장이 들어갔다');
  assert.deepEqual(s.db.items.filter((x) => x.trackingNo === NUM), []);
});

test('MS-10 ④ 주문을 고르고 번호를 적는 사이에 목록에서 사라지면, 다시 고르기 전에는 보내지 않는다', async (t) => {
  for (const [what, leave] of [
    ['거르기를 바꿈', async (s) => (await s.change(select(s, '상태'), 'SHIPPED'), ready(s))],
    ['다른 줄을 처리해 목록을 다시 읽음', async (s) => {
      s.db.items[2].status = 'CANCELLED';
      await confirmReturn(s, 9);
      await s.until(() => doneSaid(s) !== '', '반품 확인');
      await s.settle();
    }],
  ]) {
    await t.test(what, async (t2) => {
      const s = await open(t2, { items: [...range(5, itemOf), itemOf(6, { status: 'SHIPPED', trackingCarrier: 'CJ', trackingNo: '55550000111' }), returning(9)] });
      await writeInvoice(s, 3, NUM);
      await leave(s);
      await pressInvoice(s);
      assert.deepEqual(puts(s), [], '고르지 않은 주문에 송장이 들어갔다');
      if (fields(s, NUMBER).length === 0) return;
      // 고르면 그 주문에 보낼 수 있다
      const other = optionsOf(orderSelect(s)).find((o) => o.value !== '' && o.value !== itemId(3));
      await s.change(orderSelect(s), other.value);
      await s.change(field(s, NUMBER), NUM);
      await pressInvoice(s);
      await s.until(() => puts(s).length === 1, '고른 주문');
      assert.equal(puts(s)[0][0], other.value);
    });
  }
});

test('MS-10 ⑤ 두 번 눌러도 한 번만 간다', async (t) => {
  const s = await open(t);
  const answer = held(s.real[SHIP(itemId(3))]);
  s.server.routes[SHIP(itemId(3))] = answer;
  await writeInvoice(s, 3, NUM);
  const go = button(s, SEND);
  await Promise.all([s.click(go), s.click(go)]);
  await pressInvoice(s);
  assert.equal(puts(s).length, 1);
  answer.release();
  await s.until(() => doneSaid(s) !== '', '성공');
});

for (const [i, [what, broken]] of LOSSES.entries()) {
  const n = ['⑥', '⑦', '⑩'][i];
  test(`MS-10 ${n} 서버는 등록했는데 ${what} 답을 잃으면, 등록된 송장이 보이거나 확인하라고 한다`, async (t) => {
    const s = await open(t);
    s.server.routes[SHIP(itemId(3))] = broken(s.real[SHIP(itemId(3))]);
    await writeInvoice(s, 3, NUM);
    await pressInvoice(s);
    await s.until(() => alertsShown(s) !== '' || doneSaid(s) !== '', '알림');
    await s.settle();
    const inList = inMain(s, (x) => ['tr', 'li'].includes(x.tag) && textOf(x).includes(NUM)).length > 0;
    assert.ok(inList || /확인|됐을 수|되었을 수/.test(alertsShown(s)), `등록됐는데 안 됐다고만 한다: ${alertsShown(s)}`);
  });
}

for (const [n, what, answer] of [['⑪', '연결 실패', offline], ['⑫', '500', status(500)]]) {
  test(`MS-10 ${n} 송장이 서버에 들어가지 않은 채 ${what}이면 등록했다고 하지 않고, 적던 것을 두고 알린다`, async (t) => {
    const s = await open(t, { routes: { [SHIP(itemId(3))]: answer } });
    await writeInvoice(s, 3, NUM);
    await pressInvoice(s);
    await waitAlert(s, /./, what);
    await s.settle();
    assert.equal(doneSaid(s), '', '들어가지 않은 송장을 됐다고 했다');
    assert.deepEqual([field(s, NUMBER).value, chosenValue(orderSelect(s)), shownChoice(select(s, /^택배사/))], [NUM, itemId(3), '한진택배']);
    s.server.routes[SHIP(itemId(3))] = s.real[SHIP(itemId(3))];
    await pressInvoice(s);
    await s.until(() => s.db.items[2].trackingNo === NUM, '다시 등록');
  });
}

/** 줄의 [송장 등록] 대신 고르기 칸으로 고른다 */
async function writeInvoiceByField(s, n, number) {
  await s.change(orderSelect(s), itemId(n));
  await pickCarrier(s);
  await s.change(field(s, NUMBER), number);
}
// RV-13(docs/lanes/lane2-cleanup.md R-1150): 줄의 버튼으로 고른 때만 보던 것을 고르기 칸으로 고른 때까지 본다
for (const [n, how, write] of [['⑬', '줄의 버튼', writeInvoice], ['⑬-2', '고르기 칸', writeInvoiceByField]]) test(`MS-10 ${n} ${how}으로 골라 송장을 적는 사이 다른 줄을 처리해 목록이 다시 읽혔고 그동안 남이 그 주문에 송장을 넣었으면, 모르고 덮지 않는다`, async (t) => {
  const s = await open(t, { items: [...range(5, itemOf), returning(9)] });
  await write(s, 3, NUM);
  const THEIRS = '99990000111';
  Object.assign(s.db.items[2], { version: 9, status: 'SHIPPED', trackingCarrier: 'POST', trackingNo: THEIRS });
  await confirmReturn(s, 9);
  await s.until(() => s.db.items[5].status === 'RETURN_RECEIVED' && inMain(s, (n) => n.tag === 'tr' && textOf(n).includes(THEIRS)).length > 0, '다시 읽은 목록');
  await s.settle();
  // 바뀌었다고 먼저 알렸으면 알고 덮는 것이라 새 판으로 보내도 된다. 알리지 않았으면 고른 때의 판이 가서 412를 받아야 한다
  if (/바뀌|먼저 고|다른 (사람|곳)/.test(alertsShown(s))) return;
  await pressInvoice(s);
  await s.settle();
  assert.equal(s.db.items[2].trackingNo, THEIRS, '남이 넣은 송장을 모르고 덮었다');
  assert.match(alertsShown(s), /먼저 고쳤|바뀌/);
  assert.equal(field(s, NUMBER).value, NUM);
});

test('MS-10 ⑧ 틀린 번호는 보내지 않고 까닭을 보인다', async (t) => {
  const s = await open(t);
  for (const wrong of ['', '1234', '6880 0000 0123 가']) {
    await writeInvoice(s, 3, wrong);
    await pressInvoice(s);
    assert.match(complaint(s), /송장 번호/);
  }
  assert.deepEqual(puts(s), []);
});

test('MS-10 ⑨ 상품·수량·받는 분이 같은 주문 둘은 목록과 고르기 칸에서 다른 글로 보이고, 둘째를 고르면 둘째에만 간다', async (t) => {
  // 상품·수량·받는 분까지 같으면 남는 구별은 주문 번호뿐이다
  const same = { productName: thing(1), orderedAt: '2026-12-20T00:00:00.000Z' };
  const twins = [itemOf(1, { ...same, orderId: '0194a2b3-1c2d-7a11-8e01-5f3a9c0d1e22' }), itemOf(2, { ...same, orderId: '0194a2b3-6f7e-7b34-9f52-77bb01aa42c9' })];
  for (const [how, pickOrder] of [
    ['줄의 버튼', (s) => s.click(inMain(s, (n) => n.tag === 'button' && nameOf(n) === '송장 등록' && n.closest('tr') !== null)[1])],
    ['고르기 칸', (s) => s.change(orderSelect(s), optionsOf(orderSelect(s)).filter((o) => o.text.includes(thing(1)))[1].value)],
  ]) {
    await t.test(how, async (t2) => {
      const s = await open(t2, { items: twins });
      for (const tag of ['tr', 'li']) {
        const rows = inMain(s, (n) => n.tag === tag && textOf(n).includes(thing(1))).map((n) => squash(textOf(n)));
        assert.equal(new Set(rows).size, rows.length, `목록에서 두 주문이 같은 글이다: ${rows[0]}`);
      }
      const options = optionsOf(orderSelect(s)).filter((o) => o.text.includes(thing(1))).map((o) => o.text);
      assert.equal(options.length, 2);
      assert.notEqual(options[0], options[1], `고르기 칸에서 두 주문이 같은 글이다: ${options[0]}`);
      // 사람이 읽는 번호를 보이고 내부 주문 ID는 보이지 않는다
      for (const [i, order] of twins.entries()) assert.ok(options[i].includes(order.orderNumber));
      assert.ok(!s.shownText().includes('0194a2b3'));
      await pickOrder(s);
      await pickCarrier(s);
      await s.change(field(s, NUMBER), NUM);
      await pressInvoice(s);
      await s.until(() => doneSaid(s) !== '', '성공');
      assert.deepEqual(puts(s), [[itemId(2), '"3"', 'HANJIN', NUM]]);
    });
  }
});

/* ---------- MS-11 반품 ---------- */

test('MS-11 ① 반품 도착 확인은 환급이 시작된다고 알리며 한 번 묻는다. 그만두면 보내지 않는다', async (t) => {
  const s = await open(t, { items: [returning(1), returning(2)] });
  const box = await askedFirst(s, rowButton(s, 2, /도착 확인/));
  assert.match(textOf(box), /환급/);
  assert.ok(textOf(box).includes(thing(2)), '어느 상품인지 알 수 없다');
  await cancelDialog(s);
  assert.equal(dialogs(s).length, 0);
  assert.deepEqual(s.server.writes(), []);
  await confirmReturn(s, 2);
  await s.until(() => doneSaid(s) !== '', '성공');
  assert.deepEqual(s.server.writes(), [ARRIVE(itemId(2))]);
  assert.deepEqual(s.db.items.map((x) => x.status), ['RETURN_REQUESTED', 'RETURN_RECEIVED']);
});

test('MS-11 ② 거절 사유는 고르지 않은 채 열리고, 사유나 근거가 없으면 보내지 않고 까닭을 보인다', async (t) => {
  const s = await open(t, { items: [returning(1), returning(2)] });
  await s.click(rowButton(s, 1, /^거절$/));
  assert.equal(reasonRadios(s).length, 2);
  assert.equal(chosen(s), 0, '사유가 이미 골라져 있다');
  await s.change(evidence(s), '포장이 뜯기고 얼룩이 있습니다');
  const go = rejectGo(s);
  if (!isOff(go)) {
    await s.click(go);
    assert.match(complaint(s), /사유/);
  }
  await s.check(reasonRadios(s)[1]);
  await s.change(evidence(s), '  ');
  if (!isOff(rejectGo(s))) {
    await s.click(rejectGo(s));
    assert.match(complaint(s), /근거/);
  }
  assert.deepEqual(s.server.writes(), []);
  await s.change(evidence(s), '포장이 뜯기고 얼룩이 있습니다');
  await s.click(rejectGo(s));
  await s.until(() => doneSaid(s) !== '', '성공');
  assert.deepEqual(callsOf(s, REJECT(itemId(1))).map((c) => JSON.parse(c.body)), [{ reasonCode: 'VALUE_LOST_BY_USE', evidence: '포장이 뜯기고 얼룩이 있습니다' }]);
});

test('MS-11 ③ 닫고(버튼이나 Esc) 다시 열면 사유와 근거가 비어 있다. 앞 주문의 것이 따라오지 않는다', async (t) => {
  const s = await open(t, { items: [returning(1), returning(2)] });
  for (const how of ['버튼', 'Esc']) {
    for (const next of [2, 1, 1]) {
      await writeRejection(s, 1, '앞 주문의 근거');
      if (how === 'Esc') {
        evidence(s).focus();
        await s.key('Escape');
      } else await cancelDialog(s);
      assert.equal(dialogs(s).length, 0, '닫히지 않았다');
      await s.click(rowButton(s, next, /^거절$/));
      assert.equal(dialogs(s).length, 1, `${how}로 닫은 뒤 다시 열리지 않는다`);
      assert.ok(textOf(dialog(s)).includes(thing(next)));
      assert.deepEqual([chosen(s), evidence(s).value], [0, '']);
      await cancelDialog(s);
    }
  }
});

const RETURNS = [
  ['도착 확인', ARRIVE, (s, n) => confirmReturn(s, n), 'RETURN_RECEIVED'],
  ['거절', REJECT, async (s, n) => {
    if (dialogs(s).length === 0) await writeRejection(s, n);
    await s.click(rejectGo(s));
  }, 'DISPUTED'],
];
const closeAny = async (s) => {
  if (dialogs(s).length > 0) await cancelDialog(s);
};
for (const [i, [what, route, act, after]] of RETURNS.entries()) {
  for (const [j, [how, broken]] of LOSSES.entries()) {
    test(`MS-11 ④-${i * 3 + j + 1} 서버는 처리했는데 ${how} 답을 잃으면, 창을 닫고 다시 ${what}해도 같은 멱등 키를 써서 됐다고 한다`, async (t) => {
      const s = await open(t, { items: [returning(1), returning(2)] });
      s.server.routes[route(itemId(1))] = broken(s.real[route(itemId(1))]);
      // 목록은 옛것이 남는다: 다시 읽어도 앞의 상태가 온다
      const stale = structuredClone(s.db.items);
      s.server.routes[ITEMS] = () => new Response(JSON.stringify({ items: stale, nextCursor: null }), { headers: { 'content-type': 'application/json' } });
      await act(s, 1);
      await waitAlert(s, /./, '답을 잃음');
      await closeAny(s);
      s.server.routes[route(itemId(1))] = s.real[route(itemId(1))];
      s.server.routes[ITEMS] = s.real[ITEMS];
      await act(s, 1);
      await s.until(() => doneSaid(s) !== '', '성공');
      assert.equal(alertsShown(s), '');
      assert.equal(distinctKeys(s, route(itemId(1))).length, 1, '다시 보내며 새 키를 만들었다');
      assert.equal(s.db.items[0].status, after);
    });
  }

  test(`MS-11 ⑤-${i + 1} ${what}의 답을 잃고 다른 주문을 처리한 뒤 돌아와도 첫 주문의 멱등 키를 쓰고, 주문끼리는 키가 다르다`, async (t) => {
    const s = await open(t, { items: [returning(1), returning(2)] });
    s.server.routes[route(itemId(1))] = offline;
    await act(s, 1);
    await waitAlert(s, /./, '연결 실패');
    await closeAny(s);
    await act(s, 2);
    await s.until(() => doneSaid(s) !== '' && s.db.items[1].status === after, '다른 주문');
    s.server.routes[route(itemId(1))] = s.real[route(itemId(1))];
    await s.settle();
    await act(s, 1);
    await s.until(() => s.db.items[0].status === after, '첫 주문');
    assert.equal(distinctKeys(s, route(itemId(1))).length, 1);
    assert.notEqual(distinctKeys(s, route(itemId(1)))[0], distinctKeys(s, route(itemId(2)))[0]);
  });

  test(`MS-11 ⑥-${i + 1} ${what}은(는) 두 번 눌러도 한 번만 간다`, async (t) => {
    const s = await open(t, { items: [returning(1), returning(2)] });
    const answer = held(s.real[route(itemId(1))]);
    s.server.routes[route(itemId(1))] = answer;
    await act(s, 1);
    for (const b of dialogs(s).length > 0 ? flat(dialog(s)).filter((n) => n.tag === 'button' && !/닫기|취소/.test(nameOf(n))) : []) await s.click(b);
    assert.equal(keysOf(s, route(itemId(1))).length, 1);
    answer.release();
    await s.until(() => doneSaid(s) !== '', '성공');
    assert.equal(keysOf(s, route(itemId(1))).length, 1);
  });

  test(`MS-11 ⑦-${i + 1} ${what}이(가) 409면 상태가 바뀌었다고 알린다`, async (t) => {
    const s = await open(t, { items: [returning(1), returning(2)], routes: { [route(itemId(1))]: STATE_CONFLICT } });
    await act(s, 1);
    await waitAlert(s, /상태/, '409');
    assert.equal(doneSaid(s), '');
  });
}

test('MS-11 ⑧ 거절의 근거를 고쳐 다시 보내면 새 키다(같은 키로 다른 본문을 보내면 서버가 422로 막는다)', async (t) => {
  const s = await open(t, { items: [returning(1)] });
  s.server.routes[REJECT(itemId(1))] = offline;
  await writeRejection(s, 1);
  await s.click(rejectGo(s));
  await waitAlert(s, /./, '연결 실패');
  await closeAny(s);
  s.server.routes[REJECT(itemId(1))] = s.real[REJECT(itemId(1))];
  await writeRejection(s, 1, '고쳐 적은 근거');
  await s.click(rejectGo(s));
  await s.until(() => doneSaid(s) !== '', '성공');
  assert.equal(distinctKeys(s, REJECT(itemId(1))).length, 2);
});

/* ---------- MS-21 휴대폰 ---------- */

const openPhone = (t, options = {}, rest = PHONE) => openMerch(t, 'ship', { items: [itemOf(1), returning(2), pickupItem(3)], ...options }, rest).then(async (s) => (await ready(s), s));
/** 지금 폭에 보이는 주문의 줄이나 카드 */
const rows = (s) => inMain(s, (n) => ['tr', 'li'].includes(n.tag) && !n.closest('[aria-modal]') && /기념품 \d+호/.test(textOf(n)));
const numbers = (s) => rows(s).map((n) => Number(/기념품 (\d+)호/.exec(textOf(n))[1]));

test('MS-21 ① 휴대폰에서 주문이 카드로 보인다: 상품·주문 번호·받는 분·상태·송장. 표는 보이지 않는다', async (t) => {
  const s = await openPhone(t, { items: [itemOf(1, { optionSummary: '색상: 인디고', quantity: 2, orderId: '0194a2b3-1c2d-7a11-8e01-5f3a9c0d1e22' }), returning(2), itemOf(3, { productName: thing(1), orderedAt: itemOf(1).orderedAt, optionSummary: '색상: 인디고', quantity: 2, orderId: '0194a2b3-6f7e-7b34-9f52-77bb01aa42c9' })] });
  assert.equal(inMain(s, (n) => n.tag === 'table').length, 0);
  assert.deepEqual(numbers(s), [1, 2, 1]);
  const [first, second, twin] = rows(s).map((n) => squash(textOf(n)));
  for (const words of ['색상: 인디고', /2\s?개/, '배송 준비', '김*민', '010-****-1234']) assert.match(first, words instanceof RegExp ? words : new RegExp(words.replaceAll('*', '\\*')));
  assert.match(second, /반품 요청/);
  assert.match(second, /770000002/);
  assert.ok(first.includes(orderNumber(1)), '주문 번호가 없다');
  assert.notEqual(first, twin, '주문 번호만 다른 주문 둘이 같은 카드로 보인다');
  assert.doesNotMatch(s.shownText(), RAW);
});

test('MS-21 ② 휴대폰 카드에는 표보다 많은 개인정보가 없다. 가린 이름과 연락처뿐이고, 보유 기간이 지나 값이 없으면 아무것도 없다', async (t) => {
  // 글에서 개인정보로 보이는 것: 가린 이름과 전화(가리지 않은 전화도 걸린다). 주소는 서버가 싣지 않는다
  const personal = (n) => [...textOf(n).matchAll(/[가-힣]\*+[가-힣]?|01\d-[\d*]+-[\d*]+/g)].map((m) => m[0]).toSorted();
  const items = [itemOf(1), itemOf(2, { status: 'DELIVERED', recipient: null }), pickupItem(3)];
  const seen = {};
  for (const [name, at] of [['표', { width: 1280 }], ['카드', PHONE]]) {
    await t.test(name, async (t2) => {
      const s = await openPhone(t2, { items }, at);
      seen[name] = rows(s).map(personal);
    });
  }
  assert.deepEqual(seen['카드'], [['010-****-1234', '김*민'], [], []]);
  assert.deepEqual(seen['카드'], seen['표']);
});

test('MS-21 ③ 휴대폰에서도 [ 더 보기 ]로 끝까지 이어 본다. 두 번 눌러도 한 번만 간다', async (t) => {
  const s = await openPhone(t, { items: range(MANY, itemOf) });
  const first = numbers(s);
  assert.ok(first.length > 0 && first.length < MANY);
  const more = button(s, MORE);
  await Promise.all([s.click(more), s.click(more)]);
  await s.settle();
  assert.equal(queries(s, ITEMS).length, 2);
  await readAll(s);
  assert.deepEqual(numbers(s), range(MANY, (n) => n));
});

test('MS-21 ④ 휴대폰에서 반품 도착을 확인한다. 한 번 묻고, 두 번 눌러도 한 번만 가고, 카드의 상태가 바뀐다', async (t) => {
  const s = await openPhone(t);
  const box = await askedFirst(s, rowButton(s, 2, /도착 확인/));
  assert.match(textOf(box), /환급/);
  await cancelDialog(s);
  assert.deepEqual(s.server.writes(), []);
  const answer = held(s.real[ARRIVE(itemId(2))]);
  s.server.routes[ARRIVE(itemId(2))] = answer;
  await confirmReturn(s, 2);
  for (const b of dialogs(s).length > 0 ? flat(dialog(s)).filter((n) => n.tag === 'button' && !/닫기|취소/.test(nameOf(n))) : []) await s.click(b);
  assert.deepEqual(s.server.writes(), [ARRIVE(itemId(2))]);
  answer.release();
  await s.until(() => doneSaid(s) !== '', '성공');
  await s.settle();
  assert.match(textOf(rows(s)[1]), /도착 확인/);
  assert.equal(inMain(s, (n) => n.tag === 'button' && /도착 확인/.test(nameOf(n))).length, 0, '확인한 주문을 또 확인할 수 있다');
  assert.deepEqual(s.server.writes(), [ARRIVE(itemId(2))]);
});

test('MS-21 ⑤ 휴대폰에서 확인의 답을 잃고 다시 눌러도 같은 멱등 키를 써서 됐다고 한다', async (t) => {
  const s = await openPhone(t);
  const stale = structuredClone(s.db.items);
  s.server.routes[ITEMS] = () => new Response(JSON.stringify({ items: stale, nextCursor: null }), { headers: { 'content-type': 'application/json' } });
  s.server.routes[ARRIVE(itemId(2))] = LOSSES[0][1](s.real[ARRIVE(itemId(2))]);
  await confirmReturn(s, 2);
  await waitAlert(s, /./, '답을 잃음');
  await closeAny(s);
  s.server.routes[ARRIVE(itemId(2))] = s.real[ARRIVE(itemId(2))];
  s.server.routes[ITEMS] = s.real[ITEMS];
  await confirmReturn(s, 2);
  await s.until(() => doneSaid(s) !== '', '성공');
  assert.equal(distinctKeys(s, ARRIVE(itemId(2))).length, 1);
});

/** 큰 화면에서만 하는 일의 버튼과 칸 */
const bigOnly = (s) =>
  inMain(s, (n) => (n.tag === 'button' && /^송장 등록|파일로 여러 건 등록|파일 등록하기|거절|배송 명단 내려받기/.test(nameOf(n))) || (n.tag === 'input' && n.getAttribute('type') === 'file') || (['input', 'select'].includes(n.tag) && /송장 번호|^택배사|^주문( |$)/.test(fieldName(s, n)))).map((n) => `${n.tag} ${nameOf(n) || fieldName(s, n)}`);

test('MS-21 ⑥ 송장 등록(파일 포함)·반품 거절·명단 내려받기는 휴대폰에 없고 안내 카드가 있다. 카드의 [링크 복사]는 이 화면의 주소를 복사한다', async (t) => {
  const copied = [];
  Object.defineProperty(globalThis.navigator, 'clipboard', { value: { writeText: async (text) => void copied.push(text) }, configurable: true });
  t.after(() => delete globalThis.navigator.clipboard);
  const s = await openPhone(t);
  assert.deepEqual(bigOnly(s), []);
  const [notice] = bigScreenNotices(s);
  assert.ok(notice, `안내 카드가 없다: ${s.shownText()}`);
  await s.click(flat(notice).find((n) => n.tag === 'button' && /링크 복사/.test(nameOf(n))));
  assert.equal(copied.length, 1);
  const to = new URL(copied[0]);
  assert.deepEqual([to.origin, to.pathname, to.searchParams.get('tab')], ['https://partner.peaket.example', '/products', 'ship']);
});

test('MS-21 ⑦ 태블릿에서는 큰 화면의 일이 모두 있고 휴대폰 안내 카드는 없다', async (t) => {
  const s = await openPhone(t, {}, TABLET);
  const found = bigOnly(s).join(' | ');
  for (const words of ['송장 등록', '파일로 여러 건 등록', '거절', '배송 명단 내려받기']) assert.ok(found.includes(words), `${words}이(가) 없다: ${found}`);
  assert.equal(bigScreenNotices(s).length, 0);
});

/* ---------- MS-17·MS-18 ---------- */

test('MS-17 ① 배송 화면의 글에 서비스 이름·코드·API라는 말이 없다. 주소는 [배송지 보기]로 보고 볼 때마다 기록된다고 한다', async (t) => {
  const s = await open(t, { items: [itemOf(1), returning(2), pickupItem(3), itemOf(4, { status: 'DISPUTED', returnReason: 'DEFECT_OR_MISMATCH' })] });
  const words = s.shownText();
  assert.doesNotMatch(words, RAW);
  assert.doesNotMatch(words, /API/);
  assert.match(words, /주소[^.]*배송지 보기[^.]*접속기록/);
});

test('MS-18 ① 실무자는 배송 명단 내려받기만 꺼져 있고 까닭이 보인다. 송장·반품·수령·파일은 된다', async (t) => {
  const s = await open(t, { items: [itemOf(1), returning(2), returning(3)], member: true });
  await s.settle();
  const download = buttons(s, /배송 명단 내려받기/).find((n) => n.tag === 'button');
  assert.match(squash(s.described(download)), /관리자/);
  assert.equal(await isDead(s, download), true);
  await writeInvoice(s, 1, NUM);
  await pressInvoice(s);
  await s.until(() => s.db.items[0].trackingNo === NUM, '송장');
  await confirmReturn(s, 2);
  await s.until(() => s.db.items[1].status === 'RETURN_RECEIVED', '도착 확인');
  await writeRejection(s, 3);
  await s.click(rejectGo(s));
  await s.until(() => s.db.items[2].status === 'DISPUTED', '거절');
  for (const name of ['현장 수령 확인', '파일로 여러 건 등록']) for (const b of buttons(s, name)) assert.equal(isOff(b), false, name);
});

for (const [i, [what, { make, route, act }]] of Object.entries(ACTIONS).filter(([, a]) => a.route).entries()) {
  test(`MS-18 ②-${i + 1} ${what}이(가) 403이면 할 수 없는 까닭을 알린다`, async (t) => {
    const s = await open(t, { items: range(MANY, make), routes: { [route(itemId(LAST))]: FORBIDDEN } });
    await readAll(s);
    await act(s);
    await waitAlert(s, /권한|관리자|할 수 없/, '403');
    assert.equal(doneSaid(s), '');
  });
}

/* ---------- 보낼 수 없음(ADR-0674) ---------- */

const CANCEL = (n) => `POST /v1/partner/merch-orders/${itemOf(n).orderId}/cancellations`;

test('POL-016 ADR-0674 보내기 전의 상품을 보낼 수 없다고 하면 묻고, 그 상품만 취소한 뒤 목록을 다시 읽는다', async (t) => {
  const s = await open(t);
  s.server.routes[CANCEL(2)] = (req) => {
    s.db.items = s.db.items.filter((x) => x.itemId !== itemId(2));
    return new Response(JSON.stringify({ itemIds: JSON.parse(req.body).itemIds, refundAmount: 45_000, status: 'REFUND_PENDING' }), { headers: { 'content-type': 'application/json' } });
  };
  await askedFirst(s, rowButton(s, 2, /보낼 수 없음/));
  await s.click(button(s, '취소하고 환급하기', dialog(s)));
  await s.until(() => /주문을 취소했습니다/.test(doneSaid(s)), '취소했다는 글');
  assert.deepEqual(callsOf(s, CANCEL(2)).map((c) => JSON.parse(c.body)), [{ itemIds: [itemId(2)] }]);
  await s.until(() => !listed(s).includes(2), '다시 읽은 목록');
});

const cancelAnswer = (itemIds) => new Response(JSON.stringify({ itemIds, refundAmount: 45_000, status: 'REFUND_PENDING' }), { headers: { 'content-type': 'application/json' } });
const scopes = (s) => s.shown((n) => n.tag === 'input' && n.props.type === 'radio' && dialog(s).contains(n));

test('POL-016 ADR-0674 이 주문의 상품을 모두 고르면 항목을 적지 않고 주문 전체를 취소한다', async (t) => {
  const s = await open(t);
  s.server.routes[CANCEL(2)] = () => cancelAnswer([itemId(2)]);
  await askedFirst(s, rowButton(s, 2, /보낼 수 없음/));
  assert.deepEqual(scopes(s).map((r) => r.props.checked), [true, false]);
  await s.check(scopes(s)[1]);
  await s.click(button(s, '취소하고 환급하기', dialog(s)));
  await s.until(() => /주문을 취소했습니다/.test(doneSaid(s)), '취소했다는 글');
  assert.deepEqual(callsOf(s, CANCEL(2)).map((c) => JSON.parse(c.body)), [{}]);
});

test('POL-016 ADR-0674 결제대금예치 주문은 모두 취소만 고를 수 있다', async (t) => {
  const s = await open(t, { items: [{ ...itemOf(2), escrow: true }] });
  s.server.routes[CANCEL(2)] = () => cancelAnswer([itemId(2)]);
  const box = await askedFirst(s, rowButton(s, 2, /보낼 수 없음/));
  assert.equal(scopes(s).length, 0);
  assert.match(textOf(box), /상품을 나눠 취소할 수 없/);
  await s.click(button(s, '취소하고 환급하기', dialog(s)));
  await s.until(() => /주문을 취소했습니다/.test(doneSaid(s)), '취소했다는 글');
  assert.deepEqual(callsOf(s, CANCEL(2)).map((c) => JSON.parse(c.body)), [{}]);
});

test('POL-016 ADR-0674 예치인 줄 모르고 하나만 취소하려다 거절되면 창을 닫지 않고 모두 취소를 권한다', async (t) => {
  const s = await open(t);
  s.server.routes[CANCEL(2)] = (req) => (JSON.parse(req.body).itemIds ? status(409, 'escrow-partial-not-allowed')() : cancelAnswer([itemId(2)]));
  await askedFirst(s, rowButton(s, 2, /보낼 수 없음/));
  await s.click(button(s, '취소하고 환급하기', dialog(s)));
  await s.until(() => dialog(s) && /상품을 나눠 취소할 수 없/.test(textOf(dialog(s))), '모두 취소를 권하는 글');
  await s.click(button(s, '취소하고 환급하기', dialog(s)));
  await s.until(() => /주문을 취소했습니다/.test(doneSaid(s)), '취소했다는 글');
  assert.deepEqual(callsOf(s, CANCEL(2)).map((c) => JSON.parse(c.body)), [{ itemIds: [itemId(2)] }, {}]);
});

test('POL-016 ADR-0674 그사이 보냈거나 팬이 먼저 취소했으면(409) 까닭을 알리고 목록을 다시 읽는다', async (t) => {
  const s = await open(t);
  s.server.routes[CANCEL(2)] = status(409, 'merch-cancel-not-allowed');
  const before = queries(s, ITEMS).length;
  await askedFirst(s, rowButton(s, 2, /보낼 수 없음/));
  await s.click(button(s, '취소하고 환급하기', dialog(s)));
  await waitAlert(s, /구매자가 먼저 취소한 상품/);
  await s.until(() => queries(s, ITEMS).length > before, '다시 읽기');
});

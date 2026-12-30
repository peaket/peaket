// 상품 만들기·고치기(SCR-023, d5 §6.6, openapi createPartnerProduct·updatePartnerProduct). 계획 FEAT-partner-merch-screens-2026-12-23 MS-12~MS-14.
// 콘솔의 /products/new와 /products/[id]를 실제로 연다. 만들기는 멱등 키를 싣는다(계획 FEAT-partner-merch-money-2026-12-23 MV-11·MV-12).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { held, isOff, offline, ok, optionsOf, status } from '../../shared/lib/render.test.harness.mjs';
import { dialog, fill, goOn, says } from '../../shared/lib/render.test.auth.mjs';
import { cancelDialog, choose, chosenValue, detailOf, eventOf, inMain, select, shownChoice, waitAlert } from '../../shared/lib/render.test.event.mjs';
import {
  AGAIN, alertsShown, button, buttons, callsOf, complaint, CREATE, dialogs, distinctKeys, eventId, field, FORBIDDEN, IN_PROGRESS, LOADING, LOSSES, MORE, openMerch, PRODUCT, PRODUCTION, productionId, PRODUCTIONS, productId, productionOf, productOf, range, squash, textOf, UPDATE,
} from '../../shared/lib/render.test.merch.mjs';

const NAME = /^상품명/;
const PRICE = /^가격/;
const ADDRESS = /^반품 받을 주소/;
const STOCK = /^한정 수량/;
const TYPE = /^상품 유형/;
const STATUS = '저장 상태';
const PRODUCTION_FIELD = /^연결 공연/;
const EVENT_FIELD = /^연결 회차/;

/** 보내기 버튼: 폼의 submit */
const submitButton = (s) => {
  const found = inMain(s, (n) => n.tag === 'button' && n.getAttribute('type') === 'submit');
  assert.equal(found.length, 1, '저장 버튼이 하나가 아니다');
  return found[0];
};
const save = (s) => s.click(submitButton(s));
const creates = (s) => callsOf(s, CREATE).length;
const patches = (s, id = productId(1)) => callsOf(s, UPDATE(id)).map((c) => ({ ifMatch: c.headers['if-match'], ...JSON.parse(c.body) }));

async function fillGoods(s, name = '새 응원봉') {
  await fill(s, NAME, name);
  await fill(s, PRICE, '45000');
  await fill(s, ADDRESS, '강가로 1');
}
/** 라우터로 옮겨 간 상품 화면을 연다 */
async function follow(s) {
  s.sync();
  const to = new URL(s.moves.at(-1).replace(/^router:/, ''), 'https://x');
  const id = /^\/products\/([0-9a-f-]{36})$/.exec(to.pathname)?.[1];
  assert.ok(id, `만든 상품의 화면으로 가지 않았다: ${s.moves.join(' | ')}`);
  await s.visit({ pathname: to.pathname, search: to.search, file: 'products/[id]/page.tsx', params: { id } });
  await s.until(() => s.shownText().includes('상품 고치기') && !LOADING.test(s.shownText()), '고치기 화면');
  return id;
}
/** 저장한 상태마다의 글 */
const SAID = { DRAFT: /초안으로 저장/, PUBLISHED: /게시했|게시됐|게시되었/, HIDDEN: /숨겼|숨김/ };
const saidOf = (s) => squash(s.shown((n) => n.getAttribute('role') === 'status').map(textOf).join(' | '));

/* ---------- MS-12 만들기 ---------- */

for (const [n, value, others] of [['①', 'DRAFT', ['PUBLISHED']], ['②', 'PUBLISHED', ['DRAFT']]]) {
  test(`MS-12 ${n} ${value}로 만들면 그 상품의 고치기 화면으로 가고, 저장한 상태에 맞는 글이 보인다`, async (t) => {
    const s = await openMerch(t, 'new');
    await fillGoods(s);
    await s.change(select(s, STATUS), value);
    await save(s);
    await s.until(() => s.moves.length > 0, '이동');
    assert.equal(s.moves.length, 1);
    const id = await follow(s);
    assert.equal(id, s.db.products[0].productId);
    assert.equal(s.db.products[0].name, '새 응원봉');
    assert.equal(field(s, NAME).value, '새 응원봉');
    assert.match(saidOf(s), SAID[value]);
    for (const other of others) assert.doesNotMatch(saidOf(s), SAID[other]);
    assert.equal(alertsShown(s), '');
  });
}

test('MS-12 ③ 저장했다는 글은 한 번만 보인다. 떠났다가 돌아오거나 그 주소를 새로 열면 없다', async (t) => {
  let address;
  let made;
  await t.test('돌아오기', async (t2) => {
    const s = await openMerch(t2, 'new');
    await fillGoods(s);
    await save(s);
    await s.until(() => s.moves.length > 0, '이동');
    const id = await follow(s);
    assert.match(saidOf(s), SAID.PUBLISHED);
    made = s.db.products[0];
    address = `${s.window.location.pathname}${s.window.location.search}`;
    await s.visit({ pathname: '/products', file: 'products/page.tsx' });
    await s.visit({ pathname: `/products/${id}`, file: 'products/[id]/page.tsx', params: { id } });
    await s.until(() => s.shownText().includes('상품 고치기') && !LOADING.test(s.shownText()), '고치기 화면');
    assert.doesNotMatch(saidOf(s), SAID.PUBLISHED);
  });
  await t.test('새로 열기', async (t2) => {
    const to = new URL(address, 'https://x');
    const s = await openMerch(t2, made.productId, { products: [made] }, { search: to.search });
    await s.until(() => !LOADING.test(s.shownText()), '고치기 화면');
    assert.doesNotMatch(saidOf(s), SAID.PUBLISHED);
  });
});

test('MS-12 ④ 두 번 눌러도, 답이 온 뒤 화면이 바뀌기 전에 또 눌러도 하나만 생긴다', async (t) => {
  const s = await openMerch(t, 'new');
  const answer = held(s.real[CREATE]);
  s.server.routes[CREATE] = answer;
  await fillGoods(s);
  const go = submitButton(s);
  await Promise.all([s.click(go), s.click(go)]);
  await save(s);
  field(s, NAME).focus();
  await s.key('Enter');
  assert.equal(creates(s), 1);
  answer.release();
  await s.until(() => s.moves.length > 0, '이동');
  const [still] = inMain(s, (n) => n.tag === 'button' && n.getAttribute('type') === 'submit');
  if (still) await s.click(still);
  assert.equal(creates(s), 1, '만든 뒤 남은 폼이 하나를 더 만들었다');
  assert.equal(s.db.products.length, 1);
});

/* ---------- MV-12 답을 잃은 만들기(계획 FEAT-partner-merch-money-2026-12-23) ---------- */
// MS-12 ⑤⑥⑧을 바꾼다. 서버가 멱등 키를 받으므로(MV-11), 같은 내용을 다시 저장하는 것은 더 만드는 일이 아니라 처음 답을 듣는 일이다.

/** 만들기에 실은 키를 누른 차례대로. 클라이언트가 저절로 다시 보낸 것은 같은 키라 하나로 센다 */
const createKeys = (s) => distinctKeys(s, CREATE);
const MAYBE_MADE = /만들어졌을 수|만들어졌는지|이미 만들|저장됐을 수|됐을 수|되었을 수/;
/** 서버는 만들었는데 답을 잃은 폼 */
async function lostForm(t, broken) {
  const s = await openMerch(t, 'new');
  s.server.routes[CREATE] = broken(s.real[CREATE]);
  await fillGoods(s);
  await save(s);
  await waitAlert(s, MAYBE_MADE, '만들어졌을 수 있다는 알림');
  assert.deepEqual(s.moves, []);
  s.server.routes[CREATE] = s.real[CREATE];
  return s;
}

for (const [i, [what, broken]] of LOSSES.entries()) {
  test(`MV-12 ${'①②③'[i]} 서버는 만들었는데 ${what} 답을 잃으면, 같은 내용으로 다시 저장할 때 묻지 않고 같은 키로 보내 그 상품의 고치기 화면으로 간다`, async (t) => {
    const s = await lostForm(t, broken);
    await save(s);
    await s.until(() => s.moves.length > 0, '이동');
    assert.equal(dialogs(s).length, 0);
    assert.equal(s.db.products.length, 1, '같은 상품을 또 만들었다');
    assert.equal(createKeys(s).length, 1, '다시 보내며 새 키를 만들었다');
    assert.match(createKeys(s)[0] ?? '', /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/, '멱등 키를 싣지 않았다');
    assert.equal(await follow(s), s.db.products[0].productId);
    assert.equal(alertsShown(s), '');
  });
}

test('MV-12 ④ 답을 잃은 뒤 내용을 고쳐 저장하면, 이미 만들어졌을 수 있다고 묻고 그러겠다고 하기 전에는 보내지 않는다. 그러겠다고 하면 새 키로 하나 더 만든다', async (t) => {
  const s = await lostForm(t, LOSSES[0][1]);
  await fill(s, PRICE, '46000');
  const before = creates(s);
  await save(s);
  assert.match(textOf(dialog(s)), MAYBE_MADE);
  await cancelDialog(s);
  await s.settle();
  assert.deepEqual([creates(s), s.db.products.length], [before, 1], '그만뒀는데 보냈다');
  assert.match(field(s, PRICE).value, /^46,?000$/, '적은 값을 지웠다');
  await save(s);
  await goOn(s);
  await s.until(() => s.moves.length > 0, '이동');
  assert.deepEqual(s.db.products.map((p) => p.price), [45_000, 46_000]);
  assert.equal(createKeys(s).length, 2);
  assert.equal(await follow(s), s.db.products[1].productId);
});

test('MV-12 ⑤ 고쳤다가 처음 내용으로 되돌려 저장하면 처음 키로 보내 처음 상품으로 간다', async (t) => {
  const s = await lostForm(t, LOSSES[0][1]);
  await fill(s, PRICE, '46000');
  await save(s);
  await cancelDialog(s);
  await fill(s, PRICE, '45000');
  await save(s);
  if (dialogs(s).length > 0) await goOn(s);
  await s.until(() => s.moves.length > 0, '이동');
  assert.deepEqual([s.db.products.length, createKeys(s).length], [1, 1]);
  assert.equal(await follow(s), s.db.products[0].productId);
});

test('MV-12 ⑥ 서버에 닿지 못했거나(연결 실패) 앞 요청을 처리하는 중이어도, 다시 저장하면 상품은 하나다', async (t) => {
  for (const [what, answer] of [['연결 실패', offline], ['처리 중', IN_PROGRESS]]) {
    await t.test(what, async (t2) => {
      const s = await openMerch(t2, 'new', { routes: { [CREATE]: answer } });
      await fillGoods(s);
      await save(s);
      await waitAlert(s, /./, what);
      s.server.routes[CREATE] = s.real[CREATE];
      await save(s);
      await s.until(() => s.moves.length > 0, '이동');
      assert.deepEqual([s.db.products.length, createKeys(s).length], [1, 1]);
    });
  }
});

test('MS-12 ⑦ 거절(422·403)이면 만들어지지 않은 것이라, 적은 값을 두고 고쳐 바로 다시 보낼 수 있다', async (t) => {
  for (const [what, answer, words] of [['422', status(422, 'product-type-invalid'), /유형/], ['403', FORBIDDEN, /권한|관리자|할 수 없/]]) {
    await t.test(what, async (t2) => {
      const s = await openMerch(t2, 'new', { routes: { [CREATE]: answer } });
      await fillGoods(s);
      await save(s);
      await s.until(() => words.test(complaint(s)), what);
      assert.deepEqual(s.moves, []);
      assert.equal(field(s, NAME).value, '새 응원봉');
      s.server.routes[CREATE] = s.real[CREATE];
      await save(s);
      await s.until(() => s.moves.length > 0, '이동');
      assert.equal(s.db.products.length, 1);
    });
  }
});

/* ---------- MS-13 고치기 ---------- */

const openEdit = async (t, over = {}, options = {}) => {
  const s = await openMerch(t, productId(1), { products: [productOf(1, over)], ...options });
  await s.until(() => inMain(s, (n) => n.tag === 'form').length > 0, '고치기 폼');
  return s;
};
const saved = (s, n) => s.until(() => s.db.products[0].version === n && saidOf(s) !== '', `${n}판 저장`);

test('MS-13 ① 고친 뒤 이어서 또 저장할 수 있다. 새 판을 싣는다', async (t) => {
  const s = await openEdit(t);
  await fill(s, NAME, '첫 고침');
  await save(s);
  await saved(s, 4);
  await fill(s, NAME, '둘째 고침');
  await save(s);
  await saved(s, 5);
  assert.deepEqual(patches(s).map((p) => [p.ifMatch, p.name]), [['"3"', '첫 고침'], ['"4"', '둘째 고침']]);
  assert.equal(field(s, NAME).value, '둘째 고침');
  assert.equal(alertsShown(s), '');
});

for (const [n, what, over, value, words, never] of [
  ['②', '초안', { status: 'DRAFT' }, 'DRAFT', SAID.DRAFT, SAID.PUBLISHED],
  ['③', '숨김', {}, 'HIDDEN', SAID.HIDDEN, SAID.PUBLISHED],
  ['④', '게시', { status: 'DRAFT' }, 'PUBLISHED', SAID.PUBLISHED, SAID.DRAFT],
  ['⑤', '판매 시작 전의 게시', { status: 'NOT_STARTED', saleStartsAt: '2099-01-01T00:00:00.000Z' }, 'PUBLISHED', /판매 (전|시작)/, SAID.DRAFT],
]) {
  test(`MS-13 ${n} ${what}(으)로 저장하면 그 상태에 맞는 글이 보인다`, async (t) => {
    const s = await openEdit(t, over);
    await s.change(select(s, STATUS), value);
    await save(s);
    await saved(s, 4);
    assert.match(saidOf(s), words);
    assert.doesNotMatch(saidOf(s), never);
    assert.equal(s.moves.length, 0);
  });
}

test('MS-13 ⑥ 412면 다른 곳에서 먼저 고쳤다고 알리고 적은 값을 둔다. 고르기 전에는 다시 읽지도 덮어쓰지도 않는다', async (t) => {
  const s = await openEdit(t);
  await fill(s, NAME, '내가 적던 이름');
  await fill(s, PRICE, '77000');
  Object.assign(s.db.products[0], { version: 8, name: '다른 사람이 고친 이름' });
  await save(s);
  await waitAlert(s, /먼저 고쳤/, '412');
  assert.deepEqual([field(s, NAME).value, field(s, PRICE).value.replaceAll(',', '')], ['내가 적던 이름', '77000']);
  assert.equal(callsOf(s, PRODUCT(productId(1))).length, 1, '묻지 않고 다시 읽었다');
  await save(s);
  await s.settle();
  assert.ok(patches(s).every((p) => p.ifMatch === '"3"'), '판만 올려 덮어쓰려 했다');
  assert.equal(s.db.products[0].name, '다른 사람이 고친 이름');
  const [again] = [...(dialogs(s).length > 0 ? buttons(s, AGAIN, dialogs(s)[0]) : []), ...buttons(s, /다시 (읽|불러)/)];
  assert.ok(again, '다시 읽을지 고르는 버튼이 없다');
  await s.click(again);
  if (dialogs(s).length > 0) await s.click(buttons(s, /다시|불러|버리/, dialogs(s)[0]).at(-1));
  await s.until(() => field(s, NAME).value === '다른 사람이 고친 이름', '새 값');
  assert.equal(alertsShown(s), '');
  await fill(s, NAME, '이어서 고친 이름');
  await save(s);
  await saved(s, 9);
  assert.equal(patches(s).at(-1).ifMatch, '"8"');
});

for (const [n, type, name] of [
  ['⑦', 'product-type-invalid', TYPE],
  ['⑧', 'product-limited-qty-invalid', STOCK],
  ['⑨', 'product-shipping-fee-required', /^배송비/],
  ['⑩', 'product-return-shipping-fee-required', /반품 배송비/],
  ['⑪', 'product-return-address-required', ADDRESS],
]) {
  test(`MS-13 ${n} 서버의 422 ${type}이(가) 그 칸에 이어 보이고, 고쳐 저장하면 사라진다`, async (t) => {
    const s = await openEdit(t, { stockTotal: 100, limitedQty: 100, stockRemaining: 10 }, { routes: { [UPDATE(productId(1))]: status(422, type) } });
    await fill(s, NAME, '적던 이름');
    await save(s);
    const at = () => (name === TYPE ? select(s, name) : field(s, name));
    await s.until(() => at().getAttribute('aria-invalid') === 'true', '칸의 오류');
    assert.match(s.described(at()), /\S/);
    assert.doesNotMatch(s.shownText(), /product-|invalid|required/);
    const wrong = inMain(s, (x) => x.getAttribute('aria-invalid') === 'true');
    assert.equal(wrong.length, 1, '다른 칸에도 오류를 달았다');
    assert.equal(field(s, NAME).value, '적던 이름');
    s.server.routes[UPDATE(productId(1))] = s.real[UPDATE(productId(1))];
    await save(s);
    await saved(s, 4);
    assert.equal(inMain(s, (x) => x.getAttribute('aria-invalid') === 'true').length, 0);
    assert.equal(alertsShown(s), '');
  });
}

for (const [n, what, answer, words] of [['⑫', '500', status(500), AGAIN], ['⑬', '연결 실패', offline, AGAIN], ['⑭', '403', FORBIDDEN, /권한|관리자|할 수 없/], ['⑮', '칸을 모르는 422', status(422, 'product-attributes-invalid'), /옵션|설명|속성|맞지 않/]]) {
  test(`MS-13 ${n} 저장이 ${what}이면 까닭을 알리고 적은 값을 두며, 저장했다고 하지 않는다`, async (t) => {
    const s = await openEdit(t, {}, { routes: { [UPDATE(productId(1))]: answer } });
    await fill(s, NAME, '적던 이름');
    await save(s);
    await waitAlert(s, words, what);
    assert.equal(field(s, NAME).value, '적던 이름');
    assert.doesNotMatch(saidOf(s), /저장했|고쳤|게시했/);
  });
}

test('MS-13 ⑯ 저장은 두 번 눌러도 한 번만 간다', async (t) => {
  const s = await openEdit(t);
  const answer = held(s.real[UPDATE(productId(1))]);
  s.server.routes[UPDATE(productId(1))] = answer;
  await fill(s, NAME, '한 번만');
  const go = submitButton(s);
  await Promise.all([s.click(go), s.click(go)]);
  await save(s);
  assert.equal(patches(s).length, 1);
  answer.release();
  await saved(s, 4);
  assert.equal(patches(s).length, 1);
});

test('MS-13 ⑰ 저장하는 동안에는 칸이 잠겨 보이는 값이 보낸 값과 같고, 끝나면 풀리며 Enter로 저장한 칸에 초점이 돌아온다', async (t) => {
  for (const [what, final] of [['성공', null], ['거절', status(422, 'product-type-invalid')]]) {
    await t.test(what, async (t2) => {
      const s = await openEdit(t2);
      const route = UPDATE(productId(1));
      const answer = held(final ?? s.real[route]);
      s.server.routes[route] = answer;
      await fill(s, NAME, '보낸 이름');
      field(s, NAME).focus();
      await s.key('Enter');
      const inputs = () => inMain(s, (n) => ['input', 'select', 'textarea'].includes(n.tag) && n.closest('form') !== null);
      assert.ok(inputs().length > 5 && inputs().every(isOff), '저장하는 동안 고칠 수 있는 칸이 있다');
      answer.release();
      await s.until(() => !isOff(field(s, NAME)), '풀림');
      assert.ok(!inputs().every(isOff));
      assert.equal(field(s, NAME).value, '보낸 이름');
      assert.equal(s.focused(), field(s, NAME));
    });
  }
});

/* ---------- MS-14 연결 공연과 회차 ---------- */

const roundsOf = (n, ...events) => ok(detailOf({ productionId: productionId(n), title: `공연 ${n}호`, events }));
const E = (n, startsAt = '2027-02-06T09:00:00.000Z') => eventOf(eventId(n), startsAt);
const LINKED = { type: 'PARKING', ticketLinked: true, linkedProductionId: productionId(1), linkedProductionTitle: '공연 1호', linkedEventId: eventId(1), fulfillments: ['PICKUP'], shippingFee: null, returnShippingFee: null, returnAddress: null };
const ROUNDS = { [productionId(1)]: roundsOf(1, E(1), E(2, '2027-02-07T08:00:00.000Z')), [productionId(2)]: roundsOf(2, E(3, '2027-03-01T10:00:00.000Z')) };
async function openAddon(t, options = {}) {
  const s = await openMerch(t, 'new', { rounds: ROUNDS, ...options });
  await choose(s, select(s, TYPE), '공연장 주차권');
  await s.settle();
  return s;
}
/** 이 칸의 둘레(칸과 그 곁의 안내·다시 버튼) */
const around = (s, name) => {
  let box = select(s, name).parent;
  while (box.parent && !['form', 'main'].includes(box.parent.tag) && inMain(s, (n) => n.tag === 'select' && box.parent.contains(n)).length === 1 && inMain(s, (n) => n.tag === 'input' && box.parent.contains(n)).length === 0) box = box.parent;
  return box;
};
const near = (s, name) => squash(textOf(around(s, name)));
/** 이어 읽어서라도 이 공연을 고른다 */
async function reach(s, title) {
  for (let i = 0; !optionsOf(select(s, PRODUCTION_FIELD)).some((o) => o.text.includes(title)); i += 1) {
    assert.ok(i < 10, `'${title}'을(를) 고를 수 없다`);
    const [more] = buttons(s, MORE);
    assert.ok(more, `'${title}'이(가) 없는데 더 볼 길도 없다`);
    await s.click(more);
    await s.settle();
  }
  await choose(s, select(s, PRODUCTION_FIELD), title);
}

test('MS-14 ① 연결 공연은 읽는 중·실패·없음이 다르게 보이고, 다시 읽을 수 있다. 적던 값은 그대로다', async (t) => {
  const answer = held(status(500));
  const s = await openAddon(t, { routes: { [PRODUCTIONS]: answer } });
  await fill(s, NAME, '주차권');
  const NONE = /공연이 없|등록한 공연/;
  assert.match(near(s, PRODUCTION_FIELD), LOADING);
  answer.release();
  await waitAlert(s, /공연/, '실패');
  assert.doesNotMatch(near(s, PRODUCTION_FIELD), LOADING);
  assert.doesNotMatch(s.shownText(), NONE);
  s.db.productions = [];
  s.server.routes[PRODUCTIONS] = s.real[PRODUCTIONS];
  await s.click(buttons(s, AGAIN)[0]);
  await says(s, NONE, '없음');
  assert.equal(alertsShown(s), '');
  assert.equal(field(s, NAME).value, '주차권');
});

test('MS-14 ② 연결 회차도 읽는 중·실패·없음이 다르게 보이고, 그것만 다시 읽는다', async (t) => {
  const answer = held(status(500));
  const s = await openAddon(t, { rounds: { ...ROUNDS, [productionId(1)]: answer } });
  const NONE = /회차가 없/;
  await reach(s, '공연 1호');
  assert.match(near(s, EVENT_FIELD), LOADING);
  answer.release();
  await waitAlert(s, /회차/, '실패');
  assert.doesNotMatch(s.shownText(), NONE);
  const lists = callsOf(s, PRODUCTIONS).length;
  s.server.routes[PRODUCTION(productionId(1))] = roundsOf(1);
  await s.click(buttons(s, AGAIN)[0]);
  await says(s, NONE, '없음');
  assert.equal(alertsShown(s), '');
  assert.equal(callsOf(s, PRODUCTIONS).length, lists, '공연까지 다시 읽었다');
  assert.equal(chosenValue(select(s, PRODUCTION_FIELD)), productionId(1));
});

test('MS-14 ③ 공연이 100개를 넘어도 모두 고를 수 있다', async (t) => {
  const s = await openAddon(t, { productions: range(130, productionOf), rounds: { [productionId(130)]: roundsOf(130, E(9)) } });
  await reach(s, '공연 130호');
  await s.until(() => optionsOf(select(s, EVENT_FIELD)).some((o) => o.value === eventId(9)), '회차');
  assert.equal(new Set(optionsOf(select(s, PRODUCTION_FIELD)).map((o) => o.value)).size, optionsOf(select(s, PRODUCTION_FIELD)).length, '같은 공연이 두 번 있다');
});

test('MS-14 ④ 회차를 화면이 대신 고르지 않는다. 고르지 않으면 보내지 않고 까닭을 보이며, 만든 뒤 고치기 화면에 고른 공연과 회차가 보인다', async (t) => {
  const s = await openAddon(t, { linked: { [eventId(3)]: { productionId: productionId(2), title: '공연 2호' } } });
  await fill(s, NAME, '주차권');
  await fill(s, PRICE, '20000');
  await reach(s, '공연 2호');
  await s.until(() => optionsOf(select(s, EVENT_FIELD)).length > 1, '회차');
  assert.equal(chosenValue(select(s, EVENT_FIELD)), '', '회차가 하나라고 대신 골랐다');
  await save(s);
  assert.match(complaint(s), /회차/);
  assert.equal(creates(s), 0);
  await s.change(select(s, EVENT_FIELD), eventId(3));
  await save(s);
  await s.until(() => s.moves.length > 0, '이동');
  assert.deepEqual([s.db.products[0].linkedEventId, s.db.products[0].ticketLinked], [eventId(3), true]);
  await follow(s);
  await s.settle();
  assert.equal(shownChoice(select(s, PRODUCTION_FIELD)), '공연 2호');
  assert.equal(chosenValue(select(s, EVENT_FIELD)), eventId(3));
});

test('MS-14 ⑤ 공연을 바꾸면 앞 공연의 회차가 비워지고, 앞 공연의 늦은 답이 섞이지 않는다', async (t) => {
  const late = held(ROUNDS[productionId(1)]);
  const s = await openAddon(t, { rounds: { ...ROUNDS, [productionId(1)]: late } });
  await reach(s, '공연 1호');
  await reach(s, '공연 2호');
  await s.until(() => optionsOf(select(s, EVENT_FIELD)).some((o) => o.value === eventId(3)), '회차');
  await s.change(select(s, EVENT_FIELD), eventId(3));
  late.release();
  await s.settle();
  assert.deepEqual(optionsOf(select(s, EVENT_FIELD)).map((o) => o.value).filter(Boolean), [eventId(3)]);
  assert.equal(chosenValue(select(s, EVENT_FIELD)), eventId(3));
  await reach(s, '공연 1호');
  await s.settle();
  assert.equal(chosenValue(select(s, EVENT_FIELD)), '');
});

for (const [n, what, options] of [
  ['⑥', '공연 목록을 읽지 못해도', { rounds: ROUNDS, routes: { [PRODUCTIONS]: status(500) } }],
  ['⑦', '회차를 읽지 못해도', { rounds: { [productionId(1)]: status(500) } }],
  ['⑧', '둘 다 읽지 못해도', { rounds: { [productionId(1)]: status(500) }, routes: { [PRODUCTIONS]: status(500) } }],
  ['⑨', '연결된 공연이 뒤쪽에 있어 아직 읽지 않았어도', { rounds: ROUNDS, productions: range(130, (i) => productionOf(i === 130 ? 1 : i + 1)) }],
  ['⑩', '읽는 중이어도', { rounds: { [productionId(1)]: held(status(500)) }, routes: { [PRODUCTIONS]: held(status(500)) } }],
]) {
  test(`MS-14 ${n} ${what} 고치는 상품에 이미 연결된 공연과 회차가 그대로 보이고 바뀌지 않는다`, async (t) => {
    const s = await openEdit(t, LINKED, options);
    await s.settle();
    assert.match(shownChoice(select(s, PRODUCTION_FIELD)), /공연 1호/);
    assert.equal(chosenValue(select(s, EVENT_FIELD)), eventId(1));
    await fill(s, NAME, '이름만 고침');
    await save(s);
    await saved(s, 4);
    assert.deepEqual([patches(s)[0].linkedEventId, patches(s)[0].ticketLinked, patches(s)[0].name], [eventId(1), true, '이름만 고침']);
    assert.equal(s.db.products[0].linkedEventId, eventId(1));
  });
}

test('MS-14 ⑪ 이미 연결된 회차가 그 공연의 회차 목록에 있으면 시각으로 보인다', async (t) => {
  const s = await openEdit(t, LINKED, { rounds: ROUNDS });
  await s.until(() => /2\/6\(토\) 18:00/.test(shownChoice(select(s, EVENT_FIELD))), '회차의 시각');
  assert.equal(shownChoice(select(s, PRODUCTION_FIELD)), '공연 1호');
});

test('POL-037 ADR-0674 팔 준비가 덜 됐으면(409) 마칠 일과 가는 곳을 보이고 적은 값을 두며, 초안으로는 저장된다', async (t) => {
  const s = await openMerch(t, 'new');
  const real = s.server.routes[CREATE];
  s.server.routes[CREATE] = status(409, 'product-seller-not-ready', {}, { missing: ['BUSINESS_VERIFICATION', 'PAYOUT_ACCOUNT'] });
  await fillGoods(s);
  await save(s);
  await waitAlert(s, /아직 게시할 수 없습니다/);
  assert.match(s.shownText(), /사업자 확인이 끝나야 합니다/);
  assert.equal(inMain(s, (n) => n.tag === 'a' && textOf(n).includes('정산 계좌 열기'))[0]?.getAttribute('href'), '/settings/payout');
  assert.equal(field(s, NAME).value, '새 응원봉');
  s.server.routes[CREATE] = real;
  await s.change(select(s, STATUS), 'DRAFT');
  await save(s);
  await s.until(() => s.moves.length > 0, '이동');
  assert.equal(s.db.products[0].status, 'DRAFT');
});

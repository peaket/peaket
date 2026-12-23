// 상품 목록·굿즈 주문 현황·상품 정산의 읽기(SCR-023, d5 §6.6). 계획 FEAT-partner-merch-screens-2026-12-23 MS-08, MS-11, MS-15~MS-18.
// 콘솔의 /products, /products/orders, /products?tab=settle을 실제로 연다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flat, held, offline, ok, status } from '../../shared/lib/render.test.harness.mjs';
import { dialog, everSaid, fieldName, says } from '../../shared/lib/render.test.auth.mjs';
import { choose, inMain, isDead, select, waitAlert } from '../../shared/lib/render.test.event.mjs';
import {
  AGAIN, alertsShown, button, buttons, callsOf, claims, complaint, dialogs, DISPUTE, distinctKeys, doneSaid, field, FORBIDDEN, inMainAnyWidth, isOff, itemOf, keysOf, listed, LOADING, lost, MORE, nameOf, openMerch, PHONE, productOf, PRODUCTS, queries, range, RAW, readAll, ready, squash, statementId, statementOf, STATEMENTS, statRow, STATS, statsOf, textOf, thing,
} from '../../shared/lib/render.test.merch.mjs';

process.env.TZ = 'America/New_York';

const MANY = 130;

/* ---------- MS-08 세 목록이 같은 약속을 지킨다 ---------- */

/** 상품별 표의 쪽: 서버처럼 합계와 일자는 쪽마다 같고 상품만 나뉜다 */
const pagedStats = (count) => (q) => {
  const from = q.get('cursor') === null ? 0 : Number(q.get('cursor').slice(2));
  const limit = Number(q.get('limit') ?? 50);
  return statsOf({ items: range(count, statRow).slice(from, from + limit), nextCursor: count > from + limit ? `c:${from + limit}` : null });
};
/** 정산서는 상품 이름이 없어 판매 대금의 끝자리로 센다 */
const statementsListed = (s) => {
  const groups = inMainAnyWidth(s, (n) => ['tbody', 'ul'].includes(n.tag) && /₩1,000,\d{3}/.test(textOf(n))).map((box) => [...textOf(box).matchAll(/₩1,000,(\d{3})/g)].map((m) => Number(m[1])));
  for (const other of groups.slice(1)) assert.deepEqual(other, groups[0]);
  return groups[0] ?? [];
};
const LISTS = [
  ['상품', 'list', PRODUCTS, { products: range(MANY, productOf) }, listed],
  ['주문 현황의 상품 표', 'orders', STATS, { stats: pagedStats(MANY) }, listed],
  ['상품 정산', 'settle', STATEMENTS, { statements: range(MANY, statementOf) }, statementsListed],
];
for (const [i, [what, page, route, options, rows]] of LISTS.entries()) {
  const openList = async (t) => {
    const s = await openMerch(t, page, options);
    await s.until(() => rows(s).length > 0, what);
    return s;
  };
  const at = `⑤⑥⑦`[i];
  test(`MS-08 ${at}-1 ${what}: [ 더 보기 ]로 끝까지 이어 읽고, 끝까지 읽기 전에는 읽은 수를 전체라고 하지 않는다`, async (t) => {
    const s = await openList(t);
    const first = rows(s).length;
    assert.ok(first < MANY);
    assert.deepEqual(claims(s, first), [], '읽은 만큼을 전체처럼 말한다');
    await readAll(s);
    assert.deepEqual(rows(s), range(MANY, (n) => n));
    const [start, ...next] = queries(s, route);
    for (const q of next) assert.deepEqual({ ...q, cursor: undefined }, { ...start, cursor: undefined }, '다른 조건으로 이어 읽었다');
  });

  test(`MS-08 ${at}-2 ${what}: 더 읽는 동안과 실패한 뒤에도 앞 목록이 남고, 두 번 눌러도 한 번만 가며, 다시 누르면 이어진다`, async (t) => {
    const s = await openList(t);
    const first = rows(s);
    const answer = held(status(500));
    s.server.routes[route] = answer;
    const more = button(s, MORE);
    await Promise.all([s.click(more), s.click(more)]);
    assert.equal(queries(s, route).length, 2);
    assert.deepEqual(rows(s), first);
    answer.release();
    await waitAlert(s, /./, '실패');
    assert.deepEqual(rows(s), first);
    s.server.routes[route] = s.real[route];
    await s.click(buttons(s, /더 보기|다시/).at(-1));
    await s.until(() => rows(s).length > first.length, '이어 붙임');
    assert.equal(alertsShown(s), '');
    assert.equal(queries(s, route)[2].cursor, queries(s, route)[1].cursor);
  });
}

test('MS-08 ⑧ 상품: 조건이 바뀌면 앞 조건의 늦은 답을 버린다', async (t) => {
  const s = await openMerch(t, 'list', { products: [...range(MANY, productOf), ...range(3, (n) => productOf(n, { ticketLinked: true, type: 'PARKING' }), 201)] });
  await ready(s);
  const late = held(s.real[PRODUCTS]);
  s.server.routes[PRODUCTS] = late;
  await s.click(button(s, MORE));
  s.server.routes[PRODUCTS] = s.real[PRODUCTS];
  await s.click(buttons(s, '티켓 연동 부가 상품').find((n) => n.tag === 'button'));
  await s.until(() => listed(s).length === 3, '새 조건');
  late.release();
  await s.settle();
  assert.deepEqual(listed(s), [201, 202, 203]);
});

test('MS-08 ⑨ 상품: 상태로 거르면 빈 쪽에 다음 커서가 올 수 있다. 상품이 없다고 하지 않고 이어 볼 수 있다', async (t) => {
  const s = await openMerch(t, 'list', { products: [...range(MANY, productOf), productOf(777, { status: 'HIDDEN' })] });
  await ready(s);
  await s.change(select(s, '상태'), 'HIDDEN');
  await s.settle();
  if (listed(s).length === 0) {
    assert.doesNotMatch(s.shownText(), /상품이 없습니다/);
    await readAll(s);
  }
  assert.deepEqual(listed(s), [777]);
});

/* ---------- MS-15 주문 현황 ---------- */

const NOW = Date.parse('2026-12-22T20:00:00.000Z'); // KST 12월 23일 05:00
const openOrders = async (t, options = {}, now = NOW) => {
  t.mock.timers.enable({ apis: ['Date'], now });
  const s = await openMerch(t, 'orders', options);
  await s.settle();
  return s;
};

test('MS-15 ① 기간은 KST 날짜다. 오전 9시 전에도, 자정 앞뒤에도 하루 어긋나지 않는다', async (t) => {
  for (const [what, now, to, froms] of [
    ['KST 05:00', NOW, '2026-12-23', { 7: '2026-12-17', 30: '2026-11-24', 90: '2026-09-25' }],
    ['KST 23:59', Date.parse('2026-12-23T14:59:00.000Z'), '2026-12-23', { 7: '2026-12-17', 30: '2026-11-24', 90: '2026-09-25' }],
    ['KST 00:00', Date.parse('2026-12-31T15:00:00.000Z'), '2027-01-01', { 7: '2026-12-26', 30: '2026-12-03', 90: '2026-10-04' }],
  ]) {
    await t.test(what, async (t2) => {
      const s = await openOrders(t2, {}, now);
      for (const [days, from] of Object.entries(froms)) {
        await choose(s, select(s, '기간'), `최근 ${days}일`);
        await s.settle();
        const { from: a, to: b } = queries(s, STATS).at(-1);
        assert.deepEqual([a, b], [from, to], `최근 ${days}일`);
      }
    });
  }
});

test('MS-15 ② 공연으로 거르는 칸이 없고, 통계를 읽을 때 공연을 싣지 않는다. 더 보기는 같은 기간으로 잇는다', async (t) => {
  // 서버가 공연 ID를 회차 ID와 견줘 늘 0건을 준다. 칸이 있으면 주문이 없다는 거짓이 보인다(계획 Q-02)
  const s = await openOrders(t, { stats: pagedStats(MANY) });
  await ready(s);
  assert.deepEqual(inMain(s, (n) => ['select', 'input'].includes(n.tag) && /공연/.test(fieldName(s, n))), []);
  await choose(s, select(s, '기간'), '최근 7일');
  await ready(s);
  await readAll(s);
  const asked = queries(s, STATS);
  assert.ok(asked.length > 2);
  assert.ok(asked.every((q) => !('linkedProductionId' in q)));
  for (const q of asked.slice(1)) assert.deepEqual([q.from, q.to], ['2026-12-17', '2026-12-23']);
});

test('MS-15 ③ 숫자는 고른 기간의 것이다. 바꾸는 순간부터 앞 숫자가 없고, 늦은 답이 덮지 않는다', async (t) => {
  const byPeriod = (q) => statsOf({ totals: { orderCount: q.get('from') === '2026-12-17' ? 7007 : 9009, quantity: 1, deliveryOrderCount: 1, pickupOrderCount: 0, cancelReturnCount: 0 } });
  const s = await openOrders(t, { stats: byPeriod });
  await says(s, '9,009건');
  const late = held(s.real[STATS]);
  s.server.routes[STATS] = late;
  await choose(s, select(s, '기간'), '최근 7일');
  assert.ok(!s.shownText().includes('9,009'), '새 기간인데 앞 기간의 숫자가 보인다');
  s.server.routes[STATS] = s.real[STATS];
  await choose(s, select(s, '기간'), '최근 90일');
  await says(s, '9,009건');
  late.release();
  await s.settle();
  assert.ok(!s.shownText().includes('7,007'), '늦은 답이 덮었다');
});

test('MS-15 ④ 실패하면 숫자나 주문이 없다는 말 없이 알리고 다시 읽는다', async (t) => {
  const s = await openOrders(t, { routes: { [STATS]: status(500) } });
  await waitAlert(s, /./, '실패');
  assert.equal(everSaid(s, '아직 주문이 없습니다'), false);
  s.server.routes[STATS] = s.real[STATS];
  await s.click(buttons(s, AGAIN)[0]);
  await says(s, '1,234건');
});

/* ---------- MS-16 상품 정산 ---------- */

for (const [n, what, answer] of [['①', '503', status(503)], ['②', '404', status(404, 'not-found')], ['③', '501', status(501)], ['④', '500', status(500)]]) {
  test(`MS-16 ${n} 상품 정산이 ${what}이면 사실대로 못 읽었다고 하고 다시 읽는다. 아직 없다고 하지 않는다`, async (t) => {
    const s = await openMerch(t, 'settle', { statements: [statementOf(1)], routes: { [STATEMENTS]: answer } });
    await waitAlert(s, /못했습니다|응답하지/, '실패');
    assert.doesNotMatch(s.shownText(), /아직[^.]*없|준비 중|-svc|모듈/);
    s.server.routes[STATEMENTS] = s.real[STATEMENTS];
    await s.click(buttons(s, AGAIN)[0]);
    await s.until(() => statementsListed(s).length === 1, '정산서');
    assert.equal(alertsShown(s), '');
  });
}

test('MS-16 ⑤ 정산 대기 금액은 답에 없으면 확인할 수 없음이고, 0이면 ₩0이다', async (t) => {
  /** '정산 대기' 칸: 그 이름과 값만 담은 가장 작은 자리 */
  const waiting = (s) => {
    const [label] = inMain(s, (n) => squash(textOf(n)) === '정산 대기');
    assert.ok(label, '정산 대기 칸이 없다');
    return squash(textOf(label.parent));
  };
  for (const [awaiting, words] of [[undefined, /확인할 수 없음/], [0, /₩0(\D|$)/], [1_234_000, /₩1,234,000/]]) {
    await t.test(String(awaiting), async (t2) => {
      const s = await openMerch(t2, 'settle', { statements: [statementOf(1)], routes: awaiting === undefined ? { [STATEMENTS]: ok({ items: [statementOf(1)], nextCursor: null }) } : {}, awaiting });
      await s.until(() => statementsListed(s).length === 1, '정산서');
      assert.match(waiting(s), words);
      if (awaiting === undefined) assert.doesNotMatch(waiting(s), /₩/);
    });
  }
});

/* ---------- MS-11 이의 제기 ---------- */

const openDispute = async (s, n = 1) => {
  const row = inMain(s, (x) => x.tag === 'tr' && textOf(x).includes(`₩1,000,00${n}`))[0];
  await s.click(flat(row).find((x) => x.tag === 'button' && /이의 제기/.test(nameOf(x))));
};
const radios = (s) => s.shown((n) => n.tag === 'input' && n.getAttribute('type') === 'radio' && dialog(s).contains(n));
const send = (s) => s.click(button(s, /이의 제기하기/, dialog(s)));
const openSettle = async (t, options = {}) => {
  const s = await openMerch(t, 'settle', { statements: [statementOf(1), statementOf(2, { pgStore: 'STANDARD' })], ...options });
  await s.until(() => statementsListed(s).length === 2, '정산서');
  return s;
};

test('MS-11 ⑨ 이의 사유는 고르지 않은 채 열리고, 고르지 않으면 보내지 않는다. 닫고 다시 열어도 비어 있다', async (t) => {
  const s = await openSettle(t);
  await openDispute(s);
  assert.equal(radios(s).length, 5);
  assert.equal(radios(s).filter((n) => n.props.checked).length, 0, '사유가 이미 골라져 있다');
  const go = button(s, /이의 제기하기/, dialog(s));
  if (!isOff(go)) {
    await s.click(go);
    assert.match(complaint(s), /사유/);
  }
  assert.deepEqual(s.server.writes(), []);
  for (const how of ['버튼', 'Esc']) {
    await s.check(radios(s)[1]);
    await s.change(field(s, /^설명/, dialog(s)), '앞 정산서의 설명');
    if (how === 'Esc') {
      field(s, /^설명/, dialog(s)).focus();
      await s.key('Escape');
    } else await s.click(button(s, '닫기', dialog(s)));
    assert.equal(dialogs(s).length, 0);
    await openDispute(s, how === 'Esc' ? 1 : 2);
    assert.equal(dialogs(s).length, 1, `${how}로 닫은 뒤 다시 열리지 않는다`);
    assert.deepEqual([radios(s).filter((n) => n.props.checked).length, field(s, /^설명/, dialog(s)).value], [0, '']);
    if (how === '버튼') {
      await s.click(button(s, '닫기', dialog(s)));
      await openDispute(s, 1);
    }
  }
  await s.check(radios(s)[2]);
  await send(s);
  await s.until(() => doneSaid(s) !== '', '접수');
  assert.deepEqual(callsOf(s, DISPUTE(statementId(1))).map((c) => JSON.parse(c.body)), [{ reasonCode: 'COMMISSION' }]);
});

test('MS-11 ⑩ 이의가 서버에 닿지 못했으면, 창을 닫고 다시 보내도 같은 멱등 키다. 사유를 바꾸면 새 키다', async (t) => {
  const s = await openSettle(t, { routes: { [DISPUTE(statementId(1))]: offline } });
  const again = async (reason) => {
    await openDispute(s);
    await s.check(radios(s)[reason]);
    await send(s);
    await waitAlert(s, /./, '연결 실패');
    await s.click(button(s, '닫기', dialog(s)));
  };
  await again(0);
  await again(0);
  assert.equal(distinctKeys(s, DISPUTE(statementId(1))).length, 1, '다시 보내며 새 키를 만들었다');
  await again(1);
  assert.equal(distinctKeys(s, DISPUTE(statementId(1))).length, 2);
});

test('MS-11 ⑪ 이의는 접수됐는데 답을 잃고 다시 보내 409가 오면, 목록을 다시 읽어 이의 처리 중으로 보이고 못 냈다고 하지 않는다', async (t) => {
  // 서버는 이의의 멱등 키를 기억하지 않는다. 다시 보낸 것은 409 settlement-not-disputable다
  const s = await openSettle(t);
  s.server.routes[DISPUTE(statementId(1))] = lost(s.real[DISPUTE(statementId(1))]);
  await openDispute(s);
  await s.check(radios(s)[0]);
  await send(s);
  await s.settle();
  s.server.routes[DISPUTE(statementId(1))] = s.real[DISPUTE(statementId(1))];
  if (dialogs(s).length > 0) await send(s);
  await says(s, '이의 처리 중');
  await s.settle();
  assert.doesNotMatch(s.shownText(), /이의를 내지 못했/);
  assert.equal(s.db.disputes, 1);
});

for (const [n, what, change, words] of [
  ['⑬', '이의 기한이 끝나', (x) => (x.disputeDueAt = '2026-01-01T00:00:00.000Z'), /기한|기간/],
  ['⑭', '정산서가 이미 확정돼', (x) => (x.status = 'CONFIRMED'), /./],
]) {
  test(`MS-11 ${n} ${what} 받지 않은 이의(409)를 접수됐다고 하지 않고 까닭을 보인다`, async (t) => {
    const s = await openSettle(t);
    await openDispute(s);
    await s.check(radios(s)[0]);
    change(s.db.statements[0]);
    await send(s);
    await s.until(() => alertsShown(s) !== '' || doneSaid(s) !== '', '알림');
    await s.settle();
    const said = `${alertsShown(s)} ${doneSaid(s)}`;
    assert.match(said, words);
    assert.doesNotMatch(said, /접수했|접수됐습니다|접수되었습니다|접수를 마/);
    assert.equal(s.db.disputes, 0);
  });
}

test("MS-11 ⑮ '그 밖의 사유'는 설명이 없으면 보내지 않고, 적으면 설명이 함께 간다", async (t) => {
  const s = await openSettle(t);
  await openDispute(s);
  await s.check(radios(s)[4]);
  const go = button(s, /이의 제기하기/, dialog(s));
  if (!isOff(go)) {
    await s.click(go);
    assert.match(complaint(s), /설명/);
  }
  assert.deepEqual(s.server.writes(), []);
  await s.change(field(s, /^설명/, dialog(s)), '배송비가 빠졌습니다');
  await send(s);
  await s.until(() => s.db.disputes === 1, '접수');
  assert.deepEqual(callsOf(s, DISPUTE(statementId(1))).map((c) => JSON.parse(c.body)), [{ reasonCode: 'OTHER', detail: '배송비가 빠졌습니다' }]);
});

test('MS-11 ⑫ 이의 제기는 두 번 눌러도 한 번만 간다', async (t) => {
  const s = await openSettle(t);
  const answer = held(s.real[DISPUTE(statementId(1))]);
  s.server.routes[DISPUTE(statementId(1))] = answer;
  await openDispute(s);
  await s.check(radios(s)[0]);
  const go = button(s, /이의 제기하기/, dialog(s));
  await Promise.all([s.click(go), s.click(go)]);
  assert.equal(keysOf(s, DISPUTE(statementId(1))).length, 1);
  answer.release();
  await s.until(() => doneSaid(s) !== '', '접수');
});

/* ---------- MS-17·MS-18 ---------- */

test('MS-17 ② 상품 목록은 유형을 이름으로 보이고, 어느 화면의 글에도 서비스 이름과 코드가 없다', async (t) => {
  const products = [['MERCH', /굿즈/], ['PARKING', /주차/], ['VIP', /VIP 패키지/], ['FAST_LANE', /패스트레인/]].map(([type, name], i) => ({ name, product: productOf(i + 1, { type, ticketLinked: type !== 'MERCH' }) }));
  for (const at of [{ width: 1280 }, PHONE]) for (const [page, options] of [['list', { products: products.map((p) => p.product) }], ['new', {}], ['orders', {}], ['settle', { statements: [statementOf(1), statementOf(2, { status: 'HELD', holdReason: 'KYC' })] }], ['ship', { items: [itemOf(1)] }]]) {
    await t.test(`${page} ${at.width}`, async (t2) => {
      const s = await openMerch(t2, page, options, at);
      await s.until(() => !LOADING.test(s.shownText()), page);
      assert.doesNotMatch(s.shownText(), RAW);
      if (page !== 'list') return;
      for (const [i, { name }] of products.entries()) {
        const rows = inMain(s, (n) => ['tr', 'li'].includes(n.tag) && textOf(n).includes(thing(i + 1)));
        assert.ok(rows.length > 0);
        for (const row of rows) assert.match(textOf(row), name);
      }
    });
  }
});

test('MS-18 ③ 실무자는 이의 제기만 꺼져 있고 까닭이 보인다', async (t) => {
  const s = await openSettle(t, { member: true });
  await s.settle();
  const found = buttons(s, /^이의 제기/);
  assert.ok(found.length > 0);
  for (const b of found) {
    assert.match(squash(`${s.described(b)} ${b.getAttribute('title') ?? ''}`), /관리자/);
    assert.equal(await isDead(s, b), true);
  }
});

test('MS-18 ④ 이의 제기가 403이면 할 수 없는 까닭을 알린다', async (t) => {
  const s = await openSettle(t, { routes: { [DISPUTE(statementId(1))]: FORBIDDEN } });
  await openDispute(s);
  await s.check(radios(s)[0]);
  await send(s);
  await waitAlert(s, /관리자|권한/, '403');
  assert.equal(doneSaid(s), '');
});

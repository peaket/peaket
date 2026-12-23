// 현장 수령 확인(SCR-023 [배송·반품 처리], d5 §6.6, POL-016, openapi createPartnerMerchPickup). 계획 FEAT-partner-merch-screens-2026-12-23 MS-05~MS-07.
// 한 번 처리하면 되돌릴 수 없다. 같은 교환권이 두 번 처리되거나, 처리된 것을 안 됐다고 하거나, 앞사람의 결과가 남는 길을 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { held, offline, status } from '../../shared/lib/render.test.harness.mjs';
import { forgets, leavesNoTrace, says } from '../../shared/lib/render.test.auth.mjs';
import { waitAlert } from '../../shared/lib/render.test.event.mjs';
import {
  AGAIN, alertsShown, bigScreenNotices, button, buttons, callsOf, dialogs, distinctKeys, doneSaid, field, fields, FORBIDDEN, IN_PROGRESS, itemOf, keysOf, lost, LOSSES, NO_ITEM, NO_VOUCHER_KEY, openMerch, orderId, PHONE, PICKUP, pickupItem, RAW, ready, STATE_CONFLICT, TABLET, thing,
} from '../../shared/lib/render.test.merch.mjs';

process.env.TZ = 'America/New_York';

const OPEN = '현장 수령 확인';
const SEND = '수령 확인하기';
const VOUCHER = /교환권/;
/** 교환권의 꼴은 domain/merch-partner.ts merchVoucherToken이다 */
const tokenOf = (n) => `v1.${Buffer.from(orderId(n)).toString('base64url')}.${Buffer.from(`mac-of-voucher-${n}`).subarray(0, 16).toString('base64url')}`;
const A = tokenOf(1);
const B = tokenOf(2);
const C = tokenOf(3);

async function openPickup(t, options = {}, rest) {
  const s = await openMerch(t, 'ship', {
    items: [pickupItem(1, { optionSummary: '색상: 인디고', quantity: 2 }), pickupItem(4, { orderId: orderId(1), quantity: 5 }), pickupItem(2), pickupItem(3, { status: 'PICKED_UP' }), itemOf(9)],
    vouchers: { [A]: orderId(1), [B]: orderId(2), [C]: orderId(3) },
    ...options,
  }, rest);
  await ready(s);
  if (fields(s, VOUCHER).length === 0) await s.click(button(s, OPEN));
  return s;
}
const box = (s) => field(s, VOUCHER);
/** QR 리더기: 초점이 있는 칸에 글자를 이어 치고 Enter를 누른다. 꺼졌거나 읽기 전용인 칸에는 쳐지지 않는다 */
async function scan(s, token) {
  await s.type(token);
  await s.key('Enter');
}
const sent = (s) => keysOf(s, PICKUP).length;
const picked = (s, ...n) => says(s, new RegExp(n.map(thing).join('.*')), '수령 결과').then(() => s.until(() => n.every((x) => doneSaid(s).includes(thing(x))), '성공 알림')).then(() => s.settle());

/* ---------- MS-05 ---------- */

test('MS-05 ① 열면 초점이 칸에 있고, 리더기로 찍으면(글자와 Enter) 그 값 그대로 한 번 간다', async (t) => {
  const s = await openPickup(t);
  assert.equal(s.focused(), box(s), '열었는데 바로 찍을 수 없다');
  assert.equal(sent(s), 0);
  await scan(s, A);
  await picked(s, 1, 4);
  assert.deepEqual(s.server.calls.filter((c) => c.method === 'POST').map((c) => [c.path, JSON.parse(c.body)]), [['/v1/partner/merch-pickups', { voucherToken: A }]]);
});

test('MS-05 ② 손으로 넣고 버튼을 눌러도 된다. 앞뒤 빈칸은 뺀다', async (t) => {
  const s = await openPickup(t);
  await s.change(box(s), ` ${A} `);
  await s.click(button(s, SEND));
  await picked(s, 1);
  assert.deepEqual(JSON.parse(callsOf(s, PICKUP)[0].body), { voucherToken: A });
});

test('MS-05 ③ 되돌릴 수 없고 그 주문의 현장 수령 항목을 모두 처리한다는 것을 보내기 전에 보인다', async (t) => {
  const s = await openPickup(t);
  assert.match(s.shownText(), /되돌릴 수 없/);
  assert.match(s.shownText(), /(주문|교환권)[^.]*(모두|전부|한꺼번에|한 번에)/);
});

test('MS-05 ④ 성공하면 상품·옵션·수량과 KST 처리 시각을 보이고, 주문 번호나 빈 값은 보이지 않는다', async (t) => {
  const s = await openPickup(t);
  await scan(s, A);
  await picked(s, 1, 4);
  const said = doneSaid(s);
  for (const words of [thing(1), '색상: 인디고', /2\s?개/, thing(4), /5\s?개/]) assert.match(said, words instanceof RegExp ? words : new RegExp(words));
  // 2027-02-06T15:30Z = KST 2월 7일 0시 30분
  assert.match(said, /(00:30|오전 12:30|0시 30분)/);
  assert.doesNotMatch(said, /15:30|10:30/);
  assert.ok(!said.includes(orderId(1)));
  assert.doesNotMatch(said, /\*\*\*|010-/);
  assert.doesNotMatch(s.shownText(), RAW);
  assert.equal(alertsShown(s), '');
});

test('MS-05 ⑤ 성공하면 칸이 비고 초점이 돌아와, 이어서 다음 교환권을 찍을 수 있다', async (t) => {
  const s = await openPickup(t);
  for (const [token, n] of [[A, 1], [B, 2]]) {
    await scan(s, token);
    await picked(s, n);
    assert.equal(box(s).value, '');
    assert.equal(s.focused(), box(s), '초점이 칸으로 돌아오지 않았다');
  }
  assert.ok(!doneSaid(s).includes(thing(1)) || doneSaid(s).indexOf(thing(2)) < doneSaid(s).indexOf(thing(1)), '방금 처리한 것이 앞에 있지 않다');
  assert.deepEqual([sent(s), distinctKeys(s, PICKUP).length], [2, 2]);
});

test('MS-05 ⑥ 버튼으로 보냈을 때도 초점이 칸으로 돌아온다', async (t) => {
  const s = await openPickup(t);
  await s.change(box(s), A);
  await s.click(button(s, SEND));
  await picked(s, 1);
  assert.equal(s.focused(), box(s));
});

/* ---------- MS-06 ---------- */

const ALREADY = /이미|취소/;
for (const [n, what, answer, words, never] of [
  ['①', '404: 없거나 우리 상품이 아닌 교환권', NO_ITEM, /교환권/, ALREADY],
  ['②', '409: 이미 수령했거나 취소된 주문', STATE_CONFLICT, /이미 수령.*취소|취소.*이미 수령/, undefined],
  ['③', '409: 처리 중', IN_PROGRESS, /처리/, /이미 수령|취소된/],
  ['④', '503: 교환권 열쇠가 없음', NO_VOUCHER_KEY, AGAIN, ALREADY],
  ['⑤', '500', status(500), AGAIN, ALREADY],
  ['⑥', '연결 실패', offline, AGAIN, ALREADY],
  ['⑦', '403', FORBIDDEN, /권한|관리자|할 수 없/, ALREADY],
]) {
  test(`MS-06 ${n} ${what}를 가려 알리고, 앞의 성공을 방금 처리한 것처럼 두지 않는다`, async (t) => {
    const s = await openPickup(t);
    await scan(s, A);
    await picked(s, 1);
    s.server.routes[PICKUP] = answer;
    if (s.focused() !== box(s)) await s.click(box(s));
    await scan(s, B);
    await waitAlert(s, words, what);
    if (never) assert.doesNotMatch(alertsShown(s), never);
    assert.doesNotMatch(alertsShown(s), RAW);
    assert.ok(!doneSaid(s).includes('기념품'), `실패했는데 앞의 성공이 남아 있다: ${doneSaid(s)}`);
    // 되면 실패 글이 사라진다
    s.server.routes[PICKUP] = s.real[PICKUP];
    await s.change(box(s), B);
    await s.click(button(s, SEND));
    await picked(s, 2);
    assert.equal(alertsShown(s), '');
  });
}

test('MS-06 ⑧ 빈 칸이면 Enter를 쳐도 버튼을 눌러도 보내지 않는다', async (t) => {
  const s = await openPickup(t);
  for (const blank of ['', '   ']) {
    await s.change(box(s), blank);
    await s.click(box(s));
    await s.key('Enter');
    await s.click(button(s, SEND));
  }
  assert.equal(sent(s), 0);
});

for (const [i, [what, broken]] of LOSSES.entries()) {
  const n = ['⑨', '⑩', '⑮'][i];
  test(`MS-06 ${n} 서버는 처리했는데 ${what} 답을 잃으면, 같은 교환권을 다시 보낼 때 같은 멱등 키를 써서 수령됐다고 한다`, async (t) => {
    const s = await openPickup(t);
    s.server.routes[PICKUP] = broken(s.real[PICKUP]);
    await scan(s, A);
    await waitAlert(s, AGAIN, '답을 잃음');
    assert.doesNotMatch(alertsShown(s), ALREADY);
    s.server.routes[PICKUP] = s.real[PICKUP];
    await s.change(box(s), A);
    await s.click(button(s, SEND));
    await picked(s, 1, 4);
    assert.equal(alertsShown(s), '');
    assert.equal(distinctKeys(s, PICKUP).length, 1, '다시 보내며 새 키를 만들었다');
  });
}

test('MS-06 ⑪ 답을 잃은 뒤 다른 교환권을 찍으면 새 키로 간다', async (t) => {
  const s = await openPickup(t);
  s.server.routes[PICKUP] = lost(s.real[PICKUP]);
  await scan(s, A);
  await waitAlert(s, AGAIN, '답을 잃음');
  s.server.routes[PICKUP] = s.real[PICKUP];
  await s.change(box(s), B);
  await s.click(button(s, SEND));
  await picked(s, 2);
  assert.equal(distinctKeys(s, PICKUP).length, 2);
});

test('MS-06 ⑫ 리더기가 빠르게 두 번 쳐도 한 번만 가고, 칸에 겹친 값이 남지 않는다', async (t) => {
  const s = await openPickup(t);
  const answer = held(s.real[PICKUP]);
  s.server.routes[PICKUP] = answer;
  await Promise.all([scan(s, A), s.key('Enter')]);
  await scan(s, A);
  for (const b of buttons(s, SEND)) await s.click(b);
  assert.equal(sent(s), 1);
  assert.ok(!doneSaid(s).includes('기념품'), '답이 오기 전에 됐다고 했다');
  answer.release();
  await picked(s, 1, 4);
  assert.equal(sent(s), 1);
  assert.equal(alertsShown(s), '');
  assert.equal(box(s).value, '');
  s.server.routes[PICKUP] = s.real[PICKUP];
  await scan(s, B);
  await picked(s, 2);
});

test('MS-06 ⑯ 앞 교환권을 처리하는 동안 찍은 다른 교환권은 처리되거나, 칸에 남거나, 처음부터 쳐지지 않는다', async (t) => {
  const s = await openPickup(t);
  const answer = held(s.real[PICKUP]);
  s.server.routes[PICKUP] = answer;
  await scan(s, A);
  await scan(s, B);
  const typed = box(s).value.includes(B) || sent(s) > 1 || s.remembers(B);
  answer.release();
  await s.until(() => s.db.items[0].status === 'PICKED_UP', '첫 교환권');
  await s.settle();
  const done = s.db.items.find((x) => x.orderId === orderId(2)).status === 'PICKED_UP';
  if (typed) assert.ok(done || box(s).value.includes(B), '찍힌 교환권이 말없이 사라졌다');
  if (!done) assert.ok(!doneSaid(s).includes(thing(2)), '처리하지 않은 교환권을 처리했다고 했다');
});

test('MS-06 ⑬ 수령을 마친 교환권을 다시 내밀면 또 수령됐다고 하지 않는다', async (t) => {
  const s = await openPickup(t);
  await scan(s, A);
  await picked(s, 1);
  await s.change(box(s), A);
  await s.click(button(s, SEND));
  await s.settle();
  // 잠깐 막아 보내지 않는 것도 맞다. 보냈으면 새 키여야 서버가 이미 수령했다고 답한다(같은 키면 처음 성공을 되풀이한다)
  assert.equal(distinctKeys(s, PICKUP).length, sent(s), '끝난 수령의 멱등 키를 다시 써서 옛 성공을 받았다');
  if (sent(s) > 1) {
    await waitAlert(s, ALREADY, '이미 수령');
    assert.ok(!doneSaid(s).includes('기념품'));
  }
});

test('MS-06 ⑭ 실패한 뒤에도 다음 교환권을 바로 찍을 수 있고, 앞의 값과 이어 붙지 않는다', async (t) => {
  const s = await openPickup(t);
  await scan(s, tokenOf(77));
  await waitAlert(s, VOUCHER, '404');
  await scan(s, B);
  await picked(s, 2);
  assert.deepEqual(callsOf(s, PICKUP).map((c) => JSON.parse(c.body).voucherToken), [tokenOf(77), B]);
});

/* ---------- MS-07 ---------- */

test('MS-07 ① 처리한 교환권 값은 칸·메모리·주소·저장소·콘솔에 남지 않는다 [ASVS v5.0.0-14.2.1, v5.0.0-14.3.3]', async (t) => {
  const s = await openPickup(t);
  await s.change(box(s), A);
  assert.equal(s.remembers(A), true, '도우미가 적은 값을 찾지 못한다');
  await s.click(button(s, SEND));
  await picked(s, 1);
  forgets(s, [A]);
  leavesNoTrace(s, [A]);
});

test('MS-07 ② 실패해도 주소·저장소·콘솔에 남지 않고, 화면에 값을 되풀이해 적지 않는다', async (t) => {
  for (const answer of [offline, NO_ITEM, STATE_CONFLICT, status(500)]) {
    await t.test(String(answer === offline ? '연결 실패' : (await answer()).status), async (t2) => {
      const s = await openPickup(t2, { routes: { [PICKUP]: answer } });
      await scan(s, A);
      await waitAlert(s, /./, '실패');
      leavesNoTrace(s, [A]);
      assert.ok(!s.shownText().includes(A));
    });
  }
});

test('MS-07 ③ 적던 값과 답을 잃은 값은 닫으면 메모리에서 지운다. 다시 열면 빈 칸이다', async (t) => {
  const s = await openPickup(t, { routes: { [PICKUP]: offline } });
  await scan(s, A);
  await waitAlert(s, AGAIN, '실패');
  await s.change(box(s), B);
  const [close] = dialogs(s).length > 0 ? buttons(s, /닫기/, dialogs(s)[0]) : buttons(s, /닫기|접기/);
  if (close) {
    await s.click(close);
    forgets(s, [A, B]);
    await s.click(button(s, OPEN));
    assert.equal(box(s).value, '');
  }
  // 다른 탭으로 옮겨 이 화면을 떠난다
  await s.change(box(s), B);
  await s.visit({ pathname: '/products', search: '?tab=settle', file: 'products/page.tsx' });
  forgets(s, [A, B]);
  leavesNoTrace(s, [A, B]);
});

test('MS-07 ④ 브라우저가 칸의 값을 기억하지 않게 한다', async (t) => {
  const s = await openPickup(t);
  assert.equal(box(s).getAttribute('autoComplete') ?? box(s).getAttribute('autocomplete'), 'off');
});

test('MS-07 ⑤ 휴대폰에는 현장 수령의 버튼·칸·보내기가 없고 그 자리에 안내 카드가 있다', async (t) => {
  const s = await openMerch(t, 'ship', { items: [pickupItem(1)], vouchers: { [A]: orderId(1) } }, PHONE);
  await ready(s);
  assert.deepEqual([buttons(s, OPEN).length, fields(s, VOUCHER).length, buttons(s, SEND).length], [0, 0, 0]);
  assert.ok(bigScreenNotices(s).length > 0, `안내 카드가 없다: ${s.shownText()}`);
});

test('MS-07 ⑥ 태블릿에서는 현장 수령을 처리할 수 있고, 휴대폰 안내 카드는 없다', async (t) => {
  const s = await openPickup(t, {}, TABLET);
  assert.equal(bigScreenNotices(s).length, 0);
  await scan(s, A);
  await picked(s, 1, 4);
});

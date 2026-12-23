// 주문별 배송지 보기(SCR-023 [배송·반품 처리], d5 §6.6, POL-023, FR-064, ADR-0531).
// 콘솔의 /products?tab=ship을 실제로 연다. 읽을 때마다 접속기록이 남으므로 요청 수도 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { held, status } from '../../shared/lib/render.test.harness.mjs';
import { dialog, forgets, leavesNoTrace, says } from '../../shared/lib/render.test.auth.mjs';
import { cancelDialog, waitAlert } from '../../shared/lib/render.test.event.mjs';
import { ADDRESS, addressOf, buttons, callsOf, dialogs, itemOf, openMerch, orderId, orderNumber, PHONE, pickupItem, RAW, ready, rowButton, squash, textOf, thing } from '../../shared/lib/render.test.merch.mjs';

const VIEW = /^배송지 보기$/;
const RETRY = '다시 불러오기';
const secretsOf = (n) => [addressOf(n).recipientName, addressOf(n).recipientPhone, addressOf(n).address];
const open = async (t, options = {}, rest = {}) => {
  const s = await openMerch(t, 'ship', { items: [itemOf(1), itemOf(2), pickupItem(3)], ...options }, rest);
  await ready(s);
  return s;
};
const view = (s, n) => s.click(rowButton(s, n, VIEW));
const reads = (s, n) => callsOf(s, ADDRESS(orderId(n))).length;
const shows = (s, n) => s.until(() => dialogs(s).length > 0 && textOf(dialog(s)).includes(addressOf(n).address), `${n}번 주문의 배송지`);

for (const [n, where, rest] of [['①', '태블릿·데스크톱', {}], ['②', '휴대폰', PHONE]]) {
  test(`SCR-023 배송지 ${n} ${where}: 누르기 전에는 읽지 않고, 누르면 한 번 읽어 원문과 볼 수 있는 기간, 기록된다는 안내를 보인다`, async (t) => {
    const s = await open(t, { addresses: { [orderId(1)]: { retentionEndsAt: '2027-03-20T15:00:00.000Z' } } }, rest);
    assert.match(s.shownText(), /배송지 보기[^.]*접속기록/, '열기 전에 기록된다고 알리지 않는다');
    assert.deepEqual([reads(s, 1), reads(s, 2)], [0, 0]);

    const button = rowButton(s, 1, VIEW);
    await Promise.all([s.click(button), s.click(button)]);
    await shows(s, 1);
    assert.deepEqual([reads(s, 1), reads(s, 2)], [1, 0]);
    const words = squash(textOf(dialog(s)));
    for (const secret of secretsOf(1)) assert.ok(words.includes(secret), secret);
    assert.ok(words.includes(orderNumber(1)));
    assert.match(words, /접속기록에 남습니다/);
    // 3월 21일 0시(KST)에 끝나므로 마지막 날은 20일이다
    assert.match(words, /2027년 3월 20일\(토\)까지/);
    assert.doesNotMatch(words, RAW);
  });
}

test('SCR-023 배송지 ③ 현장 수령 주문에는 [배송지 보기]가 없다', async (t) => {
  const s = await open(t, { items: [pickupItem(3)] });
  assert.equal(buttons(s, VIEW).length, 0);
});

test('SCR-023 배송지 ④ 닫으면(버튼이나 Esc) 화면이 배송지를 잊고 초점이 연 버튼으로 돌아간다. 다시 열면 새로 읽는다', async (t) => {
  const s = await open(t);
  for (const [i, close] of [() => cancelDialog(s), () => s.key('Escape')].entries()) {
    const opener = rowButton(s, 1, VIEW);
    await s.click(opener);
    await shows(s, 1);
    assert.ok(dialog(s).contains(s.focused()), '초점이 창 안에 없다');
    await close();
    assert.equal(dialogs(s).length, 0);
    assert.equal(s.focused(), rowButton(s, 1, VIEW));
    forgets(s, secretsOf(1));
    assert.equal(reads(s, 1), i + 1);
  }
  leavesNoTrace(s, secretsOf(1));
});

test('SCR-023 배송지 ⑤ 앞 주문의 늦은 답이 뒤에 연 주문의 배송지를 덮지 않고, 닫은 창을 다시 열지 않는다', async (t) => {
  const s = await open(t);
  const late = held(s.real[ADDRESS(orderId(1))]);
  s.server.routes[ADDRESS(orderId(1))] = late;
  await view(s, 1);
  await cancelDialog(s);
  await view(s, 2);
  await shows(s, 2);
  late.release();
  await s.settle();
  assert.ok(textOf(dialog(s)).includes(thing(2)));
  assert.ok(textOf(dialog(s)).includes(addressOf(2).address));
  forgets(s, secretsOf(1));
});

for (const [n, what, answer, words] of [
  ['⑥', '404면 볼 배송지가 없다고', status(404, 'not-found'), /배송지가 없습니다/],
  ['⑦', '410이면 볼 수 있는 기간이 끝났다고', status(410, 'retention-ended'), /기간이 끝났습니다/],
  ['⑧', '403이면 권한이 없다고', status(403), /권한이 없습니다/],
]) {
  test(`SCR-023 배송지 ${n} ${what} 알리고, 같은 답일 다시 읽기를 권하지 않는다`, async (t) => {
    const s = await open(t, { routes: { [ADDRESS(orderId(1))]: answer } });
    await view(s, 1);
    await waitAlert(s, words, what);
    assert.equal(buttons(s, RETRY).length, 0);
    assert.doesNotMatch(squash(textOf(dialog(s))), RAW);
  });
}

test('SCR-023 배송지 ⑨ 읽지 못하면 알리고, [다시 불러오기]를 누르면 그 주문을 다시 읽는다', async (t) => {
  const s = await open(t, { routes: { [ADDRESS(orderId(1))]: status(500) } });
  await view(s, 1);
  await waitAlert(s, /불러오지 못했습니다/, '실패');
  s.server.routes[ADDRESS(orderId(1))] = s.real[ADDRESS(orderId(1))];
  await s.click(buttons(s, RETRY)[0]);
  await shows(s, 1);
  await says(s, thing(1));
  assert.equal(reads(s, 2), 0);
});

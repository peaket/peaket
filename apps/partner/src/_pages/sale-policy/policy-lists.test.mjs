// 판매 자격 명단과 판매 정책의 읽기 상태(SCR-024, d5 §6.7, ADR-0261 결정 6·7, ADR-0520 결정 1·6). 계획 FEAT-partner-event-truth-2026-12-23 ET-01·ET-06·ET-08·ET-09.
// 콘솔의 /events/[id]/policy를 실제로 연다. 답의 상태 코드·오류 이름은 core-svc application/sale-eligibility-lists.ts와 problems.ts의 것이다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flat, held, nameOf, offline, ok, status } from '../../shared/lib/render.test.harness.mjs';
import { contractOf, dialogs, everSaid, goOn, press } from '../../shared/lib/render.test.auth.mjs';
import { asked, askedFirst, buttonIn, cancelDialog, DETAIL, inMain, isDead, LISTS, NOT_FOUND, POLICY, REMOVE, rowWith, SEATMAP, selects, UPLOAD, waitAlert } from '../../shared/lib/render.test.event.mjs';
import {
  addPresale, addRefund, alertsShown, button, buttons, CREW, FAN, field, fieldName, fill, form, listSelect, lists, listsOf, NAME, NO_LISTS, NO_SAND, openPolicy, optionsOf, pickRule, PRESALE, ready, reasonOf, ruleNames, says, set, simulation, startRule, stateOf, textOf, UNSAVED, val,
} from '../../shared/lib/render.test.policy.mjs';

process.env.TZ = 'America/New_York';

const PAST = '2026-10-12T11:00:00.000Z';
const FUTURE = '2099-10-12T11:00:00.000Z';
const LOADING = /불러오는 중|읽는 중/;

/** 저장하지 않은 규칙 하나와 적던 폼이 있는 화면 */
async function writing(t, o = {}) {
  const s = await openPolicy(t, { rules: [NO_SAND], ...o });
  await ready(s);
  await addRefund(s, '저장 안 한 규칙');
  await startRule(s, 'presale');
  await set(s, NAME, '적던 이름');
  return s;
}
/** 명단을 다루는 동안 곁의 것이 그대로인가: 저장하지 않은 규칙, 적던 폼, 정책·공연·좌석맵을 다시 읽지 않음 */
function untouched(s) {
  assert.deepEqual(ruleNames(s), [NO_SAND.name, '저장 안 한 규칙']);
  assert.equal(stateOf(s, '저장 안 한 규칙'), '저장 전');
  assert.match(s.shownText(), UNSAVED);
  assert.equal(val(s, NAME), '적던 이름');
  assert.deepEqual([POLICY, DETAIL, SEATMAP].map((r) => asked(s, r)), [1, 1, 1], '명단 말고 다른 것까지 다시 읽었다');
}
const listed = (s, name) => textOf(lists(s)).includes(name);

/* ---------- ET-01 읽는 중·실패·0개·있음 ---------- */

test('ET-01 ① 명단을 읽는 중·읽지 못함·0개·있음이 서로 다르게 보인다', async (t) => {
  const answer = held(status(500));
  const s = await openPolicy(t, { rules: [NO_SAND], routes: { [LISTS]: answer } });
  await s.until(() => buttons(s, /규칙에 넣기/).length > 0, '정책');
  assert.match(textOf(lists(s)), LOADING);
  answer.release();
  await waitAlert(s, /명단/, '명단 읽기 실패');
  assert.doesNotMatch(textOf(lists(s)), LOADING);
  assert.equal(everSaid(s, NO_LISTS), false, '읽지 못했거나 읽는 중인데 없다고 했다');
  s.server.routes[LISTS] = listsOf();
  await press(s, /다시/, lists(s));
  await says(s, NO_LISTS);
  assert.equal(alertsShown(s), '');
});

test('ET-01 ② 명단만 다시 읽는다. 적던 폼과 저장하지 않은 규칙은 그대로다', async (t) => {
  const s = await writing(t, { routes: { [LISTS]: status(500) } });
  const before = asked(s, LISTS);
  s.server.routes[LISTS] = listsOf(FAN);
  await press(s, /다시/, lists(s));
  await s.until(() => listed(s, FAN.name), '명단');
  assert.equal(asked(s, LISTS), before + 1);
  assert.equal(alertsShown(s), '');
  untouched(s);
});

test('ET-01 ③ 명단을 읽지 못해도 정책은 쓸 수 있다', async (t) => {
  const s = await openPolicy(t, { rules: [NO_SAND], routes: { [LISTS]: status(500) } });
  await ready(s);
  await pickRule(s, NO_SAND.name);
  await set(s, NAME, '이름만 바꿈');
  await press(s, /규칙에 넣기/);
  await press(s, '판매 정책 저장');
  await s.until(() => s.db.saves.length === 1, '저장');
});

test('ET-01 ④ 정책을 읽지 못하면 규칙이 없다고 하지 않고 다시 읽기를 준다', async (t) => {
  const s = await openPolicy(t, { rules: [NO_SAND], routes: { [POLICY]: status(500) } });
  await waitAlert(s, /판매 정책/, '정책 읽기 실패');
  assert.doesNotMatch(s.shownText(), /등록한 규칙이 없습니다|공연을 찾을 수 없습니다/);
  s.server.routes[POLICY] = ok({ rules: [NO_SAND], version: 7, pending: false });
  const retry = buttons(s, /다시/);
  await s.click(retry.find((b) => /정책|불러오기|읽기|시도/.test(nameOf(b))));
  await ready(s);
  assert.deepEqual(ruleNames(s), [NO_SAND.name]);
  assert.equal(asked(s, POLICY), 2);
  assert.equal(asked(s, DETAIL), 1);
});

test('ET-01 ⑤ 정책을 읽는 동안 규칙이 없다고 하지 않는다', async (t) => {
  const s = await openPolicy(t, { rules: [NO_SAND], routes: { [POLICY]: held(status(500)) } });
  await says(s, LOADING);
  assert.equal(everSaid(s, '등록한 규칙이 없습니다'), false);
});

/* ---------- ET-06 명단 잠금 시각 ---------- */

test('ET-06 ⑦ 명단의 잠금 시각은 브라우저 시간대와 상관없이 KST다', async (t) => {
  const s = await openPolicy(t, { lists: [{ ...FAN, lockedAt: '2027-01-09T16:30:00.000Z' }] });
  await ready(s);
  const row = textOf(rowWith(s, FAN.name, /지우기/));
  assert.match(row, /1(\/|월 |\. ?)10.*(01:30|오전 0?1:30)/);
  assert.doesNotMatch(row, /11:30|16:30|04:30/);
});

/* ---------- ET-08 명단 올리기 ---------- */

const KEY = /명단 키/;
const LABEL = /명단 이름/;
const SEND = '명단 올리기';
const RESULT = { listKey: 'new-fans', version: 1, applied: 12_345, invalidLineCount: 3, invalidLines: [4, 9, 17], unknownLineCount: 2, unknownLines: [21, 40], fileSha256: 'a'.repeat(64) };
const FILE = new File(['ABC-DEFG\nHJK-LMNP\n'], '회원 명단.csv', { type: 'text/csv' });
const fileInput = (s) => {
  const found = inMain(s, (n) => n.tag === 'input' && n.getAttribute('type') === 'file');
  assert.equal(found.length, 1, '파일 칸이 하나가 아니다');
  return found[0];
};
async function fillUpload(s, { key = 'new-fans', name = '새 팬 모임', file = FILE } = {}) {
  await fill(s, KEY, key, lists(s));
  await fill(s, LABEL, name, lists(s));
  if (file) await s.attach(fileInput(s), file);
  assert.deepEqual(s.server.writes(), [], '[명단 올리기]를 누르기 전에 보냈다');
}
/** 보낸 올리기의 칸을 계약으로 확인하고 돌려준다 */
async function sent(s) {
  const calls = s.server.calls.filter((c) => c.method === 'POST');
  assert.equal(calls.length, 1, `올리기가 한 번이 아니다(${calls.length}번)`);
  assert.ok(calls[0].headers['x-requested-with'], 'X-Requested-With이 없다(서버가 400으로 거절한다)');
  const data = Object.fromEntries(await new Response(calls[0].body, { headers: { 'content-type': calls[0].headers['content-type'] } }).formData());
  const body = (await contractOf('CreatePartnerSaleEligibilityListBody')).parse(data);
  return { key: body.key, name: body.name, text: await body.file.text() };
}

test('ET-08 ① 키와 이름은 명단 칸의 값만 쓰고 규칙 폼의 값과 섞이지 않는다', async (t) => {
  const s = await writing(t, { routes: { [UPLOAD]: ok(RESULT) } });
  await s.change(listSelect(s), CREW.key);
  await fillUpload(s);
  await press(s, SEND, lists(s));
  await s.until(() => s.server.writes().length === 1, '올리기');
  await s.settle();
  assert.deepEqual(await sent(s), { key: 'new-fans', name: '새 팬 모임', text: await FILE.text() });
  assert.equal(listSelect(s).value, CREW.key, '올렸더니 규칙이 고른 명단이 바뀌었다');
  untouched(s);
});

test('ET-08 ② 올리면 반영·형식 오류·없는 코드의 수와 행 번호가 보이고, 새 명단이 목록과 고르기 칸에 든다', async (t) => {
  (await contractOf('SaleEligibilityUploadResult')).parse(RESULT);
  const s = await writing(t, { routes: { [UPLOAD]: ok(RESULT) } });
  await fillUpload(s);
  s.server.routes[LISTS] = listsOf(FAN, CREW, { ...FAN, key: 'new-fans', name: '새 팬 모임' });
  await press(s, SEND, lists(s));
  await s.until(() => listed(s, '새 팬 모임') && optionsOf(listSelect(s)).some((o) => o.value === 'new-fans' && o.text.includes('새 팬 모임')), '새 명단');
  const words = s.shownText();
  assert.match(words, /반영 12,?345명/);
  assert.match(words, /형식 오류 3줄\D*4\D+9\D+17/);
  assert.match(words, /없는 코드 2줄\D*21\D+40/);
  assert.equal(alertsShown(s), '');
  untouched(s);
});

test('ET-08 ③ 올린 뒤 목록 읽기만 실패하면 올린 것은 성공이고 목록에만 실패를 보인다', async (t) => {
  const s = await writing(t, { routes: { [UPLOAD]: ok(RESULT) } });
  await fillUpload(s);
  s.server.routes[LISTS] = status(500);
  await press(s, SEND, lists(s));
  await waitAlert(s, /명단/, '목록 읽기 실패');
  assert.match(s.shownText(), /반영 12,?345명/);
  assert.doesNotMatch(s.shownText(), /올리지 못했습니다/);
  assert.ok(!s.shownText().includes(NO_LISTS));
  s.server.routes[LISTS] = listsOf(FAN);
  await press(s, /다시/, lists(s));
  await s.until(() => listed(s, FAN.name), '명단');
  assert.equal(s.server.writes().length, 1, '목록을 다시 읽으려다 또 올렸다');
  untouched(s);
});

test('ET-08 ④ 있는 키면 바꿔 넣는다고 알리고 확인을 받은 뒤 한 번만 보낸다. 그만두면 보내지 않는다', async (t) => {
  const s = await writing(t, { routes: { [UPLOAD]: ok({ ...RESULT, listKey: CREW.key, version: 2 }) } });
  await fillUpload(s, { key: CREW.key, name: '후원 회원(둘째)' });
  const box = await askedFirst(s, button(s, SEND, lists(s)));
  assert.match(textOf(box), /바꿔 넣/);
  assert.ok(textOf(box).includes(CREW.name) || textOf(box).includes(CREW.key), '어느 명단인지 없다');
  await cancelDialog(s);
  assert.deepEqual([dialogs(s).length, s.server.writes()], [0, []]);
  assert.equal(field(s, KEY, lists(s)).value, CREW.key, '그만두었더니 적은 값이 사라졌다');
  await askedFirst(s, button(s, SEND, lists(s)));
  await goOn(s);
  await s.until(() => s.server.writes().length > 0, '올리기');
  assert.equal((await sent(s)).key, CREW.key);
  untouched(s);
});

test('ET-08 ⑤ 목록을 읽지 못했으면 있는 키인지 모르므로 묻지 않고 보내지 않는다', async (t) => {
  for (const [what, answer] of [['읽지 못함', status(500)], ['읽는 중', held(status(500))]]) {
    await t.test(what, async (t2) => {
      const s = await openPolicy(t2, { routes: { [LISTS]: answer, [UPLOAD]: ok(RESULT) } });
      await s.until(() => buttons(s, SEND).length > 0, '명단 구역');
      const b = button(s, SEND, lists(s));
      if (await isDead(s, b)) return;
      await fillUpload(s, { key: CREW.key });
      await askedFirst(s, button(s, SEND, lists(s)));
    });
  }
});

const at = (name) => (s) => field(s, name, lists(s));
for (const [n, what, values, wrong] of [
  ['⑥', '키가 두 글자면', { key: 'ab' }, at(KEY)],
  ['⑦', '키에 한글이나 빈칸이 있으면', { key: '팬 클럽' }, at(KEY)],
  ['⑧', '키에 밑줄이 있으면', { key: 'fan_2026' }, at(KEY)],
  ['⑨', '키가 33자면', { key: 'f'.repeat(33) }, at(KEY)],
  ['㉕', '키에 대문자가 있으면(서버는 400이다)', { key: 'Fan-2026' }, at(KEY)],
  ['⑩', '이름을 비우면', { name: '' }, at(LABEL)],
  ['⑪', '이름이 41자면', { name: '이'.repeat(41) }, at(LABEL)],
  ['⑫', '파일을 고르지 않으면', { file: null }, fileInput],
]) {
  test(`ET-08 ${n} ${what} 보내지 않고 까닭을 보인다`, async (t) => {
    const s = await openPolicy(t, { routes: { [UPLOAD]: ok(RESULT) } });
    await ready(s);
    await fillUpload(s, values);
    const b = button(s, SEND, lists(s));
    // 맞게 적을 때까지 꺼 두어도 된다. 그때는 버튼이나 그 칸이 까닭을 가리켜야 한다
    if (await isDead(s, b)) return assert.notEqual(reasonOf(s, b, wrong(s)), '', '말없이 꺼 두었다');
    await s.click(b);
    assert.deepEqual(s.server.writes(), []);
    assert.notEqual(alertsShown(s), '');
  });
}

for (const [n, what, answer, words] of [
  ['⑬', '그 사이 잠김(409)', status(409, 'sale-eligibility-list-locked'), /잠/],
  ['⑭', '판매 중지(409)', status(409, 'production-suspended'), /중지/],
  ['⑮', '명단 10개(409)', status(409, 'sale-eligibility-list-limit'), /10개/],
  ['⑯', '역할(403)', status(403, 'partner-admin-required'), /파트너 관리자/],
  ['⑰', '8MB 넘음(413)', status(413, 'sale-eligibility-upload-too-large'), /8MB/],
  ['⑱', '읽을 수 없는 파일(422)', status(422, 'sale-eligibility-upload-rejected', {}, { detail: '압축 파일은 받지 않는다' }), /파일|형식/],
  ['⑲', '너무 자주(429)', status(429, 'sale-eligibility-upload-limited', { 'retry-after': '1800' }), /자주|뒤/],
  ['⑳', '회원 코드 확인 불가(503)', status(503, 'member-code-lookup-unavailable', { 'retry-after': '5' }), /다시|뒤/],
  ['㉑', '연결 실패', offline, /다시|연결/],
]) {
  test(`ET-08 ${n} 올리기 실패(${what})를 알리고, 적은 값을 두며, 반영했다고 하지 않는다`, async (t) => {
    const s = await writing(t, { routes: { [UPLOAD]: answer } });
    await fillUpload(s);
    await press(s, SEND, lists(s));
    await waitAlert(s, words, what);
    assert.doesNotMatch(s.shownText(), /반영 |undefined|null|sale-eligibility|member-code/);
    assert.deepEqual([field(s, KEY, lists(s)).value, field(s, LABEL, lists(s)).value], ['new-fans', '새 팬 모임']);
    assert.equal(s.server.writes().length, 1, '올리기를 저절로 다시 보냈다');
    untouched(s);
  });
}

test('ET-08 ㉒ 두 번 눌러도 한 번만 올린다', async (t) => {
  const answer = held(ok(RESULT));
  const s = await openPolicy(t, { routes: { [UPLOAD]: answer } });
  await ready(s);
  await fillUpload(s);
  const b = button(s, SEND, lists(s));
  await Promise.all([s.click(b), s.click(b)]);
  await s.click(button(s, SEND, lists(s)));
  assert.equal(s.server.writes().length, 1);
  answer.release();
  await says(s, /반영 12,?345명/);
  assert.equal(s.server.writes().length, 1);
});

test('ET-08 ㉓ 실무자에게는 올리기와 지우기가 꺼지고 까닭이 보인다. 규칙은 고칠 수 있다 [ASVS v5.0.0-8.3.1]', async (t) => {
  const s = await openPolicy(t, { member: true, routes: { [UPLOAD]: ok(RESULT), [REMOVE(CREW.key)]: status(204) } });
  await ready(s);
  assert.ok(await isDead(s, button(s, SEND, lists(s))));
  for (const l of [FAN, CREW]) assert.ok(await isDead(s, buttonIn(rowWith(s, l.name, /지우기/), /지우기/)));
  assert.match(textOf(lists(s)), /파트너 관리자/);
  await addPresale(s, '실무자의 초안');
  await press(s, '판매 정책 저장');
  await s.until(() => s.db.saves.length === 1, '저장');
});

test('ET-08 ㉔ 규칙과 시뮬레이션의 명단은 목록에서 이름으로 고른다. 글로 적는 칸이 없다', async (t) => {
  const s = await openPolicy(t);
  await ready(s);
  await startRule(s, 'presale');
  const names = optionsOf(listSelect(s)).map((o) => o.text).join(' | ');
  for (const l of [FAN, CREW]) assert.ok(names.includes(l.name), names);
  assert.equal(flat(form(s)).filter((n) => n.tag === 'input' && n.getAttribute('type') !== 'radio' && /명단/.test(fieldName(s, n))).length, 0);
  assert.equal(selects(s, /명단/, simulation(s)).length, 1);
});

/* ---------- ET-09 명단 지우기 ---------- */

const removeButton = (s, name) => buttonIn(rowWith(s, name, /지우기/), /지우기/);

test('ET-09 ① 이름을 보이고 확인을 받은 뒤 한 번만 지운다. 그만두면 보내지 않는다', async (t) => {
  const s = await writing(t, { routes: { [REMOVE(CREW.key)]: status(204) } });
  const box = await askedFirst(s, removeButton(s, CREW.name));
  assert.ok(textOf(box).includes(CREW.name));
  assert.ok(!textOf(box).includes(FAN.name));
  await cancelDialog(s);
  assert.deepEqual([dialogs(s).length, s.server.writes()], [0, []]);
  await askedFirst(s, removeButton(s, CREW.name));
  s.server.routes[LISTS] = listsOf(FAN);
  await goOn(s);
  await s.until(() => dialogs(s).length === 0 && !listed(s, CREW.name), '지운 명단이 빠짐');
  assert.deepEqual(s.server.writes(), [REMOVE(CREW.key)]);
  assert.ok(s.server.calls.find((c) => c.method === 'DELETE').headers['x-requested-with']);
  assert.ok(listed(s, FAN.name));
  assert.equal(alertsShown(s), '');
  untouched(s);
});

test('ET-09 ② 잠긴 명단은 버튼이 꺼지고 까닭이 보인다. 잠글 시각이 아직이면 지울 수 있다', async (t) => {
  const s = await openPolicy(t, { lists: [{ ...FAN, lockedAt: PAST }, { ...CREW, lockedAt: FUTURE }], routes: { [REMOVE(CREW.key)]: status(204) } });
  await ready(s);
  const locked = rowWith(s, FAN.name, /지우기/);
  assert.ok(await isDead(s, buttonIn(locked, /지우기/)));
  assert.match(textOf(locked) + s.described(buttonIn(locked, /지우기/)), /잠겨|잠긴|잠겼/);
  await askedFirst(s, removeButton(s, CREW.name));
});

for (const [n, what, answer, words] of [
  ['③', '그 사이 잠김(409)', status(409, 'sale-eligibility-list-locked'), /잠/],
  ['④', '판매 중지(409)', status(409, 'production-suspended'), /중지/],
  ['⑤', '역할(403)', status(403, 'partner-admin-required'), /파트너 관리자/],
  ['⑥', '서버 오류(500)', status(500), /다시/],
  ['⑦', '연결 실패', offline, /다시|연결/],
]) {
  test(`ET-09 ${n} 지우기 실패(${what})를 알리고 명단과 저장하지 않은 규칙을 둔다`, async (t) => {
    const s = await writing(t, { routes: { [REMOVE(CREW.key)]: answer } });
    await askedFirst(s, removeButton(s, CREW.name));
    await goOn(s);
    await waitAlert(s, words, what);
    assert.ok(listed(s, CREW.name));
    assert.doesNotMatch(alertsShown(s), /undefined|null|sale-eligibility|production-/);
    untouched(s);
  });
}

test('ET-09 ⑧ 이미 없는 명단(404)이면 실패라 하지 않고 목록만 맞춘다', async (t) => {
  const s = await writing(t, { routes: { [REMOVE(CREW.key)]: NOT_FOUND } });
  await askedFirst(s, removeButton(s, CREW.name));
  s.server.routes[LISTS] = listsOf(FAN);
  await goOn(s);
  await s.until(() => dialogs(s).length === 0 && !listed(s, CREW.name), '목록이 맞춰짐');
  assert.equal(alertsShown(s), '');
  assert.doesNotMatch(s.shownText(), /공연을 찾을 수 없습니다/);
  untouched(s);
});

test('ET-09 ⑨ 지운 뒤 목록 읽기가 실패해도 지우지 못했다고 하지 않는다', async (t) => {
  const s = await writing(t, { routes: { [REMOVE(CREW.key)]: status(204) } });
  await askedFirst(s, removeButton(s, CREW.name));
  s.server.routes[LISTS] = status(500);
  await goOn(s);
  await s.until(() => s.server.writes().length === 1 && dialogs(s).length === 0, '지우기');
  await s.settle();
  assert.doesNotMatch(s.shownText(), /지우지 못했습니다/);
  assert.ok(!s.shownText().includes(NO_LISTS));
  untouched(s);
});

test('ET-09 ⑩ 지운 명단을 쓰는 규칙은 말없이 바뀌지 않는다', async (t) => {
  const s = await openPolicy(t, { rules: [PRESALE], routes: { [REMOVE(FAN.key)]: status(204) } });
  await ready(s);
  await pickRule(s, PRESALE.name);
  await askedFirst(s, removeButton(s, FAN.name));
  s.server.routes[LISTS] = listsOf(CREW);
  await goOn(s);
  await s.until(() => !listed(s, FAN.name), '지운 명단이 빠짐');
  assert.equal(listSelect(s).value, FAN.key);
  await set(s, NAME, '이름만 바꿈');
  await press(s, /규칙에 넣기/);
  await press(s, '판매 정책 저장');
  await s.until(() => s.db.saves.length === 1, '저장');
  assert.equal(s.db.saves[0][0].rule.if.has, FAN.key);
});

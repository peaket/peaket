// 판매 정책의 규칙(SCR-024, d5 §6.7, ADR-0261·0520). 계획 FEAT-partner-event-truth-2026-12-23 ET-02~ET-07.
// 콘솔의 /events/[id]/policy를 실제로 연다. 서버 대역은 저장을 서버와 같은 검사 함수로 받는다(render.test.policy.mjs).
// 가장 보려는 것: 저장하지 않은 규칙과 폼이 모르는 조건이 말없이 사라지거나 바뀌지 않는가.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flat, held, offline, status } from '../../shared/lib/render.test.harness.mjs';
import { dialogs, goOn } from '../../shared/lib/render.test.auth.mjs';
import { asked, cancelDialog, choose, chosenValue, DETAIL, detailOf, draftOf, EVENTS, eventOf, inMain, isDead, layoutOf, LISTS, POLICY, PRODUCTION, R1, R2, R3, SAVE, SEATMAP, select, selects, shownChoice, waitAlert } from '../../shared/lib/render.test.event.mjs';
import {
  addPresale, addRefund, alertsShown, button, buttons, CREW, FAN, field, form, FROM, gradeSelect, headState, instants, kindRadio, LIMIT, listSelect, LOCKED_RULE, NAME, NO_SAND, openPolicy, optionsOf, pickRule, PRESALE,
  PUT_RULE, putRule, RATE, RAW, ready, reasonOf, REFUND, removeRule, ruleNames, save, SAVE_ALL, saveOff, saves, says, set, simulation, squash, startRule, stateOf, textOf, TO, UNSAVED, val, lists,
} from '../../shared/lib/render.test.policy.mjs';

process.env.TZ = 'America/New_York';

/* ---------- ET-02 등급·회차·1인 한도는 서버 값 ---------- */

test('ET-02 ① 등급은 좌석맵의 이름으로 고르고 ID로 보낸다. 서버에 없는 R·S·A는 보이지 않는다', async (t) => {
  const s = await openPolicy(t);
  await ready(s);
  await startRule(s, 'grade');
  const names = optionsOf(gradeSelect(s)).map((o) => o.text).join(' | ');
  assert.match(names, /바다석.*모래석/);
  assert.doesNotMatch(names, /(^|\s)[RSA]($|\s)|t1/);
  await set(s, NAME, '모래석 막기');
  await choose(s, gradeSelect(s), '모래석');
  await putRule(s);
  assert.deepEqual(await save(s), [NO_SAND]);
});

test('ET-02 ② 1인 한도는 이 공연의 회차 가운데 가장 작은 한도로 검사한다. 넘으면 넣지 않고 사람 말로 알린다 [ASVS v5.0.0-2.2.1]', async (t) => {
  const s = await openPolicy(t);
  await ready(s);
  await startRule(s, 'presale');
  await set(s, NAME, '세 매까지');
  await choose(s, listSelect(s), FAN.name);
  await set(s, LIMIT, '3');
  await putRule(s);
  await waitAlert(s, /한도/, '한도 오류');
  assert.doesNotMatch(alertsShown(s), RAW);
  assert.deepEqual(ruleNames(s), []);
  await set(s, LIMIT, '2');
  await putRule(s);
  const [rule] = await save(s);
  assert.deepEqual([rule.name, rule.rule.then], ['세 매까지', { limitPerPerson: 2 }]);
});

for (const [n, what, layout] of [['③', '배치본이 없으면(404)', null], ['⑪', '배치본에 등급이 하나도 없으면', layoutOf([])]]) test(`ET-02 ${n} ${what} 등급 규칙 대신 좌석맵을 먼저 만들라는 안내와 링크가 있고, 다른 규칙은 넣고 저장할 수 있다`, async (t) => {
  const s = await openPolicy(t, { layout });
  await ready(s);
  const radio = kindRadio(s, 'grade');
  if (radio.props.disabled !== true) await s.check(radio);
  const links = inMain(s, (n) => n.tag === 'a' && n.closest('nav') === null && n.getAttribute('href')?.split('?')[0] === `/events/${PRODUCTION}/seatmap`);
  assert.equal(links.length, 1, `좌석맵으로 가는 안내 링크가 하나가 아니다: ${s.shownText()}`);
  assert.match(s.shownText(), /좌석맵을 먼저/);
  assert.equal(selects(s, /등급/, form(s)).length, 0, '고를 등급이 없는데 등급 칸이 있다');
  assert.equal(alertsShown(s), '', '배치본이 없는 것은 실패가 아니다');
  await addRefund(s, REFUND.name);
  assert.deepEqual(await save(s), [REFUND]);
});

/** 등급 규칙을 고르려 해도, 읽지 못했거나 읽는 중인 것을 배치본이 없다고 하지 않는가 */
async function neverSaysNoMap(s) {
  const radio = kindRadio(s, 'grade');
  if (radio.props.disabled !== true) await s.check(radio);
  assert.doesNotMatch(s.shownText(), /좌석맵을 먼저/, '읽지 못한 것을 배치본이 없다고 했다');
}

for (const [n, what, route, words] of [
  ['④', '좌석맵', SEATMAP, /등급|좌석맵/],
  ['⑤', '공연(회차)', DETAIL, /회차|공연/],
]) {
  test(`ET-02 ${n} ${what}을(를) 읽지 못하면 넣기와 저장이 꺼지고 까닭과 다시 읽기가 보인다. 다시 읽으면 적던 값 그대로 이어서 한다`, async (t) => {
    const s = await openPolicy(t, { rules: [NO_SAND, REFUND], routes: { [route]: status(500) } });
    await ready(s);
    await neverSaysNoMap(s);
    await startRule(s, 'presale');
    await set(s, NAME, '적던 이름');
    await removeRule(s, REFUND.name);
    assert.ok(await isDead(s, button(s, PUT_RULE)), '[규칙에 넣기]가 꺼지지 않았다');
    assert.ok(await isDead(s, button(s, SAVE_ALL)), '[판매 정책 저장]이 꺼지지 않았다');
    assert.match(alertsShown(s), words);
    const reads = [POLICY, LISTS].map((r) => asked(s, r));
    s.server.routes[route] = policyRoute(s, route);
    const retry = buttons(s, /다시/).filter((b) => !lists(s).contains(b));
    assert.ok(retry.length > 0, '다시 읽기가 없다');
    await s.click(retry[0]);
    await s.until(() => !saveOff(s), '저장이 켜짐');
    assert.deepEqual([POLICY, LISTS].map((r) => asked(s, r)), reads, '정책이나 명단까지 다시 읽었다');
    assert.equal(val(s, NAME), '적던 이름');
    assert.deepEqual(ruleNames(s), [NO_SAND.name]);
    assert.deepEqual(await save(s), [NO_SAND]);
  });
}
const policyRoute = (s, route) => (route === SEATMAP ? () => Response.json(layoutOf()) : () => Response.json(s.db.detail));

test('ET-02 ⑥ 등급이나 회차를 읽는 동안에도 넣기와 저장이 꺼져 있고, 배치본이 없다고 하지 않는다', async (t) => {
  for (const route of [SEATMAP, DETAIL]) {
    await t.test(route, async (t2) => {
      const answer = held(status(500));
      const s = await openPolicy(t2, { rules: [NO_SAND, REFUND], routes: { [route]: answer } });
      await s.settle();
      // 셋을 다 읽을 때까지 읽는 중이라고만 보여도 된다
      if (buttons(s, PUT_RULE).length === 0) return void (await says(s, /불러오는 중|읽는 중/));
      await removeRule(s, REFUND.name);
      assert.ok(await isDead(s, button(s, PUT_RULE)));
      assert.ok(await isDead(s, button(s, SAVE_ALL)));
      await neverSaysNoMap(s);
    });
  }
});

test('ET-02 ⑦ 시뮬레이션은 좌석맵의 등급과 고른 회차의 한도로 본다', async (t) => {
  const s = await openPolicy(t, { rules: [NO_SAND] });
  await ready(s);
  const box = () => simulation(s);
  const result = () => squash(flat(box()).filter((n) => n.getAttribute('role') === 'status').map(textOf).join(' '));
  await set2(s, box(), '1');
  const pick = async (grade, round) => {
    await choose(s, select(s, /등급/, box()), grade);
    await choose(s, select(s, /회차/, box()), round);
    return result();
  };
  assert.match(await pick('바다석', '2/6'), /허용.*4매/);
  assert.match(await pick('바다석', '2/7'), /허용.*2매/);
  assert.match(await pick('모래석', '2/6'), /거부/);
  // 폼에서 고르는 등급과 섞이지 않는다
  await startRule(s, 'grade');
  await choose(s, gradeSelect(s), '바다석');
  assert.match(result(), /거부/);
});

test('ET-02 ⑧ 시뮬레이션은 회차를 지정한 규칙을 그 회차에만 건다. 저장하지 않은 규칙도 함께 본다', async (t) => {
  const only = { version: 1, name: '둘째 날만 한 매', rounds: [R2], rule: { then: { limitPerPerson: 1 } } };
  const s = await openPolicy(t, { rules: [only, NO_SAND] });
  await ready(s);
  const box = () => simulation(s);
  await set2(s, box(), '1');
  const at = async (round) => {
    await choose(s, select(s, /회차/, box()), round);
    return squash(flat(box()).filter((n) => n.getAttribute('role') === 'status').map(textOf).join(' '));
  };
  await choose(s, select(s, /등급/, box()), '바다석');
  assert.match(await at('2/6'), /4매/);
  assert.match(await at('2/7'), /1매/);
  await removeRule(s, only.name);
  assert.match(await at('2/7'), /2매/);
});

test('ET-02 ⑨ 좌석맵이나 회차를 읽지 못했으면 시뮬레이션은 결과를 지어내지 않는다', async (t) => {
  for (const route of [SEATMAP, DETAIL]) {
    await t.test(route, async (t2) => {
      const s = await openPolicy(t2, { rules: [REFUND], routes: { [route]: status(500) } });
      await ready(s);
      assert.doesNotMatch(textOf(simulation(s)), /허용|거부/);
    });
  }
});

/** 시뮬레이션의 매수를 적는다 */
const set2 = (s, box, value) => s.change(field(s, /매수/, box), value);
/** 시뮬레이션에 넣고 결과 글을 읽는다. list가 null이면 명단이 없는 사람이다 */
async function simulate(s, { list = null, quantity, round = '2/6', grade = '바다석' }) {
  const box = simulation(s);
  await choose(s, select(s, /등급/, box), grade);
  await choose(s, select(s, /회차/, box), round);
  await choose(s, select(s, /명단/, box), list ?? /없/);
  await set2(s, box, String(quantity));
  const said = squash(flat(simulation(s)).filter((n) => n.getAttribute('role') === 'status').map(textOf).join(' '));
  assert.doesNotMatch(said, RAW);
  return said;
}

test('ET-02 ⑫ 매수가 한도를 넘으면 거부이고 까닭이 1인 한도다. 명단이 없으면 매수와 상관없이 거부이고 까닭이 다르다', async (t) => {
  const s = await openPolicy(t, { rules: [{ ...PRESALE, during: undefined }].map((r) => JSON.parse(JSON.stringify(r))) });
  await ready(s);
  const over = await simulate(s, { list: FAN.name, quantity: 3 });
  assert.match(over, /거부.*1인 2매/);
  assert.doesNotMatch(over, /허용/);
  const within = await simulate(s, { list: FAN.name, quantity: 2 });
  assert.match(within, /허용.*2매/);
  assert.doesNotMatch(within, /거부/);
  for (const list of [null, CREW.name]) {
    const outside = await simulate(s, { list, quantity: 2 });
    assert.match(outside, /거부/);
    assert.doesNotMatch(outside, /허용|1인 2매/);
    assert.ok(outside.replace(/거부|[^가-힣]/g, '').length > 0, '거부의 까닭이 없다');
  }
});

test('ET-02 ⑬ 규칙이 없어도 고른 회차의 한도를 넘으면 거부이고, 저장하지 않은 규칙의 한도도 쓴다', async (t) => {
  const s = await openPolicy(t);
  await ready(s);
  for (const [round, limit] of [['2/6', 4], ['2/7', 2]]) {
    assert.match(await simulate(s, { quantity: limit, round }), new RegExp(`허용.*${limit}매`));
    assert.match(await simulate(s, { quantity: limit + 1, round }), new RegExp(`거부.*1인 ${limit}매`));
  }
  await addPresale(s, '한 매만', { limit: '1' });
  assert.match(await simulate(s, { list: FAN.name, quantity: 1 }), /허용.*1매/);
  assert.match(await simulate(s, { list: FAN.name, quantity: 2 }), /거부.*1인 1매/);
});

test('ET-02 ⑭ 규칙 목록의 조건 요약과 시뮬레이션에 서버의 거부 코드가 보이지 않는다', async (t) => {
  const s = await openPolicy(t, { rules: [NO_SAND, { ...BEYOND[3][1], name: '팬 막기' }, REFUND] });
  await ready(s);
  assert.doesNotMatch(s.shownText(), RAW);
  await simulate(s, { grade: '모래석', quantity: 1 });
  await simulate(s, { list: FAN.name, quantity: 1 });
});

/* ---------- ET-03 상태와 저장하지 않은 변경 ---------- */

/** 규칙 변경분이 있는 공연 */
const REVISED = (saleReview) => detailOf({ saleReview, rejectionReason: saleReview === 'REJECTED' ? '한도 근거 없음' : null, hasPendingRevision: true, pendingRevisionFields: ['salePolicy'] });
for (const [n, what, o, wanted] of [
  ['①', '초안 공연', { detail: draftOf() }, '초안'],
  ['②', '처음 승인을 기다리는 공연', { detail: draftOf({ saleReview: 'SUBMITTED' }) }, '초안'],
  ['③', '승인된 공연의 공개 중인 규칙', { detail: detailOf() }, '승인'],
  ['④', '회차만 바꿔 다시 승인을 기다리는 공연(규칙은 공개 중)', { detail: detailOf({ saleReview: 'SUBMITTED', hasPendingRevision: true, pendingRevisionFields: ['eventChanges'] }) }, '승인'],
  ['⑤', '재승인 대기 판', { detail: REVISED('SUBMITTED'), pending: true }, '재승인 대기'],
  ['⑩', '변경 반려된 공연에 남은 고친 규칙', { detail: REVISED('REJECTED'), pending: true }, '변경 반려'],
  ['⑪', '회차 변경이 반려된 공연(규칙은 공개 중)', { detail: detailOf({ saleReview: 'REJECTED', rejectionReason: '일정 확인', hasPendingRevision: true, pendingRevisionFields: ['eventChanges'] }) }, '승인'],
  ['⑫', '승인받은 적 없이 반려된 공연', { detail: draftOf({ saleReview: 'REJECTED', rejectionReason: '신고번호 누락' }) }, '초안'],
]) {
  test(`ET-03 ${n} ${what}: 규칙의 상태가 '${wanted}'이고, 저장하지 않은 변경이 없다`, async (t) => {
    const s = await openPolicy(t, { rules: [PRESALE, NO_SAND], ...o });
    await ready(s);
    for (const r of [PRESALE, NO_SAND]) assert.equal(stateOf(s, r.name), wanted);
    assert.doesNotMatch(s.shownText(), UNSAVED);
    assert.equal(saveOff(s), true);
  });
}

test('ET-03 ⑥ 공연을 읽지 못하면 규칙의 상태를 초안이나 승인이라고 단정하지 않는다', async (t) => {
  const s = await openPolicy(t, { rules: [NO_SAND], routes: { [DETAIL]: status(500) } });
  await ready(s);
  assert.doesNotMatch(stateOf(s, NO_SAND.name), /초안|승인/);
});

for (const [n, what, o, after] of [
  ['⑦', '초안 공연', { detail: draftOf() }, '초안'],
  ['⑧', '승인된 공연', { detail: detailOf() }, '재승인 대기'],
  ['⑬', '고친 규칙이 남은 변경 반려 공연', { detail: REVISED('REJECTED'), pending: true }, '변경 반려'],
  ['⑭', '회차 변경이 반려된 공연', { detail: detailOf({ saleReview: 'REJECTED', hasPendingRevision: true, pendingRevisionFields: ['eventChanges'] }) }, '변경 반려'],
]) {
  test(`ET-03 ${n} ${what}: 새로 넣거나 고친 규칙만 '저장 전'이고, 한 줄로 알리며, 저장하면 '${after}'이(가) 된다`, async (t) => {
    const s = await openPolicy(t, { rules: [NO_SAND, REFUND], ...o });
    const head = headState(s);
    await ready(s);
    const before = stateOf(s, NO_SAND.name);
    await addPresale(s, '새로 넣은 것');
    assert.equal(stateOf(s, '새로 넣은 것'), '저장 전');
    await pickRule(s, REFUND.name);
    await set(s, RATE, '5');
    await putRule(s);
    assert.equal(stateOf(s, REFUND.name), '저장 전');
    assert.equal(stateOf(s, NO_SAND.name), before, '손대지 않은 규칙의 상태가 바뀌었다');
    assert.match(s.shownText(), UNSAVED);
    assert.equal(saves(s), 0, '넣기만 했는데 서버에 보냈다');
    assert.equal(headState(s), head);
    await save(s);
    await s.until(() => headState(s) === after, `머리의 상태 '${after}'`);
    for (const name of [NO_SAND.name, REFUND.name, '새로 넣은 것']) assert.equal(stateOf(s, name), after);
    assert.doesNotMatch(s.shownText(), UNSAVED);
    assert.equal(saveOff(s), true);
  });
}

test('ET-03 ⑮ 저장에 실패하면 머리의 상태도 규칙의 상태도 그대로다', async (t) => {
  const s = await openPolicy(t, { rules: [NO_SAND, REFUND], detail: detailOf() });
  await ready(s);
  await removeRule(s, REFUND.name);
  s.db.refuse = status(500);
  await s.click(button(s, SAVE_ALL));
  await waitAlert(s, /./, '실패');
  assert.deepEqual([headState(s), stateOf(s, NO_SAND.name)], ['승인', '승인']);
});

test('ET-03 ⑯ 판매 중지 중에는 규칙이 판매 중지로 보이고, 넣기와 저장이 꺼지며 까닭이 보인다. 규칙을 지워도 저장되지 않는다', async (t) => {
  const s = await openPolicy(t, { rules: [NO_SAND, REFUND], detail: detailOf({ saleReview: 'SUSPENDED', suspensionReasonCode: 'OTHER' }) });
  await ready(s);
  assert.equal(headState(s), '판매 중지');
  for (const r of [NO_SAND, REFUND]) assert.equal(stateOf(s, r.name), '판매 중지');
  const stopped = async () => {
    for (const name of [PUT_RULE, SAVE_ALL]) assert.ok(await isDead(s, button(s, name)), `중지 중인데 [${name}]이(가) 켜져 있다`);
  };
  await stopped();
  const why = inMain(s, (n) => /중지/.test(textOf(n)) && squash(textOf(n)) !== '판매 중지' && !flat(n).some((c) => /중지/.test(textOf(c))));
  assert.ok(why.length > 0 || /중지/.test(reasonOf(s, button(s, PUT_RULE), button(s, SAVE_ALL))), '왜 바꿀 수 없는지 없다');
  await removeRule(s, REFUND.name); // 지우기를 꺼 두어도 된다
  await stopped();
  assert.equal(saves(s), 0);
});

test('ET-03 ⑨ 저장하는 사이에 넣은 규칙은 저장된 것으로 치지 않는다', async (t) => {
  const s = await openPolicy(t, { rules: [NO_SAND] });
  await ready(s);
  await addPresale(s, '먼저 넣은 것');
  const answer = held(s.server.routes[SAVE]);
  s.server.routes[SAVE] = answer;
  await s.click(button(s, SAVE_ALL));
  await addRefund(s, '나중에 넣은 것');
  const added = ruleNames(s).includes('나중에 넣은 것');
  answer.release();
  await s.until(() => s.db.saves.length === 1, '저장');
  await s.settle();
  assert.equal(stateOf(s, '먼저 넣은 것'), '초안');
  // 저장하는 동안 넣기를 꺼 두어도 된다
  if (!added) return assert.doesNotMatch(s.shownText(), UNSAVED);
  assert.equal(stateOf(s, '나중에 넣은 것'), '저장 전');
  assert.match(s.shownText(), UNSAVED);
  assert.deepEqual((await save(s)).map((r) => r.name), [NO_SAND.name, '먼저 넣은 것', '나중에 넣은 것']);
});

/* ---------- ET-04 규칙 지우기 ---------- */

test('ET-04 ① 지우면 목록에서 빠지고, 저장할 때 서버에 간다', async (t) => {
  const s = await openPolicy(t, { rules: [PRESALE, NO_SAND, REFUND] });
  await ready(s);
  await removeRule(s, NO_SAND.name);
  assert.deepEqual(ruleNames(s), [PRESALE.name, REFUND.name]);
  assert.equal(saves(s), 0);
  assert.match(s.shownText(), UNSAVED);
  assert.deepEqual(await save(s), [PRESALE, REFUND]);
  assert.doesNotMatch(s.shownText(), UNSAVED);
});

test('ET-04 ② 모두 지운 빈 목록도 저장된다', async (t) => {
  const s = await openPolicy(t, { rules: [NO_SAND] });
  await ready(s);
  await removeRule(s, NO_SAND.name);
  assert.match(s.shownText(), /등록한 규칙이 없습니다/);
  assert.deepEqual(await save(s), []);
  assert.equal(saveOff(s), true);
});

test('ET-04 ③ 고치던 규칙을 지우면 폼은 새 규칙으로 돌아가고, 이어서 넣은 것은 새 규칙이 된다', async (t) => {
  const s = await openPolicy(t, { rules: [PRESALE, NO_SAND, REFUND] });
  await ready(s);
  await pickRule(s, NO_SAND.name);
  await removeRule(s, NO_SAND.name);
  assert.notEqual(val(s, NAME), NO_SAND.name, '지운 규칙이 폼에 남았다');
  await addPresale(s, '이어서 넣은 것');
  assert.deepEqual(ruleNames(s), [PRESALE.name, REFUND.name, '이어서 넣은 것']);
  assert.deepEqual((await save(s)).slice(0, 2), [PRESALE, REFUND]);
});

test('ET-04 ④ 고치는 동안 앞의 다른 규칙을 지워도, 넣기는 고치던 그 규칙을 바꾸고 폼의 값도 그대로다', async (t) => {
  const s = await openPolicy(t, { rules: [PRESALE, NO_SAND, REFUND] });
  await ready(s);
  await pickRule(s, REFUND.name);
  await set(s, RATE, '5');
  await removeRule(s, PRESALE.name);
  assert.deepEqual([val(s, NAME), val(s, RATE)], [REFUND.name, '5']);
  await putRule(s);
  assert.deepEqual(await save(s), [NO_SAND, { ...REFUND, refundFee: [{ daysLeft: { gte: 7, lte: 9 }, rate: 5 }] }]);
});

test('ET-04 ⑤ 바뀐 것이 없으면 저장이 꺼져 있다. 넣었다가 도로 지워도 그렇다', async (t) => {
  const s = await openPolicy(t, { rules: [PRESALE, NO_SAND] });
  await ready(s);
  assert.ok(await isDead(s, button(s, SAVE_ALL)));
  await addPresale(s, '잠깐 넣은 것');
  assert.equal(saveOff(s), false);
  await removeRule(s, '잠깐 넣은 것');
  assert.equal(saveOff(s), true);
  assert.doesNotMatch(s.shownText(), UNSAVED);
  assert.equal(saves(s), 0);
});

const TWIN = { ...REFUND, refundFee: [{ daysLeft: { gte: 3, lte: 6 }, rate: 20 }] };

test('ET-04 ⑥ 이름이 같은 규칙 둘 가운데 둘째만 지우면 첫째는 그대로다', async (t) => {
  const s = await openPolicy(t, { rules: [REFUND, NO_SAND, TWIN] });
  await ready(s);
  await removeRule(s, REFUND.name, 1);
  assert.deepEqual(ruleNames(s), [REFUND.name, NO_SAND.name]);
  assert.deepEqual(await save(s), [REFUND, NO_SAND]);
});

test('ET-04 ⑦ 이름이 같은 규칙 둘 가운데 둘째만 고치면 첫째는 그대로다', async (t) => {
  const s = await openPolicy(t, { rules: [REFUND, NO_SAND, TWIN] });
  await ready(s);
  await pickRule(s, REFUND.name, 1);
  assert.deepEqual([val(s, /일수 이상/), val(s, RATE)], ['3', '20']);
  await set(s, RATE, '15');
  await putRule(s);
  assert.deepEqual(await save(s), [REFUND, NO_SAND, { ...TWIN, refundFee: [{ daysLeft: { gte: 3, lte: 6 }, rate: 15 }] }]);
});

/* ---------- ET-05 폼이 되돌릴 수 없는 규칙 ---------- */

const has = { fact: 'buyer.lists', has: FAN.key };
const deny = { deny: 'PRESALE_ONLY' };
const ruleOf = (name, rest) => ({ version: 1, name, rounds: 'ALL', ...rest });
const BEYOND = [
  ['회차 지정', ruleOf('복잡한 것', { rounds: [R1], rule: PRESALE.rule })],
  ['all', ruleOf('복잡한 것', { rule: { if: { all: [has, { fact: 'quantity', lte: 2 }] }, then: { limitPerPerson: 2 }, else: deny } })],
  ['any', ruleOf('복잡한 것', { rule: { if: { any: [has, { fact: 'buyer.lists', has: CREW.key }] }, then: { limitPerPerson: 2 }, else: deny } })],
  ['not', ruleOf('복잡한 것', { rule: { if: { not: has }, then: deny } })],
  ['매수 조건', ruleOf('복잡한 것', { rule: { if: { fact: 'quantity', gte: 2 }, then: deny } })],
  ['회차 조건', ruleOf('복잡한 것', { rule: { if: { fact: 'round', eq: R1 }, then: { limitPerPerson: 2 } } })],
  ['등급 여럿(in)', ruleOf('복잡한 것', { rule: { if: { fact: 'grade', in: ['t1', 'R'] }, then: { deny: 'GRADE_NOT_ON_SALE' } } })],
  ['등급마다 1인 한도', ruleOf('복잡한 것', { rule: { if: { fact: 'grade', eq: 't1' }, then: { limitPerPerson: 1 } } })],
  ['기간이 있는 등급 규칙', ruleOf('복잡한 것', { during: PRESALE.during, rule: NO_SAND.rule })],
  ['조건 없음', ruleOf('복잡한 것', { rule: { then: { limitPerPerson: 1 } } })],
  ['허용 결과', ruleOf('복잡한 것', { rule: { if: has, then: { allow: true }, else: deny } })],
  ['else 없음', ruleOf('복잡한 것', { rule: { if: has, then: { limitPerPerson: 2 } } })],
  ['else가 한도', ruleOf('복잡한 것', { rule: { if: has, then: { limitPerPerson: 2 }, else: { limitPerPerson: 1 } } })],
  ['등급 규칙의 else', ruleOf('복잡한 것', { rule: { ...NO_SAND.rule, else: { limitPerPerson: 1 } } })],
  ['거부 까닭이 다른 선예매', ruleOf('복잡한 것', { rule: { ...PRESALE.rule, else: { deny: 'GRADE_NOT_ON_SALE' } } })],
  ['거부 까닭이 다른 등급 규칙', ruleOf('복잡한 것', { rule: { ...NO_SAND.rule, then: { deny: 'PRESALE_ONLY' } } })],
  ['공제 구간 둘', ruleOf('복잡한 것', { refundFee: [{ daysLeft: { gte: 7, lte: 9 }, rate: 10 }, { daysLeft: { gte: 3, lte: 6 }, rate: 20 }] })],
  ['회차를 지정한 공제', ruleOf('복잡한 것', { rounds: [R2], refundFee: REFUND.refundFee })],
];
/** 읽기 전용으로 보이는 JSON 글에서 이 규칙을 찾는다 */
function shownJson(s) {
  const boxes = inMain(s, (n) => ['pre', 'code'].includes(n.tag) || (n.tag === 'textarea' && (n.props.readOnly === true || n.props.disabled === true)));
  return boxes.flatMap((n) => {
    try {
      return [JSON.parse(n.tag === 'textarea' ? n.value : textOf(n))];
    } catch {
      return [];
    }
  });
}
for (const [i, [what, rule]] of BEYOND.entries()) {
  test(`ET-05 ①-${i + 1} ${what}: 고르면 고칠 수 없다고 하고 JSON을 보이며 넣기가 꺼진다. 다른 규칙을 넣고 저장해도 그대로 간다`, async (t) => {
    const s = await openPolicy(t, { rules: [rule, NO_SAND] });
    await ready(s);
    await pickRule(s, rule.name);
    await says(s, LOCKED_RULE);
    assert.ok(await isDead(s, button(s, PUT_RULE)));
    const jsons = shownJson(s);
    assert.equal(jsons.length, 1, '읽기 전용 JSON이 없다');
    assert.deepEqual(jsons[0], rule);
    await addRefund(s, REFUND.name, rule.refundFee ? { from: '1', to: '2', rate: '30' } : {});
    assert.ok(!s.shownText().includes(LOCKED_RULE), '새 규칙을 적는데도 고칠 수 없다고 한다');
    const sent = await save(s);
    assert.deepEqual(sent.slice(0, 2), [rule, NO_SAND]);
    assert.equal(sent.length, 3);
  });
}

test('ET-05 ② 고칠 수 없는 규칙도 지울 수 있다', async (t) => {
  const s = await openPolicy(t, { rules: [BEYOND[1][1], NO_SAND] });
  await ready(s);
  await pickRule(s, '복잡한 것');
  await removeRule(s, '복잡한 것');
  assert.ok(!s.shownText().includes(LOCKED_RULE));
  assert.deepEqual(await save(s), [NO_SAND]);
});

for (const [n, what, rule] of [
  ['③', '선예매(기간 있음)', PRESALE],
  ['④', '선예매(끝 없음)', { ...PRESALE, during: { from: PRESALE.during.from } }],
  ['⑤', '선예매(기간 없음)', { ...PRESALE, during: undefined }],
  ['⑥', '등급 판매 여부', NO_SAND],
  ['⑦', '취소 공제율', REFUND],
]) {
  test(`ET-05 ${n} 폼으로 만든 꼴(${what})은 고칠 수 있고, 이름만 고치면 나머지는 그대로다. 자리도 그대로다`, async (t) => {
    const other = rule === REFUND ? NO_SAND : REFUND;
    const plain = JSON.parse(JSON.stringify(rule));
    const s = await openPolicy(t, { rules: [plain, other] });
    await ready(s);
    await pickRule(s, rule.name);
    assert.ok(!s.shownText().includes(LOCKED_RULE));
    assert.equal(val(s, NAME), rule.name);
    await set(s, NAME, '이름만 바꿈');
    await putRule(s);
    const sent = await save(s);
    assert.deepEqual(sent.map(instants), [{ ...plain, name: '이름만 바꿈' }, other].map(instants));
  });
}

test('ET-05 ⑧ 지금 명단 목록에 없는 명단을 쓰는 규칙을 고쳐도 명단이 말없이 다른 것으로 바뀌지 않는다', async (t) => {
  const gone = { ...PRESALE, rule: { ...PRESALE.rule, if: { fact: 'buyer.lists', has: 'old-fans' } } };
  for (const [what, o] of [
    ['목록에 없다', { lists: [CREW, FAN] }],
    ['올린 명단이 없다', { lists: [] }],
    ['목록을 읽지 못했다', { routes: { [LISTS]: status(500) } }],
  ]) {
    await t.test(what, async (t2) => {
      const s = await openPolicy(t2, { rules: [gone], ...o });
      await ready(s);
      await pickRule(s, gone.name);
      assert.equal(chosenValue(listSelect(s)), 'old-fans');
      await set(s, LIMIT, '1');
      await putRule(s);
      assert.deepEqual((await save(s))[0].rule, { ...gone.rule, then: { limitPerPerson: 1 } });
    });
  }
});

test('ET-05 ⑨ 지금 좌석맵에 없는 등급을 쓰는 규칙을 고르면 다른 등급으로 바꿔 보이지 않는다', async (t) => {
  const gone = { ...NO_SAND, rule: { ...NO_SAND.rule, if: { fact: 'grade', eq: 't9' } } };
  const s = await openPolicy(t, { rules: [gone] });
  await ready(s);
  await pickRule(s, gone.name);
  // 고칠 수 없다고 하거나, 그 등급을 그대로 보이거나, 아무것도 고르지 않은 채로 둔다
  if (s.shownText().includes(LOCKED_RULE)) return;
  assert.doesNotMatch(shownChoice(gradeSelect(s)), /바다석|모래석/);
  await putRule(s);
  assert.notEqual(alertsShown(s), '', '없는 등급인데 그대로 넣었다');
});

test('ET-05 ⑩ 다른 규칙이 틀려 새 규칙을 넣지 못하면 어느 규칙 때문인지 알린다', async (t) => {
  const gone = { ...NO_SAND, rule: { ...NO_SAND.rule, if: { fact: 'grade', eq: 't9' } } };
  const s = await openPolicy(t, { rules: [gone] });
  await ready(s);
  await addRefund(s, REFUND.name);
  if (ruleNames(s).length === 2) return; // 넣는 것은 받고 저장 때 알려도 된다(ET-07 ②)
  assert.ok(alertsShown(s).includes(gone.name), alertsShown(s));
  assert.doesNotMatch(alertsShown(s), RAW);
});

/* ---------- ET-06 시각은 KST ---------- */

for (const [n, what, from, shown] of [
  ['①', 'UTC', '2027-01-10T11:00:00.000Z', '2027-01-10T20:00'],
  ['②', 'KST', '2027-01-10T20:00:00+09:00', '2027-01-10T20:00'],
  ['③', '다른 시간대', '2027-01-10T06:00:00-05:00', '2027-01-10T20:00'],
  ['④', '한국에서만 다음 날', '2027-01-10T16:30:00Z', '2027-01-11T01:30'],
]) {
  test(`ET-06 ${n} ${what}로 저장된 시각도 KST로 보이고, 고치지 않고 다시 넣으면 같은 순간이다`, async (t) => {
    const rule = { ...PRESALE, during: { from, to: '2027-01-12T00:00:00.000Z' } };
    const s = await openPolicy(t, { rules: [rule, REFUND] });
    await ready(s);
    await pickRule(s, rule.name);
    assert.deepEqual([val(s, FROM), val(s, TO)], [shown, '2027-01-12T09:00']);
    await putRule(s);
    await removeRule(s, REFUND.name);
    assert.deepEqual((await save(s)).map(instants), [instants(rule)]);
  });
}

for (const [i, [what, during, name]] of [
  ['시작', { from: '2027-01-10T11:00:30.000Z', to: '2027-01-10T13:00:00.000Z' }],
  ['끝', { from: '2027-01-10T11:00:00.000Z', to: '2027-01-10T12:59:59.000Z' }],
  ['시작(이름을 고침)', { from: '2027-01-10T11:00:30.000Z', to: '2027-01-10T13:00:00.000Z' }, '이름만 바꿈'],
  ['끝(이름을 고침)', { from: '2027-01-10T11:00:00.000Z', to: '2027-01-10T12:59:59.000Z' }, '이름만 바꿈'],
].entries()) test(`ET-06 ⑤-${i + 1} 분보다 잘게 저장된 ${what} 시각은 말없이 잘리지 않는다`, async (t) => {
  const rule = { ...PRESALE, during };
  const s = await openPolicy(t, { rules: [rule, REFUND] });
  await ready(s);
  await pickRule(s, rule.name);
  // 고칠 수 없다고 하거나, 고치지 않은 시각을 그대로 둔다
  const locked = s.shownText().includes(LOCKED_RULE);
  if (!locked) {
    if (name) await set(s, NAME, name);
    await putRule(s);
  }
  await removeRule(s, REFUND.name);
  assert.deepEqual((await save(s)).map(instants), [instants(locked || !name ? rule : { ...rule, name })]);
});

test('ET-06 ⑥ 새로 적은 시각은 KST로 읽어 보낸다. 끝이 시작보다 늦지 않으면 넣지 않는다', async (t) => {
  const s = await openPolicy(t);
  await ready(s);
  await startRule(s, 'presale');
  await set(s, NAME, '새 창');
  await choose(s, listSelect(s), CREW.name);
  await set(s, LIMIT, '1');
  await set(s, FROM, '2027-01-10T20:00');
  await set(s, TO, '2027-01-10T20:00');
  await putRule(s);
  assert.notEqual(alertsShown(s), '');
  assert.doesNotMatch(alertsShown(s), RAW);
  assert.deepEqual(ruleNames(s), []);
  await set(s, TO, '2027-01-11T00:30');
  await putRule(s);
  assert.deepEqual(instants((await save(s))[0]).during, { from: '2027-01-10T11:00:00.000Z', to: '2027-01-10T15:30:00.000Z' });
});

test('ET-06 ⑧ 손대지 않은 규칙의 시각은 저장된 글자 그대로 간다', async (t) => {
  const kst = { ...PRESALE, during: { from: '2027-01-10T20:00:00+09:00', to: '2027-01-10T22:00:00+09:00' } };
  const east = { ...PRESALE, name: '동부 시각으로 적은 것', during: { from: '2027-01-10T06:00:00-05:00' } };
  const s = await openPolicy(t, { rules: [kst, east, REFUND] });
  await ready(s);
  await pickRule(s, REFUND.name);
  await set(s, RATE, '5');
  await putRule(s);
  assert.deepEqual((await save(s)).slice(0, 2), [kst, east]);
});

/* ---------- ET-07 저장의 실패 ---------- */

/** 규칙 하나를 넣어 저장할 것이 있는 화면 */
async function withUnsaved(t, o = {}) {
  const s = await openPolicy(t, { rules: [NO_SAND], ...o });
  await ready(s);
  await addPresale(s, '저장할 규칙');
  return s;
}
const press = (s) => s.click(button(s, SAVE_ALL));
const kept = (s) => {
  assert.deepEqual(ruleNames(s), [NO_SAND.name, '저장할 규칙']);
  assert.equal(stateOf(s, '저장할 규칙'), '저장 전');
  assert.match(s.shownText(), UNSAVED);
  assert.doesNotMatch(s.shownText(), /저장했습니다/);
};

for (const [n, what, answer, words] of [
  ['①-1', '실무자가 승인된 공연을 고침(403)', status(403, 'partner-admin-required'), /파트너 관리자/],
  ['①-2', '판매 중지(409)', status(409, 'production-suspended'), /중지/],
  ['①-3', '서버 오류(500)', status(500), /저장하지 못했습니다|다시/],
  ['①-4', '연결 실패', offline, /연결|다시/],
]) {
  test(`ET-07 ${n} ${what}을 가려 알리고, 규칙은 그대로다${/403|409/.test(what) ? '' : '. 다시 저장할 수 있다'}`, async (t) => {
    const s = await withUnsaved(t);
    s.db.refuse = answer;
    await press(s);
    await waitAlert(s, words, what);
    assert.doesNotMatch(alertsShown(s), RAW);
    kept(s);
    assert.equal(asked(s, POLICY), 1, '실패했다고 정책을 다시 읽었다');
    s.db.refuse = null;
    if (/403|409/.test(what)) return; // 실무자이거나 중지된 것을 안 뒤에는 저장을 꺼 두어도 된다
    assert.deepEqual((await save(s)).map((r) => r.name), [NO_SAND.name, '저장할 규칙']);
  });
}

for (const [i, [path, code, words]] of [
  ['/rule/if/eq', 'UNKNOWN_GRADE', /등급/],
  ['/rounds/0', 'UNKNOWN_ROUND', /회차/],
  ['/rule/then/limitPerPerson', 'LIMIT_ABOVE_EVENT', /한도/],
  ['/during/to', 'WINDOW_INVALID', /시각|기간|시작|끝/],
  ['/rule/if/has', 'LIST_KEY_INVALID', /명단/],
  ['/refundFee/0/rate', 'REFUND_RATE_ABOVE_CAP', /공제율/],
  ['/refundFee/0/daysLeft', 'REFUND_BAND_OVERLAP', /겹/],
  ['', 'RULE_TOO_LARGE', /./],
  ['/rule/if', 'SOMETHING_NEW', /./],
].entries()) {
  test(`ET-07 ②-${i + 1} 422(${code})는 어느 규칙의 무엇인지 사람 말로 알린다`, async (t) => {
    const s = await withUnsaved(t);
    s.db.refuse = status(422, 'sale-policy-invalid', {}, { errors: [{ rule: 1, path, code }] });
    await press(s);
    await waitAlert(s, words, code);
    assert.ok(alertsShown(s).includes('저장할 규칙'), `어느 규칙인지 없다: ${alertsShown(s)}`);
    assert.ok(!alertsShown(s).includes(NO_SAND.name), '틀리지 않은 규칙을 가리켰다');
    assert.doesNotMatch(alertsShown(s), RAW);
    kept(s);
  });
}

test('ET-07 ③ 다른 곳에서 먼저 바뀌었으면(412) 다시 읽기를 주되, 읽기 전에 저장하지 않은 규칙이 사라진다고 알린다', async (t) => {
  const s = await withUnsaved(t);
  Object.assign(s.db, { rules: [REFUND], version: 9 });
  await press(s);
  await waitAlert(s, /바뀌|바꾼|먼저 고/, '412');
  kept(s);
  assert.equal(asked(s, POLICY), 1, '묻지 않고 다시 읽었다');
  let told = /규칙[^.]*사라/.test(s.shownText());
  await s.click(buttons(s, /다시/).filter((b) => !lists(s).contains(b))[0]);
  if (dialogs(s).length > 0) {
    assert.equal(asked(s, POLICY), 1);
    told ||= /규칙[^.]*사라/.test(textOf(dialogs(s)[0]));
    await goOn(s);
  }
  assert.ok(told, '저장하지 않은 규칙이 사라진다고 미리 알리지 않았다');
  await s.until(() => ruleNames(s).includes(REFUND.name), '서버의 규칙');
  assert.deepEqual(ruleNames(s), [REFUND.name]);
  assert.doesNotMatch(s.shownText(), UNSAVED);
  assert.equal(alertsShown(s), '');
  await addPresale(s, '다시 넣은 것');
  assert.deepEqual((await save(s)).map((r) => r.name), [REFUND.name, '다시 넣은 것']);
});

test('ET-07 ⑦ 412 뒤 다시 읽기를 그만두면 규칙·상태·폼이 그대로고, 읽지 않은 새 판으로 덮어쓰지 않는다', async (t) => {
  const s = await withUnsaved(t);
  await startRule(s, 'refund');
  await set(s, NAME, '적던 공제');
  Object.assign(s.db, { rules: [REFUND], version: 9 });
  await press(s);
  await waitAlert(s, /./, '412');
  await s.click(buttons(s, /다시/).filter((b) => !lists(s).contains(b))[0]);
  if (dialogs(s).length === 0) return; // 누르기 전에 알리고 바로 읽는 구현은 그만둘 창이 없다(③이 본다)
  await cancelDialog(s);
  assert.equal(dialogs(s).length, 0);
  kept(s);
  assert.deepEqual([val(s, NAME), asked(s, POLICY)], ['적던 공제', 1]);
  if (!saveOff(s)) {
    await press(s);
    await s.until(() => saves(s) === 2, '다시 저장');
  }
  await s.settle();
  assert.deepEqual([...new Set(s.server.calls.filter((c) => c.method === 'PUT').map((c) => c.headers['if-match']))], ['"7"']);
  assert.deepEqual(s.db.saves, []);
  kept(s);
});

/* 폼에서 거른 오류(d5 §6.7 '입력 오류') */

/** 폼에서 틀렸다고 표시한 칸들(표시: aria-invalid="true") */
const invalidFields = (s) => flat(form(s)).filter((n) => ['input', 'select'].includes(n.tag) && n.getAttribute('aria-invalid') === 'true');
const presaleField = (name) => (s) => field(s, name, form(s));
for (const [n, what, kind, wrong, fix, at, words] of [
  ['①', '한도를 넘은 1인 한도', 'presale', (s) => set(s, LIMIT, '3'), (s) => set(s, LIMIT, '2'), presaleField(LIMIT), /한도|2매/],
  ['②', '시작보다 늦지 않은 끝', 'presale', async (s) => (await set(s, FROM, '2027-01-10T20:00'), await set(s, TO, '2027-01-10T20:00')), (s) => set(s, TO, '2027-01-10T21:00'), presaleField(TO), /끝|시작|늦/],
  ['③', '고르지 않은 명단', 'presale', (s) => s.change(listSelect(s), ''), (s) => choose(s, listSelect(s), FAN.name), listSelect, /명단/],
  ['④', '빈 이름', 'presale', (s) => set(s, NAME, ''), (s) => set(s, NAME, '맞는 이름'), presaleField(NAME), /이름/],
  ['⑤', '고르지 않은 등급', 'grade', (s) => s.change(gradeSelect(s), ''), (s) => choose(s, gradeSelect(s), '바다석'), gradeSelect, /등급/],
  ['⑥', '상한을 넘은 공제율', 'refund', (s) => set(s, RATE, '20'), (s) => set(s, RATE, '10'), presaleField(RATE), /공제율|10%|상한/],
]) {
  test(`ET-07 ⑧-${n} 폼에서 거른 ${what}은(는) 그 칸에만 이어 보이고, 고쳐 넣으면 사라진다`, async (t) => {
    const s = await openPolicy(t);
    await ready(s);
    await startRule(s, kind);
    await set(s, NAME, '맞는 이름');
    if (kind === 'presale') {
      await set(s, FROM, '');
      await set(s, TO, '');
      await choose(s, listSelect(s), FAN.name);
      await set(s, LIMIT, '2');
    } else if (kind === 'refund') {
      await set(s, /일수 이상/, '7');
      await set(s, /일수 이하/, '9');
    }
    const hint = s.described(at(s));
    await wrong(s);
    await putRule(s);
    assert.deepEqual(ruleNames(s), []);
    assert.deepEqual(invalidFields(s).map((x) => x.id), [at(s).id], '틀린 칸만 표시하지 않았다');
    const said = squash(s.described(at(s)).replace(hint, ''));
    assert.match(said, words, '칸이 오류 글을 가리키지 않는다');
    assert.doesNotMatch(said, RAW);
    await fix(s);
    await putRule(s);
    assert.equal(ruleNames(s).length, 1, `고쳤는데 들어가지 않았다: ${alertsShown(s)}`);
    assert.deepEqual(invalidFields(s), []);
  });
}

test('ET-07 ⑨ 까닭이 다른 규칙에 있으면 폼의 칸을 틀렸다고 하지 않는다', async (t) => {
  const gone = { ...NO_SAND, rule: { ...NO_SAND.rule, if: { fact: 'grade', eq: 't9' } } };
  const s = await openPolicy(t, { rules: [gone] });
  await ready(s);
  await addRefund(s, REFUND.name);
  assert.deepEqual(invalidFields(s), []);
});

test('ET-07 ⑩ 규칙이 20개를 넘으면 넣지 않고 사람 말로 알린다. 서버가 그렇게 거절해도 코드를 보이지 않는다', async (t) => {
  const many = Array.from({ length: 20 }, (_, i) => ({ ...NO_SAND, name: `등급 규칙 ${i + 1}` }));
  const s = await openPolicy(t, { rules: many });
  await ready(s);
  await addRefund(s, REFUND.name);
  if (ruleNames(s).length === 21) await press(s); // 넣는 것은 받고 저장 때 서버의 답(rule 20, 빈 경로)으로 알려도 된다
  await waitAlert(s, /20개|많/, '규칙 수');
  assert.doesNotMatch(alertsShown(s), RAW);
  assert.deepEqual(s.db.saves, []);
});

test('ET-07 ④ 412 뒤의 다시 읽기가 실패하면 저장하지 않은 규칙은 아직 그대로다', async (t) => {
  const s = await withUnsaved(t);
  s.db.version = 9;
  await press(s);
  await waitAlert(s, /./, '412');
  s.server.routes[POLICY] = status(500);
  await s.click(buttons(s, /다시/).filter((b) => !lists(s).contains(b))[0]);
  if (dialogs(s).length > 0) await goOn(s);
  await s.until(() => asked(s, POLICY) === 2, '다시 읽기');
  await waitAlert(s, /./, '실패');
  assert.ok(ruleNames(s).includes('저장할 규칙'), '읽지도 못했는데 규칙을 버렸다');
});

test('ET-07 ⑤ 두 번 눌러도 한 번만 가고, 읽은 판을 싣는다. 이어서 저장하면 새 판을 싣는다', async (t) => {
  const s = await withUnsaved(t);
  const answer = held(s.server.routes[SAVE]);
  s.server.routes[SAVE] = answer;
  const b = button(s, SAVE_ALL);
  await Promise.all([s.click(b), s.click(b)]);
  await s.click(button(s, SAVE_ALL));
  assert.equal(saves(s), 1);
  answer.release();
  await s.until(() => s.db.saves.length === 1, '저장');
  await s.settle();
  assert.equal(saves(s), 1);
  await removeRule(s, NO_SAND.name);
  await save(s);
  assert.deepEqual(s.server.calls.filter((c) => c.method === 'PUT').map((c) => c.headers['if-match']), ['"7"', '"8"']);
  assert.equal(asked(s, POLICY), 1);
});

test('ET-07 ⑥ 고치던 폼의 값은 저장이 되든 안 되든 그대로다', async (t) => {
  const s = await withUnsaved(t);
  await startRule(s, 'refund');
  await set(s, NAME, '적던 공제');
  await set(s, RATE, '3');
  s.db.refuse = status(500);
  await press(s);
  await waitAlert(s, /./, '실패');
  assert.deepEqual([val(s, NAME), val(s, RATE)], ['적던 공제', '3']);
  s.db.refuse = null;
  await save(s);
  assert.deepEqual([val(s, NAME), val(s, RATE)], ['적던 공제', '3']);
});

for (const [n, what, over] of [['⑩', '승인 뒤 더한 회차(변경분)', { pending: true, saleStatus: null }], ['⑮', '취소된 회차', { status: 'CANCELLED' }], ['⑯', '연기된 회차', { status: 'POSTPONED' }]]) test(`ET-02 ${n} ${what}도 회차와 한도에 든다(서버가 그렇게 검사한다)`, async (t) => {
  const events = [...EVENTS, eventOf(R3, '2027-02-08T08:00:00.000Z', { perPersonLimit: 1, ...over })];
  const s = await openPolicy(t, { detail: detailOf({ events }) });
  await ready(s);
  await startRule(s, 'presale');
  await set(s, NAME, '두 매까지');
  await choose(s, listSelect(s), FAN.name);
  await set(s, LIMIT, '2');
  await putRule(s);
  await waitAlert(s, /한도/, '한도 오류');
  assert.deepEqual(ruleNames(s), []);
});

test('SCR-024 저장 ① 답을 잃은 저장 뒤의 412는 앞서 보낸 저장이 들어갔을 수 있다고 한다', async (t) => {
  const s = await withUnsaved(t);
  s.db.refuse = status(500);
  await press(s);
  await waitAlert(s, /이미 저장됐을 수 있습니다/, '답 없음');
  s.db.refuse = status(412, 'precondition-failed');
  await press(s);
  await waitAlert(s, /앞서 보낸 저장이 들어갔거나/, '내 저장일 수 있음');
});

test('SCR-024 저장 ② 답을 잃은 적이 없으면 412를 다른 곳의 변경이라고 한다', async (t) => {
  const s = await withUnsaved(t);
  s.db.refuse = status(412, 'precondition-failed');
  await press(s);
  await waitAlert(s, /다른 곳에서 판매 정책이 먼저 바뀌어/, '충돌');
});

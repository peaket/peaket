// 현장 화면에서 하는 일(SCR-037, FR-046·FR-066, POL-018, ADR-0536): 기기 배치, 재입장 정책, 권한 해제를 실제 화면에서 눌러 서버에 간 요청과 보이는 글을 본다.
// 거절의 이름과 꼴은 ticket-svc scanner-placement.controller.ts와 core-svc change-entry-policy.ts의 답을 따른다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alertsShown, button, dialog, dialogs, press, says } from '../../shared/lib/render.test.auth.mjs';
import { choose, detailOf, DETAIL, eventOf, openPage, PRODUCTION, R1, rowWith, select } from '../../shared/lib/render.test.event.mjs';
import { done, isOff, offline, ok, optionsOf, status, textOf } from '../../shared/lib/render.test.harness.mjs';

const EVENT = `/v1/partner/events/${R1}`;
const GATE = `GET ${EVENT}/gate-status`;
const [D1, SPARE] = ['0190f3a1-7c2e-7a00-8000-0000000d0001', '0190f3a1-7c2e-7a00-8000-0000000d0002'];
const PLACE = (id) => `PUT ${EVENT}/device-placements/${id}`;
const POLICY = `PUT ${EVENT}/entry-policy`;
const HOUR = 3_600_000;
const at = (offset) => new Date(Date.now() + offset).toISOString();

const gateOf = (gateZone = '동문', version = 4) => ({
  devices: [
    { deviceId: D1, name: '동문-01', placement: { gateZone, mode: 'IN', version }, ready: true, packageSeq: 3, lastSyncAt: at(-10_000), pendingUploads: 0 },
    { deviceId: SPARE, name: '예비-01', ready: false, pendingUploads: 0 },
  ],
  ticketsByZone: { 동문: 1200, 서문: 1088 }, entriesByZone: {}, rejectsByReason: {}, openFlags: 0, boothCount: 0, overrideCount: 0,
});
/** 오픈했고 입장은 내일 시작하는 회차 */
const roundOf = (over = {}) => eventOf(R1, at(26 * HOUR), { version: 7, openAt: at(-HOUR), entryOpensAt: at(24 * HOUR), ...over });
const withRound = (over) => ok(detailOf({ events: [roundOf(over)] }));

async function openStaff(t, routes = {}, round = {}) {
  const s = await openPage(t, {
    pathname: `/events/${PRODUCTION}/staff`,
    file: 'events/[id]/staff/page.tsx',
    params: { id: PRODUCTION },
    routes: { [DETAIL]: withRound(round), [GATE]: ok(gateOf()), [`GET ${EVENT}/flags`]: ok({ items: [], nextCursor: null }), ...routes },
  });
  await says(s, '기기 배치');
  return s;
}
const sent = (s, route) => s.server.calls.filter((c) => `${c.method} ${c.path}` === route).map((c) => ({ ifMatch: c.headers['if-match'], body: JSON.parse(c.body) }));
const openPlacement = (s, device) => press(s, `${device} 배치 바꾸기`, rowWith(s, device, `${device} 배치 바꾸기`));

test('SCR-037 ⑥-1 배치를 지금 판으로 바꾼다. 구역은 티켓이 있는 곳에서 고르고, 재입장 불허 회차에서는 퇴장을 고를 수 없다', async (t) => {
  const s = await openStaff(t, { [PLACE(D1)]: ok({}) });
  await openPlacement(s, '동문-01');
  assert.deepEqual(optionsOf(select(s, '구역', dialog(s))).map((o) => o.text), ['고르세요', '동문', '서문']);
  assert.equal(optionsOf(select(s, '모드', dialog(s))).find((o) => o.value === 'OUT').disabled, true);
  await choose(s, select(s, '구역', dialog(s)), '서문');
  await press(s, '바꾸기', dialog(s));
  await says(s, '동문-01의 배치를 서문 · 입장으로 바꿨습니다');
  assert.deepEqual(sent(s, PLACE(D1)), [{ ifMatch: '"4"', body: { gateZone: '서문', mode: 'IN' } }]);
  assert.deepEqual(dialogs(s), []);
});

test('SCR-037 ⑥-2 아직 배치하지 않은 기기는 구역을 고르기 전에는 보내지 않고, 판 0으로 새로 배치한다', async (t) => {
  const s = await openStaff(t, { [PLACE(SPARE)]: ok({}) });
  await openPlacement(s, '예비-01');
  await press(s, '바꾸기', dialog(s));
  assert.match(alertsShown(s), /구역을 골라 주세요/);
  assert.deepEqual(s.server.writes(), []);
  await choose(s, select(s, '구역', dialog(s)), '동문');
  await press(s, '바꾸기', dialog(s));
  await says(s, '예비-01의 배치를 동문 · 입장으로 바꿨습니다');
  assert.deepEqual(sent(s, PLACE(SPARE)), [{ ifMatch: '"0"', body: { gateZone: '동문', mode: 'IN' } }]);
});

test('SCR-037 ⑥-3 다른 사람이 먼저 바꿨으면 지금 배치를 보이고, 다시 눌러야 새 판으로 간다', async (t) => {
  const s = await openStaff(t, { [PLACE(D1)]: status(412, 'precondition-failed') });
  await openPlacement(s, '동문-01');
  await choose(s, select(s, '구역', dialog(s)), '서문');
  s.server.routes[GATE] = ok(gateOf('북문', 5));
  await press(s, '바꾸기', dialog(s));
  await says(s, '다른 사람이 먼저 바꿨습니다. 지금 배치는 북문 · 입장입니다');
  s.server.routes[PLACE(D1)] = ok({});
  await press(s, '바꾸기', dialog(s));
  await says(s, '서문 · 입장으로 바꿨습니다');
  assert.deepEqual(sent(s, PLACE(D1)).map((c) => c.ifMatch), ['"4"', '"5"']);
});

test('SCR-037 ⑥-4 답을 잃었지만 이미 바뀌어 있으면 바뀌었다고 하고 다시 보내지 않는다', async (t) => {
  const s = await openStaff(t, { [PLACE(D1)]: offline });
  await openPlacement(s, '동문-01');
  await choose(s, select(s, '구역', dialog(s)), '서문');
  s.server.routes[GATE] = ok(gateOf('서문', 5));
  await press(s, '바꾸기', dialog(s));
  await says(s, '서문 · 입장으로 바꿨습니다');
  assert.equal(sent(s, PLACE(D1)).length, 1);
});

test('POL-018 ⑩ 재입장 허용은 확인 창에서 되돌릴 수 없다고 알린 뒤 그 회차의 판으로 보내고, 새 정책이 보인다', async (t) => {
  const s = await openStaff(t, { [POLICY]: done(200) });
  await press(s, '재입장 정책 바꾸기');
  assert.match(textOf(dialog(s)), /다시 불허로 되돌릴 수 없습니다/);
  assert.deepEqual(s.server.writes(), []);
  s.server.routes[DETAIL] = withRound({ reentryAllowed: true, version: 8 });
  await press(s, '재입장 허용으로 바꾸기', dialog(s));
  await says(s, '재입장 허용 회차');
  assert.deepEqual(sent(s, POLICY), [{ ifMatch: '"7"', body: { reentryAllowed: true } }]);
});

for (const [n, why, round, words] of [
  ['⑪', '입장이 시작된 회차', { entryOpensAt: at(-60_000) }, /입장이 시작된 회차/],
  ['⑫', '판매를 시작한 재입장 허용 회차', { reentryAllowed: true }, /구매자에게 불리한 변경/],
])
  test(`POL-018 ${n} ${why}는 버튼이 꺼지고 까닭이 보인다`, async (t) => {
    const s = await openStaff(t, {}, round);
    const change = button(s, '재입장 정책 바꾸기');
    assert.equal(isOff(change), true);
    assert.match(s.described(change), words);
    await s.click(change);
    assert.deepEqual(dialogs(s), []);
  });

test('POL-018 ⑬ 서버가 입장 시작으로 거절하면 그 까닭을 말한다(화면의 시계가 늦은 때)', async (t) => {
  const s = await openStaff(t, { [POLICY]: status(409, 'sale-setting-locked', {}, { reason: 'ENTRY_STARTED' }) });
  await press(s, '재입장 정책 바꾸기');
  await press(s, '재입장 허용으로 바꾸기', dialog(s));
  await says(s, '입장이 시작된 회차의 재입장 정책은 바꿀 수 없습니다');
});

test('SCR-037 ④-1 권한 해제는 무엇이 끊기고 되돌릴 수 없는지 확인한 뒤에만 보낸다', async (t) => {
  const assignmentId = '0190f3a1-7c2e-7a00-8000-0000000a0001';
  const REVOKE = `DELETE /v1/partner/staff/${assignmentId}`;
  const s = await openStaff(t, {
    [`GET ${EVENT}/staff`]: ok({ items: [{ assignmentId, eventId: R1, role: 'gate_staff', status: 'ASSIGNED', nickname: '도윤', validFrom: at(20 * HOUR), validUntil: at(30 * HOUR) }], nextCursor: null }),
    [REVOKE]: status(204),
  });
  await s.click(s.all((n) => n.getAttribute('role') === 'tab' && textOf(n).includes('스태프'))[0]);
  await says(s, '도윤');
  const revoke = () => press(s, '권한 해제', rowWith(s, '도윤', '권한 해제'));
  await revoke();
  assert.match(textOf(dialog(s)), /다음 요청부터 막히고.*되돌릴 수 없습니다/s);
  await press(s, '취소', dialog(s));
  assert.deepEqual(s.server.writes(), []);
  await revoke();
  await press(s, '권한 해제', dialog(s));
  await says(s, '도윤의 권한을 해제했습니다');
  assert.deepEqual(s.server.writes(), [REVOKE]);
});

// SCR-075 유보석·초대권(ADR-0710~0712, docs/features/reserved-seats.md §11)을 실제 화면에서 눌러 본다.
// 서버 대역의 답과 거절 이름은 openapi의 꼴이고, 화면이 보낸 본문은 계약 스키마로 확인한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alertsShown, bodyOf, button, buttons, contractOf, dialog, dialogs, field, fieldName, fill, press, says } from '../../shared/lib/render.test.auth.mjs';
import { MEMBER, SESSION } from '../../shared/lib/render.test.console.mjs';
import { asked, choose, DETAIL, detailOf, draftOf, openPage, PRODUCTION, R1, select } from '../../shared/lib/render.test.event.mjs';
import { done, isOff, offline, ok, status } from '../../shared/lib/render.test.harness.mjs';

const BASE = `/v1/partner/events/${R1}`;
const BOARD = `GET ${BASE}/reserved-seats`;
const SEATS = `GET ${BASE}/reservable-seats`;
const RESERVE = `POST ${BASE}/reserved-seats`;
const RELEASE = `POST ${BASE}/reserved-seat-releases`;
const SCHEDULE = `PUT ${BASE}/reserved-seat-schedule`;
const INVITATIONS = `GET ${BASE}/invitations`;
const ISSUE = `POST ${BASE}/invitations`;

const idOf = (n) => `0190f3a1-7c2e-7a00-8000-0000000000${String(n).padStart(2, '0')}`;
const held = (n, over = {}) => ({ reservationId: idOf(n), seatId: idOf(n + 50), seatLabel: `R구역 1열 ${n}번`, tierId: 'r', tierName: 'R석', reason: 'PROMOTER', invited: false, createdAt: '2026-12-01T00:00:00.000Z', ...over });
const tier = (over = {}) => ({ tierId: 'r', tierName: 'R석', totalSeats: 10, reservedSeats: 2, salePercent: 80, belowGuide: false, ...over });
const board = (over = {}) => ({
  eventId: R1, items: [held(1), held(2, { reason: 'OBSTRUCTED_VIEW' }), held(3, { reason: 'EQUIPMENT' }), held(4, { reason: 'GUEST', invited: true })],
  tiers: [tier()], sections: [{ sectionId: 'a', name: 'A구역' }], invitationCount: 1, invitationLimit: 3, onlineSaleEndsAt: '2099-02-06T08:00:00.000Z', startsAt: '2099-02-06T09:00:00.000Z', ...over,
});
const seat = (n, state = 'FREE') => ({ seatId: idOf(n + 70), seatLabel: `A구역 2열 ${n}번`, tierId: 'r', tierName: 'R석', state });
const invitation = (over = {}) => ({ invitationId: idOf(31), reservationId: idOf(4), seatLabel: 'R구역 1열 4번', tierName: 'R석', recipientName: '한바다', recipientPhoneLast4: '1234', status: 'ISSUED', createdAt: '2026-12-02T00:00:00.000Z', ...over });

async function openScreen(t, routes = {}) {
  const s = await openPage(t, {
    pathname: `/events/${PRODUCTION}/reserved-seats`,
    file: 'events/[id]/reserved-seats/page.tsx',
    params: { id: PRODUCTION },
    search: `?round=${R1}`,
    routes: { [DETAIL]: ok(detailOf()), [BOARD]: ok(board()), [SEATS]: ok({ items: [seat(1), seat(2), seat(3, 'TAKEN'), seat(4, 'RESERVED')] }), ...routes },
  });
  await says(s, '일반 판매에서 빼 둘 좌석을 회차마다 정합니다');
  return s;
}
const box = (s, name, within) => {
  const found = s.shown((n) => n.tag === 'input' && n.props.type === 'checkbox' && (!within || within.contains(n)) && fieldName(s, n).includes(name));
  assert.equal(found.length, 1, `'${name}' 고르기 칸이 하나가 아니다`);
  return found[0];
};
const sent = (s, route, schema) => {
  const [method, path] = route.split(' ');
  return Promise.all(s.server.calls.filter((c) => c.method === method && c.path === path).map((c) => bodyOf(c, schema)));
};

test('RS-T8 ⑤ 대역의 답은 계약의 꼴이다', async () => {
  const boardContract = await contractOf('ReservedSeatBoard');
  assert.deepEqual(boardContract.parse(board()), board());
  const invitationContract = await contractOf('Invitation');
  assert.deepEqual(invitationContract.parse(invitation()), invitation());
});

test('RS-T8 ⑥ 등급마다 일반 판매 비율을 보이고, 30%보다 낮은 등급만 알린다', async (t) => {
  const s = await openScreen(t, { [BOARD]: ok(board({ tiers: [tier({ salePercent: 29, belowGuide: true }), tier({ tierId: 's', tierName: 'S석', salePercent: 30 })] })) });
  await says(s, '일반 판매 29%');
  assert.match(s.shownText(), /R석의 일반 판매 좌석이 30%보다 적습니다/);
});

test('RS-T8 ⑦ 유보하기 전에 고른 좌석을 넣은 비율을 보이고, 고른 좌석과 사유와 메모를 보낸다', async (t) => {
  const s = await openScreen(t, { [BOARD]: ok(board({ tiers: [tier({ reservedSeats: 6, salePercent: 40 })] })), [RESERVE]: done(201, { items: [held(5), held(6)] }) });
  await says(s, '유보석 4석');
  await press(s, '좌석 유보하기');
  await says(s, '빈 좌석 2석');
  assert.deepEqual([isOff(button(s, '유보하기', dialog(s))), isOff(box(s, '2열 3번')), isOff(box(s, '2열 4번'))], [true, true, true]);
  await press(s, '보이는 빈 좌석 모두 고르기', dialog(s));
  assert.match(s.shownText(), /일반 판매 20%/);
  await choose(s, select(s, /^사유/, dialog(s)), '현장 판매용');
  await fill(s, /^메모/, '창구에서 팔 자리', dialog(s));
  await press(s, '2석 유보하기', dialog(s));
  await says(s, '2석을 유보했습니다');
  assert.deepEqual(await sent(s, RESERVE, 'CreatePartnerEventReservedSeatsBody'), [{ seatIds: [seat(1).seatId, seat(2).seatId], reason: 'ON_SITE', note: '창구에서 팔 자리' }]);
  assert.deepEqual([dialogs(s).length, asked(s, BOARD)], [0, 2]);
});

test('RS-T1 ⑪ 그사이 팔린 좌석이 있으면 어느 좌석인지 말하고, 고른 것을 둔 채 목록을 새로 읽는다', async (t) => {
  const s = await openScreen(t, { [RESERVE]: status(409, 'seat-not-reservable', {}, { detail: 'A구역 2열 1번' }) });
  await says(s, '유보석 4석');
  await press(s, '좌석 유보하기');
  await says(s, '빈 좌석 2석');
  s.server.routes[SEATS] = ok({ items: [seat(1, 'TAKEN'), seat(2)] });
  await s.check(box(s, '2열 1번'), true);
  await press(s, '1석 유보하기', dialog(s));
  await s.until(() => /이미 팔렸거나 다른 사람이 잡고 있는 좌석이 있습니다\(A구역 2열 1번\)/.test(alertsShown(s)), '막힌 좌석');
  await says(s, '빈 좌석 1석 · 고른 좌석 1석');
  assert.deepEqual([dialogs(s).length, box(s, '2열 1번').props.checked], [1, true]);
});

test('RS-T3 ⑭ 풀기는 승인 없이 바로 팔린다고 알리고, 시야 제한 좌석이 있으면 한 번 더 알린다', async (t) => {
  const s = await openScreen(t, { [RELEASE]: ok({ releasedCount: 2 }) });
  await says(s, '유보석 4석');
  await s.check(box(s, '1열 1번'), true);
  await s.check(box(s, '1열 2번'), true);
  await press(s, '풀기');
  assert.match(s.shownText(), /승인을 다시 받지 않고, 누르는 순간 팬이 살 수 있는 좌석이 됩니다/);
  assert.match(s.shownText(), /시야 제한 좌석 1석이 들어 있습니다/);
  await press(s, '풀기', dialog(s));
  await says(s, '2석을 풀었습니다.');
  assert.deepEqual(await sent(s, RELEASE, 'CreatePartnerEventReservedSeatReleaseBody'), [{ reservationIds: [idOf(1), idOf(2)] }]);
});

test('RS-T3 ⑮ 온라인 판매가 끝난 회차는 매표소에서만 팔 수 있다고 알리고, 초대권이 나간 좌석은 풀지 못하게 막는다', async (t) => {
  const s = await openScreen(t, { [BOARD]: ok(board({ onlineSaleEndsAt: '2020-01-01T00:00:00.000Z' })) });
  await says(s, '유보석 4석');
  await s.check(box(s, '1열 4번'), true);
  await press(s, '풀기');
  assert.match(s.shownText(), /푼 좌석은 매표소에서만 팔 수 있습니다/);
  assert.match(s.shownText(), /초대권이 나간 좌석 1석이 들어 있습니다/);
  assert.deepEqual([isOff(button(s, '풀기', dialog(s))), s.server.writes()], [true, []]);
});

test('RS-T6 ⑦ 풀 시각을 KST로 바꾸고, 비우면 직접 풀 때까지 유보한다', async (t) => {
  const s = await openScreen(t, { [SCHEDULE]: ok({ items: [held(1)] }) });
  await says(s, '유보석 4석');
  for (const value of ['2099-02-01T10:00', '']) {
    await s.check(box(s, '1열 1번'), true);
    await press(s, '자동으로 풀 시각 바꾸기');
    await fill(s, /^자동으로 풀 시각/, value, dialog(s));
    await press(s, '저장', dialog(s));
    await s.until(() => dialogs(s).length === 0, '창이 닫힘');
  }
  assert.deepEqual(await sent(s, SCHEDULE, 'PutPartnerEventReservedSeatScheduleBody'), [{ reservationIds: [idOf(1)], releaseAt: '2099-02-01T10:00:00+09:00' }, { reservationIds: [idOf(1)], releaseAt: null }]);
});

test('RS-T10 ⑨ 초대권은 받는 사람을 적어야 보내고, 번호는 숫자 네 자리만 받는다', async (t) => {
  const s = await openScreen(t, { [ISSUE]: done(201, { items: [invitation()] }) });
  await says(s, '초대권 1장 / 3장');
  await s.check(box(s, '1열 1번'), true);
  await press(s, '초대권 발행');
  const send = () => button(s, '발행하기', dialog(s));
  assert.equal(isOff(send()), true);
  await fill(s, /^받는 사람 이름/, ' 한바다 ', dialog(s));
  await fill(s, /^전화번호 뒤 네 자리/, '12-3', dialog(s));
  assert.deepEqual([field(s, /^전화번호 뒤 네 자리/, dialog(s)).value, isOff(send())], ['123', true]);
  await fill(s, /^전화번호 뒤 네 자리/, '1234', dialog(s));
  await s.click(send());
  await says(s, '초대권 1장을 발행했습니다');
  assert.deepEqual(await sent(s, ISSUE, 'CreatePartnerEventInvitationsBody'), [{ reservationIds: [idOf(1)], recipientName: '한바다', recipientPhoneLast4: '1234' }]);
});

test('RS-T10 ⑩ 초대권으로 쓸 수 없는 좌석이나 남은 수를 넘긴 발행은 보내기 전에 막는다', async (t) => {
  const s = await openScreen(t);
  await says(s, '유보석 4석');
  await s.check(box(s, '1열 3번'), true);
  await press(s, '초대권 발행');
  assert.match(s.shownText(), /초대권으로 쓸 수 없는 좌석 1석/);
  assert.equal(isOff(button(s, '발행하기', dialog(s))), true);
});

test('RS-T10 ⑪ 이 회차에 남은 초대권보다 많이 고르면 몇 장까지인지 알리고 막는다', async (t) => {
  const s = await openScreen(t, { [BOARD]: ok(board({ invitationCount: 3 })) });
  await says(s, '초대권 3장 / 3장');
  await s.check(box(s, '1열 1번'), true);
  await press(s, '초대권 발행');
  await fill(s, /^받는 사람 이름/, '한바다', dialog(s));
  assert.match(s.shownText(), /더 발행할 수 있는 초대권은 0장입니다/);
  assert.equal(isOff(button(s, '발행하기', dialog(s))), true);
});

test('RS-T15 ⑤ 받는 사람의 이름은 누른 뒤에만 읽고, 지워진 이름은 지웠다고 보인다', async (t) => {
  const s = await openScreen(t, { [INVITATIONS]: ok({ items: [invitation(), invitation({ invitationId: idOf(32), recipientName: undefined, recipientPhoneLast4: undefined, status: 'RECLAIMED' })] }) });
  await says(s, '초대권 1장 / 3장');
  assert.equal(asked(s, INVITATIONS), 0);
  await press(s, '받는 사람 보기');
  await says(s, '한바다');
  assert.match(s.shownText(), /보관 기간이 끝나 지움/);
  assert.deepEqual([asked(s, INVITATIONS), buttons(s, /초대권 거두기$/).length], [1, 1]);
});

test('RS-T13 ⑧ 거두면 표가 무효가 된다고 묻고, 입장이 시작돼 거절되면 까닭을 말한다', async (t) => {
  const path = `POST ${BASE}/invitation-cancellations`;
  const s = await openScreen(t, { [INVITATIONS]: ok({ items: [invitation({ printedAt: '2026-12-03T00:00:00.000Z' })] }), [path]: status(409, 'invitation-not-reclaimable') });
  await says(s, '초대권 1장 / 3장');
  await press(s, '받는 사람 보기');
  await says(s, '한바다');
  await press(s, /초대권 거두기$/);
  assert.match(s.shownText(), /이미 종이 표를 드렸습니다/);
  await press(s, '거두기', dialog(s));
  await s.until(() => /지금은 거둘 수 없습니다/.test(alertsShown(s)), '거절된 까닭');
  s.server.routes[path] = ok(invitation({ status: 'RECLAIMED' }));
  await press(s, '거두기', dialog(s));
  await says(s, '초대권을 거뒀습니다');
  assert.deepEqual((await sent(s, path, 'CreatePartnerEventInvitationCancellationBody')).at(-1), { invitationId: idOf(31) });
  assert.equal(dialogs(s).length, 0);
});

test('RS-T18 ⑤ 실무자는 비율과 목록만 보고, 고르기와 버튼과 받는 사람이 없다', async (t) => {
  const s = await openScreen(t, { [SESSION]: ok(MEMBER) });
  await says(s, '유보석 4석');
  await says(s, '파트너 관리자만');
  assert.deepEqual([buttons(s, /유보하기|풀기|발행|받는 사람/).length, s.shown((n) => n.tag === 'input' && n.props.type === 'checkbox').length], [0, 0]);
});

test('RS-T3 ⑯ 답을 잃으면 됐다고도 안 됐다고도 하지 않고 목록을 새로 읽는다', async (t) => {
  const s = await openScreen(t, { [RELEASE]: offline });
  await says(s, '유보석 4석');
  await s.check(box(s, '1열 1번'), true);
  await press(s, '풀기');
  s.server.routes[BOARD] = ok(board({ items: [held(2)] }));
  await press(s, '풀기', dialog(s));
  await s.until(() => /목록에서 처리됐는지 확인한 뒤 다시 해 주세요/.test(alertsShown(s)), '확인 안내');
  await says(s, '유보석 1석');
});

test('RS-T1 ⑫ 판매 승인을 받지 않은 공연은 읽지 않고 까닭을 알린다', async (t) => {
  const s = await openScreen(t, { [DETAIL]: ok(draftOf()) });
  await says(s, '판매 승인을 받으면 좌석을 유보할 수 있습니다');
  assert.equal(asked(s, BOARD), 0);
});

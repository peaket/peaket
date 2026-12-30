// 현장 스태프 초대·재발송·해제(SCR-037, GAT-360, F-05-8)와 현장 값을 읽지 못한 때를 실제 화면에서 눌러 본다. 서버에 간 요청과 보이는 글을 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alertsShown, bodyOf, button, dialog, dialogs, field, fieldName, press, says } from '../../shared/lib/render.test.auth.mjs';
import { asked, DETAIL, detailOf, openPage, PRODUCTION, R1, R2, rowWith, select } from '../../shared/lib/render.test.event.mjs';
import { done, held, isOff, offline, ok, status, textOf } from '../../shared/lib/render.test.harness.mjs';

const EVENT = `/v1/partner/events/${R1}`;
const [GATE, FLAGS, STAFF, INVITE] = [`GET ${EVENT}/gate-status`, `GET ${EVENT}/flags`, `GET ${EVENT}/staff`, `POST ${EVENT}/staff-invitations`];
const [A1, A2] = ['0190f3a1-7c2e-7a00-8000-0000000a0001', '0190f3a1-7c2e-7a00-8000-0000000a0002'];
const RESEND = `POST /v1/partner/staff/${A2}/invitation`;
const REVOKE = `DELETE /v1/partner/staff/${A1}`;
const accepted = { assignmentId: A1, eventId: R1, role: 'gate_staff', status: 'ASSIGNED', nickname: '도윤', scanCount: 1280, overrideCount: 3 };
const invited = { assignmentId: A2, eventId: R1, role: 'gate_lead', status: 'INVITED' };
const gate = { devices: [], ticketsByZone: {}, entriesByZone: {}, rejectsByReason: {}, openFlags: 0, boothCount: 0, overrideCount: 0 };
const listOf = (...items) => ok({ items, nextCursor: null });

async function openStaff(t, routes = {}) {
  const s = await openPage(t, {
    pathname: `/events/${PRODUCTION}/staff`,
    file: 'events/[id]/staff/page.tsx',
    params: { id: PRODUCTION },
    search: `?round=${R1}`,
    routes: {
      [DETAIL]: ok(detailOf()),
      [GATE]: ok(gate), [FLAGS]: listOf(), [STAFF]: listOf(accepted, invited),
      [`GET /v1/partner/events/${R2}/gate-status`]: ok(gate), [`GET /v1/partner/events/${R2}/flags`]: listOf(),
      ...routes,
    },
  });
  await says(s, '현장 스태프·현장 운영');
  return s;
}
async function openRoster(t, routes) {
  const s = await openStaff(t, routes);
  await s.click(s.all((n) => n.getAttribute('role') === 'tab' && textOf(n) === '스태프')[0]);
  await says(s, '도윤');
  return s;
}
const emails = (s) => field(s, /^초대할 이메일/);
const radio = (s, name) => s.shown((n) => n.tag === 'input' && n.getAttribute('type') === 'radio' && fieldName(s, n) === name)[0];

test('SCR-037 초대 ① 적은 이메일과 고른 역할을 그 회차로 보내고, 접수되면 칸을 비우고 명단을 다시 읽는다', async (t) => {
  const s = await openRoster(t, { [INVITE]: done(201, []) });
  await s.change(emails(s), 'a@example.com\n\nb@example.com');
  await s.check(radio(s, '현장 책임자'));
  await press(s, '초대 보내기');
  await says(s, '2명을 초대했습니다');
  const [sent] = s.server.calls.filter((c) => c.method === 'POST');
  assert.deepEqual(await bodyOf(sent, 'CreatePartnerEventStaffInvitationBody'), { invitations: [{ email: 'a@example.com', role: 'gate_lead' }, { email: 'b@example.com', role: 'gate_lead' }] });
  assert.equal(emails(s).value, '');
  assert.equal(radio(s, '현장 책임자').props.checked, true);
  assert.equal(asked(s, STAFF), 2);
});

test('I-T102 ⑥ SCR-037 명단에 스태프마다 스캔 수와 예외 통과 수를 적고, 수락 전에는 비운다', async (t) => {
  const s = await openRoster(t);
  const cellsOf = (name) => s.shown((n) => n.tag === 'tr' && textOf(n).includes(name)).map((row) => textOf(row))[0];
  assert.match(cellsOf('도윤'), /1,280\s*3/);
  assert.match(cellsOf('수락 전'), /——|—\s+—/);
});

test('BX-T20 ⑪ 매표 담당의 이름 옆에 판매·취소·다시 뽑기 수를 적고, 서버가 살펴보라고 한 사람에게만 확인 필요를 붙인다', async (t) => {
  const seller = (n, nickname, walkupSales) => ({ ...accepted, assignmentId: `0190f3a1-7c2e-7a00-8000-0000000a001${n}`, role: 'box_office', nickname, walkupSales });
  const s = await openRoster(t, { [STAFF]: listOf(accepted, seller(1, '서윤', { saleCount: 1_015, canceledCount: 3, reissueCount: 1, needsReview: false }), seller(2, '지호', { saleCount: 10, canceledCount: 4, reissueCount: 0, needsReview: true })) });
  const rowOf = (name) => textOf(s.shown((n) => n.tag === 'tr' && textOf(n).includes(name))[0]);
  assert.match(rowOf('서윤'), /판매 1,015건 · 취소 3건 · 다시 뽑기 1번/);
  assert.match(rowOf('지호'), /판매 10건 · 취소 4건 · 다시 뽑기 0번\s*취소·다시 뽑기 확인 필요/);
  assert.doesNotMatch(rowOf('서윤') + rowOf('도윤'), /확인 필요/);
  assert.doesNotMatch(rowOf('도윤'), /판매/);
});

test('BX-T9 ① 매표 담당을 고르면 무엇을 하는 역할인지 보이고 box_office로 초대한다. 명단에도 그 역할이 보인다', async (t) => {
  const s = await openRoster(t, { [INVITE]: done(201, []) });
  const seller = radio(s, '매표 담당');
  assert.match(s.described(seller), /남은 좌석 팔기\. 검표는 하지 않습니다/);
  await s.change(emails(s), 'box@example.com');
  await s.check(seller);
  s.server.routes[STAFF] = listOf(accepted, invited, { ...accepted, assignmentId: '0190f3a1-7c2e-7a00-8000-0000000a0003', role: 'box_office', nickname: '서윤' });
  await press(s, '초대 보내기');
  await says(s, '1명을 초대했습니다');
  const [sent] = s.server.calls.filter((c) => c.method === 'POST');
  assert.deepEqual(await bodyOf(sent, 'CreatePartnerEventStaffInvitationBody'), { invitations: [{ email: 'box@example.com', role: 'box_office' }] });
  await says(s, '서윤');
  assert.match(textOf(rowWith(s, '서윤', '권한 해제')), /매표 담당/);
});

test('SCR-037 초대 ② 틀린 줄이 있으면 줄 번호를 알리고 아무도 초대하지 않는다. 고쳐 보내면 알림이 걷힌다', async (t) => {
  const s = await openRoster(t, { [INVITE]: done(201, []) });
  await s.change(emails(s), 'a@example.com\nnope');
  await press(s, '초대 보내기');
  assert.match(alertsShown(s), /아무도 초대하지 않았습니다\(1건\).*2행 nope — 이메일 형식이 아닙니다/);
  assert.deepEqual(s.server.writes(), []);
  await s.change(emails(s), 'a@example.com');
  await press(s, '초대 보내기');
  await says(s, '1명을 초대했습니다');
  assert.equal(alertsShown(s), '');
});

test('SCR-037 초대 ③ 거절되면 까닭을 알리고 적은 이메일을 남긴다. 보내는 동안에는 재발송·해제·새로 고침도 잠긴다', async (t) => {
  const answer = held(status(422, 'staff-invitation-duplicate'));
  const s = await openRoster(t, { [INVITE]: answer });
  await s.change(emails(s), 'a@example.com');
  await press(s, '초대 보내기');
  await says(s, '보내는 중…');
  const locked = s.shown((n) => n.tag === 'button' && /^(재발송|권한 해제|새로 고침|보내는 중…)$/.test(textOf(n).trim()));
  assert.ok(locked.length >= 4, `${locked.length}개`);
  assert.ok(locked.every(isOff), '보내는 중에 누를 수 있는 쓰기 버튼이 있다');
  answer.release();
  await says(s, '초대하지 못했습니다');
  assert.equal(emails(s).value, 'a@example.com');
  assert.equal(asked(s, STAFF), 1);
});

test('SCR-037 초대 ④ 초대 중인 줄만 재발송할 수 있고, 그 배정의 초대를 다시 만든 뒤 명단을 다시 읽는다', async (t) => {
  const s = await openRoster(t, { [RESEND]: done(200, {}) });
  assert.equal(textOf(rowWith(s, '도윤', '권한 해제')).includes('재발송'), false);
  await press(s, '재발송', rowWith(s, '수락 전', '재발송'));
  await says(s, '초대를 다시 보냈습니다');
  assert.deepEqual(s.server.writes(), [RESEND]);
  assert.equal(asked(s, STAFF), 2);
});

test('SCR-037 해제 ① 답을 잃으면 해제하지 못했다고 하지 않고 명단을 다시 읽어 지금 상태를 보인다', async (t) => {
  const s = await openRoster(t, { [REVOKE]: offline });
  await press(s, '권한 해제', rowWith(s, '도윤', '권한 해제'));
  s.server.routes[STAFF] = listOf({ ...accepted, status: 'REVOKED' }, invited);
  await press(s, '권한 해제', dialog(s));
  await says(s, '이미 해제됐을 수 있으니');
  assert.deepEqual([dialogs(s).length, asked(s, STAFF), s.server.writes()], [0, 2, [REVOKE]]);
  assert.ok(s.shownText().includes('해제'));
});

test('SCR-037 회차 ① 회차를 바꾸면 적던 초대와 앞 회차의 알림을 새 회차로 가져가지 않는다', async (t) => {
  const s = await openRoster(t, { [`GET /v1/partner/events/${R2}/staff`]: listOf() });
  await s.change(emails(s), 'a@example.com');
  await s.change(select(s, '회차'), R2);
  await s.settle();
  await s.click(s.all((n) => n.getAttribute('role') === 'tab' && textOf(n) === '스태프')[0]);
  await says(s, '배정된 현장 스태프가 없습니다');
  assert.equal(emails(s).value, '');
});

test('SCR-037 ⑧ 현황을 한 번도 읽지 못하면 까닭과 [다시 시도]를 보이고, 다시 읽히면 그린다', async (t) => {
  const s = await openStaff(t, { [GATE]: status(404, 'not-found') });
  await s.until(() => /회차를 찾을 수 없습니다/.test(alertsShown(s)), '실패');
  s.server.routes[GATE] = ok(gate);
  await press(s, '다시 시도');
  await says(s, '기기 배치');
  assert.equal(alertsShown(s), '');
});

test('SCR-037 ⑨ 이상 표시만 읽지 못하면 그 자리에만 알리고 그것만 다시 읽는다', async (t) => {
  const s = await openStaff(t, { [FLAGS]: status(500) });
  await s.until(() => /이상 표시를 불러오지 못했습니다/.test(alertsShown(s)), '실패');
  assert.ok(s.shownText().includes('기기 배치'));
  assert.ok(!s.shownText().includes('이상 표시가 없습니다'), '읽지 못했는데 없다고 했다');
  const before = asked(s, GATE);
  s.server.routes[FLAGS] = listOf();
  await s.click(button(s, '다시 시도'));
  await says(s, '이상 표시가 없습니다');
  assert.equal(asked(s, GATE), before);
});

test('SCR-037 초대 ⑤ 초대의 답을 잃으면 실패라고 하지 않고 명단을 다시 읽어 지금 상태를 보인다', async (t) => {
  const s = await openRoster(t, { [INVITE]: offline });
  await s.change(emails(s), 'a@example.com');
  await press(s, '초대 보내기');
  await says(s, '이미 초대됐을 수 있으니');
  assert.equal(asked(s, STAFF), 2);
  assert.equal(emails(s).value, 'a@example.com');
});

test('SCR-037 초대 ⑥ 재발송의 답을 잃으면 메일이 갔을 수 있다고 알리고 명단을 다시 읽는다', async (t) => {
  const s = await openRoster(t, { [RESEND]: offline });
  await press(s, '재발송', rowWith(s, '수락 전', '재발송'));
  await says(s, '메일이 이미 갔을 수 있으니');
  assert.equal(asked(s, STAFF), 2);
});

// 회차 취소·연기 요청을 보내는 흐름(SCR-044, d5 §6.12, BAT-421): 무엇이 어느 회차로 가는지, 거절된 뒤 무엇이 보이는지.
// 콘솔의 /events/[id]/cancellation을 실제로 열고, 서버에 간 요청과 보이는 글을 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { done, held, isOff, ok, status, textOf } from '../../../shared/lib/render.test.harness.mjs';
import { alertsShown, bodyOf, button, dialog, dialogs, field, fieldName, press, says } from '../../../shared/lib/render.test.auth.mjs';
import { asked, CANCELLATION, DETAIL, detailOf, NOT_REQUESTED, openEvent, R1, R2, select } from '../../../shared/lib/render.test.event.mjs';

const POST = (eventId) => `POST /v1/partner/events/${eventId}/cancellation`;
const requestId = '0190f3a1-7c2e-7a00-8000-00000000c001';
const accepted = (eventId) => done(202, { requestId, eventId, kind: 'CANCEL', status: 'REQUESTED' });
const statusOf = (eventId, over = {}) => ({
  requestId, eventId, kind: 'CANCEL', status: 'REQUESTED', requestedAt: '2026-12-20T01:00:00.000Z', reason: '출연진 부상', evidenceRef: null, faultOpinion: null, newStartsAt: null,
  judgementDueAt: null, fault: null, judgementSummary: null, rejectionReason: null, refundProgress: null, pausedBy: null, postponement: null, compensation: null, ...over,
});
const REASON = '출연진 부상으로 공연할 수 없습니다';

async function openRequest(t, routes = {}) {
  const s = await openEvent(t, 'cancellation', { search: `?round=${R1}`, routes: { [DETAIL]: ok(detailOf()), [CANCELLATION(R1)]: NOT_REQUESTED, [CANCELLATION(R2)]: NOT_REQUESTED, ...routes } });
  await says(s, '아직 요청이 없습니다');
  return s;
}
const choose = async (s, kind) => s.check(s.shown((n) => n.tag === 'input' && n.getAttribute('type') === 'radio' && fieldName(s, n) === kind)[0]);
const write = (s, name, value) => s.change(field(s, name), value);
const sends = (s) => s.server.calls.filter((c) => c.method === 'POST');

async function openFilledCancel(t, routes) {
  const s = await openRequest(t, routes);
  await choose(s, '취소');
  await write(s, /^사유/, REASON);
  return s;
}

test('SCR-044 보내기 ① 연기는 확인 창에 회차와 바뀐 일시를 보인 뒤, 그 일시를 KST로 읽어 그 회차로 보낸다', async (t) => {
  const s = await openRequest(t, { [POST(R1)]: accepted(R1) });
  await write(s, /^바뀐 일시/, '2027-03-01T18:00');
  await write(s, /^사유/, REASON);
  await press(s, '요청 보내기');
  assert.match(textOf(dialog(s)), /회차 연기를 요청합니다[\s\S]*2\. 6\.[\s\S]*3\. 1\.[\s\S]*의견 없음/);
  assert.deepEqual(s.server.writes(), []);
  await press(s, '연기 요청 보내기', dialog(s));
  await says(s, '요청을 보냈습니다');
  assert.deepEqual(s.server.writes(), [POST(R1)]);
  assert.deepEqual(await bodyOf(sends(s)[0], 'CreatePartnerEventCancellationBody'), { kind: 'POSTPONE', newStartsAt: '2027-03-01T09:00:00.000Z', reason: REASON });
});

test('SCR-044 보내기 ② 빠진 칸이 있으면 그 칸에 알리고 확인 창을 열지 않는다. 채우면 알림이 걷히고 열린다', async (t) => {
  const s = await openRequest(t);
  await press(s, '요청 보내기');
  assert.match(s.described(field(s, /^사유/)), /사유를 1~1,000자로/);
  await write(s, /^사유/, REASON);
  await press(s, '요청 보내기');
  assert.match(s.described(field(s, /^바뀐 일시/)), /바뀐 일시를 공연장 시각/);
  assert.doesNotMatch(s.described(field(s, /^사유/)) ?? '', /사유를 1~1,000자로/);
  assert.deepEqual([dialogs(s).length, s.server.writes()], [0, []]);
  await write(s, /^바뀐 일시/, '2027-03-01T18:00');
  await press(s, '요청 보내기');
  assert.equal(dialogs(s).length, 1);
  assert.doesNotMatch(s.described(field(s, /^바뀐 일시/)), /바뀐 일시를 공연장 시각/);
});

test('SCR-044 보내기 ③ 회차를 바꿔도 적은 내용은 남고, 같은 내용이라도 새 멱등 키로 고른 회차에만 간다', async (t) => {
  const s = await openFilledCancel(t, { [POST(R1)]: status(500), [POST(R2)]: accepted(R2) });
  await press(s, '요청 보내기');
  await press(s, '취소 요청 보내기', dialog(s));
  await s.until(() => alertsShown(s) !== '', '실패');
  await s.change(select(s, /^회차/), R2);
  await says(s, '아직 요청이 없습니다');
  assert.equal(field(s, /^사유/).value, REASON);
  await press(s, '요청 보내기');
  assert.match(textOf(dialog(s)), /2\. 7\./);
  await press(s, '취소 요청 보내기', dialog(s));
  await says(s, '요청을 보냈습니다');
  assert.deepEqual(s.server.writes(), [POST(R1), POST(R2)]);
  const [first, second] = sends(s).map((c) => c.headers['idempotency-key']);
  assert.ok(first && second && first !== second, '앞 회차의 멱등 키를 다시 썼다');
});

test('SCR-044 보내기 ④ 보내는 중에 주소의 회차가 바뀌어도 요청은 처음 회차로 한 번만 가고, 그 답으로 새 회차의 상태를 다시 읽지 않는다', async (t) => {
  const answer = held(accepted(R1));
  const s = await openFilledCancel(t, { [POST(R1)]: answer });
  await press(s, '요청 보내기');
  await press(s, '취소 요청 보내기', dialog(s));
  await s.go(`?round=${R2}`);
  await says(s, '아직 요청이 없습니다');
  const reads = asked(s, CANCELLATION(R2));
  answer.release();
  await s.until(() => dialogs(s).length === 0, '창 닫힘');
  assert.deepEqual(s.server.writes(), [POST(R1)]);
  assert.equal(asked(s, CANCELLATION(R2)), reads);
});

test('SCR-044 보내기 ⑤ 서버가 바뀐 일시를 거절하면(422) 그 칸에 알리고 적은 값을 남긴다', async (t) => {
  const s = await openRequest(t, { [POST(R1)]: status(422, 'postponement-date-invalid') });
  await write(s, /^바뀐 일시/, '2027-03-01T18:00');
  await write(s, /^사유/, REASON);
  await press(s, '요청 보내기');
  await press(s, '연기 요청 보내기', dialog(s));
  await s.until(() => dialogs(s).length === 0, '창 닫힘');
  assert.match(s.described(field(s, /^바뀐 일시/)), /지금 공연 시작보다 늦어야/);
  assert.equal(field(s, /^바뀐 일시/).value, '2027-03-01T18:00');
  assert.equal(asked(s, CANCELLATION(R1)), 1);
});

test('SCR-044 보내기 ⑥ 이미 요청한 회차면(409) 알리고 그 요청의 상태를 읽어 보인다', async (t) => {
  const s = await openFilledCancel(t, { [POST(R1)]: status(409, 'event-cancellation-active', {}, { requestId }) });
  await press(s, '요청 보내기');
  s.server.routes[CANCELLATION(R1)] = ok(statusOf(R1));
  await press(s, '취소 요청 보내기', dialog(s));
  await says(s, '이미 요청한 회차입니다');
  await says(s, '판정 대기');
});

test('SCR-044 보내기 ⑦ 역할이 모자라 거절되면(403) 까닭을 보이고 버튼을 끈다', async (t) => {
  const s = await openFilledCancel(t, { [POST(R1)]: status(403, 'partner-admin-required') });
  await press(s, '요청 보내기');
  await press(s, '취소 요청 보내기', dialog(s));
  await says(s, '요청 권한 없음');
  assert.equal(isOff(button(s, '요청 보내기')), true);
  await press(s, '요청 보내기');
  assert.equal(dialogs(s).length, 0);
});

for (const [n, what, over, words] of [
  ['⑧', '판정 대기', {}, ['판정 대기', '귀책 판정 · 진행 중', '확정 · 대기', '요청 접수 · 완료']],
  ['⑨', '2인 승인 대기', { status: 'PENDING_APPROVAL', fault: 'FORCE_MAJEURE', judgementSummary: '태풍 특보' }, ['판정 · 불가항력', '팬 통지 사유: 태풍 특보', '1명이 더 승인해야', '확정 · 대기']],
  ['⑩', '환불 진행', { status: 'RUNNING', fault: 'ORGANIZER', refundProgress: { total: 200, done: 50, failed: 3 }, compensation: { targetCount: 200, totalAmount: 1_500_000 } }, ['판정 · 주최 측 귀책', '확정 · 완료', '50건 완료 / 200건 · 25%', '실패 3건', '200명', '₩1,500,000']],
  ['⑪', '연기 환급 신청 기간', { kind: 'POSTPONE', status: 'REFUND_WINDOW', fault: 'CONTENT_CHANGE', newStartsAt: '2027-03-01T09:00:00.000Z', postponement: { refundApplicationCount: 12, refundDeadlineAt: '2027-02-20T09:00:00.000Z' } }, ['연기 확정 · 환급 신청 기간', '판정 · 공연 내용 변경', '바뀐 일시', '12건', '신청 기한']],
])
  test(`SCR-044 상태 ${n} ${what}의 단계와 숫자를 보인다`, async (t) => {
    const s = await openEvent(t, 'cancellation', { search: `?round=${R1}`, routes: { [DETAIL]: ok(detailOf()), [CANCELLATION(R1)]: ok(statusOf(R1, over)) } });
    await says(s, '요청 접수 · 완료');
    for (const word of words) assert.ok(s.shownText().includes(word), `'${word}'이(가) 없다: ${s.shownText()}`);
  });

for (const [when, over] of [['판정한 뒤', { fault: 'ORGANIZER', judgementSummary: '출연자 사정' }], ['판정하기 전에', {}]])
  test(`SCR-044 상태 ⑭ ${when} 반려된 요청은 끝난 것으로 보이고, 확정을 기다린다고 하지 않는다(R-T58)`, async (t) => {
    const s = await openEvent(t, 'cancellation', { search: `?round=${R1}`, routes: { [DETAIL]: ok(detailOf()), [CANCELLATION(R1)]: ok(statusOf(R1, { status: 'REJECTED', rejectionReason: '공연을 그대로 합니다', ...over })) } });
    await says(s, '공연을 그대로 합니다');
    assert.match(s.shownText(), /반려 · 요청 끝남/);
    assert.doesNotMatch(s.shownText(), /확정 · 대기|귀책 판정 · 대기|판정 결과를 기다리고/);
  });

test('SCR-044 보내기 ⑫ 반려된 뒤 같은 내용으로 다시 요청하면 새 멱등 키로 보낸다. 앞 키면 서버가 반려된 첫 요청의 답을 돌려준다', async (t) => {
  const s = await openFilledCancel(t, { [POST(R1)]: accepted(R1) });
  await press(s, '요청 보내기');
  s.server.routes[CANCELLATION(R1)] = ok(statusOf(R1, { status: 'REJECTED', rejectionReason: '근거 부족' }));
  await press(s, '취소 요청 보내기', dialog(s));
  await says(s, '근거 부족');
  await press(s, '요청 보내기');
  await press(s, '취소 요청 보내기', dialog(s));
  await s.until(() => sends(s).length === 2, '두 번째 요청');
  const [first, second] = sends(s).map((c) => c.headers['idempotency-key']);
  assert.ok(first && second && first !== second, '앞 요청의 멱등 키를 다시 썼다');
});

test('SCR-044 보내기 ⑬ 답을 잃으면 접수됐을 수 있다고 알리고 상태를 다시 읽으며, 같은 내용은 앞의 멱등 키로 다시 보낸다', async (t) => {
  const s = await openFilledCancel(t, { [POST(R1)]: status(500) });
  await press(s, '요청 보내기');
  await press(s, '취소 요청 보내기', dialog(s));
  await s.until(() => /이미 접수됐을 수 있으니/.test(alertsShown(s)), '답 없음 알림');
  await s.until(() => asked(s, CANCELLATION(R1)) === 2, '상태 다시 읽기');
  s.server.routes[POST(R1)] = accepted(R1);
  await press(s, '요청 보내기');
  await press(s, '취소 요청 보내기', dialog(s));
  await says(s, '요청을 보냈습니다');
  assert.equal(new Set(sends(s).map((c) => c.headers['idempotency-key'])).size, 1);
});

test('SCR-044 보내기 ⑭ 앞 회차의 결과 알림은 바꾼 회차에 보이지 않는다', async (t) => {
  const s = await openFilledCancel(t, { [POST(R1)]: accepted(R1) });
  await press(s, '요청 보내기');
  await press(s, '취소 요청 보내기', dialog(s));
  await says(s, '요청을 보냈습니다');
  await s.change(select(s, /^회차/), R2);
  await says(s, '아직 요청이 없습니다');
  assert.ok(!s.shownText().includes('요청을 보냈습니다'), '앞 회차의 알림이 남았다');
});

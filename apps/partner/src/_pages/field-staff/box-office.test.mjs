// [매표소] 탭(SCR-037, ADR-0648, docs/features/box-office.md §8.1·§11 BX-T9): 매표소 판매를 켜고 끄는 일과 거절된 까닭을 실제 화면에서 눌러 본다.
// 거절의 이름과 상태는 openapi getPartnerEventBoxOffice·putPartnerEventBoxOffice의 답이다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { alertsShown, bodyOf, contractOf, dialog, dialogs, fieldName, press, says } from '../../shared/lib/render.test.auth.mjs';
import { MEMBER, SESSION } from '../../shared/lib/render.test.console.mjs';
import { asked, DETAIL, detailOf, openPage, PRODUCTION, R1, R2, select } from '../../shared/lib/render.test.event.mjs';
import { held, isOff, offline, ok, status, textOf } from '../../shared/lib/render.test.harness.mjs';

const PATH = `/v1/partner/events/${R1}/box-office`;
const [READ, WRITE] = [`GET ${PATH}`, `PUT ${PATH}`];
const gate = { devices: [], ticketsByZone: {}, entriesByZone: {}, rejectsByReason: {}, openFlags: 0, boothCount: 0, overrideCount: 0 };
const OFF = { eventId: R1, enabled: false, status: 'DISABLED', soldCount: 0, soldAmount: 0, canceledCount: 0 };
const ON = { ...OFF, enabled: true, status: 'READY' };
const SELLING = { ...ON, status: 'OPEN', soldCount: 1_204, soldAmount: 158_928_000, canceledCount: 3 };

async function openBoxOffice(t, routes = {}) {
  const readsOf = (eventId) => ({ [`GET /v1/partner/events/${eventId}/gate-status`]: ok(gate), [`GET /v1/partner/events/${eventId}/flags`]: ok({ items: [], nextCursor: null }) });
  const s = await openPage(t, {
    pathname: `/events/${PRODUCTION}/staff`,
    file: 'events/[id]/staff/page.tsx',
    params: { id: PRODUCTION },
    search: `?round=${R1}`,
    routes: { [DETAIL]: ok(detailOf()), ...readsOf(R1), ...readsOf(R2), [READ]: ok(OFF), ...routes },
  });
  await says(s, '현장 스태프·현장 운영');
  await openTab(s);
  return s;
}
const openTab = (s) => s.click(s.all((n) => n.getAttribute('role') === 'tab' && textOf(n) === '매표소')[0]);
const toggle = (s) => {
  const found = s.shown((n) => n.getAttribute('role') === 'switch' && fieldName(s, n) === '이 회차에서 매표소 판매');
  assert.equal(found.length, 1, '매표소 판매 스위치가 하나가 아니다');
  return found[0];
};
const isOn = (s) => toggle(s).props.checked;
const flip = (s, on) => s.check(toggle(s), on);
const sentBodies = (s) => Promise.all(s.server.calls.filter((c) => c.method === 'PUT').map((c) => bodyOf(c, 'PutPartnerEventBoxOfficeBody')));

test('BX-T9 ② 대역의 답은 계약의 꼴이다', async () => {
  const contract = await contractOf('PartnerBoxOffice');
  for (const value of [OFF, ON, SELLING]) assert.deepEqual(contract.parse(value), value);
});

test('BX-T9 ③ 켜기는 묻고 나서만 보내고, 취소하면 꺼진 채다. 돈과 때를 한 문장으로 알린다', async (t) => {
  const s = await openBoxOffice(t, { [WRITE]: ok(ON) });
  await says(s, '온라인 판매가 끝난 뒤 남은 좌석을 현장에서 팝니다. 카드 결제는 결제사로 바로 들어가고, 온라인 판매와 똑같이 정산합니다.');
  assert.equal(isOn(s), false);
  await flip(s, true);
  assert.match(textOf(dialog(s)), /연 뒤에는 끌 수 없습니다/);
  await press(s, '취소', dialog(s));
  assert.deepEqual([isOn(s), s.server.writes()], [false, []]);

  await flip(s, true);
  await press(s, '매표소 판매 켜기', dialog(s));
  await says(s, '매표소 판매를 켰습니다');
  assert.deepEqual([isOn(s), dialogs(s).length, await sentBodies(s)], [true, 0, [{ enabled: true }]]);
  assert.match(s.shownText(), /열기 전/);
});

test('BX-T9 ④ 매표소를 열기 전에는 묻지 않고 바로 끈다', async (t) => {
  const s = await openBoxOffice(t, { [READ]: ok(ON), [WRITE]: ok(OFF) });
  await says(s, '열기 전');
  await flip(s, false);
  await says(s, '매표소 판매를 껐습니다');
  assert.deepEqual([isOn(s), await sentBodies(s)], [false, [{ enabled: false }]]);
});

test('BX-T9 ⑤ 팔고 있는 회차는 팔린 좌석·금액과 취소한 좌석을 보이고, 끌 수 없는 까닭과 함께 잠근다', async (t) => {
  const s = await openBoxOffice(t, { [READ]: ok(SELLING) });
  await says(s, '판매 중');
  for (const words of [/팔린 좌석\s*1,204석/, /팔린 금액\s*₩158,928,000/, /취소한 좌석\s*3석/]) assert.match(s.shownText(), words);
  assert.deepEqual([isOn(s), isOff(toggle(s))], [true, true]);
  assert.match(s.described(toggle(s)), /매표소를 연 회차는 끌 수 없습니다/);
});

test('BX-T9 ⑥ 파트너 실무자는 값을 보지만 켜고 끌 수 없고, 관리자만 할 수 있다는 까닭이 보인다', async (t) => {
  const s = await openBoxOffice(t, { [SESSION]: ok(MEMBER), [READ]: ok(ON) });
  await says(s, '열기 전');
  assert.deepEqual([isOn(s), isOff(toggle(s))], [true, true]);
  assert.match(s.described(toggle(s)), /파트너 관리자만/);
});

for (const [n, why, answer, words] of [
  ['⑦', '단말기 결제가 준비되지 않음(503)', status(503, 'onsite-payment-unavailable', { 'retry-after': '30' }), /단말기 결제가 아직 준비되지 않았습니다/],
  ['⑧', '없는 회차(404)', status(404, 'not-found'), /회차를 찾을 수 없습니다/],
  ['⑬', '그사이 관리자가 아니게 됨(403)', status(403, 'forbidden'), /파트너 관리자만 켜고 끌 수 있습니다/],
])
  test(`BX-T9 ${n} 켜기가 거절되면 까닭을 말하고 꺼진 채로 둔다: ${why}`, async (t) => {
    const s = await openBoxOffice(t, { [WRITE]: answer });
    await says(s, '꺼짐');
    await flip(s, true);
    await press(s, '매표소 판매 켜기', dialog(s));
    await s.until(() => words.test(alertsShown(s)), '거절된 까닭');
    assert.deepEqual([isOn(s), dialogs(s).length, s.server.writes().length, asked(s, READ)], [false, 0, 1, 1]);
  });

test('BX-T9 ⑨ 끄는 사이에 현장에서 매표소를 열었으면(409) 까닭을 말하고 지금 상태를 다시 읽어 잠근다', async (t) => {
  const s = await openBoxOffice(t, { [READ]: ok(ON), [WRITE]: status(409, 'walkup-sale-state-conflict') });
  await says(s, '열기 전');
  s.server.routes[READ] = ok(SELLING);
  await flip(s, false);
  await s.until(() => /매표소를 연 회차는 끌 수 없습니다/.test(alertsShown(s)), '거절된 까닭');
  assert.deepEqual([isOn(s), isOff(toggle(s)), asked(s, READ)], [true, true, 2]);
  assert.match(s.shownText(), /판매 중/);
});

test('BX-T9 ⑩ 답을 잃으면 다시 읽어 켜졌으면 켰다고 하고, 그대로면 바뀌지 않았다고 한다', async (t) => {
  const s = await openBoxOffice(t, { [WRITE]: offline });
  await says(s, '꺼짐');
  await flip(s, true);
  await press(s, '매표소 판매 켜기', dialog(s));
  await s.until(() => /아직 바뀌지 않았습니다/.test(alertsShown(s)), '바뀌지 않음');
  assert.equal(isOn(s), false);

  s.server.routes[READ] = ok(ON);
  await flip(s, true);
  await press(s, '매표소 판매 켜기', dialog(s));
  await says(s, '매표소 판매를 켰습니다');
  assert.equal(isOn(s), true);
});

test('BX-T9 ⑪ 보내는 동안에는 스위치와 확인 창이 잠긴다', async (t) => {
  const answer = held(ok(ON));
  const s = await openBoxOffice(t, { [WRITE]: answer });
  await says(s, '꺼짐');
  await flip(s, true);
  await press(s, '매표소 판매 켜기', dialog(s));
  assert.equal(isOff(toggle(s)), true);
  assert.ok(s.shown((n) => n.tag === 'button' && dialog(s).contains(n)).every(isOff), '보내는 중에 누를 수 있는 버튼이 있다');
  answer.release();
  await says(s, '매표소 판매를 켰습니다');
  assert.equal(s.server.writes().length, 1);
});

test('BX-T9 ⑫ 읽지 못하면 까닭과 [다시 시도]를 보이고, 회차를 바꾸면 그 회차의 값을 읽는다', async (t) => {
  const other = `GET /v1/partner/events/${R2}/box-office`;
  const s = await openBoxOffice(t, { [READ]: status(404, 'not-found'), [other]: ok({ ...SELLING, eventId: R2 }) });
  await s.until(() => /회차를 찾을 수 없습니다/.test(alertsShown(s)), '실패');
  s.server.routes[READ] = ok(OFF);
  await press(s, '다시 시도');
  await says(s, '꺼짐');
  await s.change(select(s, '회차'), R2);
  await s.settle();
  await openTab(s);
  await says(s, '1,204석');
  assert.equal(asked(s, other), 1);
});

test('BX-T20 ⑦ 판매 기록을 끝까지 읽어 파일 하나로 내려받고, 실패하면 알린다', async (t) => {
  const SALES = `GET ${PATH}-sales`;
  const sale = (saleId, over = {}) => ({ saleId, soldAt: '2026-10-25T07:00:00.000Z', seats: [{ label: '=R구역 1열 1번', tierName: 'R석', price: 132_000 }], amount: 132_000, reissueCount: 0, ...over });
  const s = await openBoxOffice(t, { [READ]: ok(SELLING), [SALES]: offline });
  await press(s, '판매 기록 내려받기');
  await s.until(() => alertsShown(s) !== '', '실패 글');
  assert.match(alertsShown(s), /서버에 연결하지 못했습니다/);

  const files = [];
  t.mock.method(URL, 'createObjectURL', (blob) => {
    files.push(blob);
    return 'blob:sales';
  });
  s.server.routes[SALES] = (call) => ok(call.query.includes('cursor=next') ? { items: [sale('s2', { cancellation: { canceledAt: '2026-10-25T07:05:00.000Z', reason: 'MISTAKE', refundAmount: 132_000, refundStatus: 'FAILED' } })], nextCursor: null } : { items: [sale('s1')], nextCursor: 'next' })(call);
  await press(s, '판매 기록 내려받기');
  await s.until(() => files.length === 1, '파일');
  const lines = (await files[0].text()).replace('\uFEFF', '').trimEnd().split('\r\n');
  assert.equal(lines[0], '판매 시각,판매 번호,좌석,장수,판매 금액,다시 뽑은 횟수,상태,취소 시각,취소 까닭,환불 금액,환불 상태');
  assert.match(lines[1], /,s1,'=R구역 1열 1번\(R석\),1,132000,0,판매,,,,$/);
  assert.match(lines[2], /,s2,.*,취소,.*,담당자 실수,132000,결제사 거절\(PEAKET 처리 중\)$/);
});

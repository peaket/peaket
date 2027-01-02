// J-T26·I-T53 예매자 명단 내려받기(SCR-027)와 정산서 이의 창(FR-062)을 실제로 눌러 본다: 사유 → 재인증 → 내보내기, 실패, 역할 거절, 회차 바꾸기.
// 브라우저 패스키 창은 이 시험의 대상이 아니라 서버가 바로 끝냈다고 답한다(member-role.test.mjs와 같다).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { flat, held, nameOf, ok, status, textOf } from '../../shared/lib/render.test.harness.mjs';
import { blocked, consoleServer, openConsole } from '../../shared/lib/render.test.console.mjs';

const [P, R1, R2] = ['a001', 'e001', 'e002'].map((x) => `0190f3a1-7c2e-7a00-8000-00000000${x}`);
const TITLE = '바다의 노래';
const eventOf = (eventId, startsAt) => ({
  eventId, version: 1, pending: false, openAt: '2026-12-01T11:00:00.000Z', lobbyMinutes: 30, entryOpensAt: null, startsAt, endsAt: startsAt, reentryAllowed: false, lobbyShuffle: true, openBatch: false,
  seatAssignment: 'PICK', perPersonLimit: 4, status: 'SCHEDULED', saleStatus: 'ENDED', soldPercent: null, entryClosedAt: null,
});
const DETAIL = {
  productionId: P, version: 1, title: TITLE, saleReview: 'APPROVED', hasApprovalHistory: true, saleApprovedAt: '2026-11-01T00:00:00.000Z', rejectionReason: null, suspensionReasonCode: null,
  events: [eventOf(R1, '2026-12-24T15:30:00.000Z'), eventOf(R2, '2026-12-26T05:00:00.000Z')],
};
const read = (id, path) => `GET /v1/partner/events/${id}/${path}`;
const REAUTH = 'POST /v1/partner/auth/reauthentications';
const EXPORT = (id) => `POST /v1/partner/events/${id}/attendee-exports`;
const DISPUTE = (id) => `POST /v1/partner/settlements/${id}/disputes`;
const roster = (id, seat) => ok({ items: [{ orderId: `ord-${id.slice(-4)}`, buyerNameMasked: '이*름', buyerPhoneMasked: '010-****-0000', eventId: id, seats: [{ seatLabel: seat, tier: 'R' }], ticketCount: 1 }], nextCursor: null, bookingCount: 1, ticketCount: 1, asOf: '2026-12-22T00:00:00.000Z' });
const statementOf = (n) => ({
  kind: 'EVENT', eventId: R1, statementId: `0190f3a1-7c2e-7b00-8000-00000000f00${n}`, pg: 'TOSS', pgStore: n === 1 ? 'STANDARD' : 'ESCROW', grossAmount: 100_000, refundAmount: 0, commissionAmount: 5_000, commissionVat: 500, offsetAmount: 0, payoutAmount: 94_500 + n,
  revision: 1, status: 'NOTIFIED', disputeDueAt: '2099-01-01T00:00:00.000Z', payoutDate: '2027-01-08', kycNotice: false,
});
const file = () => new Response('a,b', { headers: { 'content-type': 'text/csv', 'content-disposition': "attachment; filename*=UTF-8''roster.csv" } });

async function openScreen(t, routes = {}, options = {}) {
  const s = await openConsole(t, {
    ...options,
    pathname: `/events/${P}/settlement`, params: { id: P }, module: '_pages/settlement/ui/SettlementPage.tsx',
    server: consoleServer({
      [`GET /v1/partner/productions/${P}`]: ok(DETAIL),
      [read(R1, 'settlements')]: ok([statementOf(1), statementOf(2)]),
      [read(R2, 'settlements')]: ok([]),
      [`GET /v1/partner/productions/${P}/seatmap`]: ok({ version: 1, sections: [], priceTiers: [{ tierId: 'tier-r', name: 'R석', price: 110_000 }] }),
      [read(R1, 'attendees')]: roster(R1, '1열 11번'),
      [read(R2, 'attendees')]: roster(R2, '2열 22번'),
      [REAUTH]: ok({ next: 'DONE', reauthToken: 'reauth-for-test', factors: ['password', 'totp', 'passkey'], expiresInSeconds: 300 }),
      [EXPORT(R1)]: file, [EXPORT(R2)]: file, ...routes,
    }),
  });
  await s.until(() => s.all((n) => n.getAttribute('role') === 'tab').length > 0, '하위 탭');
  return s;
}
const calls = (s, route) => s.server.calls.filter((c) => `${c.method} ${c.path}` === route);
const byId = (s, id) => s.all((n) => n.getAttribute('id') === id)[0];
const dialog = (s) => s.all((n) => n.getAttribute('aria-modal') === 'true')[0] ?? null;
const inDialog = (s, name) => flat(dialog(s)).find((n) => n.tag === 'button' && nameOf(n) === name);
async function openRoster(t, routes) {
  const s = await openScreen(t, routes);
  await s.click(s.all((n) => n.getAttribute('role') === 'tab' && nameOf(n) === '예매자 명단')[0]);
  await s.until(() => s.text().includes('1열 11번'), '명단');
  return s;
}
const openExport = (s) => s.click(s.button('명단 내려받기'));
const go = (s) => s.click(inDialog(s, '명단 내려받기'));
async function fillExport(s) {
  await s.change(byId(s, 'dl-reason'), ' 현장 명단 대조 ');
  await s.change(byId(s, 'dl-pw'), 'test-password');
  await s.change(byId(s, 'dl-code'), '123 456');
}

test('J-T26 화면 ① 사유·비밀번호·코드가 모자라면 재인증도 내보내기도 보내지 않고 까닭을 보인다', async (t) => {
  const s = await openRoster(t);
  await openExport(s);
  await go(s);
  assert.match(textOf(dialog(s)), /다운로드 사유가 비어/);
  await s.change(byId(s, 'dl-reason'), '대조');
  await go(s);
  assert.match(textOf(dialog(s)), /비밀번호와 인증 앱 6자리 코드/);
  await s.change(byId(s, 'dl-pw'), 'test-password');
  await s.change(byId(s, 'dl-code'), '12345');
  await go(s);
  assert.match(textOf(dialog(s)), /비밀번호와 인증 앱 6자리 코드/);
  assert.deepEqual(s.server.writes(), []);
});

test('J-T26 화면 ② 고른 회차의 명단을 재인증 토큰과 다듬은 사유로 한 번 내려받고, 끝나면 비밀번호·코드를 치운다', async (t) => {
  const s = await openRoster(t);
  await s.change(byId(s, 'roster-round'), R2);
  await s.until(() => s.text().includes('2열 22번'), '고른 회차');
  await openExport(s);
  await fillExport(s);
  await s.check(flat(dialog(s)).filter((n) => n.getAttribute('type') === 'radio')[1]);
  const answer = held(file);
  s.server.routes[EXPORT(R2)] = answer;
  await go(s);
  await s.until(() => calls(s, EXPORT(R2)).length === 1, '내보내기');
  assert.ok(blocked(inDialog(s, '명단 내려받기')));
  await go(s);
  await s.key('Escape');
  assert.ok(dialog(s), '보내는 중에 Esc로 닫혔다');
  answer.release();
  await s.until(() => dialog(s) === null, '창이 닫힘');
  assert.deepEqual(calls(s, REAUTH).map((c) => JSON.parse(c.body)), [{ act: 'BOOKER_EXPORT', password: 'test-password', code: '123 456', withPasskey: true }]);
  assert.deepEqual(calls(s, EXPORT(R2)).map((c) => [c.headers['x-reauth-token'], JSON.parse(c.body)]), [['reauth-for-test', { reason: '현장 명단 대조', format: 'CSV' }]]);
  assert.equal(calls(s, EXPORT(R1)).length, 0);
  assert.deepEqual(s.downloads.map((d) => d.name), ['roster.csv']);
  assert.match(s.text(), /12\/26\(토\) 14:00 KST 회차의 명단을 내려받았습니다/);
  for (const secret of ['test-password', '123 456', 'reauth-for-test']) assert.equal(s.remembers(secret), false, secret);
});

test('J-T26 화면 ③ 재인증이 거절되면 내보내지 않고, 내보내기가 실패하면 창에 까닭이 남아 다시 할 수 있다', async (t) => {
  const s = await openRoster(t, { [REAUTH]: status(403, 'reauth-required') });
  await openExport(s);
  await fillExport(s);
  await go(s);
  await s.until(() => /다시 인증하지 않아/.test(textOf(dialog(s))), '재인증 거절');
  assert.equal(calls(s, EXPORT(R1)).length, 0);
  s.server.routes[REAUTH] = ok({ next: 'DONE', reauthToken: 'reauth-for-test', factors: ['password', 'totp', 'passkey'], expiresInSeconds: 300 });
  s.server.routes[EXPORT(R1)] = status(410, 'retention-ended');
  // 코드는 한 번만 쓰인다. 다른 재인증 창(정산 계좌·내 계정 보안)처럼 실패하면 비밀번호와 코드를 치우고 다시 받는다
  assert.deepEqual([byId(s, 'dl-pw').value, byId(s, 'dl-code').value], ['', '']);
  await fillExport(s);
  await go(s);
  await s.until(() => /1개월이 지나 명단을 내려받을 수 없/.test(textOf(dialog(s))), '보유 기간 끝');
  assert.equal(byId(s, 'dl-reason').value, ' 현장 명단 대조 ');
  assert.ok(!blocked(inDialog(s, '명단 내려받기')));
  assert.deepEqual(s.downloads, []);
});

test('J-T26 화면 ④ 내보내기가 역할 거절이면 명단과 창이 사라지고 잠금 글만 남는다', async (t) => {
  const s = await openRoster(t, { [EXPORT(R1)]: status(403) });
  await openExport(s);
  await fillExport(s);
  await go(s);
  await s.until(() => s.text().includes('예매자 명단은 파트너 관리자만 볼 수 있습니다'), '잠금 글');
  assert.equal(dialog(s), null);
  assert.ok(!s.text().includes('1열 11번'));
  assert.equal(s.remembers('test-password'), false);
});

test('J-T26 화면 ⑥ 창을 닫으면 비밀번호·코드와 오류를 치우고, 적던 사유와 형식은 남긴다', async (t) => {
  const s = await openRoster(t);
  await openExport(s);
  await fillExport(s);
  await s.change(byId(s, 'dl-code'), '12');
  await s.check(flat(dialog(s)).filter((n) => n.getAttribute('type') === 'radio')[1]);
  await go(s);
  await s.click(s.button('닫기'));
  assert.equal(s.remembers('test-password'), false);
  await openExport(s);
  assert.deepEqual(['dl-reason', 'dl-pw', 'dl-code'].map((id) => byId(s, id).value), [' 현장 명단 대조 ', '', '']);
  assert.equal(flat(dialog(s)).filter((n) => n.getAttribute('type') === 'radio')[1].props.checked, true);
  assert.equal(flat(dialog(s)).filter((n) => n.getAttribute('role') === 'alert').length, 0);
});

test('J-T26 화면 ⑦ 내려받는 동안에는 창을 닫을 수 없고, 내려받았다는 글은 그 회차에만 보인다', async (t) => {
  const answer = held(file);
  const s = await openRoster(t, { [EXPORT(R1)]: answer });
  await openExport(s);
  await fillExport(s);
  await go(s);
  assert.ok(blocked(s.button('닫기')));
  await s.click(s.button('닫기'));
  assert.ok(dialog(s));
  answer.release();
  await s.until(() => dialog(s) === null, '끝');
  assert.match(s.text(), /12\/25\(금\) 00:30 KST 회차의 명단을 내려받았습니다/);
  await s.change(byId(s, 'roster-round'), R2);
  assert.ok(!s.text().includes('내려받았습니다'));
});

test('J-T26 화면 ⑤ 회차를 바꾸면 앞 회차의 늦은 명단이 섞이지 않는다', async (t) => {
  const s = await openRoster(t);
  const late = held(roster(R2, '2열 22번'));
  s.server.routes[read(R2, 'attendees')] = late;
  await s.change(byId(s, 'roster-round'), R2);
  assert.ok(!s.text().includes('1열 11번'), '앞 회차의 명단이 남았다');
  await s.change(byId(s, 'roster-round'), R1);
  await s.until(() => s.text().includes('1열 11번'), '돌아온 회차');
  late.release();
  await s.settle();
  assert.ok(!s.text().includes('2열 22번'));
});

const disputeButtons = (s) => s.buttons('이의 제기');
const radios = (s) => flat(dialog(s)).filter((n) => n.getAttribute('type') === 'radio');
async function openStatements(t, routes) {
  const s = await openScreen(t, routes);
  await s.until(() => disputeButtons(s).length > 0, '정산서');
  return s;
}

test('FR-062 화면 ① 이의 기간이 끝난 409는 창에 까닭을 보이고, 닫고 다른 정산서를 열면 고른 사유와 오류가 없다', async (t) => {
  const s = await openStatements(t, { [DISPUTE(statementOf(1).statementId)]: status(409, 'settlement-dispute-window-closed'), [DISPUTE(statementOf(2).statementId)]: status(204) });
  await s.click(disputeButtons(s)[0]);
  await s.check(radios(s)[4]);
  await s.click(s.button('이의 제기하기'));
  assert.match(textOf(dialog(s)), /설명을 적어야/);
  assert.deepEqual(s.server.writes(), []);
  await s.change(byId(s, 'sd-detail'), ' 금액이 다릅니다 ');
  await s.click(s.button('이의 제기하기'));
  await s.until(() => /이의 기간이 끝났습니다/.test(textOf(dialog(s))), '409');
  assert.deepEqual(calls(s, DISPUTE(statementOf(1).statementId)).map((c) => JSON.parse(c.body)), [{ reasonCode: 'OTHER', detail: '금액이 다릅니다' }]);
  await s.click(s.button('닫기'));
  await s.click(disputeButtons(s)[1]);
  assert.match(textOf(dialog(s)), /94,502/);
  assert.ok(radios(s).every((n) => !n.props.checked));
  assert.equal(byId(s, 'sd-detail').value, '');
  assert.equal(flat(dialog(s)).filter((n) => n.getAttribute('role') === 'alert').length, 0);
  await s.check(radios(s)[0]);
  const reads = calls(s, read(R1, 'settlements')).length;
  await s.click(s.button('이의 제기하기'));
  await s.until(() => dialog(s) === null, '접수');
  await s.until(() => calls(s, read(R1, 'settlements')).length === reads + 1, '정산서 다시 읽기');
  assert.match(s.text(), /이의를 접수했습니다/);
});

test('FR-062 화면 ② 이의가 역할 거절이면 창을 닫고 까닭을 알리며 버튼을 끈다', async (t) => {
  const s = await openStatements(t, { [DISPUTE(statementOf(1).statementId)]: status(403) });
  await s.click(disputeButtons(s)[0]);
  await s.check(radios(s)[0]);
  await s.click(s.button('이의 제기하기'));
  await s.until(() => dialog(s) === null, '창이 닫힘');
  assert.match(s.alerts(), /파트너 관리자만/);
  assert.ok(disputeButtons(s).every(blocked));
});

test('FR-062 화면 ③ 이의를 보내는 동안에는 창을 닫을 수 없고 한 번만 가며, 접수했다는 글은 그 회차에만 보인다', async (t) => {
  const answer = held(status(204));
  const s = await openStatements(t, { [DISPUTE(statementOf(1).statementId)]: answer });
  await s.click(disputeButtons(s)[0]);
  await s.check(radios(s)[0]);
  await s.click(s.button('이의 제기하기'));
  await s.click(s.button('이의 제기하기'));
  assert.ok(blocked(s.button('닫기')));
  await s.click(s.button('닫기'));
  assert.ok(dialog(s));
  answer.release();
  await s.until(() => dialog(s) === null, '접수');
  assert.equal(calls(s, DISPUTE(statementOf(1).statementId)).length, 1);
  assert.match(s.text(), /이의를 접수했습니다/);
  await s.change(byId(s, 'st-live-round'), R2);
  assert.ok(!s.text().includes('이의를 접수했습니다'));
});

test('SCR-027-roster-phone 휴대폰에서는 예매자 명단과 다운로드 이력을 아예 읽지 않고 큰 화면에서 보라고 한다', async (t) => {
  const s = await openScreen(t, {}, { width: 390 });
  const tab = (name) => s.click(s.all((n) => n.getAttribute('role') === 'tab' && nameOf(n) === name)[0]);
  await tab('예매자 명단');
  await s.until(() => s.text().includes('예매자 명단 보기와 내려받기는 태블릿이나 데스크톱에서 합니다'), '큰 화면 안내');
  await tab('다운로드 이력');
  await s.until(() => s.text().includes('다운로드 이력 보기는 태블릿이나 데스크톱에서 합니다'), '큰 화면 안내');
  assert.deepEqual([calls(s, read(R1, 'attendees')).length, calls(s, `GET /v1/partner/events/${R1}/attendee-exports`).length], [0, 0]);
});

test('SCR-027-roster-filter ② 등급을 골라 찾으면 그 등급의 ID로 묻고, 예매번호를 일부만 적으면 묻지 않는다', async (t) => {
  const s = await openRoster(t);
  const asked = () => calls(s, read(R1, 'attendees')).length;
  await s.until(() => s.text().includes('R석'), '등급 목록');
  const before = asked();
  await s.change(byId(s, 'roster-order'), '0190f3a1');
  await s.click(s.button('찾기'));
  await s.until(() => s.text().includes('예매번호를 빠짐없이 붙여 넣어 주세요'), '예매번호 안내');
  assert.equal(asked(), before);
  await s.change(byId(s, 'roster-order'), '');
  await s.change(byId(s, 'roster-tier'), 'tier-r');
  await s.click(s.button('찾기'));
  await s.until(() => asked() > before, '다시 읽기');
  assert.equal(new URLSearchParams(calls(s, read(R1, 'attendees')).at(-1).query).get('tier'), 'tier-r');
});

test('J-T26-progress ③ 명단을 받는 동안 받은 비율을 보이고, 다 받으면 사라진다', async (t) => {
  let more;
  const body = new ReadableStream({ start(c) { c.enqueue(new Uint8Array(1)); more = () => (c.enqueue(new Uint8Array(3)), c.close()); } });
  const s = await openRoster(t, { [EXPORT(R1)]: () => new Response(body, { headers: { 'content-type': 'application/pdf', 'content-length': '4' } }) });
  const bar = () => s.all((n) => n.getAttribute('role') === 'progressbar' && n.getAttribute('aria-label') === '명단을 내려받는 중입니다')[0];
  await openExport(s);
  assert.equal(bar(), undefined);
  await fillExport(s);
  await go(s);
  await s.until(() => bar()?.getAttribute('aria-valuenow') === '25', '받은 비율');
  more();
  await s.until(() => bar() === undefined, '끝');
});

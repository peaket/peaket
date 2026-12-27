// 판매 승인 요청 화면의 입력과 전송을 눌러 본다(SCR-021 5단계, S-T41 ⑫, LCH-080): 보낸 본문, 결과 알림과 초점, 다시 읽은 뒤의 칸.
// 확인 창의 여닫기와 거절의 까닭은 sale-review-screen.test.mjs가 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { done, flat, nameOf, offline, ok, status, textOf } from '../../../shared/lib/render.test.harness.mjs';
import { consoleServer, openConsole } from '../../../shared/lib/render.test.console.mjs';

const ID = '3f0c5a52-7b1e-4c39-9d57-0a6f1f3f2b11';
const PATH = `/v1/partner/productions/${ID}/sale-review`;
const [READ, SEND, CANCEL] = ['GET', 'POST', 'DELETE'].map((method) => `${method} ${PATH}`);
const SELLER = { legalName: '해오름컴퍼니', representative: '한하늘', address: '서울 마포구', phone: '02-000-0000', email: 'help@haeoreum.example', businessRegNo: '000-00-00000' };
const reviewOf = (o = {}) => ({
  title: '겨울 연주회', saleReview: 'REJECTED', rejectionReason: '연락처 확인 필요', hasApprovalHistory: true, submittedAt: '2026-12-20T00:00:00Z',
  seller: { ...SELLER, mailOrderReportNo: '제2026-서울마포-0000호', exemptionBasis: null },
  events: [{ eventId: ID, openAt: '2099-12-10T11:00:00.000Z', startsAt: '2099-12-24T10:00:00.000Z', scale: 'SMALL' }], ...o,
});
const byId = (s, id) => s.all((n) => n.id === id)[0];
const dialogs = (s) => s.all((n) => n.getAttribute('aria-modal') === 'true');
const reads = (s) => s.server.count('GET', PATH);

/** 화면을 연다. db.review가 서버의 현황이고 읽을 때마다 그것을 준다 */
async function openReview(t, { review, routes = () => ({}) } = {}) {
  const db = { review: reviewOf(review), read: null };
  const read = (req) => (db.read ?? ok(db.review))(req);
  const s = await openConsole(t, { pathname: `/events/${ID}/sale-review`, params: { id: ID }, module: '_pages/event-wizard/index.ts', pick: (m) => m.SaleReviewPage, server: consoleServer({ [READ]: read, ...routes(db) }) });
  await s.until(() => s.buttons('판매 승인 요청').length === 1 && s.server.count('GET', '/v1/partner/auth/sessions/me') === 1, '요청 버튼과 내 세션');
  await s.settle();
  // 이 실행부의 문서는 id로 요소를 찾지 못한다. 화면은 첫 오류 칸으로 초점을 옮길 때만 쓴다
  globalThis.document.getElementById = (id) => byId(s, id) ?? null;
  return Object.assign(s, { db });
}
async function fill(s) {
  for (const [id, value] of Object.entries({ 'f-payout-bankCode': '020', 'f-payout-accountNumber': ' 110-02-003000 ', 'f-payout-holderName': '한하늘', 'f-wheelchair-confirmed': true })) await s.change(byId(s, id), value);
}
/** 화면 아래의 버튼을 누르고, 연 확인 창에서 보낸다 */
async function send(s, open = '판매 승인 요청', confirm = '판매 승인 요청 보내기') {
  await s.click(s.buttons(open).find((b) => !b.closest('[aria-modal]')));
  await s.click(dialogs(s).flatMap(flat).find((n) => n.tag === 'button' && nameOf(n) === confirm));
}
const sentBodies = (s) => s.server.calls.filter((c) => c.method === 'POST' && c.path === PATH).map((c) => JSON.parse(c.body));

test('SCR-021 5단계 ① S-T41 ⑫ 요청하면 보이던 값을 다듬어 보내고, 알림으로 초점이 가며, 새로 읽은 승인 대기 상태를 보인다', async (t) => {
  const s = await openReview(t, { routes: (db) => ({ [SEND]: () => ((db.review = reviewOf({ saleReview: 'SUBMITTED', rejectionReason: null })), done(202, { status: 'SUBMITTED' })()) }) });
  await fill(s);
  await s.change(byId(s, 'f-seller-phone'), '02-111-2222');
  await s.change(byId(s, 'sr-report-EXEMPTION'), true);
  await s.change(byId(s, 'f-report-value'), '간이과세자');
  await s.change(byId(s, 'f-wheelchair-shortfallReason'), 'RECOMMENDED_FACILITY');
  const before = reads(s);
  await send(s);
  assert.deepEqual(sentBodies(s), [
    {
      seller: { ...SELLER, phone: '02-111-2222', exemptionBasis: '간이과세자' },
      payoutAccount: { bankCode: '020', accountNumber: '110-02-003000', holderName: '한하늘' },
      accessibleSeating: { confirmed: true, shortfallReason: 'RECOMMENDED_FACILITY' },
    },
  ]);
  await s.until(() => s.focused()?.getAttribute('role') === 'status', '결과 알림으로 옮긴 초점');
  assert.match(textOf(s.focused()), /판매 승인을 요청했습니다/);
  assert.ok(reads(s) > before);
  assert.match(s.text(), /재승인 대기/);
  assert.equal(byId(s, 'f-seller-legalName'), undefined, '승인을 기다리는 동안에는 칸이 없다');
  assert.equal(s.remembers('110-02-003000'), false, '보낸 계좌번호가 화면에 남았다');
});

test('SCR-021 5단계 ② S-T41 ⑫ 답을 받지 못하거나 서버가 실패하면 적은 값이 남고, 다시 보내면 같은 내용이 간다', async (t) => {
  for (const [name, answer] of [['연결 끊김', offline], ['500', status(500)]]) {
    await t.test(name, async (t2) => {
      const s = await openReview(t2, { routes: () => ({ [SEND]: answer }) });
      await fill(s);
      const before = reads(s);
      await send(s);
      await s.until(() => s.focused()?.getAttribute('role') === 'alert', '까닭 알림');
      assert.equal(byId(s, 'f-payout-bankCode').value, '020');
      assert.equal(reads(s), before, '현황을 다시 읽어 적은 값을 버렸다');
      await send(s);
      const [first, second, ...rest] = sentBodies(s);
      assert.deepEqual([second, rest], [first, []]);
    });
  }
});

test('SCR-021 5단계 ③ S-T41 ⑫ 지금 상태에서 할 수 없다는 답(409)이면 현황을 다시 읽고, 까닭은 남고 적은 값은 버린다', async (t) => {
  const s = await openReview(t, { routes: (db) => ({ [SEND]: () => ((db.review = reviewOf({ rejectionReason: '새 사유' })), status(409, 'sale-review-conflict')()) }) });
  await fill(s);
  await send(s);
  await s.until(() => /새 사유/.test(s.text()), '새 현황');
  assert.match(s.alerts(), /지금 상태에서는 할 수 없습니다/);
  assert.equal(byId(s, 'f-payout-bankCode').value, '');
});

test('SCR-021 5단계 ④ S-T41 ⑫ 빈 칸이 있으면 창을 열지 않고 고칠 칸을 모아 알리며 첫 칸으로 초점을 옮긴다', async (t) => {
  const s = await openReview(t);
  await s.change(byId(s, 'f-seller-email'), 'help');
  await s.click(s.button('판매 승인 요청'));
  assert.deepEqual([dialogs(s).length, s.server.writes()], [0, []]);
  assert.match(s.alerts(), /고칠 항목 5건/);
  const invalid = s.all((n) => n.getAttribute('aria-invalid') === 'true').map((n) => n.id);
  assert.deepEqual(invalid, ['f-seller-email', 'f-payout-bankCode', 'f-payout-accountNumber', 'f-payout-holderName', 'f-wheelchair-confirmed']);
  assert.equal(s.focused().id, 'f-seller-email');
  const links = s.all((n) => n.tag === 'a' && n.closest('[aria-labelledby="sr-err"]')).map((n) => n.getAttribute('href'));
  assert.deepEqual(links, invalid.map((id) => `#${id}`));
});

test('SCR-021 5단계 ⑤ S-T41 ⑫ 요청은 됐는데 현황을 다시 읽지 못하면, 읽지 못했다는 화면에도 요청의 결과가 남는다', async (t) => {
  const s = await openReview(t, { routes: (db) => ({ [SEND]: () => ((db.read = status(403)), done(202, { status: 'SUBMITTED' })()) }) });
  await fill(s);
  await send(s);
  await s.until(() => /판매 승인 현황을 불러오지 못했습니다/.test(s.text()), '읽지 못했다는 화면');
  assert.match(s.text(), /판매 승인을 요청했습니다/);
  s.db.read = null;
  s.db.review = reviewOf({ saleReview: 'SUBMITTED', rejectionReason: null });
  await s.click(s.button('다시 시도'));
  await s.until(() => /재승인 대기/.test(s.text()), '다시 읽은 현황');
  assert.match(s.text(), /판매 승인을 요청했습니다/);
});

test('SCR-021 5단계 ⑥ S-T41 ⑫ 변경을 취소하면 본문 없이 보내고 마지막 승인 상태를 보인다', async (t) => {
  const s = await openReview(t, { routes: (db) => ({ [CANCEL]: () => ((db.review = reviewOf({ saleReview: 'APPROVED', rejectionReason: null })), status(204)()) }) });
  await send(s, '변경 취소', '변경 취소');
  await s.until(() => /변경 요청을 취소했습니다/.test(s.text()) && /판매 승인이 끝났습니다/.test(s.text()), '승인 상태');
  assert.deepEqual(s.server.writes(), [CANCEL]);
  assert.equal(s.server.calls.find((c) => c.method === 'DELETE').body, undefined);
});

test('SCR-021 5단계 ⑦ ADR-0554 게이트가 빠진 구역은 열 개까지 줄로 보이고 나머지는 수로 알린다', async (t) => {
  const gap = (i) => ({ name: `${i}구역`, missingSeats: 2, totalSeats: 2, seats: ['A1', 'A2'] });
  const s = await openReview(t, { review: { gateZoneGaps: Array.from({ length: 12 }, (_, i) => gap(i + 1)) } });
  assert.match(s.text(), /10구역: 구역의 입장 게이트가 비었습니다\(2석\)/);
  assert.doesNotMatch(s.text(), /11구역/);
  assert.match(s.text(), /외 2개 구역/);
});

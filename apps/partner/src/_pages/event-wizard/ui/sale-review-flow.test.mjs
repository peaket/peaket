// 판매 승인 요청 화면의 입력과 전송을 눌러 본다(SCR-021 5단계, S-T41 ⑫, LCH-080): 보낸 본문, 결과 알림과 초점, 다시 읽은 뒤의 칸.
// 확인 창의 여닫기와 거절의 까닭은 sale-review-screen.test.mjs가 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { done, flat, isOff, nameOf, offline, ok, status, textOf } from '../../../shared/lib/render.test.harness.mjs';
import { consoleServer, MEMBER, openConsole, SESSION } from '../../../shared/lib/render.test.console.mjs';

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

for (const [n, name, answer] of [['②-1', '연결이 끊기면', offline], ['②-2', '서버가 답하지 못하면(500)', status(500)]]) {
  test(`SCR-021 5단계 ${n} S-T41 ⑫ ${name} 이미 접수됐을 수 있다고 알리고 현황을 다시 읽으며, 아직 고칠 수 있으면 계좌까지 적은 값이 남는다`, async (t) => {
    const s = await openReview(t, { routes: () => ({ [SEND]: answer }) });
    await fill(s);
    const before = reads(s);
    await send(s);
    await s.until(() => reads(s) > before && s.focused()?.getAttribute('role') === 'alert', '까닭 알림과 다시 읽기');
    assert.match(textOf(s.focused()), /이미 접수됐을 수 있습니다/);
    assert.deepEqual(['f-payout-bankCode', 'f-payout-accountNumber'].map((id) => byId(s, id).value), ['020', ' 110-02-003000 ']);
    const reread = reads(s);
    await send(s);
    // 저절로 다시 보내는 것까지 끝난 뒤 센다
    await s.until(() => reads(s) > reread, '다시 보낸 뒤의 읽기');
    const bodies = sentBodies(s);
    assert.ok(bodies.length >= 2);
    assert.equal(new Set(bodies.map((b) => JSON.stringify(b))).size, 1);
    assert.equal(new Set(s.server.calls.filter((c) => c.method === 'POST' && c.path === PATH).map((c) => c.headers['idempotency-key'])).size, 1, '다시 보낼 때 새 키를 썼다(ADR-0616)');
  });
}

test('SCR-021 5단계 ⑧ S-T41 ⑫ 답은 잃었지만 요청이 접수됐으면, 다시 읽은 승인 대기 상태가 읽기 전용으로 보이고 계좌번호가 남지 않는다', async (t) => {
  const s = await openReview(t, { routes: (db) => ({ [SEND]: () => ((db.review = reviewOf({ saleReview: 'SUBMITTED', rejectionReason: null })), offline()) }) });
  await fill(s);
  await send(s);
  await s.until(() => /재승인 대기/.test(s.text()), '승인 대기');
  assert.match(s.alerts(), /이미 접수됐을 수 있습니다/);
  assert.equal(byId(s, 'f-seller-legalName'), undefined);
  assert.equal(s.remembers('110-02-003000'), false);
});

test('SCR-021 5단계 ⑨ S-T41 ⑫ 답을 잃은 뒤 현황도 읽지 못했으면, [다시 시도]로 읽은 뒤에도 적은 값이 남는다', async (t) => {
  const s = await openReview(t, { routes: (db) => ({ [SEND]: () => ((db.read = status(403)), offline()) }) });
  await fill(s);
  await send(s);
  await s.until(() => /현황을 불러오지 못했습니다/.test(s.text()), '읽지 못했다는 화면');
  assert.match(s.text(), /이미 접수됐을 수 있습니다/);
  s.db.read = null;
  await s.click(s.button('다시 시도'));
  await s.until(() => byId(s, 'f-payout-bankCode') !== undefined, '다시 읽은 폼');
  assert.equal(byId(s, 'f-payout-bankCode').value, '020');
});

test('SCR-021 5단계 ⑩ S-T41 ⑫ 변경 취소의 답을 잃어도 이미 됐을 수 있다고 알리고 다시 읽은 상태를 보인다', async (t) => {
  const s = await openReview(t, { routes: (db) => ({ [CANCEL]: () => ((db.review = reviewOf({ saleReview: 'APPROVED', rejectionReason: null })), offline()) }) });
  await send(s, '변경 취소', '변경 취소');
  await s.until(() => /판매 승인이 끝났습니다/.test(s.text()), '승인 상태');
  assert.match(s.alerts(), /이미 취소됐을 수 있습니다/);
});

test('SCR-021 5단계 ③ S-T41 ⑫ 지금 상태에서 할 수 없다는 답(409)이면 현황을 다시 읽고, 까닭은 남고 적은 값은 버린다', async (t) => {
  const s = await openReview(t, { routes: (db) => ({ [SEND]: () => ((db.review = reviewOf({ rejectionReason: '새 사유' })), status(409, 'sale-review-conflict')()) }) });
  await fill(s);
  await send(s);
  await s.until(() => /새 사유/.test(s.text()), '새 현황');
  assert.match(s.alerts(), /지금 상태에서는 할 수 없습니다/);
  assert.equal(byId(s, 'f-payout-bankCode').value, '');
});

for (const [n, type, words] of [
  ['⑰', 'sale-review-already-submitted', /이번에 보낸 내용은 반영되지 않았습니다/],
  ['⑱', 'idempotent-result-superseded', /이미 접수됐고 그 뒤 심사 상태가 바뀌었습니다/],
]) {
  test(`SCR-021 5단계 ${n} ADR-0616 서버가 ${type}로 답하면 무엇이 된 것인지 알리고 현황을 다시 읽는다`, async (t) => {
    const s = await openReview(t, { routes: (db) => ({ [SEND]: () => ((db.review = reviewOf({ saleReview: 'SUBMITTED', rejectionReason: null })), status(409, type)()) }) });
    await fill(s);
    await send(s);
    await s.until(() => /재승인 대기/.test(s.text()), '승인 대기');
    assert.match(s.alerts(), words);
    assert.equal(s.remembers('110-02-003000'), false);
  });
}

test('SCR-021 5단계 ⑲ J-T54 ⑦ 저장된 판매자 정보와 다르게 적으면 검토로 갈 항목을 보내기 전에 알리고, 되돌리면 거둔다', async (t) => {
  const s = await openReview(t);
  const notice = () => /저장된 판매자 정보와 다른 항목: ([^.]*)\./.exec(s.text())?.[1];
  assert.equal(notice(), undefined);
  await s.change(byId(s, 'f-seller-businessRegNo'), '0000000000');
  assert.equal(notice(), undefined, '하이픈만 다른 번호');
  await s.change(byId(s, 'f-seller-businessRegNo'), '111-22-33333');
  await s.change(byId(s, 'f-seller-legalName'), '새오름컴퍼니');
  assert.equal(notice(), '상호 · 사업자등록번호');
  await s.change(byId(s, 'f-seller-businessRegNo'), SELLER.businessRegNo);
  await s.change(byId(s, 'f-seller-legalName'), SELLER.legalName);
  assert.equal(notice(), undefined);
});

test('SCR-021 5단계 ⑳ J-T54 ⑦ 비어 있던 판매자 정보를 채우는 것은 검토한다고 알리지 않는다', async (t) => {
  const s = await openReview(t, { review: { seller: { ...SELLER, representative: null, mailOrderReportNo: null, exemptionBasis: null } } });
  await s.change(byId(s, 'f-seller-representative'), '한하늘');
  await s.change(byId(s, 'f-report-value'), '제2026-서울마포-0000호');
  assert.doesNotMatch(s.text(), /저장된 판매자 정보와 다른 항목/);
});

test('SCR-021 5단계 ㉑ J-T54 ⑦ 다른 변경 요청이 검토 중이라 거절되면(409) 까닭을 알리고 적은 값을 둔다', async (t) => {
  const s = await openReview(t, { routes: () => ({ [SEND]: status(409, 'seller-change-pending') }) });
  await fill(s);
  await s.change(byId(s, 'f-seller-legalName'), '새오름컴퍼니');
  await send(s);
  await s.until(() => /이미 검토 중/.test(s.alerts()), '거절 알림');
  assert.equal(byId(s, 'f-seller-legalName').value, '새오름컴퍼니');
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

for (const [n, open, confirm, route] of [['⑪-1', '판매 승인 요청', '판매 승인 요청 보내기', SEND], ['⑪-2', '변경 취소', '변경 취소', CANCEL]]) {
  test(`SCR-021 5단계 ${n} S-T41 ⑫ 확인 창의 [${confirm}]을 같은 틱에 두 번 눌러도 한 번만 간다`, async (t) => {
    const s = await openReview(t, { routes: () => ({ [route]: status(204) }) });
    await fill(s);
    await s.click(s.buttons(open).find((b) => !b.closest('[aria-modal]')));
    const { onClick } = dialogs(s).flatMap(flat).find((n2) => n2.tag === 'button' && nameOf(n2) === confirm).props;
    onClick();
    onClick();
    await s.settle();
    assert.deepEqual(s.server.writes(), [route]);
  });
}

test('SCR-021 5단계 ⑫ d5 §6.4 재승인 대기에서도 변경을 취소할 수 있고, 처음 승인을 기다리는 공연에는 그 버튼이 없다', async (t) => {
  const waiting = async (t2, hasApprovalHistory) => {
    const db = { review: reviewOf({ saleReview: 'SUBMITTED', rejectionReason: null, hasApprovalHistory }) };
    const cancel = () => ((db.review = reviewOf({ saleReview: 'APPROVED', rejectionReason: null })), status(204)());
    const s = await openConsole(t2, { pathname: `/events/${ID}/sale-review`, params: { id: ID }, module: '_pages/event-wizard/index.ts', pick: (m) => m.SaleReviewPage, server: consoleServer({ [READ]: () => ok(db.review)(), [CANCEL]: cancel }) });
    await s.until(() => /확인하고 있습니다/.test(s.text()), '승인 대기');
    return s;
  };
  await t.test('재승인 대기', async (t2) => {
    const s = await waiting(t2, true);
    await send(s, '변경 취소', '변경 취소');
    await s.until(() => /판매 승인이 끝났습니다/.test(s.text()), '승인 상태');
    assert.deepEqual(s.server.writes(), [CANCEL]);
  });
  await t.test('승인 대기', async (t2) => assert.equal((await waiting(t2, false)).buttons('변경 취소').length, 0));
});

test('SCR-021 5단계 ⑬ [ASVS v5.0.0-8.2.2] 실무자에게는 재승인 대기의 [변경 취소]가 까닭과 함께 꺼져 있다', async (t) => {
  const review = reviewOf({ saleReview: 'SUBMITTED', rejectionReason: null });
  const s = await openConsole(t, { pathname: `/events/${ID}/sale-review`, params: { id: ID }, module: '_pages/event-wizard/index.ts', pick: (m) => m.SaleReviewPage, server: consoleServer({ [READ]: ok(review), [SESSION]: ok(MEMBER) }) });
  await s.until(() => s.buttons('변경 취소').length === 1 && isOff(s.button('변경 취소')), '꺼진 버튼');
  assert.match(s.described(s.button('변경 취소')), /파트너 관리자만/);
  await s.click(s.button('변경 취소'));
  assert.equal(dialogs(s).length, 0);
});

test('SCR-021 5단계 ⑭ FR-023 기타의 이유를 적다가 다른 이유로 바꾸면, 보이지 않는 글은 보내지 않는다', async (t) => {
  const s = await openReview(t, { routes: () => ({ [SEND]: done(202, { status: 'SUBMITTED' }) }) });
  await fill(s);
  await s.change(byId(s, 'f-wheelchair-shortfallReason'), 'OTHER');
  await s.change(byId(s, 'f-wheelchair-note'), '적다 만 이유');
  await s.change(byId(s, 'f-wheelchair-shortfallReason'), 'RELAXED_STANDARD');
  await send(s);
  assert.deepEqual(sentBodies(s)[0].accessibleSeating, { confirmed: true, shortfallReason: 'RELAXED_STANDARD' });
});

test('SCR-021 5단계 ⑮ [새로 고침]이 되면 적던 값과 오류 표시를 함께 버리고, 실패하면 둘 다 남긴다', async (t) => {
  const wrong = (s) => s.all((n) => n.getAttribute('aria-invalid') === 'true').length;
  const typed = async (t2) => {
    const s = await openReview(t2);
    await s.change(byId(s, 'f-seller-email'), 'help');
    await s.click(s.button('판매 승인 요청'));
    assert.equal(wrong(s), 5);
    return s;
  };
  await t.test('성공', async (t2) => {
    const s = await typed(t2);
    await s.click(s.button('새로 고침'));
    assert.deepEqual([byId(s, 'f-seller-email').value, wrong(s)], ['help@haeoreum.example', 0]);
    assert.doesNotMatch(s.alerts(), /고칠 항목/);
  });
  await t.test('실패', async (t2) => {
    const s = await typed(t2);
    s.db.read = status(403);
    await s.click(s.button('새로 고침'));
    s.db.read = null;
    await s.click(s.button('다시 시도'));
    assert.deepEqual([byId(s, 'f-seller-email').value, wrong(s)], ['help', 5]);
  });
});

test('SCR-021 5단계 ⑯ F-07-7 예금주가 판매자와 달라 거절되면(422) 무엇이 틀렸는지 알린다', async (t) => {
  const s = await openReview(t, { routes: () => ({ [SEND]: status(422, 'payout-account-holder-mismatch') }) });
  await fill(s);
  await send(s);
  await s.until(() => s.focused()?.getAttribute('role') === 'alert', '까닭 알림');
  assert.match(textOf(s.focused()), /예금주가 판매자 상호나 대표자와/);
  assert.equal(byId(s, 'f-payout-holderName').value, '한하늘');
});

for (const [n, code, type, words] of [
  ['⑰-1', 502, 'payout-agency-update-failed', /결제사에 정산 계좌를 등록하지 못해/],
  ['⑰-2', 503, 'payout-holder-lookup-unavailable', /예금주를 확인할 수 없어/],
  ['⑰-3', 503, 'payout-gateway-unavailable', /지급대행 등록을 할 수 없어/],
]) {
  test(`SCR-021 5단계 ${n} J-T42 서버가 접수하지 않았다고 이름으로 알려 준 실패(${code} ${type})는 접수됐을 수 있다고 하지 않고 적은 값을 남긴다`, async (t) => {
    const s = await openReview(t, { routes: () => ({ [SEND]: status(code, type) }) });
    await fill(s);
    await send(s);
    await s.until(() => words.test(s.alerts()), '까닭');
    assert.doesNotMatch(s.alerts(), /접수됐을 수 있습니다/);
    assert.equal(byId(s, 'f-payout-bankCode').value, '020');
  });
}

const ACCOUNT = 'GET /v1/partner/payout-account';
const registered = ok({ bankCode: '88', payoutAccountLast4: '8901', holderVerified: true, holdUntil: null, agencySyncPending: false, version: 3 });

test('SCR-021 5단계 ㉒ ADR-0673 등록한 정산 계좌가 있으면 계좌를 묻지도 보내지도 않고, 바꾸는 화면을 알린다', async (t) => {
  const s = await openReview(t, { routes: () => ({ [ACCOUNT]: registered, [SEND]: done(202, { status: 'SUBMITTED' }) }) });
  assert.equal(byId(s, 'f-payout-accountNumber'), undefined);
  assert.match(s.text(), /신한은행 .*8901/);
  assert.equal(s.all((n) => n.tag === 'a' && textOf(n).includes('정산 계좌 화면'))[0]?.getAttribute('href'), '/settings/payout');
  await s.change(byId(s, 'f-wheelchair-confirmed'), true);
  await send(s);
  assert.deepEqual(sentBodies(s).map((b) => Object.keys(b).sort()), [['accessibleSeating', 'seller']]);
});

test('SCR-021 5단계 ㉓ ADR-0673 결제사 등록이 덜 끝나 계좌를 달라고 하면(422) 칸을 열고, 적은 계좌를 보낸다', async (t) => {
  const answers = [status(422, 'payout-account-required'), done(202, { status: 'SUBMITTED' })];
  const s = await openReview(t, { routes: () => ({ [ACCOUNT]: registered, [SEND]: (req) => answers.shift()(req) }) });
  await s.change(byId(s, 'f-wheelchair-confirmed'), true);
  await send(s);
  await s.until(() => byId(s, 'f-payout-accountNumber') !== undefined, '계좌 칸');
  assert.match(s.alerts(), /같은 계좌를 적어 주세요/);
  await fill(s);
  await send(s);
  assert.equal(sentBodies(s).at(-1).payoutAccount.accountNumber, '110-02-003000');
});

test('SCR-021 5단계 ㉔ ADR-0673 요청하기 전에 지금 계약의 중개수수료율을 보이고, 모르면 그 칸을 그리지 않는다', async (t) => {
  await t.test('계약이 있음', async (t2) => assert.match((await openReview(t2, { review: { commissionRateBp: 875 } })).text(), /중개수수료율.*8\.75%/));
  await t.test('계약이 없음', async (t2) => assert.doesNotMatch((await openReview(t2, { review: { commissionRateBp: null } })).text(), /중개수수료율/));
});

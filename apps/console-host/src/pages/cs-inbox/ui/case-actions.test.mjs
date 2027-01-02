// SCR-045 건마다 다른 처리를 눌러 본다: 취소 뒤 입장 판정, 정산 이의, 지급·대사·KYC 처리 메모, 신고된 후기, 휴대폰의 보기만(d5 §7.6·§3.9).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { done, freshQueryClient, offline, ok, open, serverOf, status, textOf } from '../../../shared/lib/test-render.mjs';

const CASES = '/v1/ops/cases';
const ONE = `${CASES}/case-1`;
const APPROVALS = '/v1/ops/approval-requests';
const csCase = (over = {}) => ({ caseId: 'case-1', kind: 'FLAGGED', category: 'ENTRY_AFTER_CANCEL', targetRef: '0194f062-0000-7000-8000-0000000000c1', status: 'OPEN', assignee: null, resultNote: null, dueState: 'NONE', createdAt: '2026-12-20T00:00:00.000Z', version: 7, ...over });

async function openCase(t, { role = 'cs_lead', detail = csCase(), routes = {}, wide = true, path = '/cs/inbox/case-1' } = {}) {
  const server = serverOf({
    'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'admin-1', role, displayName: '준', designations: [] }),
    [`GET ${CASES}`]: ok({ items: [], nextCursor: null }),
    [`GET ${ONE}`]: ok(detail),
    [`GET ${APPROVALS}`]: ok({ items: [], nextCursor: null }),
    'GET /v1/ops/admin-accounts': ok({ items: [], nextCursor: null }),
    'GET /v1/ops/events': ok({ items: [], nextCursor: null }),
    'GET /v1/ops/notification-deliveries': ok({ items: [], nextCursor: null }),
    ...routes,
  });
  const s = await open(t, {
    pathname: path,
    server,
    wide,
    screen: async () => {
      const { ConnectedPage } = await import('./ConnectedPage.tsx');
      const element = createElement(ConnectedPage);
      const router = createMemoryRouter([{ path: '/cs/inbox', element }, { path: '/cs/inbox/:caseId', element }], { initialEntries: [path] });
      return createElement(QueryClientProvider, { client: await freshQueryClient() }, createElement(RouterProvider, { router }));
    },
  });
  await s.until(() => !s.text().includes('불러오는 중'), '읽기');
  return s;
}
const dialog = (s) => s.all((n) => n.getAttribute('role') === 'dialog')[0];
const inDialog = (s, name) => s.buttons(name).find((b) => dialog(s)?.contains(b));
const field = (s, tag) => s.all((n) => n.tag === tag && dialog(s)?.contains(n))[0];
const sent = (s, path) => s.server.calls.filter((c) => c.method !== 'GET' && c.path === path).map((c) => JSON.parse(c.body));

const DECIDE = `${ONE}/cancellation-decision`;

test('SCR-045 ③ 취소 뒤 입장 건에는 일반 해결이 없고, 확인 창에서 까닭을 적어야 취소 무효가 나간다', async (t) => {
  const s = await openCase(t, { routes: { [`POST ${DECIDE}`]: done(200, csCase({ status: 'RESOLVED', version: 8 })) } });
  assert.deepEqual(s.buttons('해결로 닫기'), []);
  await s.click(s.button('취소 무효 확정'));
  assert.ok(textOf(dialog(s)).includes('되돌릴 수 없습니다'));
  await s.click(inDialog(s, '취소 무효 확정'));
  assert.deepEqual(sent(s, DECIDE), []);
  assert.ok(s.alerts().includes('판정한 까닭을 적어 주세요'));
  await s.change(field(s, 'textarea'), ' 스캔 기록을 확인했다 ');
  s.server.routes[`GET ${ONE}`] = ok(csCase({ status: 'RESOLVED', resultNote: 'cancellation-decision:VOID:스캔 기록을 확인했다', version: 8 }));
  await s.click(inDialog(s, '취소 무효 확정'));
  await s.until(() => s.text().includes('취소를 무효로 하고 건을 닫았습니다'), '알림');
  assert.deepEqual(sent(s, DECIDE), [{ decision: 'VOID', reason: '스캔 기록을 확인했다' }]);
  assert.equal(dialog(s), undefined);
  assert.ok(s.text().includes('취소 무효 확정: 스캔 기록을 확인했다') && !s.text().includes('cancellation-decision'));
});

test('SCR-045 ④ 환급을 요청하면 다른 책임자가 승인해야 한다고 알리고 승인 업무 목록으로 잇는다', async (t) => {
  const s = await openCase(t, { routes: { [`POST ${DECIDE}`]: done(200, csCase({ status: 'RESOLVED', version: 8 })) } });
  await s.click(s.button('환급 요청'));
  await s.change(field(s, 'textarea'), '입장 기록이 잘못됐다');
  await s.click(inDialog(s, '환급 요청'));
  await s.until(() => s.text().includes('다른 CS 책임자가 승인해야 환급됩니다'), '알림');
  assert.ok(s.all((n) => n.tag === 'a' && n.getAttribute('href') === '/cs/approvals' && textOf(n) === '승인 업무 목록 열기').length === 1);
});

test('SCR-045 ⑤ 환급할 금액이 없다는 답이면 판정으로 끝낼 수 없으므로 그때만 해결로 닫기가 열린다', async (t) => {
  const s = await openCase(t, { routes: { [`POST ${DECIDE}`]: status(409, 'case-nothing-to-refund') } });
  await s.click(s.button('환급 요청'));
  await s.change(field(s, 'textarea'), '까닭');
  await s.click(inDialog(s, '환급 요청'));
  await s.until(() => s.alerts().includes('환급할 남은 금액이 없습니다'), '거절');
  assert.ok(s.button('해결로 닫기'));
});

test('SCR-045 ⑥ 판정의 답을 듣지 못하면 쓰던 까닭을 창에 남기고 지금 상태를 다시 읽는다', async (t) => {
  const s = await openCase(t, { routes: { [`POST ${DECIDE}`]: offline } });
  await s.click(s.button('취소 무효 확정'));
  await s.change(field(s, 'textarea'), '까닭');
  await s.click(inDialog(s, '취소 무효 확정'));
  await s.until(() => s.alerts().includes('처리되었는지 알 수 없습니다'), '모름');
  assert.equal(field(s, 'textarea').value, '까닭');
  assert.equal(s.server.count('GET', ONE), 2);
});

test('SCR-045 ⑦ cs_agent에게는 판정 단추도 해결로 닫기도 없고 누가 하는지 보인다', async (t) => {
  const s = await openCase(t, { role: 'cs_agent' });
  for (const name of ['취소 무효 확정', '환급 요청', '해결로 닫기']) assert.deepEqual(s.buttons(name), [], name);
  assert.ok(s.text().includes('이 판정은 CS 책임자가 합니다'));
});

const STATEMENT = '0194f062-0000-7000-8000-0000000000d1';
const DISPUTE = { statementId: STATEMENT, disputeId: 'dispute-1', kind: 'PRODUCT', eventId: null, periodStart: '2026-12-07', periodEnd: '2026-12-13', grossAmount: 1_000_000, refundAmount: 50_000, commissionAmount: 95_000, commissionVat: 9_500, offsetAmount: 0, payoutAmount: 845_500, status: 'DISPUTED', disputeDueAt: '2026-12-30T00:00:00.000Z', disputeReasonCode: 'COMMISSION', disputeDetail: '계약은 8%입니다', disputedAt: '2026-12-27T00:00:00.000Z', disputeResult: null };
const disputeCase = (over = {}, dispute = DISPUTE) => csCase({ kind: 'STATEMENT_DISPUTE', category: 'SETTLEMENT', targetRef: STATEMENT, statementDispute: dispute, ...over });
const DISMISS = `/v1/ops/settlements/${STATEMENT}/dispute-dismissal`;
const ADJUST = `/v1/ops/settlements/${STATEMENT}/adjustments`;

test('SCR-045 ⑧ 정산 이의 건에 금액 항목과 파트너의 설명이 보이고, 기각은 까닭을 적어야 나간다', async (t) => {
  const s = await openCase(t, { detail: disputeCase(), routes: { [`POST ${DISMISS}`]: done(200, {}) } });
  for (const text of ['상품 정산서 · 이의 중', '2026-12-07 ~ 2026-12-13', '₩1,000,000', '₩845,500', '중개수수료가 다름', '계약은 8%입니다']) assert.ok(s.text().includes(text), text);
  assert.deepEqual(s.buttons('해결로 닫기'), []);
  await s.click(s.button('이의 기각'));
  await s.click(inDialog(s, '기각'));
  assert.deepEqual(sent(s, DISMISS), []);
  await s.change(field(s, 'textarea'), '계약서와 같습니다');
  s.server.routes[`GET ${ONE}`] = ok(disputeCase({ status: 'RESOLVED', version: 8 }, { ...DISPUTE, status: 'NOTIFIED', disputeResult: 'DISMISSED' }));
  await s.click(inDialog(s, '기각'));
  await s.until(() => s.text().includes('이의를 기각하고 파트너에게 다시 알렸습니다'), '알림');
  assert.deepEqual(sent(s, DISMISS), [{ reason: '계약서와 같습니다' }]);
});

test('SCR-045 ⑨ 이의를 인정하면 그 이의의 사유와 ID로 수기 조정을 요청하고, 답을 못 들어 다시 보내도 같은 멱등 키다', async (t) => {
  const s = await openCase(t, { detail: disputeCase(), routes: { [`POST ${ADJUST}`]: offline } });
  await s.click(s.button(/이의 인정/));
  await s.change(field(s, 'input'), '-0');
  await s.click(inDialog(s, '조정 요청'));
  assert.ok(s.alerts().includes('0이 아닌 숫자'));
  await s.change(field(s, 'input'), '15,000');
  assert.ok(textOf(dialog(s)).includes('지급액을 ₩15,000 늘립니다'));
  await s.click(inDialog(s, '조정 요청'));
  await s.until(() => s.alerts().includes('처리되었는지 알 수 없습니다'), '모름');
  s.server.routes[`POST ${ADJUST}`] = done(202, { approvalId: 'ap-1', kind: 'SETTLEMENT_ADJUSTMENT', status: 'PENDING_APPROVAL' });
  await s.click(inDialog(s, '조정 요청'));
  await s.until(() => s.text().includes('수기 조정을 요청했습니다'), '알림');
  const calls = s.server.calls.filter((c) => c.path === ADJUST);
  assert.deepEqual(JSON.parse(calls.at(-1).body), { amount: 15_000, reasonCode: 'COMMISSION', disputeId: 'dispute-1' });
  assert.equal(new Set(calls.map((c) => c.headers['idempotency-key'])).size, 1);
  assert.ok(s.all((n) => n.tag === 'a' && n.getAttribute('href') === '/cs/approvals/ap-1').length > 0);
});

test('SCR-045 ⑩ 조정이 승인을 기다리면 두 단추 대신 그 승인 업무로 잇는다', async (t) => {
  const waiting = { approvalId: 'ap-9', kind: 'SETTLEMENT_ADJUSTMENT', targetRef: STATEMENT, status: 'PENDING_APPROVAL' };
  const s = await openCase(t, { detail: disputeCase(), routes: { [`GET ${APPROVALS}`]: ok({ items: [waiting], nextCursor: null }) } });
  assert.ok(s.text().includes('총괄 책임자의 승인을 기다리고 있습니다'));
  assert.deepEqual([...s.buttons('이의 기각'), ...s.buttons(/이의 인정/)], []);
});

test('SCR-045 ⑪ cs_agent에게는 두 단추가 꺼져 있고 정본의 까닭이 이어진다', async (t) => {
  const s = await openCase(t, { role: 'cs_agent', detail: disputeCase() });
  for (const name of ['이의 기각', /이의 인정/]) {
    const button = s.button(name);
    assert.equal(button.props.disabled, true);
    assert.equal(s.described(button), '정산 이의의 기각과 수기 조정 요청은 CS 책임자가 합니다');
  }
});

test('SCR-045 ⑫ 정산서를 읽지 못하면 처리도 닫기도 하지 못하고, 끝난 이의면 해결로 닫을 수 있다', async (t) => {
  const s = await openCase(t, { detail: disputeCase({}, null) });
  assert.ok(s.alerts().includes('정산서와 이의 내용을 불러오지 못했습니다'));
  assert.deepEqual([...s.buttons('이의 기각'), ...s.buttons('해결로 닫기')], []);
  s.server.routes[`GET ${ONE}`] = ok(disputeCase({}, { ...DISPUTE, status: 'NOTIFIED', disputeResult: 'ADJUSTED' }));
  await s.click(s.button('다시 불러오기'));
  await s.until(() => s.text().includes('이의를 인정해 정산서를 조정했습니다'), '다시 읽기');
  assert.ok(s.button('해결로 닫기'));
});

test('SCR-045 ⑬ 지급 건은 처리 메모를 적어야 기록이 나가고, 처리 안내와 정산 지급 링크가 있다', async (t) => {
  const payout = csCase({ kind: 'PAYOUT_FAILED', category: 'SETTLEMENT' });
  const s = await openCase(t, { role: 'operator', detail: payout, routes: { [`PATCH ${ONE}`]: ok({ ...payout, status: 'IN_PROGRESS', version: 8 }) } });
  assert.deepEqual([...s.buttons('진행 중'), ...s.buttons('해결로 닫기')], []);
  assert.ok(s.all((n) => n.tag === 'a' && n.getAttribute('href') === '/settlements').length > 0);
  await s.click(s.button('처리 기록 남기기'));
  assert.ok(s.alerts().includes('처리 메모를 적어 주세요'));
  await s.change(s.all((n) => n.tag === 'textarea')[0], '파트너에게 계좌 확인을 요청했다');
  await s.click(s.button('처리 기록 남기기'));
  assert.deepEqual(sent(s, ONE), [{ status: 'IN_PROGRESS', resultNote: '파트너에게 계좌 확인을 요청했다' }]);
});

test('SCR-045 ⑭ 결제사 잔액 대사 차이는 설명을 골라야 닫히고, 고른 설명이 메모 앞에 붙는다', async (t) => {
  const balance = csCase({ kind: 'PG_BALANCE_MISMATCH', category: 'SETTLEMENT', targetRef: 'TOSS:STANDARD', status: 'IN_PROGRESS', resultNote: '정산 대기 시점 차이: 대조 중' });
  const s = await openCase(t, { role: 'commander', detail: { ...balance, resultNote: null }, routes: { [`PATCH ${ONE}`]: ok({ ...balance, status: 'RESOLVED', version: 8 }) } });
  assert.ok(s.text().includes('토스페이먼츠 일반 상점'));
  await s.change(s.all((n) => n.tag === 'textarea')[0], '승인 두 건이 늦게 잡혔다');
  await s.click(s.button(/설명된 차이/));
  assert.ok(s.alerts().includes('차이의 설명을 골라 주세요'));
  await s.check(s.all((n) => n.getAttribute('type') === 'radio')[1]);
  await s.click(s.button(/설명된 차이/));
  assert.deepEqual(sent(s, ONE), [{ status: 'RESOLVED', resultNote: '정산 대기 시점 차이: 승인 두 건이 늦게 잡혔다' }]);
});

const REVIEW_ID = '0194f062-0000-7000-8000-000000000101';
const REVIEW = `/v1/ops/reviews/${REVIEW_ID}`;
const reported = csCase({ kind: 'CONTENT_REPORT', category: 'SCALPING', targetRef: REVIEW_ID });
const review = { review: { reviewId: REVIEW_ID, status: 'VISIBLE', body: '표 팝니다', images: [] }, summary: { total: 1, byCategory: { SCALPING: 1 }, reports: [{ category: 'SCALPING', detail: '웃돈 거래' }] } };

test('SCR-045 ⑮ 신고된 후기의 신고 이유가 이름으로 보이며 위반 유형 여덟 가지를 고른다', async (t) => {
  const s = await openCase(t, { detail: reported, routes: { [`GET ${REVIEW}`]: ok(review), [`POST ${REVIEW}/moderation`]: done(200, {}) } });
  assert.ok(s.text().includes('암표·부정판매 · 웃돈 거래') && !s.text().includes('SCALPING'));
  await s.click(s.button('노출 차단'));
  assert.deepEqual(s.all((n) => n.tag === 'option' && dialog(s).contains(n)).map((n) => n.props.value), ['SCALPING', 'MACRO', 'ABUSE', 'RIGHTS', 'ILLEGAL_FILMING', 'SPAM', 'OFF_TOPIC', 'OTHER']);
  await s.change(field(s, 'textarea'), '웃돈 판매 글이다');
  await s.click(inDialog(s, '조치하기'));
  await s.until(() => s.text().includes('후기를 조치했습니다'), '알림');
  assert.deepEqual(sent(s, `${REVIEW}/moderation`), [{ action: 'BLOCK', reason: '웃돈 판매 글이다', violation: 'SCALPING' }]);
});

test('SCR-045 ⑮ operator가 신고 건을 열면 후기를 묻지 않고 누가 보는지 알린다', async (t) => {
  const s = await openCase(t, { role: 'operator', detail: reported });
  assert.ok(s.text().includes('신고된 후기의 내용은 CS 담당자가 봅니다'));
  assert.equal(s.server.count('GET', REVIEW), 0);
});

test('SCR-045 ⑯ 휴대폰은 건을 보기만 한다: 배정·판정 단추 대신 큰 화면 안내가 있다', async (t) => {
  const s = await openCase(t, { wide: false });
  assert.ok(s.text().includes('취소 뒤 입장') && s.text().includes('휴대폰에서는 볼 수만 있습니다'));
  for (const name of [/나에게 배정/, '진행 중', '취소 무효 확정', '해결로 닫기']) assert.deepEqual(s.buttons(name), [], String(name));
});

test('SCR-045 ⑰ 건의 번호와 세부 코드·담당자 ID는 사람이 읽는 글로 보인다', async (t) => {
  const s = await openCase(t, { detail: csCase({ assignee: '0194f062-0000-7000-8000-0000000000a9' }) });
  assert.ok(s.text().includes('취소 …0000c1') && s.text().includes('계정 …0000a9'));
  for (const raw of ['0194f062', 'ENTRY_AFTER_CANCEL', 'FLAGGED']) assert.ok(!s.text().includes(raw), raw);
});

test('SCR-045 ⑱ 거른 목록이 비면 처리할 건이 없다고 하지 않고, 걸러 보기를 지우면 다시 묻는다. 목록을 못 읽으면 다시 시도한다', async (t) => {
  const s = await openCase(t, { path: '/cs/inbox?kind=APPEAL' });
  assert.ok(s.text().includes('조건에 맞는 건이 없습니다') && !s.text().includes('처리할 건이 없습니다'));
  s.server.routes[`GET ${CASES}`] = status(503, 'unavailable');
  await s.click(s.button('걸러 보기 지우기'));
  await s.until(() => s.alerts().includes('잠시 처리하지 못했습니다'), '실패');
  s.server.routes[`GET ${CASES}`] = ok({ items: [csCase()], nextCursor: null });
  await s.click(s.button('다시 시도'));
  await s.until(() => s.all((n) => n.tag === 'a' && n.getAttribute('href') === '/cs/inbox/case-1').length > 0, '목록');
});

/* ---------- 건에서 바로 결제자 보기와 승인 업무 만들기(d5 §7.6) ---------- */

const ORDER = '0194f062-0000-7000-8000-0000000000d1';
const PAYER = '0194f062-0000-7000-8000-0000000000a1';
const LOOKUP = '/v1/ops/fan-lookups';
const notIssued = (over = {}) => csCase({ kind: 'TICKET_NOT_ISSUED', category: null, targetRef: ORDER, ...over });
const payerRoutes = {
  [`POST ${LOOKUP}`]: ok({ accountId: PAYER, memberCode: 'ABC-1234', nickname: '가짜', status: 'ACTIVE', mergedIntoAccountId: null }),
  [`POST /v1/ops/fans/${PAYER}/unmaskings`]: ok({ name: '가짜 이름', phone: '01000000000', email: null, reason: '표가 늦음을 알림', unmaskedAt: '2026-12-20T01:00:00.000Z' }),
  [`GET /v1/ops/fans/${PAYER}/refund-bases/${ORDER}`]: ok({ refundableAmount: 99_000, entryRecorded: false, entryStartsAt: null }),
};

test('SCR-045-payer ① 건을 여는 것만으로는 결제자를 찾지 않고, 사유를 적어야 이름과 전화를 연다', async (t) => {
  const s = await openCase(t, { role: 'cs_agent', detail: notIssued(), routes: payerRoutes });
  assert.deepEqual(sent(s, LOOKUP), []);
  await s.click(s.button('이름·전화 열람'));
  await s.until(() => dialog(s), '사유 창');
  assert.deepEqual(sent(s, LOOKUP), [{ orderNo: ORDER }]);
  await s.click(inDialog(s, '사유를 남기고 열기'));
  assert.deepEqual(sent(s, `/v1/ops/fans/${PAYER}/unmaskings`), [], '사유 없이 열었다');
  await s.change(field(s, 'textarea'), '표가 늦음을 알림');
  await s.click(inDialog(s, '사유를 남기고 열기'));
  await s.until(() => s.text().includes('01000000000'), '연 값');
  assert.deepEqual(sent(s, `/v1/ops/fans/${PAYER}/unmaskings`), [{ fields: ['NAME', 'PHONE'], reason: '표가 늦음을 알림', orderId: ORDER }]);
});

test('SCR-045-payer ② CS 담당자는 그 자리에서 이 주문의 승인 업무를 열어 남은 환급액을 본다', async (t) => {
  const s = await openCase(t, { role: 'cs_agent', detail: notIssued(), routes: payerRoutes });
  await s.click(s.button('승인 업무 만들기'));
  await s.until(() => dialog(s) && textOf(dialog(s)).includes('99,000'), '남은 환급액');
  assert.match(textOf(dialog(s)), /이 건의 주문 …0000d1/);
});

test('SCR-045-payer ③ 양도 회수만 요청할 수 있는 CS 책임자에게는 승인 업무 만들기가 없다', async (t) => {
  const s = await openCase(t, { role: 'cs_lead', detail: notIssued(), routes: payerRoutes });
  assert.equal(s.buttons('이름·전화 열람').length, 1);
  assert.equal(s.buttons('승인 업무 만들기').length, 0);
});

for (const [name, options] of [['결제가 대상인 건에는', { detail: notIssued({ kind: 'UNKNOWN_PAYMENT' }) }], ['휴대폰에는', { detail: notIssued(), wide: false }]]) {
  test(`SCR-045-payer ④ ${name} 결제자 열람이 없다`, async (t) => {
    const s = await openCase(t, { role: 'cs_agent', routes: payerRoutes, ...options });
    assert.equal(s.buttons('이름·전화 열람').length, 0);
  });
}

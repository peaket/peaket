// SCR-046 종류마다의 승인·반려·철회를 진짜 연결 화면에서 눌러 본다(R-T13, R-T55, F-06-3 S3 ⑫·⑬, F-07-2 AC-07·AC-08, ADR-0606).
// 보낸 본문·판(If-Match)·재인증 토큰, 처리 중 막기, 실패 뒤 다시 읽기, 다른 업무를 열었을 때 남는 것을 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { freshQueryClient, held, offline, ok, open, serverOf, status } from '../../../shared/lib/test-render.mjs';

const LIST = '/v1/ops/approval-requests';
const ONE = `${LIST}/ap-1`;
const REAUTH = '/v1/ops/auth/reauthentications';
const BRIEF = '/v1/ops/settlements/st-1/approval-brief';
const approval = (over = {}) => ({
  approvalId: 'ap-1', kind: 'TRANSFER_RECLAIM', targetRef: 'ticket-1', amount: null, reasonText: '요청 사유', requiredApprovals: 1, approvals: [], status: 'PENDING_APPROVAL',
  requestedBy: { adminAccountId: 'admin-9', displayName: '수진', role: 'operator' }, requestedAt: '2026-12-25T00:00:00.000Z', canApprove: true, version: 3, ...over,
});
const brief = (over = {}) => ({ statementId: 'st-1', status: 'CONFIRMED', grossAmount: 100_000, refundAmount: 0, commissionAmount: 9_000, commissionVat: 900, offsetAmount: 0, payoutAmount: 90_100, ...over });
const TERMS = { current: { commissionRateBp: 900, guaranteeRateBp: 0, guaranteeKind: 'NONE' }, requestedCommissionRateBp: 800 };
const SETTLEMENT = { kind: 'SETTLEMENT_ADJUSTMENT', targetRef: 'st-1', amount: 1_000 };
const RESTRICTION = { kind: 'BOOKING_RESTRICTION', reasonCode: 'ABUSE_FLAG', targetRef: 'case-7', requestedBy: { adminAccountId: 'system', displayName: null, role: 'system' } };
const CONTRACT = { kind: 'CONTRACT_TERMS_CHANGE', targetRef: 'promoter-1', contractTerms: TERMS };
const PAYMENT = { kind: 'PAYMENT_REFUND_RESEND', targetRef: 'pay-1' };

const reasonBox = (s) => s.all((n) => n.tag === 'textarea' || (n.tag === 'input' && n.getAttribute('maxLength') === '1000'))[0];
const lastTextarea = (s) => s.all((n) => n.tag === 'textarea').at(-1);

async function openApproval(t, over, { role = 'commander', routes = {} } = {}) {
  const server = serverOf({
    'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'admin-1', role, displayName: '민호', designations: [] }),
    [`GET ${LIST}`]: ok({ items: [], nextCursor: null }),
    [`GET ${ONE}`]: ok(approval(over)),
    [`GET ${BRIEF}`]: ok(brief()),
    [`POST ${REAUTH}`]: ok({ next: 'DONE', reauthToken: 'token-1', factors: ['password', 'totp', 'passkey'], expiresInSeconds: 300 }),
    ...routes,
  });
  let router;
  const s = await open(t, {
    pathname: '/cs/approvals/ap-1',
    server,
    wide: true,
    screen: async () => {
      const { ConnectedPage } = await import('./ConnectedPage.tsx');
      const element = createElement(ConnectedPage);
      router = createMemoryRouter([{ path: '/cs/approvals', element }, { path: '/cs/approvals/:approvalId', element }], { initialEntries: ['/cs/approvals/ap-1'] });
      return createElement(QueryClientProvider, { client: await freshQueryClient() }, createElement(RouterProvider, { router }));
    },
  });
  await s.until(() => !s.text().includes('불러오는 중'), '읽기');
  await s.settle();
  return Object.assign(s, {
    goTo: async (to) => { await router.navigate(to); await s.settle(); },
    reauth: async () => {
      await s.change(s.all((n) => n.getAttribute('type') === 'password')[0], 'test-password');
      await s.change(s.all((n) => n.getAttribute('autoComplete') === 'one-time-code')[0], '123456');
      await s.click(s.button('확인하고 계속'));
    },
    sent: (what) => server.calls.filter((c) => c.method === 'POST' && c.path === `${ONE}/${what}`).map((c) => ({ body: JSON.parse(c.body), ifMatch: c.headers['if-match'], token: c.headers['x-reauth-token'] ?? null })),
    dialogs: () => s.all((n) => n.getAttribute('role') === 'dialog').length,
  });
}

const APPROVALS = [
  { name: '양도 회수', over: {}, role: 'cs_lead', button: '승인', body: { reason: ' 근거를 봤다 ' }, text: '승인했습니다' },
  { name: '예매 제한', over: RESTRICTION, role: 'cs_lead', button: '확인', body: { reason: '근거를 봤다' }, text: '확인했습니다. 두 곳에 반영되면 완료됩니다.' },
  { name: '예매 제한 소명', over: { ...RESTRICTION, reasonCode: 'APPEAL' }, role: 'cs_lead', button: '확인', body: { reason: '근거를 봤다' }, text: '소명을 받아들였습니다. 두 곳에 반영되면 완료됩니다.' },
  { name: '계약 조건 변경', over: CONTRACT, button: '승인', body: { reason: '근거를 봤다' }, text: '계약 조건 변경을 승인했습니다.' },
  { name: '정산 조정', over: SETTLEMENT, button: '승인', body: { reason: ' 근거를 봤다 ' }, text: '승인했습니다' },
  { name: '환불 재전송', over: PAYMENT, button: '승인', body: { reason: ' 근거를 봤다 ' }, text: '승인했습니다' },
];
for (const { name, over, role, button, body, text } of APPROVALS) {
  test(`R-T13 ① ${name} 승인은 재인증을 마친 뒤에만 토큰·읽은 판과 함께 한 번 보내고, 답을 화면에 바로 넣는다`, async (t) => {
    const s = await openApproval(t, over, { role, routes: { [`POST ${ONE}/approvals`]: ok(approval({ ...over, status: 'DONE', canApprove: false, version: 4 })) } });
    await s.change(reasonBox(s), ' 근거를 봤다 ');
    await s.click(s.button(button));
    assert.deepEqual([s.dialogs(), s.sent('approvals').length], [1, 0]);
    await s.reauth();
    await s.until(() => s.text().includes(text), '알림');
    assert.deepEqual(s.sent('approvals'), [{ body, ifMatch: '"3"', token: 'token-1' }]);
    assert.deepEqual([s.dialogs(), s.server.count('GET', ONE)], [0, 1]);
    assert.ok(!s.remembers('token-1'), '쓴 토큰을 화면이 들고 있지 않는다');
  });
}

const REJECTIONS = [
  { name: '양도 회수', over: {}, role: 'cs_lead', button: '반려', body: { reason: ' 근거가 모자란다 ' }, text: '반려했습니다' },
  { name: '예매 제한', over: RESTRICTION, role: 'cs_lead', button: '반려합니다', body: { reason: '근거가 모자란다' }, text: '반려했습니다. 예매 제한은 바뀌지 않았습니다.' },
  { name: '정산 조정', over: SETTLEMENT, button: '반려', body: { reason: ' 근거가 모자란다 ' }, text: '반려했습니다' },
  { name: '환불 재전송', over: PAYMENT, button: '반려', body: { reason: '근거가 모자란다' }, text: '반려했습니다' },
];
for (const { name, over, role, button, body, text } of REJECTIONS) {
  test(`R-T13 ② ${name} 반려는 재인증 없이 사유와 읽은 판을 한 번 보내고, 보내는 동안 단추를 막는다`, async (t) => {
    const sending = held(ok(null));
    const s = await openApproval(t, over, { role, routes: { [`POST ${ONE}/rejections`]: sending } });
    await s.change(lastTextarea(s), ' 근거가 모자란다 ');
    await s.click(s.button(button));
    assert.equal(s.button(button).props.disabled, true);
    sending.release();
    await s.until(() => s.text().includes(text), '알림');
    assert.deepEqual(s.sent('rejections'), [{ body, ifMatch: '"3"', token: null }]);
    assert.deepEqual([s.dialogs(), s.server.count('GET', ONE)], [0, 2]);
  });
}

test('AC-08 계약 조건 변경 반려는 사유 칸을 열어 적은 뒤에만 보내고, 끝나면 칸을 닫고 비운다', async (t) => {
  const s = await openApproval(t, CONTRACT, { routes: { [`POST ${ONE}/rejections`]: ok(null) } });
  await s.click(s.button('반려'));
  assert.equal(s.button('반려합니다').props.disabled, true);
  await s.change(lastTextarea(s), ' 요율이 다르다 ');
  await s.click(s.button('반려합니다'));
  await s.until(() => s.text().includes('계약 조건 변경을 반려했습니다. 지금 값은 그대로입니다.'), '알림');
  assert.deepEqual(s.sent('rejections'), [{ body: { reason: '요율이 다르다' }, ifMatch: '"3"', token: null }]);
  assert.equal(s.buttons('반려합니다').length, 0);
  await s.click(s.button('반려'));
  assert.equal(lastTextarea(s).value, '');
});

test('AC-07 계약 조건 값을 읽지 못한 요청은 단추를 누르는 길로도 승인·반려를 보내지 않는다', async (t) => {
  const s = await openApproval(t, { ...CONTRACT, contractTerms: null });
  for (const name of ['승인', '반려']) assert.equal(s.button(name).props.disabled, true, name);
  s.button('승인').props.onClick();
  await s.settle();
  assert.deepEqual([s.dialogs(), s.server.writes().filter((w) => w.includes(LIST))], [0, []]);
  assert.ok(s.text().includes('계약 조건 값을 읽지 못해 승인할 수 없습니다'));
});

test('R-T13 ② 사유가 비면 반려를 보내지 않고 까닭을 알린다', async (t) => {
  for (const [name, over, role] of [['양도 회수', {}, 'cs_lead'], ['정산 조정', SETTLEMENT, 'commander'], ['환불 재전송', PAYMENT, 'commander']]) {
    await t.test(name, async (t1) => {
      const s = await openApproval(t1, over, { role });
      await s.change(lastTextarea(s), '   ');
      await s.click(s.button('반려'));
      assert.ok(s.text().includes('반려 사유를 적어 주세요'));
      assert.deepEqual(s.sent('rejections'), []);
    });
  }
});

test('R-T13 ② 예매 제한 화면에는 승인 인원·증빙·철회가 없다', async (t) => {
  const s = await openApproval(t, { ...RESTRICTION, evidenceChecked: '신분증', requiredApprovals: 2 }, { role: 'cs_lead' });
  assert.ok(s.text().includes('남용 표시 확인'));
  assert.doesNotMatch(s.text(), /신분증|2인|철회/);
});

const statementCases = [
  ['다른 정산서의 금액', ok(brief({ statementId: 'st-2' }))],
  ['읽지 못한 금액', status(403)],
  ['모양이 틀린 금액', ok(brief({ grossAmount: -1 }))],
];
for (const [name, answer] of statementCases) {
  test(`F-06-3 S3 ⑫ ${name}이면 승인 단추가 잠기고, 누르는 길로도 재인증 창을 열지 않는다(MQ-05, IR-02)`, async (t) => {
    const s = await openApproval(t, SETTLEMENT, { routes: { [`GET ${BRIEF}`]: answer } });
    assert.equal(s.button('승인').props.disabled, true);
    assert.ok(s.text().includes('지금 승인 업무의 정산서 금액 항목을 불러오지 못해 승인할 수 없습니다.'));
    s.button('승인').props.onClick();
    await s.settle();
    assert.deepEqual([s.dialogs(), s.sent('approvals')], [0, []]);
    assert.equal(s.button('반려').props.disabled, false);
  });
}

test('F-06-3 S3 ⑫ 금액을 다시 읽는 동안에는 앞서 받은 금액을 보이지 않고 승인을 잠근다', async (t) => {
  const s = await openApproval(t, SETTLEMENT, { routes: { [`GET ${BRIEF}`]: status(403) } });
  const again = held(ok(brief()));
  s.server.routes[`GET ${BRIEF}`] = again;
  await s.click(s.button('정산서 다시 불러오기'));
  assert.ok(s.text().includes('정산서를 불러오는 중…'));
  assert.equal(s.button('승인').props.disabled, true);
  again.release();
  await s.until(() => s.text().includes('90,100원'), '금액');
  assert.equal(s.button('승인').props.disabled, false);
});

for (const what of ['승인', '반려']) {
  test(`F-06-3 S3 ⑬ 정산 조정 ${what}이 끝나면 정산서 금액을 다시 읽는다(MQ-06)`, async (t) => {
    const s = await openApproval(t, SETTLEMENT, { routes: { [`POST ${ONE}/approvals`]: ok(approval({ ...SETTLEMENT, status: 'DONE', version: 4 })), [`POST ${ONE}/rejections`]: ok(null) } });
    await s.change(lastTextarea(s), '까닭');
    s.server.routes[`GET ${BRIEF}`] = ok(brief({ payoutAmount: 91_100 }));
    await s.click(s.button(what));
    if (what === '승인') await s.reauth();
    await s.until(() => s.text().includes(`${what}했습니다`), '알림');
    assert.equal(s.server.count('GET', BRIEF), 2);
    assert.ok(s.text().includes('91,100원'));
  });
}

const FAILURES = [
  { name: '예매 제한 412', over: RESTRICTION, role: 'cs_lead', button: '확인', answer: status(412, 'precondition-failed'), text: '다른 곳에서 먼저 처리했습니다', reads: 2 },
  { name: '예매 제한 403', over: RESTRICTION, role: 'cs_lead', button: '확인', answer: status(403, 'reauth-required'), text: '재인증이 만료되었거나 이미 썼습니다', reads: 1 },
  { name: '계약 409', over: CONTRACT, button: '승인', answer: status(409, 'approval-not-pending'), text: '다른 사람이 먼저 처리했습니다', reads: 2 },
  { name: '계약 403', over: CONTRACT, button: '승인', answer: status(403, 'reauth-required'), text: '재인증이 만료되었거나 이미 썼습니다', reads: 1 },
  { name: '양도 회수 412', over: {}, button: '승인', answer: status(412, 'precondition-failed'), text: '다른 분이 먼저 처리했습니다', reads: 2 },
  { name: '양도 회수 만료 409', over: {}, button: '승인', answer: status(409, 'approval-expired'), text: '승인 기한이 지나 만료되었습니다', reads: 2 },
  { name: '양도 회수 실행 실패 502', over: {}, button: '승인', answer: status(502, 'approval-execution-failed'), text: '승인했지만 실행하지 못했습니다', reads: 2 },
  { name: '정산 조정 403', over: SETTLEMENT, button: '승인', answer: status(403, 'approval-self-not-allowed'), text: '요청한 분은 승인할 수 없습니다', reads: 1 },
];
for (const { name, over, role, button, answer, text, reads } of FAILURES) {
  test(`AC-08 ${name}이면 재인증 창을 닫고 까닭을 알리며, 서버 상태가 바뀐 때만 다시 읽는다`, async (t) => {
    const s = await openApproval(t, over, { role, routes: { [`POST ${ONE}/approvals`]: answer } });
    await s.click(s.button(button));
    await s.reauth();
    await s.until(() => s.text().includes(text), '알림');
    await s.settle();
    assert.deepEqual([s.dialogs(), s.server.count('GET', ONE), s.sent('approvals').length], [0, reads, 1]);
    assert.equal(s.button(button).props.disabled, false);
  });
}

test('R-T55 ④ 실행에 실패한 승인은 성공이라고 적지 않고 결과 코드를 보라고 알리며, 같은 승인으로 다시 승인할 수 있다', async (t) => {
  const s = await openApproval(t, PAYMENT, { routes: { [`POST ${ONE}/approvals`]: ok(approval({ ...PAYMENT, status: 'FAILED', version: 4 })) } });
  await s.click(s.button('승인'));
  await s.reauth();
  await s.until(() => s.text().includes('승인했지만 실행에 실패했습니다'), '알림');
  assert.ok(s.text().includes('같은 승인으로 다시 실행합니다'));
  assert.deepEqual([s.button('다시 실행합니다').props.disabled, s.buttons('반려').length, s.buttons(/철회/).length], [false, 0, 0]);
});

test('FE-T50 승인의 답을 듣지 못하면 처리됐는지 모른다고 알리고 상세를 다시 읽는다', async (t) => {
  const s = await openApproval(t, SETTLEMENT, { routes: { [`POST ${ONE}/approvals`]: offline } });
  await s.click(s.button('승인'));
  await s.reauth();
  await s.until(() => s.text().includes('처리되었는지 알 수 없습니다'), '모름 알림');
  await s.settle();
  assert.equal(s.server.count('GET', ONE), 2);
});

test('AC-07 계약 조건 변경을 요청한 사람은 승인할 수 없고, 사유를 적어 거둘 수 있다', async (t) => {
  const mine = { ...CONTRACT, requestedBy: { adminAccountId: 'admin-1', displayName: '민호', role: 'operator' }, canApprove: false };
  const s = await openApproval(t, mine, { routes: { [`POST ${ONE}/withdrawals`]: ok(approval({ ...mine, status: 'WITHDRAWN', version: 4 })) } });
  assert.deepEqual([s.button('승인').props.disabled, s.button('요청 철회').props.disabled], [true, true]);
  await s.change(reasonBox(s), '잘못 올렸다');
  await s.click(s.button('요청 철회'));
  await s.until(() => s.text().includes('철회했습니다'), '알림');
  assert.deepEqual(s.sent('withdrawals'), [{ body: { reason: '잘못 올렸다' }, ifMatch: '"3"', token: null }]);
  assert.equal(s.buttons('요청 철회').length, 0);
});

test('SCR-046 ⑧ 실행까지 가지 못한 200(회수 건너뜀)을 승인했다고 알리지 않고, 다시 실행해도 같으면 승인을 막고 반려만 남긴다', async (t) => {
  const s = await openApproval(t, {}, { routes: { [`POST ${ONE}/approvals`]: ok(approval({ status: 'FAILED', closeReason: 'SKIPPED_ENTRY_STARTED', version: 4 })) } });
  await s.click(s.button('승인'));
  await s.reauth();
  await s.until(() => s.text().includes('승인했지만 실행하지 못했습니다'), '알림');
  assert.ok(s.text().includes('입장이 시작되어 회수하지 못했습니다'));
  assert.doesNotMatch(s.text(), /승인했습니다|SKIPPED/);
  assert.deepEqual([s.button('양도 회수를 다시 실행합니다').props.disabled, s.button('반려').props.disabled], [true, false]);
});

const TWO = `${LIST}/ap-2`;
test('R-T13 ① 다른 승인 업무를 열면 앞 업무에 적던 사유·알림·열린 재인증 창이 남지 않는다', async (t) => {
  const s = await openApproval(t, {}, { role: 'cs_lead', routes: { [`GET ${TWO}`]: ok(approval({ approvalId: 'ap-2', targetRef: 'ticket-2' })) } });
  await s.click(s.button('반려'));
  assert.ok(s.text().includes('반려 사유를 적어 주세요'));
  await s.change(reasonBox(s), '앞 업무의 사유');
  await s.click(s.button('승인'));
  assert.equal(s.dialogs(), 1);
  await s.goTo('/cs/approvals/ap-2');
  await s.until(() => s.text().includes('ticket-2'), '둘째 업무');
  assert.deepEqual([reasonBox(s).value, s.dialogs(), s.text().includes('반려 사유를 적어 주세요')], ['', 0, false]);
});

test('R-T13 ① 승인의 답이 다른 업무를 연 뒤에 오면 그 업무의 결과로 알리지 않는다', async (t) => {
  const late = held(ok(approval({ status: 'DONE', version: 4 })));
  const s = await openApproval(t, {}, { role: 'cs_lead', routes: { [`POST ${ONE}/approvals`]: late, [`GET ${TWO}`]: ok(approval({ approvalId: 'ap-2', targetRef: 'ticket-2' })) } });
  await s.click(s.button('승인'));
  await s.reauth();
  await s.goTo('/cs/approvals/ap-2');
  await s.until(() => s.text().includes('ticket-2'), '둘째 업무');
  late.release();
  await s.settle();
  assert.equal(s.sent('approvals').length, 1);
  assert.ok(!s.text().includes('승인했습니다'));
  assert.equal(s.button('승인').props.disabled, false);
});

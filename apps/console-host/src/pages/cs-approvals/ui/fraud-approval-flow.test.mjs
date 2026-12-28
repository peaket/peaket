// SCR-046 부정 예매 조치의 승인·반려를 진짜 연결 화면에서 눌러 본다(F-04-15, LCH-310, forensic-replay §6.7.5, d5 §7.7).
// 요약을 연 뒤에만 승인하는지, 뺀 대상과 판단 이유가 보낸 본문과 같은지, 재인증 토큰을 한 번만 쓰는지, 실패 뒤 무엇을 다시 읽는지 본다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { freshQueryClient, held, offline, ok, open, serverOf, status } from '../../../shared/lib/test-render.mjs';

const LIST = '/v1/ops/approval-requests';
const ONE = `${LIST}/ap-1`;
const target = (n, over = {}) => ({ accountId: `acc-${n}`, ticketIds: [`t-${n}a`, `t-${n}b`], holderTicketIds: [], appealOutcome: 'REJECTED', ...over });
const SUMMARY = {
  caseId: 'case-1', eventId: 'event-1', reasonCategory: 'MACRO_BOT', accountCount: 2, ticketCount: 4, purchaseCount: 4, limitPerPerson: 2, scoreBand: 'HIGH', sharedAttributes: ['DEVICE'], signals: ['VELOCITY'],
  appealCounts: { accepted: 0, rejected: 2, expired: 0, submitted: 0, pending: 0 }, investigatorOpinion: null, cancelDeadlineAt: '2026-12-30T07:00:00.000Z', snapshotHash: 'hash-1', appealNoticeMissingCount: 0,
  targets: [target(1, { holderTicketIds: ['t-1a', 't-1h'] }), target(2)],
};
const fraud = (over = {}) => ({
  approvalId: 'ap-1', kind: 'FRAUD_ACTION', targetRef: 'case-1', fraudAction: 'CANCEL_TICKETS', amount: null, reasonText: '요청 근거', requiredApprovals: 2, approvals: [], status: 'PENDING_APPROVAL', dueAt: '2026-12-30T07:00:00.000Z',
  requestedBy: { adminAccountId: 'admin-9', displayName: '도윤', role: 'cs_lead' }, requestedAt: '2026-12-25T00:00:00.000Z', canApprove: true, version: 3, summaryViewedAt: '2026-12-25T01:00:00.000Z', fraudCaseSummary: SUMMARY, ...over,
});

async function openFraud(t, over = {}, { routes = {}, me = {} } = {}) {
  let router;
  const server = serverOf({
    'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'admin-1', role: 'commander', displayName: '수진', designations: [], ...me }),
    [`GET ${LIST}`]: ok({ items: [fraud(over), fraud({ approvalId: 'ap-2', status: 'FAILED' })], nextCursor: null }),
    'GET /v1/ops/events': ok({ items: [], hasMore: false }),
    'GET /v1/ops/admin-accounts': ok({ items: [], nextCursor: null }),
    [`GET ${ONE}`]: ok(fraud(over)),
    'POST /v1/ops/auth/reauthentications': ok({ next: 'DONE', reauthToken: 'token-1', factors: ['password', 'totp', 'passkey'], expiresInSeconds: 300 }),
    ...routes,
  });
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
  await s.until(() => s.text().includes('사건 요약 · 읽기 전용'), '상세');
  await s.settle();
  return Object.assign(s, {
    goTo: async (to) => { await router.navigate(to); await s.settle(); },
    write: (text) => s.change(s.all((n) => n.tag === 'textarea')[0], text),
    boxes: () => s.all((n) => n.getAttribute('type') === 'checkbox'),
    approveButton: () => s.button(/승인합니다|^승인$/),
    dialogs: () => s.all((n) => n.getAttribute('role') === 'dialog').length,
    reauth: async () => {
      await s.change(s.all((n) => n.getAttribute('type') === 'password')[0], 'test-password');
      await s.change(s.all((n) => n.getAttribute('autoComplete') === 'one-time-code')[0], '123456');
      await s.click(s.button('확인하고 계속'));
    },
    sent: (what) => server.calls.filter((c) => c.method === 'POST' && c.path === `${ONE}/${what}`).map((c) => ({ body: JSON.parse(c.body), ifMatch: c.headers['if-match'], token: c.headers['x-reauth-token'] ?? null })),
  });
}

test('F-04-15 승인은 뺀 대상·판단 이유를 재인증 토큰과 함께 한 번 보내고, 보내는 동안 모두 잠근 뒤 상세·목록을 다시 읽는다', async (t) => {
  const sending = held(ok(fraud({ status: 'DONE' })));
  const s = await openFraud(t, {}, { routes: { [`POST ${ONE}/approvals`]: sending } });
  await s.write(' 요약을 보고 판단했다 ');
  await s.check(s.boxes()[0], false);
  assert.ok(s.text().includes('계정 1 · 표 2장 · 소명 불인정 · 받은 사람이 가진 표 2장 · 뺌'));
  await s.click(s.button('표 1장 취소와 환급을 승인합니다(3장 뺌)'));
  assert.deepEqual([s.dialogs(), s.sent('approvals').length], [1, 0]);
  await s.reauth();
  assert.equal(s.dialogs(), 0);
  assert.deepEqual(s.buttons('처리 중입니다').map((b) => b.props.disabled), [true, true]);
  assert.ok(s.boxes().every((b) => b.props.disabled === true));
  sending.release();
  await s.until(() => s.buttons('처리 중입니다').length === 0, '끝');
  await s.settle();
  assert.deepEqual(s.sent('approvals'), [{ body: { reason: '요약을 보고 판단했다', excludeAccountIds: ['acc-1'], excludeTicketIds: ['t-1a', 't-1b', 't-1h'] }, ifMatch: '"1"', token: 'token-1' }]);
  assert.deepEqual([s.server.count('GET', ONE), s.server.count('GET', LIST)], [2, 2]);
  assert.ok(!s.remembers('token-1'), '쓴 토큰을 화면이 들고 있지 않는다');
});

test('F-04-15 반려는 재인증 없이 다듬은 이유를 한 번 보내고 상세를 다시 읽는다', async (t) => {
  const s = await openFraud(t, {}, { routes: { [`POST ${ONE}/rejections`]: ok(null) } });
  await s.click(s.button('반려합니다'));
  assert.equal(s.alerts(), '판단 이유를 적어 주세요');
  await s.write(' 근거가 모자란다 ');
  await s.click(s.button('반려합니다'));
  await s.settle();
  assert.deepEqual(s.sent('rejections'), [{ body: { reason: '근거가 모자란다' }, ifMatch: '"1"', token: null }]);
  assert.deepEqual([s.dialogs(), s.server.count('GET', ONE), s.alerts()], [0, 2, '']);
});

test('F-04-15 판단 이유가 비거나 1,000자를 넘으면 재인증 창을 열지 않는다', async (t) => {
  const s = await openFraud(t);
  for (const [reason, text] of [['  ', '판단 이유를 적어 주세요'], ['가'.repeat(1_001), '판단 이유는 1,000자까지 쓸 수 있습니다']]) {
    await s.write(reason);
    await s.click(s.approveButton());
    assert.deepEqual([s.alerts(), s.dialogs()], [text, 0]);
  }
});

test('F-04-15 대상을 모두 빼면 승인을 막되 대상 칸은 다시 켤 수 있다', async (t) => {
  const s = await openFraud(t);
  for (const i of [0, 1]) await s.check(s.boxes()[i], false);
  assert.equal(s.approveButton().props.disabled, true);
  assert.equal(s.described(s.approveButton()), '모두 빼려면 반려해 주세요');
  await s.check(s.boxes()[1], true);
  assert.equal(s.approveButton().props.disabled, false);
});

const BLOCKED = [
  ['요약을 열람하지 않음', { summaryViewedAt: null }, {}, '사건 요약을 먼저 여세요'],
  ['요청한 사람', { requestedBy: { adminAccountId: 'admin-1', displayName: '수진', role: 'commander' }, canApprove: false }, {}, '요청한 분은 승인할 수 없습니다'],
  ['가명정보 취급자', {}, { designations: ['PSEUDONYM_HANDLER'] }, '가명정보 취급자는 승인할 수 없습니다'],
  ['서버가 막음', { canApprove: false }, {}, '서버가 이 요청을 승인할 수 없다고 판정했습니다'],
  ['요약이 없음', { fraudCaseSummary: null }, {}, '사건 요약을 연 뒤에 승인할 수 있습니다'],
];
for (const [name, over, me, why] of BLOCKED) {
  test(`UI-01 ${name}이면 승인 단추를 끄고 까닭을 이으며, 누르는 길로도 재인증 창을 열지 않고 대상은 글자로만 보인다`, async (t) => {
    const s = await openFraud(t, over, { me });
    await s.write('판단했다');
    assert.equal(s.approveButton().props.disabled, true);
    assert.equal(s.described(s.approveButton()), why);
    s.approveButton().props.onClick();
    await s.settle();
    assert.deepEqual([s.dialogs(), s.boxes().length, s.sent('approvals')], [0, 0, []]);
  });
}

test('F-04-15 앞서 본 다른 사건으로 돌아가도 적던 이유·뺀 대상·열린 재인증 창이 따라가지 않는다', async (t) => {
  const s = await openFraud(t, {}, { routes: { [`GET ${LIST}/ap-2`]: ok(fraud({ approvalId: 'ap-2', targetRef: 'case-2' })) } });
  await s.goTo('/cs/approvals/ap-2');
  await s.write('둘째 사건의 이유');
  await s.check(s.boxes()[0], false);
  await s.click(s.approveButton());
  assert.equal(s.dialogs(), 1);
  await s.goTo('/cs/approvals/ap-1');
  assert.ok(s.text().includes('case-1'));
  assert.deepEqual([s.all((n) => n.tag === 'textarea')[0].value, s.boxes().map((b) => b.props.checked), s.dialogs()], ['', [true, true], 0]);
});

test('UI-01 요약을 연 기록이 없다는 거절(409)이면 까닭과 [요약 다시 불러오기]를 함께 보이고, 누르면 다시 읽고 안내를 지운다', async (t) => {
  const s = await openFraud(t, {}, { routes: { [`POST ${ONE}/approvals`]: status(409, 'fraud-summary-not-viewed') } });
  await s.write('판단했다');
  await s.click(s.approveButton());
  await s.reauth();
  await s.until(() => s.alerts().includes('사건 요약을 연 기록이 없어 승인하지 못했습니다'), '알림');
  assert.equal(s.server.count('GET', ONE), 1);
  await s.click(s.button('요약 다시 불러오기'));
  assert.deepEqual([s.alerts(), s.server.count('GET', ONE)], ['', 2]);
});

test('UI-01 열람 시각이 없으면 [요약 다시 불러오기]로 상세를 다시 읽어 승인을 연다', async (t) => {
  const s = await openFraud(t, { summaryViewedAt: null });
  s.server.routes[`GET ${ONE}`] = ok(fraud());
  await s.click(s.button('요약 다시 불러오기'));
  assert.deepEqual([s.approveButton().props.disabled, s.server.count('GET', ONE), s.buttons('요약 다시 불러오기').length], [false, 2, 0]);
});

test('FE-T50 승인의 답을 듣지 못하면 처리됐는지 모른다고 알리고 다시 읽으며, 거절이면 읽지 않는다', async (t) => {
  for (const [name, answer, text, reads] of [['모름', offline, '처리되었는지 알 수 없습니다', 2], ['권한', status(403, 'fraud-approver-ineligible'), '승인 권한이 없습니다', 1], ['범위', status(422, 'approval-scope-invalid'), '승인 범위가 올바르지 않습니다', 1]]) {
    await t.test(name, async (t1) => {
      const s = await openFraud(t1, {}, { routes: { [`POST ${ONE}/approvals`]: answer } });
      await s.write('판단했다');
      await s.click(s.approveButton());
      await s.reauth();
      await s.until(() => s.alerts().includes(text), '알림');
      await s.settle();
      assert.deepEqual([s.server.count('GET', ONE), s.dialogs(), s.approveButton().props.disabled], [reads, 0, false]);
      // 적던 이유는 남고, 다시 보내려면 재인증을 새로 받아야 한다
      assert.equal(s.all((n) => n.tag === 'textarea')[0].value, '판단했다');
      await s.click(s.approveButton());
      assert.deepEqual([s.dialogs(), s.sent('approvals').length], [1, 1]);
    });
  }
});

test('UI-01 다시 읽지 못하면 앞서 읽은 요약으로 승인하지 못하게 막는다', async (t) => {
  const s = await openFraud(t, {}, { routes: { [`POST ${ONE}/rejections`]: ok(null) } });
  s.server.routes[`GET ${ONE}`] = status(403);
  await s.write('근거가 모자란다');
  await s.click(s.button('반려합니다'));
  await s.until(() => s.approveButton().props.disabled === true, '막힘');
  assert.equal(s.described(s.approveButton()), '지금 상태를 다시 읽지 못했습니다. 요약을 다시 불러온 뒤 판단해 주세요');
  assert.equal(s.buttons('요약 다시 불러오기').length, 1);
});

test('F04C ⑥ 목록은 실행 실패 줄도 상태와 상세 링크를 함께 보인다', async (t) => {
  const s = await openFraud(t);
  assert.deepEqual(s.all((n) => n.tag === 'a' && n.getAttribute('href')?.startsWith('/cs/approvals/')).map((n) => n.getAttribute('href')), ['/cs/approvals/ap-1', '/cs/approvals/ap-2']);
  assert.ok(s.text().includes('실행 실패'));
  const { query } = s.server.calls.find((c) => c.path === LIST);
  assert.ok(query.includes('PENDING_APPROVAL') && query.includes('FAILED'), query);
});

const OWN = { requestedBy: { adminAccountId: 'admin-1', displayName: '도윤', role: 'cs_lead' }, canApprove: false };
const INVESTIGATOR = { role: 'cs_lead', designations: ['FRAUD_INVESTIGATOR'] };

test('SCR-046 ⑦ 요청한 조사관은 반려 대신 사유를 적어 요청을 거두고, 사건 작업대로 갈 수 있다(d5 §7.7 요청자 본인)', async (t) => {
  const s = await openFraud(t, OWN, { me: INVESTIGATOR, routes: { [`POST ${ONE}/withdrawals`]: ok(fraud({ ...OWN, status: 'WITHDRAWN' })) } });
  assert.deepEqual([s.approveButton().props.disabled, s.buttons('반려합니다').length], [true, 0]);
  assert.deepEqual(s.all((n) => n.tag === 'a' && n.getAttribute('href') === '/investigations/case-1').length, 1);
  await s.click(s.button('요청 철회'));
  assert.equal(s.alerts(), '철회 사유를 1~1,000자로 적어 주세요');
  await s.write(' 증거를 더 모은다 ');
  s.server.routes[`GET ${ONE}`] = ok(fraud({ ...OWN, status: 'WITHDRAWN' }));
  await s.click(s.button('요청 철회'));
  await s.until(() => s.text().includes('요청한 분이 거둔 요청입니다'), '철회');
  assert.deepEqual(s.sent('withdrawals'), [{ body: { reason: '증거를 더 모은다' }, ifMatch: '"1"', token: null }]);
  assert.equal(s.buttons(/승인|철회|반려/).filter((b) => b.props.type !== undefined && /승인합니다|요청 철회|반려합니다/.test(String(b.children))).length, 0);
});

test('F04C ⑥ 실행에 실패한 조치의 상세는 같은 승인으로 다시 실행한다고 알린다', async (t) => {
  const s = await openFraud(t, { status: 'FAILED' });
  assert.ok(s.text().includes('같은 승인으로 다시 실행합니다'));
});

test('SCR-046 ⑦ 조사관 지정이 없는 승인자에게는 사건 작업대 링크가 없다', async (t) => {
  const s = await openFraud(t);
  assert.equal(s.all((n) => n.tag === 'a' && n.getAttribute('href')?.startsWith('/investigations')).length, 0);
});

test('SCR-046 ⑦ 먼저 처리된 요청(409)이면 지금 상태를 다시 읽어 옛 단추를 남기지 않는다', async (t) => {
  const s = await openFraud(t, {}, { routes: { [`POST ${ONE}/approvals`]: status(409, 'approval-not-pending') } });
  await s.write('판단했다');
  await s.click(s.approveButton());
  s.server.routes[`GET ${ONE}`] = ok(fraud({ status: 'REJECTED', canApprove: false }));
  await s.reauth();
  await s.until(() => s.text().includes('반려한 요청입니다'), '새 상태');
  assert.ok(s.alerts().includes('이미 처리됐거나'));
  assert.equal(s.buttons(/승인합니다|반려합니다/).length, 0);
});

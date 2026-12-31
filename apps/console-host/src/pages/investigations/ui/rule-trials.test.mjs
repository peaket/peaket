// SCR-070 ⑥ 규칙 돌려 보기(FX-T26·FX-T28, ADR-0701). 진짜 연결 화면을 열고 서버 대역이 받은 요청을 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { freshQueryClient, ok, open, serverOf, status, textOf } from '../../../shared/lib/test-render.mjs';

const E = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';
const TRIALS = `/v1/ops/events/${E}/fraud-rule-trials`;
const LIST = '/v1/ops/fraud-rule-trials/trial-1/clusters';
const VERDICT = '/v1/ops/fraud-rule-trial-clusters/row-1/verdicts';
const EVENT = { eventId: E, title: 'LUMEN 콘서트', startsAt: '2026-12-25T09:00:00.000Z', openAt: '2026-12-01T09:00:00.000Z', saleEndsAt: '2026-12-24T09:00:00.000Z', status: 'ON_SALE' };
const threshold = (name, current, min, max, integer = true) => ({ name, current, min, max, integer });
const RULES = { ruleVersion: 'fraud-rules-v1', thresholds: [threshold('syncWindowMs', 200, 50, 1000), threshold('paymentStrongMinAccounts', 3, 2, 10), threshold('timingPercent', 0.1, 0.01, 1, false)], remainingToday: 9, startable: 'READY' };
const RESULT = { baseClusterCount: 14, changedClusterCount: 11, addedCount: 2, droppedCount: 5, actionedCaseCount: 6, actionedCaseFound: 5, clearedCaseCount: 3, clearedCaseCaught: 0, unknownAddedCount: 2, verdicts: { fraud: 0, normal: 1, unknown: 1 } };
const trial = (over = {}) => ({ trialId: 'trial-1', eventId: E, snapshotVersion: 1, ruleVersion: 'fraud-rules-v1', changes: [{ name: 'paymentStrongMinAccounts', from: 3, to: 10 }], reason: '가족 예매가 걸려서', requestedBy: 'adm-me', requestedAt: '2026-12-30T00:00:00.000Z', finishedAt: '2026-12-30T00:03:00.000Z', status: 'DONE', failureReason: null, result: RESULT, listAvailable: true, ...over });
const row = (rowId, over = {}) => ({ rowId, kind: 'ADDED', accountCount: 2, members: [{ accountId: 'account-aaaaaa111111', ticketCount: 3 }, { accountId: 'account-bbbbbb222222', ticketCount: 3 }], signals: ['LINK_GRAPH'], sharedAttributes: ['PAYMENT_METHOD'], purchaseCount: 6, limitPerPerson: 4, scoreBand: 'HIGH', caseId: null, verdict: null, verdictAt: null, ...over });
const trialsPage = (items, rules = {}) => ok({ items, nextCursor: null, rules: { ...RULES, ...rules } });

async function openTrials(t, routes = {}, { role = 'cs_lead', wide = true } = {}) {
  const empty = ok({ items: [], nextCursor: null });
  const server = serverOf({
    'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'adm-me', displayName: '도윤', role, designations: ['FRAUD_INVESTIGATOR'], sessionId: 's' }),
    'GET /v1/ops/events': ok({ items: [EVENT], hasMore: false }),
    [`GET /v1/ops/events/${E}/fraud-overview`]: ok({ eventId: E, snapshot: null, latestRun: { generation: 1, status: 'DONE' }, rerunAllowed: false, summary: {}, cancelDeadlineAt: null, sourceExpiresAt: null }),
    'GET /v1/ops/fraud-clusters': empty,
    'GET /v1/ops/fraud-cases': empty,
    'GET /v1/ops/external-posts': empty,
    [`GET ${TRIALS}`]: trialsPage([trial()]),
    [`GET ${LIST}`]: ok({ items: [row('row-1'), row('row-2', { kind: 'DROPPED', caseId: 'case-aaaa1111' })] }),
    ...routes,
  });
  let router;
  const s = await open(t, {
    pathname: '/investigations',
    server,
    wide,
    screen: async () => {
      const { setLiveEvent } = await import('@/shared/api/live');
      setLiveEvent(null);
      const { ConnectedPage } = await import('./ConnectedPage.tsx');
      const client = await freshQueryClient();
      router = createMemoryRouter([{ path: '/investigations', element: createElement(ConnectedPage) }, { path: '/investigations/:caseId', element: createElement('p', null, '작업대') }], { initialEntries: [`/investigations?event=${E}`] });
      return createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router }));
    },
  });
  await s.settle();
  assert.equal(server.count('GET', TRIALS), 0, '탭을 열기 전에는 묻지 않는다');
  await s.click(s.all((n) => n.getAttribute('role') === 'tab' && textOf(n) === '규칙 돌려 보기')[0]);
  await s.settle();
  return Object.assign(s, { where: () => router.state.location.pathname });
}
const input = (s, label) => {
  const id = s.all((n) => n.tag === 'label' && textOf(n).startsWith(label))[0]?.getAttribute('for');
  return s.all((n) => n.getAttribute('id') === id)[0];
};
const writes = (s) => s.server.calls.filter((c) => c.method !== 'GET').map((c) => ({ method: c.method, path: c.path, body: JSON.parse(c.body ?? 'null'), hasKey: Boolean(c.headers['idempotency-key']) }));
const dialog = (s) => s.all((n) => n.getAttribute('role') === 'dialog').at(-1);

test('FX-T26 결과의 수와 늘 붙는 한계를 보이고, 코드 이름과 계정 번호 전체를 보이지 않는다', async (t) => {
  const s = await openTrials(t);
  const text = s.text();
  for (const shown of ['14 → 11 · 새로 걸림 2 · 빠짐 5', '6건 가운데 5건을 찾음 · 1건을 놓침', '3건 가운데 0건을 다시 거는 셈', '조사한 적이 없는 묶음 2개', '확인한 묶음 2 / 7 · 그 가운데 정상 50%', '결제 수단 하나를 함께 쓴 계정 수 3개 → 10개', '아무도 찾지 못한 부정 예매는 기록에 없어', '이 화면에서는 예매를 취소하거나 이용을 제한할 수 없습니다', '…111111', '연결 그래프']) assert.ok(text.includes(shown), shown);
  for (const code of ['paymentStrongMinAccounts', 'syncWindowMs', 'fraud-rules-v1', 'LINK_GRAPH', 'ADDED', 'account-aaaaaa']) assert.ok(!text.includes(code), code);
  assert.equal(s.buttons(/취소하기|이용 제한/).length, 0);
});

test('FX-T26 ⑥ 범위 밖 값과 빈 까닭은 보내지 않고, 바꾼 값만 숫자로 보낸다', async (t) => {
  const s = await openTrials(t, { [`POST ${TRIALS}`]: ok(trial({ trialId: 'trial-2', status: 'RUNNING', result: null, finishedAt: null, listAvailable: false })) });
  await s.click(s.button('지난 기록에 돌려 보기'));
  assert.match(s.alerts(), /바꿀 값을 하나 이상/);
  await s.change(input(s, '같은 때로 보는 시간'), '1001');
  await s.change(input(s, '돌리는 까닭'), '창을 넓혀 본다');
  await s.click(s.button('지난 기록에 돌려 보기'));
  assert.match(s.alerts(), /50ms~1,000ms 사이로/);
  assert.deepEqual(writes(s), []);
  await s.change(input(s, '같은 때로 보는 시간'), '');
  await s.change(input(s, '빠르다고 보는 비율'), '0.5');
  await s.click(s.button('지난 기록에 돌려 보기'));
  await s.settle();
  assert.deepEqual(writes(s), [{ method: 'POST', path: TRIALS, body: { thresholds: { timingPercent: 0.5 }, reason: '창을 넓혀 본다' }, hasKey: true }]);
  assert.equal(s.server.count('GET', TRIALS), 2);
});

test('FX-T26 ⑥ 꺼진 환경, 돌리는 중, 실패, 목록 만료를 가려 적는다', async (t) => {
  const s = await openTrials(t, { [`GET ${TRIALS}`]: status(403, 'fraud-rule-trial-disabled') });
  assert.ok(s.text().includes('이 환경에서는 규칙 돌려 보기를 쓸 수 없습니다'));
  const seen = async (items, rules) => (await openTrials(t, { [`GET ${TRIALS}`]: trialsPage(items, rules) })).text();
  const running = await seen([trial({ status: 'RUNNING', result: null, listAvailable: false })], { startable: 'IN_PROGRESS' });
  assert.match(running, /지난 기록으로 계산하고 있습니다/);
  assert.doesNotMatch(running, /지난 기록에 돌려 보기/);
  assert.match(await seen([trial({ status: 'FAILED', failureReason: 'BASE_MISMATCH', result: null, listAvailable: false })]), /저장된 후보 묶음과 달라 견줄 수 없습니다/);
  assert.match(await seen([trial({ listAvailable: false })], { startable: 'SOURCE_EXPIRED' }), /새로 돌릴 수 없습니다[^]*14 → 11[^]*결과 수만 남아 있습니다/);
});

test('FX-T28 ② 확인 결과를 고르면 그 줄에만 보내고 수를 다시 읽는다. 빠진 묶음에는 사건 만들기가 없다', async (t) => {
  const s = await openTrials(t, { [`POST ${VERDICT}`]: ok(row('row-1', { verdict: 'NORMAL' })) });
  await s.click(s.button('정상'));
  await s.settle();
  assert.deepEqual(writes(s), [{ method: 'POST', path: VERDICT, body: { verdict: 'NORMAL' }, hasKey: false }]);
  assert.deepEqual([TRIALS, LIST].map((path) => s.server.count('GET', path)), [2, 2]);
  assert.equal(s.buttons('사건 만들기').length, 1);
  await s.click(s.button(/^빠짐 1/));
  assert.equal(s.buttons('사건 만들기').length, 0);
  assert.ok(s.text().includes('사건 …aaaa1111'));
});

test('FX-T28 ③ [사건 만들기]는 출처를 알리는 확인 창을 거쳐 걸린 줄로 만들고 작업대로 간다', async (t) => {
  const s = await openTrials(t, { 'POST /v1/ops/fraud-cases': ok({ caseId: 'case-new' }) });
  await s.click(s.button('사건 만들기'));
  assert.match(textOf(dialog(s)), /아직 채택하지 않은 규칙으로 찾은 묶음입니다/);
  await s.change(dialog(s).querySelector('select'), 'LIMIT_EVASION');
  await s.click(s.button('사건을 만들고 조사를 시작합니다'));
  await s.settle();
  assert.deepEqual(writes(s).map((w) => w.body), [{ ruleTrialClusterId: 'row-1', reasonCategory: 'LIMIT_EVASION' }]);
  assert.equal(s.where(), '/investigations/case-new');
});

test('FX-T26 결정 남기기는 commander에게만 보이고, 이 시험을 계기로 보낸다', async (t) => {
  assert.equal((await openTrials(t)).buttons('결정 남기기').length, 0);
  const s = await openTrials(t, { 'POST /v1/ops/decisions': ok({ decisionId: 'd-1' }) }, { role: 'commander' });
  await s.click(s.button('결정 남기기'));
  await s.change(input(s, '무엇을 보았나'), '가족 예매가 빠졌다');
  await s.change(input(s, '무엇을 하기로 했나'), '다음 회차부터 10개로 올린다');
  await s.change(input(s, '소명이 인정되는 비율'), '10');
  await s.click(s.button('결정을 남깁니다'));
  await s.settle();
  assert.deepEqual(writes(s).map((w) => w.body), [{ eventId: E, fraudRuleTrialId: 'trial-1', kind: 'BOT_POLICY', evidenceStrength: 'WEAK', summary: '가족 예매가 빠졌다', decision: '다음 회차부터 10개로 올린다', expectedEffect: { metric: 'fraud_appeal_acceptance_rate', target: '<=0.1', checkAfterEvents: 2 } }]);
});

test('FX-T26 휴대폰에서는 결과만 보고, 돌리기와 사건 만들기는 큰 화면으로 안내한다', async (t) => {
  const s = await openTrials(t, {}, { wide: false });
  assert.ok(s.text().includes('14 → 11'));
  assert.equal(s.buttons(/돌려 보기$|사건 만들기/).filter((b) => b.getAttribute('role') !== 'tab').length, 0);
  assert.ok(s.text().includes('태블릿이나 데스크톱에서 합니다'));
});

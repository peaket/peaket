// SCR-071 사건 작업대의 읽기(FE-T50, LCH-310, UI-03, ADR-0600). 진짜 연결 화면을 라우터 아래에 열고 서버 대역이 받은 요청을 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { freshQueryClient, held, offline, ok, open, serverOf, status, textOf } from '../../../shared/lib/test-render.mjs';
import { leaveAndReturn } from '../../../shared/lib/test-focus.mjs';

const ONE = '/v1/ops/fraud-cases/case-1';
const BUNDLES = '/v1/ops/evidence-bundles';
const fraudCase = (over = {}) => ({ caseId: 'case-1', eventId: 'event-1', status: 'INVESTIGATING', reasonCategory: 'MACRO_BOT', version: 3, members: [], events: [], investigatorOpinion: '첫 의견', cancelDeadlineAt: '2027-01-01T00:00:00.000Z', ...over });

async function openCase(t, routes = {}) {
  const server = serverOf({
    [`GET ${ONE}`]: ok(fraudCase()),
    [`GET ${ONE}/appeals`]: ok({ items: [] }),
    [`GET ${ONE}/graph`]: ok({ nodes: [{ nodeId: 'ip-1', kind: 'IP', label: '203.0.113.x' }], edges: [], truncated: false }),
    [`GET ${BUNDLES}`]: ok({ items: [], nextCursor: null }),
    ...routes,
  });
  let client;
  let router;
  const s = await open(t, {
    pathname: '/investigations/case-1',
    server,
    wide: true,
    screen: async () => {
      const { ConnectedPage } = await import('./ConnectedPage.tsx');
      client = await freshQueryClient();
      router = createMemoryRouter([{ path: '/investigations/:caseId', element: createElement(ConnectedPage) }], { initialEntries: ['/investigations/case-1'] });
      return createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router }));
    },
  });
  await s.until(() => !s.text().includes('불러오는 중입니다'), '읽기');
  return Object.assign(s, { client, goTo: async (to) => { await router.navigate(to); await s.settle(); } });
}

test('FE-T50 사건을 열면 사건·그래프·증거 묶음을 1번씩 묻고, 창으로 돌아와도 다시 묻지 않아 쓰던 의견이 남는다', async (t) => {
  const s = await openCase(t);
  const opinion = () => s.all((n) => n.getAttribute('aria-label') === '조사관 의견')[0];
  assert.equal(opinion().value, '첫 의견');
  await s.change(opinion(), '쓰던 의견');
  await leaveAndReturn(s);
  assert.equal(opinion().value, '쓰던 의견');
  assert.deepEqual([ONE, `${ONE}/graph`, BUNDLES].map((path) => s.server.count('GET', path)), [1, 1, 1]);
});

test('LCH-310 그래프만 읽지 못하면 그 자리에 까닭을 두고 나머지를 그린다', async (t) => {
  const s = await openCase(t, { [`GET ${ONE}/graph`]: status(403) });
  assert.ok(s.text().includes('사건 작업대'));
  assert.ok(s.text().includes('그래프 없음'));
});

test('UI-03 사유를 남기고 연 IP 원문은 캐시에 들어가지 않는다', async (t) => {
  const s = await openCase(t, { [`POST ${ONE}/ip-reveals`]: ok({ items: [{ nodeId: 'ip-1', ip: '203.0.113.77' }] }) });
  await s.check(s.all((n) => n.tag === 'input' && n.getAttribute('type') === 'checkbox')[0]);
  await s.change(s.all((n) => n.getAttribute('aria-label') === 'IP 원문 사유')[0], '분쟁 조사 때문에 확인합니다');
  await s.click(s.button('IP 원문 열기'));
  await s.until(() => s.text().includes('203.0.113.77'), '원문');
  assert.ok(!JSON.stringify(s.client.getQueryCache().getAll().map((q) => q.state.data)).includes('203.0.113.77'));
  assert.ok(!JSON.stringify(s.client.getMutationCache().getAll().map((m) => m.state.data ?? null)).includes('203.0.113.77'));
});

const TWO = '/v1/ops/fraud-cases/case-2';
const secondCase = {
  [`GET ${TWO}`]: ok(fraudCase({ caseId: 'case-2', investigatorOpinion: '둘째 의견' })),
  [`GET ${TWO}/appeals`]: ok({ items: [] }),
  [`GET ${TWO}/graph`]: ok({ nodes: [], edges: [], truncated: false }),
};
const labeled = (s, label) => s.all((n) => n.getAttribute('aria-label') === label)[0];
const checkbox = (s, label) => s.all((n) => n.tag === 'label' && textOf(n).includes(label)).map((n) => n.children.find((c) => c.tag === 'input')).at(-1);
const writesOf = (s) => s.server.calls.filter((c) => c.method !== 'GET').map((c) => ({ path: c.path, body: JSON.parse(c.body), ifMatch: c.headers['if-match'] ?? null, hasKey: Boolean(c.headers['idempotency-key']) }));
const member = (over = {}) => ({ accountId: 'acc-1', ticketCount: 2, appealResult: 'REJECTED', addedBy: 'SYSTEM', removed: false, lockExpiresAt: null, ...over });
const bundle = (over = {}) => ({ bundleId: 'b-1', caseId: 'case-1', status: 'SEALED', holdReason: 'OBJECTION', holdEndRequest: null, ...over });

async function openIp(s) {
  await s.check(checkbox(s, '203.0.113.x'));
  await s.change(labeled(s, 'IP 원문 사유'), '분쟁 조사 때문에 확인합니다');
  await s.click(s.button('IP 원문 열기'));
}

test('UI-03 연 IP 원문은 [원문 숨기기]와 다른 사건으로 옮길 때 화면과 상태에서 사라진다', async (t) => {
  const s = await openCase(t, { ...secondCase, [`POST ${ONE}/ip-reveals`]: ok({ items: [{ nodeId: 'ip-1', ip: '203.0.113.77' }] }) });
  await openIp(s);
  assert.ok(s.text().includes('203.0.113.77'));
  await s.click(s.button('원문 숨기기'));
  assert.ok(!s.remembers('203.0.113.77'));
  await s.click(s.button('IP 원문 열기'));
  assert.ok(s.text().includes('203.0.113.77'));
  await s.goTo('/investigations/case-2');
  await s.until(() => s.text().includes('case-2'), '둘째 사건');
  assert.ok(!s.remembers('203.0.113.77'));
});

test('UI-03 IP 원문의 답이 다른 사건을 연 뒤에 오면 버린다', async (t) => {
  const late = held(ok({ items: [{ nodeId: 'ip-1', ip: '203.0.113.77' }] }));
  const s = await openCase(t, { ...secondCase, [`POST ${ONE}/ip-reveals`]: late });
  await openIp(s);
  await s.goTo('/investigations/case-2');
  late.release();
  await s.settle();
  assert.ok(s.text().includes('case-2'));
  assert.ok(!s.remembers('203.0.113.77'));
});

test('LCH-310 다른 사건을 열면 앞 사건에 쓰던 메모·사유·뺄 계정·알림이 남지 않고, 의견은 그 사건의 글이다', async (t) => {
  const s = await openCase(t, { ...secondCase, [`GET ${ONE}`]: ok(fraudCase({ members: [member()] })), [`GET ${TWO}`]: ok(fraudCase({ caseId: 'case-2', investigatorOpinion: '둘째 의견', members: [member()] })) });
  await s.click(s.button('정상 종료'));
  assert.ok(s.alerts().includes('사유를 적어 주세요'));
  await s.change(labeled(s, '사건 메모'), '앞 사건의 메모');
  await s.change(labeled(s, '메모·사유'), '앞 사건의 사유');
  await s.check(checkbox(s, '이 계정 빼기'));
  await s.goTo('/investigations/case-2');
  await s.until(() => s.text().includes('case-2'), '둘째 사건');
  assert.deepEqual([labeled(s, '사건 메모').value, labeled(s, '메모·사유').value, checkbox(s, '이 계정 빼기').props.checked, s.alerts(), labeled(s, '조사관 의견').value], ['', '', false, '', '둘째 의견']);
});

test('LCH-310 사건 고치기는 바꾼 칸만 읽은 판과 함께 보내고, 끝나면 적은 판단을 비우고 다시 읽는다', async (t) => {
  const s = await openCase(t, { [`GET ${ONE}`]: ok(fraudCase({ members: [member({ appealResult: 'SUBMITTED' })] })), [`PATCH ${ONE}`]: ok(fraudCase({ version: 4 })) });
  await s.click(s.button('사건 고치기'));
  assert.ok(s.alerts().includes('바꿀 내용을 적어 주세요'));
  await s.change(labeled(s, '계정 1 소명 판단'), 'REJECTED');
  await s.change(labeled(s, '사건 메모'), ' 근거가 없다 ');
  await s.check(checkbox(s, '이 계정 빼기'));
  await s.click(s.button('사건 고치기'));
  assert.deepEqual(writesOf(s).map(({ path, ifMatch, body }) => ({ path, ifMatch, body })), [{ path: ONE, ifMatch: '"3"', body: { note: '근거가 없다', removeMembers: [{ accountId: 'acc-1', reason: '근거가 없다' }], appealDecisions: [{ accountId: 'acc-1', decision: 'REJECTED', reason: '근거가 없다' }] } }]);
  assert.deepEqual([labeled(s, '사건 메모').value, labeled(s, '계정 1 소명 판단').value, s.server.count('GET', ONE)], ['', '', 2]);
});

test('LCH-310 먼저 고친 사건(412)이면 까닭을 알리고 쓰던 글을 남긴다', async (t) => {
  const s = await openCase(t, { [`PATCH ${ONE}`]: status(412, 'precondition-failed') });
  await s.change(labeled(s, '조사관 의견'), '고친 의견');
  await s.click(s.button('사건 고치기'));
  assert.ok(s.alerts().includes('다른 조사관이 먼저 고쳤습니다'));
  assert.deepEqual([labeled(s, '조사관 의견').value, s.server.count('GET', ONE)], ['고친 의견', 1]);
});

test('LCH-310 소명 요청은 대화상자에서만 보내고, 보내는 동안 단추를 막고, 끝나면 닫는다', async (t) => {
  const sending = held(ok({}));
  const s = await openCase(t, { [`GET ${ONE}`]: ok(fraudCase({ cancelDeadlineAt: '2099-01-01T00:00:00.000Z', members: [member({ appealResult: 'NOT_REQUESTED' })] })), [`POST ${ONE}/appeal-requests`]: sending });
  await s.click(s.button('소명 요청'));
  assert.deepEqual(s.server.writes(), []);
  await s.click(s.button('소명을 요청하고 양도를 잠급니다'));
  assert.equal(s.button('보내는 중…').props.disabled, true);
  assert.equal(s.button('조치 요청').props.disabled, true);
  sending.release();
  await s.until(() => s.alerts().includes('소명을 요청하고 양도를 잠갔습니다.'), '알림');
  assert.deepEqual(s.all((n) => n.getAttribute('role') === 'dialog'), []);
  const [{ body, hasKey }, ...rest] = writesOf(s);
  assert.deepEqual([body.accountIds, body.reasonCategories, hasKey, rest.length], [['acc-1'], ['MACRO_BOT'], true, 0]);
});

test('LCH-310 소명 요청의 답을 듣지 못하면 대화상자를 두고 처리됐는지 모른다고 알린 뒤 다시 읽는다', async (t) => {
  const s = await openCase(t, { [`GET ${ONE}`]: ok(fraudCase({ cancelDeadlineAt: '2099-01-01T00:00:00.000Z', members: [member({ appealResult: 'NOT_REQUESTED' })] })), [`POST ${ONE}/appeal-requests`]: offline });
  await s.click(s.button('소명 요청'));
  await s.click(s.button('소명을 요청하고 양도를 잠급니다'));
  await s.until(() => s.alerts().includes('처리되었는지 알 수 없습니다'), '모름 알림');
  assert.ok(s.alerts().includes('소명을 요청하지 못했습니다. 화면 위 안내를 확인해 주세요'));
  assert.equal(s.server.count('GET', ONE), 2);
});

test('LCH-310 조치 요청은 고를 수 있는 계정만 보내고, 조치 종류를 바꾸면 고른 계정을 처음으로 되돌린다', async (t) => {
  const s = await openCase(t, { [`GET ${ONE}`]: ok(fraudCase({ cancelDeadlineAt: '2099-01-01T00:00:00.000Z', members: [member(), member({ accountId: 'acc-2', appealResult: 'ACCEPTED' }), member({ accountId: 'acc-3' })] })), [`POST ${ONE}/action-requests`]: ok({}) });
  const targets = () => s.all((n) => n.tag === 'fieldset')[0].querySelectorAll('input').map((n) => [n.props.checked, n.props.disabled]);
  const kind = () => s.all((n) => n.tag === 'select').find((n) => textOf(n).includes('표 취소와 환급'));
  assert.deepEqual(targets(), [[true, false], [false, true], [true, false]]);
  await s.check(s.all((n) => n.tag === 'fieldset')[0].querySelectorAll('input')[0], false);
  await s.change(kind(), 'RESTRICT');
  await s.change(kind(), 'CANCEL_TICKETS');
  assert.deepEqual(targets(), [[true, false], [false, true], [true, false]]);
  await s.check(s.all((n) => n.tag === 'fieldset')[0].querySelectorAll('input')[0], false);
  await s.change(labeled(s, '메모·사유'), '표를 사들였다');
  await s.click(s.button('조치 요청'));
  assert.deepEqual(writesOf(s), [{ path: `${ONE}/action-requests`, ifMatch: null, hasKey: true, body: { fraudAction: 'CANCEL_TICKETS', accountIds: ['acc-3'], reason: '표를 사들였다' } }]);
  assert.ok(s.alerts().includes('다른 승인자가 승인 업무에서 확인해야 실행됩니다'));
});

test('LCH-310 증거 묶음을 만들면 소명·조치의 사유를 싣고, 그래프를 못 읽은 사건이 다시 읽는 동안에도 쓰던 글이 남는다', async (t) => {
  const s = await openCase(t, { [`GET ${ONE}/graph`]: status(403), [`POST ${ONE}/evidence-bundles`]: ok({}) });
  await s.change(labeled(s, '메모·사유'), '고소 준비');
  await s.change(labeled(s, '사건 메모'), '쓰던 메모');
  const again = held(status(403));
  s.server.routes[`GET ${ONE}/graph`] = again;
  await s.click(s.button('증거 묶음 만들기'));
  assert.equal(s.text(), '불러오는 중입니다');
  again.release();
  await s.until(() => s.text().includes('그래프 없음'), '다시 읽기');
  assert.deepEqual(writesOf(s).map((w) => w.body), [{ reason: '고소 준비' }]);
  assert.deepEqual([labeled(s, '메모·사유').value, labeled(s, '사건 메모').value], ['고소 준비', '쓰던 메모']);
});

test('LCH-310 보존 이유를 바꾸면 그 묶음의 근거만 비우고, 내보내기는 서버가 준 이름으로 내려받는다', async (t) => {
  const s = await openCase(t, {
    [`GET ${BUNDLES}`]: ok({ items: [bundle(), bundle({ bundleId: 'b-2' }), bundle({ bundleId: 'b-3', caseId: 'case-9' })], nextCursor: null }),
    [`POST ${BUNDLES}/b-1/hold-changes`]: ok({}),
    [`POST ${BUNDLES}/b-1/exports`]: () => new Response(JSON.stringify({ documentId: 'd-1' }), { status: 200, headers: { 'content-type': 'application/json', 'content-disposition': 'attachment; filename="complaint-7.json"' } }),
  });
  assert.ok(!s.text().includes('b-3'), '다른 사건의 묶음은 보이지 않는다');
  const basis = (i) => s.all((n) => n.tag === 'input' && n.getAttribute('maxLength') === '500')[i];
  await s.change(basis(0), '분쟁이 접수됐다');
  await s.change(basis(1), '둘째 근거');
  await s.click(s.button('보존 이유 바꾸기'));
  assert.deepEqual([basis(0).value, basis(1).value], ['', '둘째 근거']);
  await s.click(s.button('고소·고발용 요약'));
  assert.ok(s.alerts().includes('사유를 적어 주세요'));
  await s.change(s.all((n) => n.tag === 'input' && n.getAttribute('maxLength') === '1000')[0], '경찰 제출');
  await s.click(s.button('고소·고발용 요약'));
  assert.deepEqual(s.downloads.map((d) => d.name), ['complaint-7.json']);
  assert.deepEqual(writesOf(s).map(({ path, body, hasKey }) => [path, body, hasKey]), [
    [`${BUNDLES}/b-1/hold-changes`, { holdReason: 'DISPUTE', basis: '분쟁이 접수됐다' }, true],
    [`${BUNDLES}/b-1/exports`, { kind: 'COMPLAINT', reason: '경찰 제출' }, true],
  ]);
});

test('LCH-310 조사관 지정이 없으면(403) 안내만 보인다', async (t) => {
  const s = await openCase(t, { [`GET ${ONE}`]: status(403) });
  assert.ok(s.alerts().includes('이 화면을 볼 권한이 없습니다'));
  assert.equal(s.buttons('사건 고치기').length, 0);
});

test('LCH-310 증거 묶음 만들기는 답을 기다리는 동안 한 번만 나가고, 답을 듣지 못해 다시 누르면 같은 멱등 키를 쓴다', async (t) => {
  const bundles = `POST ${ONE}/evidence-bundles`;
  const answer = held(status(503));
  const s = await openCase(t, { [bundles]: answer });
  const make = () => s.button(/증거 묶음 만들기/);
  await s.click(make());
  await s.click(make());
  answer.release();
  await s.until(() => !make().props.disabled, '실패');
  const keys = () => s.server.calls.filter((c) => `${c.method} ${c.path}` === bundles).map((c) => c.headers['idempotency-key']);
  assert.equal(keys().length, 1, '묶음이 두 번 만들어진다');
  s.server.routes[bundles] = ok({ bundleId: 'b-9' });
  await s.click(make());
  await s.settle();
  await s.until(() => keys().length === 2, '다시 보냄');
  assert.equal(new Set(keys()).size, 1);
});

test('SCR-071 소명·이의·진술의 글을 계정 옆에 보이고, 낸 것만 판단하게 한다(ADR-0625)', async (t) => {
  const member = (accountId, over) => ({ accountId, ticketCount: 1, signals: [], addedBy: 'SYSTEM', removed: false, appealResult: 'PENDING', objectionResult: 'NONE', ...over });
  const appeal = (appealId, accountId, type, body) => ({ appealId, accountId, type, submittedAt: '2026-12-28T01:00:00.000Z', body, bodyUnavailable: body === null });
  const s = await openCase(t, {
    [`GET ${ONE}`]: ok(fraudCase({ members: [member('a1', { appealResult: 'SUBMITTED' }), member('a2', { appealResult: 'REJECTED', objectionResult: 'SUBMITTED' }), member('a3')] })),
    [`GET ${ONE}/appeals`]: ok({ items: [appeal('p1', 'a1', 'APPEAL', '가족 표입니다'), appeal('p2', 'a2', 'OBJECTION', null), appeal('p3', 'other', 'HOLDER_STATEMENT', '친구에게 받았습니다')] }),
  });
  assert.match(s.text(), /가족 표입니다/);
  assert.match(s.text(), /글을 읽지 못했습니다/);
  assert.match(s.text(), /받은 분 진술[^]*친구에게 받았습니다/);
  const selects = s.all((n) => n.tag === 'select').map((n) => n.getAttribute('aria-label'));
  assert.deepEqual(selects.filter((x) => /판단$/.test(x)), ['계정 1 소명 판단', '계정 2 이의 판단']);
});

test('SCR-071 소명 글만 읽지 못하면 그 자리에 알리고 나머지를 그린다(ADR-0625)', async (t) => {
  const s = await openCase(t, { [`GET ${ONE}/appeals`]: status(503) });
  assert.match(s.text(), /소명 글을 읽지 못했습니다/);
  assert.match(s.text(), /사건 작업대/);
});

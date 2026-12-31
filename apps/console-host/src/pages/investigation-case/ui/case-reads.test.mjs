// SCR-071 사건 작업대의 읽기와 쓰기(FE-T50, LCH-310, UI-03, ADR-0600). 진짜 연결 화면을 라우터 아래에 열고 서버 대역이 받은 요청을 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { createMemoryRouter, RouterProvider } from 'react-router';
import { freshQueryClient, held, offline, ok, open, optionsOf, serverOf, status, textOf } from '../../../shared/lib/test-render.mjs';
import { leaveAndReturn } from '../../../shared/lib/test-focus.mjs';

const ONE = '/v1/ops/fraud-cases/case-1';
const TWO = '/v1/ops/fraud-cases/case-2';
const CLUSTER = '/v1/ops/fraud-clusters/cluster-1';
const BUNDLES = '/v1/ops/evidence-bundles';
const POSTS = '/v1/ops/external-posts';
const HOUR = 3_600_000;
const inMs = (ms) => new Date(Date.now() + ms).toISOString();
const fraudCase = (over = {}) => ({ caseId: 'case-1', eventId: 'event-1', clusterId: 'cluster-1', status: 'INVESTIGATING', reasonCategory: 'MACRO_BOT', assigneeId: 'adm-me', version: 3, members: [], events: [], investigatorOpinion: '첫 의견', cancelDeadlineAt: '2099-01-01T00:00:00.000Z', createdAt: '2026-12-01T00:00:00.000Z', approvalId: null, ...over });
const member = (n, over = {}) => ({ accountId: `acc-${n}`, ticketCount: 2, signals: ['LINK_GRAPH'], appealResult: 'NOT_REQUESTED', objectionResult: 'NONE', appealNotice: { status: 'ANSWERED', deliveredAt: null }, addedBy: 'SYSTEM', removed: false, lockExpiresAt: null, restrictedUntil: null, ...over });
const event = (seq, kind, detail = null, over = {}) => ({ seq, kind, actorId: 'adm-me', note: null, detail, occurredAt: '2026-12-02T00:00:00.000Z', ...over });
const bundle = (over = {}) => ({ bundleId: 'b-1', caseId: 'case-1', status: 'SEALED', holdReason: 'OBJECTION', holdEndRequest: null, holdEndedAt: null, createdAt: '2026-12-03T00:00:00.000Z', ...over });
const page = (items) => ok({ items, nextCursor: null });
const GRAPH = { nodes: [{ nodeId: 'n-1', kind: 'ACCOUNT', label: 'acc-1', inCluster: true }, { nodeId: 'n-9', kind: 'ACCOUNT', label: 'acc-9', inCluster: false }, { nodeId: 'ip-1', kind: 'IP', label: '203.0.113.0/24', inCluster: false }], edges: [{ from: 'n-1', to: 'ip-1', kind: 'IP', firstSeenAt: '2026-12-01T00:00:00.000Z', lastSeenAt: '2026-12-01T01:00:00.000Z', count: 1 }], truncated: false };

const stepAt = (step, atMs, over = {}) => ({ step, atMs, tookMs: null, fast: false, togetherCount: 0, ...over });
const STEP_TIMES = {
  saleStartsAt: '2026-12-01T00:00:00.000Z',
  baselines: [{ step: 'ADMIT', journeyCount: 400, p1Ms: 1_000, p50Ms: 60_000, p99Ms: 180_000 }, { step: 'SALE', journeyCount: 12, p1Ms: null, p50Ms: null, p99Ms: null }],
  accounts: [
    { accountId: 'acc-2', purchaseCount: 1, limitPerPerson: 4, journeyCount: 1, steps: [stepAt('HOLD_TRY', 72_800)] },
    { accountId: 'acc-1', purchaseCount: 3, limitPerPerson: 4, journeyCount: 2, steps: [stepAt('QUEUE_ENTER', -400), stepAt('ADMIT', 72_000, { tookMs: 72_400 }), stepAt('HOLD_TRY', 72_900, { tookMs: 900, fast: true, togetherCount: 5 }), stepAt('SALE', 104_800)] },
  ],
  truncated: false,
};

async function openCase(t, routes = {}, { role = 'cs_lead', me = 'adm-me', wide = true } = {}) {
  const server = serverOf({
    'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: me, displayName: '도윤', role, designations: ['FRAUD_INVESTIGATOR'], sessionId: 's' }),
    'GET /v1/ops/events': ok({ items: [{ eventId: 'event-1', title: 'LUMEN 콘서트', startsAt: '2026-12-25T09:00:00.000Z' }], hasMore: false }),
    [`GET ${ONE}`]: ok(fraudCase()),
    [`GET ${ONE}/appeals`]: ok({ items: [] }),
    [`GET ${ONE}/graph`]: ok(GRAPH),
    [`GET ${ONE}/step-times`]: ok(STEP_TIMES),
    [`GET ${CLUSTER}`]: ok({ clusterId: 'cluster-1', scoreBand: 'HIGH', purchaseCount: 27, limitPerPerson: 4, sharedAttributes: ['PAYMENT_METHOD', 'DEVICE'], signals: ['VELOCITY'] }),
    [`GET ${BUNDLES}`]: page([]),
    [`GET ${POSTS}`]: page([]),
    ...routes,
  });
  let client;
  let router;
  const s = await open(t, {
    pathname: '/investigations/case-1',
    server,
    wide,
    screen: async () => {
      const { ConnectedPage } = await import('./ConnectedPage.tsx');
      client = await freshQueryClient();
      router = createMemoryRouter([{ path: '/investigations/:caseId', element: createElement(ConnectedPage) }], { initialEntries: ['/investigations/case-1'] });
      return createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router }));
    },
  });
  await s.until(() => !s.text().includes('불러오는 중입니다'), '읽기');
  await s.settle();
  return Object.assign(s, { client, goTo: async (to) => { await router.navigate(to); await s.settle(); } });
}

/** 이름표의 글로 칸을 찾는다(label이 감싸거나 htmlFor로 가리킨다) */
function field(s, label) {
  const found = s.all((n) => n.tag === 'label' && textOf(n).startsWith(label)).at(-1);
  assert.ok(found, `[${label}] 칸이 없다`);
  const id = found.getAttribute('for');
  return id ? s.all((n) => n.getAttribute('id') === id)[0] : found.querySelector('input,textarea,select');
}
const dialog = (s) => s.all((n) => n.getAttribute('role') === 'dialog').at(-1);
const writesOf = (s) => s.server.calls.filter((c) => c.method !== 'GET').map((c) => ({ path: c.path, body: JSON.parse(c.body ?? 'null'), ifMatch: c.headers['if-match'] ?? null, hasKey: Boolean(c.headers['idempotency-key']) }));
const objected = { status: 'OBJECTED', members: [member(1, { appealResult: 'REJECTED', objectionResult: 'SUBMITTED' }), member(2, { appealResult: 'REJECTED', objectionResult: 'SUBMITTED' })] };
const askable = { status: 'APPEAL_PENDING', approvalId: null, appealDueAt: inMs(-HOUR) };

test('FE-T50 사건을 열면 자료마다 한 번씩만 묻고(접속기록이 남는다), 창으로 돌아와도 다시 묻지 않아 쓰던 의견이 남는다', async (t) => {
  const s = await openCase(t);
  assert.equal(field(s, '조사관 의견').value, '첫 의견');
  await s.change(field(s, '조사관 의견'), '쓰던 의견');
  await leaveAndReturn(s);
  assert.equal(field(s, '조사관 의견').value, '쓰던 의견');
  assert.deepEqual([ONE, `${ONE}/graph`, `${ONE}/step-times`, `${ONE}/appeals`, CLUSTER, BUNDLES, POSTS].map((path) => s.server.count('GET', path)), [1, 1, 1, 1, 1, 1, 1]);
});

test('SCR-071 머리와 요약은 코드·계정 ID 대신 글을 보인다', async (t) => {
  const s = await openCase(t, { [`GET ${ONE}`]: ok(fraudCase({ members: [member(1)], events: [event(1, 'CREATED', { reasonCategory: 'MACRO_BOT' }), event(2, 'NEW_KIND'), event(3, 'MEMBER_REMOVED', { accountId: 'acc-1', reason: '가족 계정' })] })) });
  const text = s.text();
  for (const shown of ['LUMEN 콘서트', '자동화 프로그램', '구매 27 / 한도 4', '결제 수단·기기', '속도 규칙', '사건을 만들고 조사를 시작함', '계정 1 · 묶음에서 뺌', '가족 계정', '그 밖의 기록']) assert.ok(text.includes(shown), shown);
  for (const code of ['MACRO_BOT', 'VELOCITY', 'NEW_KIND', 'INVESTIGATING', 'acc-1', '2026-12-02T']) assert.ok(!text.includes(code), code);
});

test('LCH-310 그래프·증거 저장소·소명 글을 읽지 못해도 그 자리에만 알리고 사건은 그대로 쓴다', async (t) => {
  // 증거 저장소가 없는 환경은 묶음과 게시물 경로가 404다. 사건이 없다고 하지 않는다
  const s = await openCase(t, { [`GET ${ONE}`]: ok(fraudCase({ status: 'ACTIONED' })), [`GET ${ONE}/graph`]: status(410, 'investigation-source-expired'), [`GET ${ONE}/appeals`]: status(503), [`GET ${BUNDLES}`]: status(404, 'not-found'), [`GET ${POSTS}`]: status(404, 'not-found') });
  assert.ok(s.text().includes('사건 작업대'));
  assert.ok(!s.text().includes('사건을 찾을 수 없습니다'));
  assert.match(s.alerts(), /보존 기간이 지났습니다/);
  assert.match(s.alerts(), /소명 글을 읽지 못했습니다/);
  assert.ok(s.text().includes('증거 저장소가 연결되지 않아'));
});

test('LCH-310 조사관 지정이 없으면(403) 안내만, 없는 사건(404)이면 없다고 보인다', async (t) => {
  const s = await openCase(t, { [`GET ${ONE}`]: status(403, 'investigator-required') });
  assert.match(s.alerts(), /이 화면을 볼 권한이 없습니다[^]*부정 거래 조사관 지정/);
  s.server.routes[`GET ${TWO}`] = status(404, 'not-found');
  await s.goTo('/investigations/case-2');
  assert.match(s.alerts(), /사건을 찾을 수 없습니다/);
});

const selectIp = async (s) => {
  await s.click(s.button('표로 보기'));
  await s.click(s.button('203.0.113.0/24 고르기'));
  await s.click(s.button('원문 열기'));
};
const REVEAL = `POST ${ONE}/ip-reveals`;
const revealed = ok({ items: [{ nodeId: 'ip-1', ip: '203.0.113.77' }] });

test('UI-03 IP 원문은 5자 이상 사유를 적어야 열리고, 연 원문은 캐시에 들어가지 않으며 숨기면 화면과 상태에서 사라진다', async (t) => {
  const s = await openCase(t, { [REVEAL]: revealed });
  await selectIp(s);
  await s.click(s.button('사유를 남기고 원문을 엽니다'));
  assert.deepEqual(s.server.writes(), []);
  await s.change(field(s, '열람 사유'), '분쟁 조사 때문에 확인합니다');
  await s.click(s.button('사유를 남기고 원문을 엽니다'));
  await s.until(() => s.text().includes('203.0.113.77'), '원문');
  assert.deepEqual(writesOf(s).map((w) => w.body), [{ nodeIds: ['ip-1'], reason: '분쟁 조사 때문에 확인합니다' }]);
  const cached = [...s.client.getQueryCache().getAll().map((q) => q.state.data), ...s.client.getMutationCache().getAll().map((m) => m.state.data)];
  assert.ok(!JSON.stringify(cached).includes('203.0.113.77'));
  await s.click(s.button('원문 숨기기'));
  assert.ok(!s.remembers('203.0.113.77'));
});

test('UI-03 IP 원문의 답이 다른 사건을 연 뒤에 오면 버리고, 앞 사건에 쓰던 글도 남지 않는다', async (t) => {
  const late = held(revealed);
  const s = await openCase(t, { [REVEAL]: late, [`GET ${TWO}`]: ok(fraudCase({ caseId: 'case-2', investigatorOpinion: '둘째 의견' })), [`GET ${TWO}/appeals`]: ok({ items: [] }), [`GET ${TWO}/graph`]: ok(GRAPH) });
  await s.change(field(s, '새 메모'), '앞 사건의 메모');
  await selectIp(s);
  await s.change(field(s, '열람 사유'), '분쟁 조사 때문에 확인합니다');
  await s.click(s.button('사유를 남기고 원문을 엽니다'));
  await s.goTo('/investigations/case-2');
  late.release();
  await s.settle();
  assert.ok(!s.remembers('203.0.113.77'));
  assert.deepEqual([field(s, '새 메모').value, field(s, '조사관 의견').value, dialog(s)], ['', '둘째 의견', undefined]);
});

test('SCR-071 그래프에서 묶음 밖 계정을 이유와 함께 더하고, 이유가 비면 보내지 않는다', async (t) => {
  const s = await openCase(t, { [`GET ${ONE}`]: ok(fraudCase({ members: [member(1)] })), [`PATCH ${ONE}`]: ok(fraudCase({ version: 4 })) });
  await s.click(s.button('표로 보기'));
  await s.click(s.button('묶음 밖 계정 …acc-9 고르기'));
  await s.click(s.button('묶음에 더하기'));
  await s.click(s.button('이유를 남기고 묶음에 더합니다'));
  assert.match(s.alerts(), /이유를 적어 주세요/);
  await s.change(field(s, '더할 이유'), ' 같은 기기 ');
  await s.click(s.button('이유를 남기고 묶음에 더합니다'));
  assert.deepEqual(writesOf(s), [{ path: ONE, ifMatch: '"3"', hasKey: false, body: { addMembers: [{ accountId: 'acc-9', reason: '같은 기기' }] } }]);
  // 바뀐 것은 사건과 그래프뿐이다. 소명 글과 증거 묶음은 다시 묻지 않는다
  assert.deepEqual([ONE, `${ONE}/graph`, `${ONE}/appeals`, BUNDLES].map((p) => s.server.count('GET', p)), [2, 2, 1, 1]);
});

test('LCH-310 먼저 고친 사건(412)이면 누른 자리 옆에 까닭을 알리고 쓰던 글을 남긴다. 의견과 메모는 서로의 칸을 싣지 않는다', async (t) => {
  const s = await openCase(t, { [`PATCH ${ONE}`]: status(412, 'precondition-failed') });
  await s.change(field(s, '조사관 의견'), '고친 의견');
  await s.click(s.button('의견 저장'));
  assert.match(s.alerts(), /다른 조사관이 먼저 고쳤습니다/);
  assert.equal(field(s, '조사관 의견').value, '고친 의견');
  s.server.routes[`PATCH ${ONE}`] = ok(fraudCase({ version: 4 }));
  await s.change(field(s, '새 메모'), '통화로 확인');
  await s.click(s.button('메모 더하기'));
  assert.deepEqual(writesOf(s).map((w) => w.body), [{ investigatorOpinion: '고친 의견' }, { note: '통화로 확인' }]);
  // 메모를 저장하고 사건을 다시 읽어도 쓰던 의견을 덮지 않는다
  assert.deepEqual([field(s, '새 메모').value, field(s, '조사관 의견').value], ['', '고친 의견']);
});

test('SCR-071 이의 판단은 고객에게 보일 이유가 비면 보내지 않고, 계정마다 적은 이유만 그 계정에 보낸다', async (t) => {
  const s = await openCase(t, {
    [`GET ${ONE}`]: ok(fraudCase(objected)),
    [`GET ${ONE}/appeals`]: ok({ items: [{ appealId: 'p1', accountId: 'acc-1', type: 'OBJECTION', submittedAt: '2026-12-28T01:00:00.000Z', body: '가족 표입니다', bodyUnavailable: false }] }),
    [`PATCH ${ONE}`]: ok(fraudCase({ ...objected, version: 4 })),
  });
  assert.match(s.text(), /가족 표입니다/);
  await s.click(s.button('계정 1 이의 인정'));
  await s.click(s.button('이의를 인정합니다'));
  assert.match(s.alerts(), /고객에게 보일 이유를 적어 주세요/);
  assert.deepEqual(s.server.writes(), []);
  await s.change(field(s, '고객에게 보일 이유'), '가족이 대신 산 표로 확인했습니다');
  await s.click(s.button('이의를 인정합니다'));
  assert.deepEqual(writesOf(s).map((w) => w.body), [{ objectionDecisions: [{ accountId: 'acc-1', decision: 'ACCEPTED', reason: '가족이 대신 산 표로 확인했습니다' }] }]);
  // 다음 계정의 창에 앞 계정의 이유가 남지 않는다
  await s.click(s.button('계정 2 이의 기각'));
  assert.equal(field(s, '고객에게 보일 이유').value, '');
  assert.match(textOf(dialog(s)), /글을 읽지 못한 상태/);
});

test('SCR-071 소명은 낸 계정만 판단하고, 받은 사람의 진술은 판단 없이 따로 보인다(ADR-0625)', async (t) => {
  const appeal = (appealId, accountId, type, body) => ({ appealId, accountId, type, submittedAt: '2026-12-28T01:00:00.000Z', body, bodyUnavailable: body === null });
  const s = await openCase(t, {
    [`GET ${ONE}`]: ok(fraudCase({ status: 'APPEAL_PENDING', members: [member(1, { appealResult: 'SUBMITTED' }), member(2, { appealResult: 'PENDING' })], events: [event(1, 'APPEAL_REQUESTED', { accountIds: ['acc-1'], notifiedHolders: [{ accountId: 'holder-1', ticketIds: ['t1', 't2'] }, { accountId: 'holder-2', ticketIds: ['t3'] }] })] })),
    [`GET ${ONE}/appeals`]: ok({ items: [appeal('p1', 'acc-1', 'APPEAL', null), appeal('p3', 'holder-1', 'HOLDER_STATEMENT', '친구에게 받았습니다')] }),
    [`PATCH ${ONE}`]: ok(fraudCase({ version: 4 })),
  });
  assert.match(s.text(), /글을 읽지 못했습니다/);
  assert.match(s.text(), /받은 분 1 · 가진 표 2장냄받은 분 2 · 가진 표 1장기다림[^]*친구에게 받았습니다/);
  assert.deepEqual(s.all((n) => n.tag === 'button' && / 소명 /.test(n.getAttribute('aria-label') ?? '')).map((n) => n.getAttribute('aria-label')), ['계정 1 소명 인정', '계정 1 소명 불인정']);
  await s.click(s.button('계정 1 소명 불인정'));
  await s.change(field(s, '판단 이유'), '근거가 없다');
  await s.click(s.button('소명을 인정하지 않습니다'));
  assert.deepEqual(writesOf(s).map((w) => w.body), [{ appealDecisions: [{ accountId: 'acc-1', decision: 'REJECTED', reason: '근거가 없다' }] }]);
});

test('LCH-310 소명 요청은 대화상자에서만 보내고, 취소 마감이 가까워도 처음 값으로 보낼 수 있다', async (t) => {
  const sending = held(ok({ lockedTicketCount: 4, withdrawnOfferCount: 1, notifiedHolderCount: 0 }));
  const s = await openCase(t, { [`GET ${ONE}`]: ok(fraudCase({ cancelDeadlineAt: inMs(20 * HOUR), members: [member(1), member(2)] })), [`POST ${ONE}/appeal-requests`]: sending });
  await s.click(s.button('소명 요청 보내기'));
  assert.deepEqual(s.server.writes(), []);
  assert.match(textOf(dialog(s)), /표 4장의 양도가 바로 잠기고/);
  assert.match(textOf(dialog(s)), /이용 제한만 남을 수 있습니다/);
  await s.click(s.button('2계정에 소명 요청을 보내고 양도를 잠급니다'));
  assert.equal(s.button('보내는 중…').props.disabled, true);
  sending.release();
  await s.until(() => dialog(s) === undefined, '닫기');
  assert.match(s.text(), /표 4장의 양도를 잠갔습니다 · 진행 중인 양도 요청 1건을 철회했습니다/);
  const [{ body, hasKey }] = writesOf(s);
  assert.deepEqual([body.accountIds, body.reasonCategories, hasKey], [['acc-1', 'acc-2'], ['MACRO_BOT'], true]);
  assert.ok(Date.parse(body.dueAt) > Date.now() + 24 * HOUR);
});

test('LCH-310 소명 요청의 답을 듣지 못하면 창과 적은 값을 두고 처리됐는지 모른다고 알린 뒤 사건을 다시 읽는다', async (t) => {
  const s = await openCase(t, { [`GET ${ONE}`]: ok(fraudCase({ members: [member(1)] })), [`POST ${ONE}/appeal-requests`]: offline });
  await s.click(s.button('소명 요청 보내기'));
  await s.click(s.button('1계정에 소명 요청을 보내고 양도를 잠급니다'));
  await s.until(() => s.alerts().includes('처리되었는지 알 수 없습니다'), '모름 알림');
  assert.ok(textOf(dialog(s)).includes('처리되었는지 알 수 없습니다'));
  assert.equal(s.server.count('GET', ONE), 2);
});

test('SCR-071 소명 기한 전에는 조치 요청이 꺼져 있고 까닭이 늘 보인다. 결정 대기면 그 승인 업무로 가는 길을 보인다', async (t) => {
  const s = await openCase(t, { [`GET ${ONE}`]: ok(fraudCase({ status: 'APPEAL_PENDING', appealDueAt: inMs(72 * HOUR), members: [member(1, { appealResult: 'PENDING' })] })) });
  assert.equal(s.button('조치 요청').props.disabled, true);
  assert.match(s.described(s.button('조치 요청')), /소명 기한이 지난 뒤에/);
  s.server.routes[`GET ${TWO}`] = ok(fraudCase({ caseId: 'case-2', status: 'DECISION_PENDING', approvalId: 'ap-1', members: [member(1, { appealResult: 'REJECTED' })], events: [event(4, 'ACTION_REQUESTED', { approvalId: 'ap-1', action: 'CANCEL_TICKETS', accountIds: ['acc-1'], targets: [{}, {}] })] }));
  await s.goTo('/investigations/case-2');
  assert.match(s.text(), /다른 승인자가 확인하고 있습니다[^]*표 취소와 환급 · 1계정 2장/);
  assert.ok(s.all((n) => n.tag === 'a').some((n) => n.getAttribute('href') === '/cs/approvals/ap-1'));
});

test('LCH-310 조치 요청은 고를 수 있는 계정만 보내고, 조치 종류를 바꾸면 고른 계정을 처음으로 되돌린다', async (t) => {
  const s = await openCase(t, { [`GET ${ONE}`]: ok(fraudCase({ ...askable, members: [member(1, { appealResult: 'REJECTED' }), member(2, { appealResult: 'ACCEPTED' }), member(3, { appealResult: 'REJECTED' })] })), [`POST ${ONE}/action-requests`]: ok({ approvalId: 'ap-1' }) });
  const boxes = () => s.all((n) => n.tag === 'fieldset').find((n) => textOf(n).startsWith('대상 계정')).querySelectorAll('input');
  const states = () => boxes().map((n) => [n.props.checked, n.props.disabled]);
  const radio = (name) => s.all((n) => n.tag === 'label' && textOf(n) === name)[0].querySelector('input');
  assert.deepEqual(states(), [[true, false], [false, true], [true, false]]);
  await s.check(boxes()[0], false);
  await s.change(radio('이용 제한 걸기'), 'on');
  await s.change(radio('표 취소와 환급'), 'on');
  assert.deepEqual(states(), [[true, false], [false, true], [true, false]]);
  await s.check(boxes()[0], false);
  await s.click(s.button('조치 승인을 요청합니다'));
  assert.match(s.alerts(), /근거를 적어 주세요/);
  await s.change(field(s, '근거(필수)'), '표를 사들였다');
  await s.click(s.button('조치 승인을 요청합니다'));
  assert.deepEqual(writesOf(s), [{ path: `${ONE}/action-requests`, ifMatch: null, hasKey: true, body: { fraudAction: 'CANCEL_TICKETS', accountIds: ['acc-3'], reason: '표를 사들였다' } }]);
});

test('SCR-071 정상 종료는 정답 라벨과 사유를 고르는 확인 창을 거치고, 소명·조치에 적은 글을 사유로 쓰지 않는다', async (t) => {
  const s = await openCase(t, { [`POST ${ONE}/clearance`]: ok(fraudCase({ status: 'CLEARED' })) });
  await s.click(s.button('정상 종료'));
  await s.click(s.button('사건을 정상 종료합니다'));
  assert.match(s.alerts(), /사유를 적어 주세요/);
  await s.change(s.all((n) => n.tag === 'label' && textOf(n).startsWith('판단 못 함'))[0].querySelector('input'), 'on');
  await s.change(field(s, '닫는 까닭'), '근거가 모자라다');
  await s.click(s.button('사건을 정상 종료합니다'));
  assert.deepEqual(writesOf(s), [{ path: `${ONE}/clearance`, ifMatch: '"3"', hasKey: true, body: { reason: '근거가 모자라다', outcomeLabel: 'NONE' } }]);
});

const actioned = { status: 'ACTIONED', members: [member(1, { appealResult: 'REJECTED' })] };

test('SCR-071 증거 묶음을 열람하면 파일과 관리 연속성 기록의 일 이름이 보이고, 열람 기록이 남으므로 누를 때만 읽는다', async (t) => {
  const s = await openCase(t, {
    [`GET ${ONE}`]: ok(fraudCase(actioned)),
    [`GET ${BUNDLES}`]: page([bundle(), bundle({ bundleId: 'b-3', caseId: 'case-9' })]),
    [`GET ${BUNDLES}/b-1`]: ok({ ...bundle(), files: [{ name: 'case.json', sizeBytes: 1234, sha256: 'a'.repeat(64) }], custody: [{ seq: 1, action: 'SEALED', actorId: null, reason: null, occurredAt: '2026-12-03T00:00:00.000Z' }] }),
  });
  assert.equal(s.buttons('내용 열람').length, 1, '다른 사건의 묶음은 보이지 않는다');
  assert.equal(s.server.count('GET', `${BUNDLES}/b-1`), 0);
  await s.click(s.button('내용 열람'));
  await s.until(() => s.text().includes('case.json'), '내용');
  assert.match(s.text(), /1,234바이트[^]*봉인함/);
});

test('SCR-071 고소·고발용 요약은 서버가 준 이름으로 내려받고, 기관 제출은 내려받지 않고 자료 요청에 붙였다고 알린다', async (t) => {
  const REQUEST = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';
  const EXPORT = `POST ${BUNDLES}/b-1/exports`;
  const s = await openCase(t, {
    [`GET ${ONE}`]: ok(fraudCase(actioned)),
    [`GET ${BUNDLES}`]: page([bundle()]),
    [EXPORT]: () => new Response(JSON.stringify({ kind: 'COMPLAINT' }), { status: 200, headers: { 'content-type': 'application/json', 'content-disposition': 'attachment; filename="complaint-7.json"' } }),
  });
  const kind = () => s.all((n) => n.tag === 'select').find((n) => optionsOf(n).some((o) => o.value === 'COMPLAINT'));
  assert.deepEqual(optionsOf(kind()).map((o) => o.value), ['AUTHORITY', 'PROMOTER', 'COMPLAINT']);
  await s.change(kind(), 'COMPLAINT');
  await s.change(field(s, '내보내기 사유'), '고소장 첨부');
  await s.click(s.button('내보내기'));
  await s.until(() => s.downloads.length === 1, '내려받기');
  assert.equal(s.downloads[0].name, 'complaint-7.json');
  s.server.routes[EXPORT] = ok({ exportId: 'x', kind: 'AUTHORITY', documentId: 'd-1' });
  await s.change(kind(), 'AUTHORITY');
  await s.change(field(s, '자료 요청 번호'), `https://ops.example/compliance?request=${REQUEST}`);
  await s.click(s.button('내보내기'));
  await s.until(() => s.text().includes('자료 요청에 붙였습니다'), '붙임');
  assert.equal(s.downloads.length, 1);
  assert.deepEqual(writesOf(s).map((w) => w.body), [{ kind: 'COMPLAINT', reason: '고소장 첨부' }, { kind: 'AUTHORITY', reason: '고소장 첨부', dataRequestId: REQUEST }]);
});

test('LCH-310 증거 묶음 만들기는 답을 기다리는 동안 한 번만 나가고, 답을 듣지 못해 다시 누르면 같은 멱등 키를 쓴다', async (t) => {
  const MAKE = `POST ${ONE}/evidence-bundles`;
  const answer = held(offline);
  const s = await openCase(t, { [`GET ${ONE}`]: ok(fraudCase(actioned)), [MAKE]: answer });
  await s.change(field(s, '만드는 까닭'), '조치 근거 보관');
  await s.click(s.button('증거 묶음 만들기'));
  await s.click(s.button('증거 묶음 만들기'));
  const keys = () => s.server.calls.filter((c) => `${c.method} ${c.path}` === MAKE).map((c) => c.headers['idempotency-key']);
  assert.equal(keys().length, 1, '묶음이 두 번 만들어진다');
  answer.release();
  // 연결이 끊기면 클라이언트가 같은 키로 몇 번 더 보내 본 뒤에 알린다
  await s.until(() => s.alerts().includes('처리되었는지 알 수 없습니다'), '모름');
  const tried = keys().length;
  s.server.routes[MAKE] = ok({ bundleId: 'b-9' });
  await s.click(s.button('증거 묶음 만들기'));
  await s.until(() => keys().length === tried + 1, '다시 보냄');
  assert.equal(new Set(keys()).size, 1);
  assert.deepEqual(writesOf(s)[0].body, { reason: '조치 근거 보관' });
});

const waitingEnd = bundle({ holdReason: 'DISPUTE', holdEndRequest: { requestedBy: 'adm-1', requestedAt: '2026-12-04T00:00:00.000Z', basis: '판결 확정 2026-1' } });
const REAUTH = 'POST /v1/ops/auth/reauthentications';
const CONFIRM = `POST ${BUNDLES}/b-1/hold-end-confirmations`;

test('SCR-071 보존 끝 확인은 근거를 보이고, 요청하지 않은 commander만 재인증을 거쳐 보낸다', async (t) => {
  const s = await openCase(t, { [`GET ${ONE}`]: ok(fraudCase(actioned)), [`GET ${BUNDLES}`]: page([waitingEnd]), [REAUTH]: ok({ next: 'DONE', reauthToken: 'tok-1', factors: ['password', 'totp', 'passkey'], expiresInSeconds: 60 }), [CONFIRM]: ok({ bundleId: 'b-1', caseId: 'case-1', holdEndedAt: '2026-12-05T00:00:00.000Z', disposeAfter: '2027-01-04T00:00:00.000Z' }) }, { role: 'commander' });
  assert.match(s.text(), /근거: 판결 확정 2026-1/);
  // 목록에 근거가 있어 묶음을 열람하지 않고 정한다
  assert.equal(s.server.count('GET', `${BUNDLES}/b-1`), 0);
  await s.click(s.button('보존 끝 확인'));
  assert.deepEqual(s.server.writes(), []);
  await s.change(field(s, '비밀번호'), 'pw');
  await s.change(field(s, '인증 앱의 6자리 코드'), '123456');
  await s.click(s.button('확인하고 계속'));
  await s.until(() => s.server.count('POST', CONFIRM.slice(5)) === 1, '확인');
  const sent = s.server.calls.find((c) => c.path === CONFIRM.slice(5));
  assert.equal(sent.headers['x-reauth-token'], 'tok-1');
  assert.ok(sent.headers['idempotency-key']);
  assert.equal(JSON.parse(s.server.calls.find((c) => c.path === REAUTH.slice(5)).body).act, 'APPROVAL');
});

test('SCR-071 요청한 사람과 commander가 아닌 사람에게는 보존 끝 확인 단추 대신 까닭을 보인다', async (t) => {
  const s = await openCase(t, { [`GET ${ONE}`]: ok(fraudCase(actioned)), [`GET ${BUNDLES}`]: page([waitingEnd]) }, { role: 'commander', me: 'adm-1' });
  assert.equal(s.buttons('보존 끝 확인').length, 0);
  assert.match(s.text(), /요청한 분은 확인할 수 없습니다/);
});

test('SCR-071 휴대폰에서는 보기만 한다: 고객에게 닿는 일과 원문 열기의 자리에 안내를 둔다(d5 §3.9)', async (t) => {
  const s = await openCase(t, { [`GET ${ONE}`]: ok(fraudCase({ ...objected, investigatorOpinion: '의견' })), [`GET ${BUNDLES}`]: page([bundle()]) }, { wide: false });
  for (const name of [/판단|인정$|기각$/, /원문 열기/, /묶음에/, /메모 더하기/, /^정상 종료$/, /^내보내기$/, /소명 요청 보내기/, /조치 승인을/]) assert.equal(s.buttons(name).length, 0, String(name));
  assert.ok(s.text().includes('이의 판단은 태블릿이나 데스크톱에서 합니다'));
  assert.ok(s.text().includes('203.0.113.0/24'));
});

/** 단계 시각표 구역의 글 */
const stepSection = (s) => s.all((n) => n.tag === 'section' && textOf(n).includes('단계 시각표')).at(-1);
const twoMembers = { [`GET ${ONE}`]: ok(fraudCase({ members: [member(1), member(2)] })) };

test('FX-T25 ⑧ 단계 시각표는 그림과 표의 내용이 같고, 표시가 글자로도 나오며, 계정은 이름으로만 보인다', async (t) => {
  const s = await openCase(t, twoMembers);
  const picture = stepSection(s);
  const tracks = picture.querySelectorAll('svg').map((n) => n.getAttribute('aria-label'));
  assert.deepEqual(tracks, ['첫 좌석 잡기 T+01:12.8', '대기열 진입 T−00:00.4, 입장 확정 T+01:12.0, 첫 좌석 잡기 T+01:12.9, 판매 T+01:44.8']);
  const pictureText = textOf(picture);
  await s.click(s.buttons('표로 보기').at(-1));
  const table = textOf(stepSection(s));
  for (const text of [pictureText, table]) {
    for (const shown of ['계정 1', '계정 2', '빠름', '같은 때 5', '구매 3 / 한도 4', '1.0초 · 60.0초 · 180.0초', '표본이 적어 보이지 않습니다', '규칙에 걸렸다는 뜻이 아닙니다']) assert.ok(text.includes(shown), shown);
    for (const code of ['acc-1', 'HOLD_TRY', 'QUEUE_ENTER']) assert.ok(!text.includes(code), code);
  }
  for (const shown of ['T−00:00.4', 'T+01:12.0', '72.4초 걸림', 'T+01:12.9', 'T+01:44.8', '기록 없음']) assert.ok(table.includes(shown), shown);
});

test('FX-T25 ⑥ 펼치기는 누를 때만 읽고 한 번에 한 계정만 펼치며, 행동 요약이 지워졌으면 그렇게 적는다', async (t) => {
  const JOURNEYS = `${ONE}/journeys`;
  const answer = (over = {}) => ok({ accountId: 'x', saleStartsAt: STEP_TIMES.saleStartsAt, behaviorAvailable: true, journeys: [{ holdTryCount: 2, events: [{ step: 'HOLD_TRY', atMs: 1_000, result: 'CONFLICT' }, { step: 'HOLD_TRY', atMs: 1_500, result: 'HELD' }], behaviors: [{ screen: 'SEAT', atMs: 900, windowMs: 5_000, pointerMoves: 3, pointerEntropy: 1.234, inputIntervalMeanMs: 41, inputIntervalStdMs: 2, scrollEvents: 7 }] }], ...over });
  const s = await openCase(t, { ...twoMembers, [`GET ${JOURNEYS}`]: answer() });
  const asked = () => s.server.calls.filter((c) => c.path === JOURNEYS).map((c) => /accountId=(acc-\d)/.exec(c.query)?.[1]);
  assert.deepEqual(asked(), []);
  const open1 = s.all((n) => n.tag === 'button' && n.getAttribute('aria-label') === '계정 1 펼치기')[0];
  await s.click(open1);
  await s.settle();
  assert.equal(s.all((n) => n.tag === 'button' && n.getAttribute('aria-expanded') === 'true').length, 1);
  for (const shown of ['좌석 잡기 2번', '이미 잡힌 좌석', '잡음', '좌석 선택', '1.23', '41 ± 2ms', '다른 계정과 견주지 않습니다']) assert.ok(s.text().includes(shown), shown);
  s.server.routes[`GET ${JOURNEYS}`] = answer({ behaviorAvailable: false, journeys: [{ holdTryCount: 1, events: [], behaviors: [] }] });
  await s.click(s.all((n) => n.tag === 'button' && n.getAttribute('aria-label') === '계정 2 펼치기')[0]);
  await s.settle();
  assert.ok(!s.text().includes('좌석 잡기 2번'));
  assert.ok(s.text().includes('보존 기간이 지나 지웠습니다'));
  assert.deepEqual(asked(), ['acc-1', 'acc-2']);
});

test('FX-T25 ⑦ FX-T27 원천이 만료되면 까닭만 알리고, 원래 IP를 지운 회차에서는 원문 열기를 보이지 않는다', async (t) => {
  const removed = { ...GRAPH, nodes: GRAPH.nodes.map((n) => (n.kind === 'IP' ? { ...n, label: '주소 Zm9vYm', ipAvailable: false } : n)) };
  const s = await openCase(t, { ...twoMembers, [`GET ${ONE}/step-times`]: status(410, 'investigation-source-expired'), [`GET ${ONE}/graph`]: ok(removed) });
  assert.match(s.alerts(), /단계 시각표를 불러오지 못했습니다[^]*보존 기간이 지났습니다/);
  assert.equal(stepSection(s).querySelectorAll('button').length, 0);
  assert.ok(s.text().includes('원래 IP는 지웠습니다'));
  await s.click(s.button('표로 보기'));
  await s.click(s.button(/주소 Zm9vYm/));
  assert.equal(s.buttons('원문 열기').length, 0);
});

test('FX-T28 ③ 규칙 돌려 보기에서 만든 사건에는 출처를 알리고, 그 밖의 사건에는 알리지 않는다', async (t) => {
  const s = await openCase(t, { [`GET ${ONE}`]: ok(fraudCase({ ruleTrialId: 'trial-1' })), [`GET ${TWO}`]: ok(fraudCase({ caseId: 'case-2', ruleTrialId: null })) });
  assert.ok(s.text().includes('아직 채택하지 않은 규칙으로 찾은 묶음입니다'));
  await s.goTo('/investigations/case-2');
  assert.ok(!s.text().includes('아직 채택하지 않은 규칙'));
});

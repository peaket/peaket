// SCR-032 법정 조치의 조회 횟수(FE-T50, ADR-0600, ASVS 8.1.2). 조회마다 기록이 남는 자료라 덜 부르지도 더 부르지도 않아야 한다.
// 진짜 연결 화면을 열고 서버 대역이 받은 요청을 센다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ok, openConsolePage, serverOf, status } from '../../../shared/lib/test-render.mjs';
import { leaveAndReturn } from '../../../shared/lib/test-focus.mjs';

const BASE = '/v1/ops/compliance';
const review = { reviewId: 'rv-1', period: '2026-11', completedAt: null, items: [{ findingId: 'f-1', rule: 'BULK_READ', status: 'OPEN', detectedAt: '2026-12-01T00:00:00.000Z' }] };
const summary = { reviewId: 'rv-1', period: '2026-11', completedAt: null, asOf: '2026-12-25T00:00:00.000Z', demo: false, counts: { total: 1, closed: 0, open: 1, selfReviewDemo: 0 }, byRule: [], byAction: [], openFindings: [] };
const page = (items) => ok({ items, nextCursor: null });
const complianceServer = (role, routes = {}) =>
  serverOf({
    'GET /v1/ops/auth/sessions/me': ok({ adminAccountId: 'admin-1', role, displayName: '민호', designations: [] }),
    [`GET ${BASE}/notices`]: page([{ noticeId: 'n-1', agencyName: '가짜 기관', status: 'RECEIVED' }]),
    [`GET ${BASE}/data-requests`]: page([{ requestId: 'd-1', agencyName: '가짜 경찰서', status: 'RECEIVED', view: 'FULL' }]),
    [`GET ${BASE}/notices/n-1`]: ok({ noticeId: 'n-1', agencyName: '가짜 기관', status: 'RECEIVED', view: 'FULL' }),
    [`GET ${BASE}/data-requests/d-1`]: ok({ requestId: 'd-1', agencyName: '가짜 경찰서', status: 'RECEIVED', view: 'FULL' }),
    [`GET ${BASE}/access-reviews`]: page([review]),
    [`GET ${BASE}/access-reviews/rv-1/summary`]: ok(summary),
    [`GET ${BASE}/access-findings/f-1/evidence`]: status(503),
    ...routes,
  });
const openCompliance = async (t, server, tab) => {
  const s = await openConsolePage(t, { server, module: 'pages/compliance/ui/ConnectedPage.tsx', name: 'ConnectedPage', url: `/compliance?tab=${tab}` });
  await s.until(() => !s.text().includes('목록을 불러오는 중'), '목록');
  return s;
};
const reads = (s) => s.server.calls.filter((c) => c.method === 'GET' && c.path.startsWith(BASE)).map((c) => c.path.slice(BASE.length));

test('FE-T50 건을 고르면 그 상세만 1번 읽고, 창으로 돌아와도 다시 묻지 않는다', async (t) => {
  const s = await openCompliance(t, complianceServer('commander'), 'requests');
  assert.deepEqual(reads(s).sort(), ['/data-requests', '/notices']);
  await s.click(s.button(/가짜 경찰서/));
  await s.until(() => reads(s).includes('/data-requests/d-1'), '상세');
  await leaveAndReturn(s);
  assert.deepEqual(reads(s).sort(), ['/data-requests', '/data-requests/d-1', '/notices']);
  await s.click(s.button(/새로 고침/));
  assert.equal(s.server.count('GET', `${BASE}/data-requests/d-1`), 1, '목록 새로 고침이 상세 열람 기록을 하나 더 남겼다');
});

test('F-03-7 viewer는 통보·자료 요청을, operator는 접속기록 점검을 부르지 않는다', async (t) => {
  await t.test('viewer', async (t1) => assert.deepEqual(reads(await openCompliance(t1, complianceServer('viewer'), 'requests')), []));
  await t.test('operator', async (t2) => assert.deepEqual(reads(await openCompliance(t2, complianceServer('operator'), 'access-reviews')), []));
});

test('SCR-032 ⑩ viewer가 메뉴로 들어오면 볼 수 있는 보안 사고 탭이 열리고, 못 보는 탭은 단추가 없다', async (t) => {
  const s = await openConsolePage(t, { server: complianceServer('viewer', { [`GET ${BASE}/incidents`]: page([{ view: 'SUMMARY', incidentId: 'i-1', kind: 'INTRUSION', status: 'OPEN', nextDueAt: null }]) }), module: 'pages/compliance/ui/ConnectedPage.tsx', name: 'ConnectedPage', url: '/compliance' });
  await s.until(() => s.text().includes('침해사고'), '보안 사고 목록');
  assert.deepEqual(reads(s), ['/incidents']);
  assert.deepEqual(s.all((n) => n.getAttribute('role') === 'tab').map((n) => n.children.join('')), ['보안 사고']);
  assert.equal(s.buttons(/등록/).length, 0);
});

test('SCR-032 ⑪ 볼 수 없는 탭의 주소로 들어오면 0건이라고 하지 않고 까닭을 보인다', async (t) => {
  const s = await openCompliance(t, complianceServer('viewer'), 'requests');
  assert.match(s.text(), /통보·자료 요청은 운영자·총괄 책임자와 CS만 봅니다/);
  assert.doesNotMatch(s.text(), /0건/);
});

test('SCR-032 ⑫ 목록은 커서로 이어 받고, 상세는 사람이 다시 읽기를 누를 때만 한 번 더 읽는다', async (t) => {
  const incidentOf = (incidentId, kind) => ({ view: 'SUMMARY', incidentId, kind, status: 'OPEN', nextDueAt: null });
  const s = await openCompliance(
    t,
    complianceServer('viewer', {
      [`GET ${BASE}/incidents`]: (req) => (req.query.includes('cursor=i-1') ? page([incidentOf('i-2', 'PERSONAL_DATA')])(req) : ok({ items: [incidentOf('i-1', 'INTRUSION')], nextCursor: 'i-1' })(req)),
      [`GET ${BASE}/incidents/i-1`]: ok(incidentOf('i-1', 'INTRUSION')),
    }),
    'incidents',
  );
  await s.click(s.button('더 보기'));
  await s.until(() => s.text().includes('개인정보 유출'), '둘째 쪽');
  assert.equal(s.buttons('더 보기').length, 0);
  await s.click(s.button(/침해사고/));
  await s.until(() => s.server.count('GET', `${BASE}/incidents/i-1`) === 1, '상세');
  await s.settle();
  await s.click(s.button('상세 다시 읽기'));
  await s.until(() => s.server.count('GET', `${BASE}/incidents/i-1`) === 2, '다시 읽기');
  assert.equal(s.server.count('GET', `${BASE}/incidents`), 2);
});

test('OPS-275 근거는 펼칠 때마다 1번 읽고, 접어 둔 근거나 점검을 완료한 뒤에는 저절로 읽지 않는다', async (t) => {
  const s = await openCompliance(t, complianceServer('commander', { [`POST ${BASE}/access-reviews/rv-1/completion`]: status(503) }), 'access-reviews');
  await s.click(s.button(/2026-11/));
  await s.until(() => reads(s).includes('/access-reviews/rv-1/summary'), '요약');
  const evidence = () => s.server.count('GET', `${BASE}/access-findings/f-1/evidence`);
  assert.equal(evidence(), 0);
  await s.click(s.button(/근거/));
  await s.until(() => evidence() >= 1 && !s.text().includes('근거를 불러오는 중'), '근거');
  const opened = evidence();
  await s.click(s.button(/근거/));
  await s.settle();
  assert.equal(evidence(), opened, '접었는데 다시 읽었다');
});

test('SCR-032 ⑥-5 반기 제공 현황은 펼칠 때만 앞 반기를 읽고, 열람만 하는 CS에게는 보이지 않는다', async (t) => {
  await t.test('운영자', async (t1) => {
    const answer = ({ path }) => ok({ halfYear: path.split('/').at(-1), from: '', to: '', items: [{ kind: 'CDR', agencyName: '가짜 경찰서', documents: 2, subjects: null }] })();
    const server = complianceServer('operator');
    const s = await openCompliance(t1, server, 'requests');
    for (let year = 2020; year < 2100; year += 1) for (const half of ['H1', 'H2']) server.routes[`GET ${BASE}/provision-statistics/${year}-${half}`] = answer;
    assert.ok(!reads(s).some((r) => r.startsWith('/provision')));
    await s.click(s.button('현황 보기'));
    await s.until(() => s.text().includes('통신사실확인자료'), '현황');
    assert.ok(s.text().includes('대상자를 지워 셀 수 없음'));
    assert.equal(reads(s).filter((r) => r.startsWith('/provision')).length, 1);
  });
  await t.test('CS 담당자', async (t1) => {
    const s = await openCompliance(t1, complianceServer('cs_agent'), 'requests');
    assert.equal(s.buttons('현황 보기').length, 0);
  });
});

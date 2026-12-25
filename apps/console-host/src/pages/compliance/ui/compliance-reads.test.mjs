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

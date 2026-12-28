// 대시보드 흐름 시험이 함께 쓰는 서버 답과 화면 열기(시험 전용). 진짜 화면·질의·api-client를 그리고, 바꾸는 경계는 네트워크와 브라우저 전역뿐이다.
import { ok, openConsolePage, serverOf, status } from '../../../../shared/lib/test-render.mjs';

export const E = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';
export const OPENS = '2026-11-23T11:40:00.000Z';

// 첫 그림 표시와 원격 위젯 자리가 쓰는 관찰 도구. 실행부에는 없다
globalThis.MutationObserver ??= class {
  observe() {}
  disconnect() {}
};
globalThis.__CONSOLE_GRAFANA_URL__ = 'https://grafana.ops.test/d/onsale';
globalThis.__CONSOLE_SENTRY_URL__ = '';
globalThis.__CONSOLE_LINK_HOSTS__ = 'grafana.ops.test,runbook.ops.test';

export const event = (over = {}) => ({
  eventId: E,
  productionId: '1f0a2b3c-0000-4000-8000-000000000001',
  title: '겨울 밤 콘서트',
  status: 'SCHEDULED',
  openAt: OPENS,
  saleEndsAt: '2026-11-23T13:40:00.000Z',
  startsAt: '2026-12-24T10:00:00.000Z',
  ...over,
});

export const readiness = (over = {}) => ({
  eventId: E,
  stage: 'live',
  schedule: { opensAt: OPENS, saleEndsAt: '2026-11-23T13:40:00.000Z' },
  items: [{ key: 'datastores', group: 'required', status: 'pass' }],
  preview: { verdict: 'go', failedRequired: [], failedRecommended: [] },
  ...over,
});

const unavailable = (widgetKey) => ({ widgetKey, source: 'prometheus', at: OPENS, eventId: E, error: 'source-unavailable' });
export const rtSales = (over = {}) => ({
  widgetKey: 'rt-sales.summary', source: 'clickhouse', at: OPENS, eventId: E,
  sold: 80, remaining: 20, salesAmount: 1_000_000, ordersConfirmed: 40, ticketsIssued: 80, waiting: 3, queueEntries: 500,
  sections: [{ sectionId: 'R1', sold: 80, remaining: 20 }], freshnessSeconds: 2.4, degraded: false, tradeGap: false, ...over,
});

/** 화면 하나를 연다. role은 로그인한 사람의 역할이다 */
export async function openPage(t, { page = 'live/LiveDashboard.tsx', name = 'LiveDashboard', url = `/dashboard?event=${E}`, role = 'commander', designations = [], wide = true, ...routes } = {}) {
  const session = { adminAccountId: 'acc-me', role, displayName: '수진', designations };
  const { useHostStore } = await import('../../../../features/preview-host/model/host.ts');
  const { hostStore, INITIAL_HOST } = await import('../../../../shared/model/live-host.ts');
  useHostStore.setState({ role, session: { name: '수진', initial: '수', email: 'a@peaket.test', role, designations } });
  // 앞 시험이 화면 제목을 지켜보게 해 두었다. 그 감시는 문서를 읽는데, 화면을 열기 전에는 문서가 없다
  globalThis.document ??= { visibilityState: 'visible' };
  hostStore.setState(INITIAL_HOST);
  const server = serverOf({
    'GET /v1/ops/auth/sessions/me': ok(session),
    'GET /v1/ops/events': ok({ items: [event()], hasMore: false }),
    [`GET /v1/ops/events/${E}/readiness`]: ok(readiness()),
    'GET /v1/ops/alerts': ok({ items: [], seq: 1 }),
    'GET /v1/ops/widgets/rt-sales.summary': ok(rtSales()),
    ...Object.fromEntries(['ops-budget.journeys', 'ops-saturation.summary', 'ops-readiness.checklist'].map((key) => [`GET /v1/ops/widgets/${key}`, ok(unavailable(key))])),
    'GET /remotes.json': status(404),
    ...routes,
  });
  const s = await openConsolePage(t, { server, module: `pages/dashboard/ui/${page}`, name, url, wide });
  return s;
}

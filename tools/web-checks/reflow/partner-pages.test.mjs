// F-07-9 LCH-130 파트너 콘솔 전 화면이 reflow(FE-T31) 목록에 있는지 본다. 화면이 늘었는데 목록에
// 빠지면 '전 화면' 약속이 조용히 깨지므로 경로를 고정한다. 브라우저 실행은 partner-mobile.spec.mjs가 한다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { eventRoutes, LIVE_PRODUCTION, PARTNER_SHOWS } from './partner-api.mjs';
import { REFLOW_PAGES } from './rules.mjs';

const PARTNER = [
  '/events',
  '/events/0190f3a1-7c2e-7a00-8000-000000000401',
  '/events/new',
  '/events/0190f3a1-7c2e-7a00-8000-000000000401/edit',
  '/events/0190f3a1-7c2e-7a00-8000-000000000401/sale-review',
  '/events/0190f3a1-7c2e-7a00-8000-000000000401/seatmap',
  '/events/0190f3a1-7c2e-7a00-8000-000000000401/policy',
  '/events/0190f3a1-7c2e-7a00-8000-000000000401/live',
  '/events/0190f3a1-7c2e-7a00-8000-000000000401/staff',
  '/events/0190f3a1-7c2e-7a00-8000-000000000401/settlement',
  '/events/0190f3a1-7c2e-7a00-8000-000000000401/cancellation',
  '/products',
  '/products/new',
  '/products/orders',
  '/products/prd-lightstick',
  '/settings/account',
  '/settings/seller',
  '/settings/payout',
  '/settings/team',
  '/settings/webhooks',
];

test('FE-T31 파트너 콘솔 전 화면 20개가 reflow 목록에 있다', () => {
  const paths = REFLOW_PAGES.filter((p) => p.app === 'partner').map((p) => p.path);
  assert.deepEqual([...paths].sort(), [...PARTNER].sort());
});

test('FE-T31 파트너 목록은 ko이고 ?state= 미리보기를 쓰지 않는다', () => {
  for (const p of REFLOW_PAGES.filter((x) => x.app === 'partner')) {
    assert.equal(p.locale, 'ko', p.path);
    assert.doesNotMatch(p.path, /[?&]state=/, p.path);
  }
});

test('FE-T31 파트너 공연 화면은 운영에서 404인 시안 ID가 아니라 실제 공연 ID로 열고, 화면마다 떴는지 볼 글이 있다(ET-19)', () => {
  const paths = REFLOW_PAGES.filter((p) => p.app === 'partner').map((p) => p.path);
  for (const path of paths) assert.doesNotMatch(path, /\/evt-/, path);
  const events = paths.filter((p) => p.startsWith(`/events/${LIVE_PRODUCTION}`));
  assert.equal(events.length, 9);
  assert.deepEqual(events.toSorted(), Object.keys(PARTNER_SHOWS).toSorted());
  assert.equal(eventRoutes[`/v1/partner/productions/${LIVE_PRODUCTION}`].productionId, LIVE_PRODUCTION);
});

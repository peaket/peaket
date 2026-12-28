// 탭 하나의 관제 실시간 연결(connection.ts) 시험: 위젯이 연결보다 먼저 구독해도 값을 받는다(FE-T28 ⑤).
// React는 자식(위젯)의 효과를 부모(셸의 startLive)보다 먼저 돌린다. 대시보드를 주소로 바로 열거나 새로 고치면 늘 이 차례다.
import { register } from 'node:module';
import { mock, test } from 'node:test';
import assert from 'node:assert/strict';
import { fakeOpsApi, drain } from './live.test.fakes.mjs';

register('./live.test.resolve.mjs', import.meta.url);
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';

const DEBOUNCE_MS = 1_000;
const E = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';
const FUNNEL = 'purchase-funnel.summary';

test('F-03-1 FE-T28 ⑤-5 위젯과 회차가 연결보다 먼저 정해져도, 연결을 열면 그 회차의 그 위젯 흐름을 연다', async () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  mock.method(Math, 'random', () => 0);
  const api = fakeOpsApi();
  api.install();
  const c = await import('./connection.ts');
  try {
    const got = [];
    c.servicesFor('live-funnel').data.subscribe(FUNNEL, {}, (v) => got.push(v));
    c.setLiveEvent(E, 'dashboard');
    mock.timers.tick(DEBOUNCE_MS);
    await drain();
    assert.equal(api.widgets().length + api.live().length, 0, '연결을 열기 전에는 서버에 붙지 않는다');

    c.startLive({ origin: 'https://ops-api.test', screen: 'dashboard', onUnauthorized: () => assert.fail('로그인으로 가면 안 된다') });
    mock.timers.tick(DEBOUNCE_MS);
    await drain();
    assert.equal(api.widgets().at(-1)?.path, `/v1/ops/events/${E}/live`);
    assert.equal(api.widgets().at(-1).query.widgets, FUNNEL);

    api.widgets().at(-1).stream.push(`id: 1\nevent: widget\ndata: ${JSON.stringify({ widgetKey: FUNNEL, at: '2026-12-29T01:00:00.000Z', value: { widgetKey: FUNNEL, stages: [] } })}\n\n`);
    await drain();
    assert.deepEqual(got, [{ widgetKey: FUNNEL, stages: [] }]);
  } finally {
    c.stopLive();
    mock.timers.reset();
    mock.restoreAll();
  }
});

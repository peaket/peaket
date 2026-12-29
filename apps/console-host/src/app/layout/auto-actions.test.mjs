// 걸린 자동 조치(d5 §7.2, ADR-0078 결정 2, ADR-0653): 셸이 서버에서 읽어 호스트 저장소에 두고 대시보드 묶음이 그린다.
// 진짜 훅·저장소·묶음을 함께 열고 바꾸는 경계는 네트워크와 시계뿐이다.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import { freshQueryClient, ok, offline, open, serverOf } from '../../shared/lib/test-render.mjs';

const E = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';
const AT = '2026-11-23T11:40:00.000Z';
const PATH = '/v1/ops/widgets/ops-auto-actions.list';
const answer = (actions) => ok({ widgetKey: 'ops-auto-actions.list', source: 'prometheus', at: AT, eventId: E, actions });
const action = (over) => ({ action: 'pg-circuit-open', target: 'TOSS', state: 'active', since: AT, clearedAt: null, level: 1, ...over });

async function openPanel(t, reply) {
  t.mock.timers.enable({ apis: ['Date', 'setInterval', 'setTimeout'], now: Date.parse('2026-11-23T11:45:00Z') });
  const { hostActions } = await import('../../shared/model/live-host.ts');
  hostActions.scope(E);
  const { useAutoActions } = await import('./live-shell.ts');
  const { AutoActionPanel } = await import('../../pages/dashboard/ui/live/AutoActionPanel.tsx');
  const Shell = () => {
    useAutoActions(true);
    return null;
  };
  const server = serverOf({ [`GET ${PATH}`]: reply });
  const s = await open(t, {
    pathname: '/dashboard',
    server,
    wide: true,
    screen: async () => createElement(QueryClientProvider, { client: await freshQueryClient() }, createElement('div', null, createElement(Shell), createElement(AutoActionPanel))),
  });
  await s.settle();
  return Object.assign(s, {
    panel: () => s.all((n) => n.id === 'w-auto')[0],
    pass: async (ms) => {
      for (let left = ms; left > 0; left -= 1_000) t.mock.timers.tick(Math.min(1_000, left));
      await s.settle();
    },
  });
}

test('SCR-029 사람이 풀 것부터 풀리는 조건과 함께 보이고, 풀린 것은 수에 세지 않으며, 모르는 조치는 지어내지 않는다', async (t) => {
  const s = await openPanel(
    t,
    answer([
      action(),
      action({ action: 'rt-fallback', target: null, state: 'cleared', since: null, clearedAt: AT, level: null }),
      action({ action: 'held-events', target: 'trade.orders', since: null, level: 3 }),
      action({ action: 'not-yet-known' }),
    ]),
  );
  assert.match(s.text(s.panel()), /걸린 자동 조치 2/);
  const rows = s.panel().querySelectorAll('li').map((li) => s.text(li));
  assert.equal(rows.length, 3);
  assert.match(rows[0], /사람이 풂.*처리하지 못한 사건 보류 · trade\.orders · 3건.*시작 시각 모름.*RB-11/);
  assert.match(rows[1], /자동 해제 대기.*결제사 호출 차단 · 토스페이먼츠.*부터/);
  assert.match(rows[2], /최근 풀림.*풀림/);
});

test('SCR-029 위 상태 바는 걸린 수와 사람이 풀 것이 있는지를 같은 값에서 센다', async (t) => {
  await openPanel(t, answer([action(), action({ action: 'budget-hold', target: null }), action({ action: 'rt-fallback', state: 'cleared', clearedAt: AT })]));
  const { hostStore } = await import('../../shared/model/live-host.ts');
  const { liveHostOf } = await import('../../features/preview-host/model/live-view.ts');
  const host = liveHostOf({ env: { label: '', short: '' }, session: null, eventId: E, eventInfo: null, control: { kind: 'ok' }, autoActions: hostStore.getState().autoActions, alerts: { known: false, sev1: 0, sev2: 0, sev3: 0 }, myApprovals: null, operators: 0 });
  assert.deepEqual(host.autoActions, { count: 2, needsHuman: true });
});

test('SCR-029 걸린 것이 없으면 자리를 그리지 않고, 새로 읽지 못하면 없다고 하지 않고 받지 못함이라고 한다', async (t) => {
  const s = await openPanel(t, answer([]));
  assert.equal(s.panel(), undefined);
  s.server.routes[`GET ${PATH}`] = ok({ widgetKey: 'ops-auto-actions.list', source: 'prometheus', at: AT, eventId: E, error: 'source-unavailable' });
  await s.pass(19_000);
  assert.match(s.text(s.panel()), /받지 못함/);
  s.server.routes[`GET ${PATH}`] = answer([action()]);
  await s.pass(19_000);
  assert.match(s.text(s.panel()), /걸린 자동 조치 1/);
  s.server.routes[`GET ${PATH}`] = offline;
  // 질의가 스스로 몇 번 다시 묻고 나서야 실패로 끝난다
  for (let i = 0; i < 60; i += 1) await s.pass(1_000);
  assert.match(s.text(s.panel()), /받지 못함/);
});

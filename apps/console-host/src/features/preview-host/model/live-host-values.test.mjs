// 위 상태 바의 실제 화면 값(d5 §3.3). 서버가 준 값만 쓰고, 보드 견본(LUMEN 회차·수진·SEV 1/4·승인 1·접속 3·20:41:07)이 섞이지 않는다.
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textOf } from '../../../pages/dashboard/ui/live/live.test.html.mjs';

register('../../../pages/dashboard/ui/board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = true;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';
globalThis.__CONSOLE_ENV__ = '';
globalThis.__CONSOLE_BUILD__ = 'mf';

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { MemoryRouter } = await import('react-router');
const { ConsoleShell } = await import('@peaket/ds/ConsoleShell');
const { useHost, useHostStore } = await import('./host.ts');
const { controlStatusOf, eventChipOf, liveHostOf, stageLabelOf } = await import('./live-view.ts');
const { hostActions, hostStore, INITIAL_HOST } = await import('../../../shared/model/live-host.ts');

const E1 = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';
const E2 = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e02';
const NOTHING = {
  env: { label: '로컬 환경', short: '로컬' },
  session: null,
  eventId: null,
  eventInfo: null,
  control: { kind: 'unknown' },
  autoActions: [],
  alerts: { known: false, sev1: 0, sev2: 0, sev3: 0 },
  myApprovals: null,
  operators: 0,
};

/** 서버 그리기는 저장소의 처음 값을 읽는다(zustand getInitialState). 처음 값에 넣고, 끝나면 되돌리는 함수를 준다 */
function seed(store, patch) {
  const first = store.getInitialState();
  const before = { ...first };
  Object.assign(first, patch);
  return () => Object.assign(first, before);
}

/** useHost()가 준 값을 꺼낸다(서버 그리기) */
function hostAt(path) {
  let got;
  const Probe = () => {
    got = useHost();
    return null;
  };
  renderToString(createElement(MemoryRouter, { initialEntries: [path] }, createElement(Probe)));
  return got;
}

const shell = (layout, host) =>
  textOf(
    renderToString(
      createElement(ConsoleShell, {
        layout,
        env: host.env,
        event: host.scope.event,
        stage: host.scope.stage,
        control: host.control ?? undefined,
        alerts: { ...host.alerts, href: '#' },
        myApprovals: { count: host.commands.myApprovals, href: '#' },
        operators: host.presence.operators,
        clock: '09:00:00 KST',
        user: { name: host.session.name, initial: host.session.initial, role: host.session.role },
        nav: [],
        tabs: [],
        accountMenu: [],
        children: null,
      }),
    ),
  );

test('SCR-029 서버 값을 하나도 받지 못하면 수를 지어내지 않고 모른다고 한다', () => {
  const h = liveHostOf(NOTHING);
  assert.equal(h.alerts.known, false);
  assert.equal(h.commands.myApprovals, 0, 'viewer로 보는 동안에는 승인 수를 두지 않는다');
  assert.equal(liveHostOf({ ...NOTHING, session: { name: '가', initial: '가', email: '', role: 'commander' } }).commands.myApprovals, null);
  assert.equal(h.presence.operators, null);
  assert.equal(h.control, null);
  assert.equal(h.scope.stage, undefined);
  assert.equal(h.clock, null);
  assert.equal(h.session.role, 'viewer', '세션을 모를 때 commander로 보이지 않는다');
  for (const layout of ['desktop', 'phone']) {
    const text = shell(layout, h);
    assert.ok(text.includes('경보 받지 못함'), `${layout}: ${text}`);
    assert.doesNotMatch(text, /SEV1 0|자동 제어 정상|LUMEN|운영 환경/);
  }
  assert.match(shell('desktop', h), /접속 운영자 —/);
});

test('SCR-029 실제 화면에서는 화면이 usePreviewHost로 넣은 견본도, 보드 기본값도 위 상태 바에 나오지 않는다', () => {
  const undo = seed(useHostStore, { session: null, preview: { clock: '20:04:12 KST', control: { kind: 'paused', remaining: '13:12' }, scope: { stage: 'T=0' }, session: { name: '다은' } } });
  const live = JSON.stringify(hostAt('/dashboard'));
  for (const s of ['LUMEN', '20:04:12', '20:41:07', '13:12', 'T=0', '수진', '다은', 'evt-']) assert.equal(live.includes(s), false, `실제 화면에 견본 '${s}'가 섞였다`);
  // 같은 저장소라도 보드(?state=)는 견본과 덮어쓰기를 그린다
  const board = JSON.stringify(hostAt('/dashboard?state=T%3D0'));
  for (const s of ['LUMEN', '20:04:12', '13:12', '다은']) assert.ok(board.includes(s), `보드에 '${s}'가 없다`);
  undo();
});

test('SCR-029 서버 값을 받으면 그 값이 그대로 나온다(로그인한 사람·경보·승인·접속자·단계)', () => {
  const undoHost = seed(useHostStore, { session: { name: '새 운영자', initial: '새', email: '', role: 'commander', designations: [] } });
  const undoLive = seed(hostStore, {
    scope: { eventId: E1 },
    connected: true,
    alertsKnown: true,
    alerts: [{ alertId: 'a', status: 'firing', severity: 'SEV1', startsAt: '2026-12-22T00:00:00.000Z', title: 'x', kind: 'slo' }],
    commands: { pending: [{ commandId: 'c', type: 'SALE_RESUME', state: 'PENDING_APPROVAL' }], known: true },
    presence: [{ accountRef: 'a' }, { accountRef: 'b' }],
    control: { kind: 'no-input' },
    eventInfo: { eventId: E1, stage: 'live' },
  });
  const h = hostAt('/dashboard');
  undoLive();
  undoHost();
  assert.deepEqual([h.session.name, h.session.role], ['새 운영자', 'commander']);
  assert.deepEqual([h.alerts.known, h.alerts.sev1, h.alerts.sev2], [true, 1, 0]);
  assert.deepEqual([h.commands.myApprovals, h.presence.operators, h.control.kind, h.scope.stage], [1, 2, 'no-input', '판매 중']);
  assert.match(shell('desktop', h), /SEV1 1 SEV2 0/);
});

test('SCR-029 회차를 바꾸면 앞 회차의 자동 제어·접속자·단계를 새 회차 것처럼 남기지 않는다', () => {
  hostStore.setState(INITIAL_HOST);
  hostActions.scope(E1);
  hostActions.control({ kind: 'ok' });
  hostActions.presence(E1, [{ accountRef: 'a', role: 'viewer', screen: 'x' }]);
  hostActions.eventInfo({ eventId: E1, stage: 'live', schedule: { opensAt: '2026-12-22T11:00:00.000Z' } });
  assert.equal(hostStore.getState().eventInfo.stage, 'live');
  hostActions.scope(E2);
  const s = hostStore.getState();
  assert.deepEqual([s.control.kind, s.presence.length, s.eventInfo], ['unknown', 0, null]);
  // 늦게 온 앞 회차의 답은 버린다
  hostActions.eventInfo({ eventId: E1, stage: 'live' });
  assert.equal(hostStore.getState().eventInfo, null);
});

test('SCR-029 회차 칩·단계·자동 제어는 서버 값에서만 만든다', () => {
  assert.equal(eventChipOf(null).label, '회차 고르기');
  assert.equal(eventChipOf(E1).label, '회차 …2b3c4e01');
  const at = (eventInfo) => liveHostOf({ ...NOTHING, eventId: E1, eventInfo }).scope.stage;
  assert.equal(at({ eventId: E1, stage: 't0' }), 'T=0');
  assert.equal(at({ eventId: E2, stage: 't0' }), undefined, '다른 회차의 단계를 쓰지 않는다');
  assert.deepEqual(['t30', 'live', 'none', 'x', undefined].map(stageLabelOf), ['T-30분 점검', '판매 중', undefined, undefined, undefined]);
  assert.equal(controlStatusOf({ kind: 'unknown' }), null);
  assert.deepEqual(controlStatusOf({ kind: 'ok' }), { kind: 'ok' });
  assert.equal(liveHostOf({ ...NOTHING, control: { kind: 'ok' } }).control, null, '회차가 없으면 자동 제어 정상이라고 적지 않는다');
});

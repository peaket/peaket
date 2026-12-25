// GAT-360 관제 입장 탭 실제 값 부품(EntryLive·EntryLiveView)의 서버 그리기 시험.
// ① 첫 그리기는 목업 수가 아니라 '불러오는 중'이고, 값이 오면 readiness·alerts 계약 칸을 그린다.
// ② 오류·재시도·오래된 값 표시. ③ ?state= 미리보기는 기존 보드 그대로. ④ 실제 경로에 보드 고정 타일이 남지 않는다.
import { register } from 'node:module';
import { test } from 'node:test';
import assert from 'node:assert/strict';

register('../board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';
globalThis.__SCANNER_ORIGIN__ = 'https://scanner.test';
globalThis.__CONSOLE_BUILD__ = 'mf';
globalThis.__CONSOLE_GRAFANA_URL__ = '';
globalThis.__CONSOLE_SENTRY_URL__ = '';
globalThis.__CONSOLE_LINK_HOSTS__ = '';

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { MemoryRouter } = await import('../board.test.app.mjs');
const { EntryLive, EntryLiveView } = await import('./EntryLive.tsx');
const { MainD, valsD } = await import('../board-d.tsx');
const { MainT, valsT } = await import('../board-t.tsx');
const { MainM, valsM } = await import('../board-m.tsx');

const E = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';
const NOW = Date.parse('2026-10-25T08:12:30Z');

/** 경보 목록은 계약 칸만 담는다(기기 이름·구역·경과·건수 없음) */
const READY = {
  schedule: { stage: 'entry', entryOpensAt: '2026-10-25T07:30:00Z', entryClosedAt: '2026-10-25T12:00:00Z' },
  scheduleError: null,
  alerts: [
    {
      kind: 'SCANNER_STALE',
      alertId: 'a1',
      severity: 'SEV2',
      title: '스캐너가 2분 넘게 변경분을 받지 못했다',
      startsAt: '2026-10-25T08:10:00Z',
      sourceKind: 'scanner-freshness:dev-1',
    },
    {
      kind: 'DUPLICATE_SURGE',
      alertId: 'a2',
      severity: 'SEV3',
      title: '중복 입장 이상 표시가 10분에 12건입니다',
      startsAt: '2026-10-25T08:09:20Z',
      sourceKind: `duplicate-surge:${E}`,
    },
  ],
  alertsError: null,
  updatedAt: NOW,
};

const view = (props) => renderToString(createElement(EntryLiveView, { nowMs: NOW, onRefresh: () => undefined, ...props }));
const renderBoard = (Main, vals, state, live) =>
  renderToString(
    createElement(
      MemoryRouter,
      { initialEntries: ['/dashboard'] },
      createElement(Main, { v: vals(state), ctx: { live, slot: 'normal', recentReleased: false, eventId: E, tabHref: (t) => `/dashboard?tab=${t}` } }),
    ),
  );
const BOARDS = [
  ['데스크톱', MainD, valsD],
  ['태블릿', MainT, valsT],
  ['휴대폰', MainM, valsM],
];

test('GAT-360 입장 탭 실제 값 부품은 첫 그리기에 목업 수를 쓰지 않고 불러오는 중이다', () => {
  const html = renderToString(createElement(MemoryRouter, null, createElement(EntryLive, { eventId: E })));
  assert.match(html, /입장 값을 불러오는 중/);
  assert.doesNotMatch(html, /7 \/ 7대|중복 입장 12|세션 밖 기록/);
});

test('GAT-360 ① 실제 값 입장 탭은 readiness 일정과 alerts 경보를 계약 칸으로 그린다', () => {
  const html = view({ snapshot: READY, failure: null, held: false, refreshing: false });
  assert.match(html, /현재 단계/);
  assert.match(html, /입장 중/);
  assert.match(html, /입장 시작/);
  assert.match(html, /16:30/);
  assert.match(html, /입장 마감/);
  assert.match(html, /21:00/);
  assert.match(html, /스캐너 신선도 경보/);
  assert.match(html, /SEV2 · 기준 2분 초과/);
  assert.match(html, /중복 입장 급증/);
  assert.match(html, /SEV3 · 10분 10건 기준/);
  assert.match(html, /중복 입장 이상 표시가 10분에 12건입니다/);
  assert.match(html, /마지막 갱신/);
  assert.match(html, /새로고침/);
  assert.match(html, /원천 없음/);
  assert.doesNotMatch(html, /7 \/ 7대|1,388명|30\.4%|2분 47초/);
});

test('GAT-360 ② 값을 읽지 못하면 5xx·네트워크 까닭과 다시 시도 버튼을 보인다', () => {
  const snapshot = {
    schedule: null,
    scheduleError: '회차 단계 원천이 서버 오류(HTTP 503)로 응답했습니다',
    alerts: null,
    alertsError: '입장 경보 원천에 닿지 못했습니다(네트워크 오류)',
    updatedAt: NOW,
  };
  const html = view({
    snapshot,
    failure: '회차 단계 원천이 서버 오류(HTTP 503)로 응답했습니다 · 입장 경보 원천에 닿지 못했습니다(네트워크 오류)',
    held: false,
    refreshing: false,
  });
  assert.match(html, /입장 값을 읽지 못했습니다/);
  assert.match(html, /HTTP 503/);
  assert.match(html, /네트워크 오류/);
  assert.match(html, /다시 시도/);
});

test('GAT-360 ② 새로 읽지 못하거나 60초가 지나면 오래된 값과 마지막 갱신 시각을 보인다', () => {
  const html = view({
    snapshot: READY,
    failure: '입장 경보 원천에 닿지 못했습니다(네트워크 오류)',
    held: true,
    refreshing: false,
    nowMs: NOW + 90_000,
  });
  assert.match(html, /오래된 값/);
  assert.match(html, /마지막으로 읽은 값을 보여 줍니다/);
  assert.match(html, /마지막 갱신/);
  assert.match(html, /1분 30초 전/);
  assert.match(html, /새로고침/);
});

test('GAT-360 ③ ?state= 미리보기 입장 탭은 세 배치 모두 기존 보드 고정 자료 그대로다', () => {
  for (const [name, Main, vals] of BOARDS) {
    const html = renderBoard(Main, vals, '입장 탭', false);
    assert.match(html, /7 \/ 7대/, `${name} 미리보기에 고정 타일이 없다`);
    assert.match(html, /2분 47초/, `${name} 미리보기에 기기별 동기화 고정값이 없다`);
    assert.match(html, /1,388명/, `${name} 미리보기에 게이트 차트 고정값이 없다`);
    assert.match(html, /30\.4%/, `${name} 미리보기에 거부 사유 차트 고정값이 없다`);
    assert.doesNotMatch(html, /입장 값을 불러오는 중/, `${name} 미리보기가 실제 값 화면을 그린다`);
    assert.doesNotMatch(html, /data-source="unavailable"/, `${name} 미리보기에 원천 없음 카드가 있다`);
  }
});

test('GAT-360 ④ 실제 값 입장 탭은 세 배치 모두 보드 고정 타일을 그리지 않고 원천 없음 자리를 밝힌다', () => {
  for (const [name, Main, vals] of BOARDS) {
    const html = renderBoard(Main, vals, '입장 탭', true);
    assert.match(html, /입장 값을 불러오는 중/, `${name} 실제 값 화면이 불러오는 중을 그리지 않는다`);
    assert.match(html, /원천 없음/, `${name} 실제 값 화면에 원천 없음 자리가 없다`);
    for (const fixed of ['7 / 7대', '2분 47초', '23건', '15건', '9 · 4건', '1,388명', '30.4%', '서문-02', '84ms', '16:30 입장 시작부터']) {
      assert.equal(html.includes(fixed), false, `${name} 실제 값 입장 탭에 보드 고정값 '${fixed}'가 남아 있다`);
    }
  }
});

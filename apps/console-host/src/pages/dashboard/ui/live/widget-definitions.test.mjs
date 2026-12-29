// 대시보드 위젯 정의(model/live-widgets.ts)가 서버의 위젯 키·원격 패키지·보드 견본과 어긋나지 않는지(ADR-0360 결정 9, ADR-0371 결정 8, docs/frontend.md §4.5·§5.7).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { register } from 'node:module';
import { test } from 'node:test';

register('../board.test.resolve.mjs', import.meta.url);
globalThis.__PREVIEW__ = false;
globalThis.__OPS_API_ORIGIN__ = 'https://ops-api.test';
globalThis.__CONSOLE_BUILD__ = 'mf';
globalThis.__CONSOLE_GRAFANA_URL__ = '';

const { createElement } = await import('react');
const { renderToString } = await import('react-dom/server');
const { FreshnessBadge } = await import('./frame.tsx');
const { FailCard } = await import('../WidgetSlot.tsx');
const { DASHBOARD_WIDGET_KEYS, LIVE_WIDGETS, freshnessOf, liveValueStateOf } = await import('../../model/live-widgets.ts');
const { WIDGET_CHARTS } = await import('../../model/widget-charts.ts');
const { KPI_GROUPS } = await import('../../model/kpi-tiles.ts');
const { ROWS } = await import('./SaturationWidget.tsx');
const { REMOTE_NAMES } = await import('../../../../shared/lib/remotes/remote-loader.ts');

const AT = '2026-11-23T11:15:00.000Z';
const root = new URL('../../../../../../../', import.meta.url);
const read = (p) => readFileSync(new URL(p, root), 'utf8');

test('SCR-029 ① 화면의 위젯 키는 서버 WIDGET_KEYS와 같고, 위젯 이름은 겹치지 않는다', () => {
  const block = read('services/ops-svc/src/modules/live/domain/widgets.ts').match(/export const WIDGET_KEYS = \[([\s\S]*?)\] as const;/);
  assert.ok(block, '서버 WIDGET_KEYS를 찾지 못했다');
  const serverKeys = [...block[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  assert.deepEqual([...DASHBOARD_WIDGET_KEYS].sort(), [...serverKeys].sort());
  const names = LIVE_WIDGETS.map((w) => w.name);
  assert.equal(new Set(names).size, names.length);
});

test('SCR-029 ① 원격으로 그리는 위젯은 그 팀 패키지가 실제로 노출한 위젯이고, 노출한 것은 모두 화면에 있다', () => {
  const exposed = [...REMOTE_NAMES].flatMap((team) => [...read(`apps/widgets/${team}/src/remote.ts`).matchAll(/defineWidget\(\{\s*name: '([^']+)'/g)].map((m) => `${team}/${m[1]}`));
  assert.ok(exposed.length > 0);
  assert.deepEqual(LIVE_WIDGETS.filter((w) => w.view === 'remote').map((w) => `${w.team}/${w.name}`).sort(), exposed.sort());
});

test('SCR-029 ① 값의 상태와 신선도 경계가 5초에서 갈린다', () => {
  assert.equal(liveValueStateOf(undefined, false), 'loading');
  assert.equal(liveValueStateOf(undefined, true), 'error');
  assert.equal(liveValueStateOf({ error: 'source-unavailable' }, false), 'unavailable');
  assert.equal(liveValueStateOf({}, true), 'value', '흐름이 값을 줬으면 앞선 조회 실패를 보이지 않는다');
  assert.deepEqual(freshnessOf(AT, Date.parse(AT) + 5_000), { stale: false, text: '5초 전' });
  assert.deepEqual(freshnessOf(AT, Date.parse(AT) + 6_000), { stale: true, text: '오래된 값 · 6초 전' });
  assert.deepEqual(freshnessOf(AT, Date.parse(AT) + 200_000), { stale: true, text: '오래된 값 · 3분 20초 전' });
  assert.equal(freshnessOf(undefined, 0), null);
  assert.equal(freshnessOf('not-a-date', 0), null);
  assert.match(renderToString(createElement(FreshnessBadge, { at: AT, nowMs: Date.parse(AT) + 6_000 })), /slo-burning.*오래된 값 · 6초 전/);
});

test('SCR-029 실패 카드는 보드(sample)에서만 견본 시각·주소와 개발자 말을 그리고, 부르는 쪽이 아무것도 넘기지 않으면 단추를 그리지 않는다', () => {
  const card = (props) => renderToString(createElement(FailCard, { title: '구역별 잔여석', ...props }));
  assert.doesNotMatch(card({}), /KST|peaket\.example|다시 시도/);
  assert.match(card({ onRetry: () => undefined }), /다시 시도/);
  assert.doesNotMatch(card({ remote: true, onRetry: () => undefined }), /KST|peaket\.example|무결성/);
  assert.match(card({ sample: true }), /20:03:52 KST/);
});

test('SCR-029 그래프와 핵심 숫자의 추세선은 서버가 지난 값을 주는 칸만 그린다', () => {
  const block = read('services/ops-svc/src/modules/live/adapters/prometheus-board-source.ts').match(/export const HISTORY_PARTS[^{]*\{([\s\S]*?)\n\};/);
  const names = Object.fromEntries([...block[1].matchAll(/'([^']+)': \[([^\]]*)\]/g)].map(([, key, list]) => [key, list.match(/[a-zA-Z0-9]+/g)]));
  // 입장 자리는 원격 위젯과 같은 원천이 준다
  names['queue-admission-rate.summary'] = read('services/ops-svc/src/modules/live/adapters/prometheus-widget-source.ts').match(/const names = \[([^\]]*)\] as const/)[1].match(/[a-zA-Z0-9]+/g);
  for (const [key, charts] of Object.entries(WIDGET_CHARTS)) for (const { lines } of charts) for (const { name } of lines) assert.ok(names[key]?.includes(name), `${key} ${name}`);
  for (const { key, tiles } of Object.values(KPI_GROUPS).flat()) for (const { line } of tiles) if (line) assert.ok(names[key]?.includes(line), `${key} ${line}`);
});

test('SCR-029 포화도 막대의 주의 자리와 끝은 서버가 단계를 정하는 기준과 같다', () => {
  const block = read('services/ops-svc/src/modules/live/adapters/prometheus-judgement-sources.ts').match(/SATURATION_THRESHOLDS[^=]*= \{([\s\S]*?)\n\};/);
  const limits = Object.fromEntries([...block[1].matchAll(/(\w+): \{ warn: ([\d._]+), danger: ([\d._]+) \}/g)].map(([, key, warn, danger]) => [key, { warn: Number(warn.replaceAll('_', '')), danger: Number(danger.replaceAll('_', '')) }]));
  assert.equal(Object.keys(limits).length, ROWS.length);
  for (const { key, warn, full } of ROWS) {
    assert.equal(warn, limits[key].warn, key);
    // 비율인 값은 100%가 끝이고, 나머지는 위험이 시작되는 값이 끝이다
    assert.equal(full, key === 'cpu' || key === 'redisMemory' ? 1 : limits[key].danger, key);
  }
});

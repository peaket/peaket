// FE-T27 ⑧ 관제 대역 시험. 실제 HTTP로 붙어 위젯 흐름·경보 몰림·REST를 본다.
// 모양은 docs/api/openapi.yaml(OpsAlert·OpsAlertList·OpsWidget*)과 asyncapi sse.ops-live·sse.ops-event-live에서 가져온다.
// real-time: 대역은 열린 연결과 타이머가 전부라 실제 포트로 본다. 기다림은 모두 사건 수나 조건이다. FE-T27
// ⑧-11(하트비트)은 시계를 바꿔야 해서 ops-heartbeat.test.mjs에 따로 둔다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHook } from 'node:async_hooks';
import { startOpsStub } from '../console-baseline/ops-stub.mjs';
import { startOpsStream } from './ops-stream.mjs';
import { enumOf, loadCanon, openSse, propertiesOf, requiredOf, until } from './soak.test.fixtures.mjs';

const canon = loadCanon();
const EVENT_A = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e01';
const EVENT_B = '0b8f1f2e-4a1d-4c1e-9b5a-1f0a2b3c4e02';
const LIMIT = { timeout: 30_000 };
/** 위젯 키 → openapi 스키마 이름 */
const WIDGETS = {
  'queue-admission-rate.summary': 'OpsWidgetQueueAdmissionRateSummary',
  'purchase-pg-status.summary': 'OpsWidgetPurchasePgStatusSummary',
  'rt-sales.summary': 'OpsWidgetRtSalesSummary',
  'ops-readiness.checklist': 'OpsWidgetOpsReadinessChecklist',
  'ops-budget.journeys': 'OpsWidgetOpsBudgetJourneys',
  'ops-saturation.summary': 'OpsWidgetOpsSaturationSummary',
  'ops-diagnostics.summary': 'OpsWidgetOpsDiagnosticsSummary',
  'queue-entry-throughput.summary': 'OpsWidgetQueueEntryThroughputSummary',
  'purchase-seat-hold.summary': 'OpsWidgetPurchaseSeatHoldSummary',
  'purchase-payment-budget.summary': 'OpsWidgetPurchasePaymentBudgetSummary',
  'bot-block.summary': 'OpsWidgetBotBlockSummary',
  'verification.summary': 'OpsWidgetVerificationSummary',
  'purchase-funnel.summary': 'OpsWidgetPurchaseFunnelSummary',
  'queue-order.summary': 'OpsWidgetQueueOrderSummary',
  'queue-file.summary': 'OpsWidgetQueueFileSummary',
  'queue-cdn-edge.summary': 'OpsWidgetQueueCdnEdgeSummary',
  'providers.summary': 'OpsWidgetProvidersSummary',
  'errors.summary': 'OpsWidgetErrorsSummary',
  'ops-auto-actions.list': 'OpsWidgetOpsAutoActionsList',
};
const KEYS = Object.keys(WIDGETS);

const widgetUrl = (ops, eventId, keys) => `${ops.origin}/v1/ops/events/${eventId}/live?widgets=${encodeURIComponent(keys.join(','))}`;

/** 시험이 끝나면 닫는 대역 */
async function stage(t, options) {
  const ops = await startOpsStream(options);
  t.after(() => ops.close());
  return ops;
}

async function json(url) {
  const res = await fetch(url, { headers: { connection: 'close' } });
  return { status: res.status, type: res.headers.get('content-type'), body: await res.json() };
}

/** 시각 칸을 모두 뺀 값. 시각만 바뀌고 숫자가 멈춘 흐름을 가려낸다 */
const withoutTimes = (value) => JSON.stringify(value, (key, v) => (/^(at|.*At)$/.test(key) ? undefined : v));

/** 부를 때마다 1초씩 가는 시계. 2030년에서 시작해 실제 시계를 쓴 값과 섞이지 않는다 */
function steppingClock() {
  const start = Date.parse('2030-01-01T00:00:00.000Z');
  let ms = start;
  return { start, now: () => (ms += 1_000), read: () => ms };
}

test('FE-T27 ⑧-1 연결마다 키마다 정한 간격에 한 번 위젯 사건을 보낸다', LIMIT, async (t) => {
  const intervalMs = 50;
  const ops = await stage(t, { intervalMs });
  const keys = ['rt-sales.summary', 'queue-admission-rate.summary'];
  const started = performance.now();
  const [one, two] = await Promise.all([openSse(widgetUrl(ops, EVENT_A, keys)), openSse(widgetUrl(ops, EVENT_A, keys))]);
  for (const stream of [one, two]) {
    assert.equal(stream.status, 200);
    assert.match(stream.headers['content-type'], /^text\/event-stream/);
    const count = (key) => stream.of('widget').filter((w) => w.widgetKey === key).length;
    await until(() => keys.every((key) => count(key) >= 12), '두 키의 사건 12개씩');
    const elapsed = performance.now() - started;
    for (const key of keys) {
      // 처음 한 번은 바로 올 수 있다. 시계 눈금 오차로 하나를 더 봐준다
      assert.ok(count(key) <= elapsed / intervalMs + 2, `${key} ${count(key)}개가 ${elapsed}ms 만에 왔다`);
    }
    assert.ok(Math.abs(count(keys[0]) - count(keys[1])) <= 1, '두 키가 같은 빠르기다');
  }
});

test('FE-T27 ⑧-2 간격을 주지 않으면 정본대로 위젯마다 초당 한 건이다', LIMIT, async (t) => {
  const ops = await stage(t);
  const started = performance.now();
  const stream = await openSse(widgetUrl(ops, EVENT_A, ['rt-sales.summary']));
  await until(() => stream.of('widget').length >= 3, '기본 간격의 사건 셋');
  const perSecond = 2 / ((performance.now() - started) / 1_000);
  // 처음 값이 바로 오면 1, 한 간격 뒤에 오면 2/3이다
  assert.ok(perSecond <= canon.widgetPerSecond * 1.05 && perSecond >= canon.widgetPerSecond * 0.5, `초당 ${perSecond}건`);
});

test('FE-T27 ⑧-3 위젯 사건은 계약의 모양이고 시각은 넘겨받은 시계에서 온다', LIMIT, async (t) => {
  const clock = steppingClock();
  const ops = await stage(t, { intervalMs: 20, now: clock.now });
  const stream = await openSse(widgetUrl(ops, EVENT_A, KEYS));
  await until(() => KEYS.every((key) => stream.of('widget').filter((w) => w.widgetKey === key).length >= 3), '키마다 사건 셋');
  for (const key of KEYS) {
    const sent = stream.of('widget').filter((w) => w.widgetKey === key);
    for (const message of sent) {
      for (const name of requiredOf(WIDGETS[key])) assert.ok(name in message.value, `${key} ${name}`);
      assert.equal(message.value.widgetKey, key);
      assert.equal(message.value.eventId, EVENT_A, key);
      assert.equal(message.value.at, message.at, key);
      const at = Date.parse(message.at);
      assert.ok(at > clock.start && at <= clock.read(), `${key} 시각 ${message.at}`);
    }
    const times = sent.map((m) => Date.parse(m.at));
    assert.ok(times.every((x, i) => i === 0 || x > times[i - 1]), `${key} 시각이 앞으로 간다`);
  }
});

test('FE-T27 ⑧-4 모든 위젯의 값이 사건마다 달라진다(시각만 바뀌는 것은 멈춘 값이다)', LIMIT, async (t) => {
  const ops = await stage(t, { intervalMs: 20 });
  const stream = await openSse(widgetUrl(ops, EVENT_A, KEYS));
  await until(() => KEYS.every((key) => stream.of('widget').filter((w) => w.widgetKey === key).length >= 8), '키마다 사건 여덟');
  for (const key of KEYS) {
    const values = stream.of('widget').filter((w) => w.widgetKey === key).map((w) => withoutTimes(w.value));
    const same = values.filter((v, i) => i > 0 && v === values[i - 1]);
    assert.deepEqual(same, [], key);
  }
});

test('FE-T27 ⑧-5 회차가 다르면 흐름과 조회의 값도 다르다', LIMIT, async (t) => {
  const ops = await stage(t, { intervalMs: 20 });
  const key = 'rt-sales.summary';
  const [a, b] = await Promise.all([openSse(widgetUrl(ops, EVENT_A, [key])), openSse(widgetUrl(ops, EVENT_B, [key]))]);
  await until(() => [a, b].every((s) => s.of('widget').length >= 5), '두 회차의 사건 다섯씩');
  // 사건마다 값이 바뀌므로 다르기만 해서는 회차를 가렸는지 모른다. 두 회차의 판매 수 범위가 떨어져 있어야 한다
  const ranges = [a, b].map((s) => s.of('widget').slice(0, 5).map((w) => w.value.sold)).map((sold) => ({ min: Math.min(...sold), max: Math.max(...sold) }));
  const [low, high] = ranges.sort((x, y) => x.min - y.min);
  assert.ok(low.max < high.min, `두 회차의 판매 수가 섞인다 ${JSON.stringify(ranges)}`);
  assert.deepEqual([...new Set(b.of('widget').map((w) => w.value.eventId))], [EVENT_B]);

  const query = async (eventId) => (await json(`${ops.origin}/v1/ops/widgets/${key}?eventId=${eventId}`)).body;
  const [queryA, queryB] = [await query(EVENT_A), await query(EVENT_B)];
  assert.equal(queryA.eventId, EVENT_A);
  assert.equal(queryB.eventId, EVENT_B);
  assert.notEqual(queryA.sold, queryB.sold);
});

test('FE-T27 ⑧-6 모르는 위젯 키는 흐름에서 422, 조회에서 404이고 흐름을 열지 않는다', LIMIT, async (t) => {
  const ops = await stage(t, { intervalMs: 20 });
  for (const widgets of ['no-such.widget', 'rt-sales.summary,no-such.widget', '', 'toString']) {
    const res = await json(`${ops.origin}/v1/ops/events/${EVENT_A}/live?widgets=${encodeURIComponent(widgets)}`);
    assert.equal(res.status, 422, widgets);
    assert.match(res.type, /^application\/problem\+json/, widgets);
    assert.equal(res.body.status, 422, widgets);
  }
  const missing = await json(`${ops.origin}/v1/ops/widgets/no-such.widget?eventId=${EVENT_A}`);
  assert.equal(missing.status, 404);
  assert.match(missing.type, /^application\/problem\+json/);
  assert.equal(ops.stats.openWidgetStreams, 0);
  assert.equal(ops.stats.widgetEvents, 0);
});

test('FE-T27 ⑧-7 위젯 조회는 흐름과 같은 칸을 주고(그래프의 지난 값만 더할 수 있다) 시각은 지금이다', LIMIT, async (t) => {
  const clock = steppingClock();
  const ops = await stage(t, { intervalMs: 20, now: clock.now });
  const stream = await openSse(widgetUrl(ops, EVENT_A, KEYS));
  await until(() => KEYS.every((key) => stream.of('widget').some((w) => w.widgetKey === key)), '키마다 첫 사건');
  const columns = (value) => Object.keys(value).filter((k) => !['series', 'history'].includes(k)).sort();
  for (const key of KEYS) {
    const before = clock.read();
    const { status, body } = await json(`${ops.origin}/v1/ops/widgets/${encodeURIComponent(key)}?eventId=${EVENT_A}`);
    assert.equal(status, 200, key);
    assert.ok(Date.parse(body.at) > before, `${key} 시각 ${body.at}`);
    assert.deepEqual(columns(body), columns(stream.of('widget').find((w) => w.widgetKey === key).value), key);
    if (!body.history) continue;
    const { from, stepSeconds, lines } = body.history;
    // 지난 값의 끝 점이 지금이어야 흐름의 값이 그 뒤에 이어진다
    for (const [name, points] of Object.entries(lines)) assert.equal(Date.parse(from) + (points.length - 1) * stepSeconds * 1_000, Date.parse(body.at), `${key} ${name}`);
  }
});

test('FE-T27 ⑧-8 경보 몰림은 시작해야 나오고, 정한 빠르기로 서로 다른 경보를 정확히 그 수만 보낸다', LIMIT, async (t) => {
  const intervalMs = 100;
  const ops = await stage(t, { intervalMs, burst: { perSecond: 10, seconds: 2 } });
  const live = await openSse(`${ops.origin}/v1/ops/live`);
  const widgets = await openSse(widgetUrl(ops, EVENT_A, ['rt-sales.summary']));
  await until(() => widgets.of('widget').length >= 5, '몰림 전 위젯 사건');
  assert.deepEqual(live.of('alert'), []);
  assert.deepEqual((await json(`${ops.origin}/v1/ops/alerts`)).body.items, []);

  const started = performance.now();
  const before = widgets.of('widget').length;
  ops.startBurst();
  await until(() => live.of('alert').length >= 20, '경보 스무 건');
  const elapsed = performance.now() - started;
  // 초마다 묶어 보내도 둘째 묶음은 1초 뒤다. 한꺼번에 쏟으면 여기서 걸린다
  assert.ok(elapsed >= 900, `스무 건이 ${elapsed}ms 만에 왔다`);
  // 느린 쪽은 벽시계 대신 같은 동안의 위젯 사건 수로 본다. 2초 몫의 몰림이 세 배로 늘어지면 정본보다 약하고, 판정이 빼는 1분을 벗어난다
  const seen = widgets.of('widget').length;
  const planned = 2_000 / intervalMs;
  assert.ok(seen - before <= planned * 1.5, `몰림 동안 위젯 사건이 ${planned}번쯤이어야 하는데 ${seen - before}번이다`);
  await until(() => widgets.of('widget').length >= seen + 6, '몰림이 끝난 뒤의 위젯 사건');
  assert.equal(live.of('alert').length, 20);
  assert.equal(new Set(live.of('alert').map((a) => a.alertId)).size, 20);
  assert.equal(ops.stats.alertEvents, 20);
});

test('FE-T27 ⑧-9 경보는 계약 OpsAlert의 모양이고 울리는 중이며, 순번이 목록의 마지막 번호와 이어진다', LIMIT, async (t) => {
  const clock = steppingClock();
  const ops = await stage(t, { burst: { perSecond: 10, seconds: 1 }, now: clock.now });
  const live = await openSse(`${ops.origin}/v1/ops/live`);
  ops.startBurst();
  await until(() => live.of('alert').length >= 10, '경보 열 건');
  for (const alert of live.of('alert')) {
    for (const key of requiredOf('OpsAlert')) assert.ok(key in alert, key);
    assert.deepEqual(Object.keys(alert).filter((k) => !propertiesOf('OpsAlert').includes(k)), []);
    assert.equal(typeof alert.alertId, 'string');
    assert.equal(alert.status, 'firing');
    assert.ok(enumOf('OpsAlert', 'severity').includes(alert.severity), alert.severity);
    assert.ok(enumOf('OpsAlert', 'kind').includes(alert.kind), alert.kind);
    const at = Date.parse(alert.startsAt);
    assert.ok(at > clock.start && at <= clock.read(), alert.startsAt);
  }
  const ids = live.frames.filter((f) => f.event === 'alert').map((f) => Number(f.id));
  assert.ok(ids.every((id, i) => Number.isInteger(id) && (i === 0 || id > ids[i - 1])), `순번 ${ids}`);
  const { body } = await json(`${ops.origin}/v1/ops/alerts`);
  assert.deepEqual(Object.keys(body).sort(), [...requiredOf('OpsAlertList')].sort());
  assert.equal(body.seq, ids.at(-1));
  const byId = (xs) => [...xs].sort((a, b) => a.alertId.localeCompare(b.alertId));
  assert.deepEqual(byId(body.items), byId(live.of('alert')));
});

test('FE-T27 ⑧-10 경보 목록은 최근 500건까지만 준다', LIMIT, async (t) => {
  const ops = await stage(t, { burst: { perSecond: 520, seconds: 1 } });
  const live = await openSse(`${ops.origin}/v1/ops/live`);
  ops.startBurst();
  await until(() => live.of('alert').length >= 520, '경보 520건');
  const { items } = (await json(`${ops.origin}/v1/ops/alerts`)).body;
  // openapi OpsAlertList.items의 maxItems
  assert.equal(items.length, 500);
  const recent = live.of('alert').slice(-500).map((a) => a.alertId).sort();
  assert.deepEqual(items.map((a) => a.alertId).sort(), recent);
});

test('FE-T27 ⑧-12 셈은 실제로 보낸 사건과 열린 흐름 수이고 기존 대역의 칸을 그대로 둔다', LIMIT, async (t) => {
  const ops = await stage(t, { intervalMs: 20 });
  const old = await startOpsStub();
  t.after(() => old.close());
  for (const key of Object.keys(old.stats)) assert.ok(key in ops.stats, key);
  assert.match(ops.origin, /^http:\/\/127\.0\.0\.1:\d+$/);

  const live = await openSse(`${ops.origin}/v1/ops/live`);
  const one = await openSse(widgetUrl(ops, EVENT_A, KEYS));
  assert.equal(ops.stats.openLiveStreams, 1);
  assert.equal(ops.stats.openWidgetStreams, 1);
  // 같은 순간의 두 수가 만나야 한다. 사건을 두 번 세면 영영 만나지 않는다
  await until(() => one.of('widget').length >= 14 && one.of('widget').length === ops.stats.widgetEvents, '보낸 수와 받은 수');
  const two = await openSse(widgetUrl(ops, EVENT_B, KEYS));
  assert.equal(ops.stats.openWidgetStreams, 2);
  one.close();
  await until(() => ops.stats.openWidgetStreams === 1, '하나 닫힘');
  two.close();
  live.close();
  await until(() => ops.stats.openWidgetStreams === 0 && ops.stats.openLiveStreams === 0, '모두 닫힘');
});

test('FE-T27 ⑧-13 닫힌 연결의 타이머는 남지 않는다(타이머를 어떻게 걸었든 연 만큼 되돌아온다)', LIMIT, async (t) => {
  // 기다림 값을 가리지 않고 이 프로세스의 살아 있는 타이머를 모두 센다. unref한 것도, 이어 거는 setTimeout도 잡힌다
  const alive = new Set();
  const hook = createHook({
    init(id, type) {
      if (type === 'Timeout') alive.add(id);
    },
    destroy(id) {
      alive.delete(id);
    },
  }).enable();
  t.after(() => hook.disable());
  // until은 타이머로 기다려 셈에 섞인다. 여기서는 사건 고리를 돌려 기다린다
  const settle = async (most) => {
    const deadline = performance.now() + 10_000;
    while (alive.size > most && performance.now() < deadline) await new Promise((resolve) => setImmediate(resolve));
    return alive.size;
  };
  const ops = await startOpsStream({ intervalMs: 37 });
  t.after(() => ops.close());
  const before = alive.size;
  // 셈이 되는지 먼저 본다. 셀 수 없으면 아래가 늘 통과한다
  const probe = setTimeout(() => {}, 60_000).unref();
  assert.equal(alive.size, before + 1);
  clearTimeout(probe);
  assert.equal(await settle(before), before);
  const openAndClose = async (url, event) => {
    const streams = await Promise.all(Array.from({ length: 5 }, () => openSse(url)));
    await until(() => streams.every((s) => s.of(event).length >= 1), `${event} 사건`);
    for (const s of streams) s.close();
    await until(() => ops.stats.openWidgetStreams === 0 && ops.stats.openLiveStreams === 0, '닫힘');
  };
  for (const [url, event] of [[widgetUrl(ops, EVENT_A, ['rt-sales.summary']), 'widget'], [`${ops.origin}/v1/ops/live`, 'control']]) {
    for (let i = 0; i < 4; i += 1) await openAndClose(url, event);
    const left = await settle(before);
    assert.ok(left <= before, `${event} 흐름을 열기 전 ${before}개, 닫은 뒤 ${left}개`);
  }
  await ops.close();
  assert.equal(await settle(0), 0);
});

test('FE-T27 ⑧-14 닫으면 열린 흐름과 도는 경보 몰림이 함께 끝나고 다시 붙지 않는다', LIMIT, async () => {
  const ops = await startOpsStream({ intervalMs: 20, burst: { perSecond: 20, seconds: 60 } });
  const live = await openSse(`${ops.origin}/v1/ops/live`);
  const widgets = await openSse(widgetUrl(ops, EVENT_A, ['rt-sales.summary']));
  ops.startBurst();
  await until(() => live.of('alert').length >= 3 && widgets.of('widget').length >= 3, '두 흐름의 사건');
  await ops.close();
  await until(() => live.ended && widgets.ended, '흐름 끝남');
  const { alertEvents, widgetEvents } = ops.stats;
  await assert.rejects(fetch(`${ops.origin}/v1/ops/alerts`));
  // 다른 대역의 사건 수로 시간이 갔음을 본다
  const other = await startOpsStream({ intervalMs: 20 });
  try {
    const clock = await openSse(widgetUrl(other, EVENT_A, ['rt-sales.summary']));
    await until(() => clock.of('widget').length >= 15, '그 뒤의 시간');
    clock.close();
  } finally {
    await other.close();
  }
  assert.equal(ops.stats.alertEvents, alertEvents);
  assert.equal(ops.stats.widgetEvents, widgetEvents);
});

test('FE-T27 ⑧-15 나머지 REST는 기존 대역과 같은 상태와 칸을 준다', LIMIT, async (t) => {
  const ops = await stage(t);
  const old = await startOpsStub();
  t.after(() => old.close());
  for (const path of [
    `/v1/ops/events/${EVENT_A}/readiness`,
    '/v1/ops/alerts',
    '/v1/ops/commands',
    '/v1/ops/auth/sessions/me',
    '/v1/ops/auth/access-tokens',
    '/v1/ops/no-such-path',
  ]) {
    const [mine, theirs] = [await json(`${ops.origin}${path}`), await json(`${old.origin}${path}`)];
    assert.equal(mine.status, theirs.status, path);
    assert.deepEqual(Object.keys(mine.body).sort(), Object.keys(theirs.body).sort(), path);
  }
  const { body } = await json(`${ops.origin}/v1/ops/events/${EVENT_B}/readiness`);
  assert.equal(body.eventId, EVENT_B);
});

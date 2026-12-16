// FE-T27 관제 API 대역: 위젯마다 초당 한 건의 흐름, 경보 몰림, 화면이 부르는 REST.
// console-baseline/stage.mjs의 startStage가 받는 ops 자리에 들어간다. 바뀌지 않는 값의 모양은 그 폴더의 ops-stub.mjs에서 가져온다.
// 몇 시간 켜 두므로 쌓이는 것은 최근 경보 목록뿐이고 상한이 있다. 닫힌 연결의 타이머는 바로 지운다.
import { createServer } from 'node:http';
import { EVENT_ID } from '../console-baseline/lib.mjs';
import { control, readiness, widgetValues } from '../console-baseline/ops-stub.mjs';

const HEARTBEAT_MS = 15_000;
/** 경보를 내보낼 때가 됐는지 보는 간격. 그때까지 밀린 몫을 한 번에 보낸다 */
const BURST_TICK_MS = 50;
/** openapi OpsAlertList.items의 상한 */
const ALERTS_MAX = 500;

/** 회차 ID → 1~200. 회차마다 판매 수의 범위를 떼어 놓는다 */
const eventRank = (eventId) => ([...eventId.toLowerCase()].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 99_991, 7) % 200) + 1;

/** 0 이상 span 미만을 도는 값. span은 열린 흐름 수보다 커서 잇단 두 사건의 값이 같지 않다 */
const wave = (turn, span) => turn % span;

/** 판매 수와 거기서 나오는 칸. 구역의 합이 전체와 맞는다 */
function salesOf(turn, eventId) {
  const sold = eventRank(eventId) * 1_000 + wave(turn, 499);
  const remaining = 600 - wave(turn, 499);
  const split = (total, a, b) => [Math.floor(total * a), Math.floor(total * b), total - Math.floor(total * a) - Math.floor(total * b)];
  const soldBy = split(sold, 0.3, 0.3);
  const leftBy = split(remaining, 0.2, 0.35);
  return {
    sold,
    remaining,
    salesAmount: sold * 80_000,
    ordersConfirmed: Math.floor(sold / 2),
    ticketsIssued: sold - 10,
    waiting: 1_500 + wave(turn, 397),
    queueEntries: 5_000 + wave(turn, 997),
    sections: ['A', 'B', 'C'].map((sectionId, i) => ({ sectionId, sold: soldBy[i], remaining: leftBy[i] })),
  };
}

/** 위젯 키마다 사건에 따라 바뀌는 칸. 화면에 보이는 숫자를 바꿔 다시 그리게 한다 */
const MOVING = {
  'queue-admission-rate.summary': (turn) => ({ ratio: 0.5 + wave(turn, 41) / 100, slotsUsed: 900 + wave(turn, 97), inFlight: 200 + wave(turn, 89), soonWaiting: 1_500 + wave(turn, 397) }),
  'purchase-pg-status.summary': (turn, { fixed }) => ({ pgs: fixed.pgs.map((pg) => ({ ...pg, limitRatio: 10 + wave(turn, 67) })) }),
  'rt-sales.summary': (turn, { eventId }) => salesOf(turn, eventId),
  'ops-readiness.checklist': (turn, { fixed, at }) => ({
    items: fixed.items.map((item) => ({ ...item, at, ...(item.key === 'clock-offset' ? { value: 1 + wave(turn, 47) } : {}) })),
  }),
  'ops-budget.journeys': (turn, { fixed }) => ({
    journeys: fixed.journeys.map((j) => {
      const used = 10 + wave(turn, 59);
      return { ...j, used, remaining: j.allowed - used, burnShort: 0.3 + wave(turn, 23) / 10 };
    }),
  }),
  'ops-saturation.summary': (turn, { fixed }) => ({
    cpu: { ...fixed.cpu, value: 0.2 + wave(turn, 37) / 100 },
    redisMemory: { ...fixed.redisMemory, value: 0.3 + wave(turn, 31) / 100 },
    kafkaLag: { ...fixed.kafkaLag, value: 100 + wave(turn, 211) },
  }),
  'ops-diagnostics.summary': (turn) => ({ rumInpP75Ms: 100 + wave(turn, 61), rumLcpP75Ms: 1_000 + wave(turn, 503) }),
};

/** 위젯 값 하나. 그래프 창(series)은 조회에만 싣는다 */
function widgetValue(key, { eventId, turn, at, withSeries = false }) {
  const { series, ...fixed } = widgetValues[key];
  return { ...fixed, ...MOVING[key](turn, { fixed, eventId, at }), eventId, at, ...(withSeries && series ? { series } : {}) };
}

const SEVERITIES = ['SEV3', 'SEV2', 'SEV3', 'SEV1'];
const KINDS = ['slo', 'cause', 'flow', 'hygiene'];

/** 울리는 경보 하나. 절반은 첫 회차의 것이고 나머지는 플랫폼 묶음에 든다 */
const alertOf = (n, at) => ({
  alertId: `soak-${n}`,
  status: 'firing',
  startsAt: at,
  severity: SEVERITIES[n % SEVERITIES.length],
  title: `장시간 시험 경보 ${n}`,
  kind: KINDS[n % KINDS.length],
  runbookUrl: 'https://runbook.ops.peaket.example/RB-07',
  ...(n % 2 === 0 ? { eventId: EVENT_ID } : {}),
});

const send = (res, status, type, body) => {
  res.writeHead(status, { 'content-type': `${type}; charset=utf-8`, 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
};
const json = (res, body) => send(res, 200, 'application/json', body);
const problem = (res, status, type) => send(res, status, 'application/problem+json', { type: `https://peaket.example/problems/${type}`, title: type, status });

/**
 * @param {{ intervalMs?: number, burst?: { perSecond: number, seconds: number } | null, now?: () => number }} [o]
 */
export async function startOpsStream({ intervalMs = 1_000, burst = null, now = Date.now } = {}) {
  const stats = { requests: 0, streams: 0, widgets: 0, byPath: {}, widgetEvents: 0, alertEvents: 0, openWidgetStreams: 0, openLiveStreams: 0 };
  const liveStreams = new Set();
  /** 최근 경보(새것이 앞) */
  let alerts = [];
  let alertSeq = 0;
  let burstTimer;
  /** 값이 나갈 때마다 하나씩 는다. 흐름을 다시 열어도 처음으로 돌아가지 않아, 다시 연 뒤 같은 때의 값이 되풀이되지 않는다 */
  let turn = 0;

  const at = () => new Date(now()).toISOString();

  /** SSE 흐름 하나를 연다. 닫히면 하트비트를 지우고 onClose를 부른다 */
  function openStream(res, onClose) {
    stats.streams += 1;
    res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    res.write('retry: 10000\n\n');
    const heartbeat = setInterval(() => res.write(': hb\n\n'), HEARTBEAT_MS);
    res.on('close', () => {
      clearInterval(heartbeat);
      onClose();
    });
  }

  function openWidgets(res, eventId, keys) {
    const push = () => {
      turn += 1;
      const time = at();
      for (const key of keys) {
        const value = widgetValue(key, { eventId, turn, at: time });
        res.write(`event: widget\ndata: ${JSON.stringify({ widgetKey: key, at: time, value })}\n\n`);
        stats.widgets += 1;
        stats.widgetEvents += 1;
      }
    };
    const timer = setInterval(push, intervalMs);
    stats.openWidgetStreams += 1;
    openStream(res, () => {
      clearInterval(timer);
      stats.openWidgetStreams -= 1;
    });
    push();
  }

  function openLive(res) {
    liveStreams.add(res);
    stats.openLiveStreams += 1;
    openStream(res, () => {
      liveStreams.delete(res);
      stats.openLiveStreams -= 1;
    });
    res.write(`event: control\ndata: ${JSON.stringify({ ...control, updatedAt: at() })}\n\n`);
  }

  function sendAlert() {
    alertSeq += 1;
    const alert = alertOf(alertSeq, at());
    alerts = [alert, ...alerts].slice(0, ALERTS_MAX);
    for (const res of liveStreams) {
      res.write(`id: ${alertSeq}\nevent: alert\ndata: ${JSON.stringify(alert)}\n\n`);
      stats.alertEvents += 1;
    }
  }

  function stopBurst() {
    clearInterval(burstTimer);
    burstTimer = undefined;
  }

  /** 정한 빠르기로 경보를 낸다. 타이머가 늦어도 지난 시간만큼 채워 전체 길이가 늘어지지 않는다 */
  function startBurst() {
    if (!burst || burstTimer) return;
    const started = performance.now();
    const total = burst.perSecond * burst.seconds;
    let sent = 0;
    burstTimer = setInterval(() => {
      const due = Math.min(total, Math.floor(((performance.now() - started) / 1_000) * burst.perSecond));
      for (; sent < due; sent += 1) sendAlert();
      if (sent >= total) stopBurst();
    }, BURST_TICK_MS);
  }

  const server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://stub.local');
    const path = url.pathname;
    stats.requests += 1;
    stats.byPath[path] = (stats.byPath[path] ?? 0) + 1;
    if (req.method !== 'GET' && req.method !== 'POST') return problem(res, 405, 'method-not-allowed');

    if (path === '/v1/ops/live') return openLive(res);
    const flow = /^\/v1\/ops\/events\/([^/]+)\/live$/.exec(path);
    if (flow) {
      const keys = [...new Set((url.searchParams.get('widgets') ?? '').split(',').map((s) => s.trim()).filter(Boolean))];
      if (keys.length === 0 || keys.some((k) => !Object.hasOwn(MOVING, k))) return problem(res, 422, 'unknown-widget');
      return openWidgets(res, decodeURIComponent(flow[1]), keys);
    }
    const ready = /^\/v1\/ops\/events\/([^/]+)\/readiness$/.exec(path);
    if (ready) return json(res, { ...readiness, eventId: decodeURIComponent(ready[1]) });
    const widget = /^\/v1\/ops\/widgets\/([^/]+)$/.exec(path);
    if (widget) {
      const key = decodeURIComponent(widget[1]);
      if (!Object.hasOwn(MOVING, key)) return problem(res, 404, 'not-found');
      turn += 1;
      return json(res, widgetValue(key, { eventId: url.searchParams.get('eventId') ?? EVENT_ID, turn, at: at(), withSeries: true }));
    }
    if (path === '/v1/ops/alerts') return json(res, { items: alerts, seq: alertSeq });
    if (path === '/v1/ops/commands') return json(res, { items: [], nextCursor: null });
    if (path === '/v1/ops/auth/sessions/me') return json(res, { accountId: '0192f0a0-0000-7000-8000-000000000001', role: 'operator', displayName: '측정 운영자' });
    // 이 대역은 401을 주지 않는다. 토큰 갱신도 늘 되므로 콘솔이 로그인 화면으로 가지 않는다
    if (path === '/v1/ops/auth/access-tokens') return json(res, { accessToken: 'stub-access', expiresAt: '2099-01-01T00:00:00.000Z' });
    return problem(res, 404, 'not-found');
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    stats,
    startBurst,
    async close() {
      stopBurst();
      const closed = new Promise((resolve) => server.close(resolve));
      server.closeAllConnections();
      await closed;
    },
  };
}

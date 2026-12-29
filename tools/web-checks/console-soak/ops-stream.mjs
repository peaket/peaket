// FE-T27 관제 API 대역: 위젯마다 초당 한 건의 흐름, 경보 몰림, 화면이 부르는 REST.
// console-baseline/stage.mjs의 startStage가 받는 ops 자리에 들어간다. 바뀌지 않는 값의 모양은 ../mocks/ops-widgets.mjs에서 가져온다.
// 몇 시간 켜 두므로 쌓이는 것은 최근 경보 목록뿐이고 상한이 있다. 닫힌 연결의 타이머는 바로 지운다.
import { http, HttpResponse } from 'msw';
import { EVENT_ID } from '../console-baseline/lib.mjs';
import { opsProblem } from '../mocks/ops-api.mjs';
import { commonOpsHandlers, eventStream, frame, startOpsServer } from '../mocks/ops-server.mjs';
import { control, readiness, widgetValues } from '../mocks/ops-widgets.mjs';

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
  'queue-entry-throughput.summary': (turn) => ({ perSecond: 150 + wave(turn, 83), admittedPerMinute: 600 + wave(turn, 101) }),
  'purchase-seat-hold.summary': (turn) => ({ perSecond: 40 + wave(turn, 53), p99Seconds: (20 + wave(turn, 29)) / 1_000 }),
  'purchase-payment-budget.summary': (turn) => ({ confirmedCount: 300 + wave(turn, 79) }),
  'bot-block.summary': (turn) => ({ verdictCount: 4_000 + wave(turn, 307), challengeCount: 100 + wave(turn, 71) }),
  'verification.summary': (turn) => ({ challengeCount: 100 + wave(turn, 71), appealCount: wave(turn, 43) }),
  'purchase-funnel.summary': (turn, { fixed }) => ({ stages: fixed.stages.map((s) => ({ ...s, count: s.count + wave(turn, 113) })) }),
  'queue-order.summary': (turn) => ({ userExpiredCount: 10 + wave(turn, 73) }),
  'queue-file.summary': (turn) => ({ publishedCount: 1 + wave(turn, 7) }),
  'queue-cdn-edge.summary': (turn) => ({ cdnPerSecond: 40_000 + wave(turn, 997), originPerSecond: 150 + wave(turn, 47) }),
  'providers.summary': (turn, { fixed }) => ({ providers: fixed.providers.map((p) => ({ ...p, callCount: p.callCount + wave(turn, 61) })) }),
  'errors.summary': (turn) => ({ newCount: wave(turn, 5) }),
  'ops-auto-actions.list': (turn, { fixed }) => ({ actions: fixed.actions.map((a) => ({ ...a, level: 1 + wave(turn, 2) })) }),
};

/** 그래프의 끝 점이 지금이 되게 지난 값의 시작을 옮긴다 */
function endingAt(history, at) {
  const { stepSeconds, lines } = history;
  const steps = Object.values(lines)[0].length - 1;
  return { ...history, from: new Date(Date.parse(at) - steps * stepSeconds * 1_000).toISOString() };
}

/** 위젯 값 하나. 그래프의 지난 값(series·history)은 조회에만 싣는다 */
function widgetValue(key, { eventId, turn, at, withSeries = false }) {
  const { series, history, ...fixed } = widgetValues[key];
  return { ...fixed, ...MOVING[key](turn, { fixed, eventId, at }), eventId, at, ...(withSeries && series ? { series } : {}), ...(withSeries && history ? { history: endingAt(history, at) } : {}) };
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

/**
 * @param {{ intervalMs?: number, burst?: { perSecond: number, seconds: number } | null, now?: () => number }} [o]
 */
export async function startOpsStream({ intervalMs = 1_000, burst = null, now = Date.now } = {}) {
  const stats = { requests: 0, streams: 0, widgets: 0, byPath: {}, widgetEvents: 0, alertEvents: 0, openWidgetStreams: 0, openLiveStreams: 0 };
  /** 열린 경보 흐름에 글을 보내는 함수 */
  const liveStreams = new Set();
  /** 최근 경보(새것이 앞) */
  let alerts = [];
  let alertSeq = 0;
  let burstTimer;
  /** 값이 나갈 때마다 하나씩 는다. 흐름을 다시 열어도 처음으로 돌아가지 않아, 다시 연 뒤 같은 때의 값이 되풀이되지 않는다 */
  let turn = 0;

  const at = () => new Date(now()).toISOString();

  /** 위젯마다 intervalMs에 한 번씩 새 값을 보내는 흐름 */
  function widgetStream(eventId, keys) {
    stats.streams += 1;
    stats.openWidgetStreams += 1;
    return eventStream({
      heartbeatMs: HEARTBEAT_MS,
      onOpen(send) {
        const push = () => {
          turn += 1;
          const time = at();
          for (const key of keys) {
            send(frame('widget', { widgetKey: key, at: time, value: widgetValue(key, { eventId, turn, at: time }) }));
            stats.widgets += 1;
            stats.widgetEvents += 1;
          }
        };
        const timer = setInterval(push, intervalMs);
        push();
        return () => {
          clearInterval(timer);
          stats.openWidgetStreams -= 1;
        };
      },
    });
  }

  /** 늘 여는 흐름: 자동 제어 상태 하나와 경보 */
  function liveStream() {
    stats.streams += 1;
    stats.openLiveStreams += 1;
    return eventStream({
      heartbeatMs: HEARTBEAT_MS,
      onOpen(send) {
        liveStreams.add(send);
        send(frame('control', { ...control, updatedAt: at() }));
        return () => {
          liveStreams.delete(send);
          stats.openLiveStreams -= 1;
        };
      },
    });
  }

  function sendAlert() {
    alertSeq += 1;
    const alert = alertOf(alertSeq, at());
    alerts = [alert, ...alerts].slice(0, ALERTS_MAX);
    for (const send of liveStreams) {
      send(frame('alert', alert, alertSeq));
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

  const handlers = [
    ...commonOpsHandlers,
    http.get('/v1/ops/live', liveStream),
    http.get('/v1/ops/events/:eventId/live', ({ request, params }) => {
      const keys = [...new Set((new URL(request.url).searchParams.get('widgets') ?? '').split(',').map((key) => key.trim()).filter(Boolean))];
      if (keys.length === 0 || keys.some((key) => !Object.hasOwn(MOVING, key))) return opsProblem(422, 'unknown-widget');
      return widgetStream(params.eventId, keys);
    }),
    http.get('/v1/ops/events/:eventId/readiness', ({ params }) => HttpResponse.json({ ...readiness, eventId: params.eventId })),
    http.get('/v1/ops/widgets/:key', ({ request, params }) => {
      if (!Object.hasOwn(MOVING, params.key)) return opsProblem(404, 'not-found');
      turn += 1;
      const eventId = new URL(request.url).searchParams.get('eventId') ?? EVENT_ID;
      return HttpResponse.json(widgetValue(params.key, { eventId, turn, at: at(), withSeries: true }));
    }),
    http.get('/v1/ops/alerts', () => HttpResponse.json({ items: alerts, seq: alertSeq })),
  ];
  const server = await startOpsServer({ handlers, stats });

  return {
    origin: server.origin,
    stats,
    startBurst,
    close() {
      stopBurst();
      return server.close();
    },
  };
}

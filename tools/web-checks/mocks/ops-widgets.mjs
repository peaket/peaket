// 관제 위젯 대역이 함께 쓰는 바뀌지 않는 값. 경로·값 모양은 services/ops-svc/src/modules/live/domain/widgets.ts와 docs/api/openapi.yaml을 따른다.
// 값은 숫자·상태만 싣고 화면 글자는 위젯이 만든다
import { EVENT_ID } from '../console-baseline/lib.mjs';

export const AT = '2026-11-25T07:00:00.000Z';

export const widgetValues = {
  'queue-admission-rate.summary': {
    widgetKey: 'queue-admission-rate.summary',
    source: 'prometheus',
    at: AT,
    eventId: EVENT_ID,
    ratio: 0.82,
    target: 1200,
    slotsUsed: 980,
    inFlight: 220,
    soonWaiting: 1500,
    series: [
      { at: '2026-11-25T06:58:00.000Z', ratio: 0.78 },
      { at: '2026-11-25T06:59:00.000Z', ratio: 0.8 },
      { at: '2026-11-25T07:00:00.000Z', ratio: 0.82 },
    ],
  },
  'purchase-pg-status.summary': {
    widgetKey: 'purchase-pg-status.summary',
    source: 'prometheus',
    at: AT,
    eventId: EVENT_ID,
    pgs: [
      { pg: 'toss', limitRatio: 0.42, circuitOpen: false, inflight: 12, saturatedPerMin: 0 },
      { pg: 'portone', limitRatio: 0.18, circuitOpen: false, inflight: 3, saturatedPerMin: 0 },
    ],
    series: [
      { at: '2026-11-25T06:59:00.000Z', pg: 'toss', limitRatio: 0.4 },
      { at: '2026-11-25T07:00:00.000Z', pg: 'toss', limitRatio: 0.42 },
    ],
  },
  'rt-sales.summary': {
    widgetKey: 'rt-sales.summary',
    source: 'clickhouse',
    at: AT,
    eventId: EVENT_ID,
    sold: 1820,
    remaining: 580,
    salesAmount: 145600000,
    ordersConfirmed: 860,
    ticketsIssued: 1720,
    waiting: 1500,
    queueEntries: 5000,
    sections: [
      { sectionId: 'A', sold: 620, remaining: 100 },
      { sectionId: 'B', sold: 480, remaining: 220 },
      { sectionId: 'C', sold: 720, remaining: 260 },
    ],
    freshnessSeconds: 1,
    degraded: false,
    tradeGap: false,
  },
  'ops-readiness.checklist': {
    widgetKey: 'ops-readiness.checklist',
    source: 'prometheus',
    at: AT,
    eventId: EVENT_ID,
    items: [
      { key: 'prewarm', group: 'required', status: 'pass', value: 12, unit: 'replicas', at: AT },
      { key: 'datastores', group: 'required', status: 'pass', at: AT },
      { key: 'payment-provider', group: 'required', status: 'pass', at: AT },
      { key: 'identity-providers', group: 'required', status: 'pass', at: AT },
      { key: 'cdn-limits', group: 'required', status: 'pass', at: AT },
      { key: 'synthetic', group: 'required', status: 'pass', at: AT },
      { key: 'oncall-test', group: 'required', status: 'pass', at: AT },
      { key: 'clock-offset', group: 'required', status: 'pass', value: 4, unit: 'ms', at: AT },
      { key: 'credentials', group: 'required', status: 'pass', at: AT },
      { key: 'cross-region-backup', group: 'required', status: 'pass', at: AT },
      { key: 'deployments', group: 'required', status: 'pass', at: AT },
      { key: 'freeze-window', group: 'required', status: 'pass', at: AT },
      { key: 'managed-maintenance', group: 'required', status: 'pass', at: AT },
      { key: 'cdn-hit-ratio', group: 'recommended', status: 'pass', value: 0.93, at: AT },
      { key: 'demand-forecast', group: 'recommended', status: 'pass', at: AT },
    ],
    preview: { verdict: 'go', failedRequired: [], failedRecommended: [] },
  },
  'ops-budget.journeys': {
    widgetKey: 'ops-budget.journeys',
    source: 'prometheus',
    at: AT,
    eventId: EVENT_ID,
    journeys: [
      { journey: 'detail', linked: false, allowed: 100, used: 20, remaining: 80, burnShort: 0.4, burnLong: 0.5 },
      { journey: 'queue_entry', linked: false, allowed: 100, used: 30, remaining: 70, burnShort: 0.7, burnLong: 0.6 },
      { journey: 'queue_state', linked: false, allowed: 100, used: 22, remaining: 78, burnShort: 0.3, burnLong: 0.4 },
      { journey: 'hold', linked: true, allowed: 75, used: 18, remaining: 57, burnShort: 0.9, burnLong: 0.8 },
      { journey: 'seat_status', linked: true, allowed: 75, used: 16, remaining: 59, burnShort: 0.8, burnLong: 0.7 },
      { journey: 'payment_accept', linked: true, allowed: 75, used: 12, remaining: 63, burnShort: 0.6, burnLong: 0.6 },
      { journey: 'payment_confirm', linked: true, allowed: 75, used: 9, remaining: 66, burnShort: 0.5, burnLong: 0.4 },
    ],
  },
  'ops-saturation.summary': {
    widgetKey: 'ops-saturation.summary',
    source: 'prometheus',
    at: AT,
    eventId: EVENT_ID,
    level: 'ok',
    cpu: { value: 0.31, level: 'ok' },
    redisMemory: { value: 0.44, level: 'ok' },
    kafkaLag: { value: 120, level: 'ok' },
    eventLoop: { value: 0.012, level: 'ok' },
  },
  'ops-diagnostics.summary': {
    widgetKey: 'ops-diagnostics.summary',
    source: 'prometheus',
    at: AT,
    eventId: EVENT_ID,
    rumInpP75Ms: 88,
    rumLcpP75Ms: 930,
    slowQueries: [],
    network: 'ok',
  },
};

export const readiness = {
  eventId: EVENT_ID,
  stage: 'live',
  schedule: { opensAt: '2026-11-25T11:00:00.000Z', saleEndsAt: '2026-11-25T13:00:00.000Z' },
  items: widgetValues['ops-readiness.checklist'].items,
  preview: { verdict: 'go', failedRequired: [], failedRecommended: [] },
  judgeableFrom: '2026-11-25T10:30:00.000Z',
  judgeableUntil: '2026-11-25T10:40:00.000Z',
};

export const control = { kind: 'ok', targetNow: 1200, updatedAt: AT, since: null, inputStaleKinds: [], budgetHoldAt: null };

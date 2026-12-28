// F-03-6(FE-T29) 관제 API 대역. 실제 ops-svc는 PostgreSQL·identity-svc·Prometheus가 있어야 시작하므로
// Docker·kind를 쓰지 않는 동결 로컬 측정에서는 두 빌드에 **같은 값**을 내는 이 작은 서버를 쓴다(값은 ../mocks/ops-widgets.mjs).
// SSE는 위젯 키마다 event: widget 한 번과 10초 하트비트다.
import { http, HttpResponse } from 'msw';
import { answers, opsProblem } from '../mocks/ops-api.mjs';
import { commonOpsHandlers, eventStream, frame, startOpsServer } from '../mocks/ops-server.mjs';
import { AT, control, readiness, widgetValues } from '../mocks/ops-widgets.mjs';

const HEARTBEAT_MS = 10_000;

/** @returns {Promise<{ origin: string, close: () => Promise<void>, stats: { requests: number, streams: number, widgets: number, byPath: Record<string, number> } }>} */
export async function startOpsStub() {
  const stats = { requests: 0, streams: 0, widgets: 0, byPath: {} };
  /** 흐름을 열어 정한 사건들을 한 번씩 보낸다 */
  const stream = (frames) => {
    stats.streams += 1;
    return eventStream({ heartbeatMs: HEARTBEAT_MS, onOpen: (send) => frames.forEach(send) });
  };

  const handlers = [
    ...commonOpsHandlers,
    http.get('/__stub/stats', () => HttpResponse.json({ ...stats, version: 'widgets-v1' })),
    answers('/v1/ops/alerts', { items: [], seq: 0 }),
    answers('/v1/ops/events/:eventId/readiness', readiness),
    http.get('/v1/ops/live', () => stream([frame('control', control, 1)])),
    http.get('/v1/ops/events/:eventId/live', ({ request }) => {
      const keys = (new URL(request.url).searchParams.get('widgets') ?? '').split(',').map((key) => key.trim()).filter(Boolean);
      if (keys.length === 0 || keys.some((key) => !Object.hasOwn(widgetValues, key))) return opsProblem(422, 'unknown-widget');
      stats.widgets += keys.length;
      return stream(keys.map((widgetKey) => frame('widget', { widgetKey, at: AT, value: widgetValues[widgetKey] })));
    }),
    http.get('/v1/ops/widgets/:key', ({ params }) => (Object.hasOwn(widgetValues, params.key) ? HttpResponse.json(widgetValues[params.key]) : opsProblem(404, 'not-found'))),
  ];
  return { ...(await startOpsServer({ handlers, stats })), stats };
}

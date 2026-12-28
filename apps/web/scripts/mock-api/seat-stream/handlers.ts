// 좌석 델타 WebSocket 대역(docs/frontend.md §4.4.1, BUILD_ORDER HOT-357·BAT-182). 로컬 개발·브라우저 확인 전용이다.
// 실제 realtime-gw 대신 같은 주소(`/v1/events/{id}/seats/stream`)·같은 하위 프로토콜(`peaket.seats.v1`+`peaket.auth.{토큰}`)·같은 바이트를 쓴다.
// 프레임은 `@peaket/seatmap`의 wire.ts로 만들어 서버·화면 바이트가 어긋나지 않게 한다(계획 §12-6).
// - 첫 프레임 `BatchInterval`(100), `TimeSync`→`Heartbeat`(echo), `SubscribeSections` 17개 이상은 4429로 닫는다
// - 상태 바꾸기(브라우저·개발 확인): GET /__mock/seat-state?op=delta&section=0&seat=3&state=1
//   op=close&code=4401(닫힘 코드), op=interval&ms=1000(Degraded), op=reset(기록 지움)
// - 기록 보기: GET /__mock/seat-stream(연결·구독·최대 구독 수·닫힘·TimeSync 시각)
import { http, HttpResponse, ws } from 'msw';
import { encodeBatchInterval, encodeDeltaBatch, encodeHeartbeat, MAX_SUBSCRIBED_SECTIONS } from '../../../../../packages/seatmap/src/wire.ts';
import type { Feature } from '../shared/feature.ts';
import { type Handshake, webSocketUpgrade } from '../shared/ws-bridge.ts';

const SEATS_PROTOCOL = 'peaket.seats.v1';
const AUTH_PREFIX = 'peaket.auth.';
const PATH = /^\/v1\/events\/[A-Za-z0-9-]{1,64}\/seats\/stream$/;
const LOCAL_HOSTS = ['127.0.0.1', 'localhost', '[::1]'];
const FIRST_INTERVAL_MS = 100;
const WIRE_VERSION = 1;
const FRAME = { subscribe: 16, timeSync: 18 };
const CLOSE = { badFrame: 4403, tooMany: 4429 };
/** 닫힘 이유 글(계약, §4.4.1). 받은 값을 그대로 싣지 않는다 */
const CLOSE_REASON: Record<number, string> = { [CLOSE.badFrame]: 'bad frame', [CLOSE.tooMany]: 'too many' };
const UINT16_MAX = 65_535;

type Client = { send(data: Uint8Array): void; close(code?: number, reason?: string): void };
type Connection = { sections: Set<number>; versions: Map<number, number> };
type ControlResult = { ok: boolean; op: string } & Record<string, unknown>;

export function createSeatStreamMock({ now = Date.now }: { now?: () => number } = {}) {
  const connections = new Map<Client, Connection>();
  const emptyRecord = () => ({
    opened: 0,
    maxSubscribed: 0,
    subscribed: [] as number[][],
    closed: [] as { code: number; reason: string; at: number }[],
    rejected: [] as { status: number; at: number }[],
    timeSyncs: [] as { at: number; clientTimeMs: number }[],
    batches: 0,
    intervals: [] as number[],
  });
  let record = emptyRecord();

  function close(client: Client, code: number, reason = CLOSE_REASON[code] ?? 'mock close') {
    record.closed.push({ code, reason, at: now() });
    connections.delete(client);
    client.close(code, reason);
  }

  function sendInterval(clients: Iterable<Client>, ms: number) {
    for (const client of clients) client.send(encodeBatchInterval(ms));
    record.intervals.push(ms);
  }

  /** 화면이 보내는 것은 SubscribeSections(16)·TimeSync(18)뿐이다(§4.4.1). 17(Auth)도 받지 않는다 */
  function receive(client: Client, connection: Connection, data: unknown) {
    const frame = data instanceof ArrayBuffer && data.byteLength >= 2 ? new DataView(data) : undefined;
    if (!frame || frame.getUint8(0) !== WIRE_VERSION) return close(client, CLOSE.badFrame);
    if (frame.getUint8(1) === FRAME.timeSync && frame.byteLength === 10) {
      const clientTimeMs = Number(frame.getBigUint64(2, true));
      record.timeSyncs.push({ at: now(), clientTimeMs });
      return client.send(encodeHeartbeat(now(), clientTimeMs));
    }
    const sections = frame.getUint8(1) === FRAME.subscribe ? subscribedSections(frame) : undefined;
    if (!sections) return close(client, CLOSE.badFrame);
    if (sections.length > MAX_SUBSCRIBED_SECTIONS) return close(client, CLOSE.tooMany);
    connection.sections = new Set(sections);
    record.subscribed.push(sections);
    record.maxSubscribed = Math.max(record.maxSubscribed, sections.length);
  }

  /** 토큰 하위 프로토콜이 하나 있고 로컬에서 온 연결만 받는다(운영 realtime-gw의 Origin 확인과 같은 자리) */
  function refuse({ path, origin, protocols }: Handshake) {
    const status = !PATH.test(path) ? 404 : isLocalOrigin(origin) && protocols.includes(SEATS_PROTOCOL) && protocols.filter((name) => name.startsWith(AUTH_PREFIX)).length === 1 ? undefined : 401;
    if (status !== undefined) record.rejected.push({ status, at: now() });
    return status;
  }

  const stream = ws.link('*/v1/events/:eventId/seats/stream').addEventListener('connection', ({ client }) => {
    const connection: Connection = { sections: new Set(), versions: new Map() };
    connections.set(client, connection);
    record.opened++;
    client.addEventListener('message', (event) => receive(client, connection, event.data));
    client.addEventListener('close', () => connections.delete(client));
    // 맺은 뒤 첫 프레임은 BatchInterval이다(§4.4.1)
    sendInterval([client], FIRST_INTERVAL_MS);
  });

  const controls: Record<string, (query: URLSearchParams) => ControlResult> = {
    reset() {
      record = { ...emptyRecord(), opened: connections.size, batches: record.batches };
      return { ok: true, op: 'reset' };
    },
    /** 연결마다 마지막으로 보낸 판 + 1을 싣는다(화면이 늘 '다음 번호'로 받아 갭 없이 반영한다) */
    delta(query) {
      const section = Number(query.get('section') ?? 0);
      const seat = Number(query.get('seat') ?? 0);
      const state = Number(query.get('state') ?? 1);
      if (!isUint16(section) || !Number.isInteger(seat) || seat < 0 || ![0, 1, 2].includes(state)) return { ok: false, op: 'delta', error: 'bad-section-seat-state' };
      let sent = 0;
      let sectionVersion = 1;
      for (const [client, { sections, versions }] of connections) {
        if (!sections.has(section)) continue;
        sectionVersion = (versions.get(section) ?? 1) + 1;
        versions.set(section, sectionVersion);
        client.send(encodeDeltaBatch({ serverTimeMs: now(), maxWaitMs: 0, seatEpoch: 1, sections: [{ sectionIndex: section, sectionVersion, offsets: [seat], states: [state as 0 | 1 | 2] }] }));
        sent++;
      }
      record.batches += sent;
      return { ok: true, op: 'delta', section, sectionVersion, sent };
    },
    close(query) {
      const code = Number(query.get('code') ?? 4401);
      if (!Number.isInteger(code) || code < 1000 || code > 4999) return { ok: false, op: 'close', error: 'bad-code' };
      const closed = connections.size;
      for (const client of [...connections.keys()]) close(client, code);
      return { ok: true, op: 'close', code, closed };
    },
    interval(query) {
      const ms = Number(query.get('ms') ?? 1000);
      if (!isUint16(ms)) return { ok: false, op: 'interval', error: 'bad-ms' };
      sendInterval(connections.keys(), ms);
      return { ok: true, op: 'interval', ms, sent: connections.size };
    },
  };
  function control(query: URLSearchParams): ControlResult {
    const op = query.get('op') ?? 'delta';
    return Object.hasOwn(controls, op) ? controls[op]!(query) : { ok: false, op, error: 'unknown-op' };
  }

  const log = () => ({ connections: connections.size, ...record });

  return {
    handlers: [
      http.get('/__mock/seat-state', ({ request }) => HttpResponse.json(control(new URL(request.url).searchParams))),
      http.get('/__mock/seat-stream', () => HttpResponse.json(log())),
    ],
    handleUpgrade: webSocketUpgrade({ handler: stream, protocol: SEATS_PROTOCOL, refuse }),
    control,
    log,
  } satisfies Feature & Record<string, unknown>;
}

const isUint16 = (value: number) => Number.isInteger(value) && value >= 0 && value <= UINT16_MAX;

/** Origin이 없으면(브라우저가 아니면) 받는다 */
const isLocalOrigin = (origin: string | undefined) => origin === undefined || (URL.canParse(origin) && LOCAL_HOSTS.includes(new URL(origin).hostname));

/** 구독 프레임의 구역 번호들. 길이가 맞지 않으면 undefined */
function subscribedSections(frame: DataView): number[] | undefined {
  if (frame.byteLength < 4) return undefined;
  const count = frame.getUint16(2, true);
  return frame.byteLength === 4 + 2 * count ? Array.from({ length: count }, (_, i) => frame.getUint16(4 + i * 2, true)) : undefined;
}

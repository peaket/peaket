// 호스트 개발 스택의 T-30분 점검 원천(ADR-0677 결정 2). 운영에서는 내보내기 도구·동결 작업·Alertmanager가 내는 값을 로컬에서는 이 파일이 실제로 재서 낸다.
// 값을 지어내지 않는다. 재지 못한 것은 싣지 않아 관제에 '확인할 수 없음'으로 보인다. 클라우드에만 있는 항목은 여기서 내지 않는다(관제가 '이 환경에 없음'으로 보인다).
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { performance } from 'node:perf_hooks';

/** 재는 간격. 점검은 5분 안의 표본을 쓴다 */
const COLLECT_EVERY_MS = 15_000;
const PAGE_TIMEOUT_MS = 30_000;
const CALL_TIMEOUT_MS = 5_000;
const MINUTE_MS = 60_000;
/** 화면을 열어 보는 때: 오픈 앞뒤 한 시간. 늘 열면 웹 개발 서버가 세 화면을 계속 메모리에 둔다 */
const PROBE_AROUND_OPEN_MS = 60 * MINUTE_MS;
/** 동결 창이 가장 길게 걸리는 앞뒤(대형 T-90분~T+60분)를 덮는 폭 */
const ONSALE_LOOKBACK_MS = 60 * MINUTE_MS;
const ONSALE_LOOKAHEAD_MS = 90 * MINUTE_MS;

/** 일부러 실패로 낼 수 있는 점검과 그때 내는 줄(dev-nogo.mjs). 실제 값 대신 이것을 낸다 */
export const READINESS_FAULTS = Object.freeze({
  redis: { title: '대기열 저장소', lines: () => [line('redis_up', { instance: 'valkey' }, 0)] },
  postgres: { title: '데이터베이스', lines: () => [line('pg_up', { instance: 'postgres' }, 0)] },
  kafka: { title: '메시지 저장소', lines: () => [line('kafka_server_replicamanager_underminisrpartitioncount', {}, 1)] },
  deployments: { title: '진행 중인 배포', lines: (nowMs) => [line('freeze_rollouts_in_progress', {}, 1), line('freeze_guard_last_check_timestamp_seconds', {}, Math.floor(nowMs / 1000))] },
  signingKeys: { title: '인증서·서명 키', lines: () => [line('peaket_local_signing_keys_ready', {}, 0)] },
  alertInbox: { title: '온콜 호출 시험', lines: () => [line('peaket_local_alert_inbox_ready', {}, 0)] },
});

/** 파일에 적힌 점검만 실패를 내게 바꾼다. 파일이 없으면 모두 실제로 잰다 @param {() => readonly string[]} faults */
export function withFaults(measures, faults, now = Date.now) {
  return Object.fromEntries(
    Object.entries(measures).map(([name, measure]) => [name, async () => (faults().includes(name) ? READINESS_FAULTS[name].lines(now()) : measure())]),
  );
}

const line = (name, labels, value) => {
  const text = Object.entries(labels)
    .map(([k, v]) => `${k}="${v}"`)
    .join(',');
  return `${name}${text ? `{${text}}` : ''} ${Number(value)}`;
};

/** Redis TIME의 답에서 저장소 시계(밀리초). 꼴이 다르면 undefined */
export function redisTimeMs(reply) {
  const m = /^\*2\r\n\$\d+\r\n(\d+)\r\n\$\d+\r\n(\d+)\r\n$/.exec(reply);
  return m ? Number(m[1]) * 1000 + Number(m[2]) / 1000 : undefined;
}

/** Valkey에 지금 시각을 물어, 컨테이너 시계가 이 PC와 얼마나 다른지 잰다(초). 오간 시간의 가운데와 견준다 */
export function redisClockOffset(port) {
  return new Promise((resolve, reject) => {
    const socket = connect(port, '127.0.0.1');
    let sentAt = 0;
    let reply = '';
    socket.setTimeout(CALL_TIMEOUT_MS, () => socket.destroy(new Error('Valkey가 답하지 않는다')));
    socket.once('error', reject);
    socket.once('connect', () => {
      sentAt = performance.now();
      socket.write('TIME\r\n');
    });
    socket.on('data', (chunk) => {
      reply += chunk.toString('latin1');
      const theirs = redisTimeMs(reply);
      if (theirs === undefined) return;
      const receivedAt = performance.now();
      socket.destroy();
      resolve((theirs - (performance.timeOrigin + (sentAt + receivedAt) / 2)) / 1000);
    });
  });
}

const portOpen = (port) =>
  new Promise((resolve) => {
    const socket = connect(port, '127.0.0.1');
    socket.setTimeout(CALL_TIMEOUT_MS, () => socket.destroy(new Error('timeout')));
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });

/** 그 회차의 대기실·공연 상세·결제 화면 주소 */
export const onsalePages = (webUrl, eventId) => [`${webUrl}/queue/${eventId}`, `${webUrl}/events/${eventId}`, `${webUrl}/booking/${eventId}/checkout`];

/** 지금 걸린 동결 창의 범위(all·hotpath). 창 길이는 freeze-calendar의 계산을 그대로 쓴다 */
export function frozenScopes({ renderCalendar, activeWindowsAt }, opens, nowMs) {
  // 규모를 정하지 않은 회차는 가장 좁은 소형 창으로 본다
  const onsales = opens.map(({ eventId, opensAt, scale }) => ({ eventId, opensAt, scale: (scale ?? 'SMALL').toLowerCase() }));
  const { calendar } = renderCalendar({ revision: 0, generatedAt: new Date(nowMs).toISOString(), onsales }, nowMs);
  return new Set(activeWindowsAt(calendar, nowMs).map((w) => w.scope));
}

/** 재는 일마다 지표 줄을 내고, 실패한 일의 줄만 뺀다 */
export async function collectReadiness(measures, warn = () => {}) {
  const lines = await Promise.all(
    Object.entries(measures).map(async ([name, measure]) => {
      try {
        return await measure();
      } catch (e) {
        warn(name, e);
        return [];
      }
    }),
  );
  return `${lines.flat().join('\n')}\n`;
}

/**
 * 재는 일 목록.
 * @param {{ ports: { valkey: number, kafka: number }, urls: { web: string, core: string, identity: string, alertInbox: string },
 *   tokens: { internal: string, alertInbox: string }, pingPostgres: () => Promise<unknown>, rebuildingCount: () => number,
 *   freezeCalendar: object, now?: () => number, fetch?: typeof fetch }} d
 */
export function readinessMeasures(d) {
  const now = d.now ?? Date.now;
  const call = d.fetch ?? fetch;
  const coreJson = async (path) => {
    const res = await call(`${d.urls.core}/internal/v1/events/${path}`, { headers: { 'x-peaket-internal-token': d.tokens.internal }, signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`core-svc ${res.status}`);
    return res.json();
  };
  const nearbyOpens = async (nowMs) => {
    const from = new Date(nowMs - ONSALE_LOOKBACK_MS).toISOString();
    const to = new Date(nowMs + ONSALE_LOOKAHEAD_MS).toISOString();
    return (await coreJson(`onsale-opens?from=${from}&to=${to}`)).items;
  };
  const opensPage = async (url) => {
    const res = await call(url, { signal: AbortSignal.timeout(PAGE_TIMEOUT_MS) }).catch(() => undefined);
    await res?.body?.cancel();
    return res?.ok === true;
  };
  return {
    redis: async () => {
      const offset = await redisClockOffset(d.ports.valkey).catch(() => undefined);
      if (offset === undefined) return [line('redis_up', { instance: 'valkey' }, 0)];
      return [line('redis_up', { instance: 'valkey' }, 1), line('node_timex_offset_seconds', { instance: 'valkey' }, offset)];
    },
    postgres: async () => {
      const isUp = await d.pingPostgres().then(
        () => true,
        () => false,
      );
      return [line('pg_up', { instance: 'postgres' }, isUp)];
    },
    // 로컬 브로커는 하나이고 복제본도 하나다. 떠 있으면 모자란 파티션이 없고, 꺼지면 모든 파티션이 모자란다
    kafka: async () => [line('kafka_server_replicamanager_underminisrpartitioncount', {}, !(await portOpen(d.ports.kafka)))],
    // 로컬의 배포는 고친 서비스를 다시 굽고 켜는 일이다
    deployments: async () => [line('freeze_rollouts_in_progress', {}, d.rebuildingCount()), line('freeze_guard_last_check_timestamp_seconds', {}, Math.floor(now() / 1000))],
    freezeWindow: async () => {
      const nowMs = now();
      const active = frozenScopes(d.freezeCalendar, await nearbyOpens(nowMs), nowMs);
      return [
        ...['all', 'hotpath'].map((scope) => line('freeze_window_active', { scope }, active.has(scope))),
        line('freeze_calendar_last_render_timestamp', {}, Math.floor(nowMs / 1000)),
      ];
    },
    pages: async () => {
      const nowMs = now();
      const near = (await nearbyOpens(nowMs)).filter((o) => Math.abs(Date.parse(o.opensAt) - nowMs) <= PROBE_AROUND_OPEN_MS);
      if (near.length === 0) return [];
      const pages = onsalePages(d.urls.web, near[0].eventId);
      const opened = await Promise.all(pages.map(opensPage));
      return pages.map((instance, i) => line('probe_success', { probe_group: 'onsale', instance }, opened[i]));
    },
    // 로컬에는 만료되는 인증서가 없다. 로그인 토큰을 확인할 공개키가 나오는지만 본다
    signingKeys: async () => {
      const ready = await Promise.all(
        ['fan', 'admin'].map(async (kind) => {
          const res = await call(`${d.urls.identity}/internal/jwks/${kind}.json`, { signal: AbortSignal.timeout(CALL_TIMEOUT_MS) });
          return res.ok && (await res.json()).keys.length > 0;
        }),
      ).catch(() => [false]);
      return [line('peaket_local_signing_keys_ready', {}, ready.every(Boolean))];
    },
    // 로컬의 경보는 관제 콘솔로만 간다. 심각도가 없는 시험 경보라 목록에는 남지 않는다
    alertInbox: async () => {
      const alert = { status: 'firing', fingerprint: '0'.repeat(16), startsAt: new Date(now()).toISOString(), labels: { alertname: 'OncallChannelTest', severity: 'none' }, annotations: {} };
      const res = await call(d.urls.alertInbox, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${d.tokens.alertInbox}` },
        body: JSON.stringify({ alerts: [alert] }),
        signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
      }).catch(() => undefined);
      return [line('peaket_local_alert_inbox_ready', {}, res?.ok === true)];
    },
  };
}

/** 잰 값을 /metrics로 낸다. 재는 일이 밀리면 다음 차례를 건너뛴다 */
export function startReadinessExporter({ port, measures, warn }) {
  let text = '';
  let isCollecting = false;
  const collect = async () => {
    if (isCollecting) return;
    isCollecting = true;
    text = await collectReadiness(measures, warn);
    isCollecting = false;
  };
  const server = createServer((req, res) => {
    res.writeHead(req.url === '/metrics' ? 200 : 404, { 'content-type': 'text/plain; version=0.0.4' });
    res.end(req.url === '/metrics' ? text : '');
  });
  server.listen(port, '127.0.0.1');
  void collect();
  setInterval(() => void collect(), COLLECT_EVERY_MS).unref();
  return server;
}

// 로컬 T-30분 점검 원천(SCR-029, C-T25 ①, ADR-0677 결정 2). 컨테이너는 띄우지 않고 바깥 호출은 시험의 HTTP 서버가 받는다.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';
import { collectReadiness, onsalePages, readinessMeasures, redisTimeMs } from './dev-readiness.mjs';

const OPENS = '2026-12-31T11:00:00.000Z';
const T30 = Date.parse('2026-12-31T10:30:00.000Z');
const EVENT = '0192f3a4-1111-7abc-8def-0123456789ab';

/** 오픈이 있는 회차 하나와 화면·키·경보 받는 곳을 흉내 낸다. broken에 든 경로는 500이다 */
async function stage(t, { broken = [] } = {}) {
  const requests = [];
  const server = createServer((req, res) => {
    const { pathname, searchParams } = new URL(req.url, 'http://local');
    requests.push({ method: req.method, pathname, authorization: req.headers.authorization, token: req.headers['x-peaket-internal-token'] });
    const send = (status, body) => {
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    if (broken.some((path) => pathname.startsWith(path))) return send(500, {});
    if (pathname.endsWith('/onsale-opens')) {
      const isInside = searchParams.get('from') <= OPENS && OPENS < searchParams.get('to');
      return send(200, { items: isInside ? [{ eventId: EVENT, opensAt: OPENS, scale: 'LARGE' }] : [] });
    }
    if (pathname.endsWith('/sale-config')) return send(200, { productionId: 'p-1' });
    if (pathname.startsWith('/internal/jwks/')) return send(200, { keys: [{ kid: 'k1' }] });
    return send(200, {});
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}`;
  const read = async (nowMs, only) => {
    const measures = readinessMeasures({
      ports: { valkey: 1, kafka: 1 },
      urls: { web: url, core: url, identity: url, alertInbox: `${url}/alerts` },
      tokens: { internal: 'internal-token', alertInbox: 'inbox-token' },
      pingPostgres: async () => undefined,
      rebuildingCount: () => 2,
      freezeCalendar: { renderCalendar: (schedule) => ({ calendar: schedule }), activeWindowsAt: (calendar) => calendar.onsales.map((o) => ({ scope: o.scale === 'large' ? 'all' : 'hotpath' })) },
      now: () => nowMs,
    });
    return (await collectReadiness(Object.fromEntries(only.map((name) => [name, measures[name]])))).trim().split('\n');
  };
  return { read, requests, url };
}

test('C-T25 오픈 30분 전이면 대기실·공연 상세·결제 화면을 열어 보고, 열리지 않은 화면만 0이다', async (t) => {
  const s = await stage(t, { broken: [`/booking/${EVENT}`] });
  const lines = await s.read(T30, ['pages']);
  const [queue, detail, checkout] = onsalePages(s.url, { eventId: EVENT, productionId: 'p-1' });
  assert.deepEqual(lines, [`probe_success{probe_group="onsale",instance="${queue}"} 1`, `probe_success{probe_group="onsale",instance="${detail}"} 1`, `probe_success{probe_group="onsale",instance="${checkout}"} 0`]);
  assert.equal(s.requests[0].token, 'internal-token');
});

test('C-T25 오픈이 한 시간 넘게 남았으면 화면을 열지 않고 값도 내지 않는다', async (t) => {
  const s = await stage(t);
  assert.deepEqual(await s.read(Date.parse(OPENS) - 61 * 60_000, ['pages']), ['']);
  assert.deepEqual(s.requests.map((r) => r.pathname), ['/internal/v1/events/onsale-opens']);
});

test('C-T25 회차 규모로 동결 창을 계산하고, 다시 굽는 서비스 수를 진행 중 배포로 낸다', async (t) => {
  const s = await stage(t);
  assert.deepEqual(await s.read(T30, ['freezeWindow', 'deployments']), [
    'freeze_window_active{scope="all"} 1',
    'freeze_window_active{scope="hotpath"} 0',
    `freeze_calendar_last_render_timestamp ${T30 / 1000}`,
    'freeze_rollouts_in_progress 2',
    `freeze_guard_last_check_timestamp_seconds ${T30 / 1000}`,
  ]);
});

test('C-T25 온콜 시험은 관제의 경보 받는 곳에 토큰을 실어 보내고, 받지 못하면 0이다', async (t) => {
  const ok = await stage(t);
  assert.deepEqual(await ok.read(T30, ['alertInbox', 'signingKeys']), ['peaket_local_alert_inbox_ready 1', 'peaket_local_signing_keys_ready 1']);
  assert.partialDeepStrictEqual(ok.requests.find((r) => r.pathname === '/alerts'), { method: 'POST', pathname: '/alerts', authorization: 'Bearer inbox-token' });
  const down = await stage(t, { broken: ['/alerts', '/internal/jwks/admin'] });
  assert.deepEqual(await down.read(T30, ['alertInbox', 'signingKeys']), ['peaket_local_alert_inbox_ready 0', 'peaket_local_signing_keys_ready 0']);
});

test('C-T25 재지 못한 일은 그 줄만 빠진다(통과로 채우지 않는다)', async (t) => {
  const s = await stage(t, { broken: ['/internal/v1/events'] });
  assert.deepEqual(await s.read(T30, ['freezeWindow', 'postgres', 'redis', 'kafka']), ['pg_up{instance="postgres"} 1', 'redis_up{instance="valkey"} 0', 'kafka_server_replicamanager_underminisrpartitioncount 1']);
});

test('저장소 시계는 Redis TIME의 초와 마이크로초를 합친 값이다', () => {
  assert.equal(redisTimeMs('*2\r\n$10\r\n1798656393\r\n$6\r\n651250\r\n'), 1798656393651.25);
  assert.equal(redisTimeMs('-ERR'), undefined);
});

// F-01-12-kind: kind에서 화면 텔레메트리 입구(게이트웨이)와 실제 수집기·Prometheus를 잇는 시험 V-T56 ⑤ K1~K4·K6
// (F-01-12, OPS-070, ADR-0439, docs/verification.md V-T56 ⑤, docs/api/guidelines.md §9, docs/observability.md §8·§11).
// K1·K2는 gw-fan 라우트를 대역 백엔드(echo)로 되돌려 게이트웨이 몫(메서드·64KiB·머리 지우기·앱 승격)을 보고,
// K3·K4·K6은 실제 라우트로 되돌려 수집기 지표가 Prometheus에서 화면 앱 라벨 그대로 보이는지 본다.
// 전제(게이트): node tools/local/cluster.mjs gateways && node tools/local/cluster.mjs observability && node tools/local/cluster.mjs telemetry-ingest
// 실행(저장소 뿌리, Docker 차례 잠금): node --test --test-timeout=600000 tools/local/e2e/telemetry-ingress.e2e.mjs
// K5(웹 검색 화면→지표)는 tools/local/e2e/telemetry-browser.e2e.mjs이고 CI kind에는 넣지 않는다(D-3).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { kubectl } from '../cluster.mjs';
import { edge, echoed, loadContract, send } from './gateway-client.mjs';
import { readGatewayObjects } from '../gateway-objects.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const RUN = `${Date.now().toString(36)}${randomBytes(3).toString('hex')}`;
const PATHS = ['/_t/rum', '/_t/csp', '/_t/err'];
const APPS = ['web', 'partner', 'console', 'scanner'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let c;
let defs;
let n = 0;
const nextIp = () => `203.0.113.${1 + (n++ % 250)}`;

/** 조건이 설 때까지 다시 묻는다(고정 대기 아님) */
async function until(what, cond, timeoutMs = 60_000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const v = await cond().catch(() => undefined);
    if (v) return v;
    if (Date.now() > end) throw new Error(`기다림 한도: ${what}`);
    await sleep(1000);
  }
}

let mod;
async function telemetryModule() {
  if (!mod) mod = await import('../telemetry-objects.mjs');
  return mod;
}

async function applyObjects(items) {
  await kubectl(['apply', '--server-side', '--force-conflicts', '-f', '-'], { input: JSON.stringify({ apiVersion: 'v1', kind: 'List', items }) });
}

/** CloudFront 몫(원본 확인·앱 이름)을 대신 붙인 텔레메트리 요청. contentType은 정본 형식 그대로다 */
function telemetrySend(path, body, app, { contentType = 'application/json', headers = {} } = {}) {
  return send(c, 'api', {
    method: 'POST',
    path,
    headers: edge(c, nextIp(), { 'content-type': contentType, ...(app ? { 'x-peaket-app': app } : {}), ...headers }),
    ...(body === undefined ? {} : { body }),
  });
}

const rum = (app, extra = {}) => JSON.stringify({ schemaVersion: 2, eventKey: randomUUID(), app, route: '/e2e-k3', ...extra });

/** Prometheus API 서버 프록시(observability.e2e.mjs와 같은 길) */
async function prom(query) {
  const raw = await kubectl(
    ['get', '--raw', `/api/v1/namespaces/observability/services/prometheus:9090/proxy/api/v1/query?query=${encodeURIComponent(query)}`],
    { quiet: true },
  );
  return JSON.parse(raw);
}
/** 합계 값. 시계열이 없으면 0으로 본다(카운터는 0부터 시작한다) */
async function sumValue(query) {
  const r = await prom(query);
  return Number(r.data?.result?.[0]?.value?.[1] ?? 0);
}

before(() => {
  c = loadContract();
  defs = readGatewayObjects(join(REPO, 'deploy', 'gateways'));
});

after(() => {
  // 라우트는 게이트(cluster.mjs telemetry-ingest)가 실제 수집기로 둔 상태로 되돌린다
  if (!c || !mod || !defs) return;
  return applyObjects(mod.telemetryOverlay(defs));
});

describe('K1·K2 대역 백엔드에서 게이트웨이 몫을 본다', () => {
  before(async () => {
    const { telemetryEchoRoute } = await telemetryModule();
    await applyObjects([telemetryEchoRoute(defs)]);
    // 라우트가 대역으로 바뀌었는지: 같은 표본이 200(echo 본문)으로 돌아온다
    await until('gw-fan 텔레메트리 라우트가 대역으로 바뀜', async () => {
      const r = await telemetrySend('/_t/rum', rum('web'), 'web');
      return r.status === 200 && echoed(r)['x-peaket-app'] === 'web';
    });
  });

  test('V-T56 ⑤ K1 텔레메트리 입구는 바깥 머리를 지우고 앱 머리만 승격해 넘긴다', async () => {
    for (const app of APPS) {
      const r = await telemetrySend('/_t/rum', rum(app), app, {
        headers: {
          cookie: '__Secure-peaket_at=forged-cookie',
          authorization: 'Bearer forged-token',
          'x-peaket-origin-app': 'forged',
          'x-peaket-browser-traceparent': '00-ffffffffffffffffffffffffffffffff-1111111111111111-01',
        },
      });
      const h = echoed(r);
      assert.equal(h['x-peaket-app'], app, `${app}: 승격된 앱 머리`);
      for (const name of ['cookie', 'authorization', 'x-peaket-origin-verify', 'x-peaket-origin-app', 'x-peaket-browser-traceparent']) {
        assert.equal(h[name], undefined, `${app}: ${name}이 수집기로 넘었다`);
      }
    }

    // 원본 확인이 틀리거나, 앱이 없거나, 열거 밖(queue-room·forged)이면 204 빈 본문으로 버리고 대역에 닿지 않는다
    const cases = [
      ['원본 확인 틀림', 'web', { 'x-peaket-origin-verify': 'forged-origin-verify' }],
      ['앱 없음', undefined, {}],
      ['열거 밖 queue-room', 'queue-room', {}],
      ['열거 밖 forged', 'forged', {}],
    ];
    for (const [label, app, extra] of cases) {
      const headers = { ...(app ? { 'x-peaket-app': app } : {}), ...extra };
      const r = await telemetrySend('/_t/rum', rum('web'), undefined, { headers });
      assert.equal(r.status, 204, `${label}: ${r.status} ${r.text.slice(0, 120)}`);
      assert.equal(r.text, '', `${label}: 본문이 비어야 한다`);
      assert.throws(() => echoed(r), `${label}: 대역 백엔드에 닿았다`);
    }
  });

  test('V-T56 ⑤ K2 세 경로의 메서드·크기 경계를 게이트웨이가 지킨다', async () => {
    // ① 세 경로의 POST 밖 메서드는 405 Allow: POST이고 2xx·대역 도달이 없다
    for (const path of PATHS) {
      for (const method of ['GET', 'PUT', 'DELETE', 'PATCH']) {
        const r = await send(c, 'api', {
          method,
          path,
          headers: edge(c, nextIp(), { 'content-type': 'application/json', 'x-peaket-app': 'web' }),
        });
        assert.equal(r.status, 405, `${method} ${path}: ${r.status}`);
        assert.match(String(r.headers.allow ?? '').toLowerCase(), /post/, `${method} ${path}: Allow 머리`);
        assert.throws(() => echoed(r), `${method} ${path}: 대역 백엔드에 닿았다`);
      }
    }

    // ② 65,537바이트는 413, 65,536바이트는 413이 아니다(대역에 닿는다)
    const over = await telemetrySend('/_t/rum', 'x'.repeat(65_537), 'web');
    assert.equal(over.status, 413, `65,537바이트: ${over.status}`);
    assert.throws(() => echoed(over), '65,537바이트가 대역에 닿았다');
    const limit = await telemetrySend('/_t/rum', 'x'.repeat(65_536), 'web');
    assert.notEqual(limit.status, 413, `65,536바이트가 413이다: ${limit.text.slice(0, 120)}`);
    echoed(limit);

    // ③ 세 경로 밖 /_t/*는 405도 대역도 아닌 404다
    const other = await telemetrySend('/_t/other', rum('web'), 'web');
    assert.equal(other.status, 404, `/_t/other: ${other.status}`);
    assert.notEqual(other.status, 405);
    assert.throws(() => echoed(other), '/_t/other가 대역에 닿았다');
  });
});

describe('K3·K4·K6 실제 수집기와 Prometheus에서 화면 앱 라벨을 본다', () => {
  before(async () => {
    const { telemetryOverlay } = await telemetryModule();
    await applyObjects(telemetryOverlay(defs));
    // 실제 라우트: 지표를 만들지 않는 빈 표본이 204 빈 본문으로 답한다(대역이면 200 JSON)
    await until('gw-fan 텔레메트리 라우트가 실제 수집기로 바뀜', async () => {
      const r = await telemetrySend('/_t/rum', rum('web'), 'web');
      return r.status === 204 && r.text === '';
    });
    await until('Prometheus telemetry-ingest 긁기', async () => (await sumValue('up{job="telemetry-ingest"}')) === 1, 120_000);
  });

  test('V-T56 ⑤ K3 수집기가 게이트웨이를 지난 표본을 화면 앱 라벨로 센다', async () => {
    const searchQuery = 'sum(search_results_shown_total{app="web",route="/search",zero="false"})';
    const before = await sumValue(searchQuery);
    // RumSample 하나(app web, route /search, counters search_results_shown_total{zero:"false"}=3)
    const sample = rum('web', {
      route: '/search',
      counters: [{ name: 'search_results_shown_total', labels: { zero: 'false' }, value: 3 }],
    });
    const sent = await telemetrySend('/_t/rum', sample, 'web');
    assert.equal(sent.status, 204, `${sent.status} ${sent.text.slice(0, 200)}`);
    assert.equal(sent.text, '');
    await until('search_results_shown_total +3', async () => (await sumValue(searchQuery)) - before === 3);
    assert.equal((await sumValue(searchQuery)) - before, 3, '보낸 수와 정확히 같아야 한다');

    // 같은 eventKey 재전송은 지표를 늘리지 않고 duplicate로 센다
    const dupBefore = await sumValue('sum(telemetry_ingest_requests_total{path="rum",result="duplicate"})');
    const dup = await telemetrySend('/_t/rum', sample, 'web');
    assert.equal(dup.status, 204);
    await until('duplicate +1', async () => (await sumValue('sum(telemetry_ingest_requests_total{path="rum",result="duplicate"})')) - dupBefore === 1);
    assert.equal((await sumValue(searchQuery)) - before, 3, '중복 재전송이 지표를 두 번 더했다');

    // partner·console·scanner 표본은 각 앱 rum_lcp_seconds_count가 1씩 는다
    for (const app of ['partner', 'console', 'scanner']) {
      const q = `sum(rum_lcp_seconds_count{app="${app}"})`;
      const b = await sumValue(q);
      const r = await telemetrySend('/_t/rum', rum(app, { route: '/e2e-k3', metrics: { lcp: 0.5 } }), app);
      assert.equal(r.status, 204, `${app}: ${r.status}`);
      await until(`${app} rum_lcp_seconds_count +1`, async () => (await sumValue(q)) - b === 1);
    }

    // 헤더 web·본문 partner는 app_rejected만 늘고 지표는 늘지 않는다
    const partnerCount = await sumValue('sum(rum_lcp_seconds_count{app="partner"})');
    const rejectedBefore = await sumValue('sum(telemetry_ingest_requests_total{path="rum",result="app_rejected"})');
    const mismatch = await telemetrySend('/_t/rum', rum('partner', { route: '/e2e-k3', metrics: { lcp: 0.5 } }), 'web');
    assert.equal(mismatch.status, 204);
    await until('app_rejected +1', async () => (await sumValue('sum(telemetry_ingest_requests_total{path="rum",result="app_rejected"})')) - rejectedBefore === 1);
    assert.equal(await sumValue('sum(rum_lcp_seconds_count{app="partner"})'), partnerCount, '앱 불일치 표본이 지표를 늘렸다');
  });

  test('V-T56 ⑤ K4 CSP 보고와 오류 봉투가 게이트웨이를 지나 수집기 지표가 된다', async () => {
    const directiveQuery = 'sum(csp_violation_total{app="web",directive="script-src-elem"})';
    const before = await sumValue(directiveQuery);
    const docUrl = `https://www.peaket.example/e2e-${RUN}/doc`;
    const blockedUrl = `https://evil.example/e2e-${RUN}/blocked`;
    // Reporting API 배열 둘: csp-violation, script-src-elem
    const reports = JSON.stringify([
      { type: 'csp-violation', body: { documentURL: docUrl, blockedURL: blockedUrl, effectiveDirective: 'script-src-elem', disposition: 'enforce' } },
      { type: 'csp-violation', body: { documentURL: docUrl, blockedURL: blockedUrl, effectiveDirective: 'script-src-elem', disposition: 'report' } },
    ]);
    const a = await telemetrySend('/_t/csp', reports, 'web', { contentType: 'application/reports+json' });
    assert.equal(a.status, 204, `reports: ${a.status} ${a.text.slice(0, 200)}`);
    assert.equal(a.text, '');
    // 옛 CSP 객체 하나: 같은 지시어
    const legacy = JSON.stringify({ 'csp-report': { 'document-uri': docUrl, 'blocked-uri': blockedUrl, 'effective-directive': 'script-src-elem', 'violated-directive': 'script-src-elem' } });
    const b = await telemetrySend('/_t/csp', legacy, 'web', { contentType: 'application/csp-report' });
    assert.equal(b.status, 204, `legacy: ${b.status} ${b.text.slice(0, 200)}`);
    await until('csp_violation_total +3', async () => (await sumValue(directiveQuery)) - before === 3);

    // Sentry 봉투는 204이고 path="err"/result="accepted"가 1 는다
    const acceptedBefore = await sumValue('sum(telemetry_ingest_requests_total{path="err",result="accepted"})');
    const payload = JSON.stringify({ message: `e2e-${RUN}`, level: 'error' });
    const envelope = `${JSON.stringify({ event_id: randomUUID().replaceAll('-', ''), sent_at: new Date().toISOString() })}\n${JSON.stringify({ type: 'event', length: Buffer.byteLength(payload, 'utf8') })}\n${payload}`;
    const err = await telemetrySend('/_t/err', envelope, 'web', { contentType: 'application/x-sentry-envelope' });
    assert.equal(err.status, 204, `err: ${err.status} ${err.text.slice(0, 200)}`);
    assert.equal(err.text, '');
    await until('telemetry_ingest_requests_total{path="err",result="accepted"} +1', async () => (await sumValue('sum(telemetry_ingest_requests_total{path="err",result="accepted"})')) - acceptedBefore === 1);

    // 라벨에 문서 주소·차단 주소·사용자 식별값이 없다
    const series = (await prom('csp_violation_total{app="web"}')).data?.result ?? [];
    assert.ok(series.length > 0, 'csp_violation_total 시계열이 없다');
    assert.ok(series.some((s) => s.metric.directive === 'script-src-elem'), 'script-src-elem 시계열이 없다');
    for (const s of series) {
      for (const [k, v] of Object.entries(s.metric)) {
        if (k === 'instance' || k === '__name__') continue;
        assert.ok(!String(v).includes(RUN), `${k} 라벨에 요청 값이 들어갔다: ${v}`);
        assert.ok(!String(v).includes('peaket.example') && !String(v).includes('evil.example'), `${k} 라벨에 문서·차단 주소가 들어갔다: ${v}`);
        assert.ok(!/url|document|blocked|user|account|session|eventkey/i.test(k), `금지 라벨 ${k}`);
      }
    }
  });

  test('V-T56 ⑤ K6 수집기 지표는 화면 앱 라벨을 그대로 갖고 긁기 대상이 산다', async () => {
    await until('up{job="telemetry-ingest"} == 1', async () => (await sumValue('up{job="telemetry-ingest"}')) === 1);
    // 지표가 실제로 있고(빈 단언 아님), 겹친 app 라벨이 exported_app으로 밀리지 않았다
    for (const pattern of ['rum_.*', 'search_.*']) {
      await until(`${pattern} 시계열`, async () => (await sumValue(`count({__name__=~"${pattern}"})`)) > 0);
      assert.equal(await sumValue(`count({__name__=~"${pattern}", exported_app=~".+"})`), 0, `${pattern}에 exported_app이 붙었다`);
    }
    assert.ok((await sumValue('count({__name__="csp_violation_total"})')) > 0, 'csp_violation_total 시계열이 없다');
    assert.equal(await sumValue('count({__name__="csp_violation_total", exported_app=~".+"})'), 0, 'csp_violation_total에 exported_app이 붙었다');

    // 라벨 이름은 {app, route, zero}와 대상 라벨(job·instance·namespace·pod·component)뿐이다
    const result = (await prom('search_results_shown_total{app="web",route="/search"}')).data?.result ?? [];
    assert.ok(result.length > 0, 'search_results_shown_total{app="web",route="/search"} 시계열이 없다');
    const names = Object.keys(result[0].metric).filter((k) => k !== '__name__').sort();
    assert.deepEqual(names, ['app', 'component', 'instance', 'job', 'namespace', 'pod', 'route', 'zero']);
    const labels = result[0].metric;
    assert.equal(labels.app, 'web');
    assert.equal(labels.route, '/search');
    assert.equal(labels.zero, 'false');
    for (const k of ['app', 'route', 'zero']) assert.ok(!/https?:|\?|\/search\?/.test(labels[k]), `${k} 라벨에 주소가 들어갔다: ${labels[k]}`);
  });
});

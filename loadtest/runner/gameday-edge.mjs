// Game Day G-03·G-04의 대체 장애: CDN 대신 로컬 nginx 캐시, 원본 대신 스스로 오류를 내는 작은 서버. 컨테이너만 쓴다.
//
// 정본: docs/verification.md §5.2(G-03·G-04 행), docs/features/queue-admission.md §4 '폴링 힌트'·§9 '상태 조회 장애', docs/infra.md §4.
// - G-04: 원본이 오류를 내면 캐시가 오래된 공연 상세를 대신 준다(proxy_cache_use_stale). CloudFront의 stale-if-error 자리다.
// - G-03: 대기 상태 파일의 주 원본이 오류를 내면 요청마다 사본으로 넘긴다(원본 그룹 자리). 사본에는 주기를 늘리는 힌트(pollHintMs)가 실린다.
//   받은 파일로 다음 폴링을 정하는 것은 대기실 화면의 제품 코드(apps/web/queue-room/src/live/queue-file.ts)다.
// 입장 목표와 경보는 이 무대에 없다.
import { containerStage, dockerRunner, errorText, failureText, until, verdictOf } from './gameday-containers.mjs';

export const EDGE = Object.freeze({ prefix: 'peaket-gd-edge-', label: 'peaket.gameday.edge', nginx: 'nginxinc/nginx-unprivileged:1.29.3-alpine', node: 'peaket/bundle:local', requests: 100 });
export const edgeStage = (runId, docker = dockerRunner()) => containerStage(EDGE, runId, docker);

/** 거리별 폴링 주기(밀리초)와 장애 때 힌트. 정본 §4 '정상 때는 0, 장애 때 그 구간 주기의 2배' */
const NORMAL_MS = 500;
export const HINT_MS = 1_000;

/** 원본 둘을 한 파일로: ROLE이 primary면 /_fail로 오류를 켜고 끈다. 파일은 1초마다 새로 만들어진 것처럼 시각이 바뀐다 */
const ORIGIN = `
import { createServer } from 'node:http';
const copy = process.env.ROLE === 'copy';
let failing = false;
const state = (hint) => JSON.stringify({ serving: 1000, servingRate: 10, saleStatus: 'ON_SALE', generatedAtMs: Date.now(), pollHintMs: hint, admissionPaused: false });
createServer((req, res) => {
  if (req.url === '/_fail/on' || req.url === '/_fail/off') { failing = req.url.endsWith('on'); return res.end('ok'); }
  if (failing) { res.statusCode = 503; return res.end('원본 오류'); }
  if (req.url === '/events/e1') { res.setHeader('cache-control', 'public, max-age=1'); return res.end('공연 상세'); }
  res.setHeader('cache-control', 'public, max-age=1');
  res.end(state(copy ? ${HINT_MS} : 0));
}).listen(8080);`;

/** 재는 쪽: 경로 하나를 n번 부르고 상태 코드·캐시 표시·마지막 본문을 센다 */
const CLIENT = `
const [path, n] = process.argv.slice(1);
const codes = {}, cache = {}, from = {}; let body = '';
for (let i = 0; i < Number(n); i++) {
  const r = await fetch('http://edge:8080' + path); body = await r.text();
  for (const [into, k] of [[codes, r.status], [cache, r.headers.get('x-cache')], [from, r.headers.get('x-origin')]]) into[k] = (into[k] ?? 0) + 1;
  await new Promise((r) => setTimeout(r, 25));
}
console.log(JSON.stringify({ codes, cache, from, body }));`;

export const NGINX_CONF = `
worker_processes 1; pid /tmp/nginx.pid; error_log /dev/stderr warn;
events { worker_connections 256; }
http {
  access_log off;
  client_body_temp_path /tmp/b; proxy_temp_path /tmp/p; fastcgi_temp_path /tmp/f; uwsgi_temp_path /tmp/u; scgi_temp_path /tmp/s;
  proxy_cache_path /tmp/cache keys_zone=edge:1m inactive=10m;
  proxy_connect_timeout 2s;
  add_header x-cache $upstream_cache_status always;
  server {
    listen 8080;
    location /events/ {
      proxy_pass http://primary:8080; proxy_cache edge;
      proxy_cache_use_stale error timeout http_500 http_502 http_503 http_504;
    }
    location /v1/queues/ {
      proxy_pass http://primary:8080; proxy_intercept_errors on;
      error_page 500 502 503 504 = @copy;
      add_header x-origin primary always;
    }
    location @copy { proxy_pass http://copy:8080; add_header x-origin copy always; }
  }
}
`;

const onlyOk = (r) => r && Object.keys(r.codes).length === 1 && r.codes[200] > 0;

/** 두 시나리오를 따로 판정한다. nextDelay는 제품의 다음 폴링 계산이다 */
export function judgeEdge(e = {}, nextDelay) {
  const common = [];
  if (e.injected !== true) common.push('주 원본이 실제로 오류를 내는 것을 확인하지 못했다');
  if (e.error) common.push(`도중에 멈췄다: ${e.error}`);
  const cleanedBad = e.cleaned === false ? ['이 실행의 컨테이너가 남았다'] : [];
  if (e.cleaned === undefined) common.push('정리 결과를 확인하지 못했다');

  const g04 = { unknown: [...common], failed: [...cleanedBad] };
  if (!e.detail?.before || !e.detail?.during || !e.detail?.after) g04.unknown.push('공연 상세 응답을 읽지 못했다');
  else {
    if (!onlyOk(e.detail.before)) g04.unknown.push('장애 전부터 공연 상세가 정상이 아니었다');
    if (!onlyOk(e.detail.during)) g04.failed.push(`원본 오류 중 공연 상세가 실패했다: ${JSON.stringify(e.detail.during.codes)}`);
    if (!(e.detail.during.cache.STALE > 0)) g04.failed.push('오래된 응답을 쓴 적이 없다');
    if (e.detail.during.body !== e.detail.before.body) g04.failed.push('내용이 달라졌다');
    if (!(e.detail.after.cache.HIT > 0 || e.detail.after.cache.EXPIRED > 0)) g04.failed.push('원본이 돌아온 뒤에도 새 응답을 받지 않는다');
  }
  g04.unknown.push('이 무대가 보지 못하는 것: CloudFront stale-if-error 동작(문서 인용), 공연 상세 경보와 입장 목표 변화 0');

  const g03 = { unknown: [...common], failed: [...cleanedBad] };
  if (!e.state?.before || !e.state?.during || !e.state?.after) g03.unknown.push('대기 상태 파일을 읽지 못했다');
  else {
    if (!onlyOk(e.state.before) || !(e.state.before.from.primary > 0)) g03.unknown.push('장애 전부터 주 원본이 정상이 아니었다');
    if (!onlyOk(e.state.during)) g03.failed.push(`주 원본 오류 중 상태 조회가 실패했다: ${JSON.stringify(e.state.during.codes)}`);
    if (!(e.state.during.from.copy > 0) || e.state.during.from.primary > 0) g03.failed.push('사본으로 넘어가지 않았다');
    if (!(e.state.after.from.primary > 0)) g03.failed.push('주 원본이 돌아온 뒤에도 사본을 쓴다');
    try {
      const [normal, slowed] = [nextDelay(e.state.before.body), nextDelay(e.state.during.body)];
      if (!(slowed >= 2 * normal)) g03.failed.push(`폴링 간격이 두 배가 되지 않았다(${normal}ms → ${slowed}ms)`);
    } catch (err) {
      g03.unknown.push(`다음 폴링을 계산하지 못했다: ${errorText(err)}`);
    }
  }
  g03.unknown.push('이 무대가 보지 못하는 것: 상태 조회 경보, queue-svc가 스스로 힌트를 켜고 사본을 쓰는 것(Q-T66), CloudFront 원본 그룹(문서 인용)');
  return { 'G-03': verdictOf(g03), 'G-04': verdictOf(g04) };
}

/** 대기실 화면의 제품 코드로 다음 폴링 간격을 낸다. 흔들림은 가장 작은 값(0.5)으로 고정한다 */
export async function productNextDelay() {
  const { nextDelayMs, parseQueueState } = await import('../../apps/web/queue-room/src/live/queue-file.ts');
  return (body) => {
    const f = parseQueueState(JSON.parse(body));
    if (!f) throw new Error('상태 파일의 꼴이 틀렸다');
    return nextDelayMs({ ahead: 100, servingRate: f.servingRate, mySegment: 1, servingSegment: 1, pollHintMs: f.pollHintMs }, 0, false, null, () => 0.5);
  };
}

export async function runEdge({ runId, docker = dockerRunner(), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), now = Date.now, nextDelay, log = () => {} }) {
  const stage = edgeStage(runId, docker);
  const evidence = { detail: {}, state: {}, normalMs: NORMAL_MS };
  let started = false;
  const node = (script, args = []) => docker(['exec', stage.nameOf('client'), 'node', '--input-type=module', '-e', script, ...args]).trim();
  const probe = (path) => JSON.parse(node(CLIENT, [path, String(EDGE.requests)]));
  const both = (when) => {
    evidence.detail[when] = probe('/events/e1');
    evidence.state[when] = probe('/v1/queues/e1/segment-states/1.json');
  };
  const fail = (on) => node(`const r = await fetch('http://primary:8080/_fail/${on ? 'on' : 'off'}'); if (!r.ok) process.exit(1);`);
  try {
    const existing = Object.values(stage.listed()).flat();
    if (existing.length) throw new Error(`같은 실행 ID의 자원이 이미 있다: ${existing.join(', ')}`);
    for (const image of [EDGE.nginx, EDGE.node]) docker(['image', 'inspect', image, '--format', '{{.Id}}']);
    started = true;
    log('원본 둘과 캐시를 띄운다');
    const network = stage.network();
    for (const role of ['primary', 'copy']) stage.run({ part: role, image: EDGE.node, network, alias: role, memory: '128m', env: [`ROLE=${role}`], command: ['node', '--input-type=module', '-e', ORIGIN] });
    stage.run({ part: 'client', image: EDGE.node, network, memory: '256m', command: ['node', '-e', 'setInterval(() => {}, 1e9)'] });
    await until('원본 준비', 30_000, () => node("for (const h of ['primary', 'copy']) { const r = await fetch('http://' + h + ':8080/events/e1'); if (!r.ok) process.exit(1); } console.log('ok')") === 'ok', { now, sleep });
    // 원본 이름이 풀린 뒤에 켠다(nginx는 시작할 때 이름을 푼다)
    stage.run({ part: 'edge', image: EDGE.nginx, network, alias: 'edge', memory: '128m', env: [`CONF=${Buffer.from(NGINX_CONF).toString('base64')}`], command: ['sh', '-c', 'echo "$CONF" | base64 -d > /tmp/nginx.conf && exec nginx -c /tmp/nginx.conf -g "daemon off;"'] });
    await until('캐시 준비', 30_000, () => node("const r = await fetch('http://edge:8080/events/e1'); console.log(r.status)") === '200', { now, sleep });
    log('평소 응답을 본다');
    both('before');
    log('주 원본이 모든 요청에 오류를 낸다');
    fail(true);
    evidence.injected = node("const r = await fetch('http://primary:8080/events/e1'); console.log(r.status)") === '503';
    await sleep(1_500);
    both('during');
    log('주 원본을 되돌린다');
    fail(false);
    await sleep(1_500);
    both('after');
  } catch (e) {
    evidence.error = failureText(e);
  } finally {
    if (started) {
      log('정리');
      evidence.cleaned = stage.cleanup().cleaned;
    }
  }
  const scenarios = judgeEdge(evidence, nextDelay ?? (await productNextDelay()));
  const worst = ['미달', '판정 못 함', '통과'].find((v) => Object.values(scenarios).some((s) => s.verdict === v));
  return { runId, verdict: worst, reasons: Object.entries(scenarios).flatMap(([id, s]) => s.reasons.map((r) => `${id} ${r}`)), scenarios, evidence };
}

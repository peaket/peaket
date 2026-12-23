// k6 없이 시나리오 파일을 실제로 불러 돌려 보는 대역(시험 전용). k6 모듈 이름만 가짜로 바꾸고 시나리오와 lib 코드는 진짜를 쓴다.
// HTTP 답은 시험이 K6_STATE.request로 정한다. 실행기(도착률·놓침)는 흉내 내지 않는다: 그것은 고정한 k6 이미지의 `k6 inspect`(scenarios.test.mjs)와 측정 창이 본다.
import { registerHooks } from 'node:module';

const metrics = new Map();
const freshExec = () => ({ scenario: { iterationInTest: 0, name: 'main' }, vu: { idInTest: 1, iterationInInstance: 0 }, test: { abort: (why) => { throw new Error(why); } } });

export const K6_STATE = {
  request: () => { throw new Error('시험이 HTTP 답을 정하지 않았다'); },
  requests: [],
  logs: [],
  exec: freshExec(),
  /** handleSummary의 data.metrics 꼴(Counter만) */
  metrics: () => Object.fromEntries([...metrics].map(([name, count]) => [name, { values: { count } }])),
};

const call = (method, url, body, params = {}) => {
  const q = { method, url, body, params };
  K6_STATE.requests.push(q);
  return { headers: {}, timings: { duration: 1 }, ...K6_STATE.request(q) };
};
class Metric {
  constructor(name) { this.name = name; }
  add(n) { metrics.set(this.name, (metrics.get(this.name) ?? 0) + Number(n)); }
}
const http = {
  request: call,
  post: (url, body, params) => call('POST', url, body, params),
  batch: (list) => list.map((r) => call(r.method, r.url, r.body, r.params)),
  expectedStatuses: (...s) => s,
};
globalThis.__peaketK6 = {
  'k6': { check: (v, checks) => Object.values(checks).every((f) => f(v)), sleep: () => {}, randomSeed: () => {} },
  'k6/http': { default: http },
  'k6/execution': { default: new Proxy({}, { get: (_t, k) => K6_STATE.exec[k] }) },
  'k6/metrics': { Counter: Metric, Rate: Metric, Trend: Metric },
  'k6/data': { SharedArray: class { constructor(_n, f) { return f(); } } },
  'k6/crypto': { default: {} },
  'k6/encoding': { default: {} },
};
registerHooks({
  resolve: (s, ctx, next) => (s === 'k6' || s.startsWith('k6/') ? { url: `k6stub:${s}`, shortCircuit: true } : next(s, ctx)),
  load: (url, ctx, next) => {
    if (!url.startsWith('k6stub:')) return next(url, url.includes('/loadtest/scenarios/') || url.includes('/tools/perf-ledger/') ? { ...ctx, format: 'module' } : ctx);
    const name = url.slice('k6stub:'.length);
    const mod = globalThis.__peaketK6[name];
    if (!mod) throw new Error(`대역이 없는 k6 모듈이다: ${name}`);
    const source = Object.keys(mod).map((k) => (k === 'default' ? `export default globalThis.__peaketK6[${JSON.stringify(name)}].default;` : `export const ${k} = globalThis.__peaketK6[${JSON.stringify(name)}].${k};`)).join('\n');
    return { format: 'module', source, shortCircuit: true };
  },
});

let loads = 0;
/** 시나리오를 새로 부른다(환경 값과 open()으로 읽을 파일을 준다). 앞 시험의 기록은 지운다 */
export async function loadScenario(file, { env = {}, files = {} } = {}) {
  metrics.clear();
  K6_STATE.requests = [];
  K6_STATE.logs = [];
  K6_STATE.exec = freshExec();
  globalThis.__ENV = env;
  globalThis.open = (path) => {
    if (!(path in files)) throw new Error(`시험이 주지 않은 파일이다: ${path}`);
    return files[path];
  };
  loads += 1;
  const m = await import(`../scenarios/${file}?load=${loads}`);
  const capture = (fn) => (...args) => {
    const original = console.log;
    console.log = (line) => K6_STATE.logs.push(line);
    try {
      return fn(...args);
    } finally {
      console.log = original;
    }
  };
  return Object.fromEntries(Object.entries(m).map(([k, v]) => [k, typeof v === 'function' ? capture(v) : v]));
}

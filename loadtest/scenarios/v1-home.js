// 홈 피드 읽기(GET /v1/home) 전체 스택 p95 측정 시나리오(F-10-1 남은 T3, 2026-12-03).
// 정본: docs/api/openapi.yaml getHome, docs/features/search.md 2.4, 계획 docs/review/plans/F-10-1.md 17.6.
// 홈 API p95 목표는 정본에 없다. 이 파일은 값을 내기만 하고 통과·실패를 만들지 않는다. 검색의 전체 스택 값은
// 같은 무대에서 v1-search.js로 따로 잰다(이 파일은 홈만 본다. CDN·Next ISR 실제 런타임은 T4다).
// 두 구간: warm(버리는 예열) -> main(기록). 꼬리표: route(home), phase(warm·main).
// 503(홈 원천 실패)은 home_unavailable로 센다. 200이 아닌 응답은 모두 오류율에 들어간다.
// 본구간 요청이 0건이거나 성공(200)이 0건이면 측정이 통과로 새지 않게 끝에서 verdict=empty로 적는다(handleSummary).
// 실행 예(데모 게이트웨이, 자체 서명 인증서):
//   docker run --rm --cpus 4 --memory 2g --add-host api.peaket.example:host-gateway \
//     -v "<저장소>/loadtest/scenarios:/scn:ro" -v "<저장소>/.cache/peaket-loadtest/t3-home:/out" -w /out \
//     grafana/k6:1.4.2 run -q --insecure-skip-tls-verify --summary-export /out/k6-summary.json \
//     -e BASE=https://api.peaket.example:18441 -e HOME_RATE=50 -e WARM_S=60 -e MAIN_S=120 \
//     /scn/v1-home.js
// 환경 값: BASE(기본 http://127.0.0.1:3001) HOME_RATE(기본 50) WARM_S(기본 60) MAIN_S(기본 120) PRE_VUS(기본 50) MAX_VUS(기본 400)
import http from 'k6/http';
import { check } from 'k6';
import { Counter, Trend } from 'k6/metrics';

const envInt = (name, def) => {
  const v = __ENV[name];
  if (v === undefined || v === '') {
    if (def === undefined) throw new Error(`${name}이 없다`);
    return def;
  }
  const n = Number(v);
  if (!Number.isInteger(n) || n < 0) throw new Error(`${name}은 0 이상의 정수여야 한다: ${v}`);
  return n;
};

const BASE = __ENV.BASE || 'http://127.0.0.1:3001';
const HOME_RATE = envInt('HOME_RATE', 50);
const WARM_S = envInt('WARM_S', 60);
const MAIN_S = envInt('MAIN_S', 120);
const PRE_VUS = envInt('PRE_VUS', 50);
const MAX_VUS = envInt('MAX_VUS', 400);
if (HOME_RATE < 1) throw new Error(`HOME_RATE는 1 이상이어야 한다: ${HOME_RATE}`);
if (MAIN_S < 1) throw new Error(`MAIN_S는 1 이상이어야 한다: ${MAIN_S}`);
if (PRE_VUS < 1 || MAX_VUS < PRE_VUS) throw new Error(`PRE_VUS(=${PRE_VUS})는 1 이상, MAX_VUS(=${MAX_VUS})는 PRE_VUS 이상이어야 한다`);

/** 홈 원천 실패(503) 수. 홈 피드는 search_document·공연장 집계 실패를 503 dependency-unavailable로 낸다 */
export const homeUnavailable = new Counter('home_unavailable');
/** 홈 200 수 */
export const homeOk = new Counter('home_ok');
/** 홈 원본 소요(ms). http_req_duration과 같지만 phase 꼬리표로 예열·본구간을 나눠 본다 */
export const homeOriginMs = new Trend('home_origin_ms', true);

/** 예열(버리는 구간)과 본구간(기록). 둘 다 constant-arrival-rate 하나의 시나리오다 */
const scenarios = {
  main: {
    executor: 'constant-arrival-rate',
    rate: HOME_RATE,
    timeUnit: '1s',
    duration: `${MAIN_S}s`,
    startTime: `${WARM_S}s`,
    preAllocatedVUs: PRE_VUS,
    maxVUs: MAX_VUS,
    exec: 'main',
    tags: { phase: 'main' },
  },
};
if (WARM_S > 0) {
  scenarios.warm = {
    executor: 'constant-arrival-rate',
    rate: HOME_RATE,
    timeUnit: '1s',
    duration: `${WARM_S}s`,
    startTime: '0s',
    preAllocatedVUs: PRE_VUS,
    maxVUs: MAX_VUS,
    exec: 'warm',
    tags: { phase: 'warm' },
  };
}

export const options = {
  scenarios,
  // 목표가 아니라 본구간 값(p50·p95·p99)을 요약에 남기기 위한 기준이다. 판정은 이 파일이 하지 않는다
  thresholds: {
    'http_req_duration{route:home,phase:main}': ['p(95)>=0'],
    'home_origin_ms{phase:main}': ['p(95)>=0'],
    'home_ok{phase:main}': ['count>0'],
    'home_unavailable{phase:main}': ['count>=0'],
    'http_reqs{phase:main}': ['count>=0'],
    'http_req_failed{phase:main}': ['rate>=0'],
  },
  summaryTrendStats: ['avg', 'p(50)', 'p(95)', 'p(99)', 'max', 'count'],
};

function get(phase) {
  const r = http.get(`${BASE}/v1/home`, { tags: { route: 'home', phase } });
  if (r.status === 503) homeUnavailable.add(1, { phase });
  else if (r.status === 200) homeOk.add(1, { phase });
  homeOriginMs.add(r.timings.duration, { phase });
  check(r, { '200 또는 503': (x) => x.status === 200 || x.status === 503 });
}

export function warm() {
  get('warm');
}

export function main() {
  get('main');
}

/** 본구간 요청·성공이 0건이면 측정을 실패(empty)로 적는다(빈 결과가 통과로 새지 않게) */
export function handleSummary(data) {
  const values = (name) => data.metrics[name]?.values ?? {};
  const mainRequests = values('http_reqs{phase:main}').count ?? 0;
  const mainOk = values('home_ok{phase:main}').count ?? 0;
  const mainUnavailable = values('home_unavailable{phase:main}').count ?? 0;
  const droppedIterations = values('dropped_iterations').count ?? 0;
  const httpReqFailedRate = values('http_req_failed{phase:main}').rate ?? null;
  const duration = values('home_origin_ms{phase:main}');
  const verdict = mainRequests > 0 && mainOk > 0 ? 'measured' : 'empty';
  const mainRps = Math.round((mainRequests / MAIN_S) * 100) / 100;
  const errorRate = mainRequests > 0 ? Number(((mainRequests - mainOk) / mainRequests).toFixed(4)) : null;
  const out = {
    verdict,
    warmS: WARM_S,
    mainS: MAIN_S,
    rate: HOME_RATE,
    mainRequests,
    mainOk,
    mainUnavailable,
    droppedIterations,
    httpReqFailedRate,
    mainRps,
    errorRate,
    latencyMs: {
      avg: duration.avg ?? null,
      p50: duration['p(50)'] ?? null,
      p95: duration['p(95)'] ?? null,
      p99: duration['p(99)'] ?? null,
      max: duration.max ?? null,
    },
    metrics: data.metrics,
  };
  if (verdict === 'empty') console.error('v1-home: 본구간 요청이나 성공이 0건이다. 측정을 실패로 적는다');
  return {
    stdout: `${JSON.stringify({ verdict, mainRequests, mainOk, mainUnavailable, mainRps, errorRate })}\n`,
    'v1-home-summary.json': JSON.stringify(out, null, 1),
  };
}

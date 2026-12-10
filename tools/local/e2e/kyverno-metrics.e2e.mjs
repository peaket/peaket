#!/usr/bin/env node
// F011C ⑬ (T2) 로컬 kind Kyverno admission controller의 /metrics에 이미지 입장 검증 지표가 있는지 확인한다(F-01-11-close 계획 §3.4·§4).
// 정본: docs/observability.md §4(긁기 15초)·§5 이미지 입장 검증 오류 SEV2, docs/runbooks/RB-27.md, ADR-0054.
// 계획 §3.4: Kyverno 1.20의 kyverno_image_validating_policy_results_total{execution_cause="admission_request",result="error"}를 쓴다.
// 실제 포트 이름은 이 확인으로 고정한다(계획값 metrics-port). 지표나 두 라벨이 없으면 규칙 이름을 바꾸지 말고 멈추고 보고한다.
//
// 실행(저장소 뿌리, Docker·kind 잠금 lane-obs-F-01-11-close 안):
//   node tools/local/e2e/kyverno-metrics.e2e.mjs
// 환경: PEAKET_KUBECTL(kubectl 경로, 기본 kubectl), PEAKET_KIND_CONTEXT(kubectl --context, 없으면 현재 문맥)
// 끝 코드: 0 있음, 1 지표/라벨 없음, 2 무대(kind·Kyverno)나 kubectl이 없어 확인하지 못함.
import { execFileSync } from 'node:child_process';

const KUBECTL = process.env.PEAKET_KUBECTL ?? 'kubectl';
const CONTEXT = process.env.PEAKET_KIND_CONTEXT;
const METRIC = 'kyverno_image_validating_policy_results_total';

function kubectl(args) {
  const base = CONTEXT ? ['--context', CONTEXT, ...args] : args;
  return execFileSync(KUBECTL, base, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 });
}

function stop(code, message) {
  console.error(`F011C ⑬ ${message}`);
  process.exit(code);
}

let services;
try {
  services = JSON.parse(kubectl(['-n', 'kyverno', 'get', 'services', '-o', 'json'])).items ?? [];
} catch (err) {
  stop(2, `kind의 kyverno 네임스페이스를 읽지 못했다(kubectl=${KUBECTL}, context=${CONTEXT ?? '현재'}): ${err instanceof Error ? err.message : String(err)}`);
}

// Kyverno admission controller 지표 서비스: 이름에 metrics가 든 포트를 가진 서비스
const found = [];
for (const svc of services) {
  for (const port of svc.spec?.ports ?? []) {
    if (typeof port.name === 'string' && port.name.includes('metrics')) found.push({ service: svc.metadata?.name, port: port.name, number: port.port });
  }
}
if (found.length === 0) stop(2, 'kyverno 네임스페이스에 metrics 포트를 가진 Service가 없다. kind에 Kyverno 1.20이 배포됐는지 확인한다');

const target = found.find((f) => f.port === 'metrics-port') ?? found[0];
let text;
try {
  text = kubectl(['get', '--raw', `/api/v1/namespaces/kyverno/services/${target.service}:${target.port}/proxy/metrics`]);
} catch (err) {
  stop(2, `${target.service}:${target.port}의 /metrics를 API 프록시로 읽지 못했다: ${err instanceof Error ? err.message : String(err)}`);
}

const lines = text.split(/\r?\n/).filter((l) => l.startsWith(`${METRIC}{`) || l.startsWith(`${METRIC} `));
if (lines.length === 0) stop(1, `${METRIC} 시계열이 ${target.service}:${target.port}/metrics에 없다. 규칙 이름을 바꾸지 말고 Kyverno 판·지표 이름을 확인한다`);
const withCause = lines.filter((l) => /execution_cause="admission_request"/.test(l));
const withResult = lines.filter((l) => /result="(?:error|fail|pass)"/.test(l));
if (withCause.length === 0) stop(1, `${METRIC}에 execution_cause="admission_request" 라벨 값이 없다`);
if (withResult.length === 0) stop(1, `${METRIC}에 result 라벨 값이 없다`);
const errors = lines.filter((l) => /result="error"/.test(l));
console.log(`F011C ⑬ 통과: ${target.service}:${target.port}/metrics에 ${METRIC} ${lines.length}줄(admission_request ${withCause.length}, result ${withResult.length}, error ${errors.length})`);

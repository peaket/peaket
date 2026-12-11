#!/usr/bin/env node
// F011C ⑬ (T2) 로컬 kind Kyverno admission controller의 /metrics에 이미지 입장 검증 지표가 있는지 확인한다(F-01-11-close 계획 §3.4·§4).
// F0111K ①~③(F-01-11-kindfix): 지표 Service 선택을 제품 스크레이프와 같은 라벨+포트로 고정한 시험 단계 ID다.
//   ① 선택  ② 닫힌 실패(후보 0/2+)  ③ 통과
// 정본: docs/observability.md §4(긁기 15초)·§5 이미지 입장 검증 오류 SEV2, docs/runbooks/RB-27.md, ADR-0054.
// 계획 §3.4: Kyverno 1.20의 kyverno_image_validating_policy_results_total{execution_cause="admission_request",result="error"}를 쓴다.
// 실제 포트 이름은 이 확인으로 고정한다(계획값 metrics-port). 지표나 두 라벨이 없으면 규칙 이름을 바꾸지 말고 멈추고 보고한다.
//
// 실행(저장소 뿌리, Docker·kind 잠금 lane-f0111-kindfix 안):
//   node tools/local/e2e/kyverno-metrics.e2e.mjs
// 환경: PEAKET_KUBECTL(kubectl 경로, 기본 kubectl), PEAKET_KIND_CONTEXT(kubectl --context, 없으면 현재 문맥)
// 끝 코드: 0 있음, 1 지표/라벨 없음, 2 무대(kind·Kyverno)나 kubectl이 없거나 admission controller 지표 Service를 하나로 고르지 못함.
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

// F0111K ①: 제품 스크레이프(deploy/platform/observability/prometheus/scrape-kyverno.yaml:16-22)와 같은
// Service 라벨(app.kubernetes.io/component=admission-controller)과 endpoint 포트(metrics-port)로 정확히 하나를 고른다.
// metrics가 든 이름을 넓게 찾거나 API가 돌려준 순서의 첫 Service를 쓰지 않는다(다른 컨트롤러의 /metrics를 읽을 수 있다).
const metricsPortServices = services.filter((svc) =>
  (svc.spec?.ports ?? []).some((port) => port.name === 'metrics-port'),
);
const candidates = metricsPortServices.filter(
  (svc) => svc.metadata?.labels?.['app.kubernetes.io/component'] === 'admission-controller',
);
// F0111K ②: 후보가 0개면 다른 컨트롤러로 폴백하지 않고, 2개 이상이면 제품 대상(라벨+포트)을 하나로 고를 수 없으므로 닫힌 실패한다.
if (candidates.length !== 1) {
  stop(2, `F0111K ② admission controller 지표 Service를 하나로 고르지 못했다: ` +
    `label app.kubernetes.io/component=admission-controller, port metrics-port, ` +
    `kyverno 네임스페이스 Service ${services.length}개 가운데 후보 ${candidates.length}개, ` +
    `metrics-port Service ${metricsPortServices.length}개. 다른 컨트롤러의 /metrics를 대신 읽지 않는다`);
}
const [target] = candidates;
const targetName = target.metadata?.name;
const targetPort = (target.spec?.ports ?? []).find((port) => port.name === 'metrics-port')?.name;
console.log(`F0111K ① 선택: ${targetName}:${targetPort} (metrics-port Service ${metricsPortServices.length}개)`);

let text;
try {
  text = kubectl(['get', '--raw', `/api/v1/namespaces/kyverno/services/${targetName}:${targetPort}/proxy/metrics`]);
} catch (err) {
  stop(2, `${targetName}:${targetPort}의 /metrics를 API 프록시로 읽지 못했다: ${err instanceof Error ? err.message : String(err)}`);
}

const lines = text.split(/\r?\n/).filter((l) => l.startsWith(`${METRIC}{`) || l.startsWith(`${METRIC} `));
if (lines.length === 0) stop(1, `${METRIC} 시계열이 ${targetName}:${targetPort}/metrics에 없다. 규칙 이름을 바꾸지 말고 Kyverno 판·지표 이름을 확인한다`);
const withCause = lines.filter((l) => /execution_cause="admission_request"/.test(l));
const withResult = lines.filter((l) => /result="(?:error|fail|pass)"/.test(l));
if (withCause.length === 0) stop(1, `${METRIC}에 execution_cause="admission_request" 라벨 값이 없다`);
if (withResult.length === 0) stop(1, `${METRIC}에 result 라벨 값이 없다`);
const errors = lines.filter((l) => /result="error"/.test(l));
console.log(`F0111K ③ 통과(F011C ⑬): ${targetName}:${targetPort}/metrics에 ${METRIC} ${lines.length}줄(admission_request ${withCause.length}, result ${withResult.length}, error ${errors.length})`);

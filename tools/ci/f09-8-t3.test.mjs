// F-09-8 배포 직전 준비(T3) 정적 시험.
// ① DAST 야간 워크플로가 Linux에서 돌고 ZAP 결과가 없거나 꼴이 아니면 닫히는지(실제 ZAP은 T4)
// ② 야간 성능이 측정 창 전용 러너(저장소 변수)를 고르고 시간 상한·캐시·산출물 보존을 지키는지
// ③ kind를 CI에서 띄우는 조건(PEAKET_KIND_IN_CI)과 복구·정리 절차가 맞는지
// ④ F-01-5 로컬 Prometheus가 rule_files로 SLO 기록 규칙을 실제로 싣는지
// 클러스터·Docker·AWS 없이 파일만 읽고, 규칙은 원천(deploy/platform/observability/rules/)과 대조한다.
// 실행(저장소 루트): node --test tools/ci/f09-8-t3.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml, parseAllDocuments } from 'yaml';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => readFileSync(join(REPO, ...rel.split('/')), 'utf8');
const workflow = (name) => parseYaml(read(`.github/workflows/${name}`));
const wfText = (name) => read(`.github/workflows/${name}`);

/** `${{ ... }}` 식을 시험 문맥으로 계산한다. schedule && false 같은 문자열만 맞춘 조건을 잡는다 */
function evalExpression(expr, { vars = {}, github = {}, needs = {}, inputs = {}, cancelled = () => false } = {}) {
  const body = String(expr).replace(/^\s*\$\{\{\s*/, '').replace(/\s*\}\}\s*$/, '');
  return new Function('vars', 'github', 'needs', 'inputs', 'cancelled', `return (${body});`)(vars, github, needs, inputs, cancelled);
}

const dastSteps = (d) => d.jobs.dast.steps;
const runText = (steps) => steps.map((s) => s.run ?? '').join('\n');
const stepWith = (steps, needle) => steps.find((s) => String(s.run ?? '').includes(needle));

// ===================== DAST 야간(Linux CI, High 0은 T4) =====================

test('DAST ① dast-nightly.yml은 Linux 실행기에서 ZAP 기준선을 돌리고 판정 실패를 삼키지 않는다', () => {
  const d = workflow('dast-nightly.yml');
  assert.equal(d.jobs.dast['runs-on'], 'ubuntu-24.04', 'DAST는 Linux 실행기에서 --network host로 돈다');
  assert.ok(Number(d.jobs.dast['timeout-minutes']) >= 30, 'DAST 잡 시간 상한이 너무 짧다');
  assert.equal(d.permissions?.contents, 'read');
  assert.equal(d.permissions?.issues, undefined, '워크플로 맨 위에 issues: write를 두지 않는다');

  const step = stepWith(dastSteps(d), 'node tools/ci/scan-tools.mjs dast');
  assert.ok(step, 'ZAP 점검 단계가 없다');
  const run = String(step.run);
  for (const s of ['set -euo pipefail', 'node tools/ci/dast-gate.mjs --report', 'node tools/ci/scan-gate.mjs --tool zap', '--event "$GITHUB_EVENT_NAME"']) {
    assert.ok(run.includes(s), `ZAP 단계에 '${s}'가 없다`);
  }
  const at = (s) => {
    const i = run.indexOf(s);
    assert.ok(i >= 0, `ZAP 단계에 '${s}'가 없다`);
    return i;
  };
  assert.ok(at('scan-tools.mjs dast') < at('dast-gate.mjs') && at('dast-gate.mjs') < at('scan-gate.mjs'), 'ZAP → dast-gate → scan-gate 차례가 아니다');
  // dast-gate가 0이 아니면(결과 없음·꼴 아님·미끼 실패) scan-gate를 통과해도 단계가 실패해야 한다
  assert.match(run, /dast_code=\$\?/, 'dast-gate 종료 코드를 담지 않는다');
  assert.match(run, /if\s+\[\s+"\$dast_code"\s+-ne\s+0\s+\];\s*then\s+exit\s+"\$dast_code";\s*fi/, 'dast-gate 실패를 마지막에 되돌려 주지 않는다');

  const artifact = dastSteps(d).find((s) => String(s.uses ?? '').startsWith('actions/upload-artifact@'));
  assert.ok(artifact, 'DAST 산출물 업로드가 없다');
  assert.ok(String(artifact.if).includes('!cancelled()'), '실패한 실행의 산출물을 남기지 않는다');
  assert.ok(Number(artifact.with['retention-days']) >= 30, 'DAST 산출물 보존이 30일보다 짧다');
  assert.match(String(artifact.with.path), /\$\{\{ runner\.temp \}\}\/dast\//, 'DAST 산출물 경로가 다르다');
});

test('DAST ② ZAP 이미지는 다이제스트로 고정되고 미끼를 못 찾으면 대상을 보지 않는다(닫힘 실패)', async () => {
  const { DAST_DECOY_PATHS, PINS, dastArgs } = await import('./scan-tools.mjs');
  const { toSarif, BLOCK_SEVERITY, main: dastMain } = await import('./dast-gate.mjs');

  assert.match(PINS.zap.digest, /^sha256:[0-9a-f]{64}$/, 'ZAP 이미지 다이제스트가 고정되지 않았다');
  assert.equal(PINS.zap.tag, '2.17.0');
  const args = dastArgs({ target: 'https://127.0.0.1:18441', out: '/tmp/peaket-dast', host: 'www.peaket.example' });
  assert.ok(args.includes(`zaproxy/zap-stable@${PINS.zap.digest}`), 'ZAP 이미지를 판·다이제스트로 고정하지 않았다');
  assert.ok(args.includes('--network') && args.includes('zap-baseline.py'), 'ZAP 기준선 실행 인자가 아니다');
  assert.ok(args.includes('--add-host') && args.includes('www.peaket.example:127.0.0.1'), 'Host/SNI 이름을 컨테이너에 넣지 않는다');

  assert.ok(DAST_DECOY_PATHS.length >= 4, 'ZAP 미끼 경로가 넷보다 적다');
  assert.ok(DAST_DECOY_PATHS.includes('/.git/config'), 'ZAP 미끼에 /.git/config가 없다');
  const decoy = read('tools/ci/scan-tools.mjs');
  const body = decoy.slice(decoy.indexOf('export async function runDast'));
  assert.ok(body.indexOf("report: 'zap-decoy.json'") < body.indexOf("report: 'zap.json'"), '미끼 점검이 대상 점검보다 먼저가 아니다');
  assert.match(body, /found\.high === 0/, '미끼에서 High 0을 실패로 보지 않는다');
  assert.match(body, /throw new DecoyError\(/, '미끼 실패를 DecoyError로 닫지 않는다');

  // 모르는 riskcode·빠진 등급은 High(9.0)로 보아 막는다
  assert.equal(BLOCK_SEVERITY, 7.0);
  const unknown = toSarif({ site: [{ '@name': 'decoy', alerts: [{ pluginid: '1', alert: 'x' }] }] });
  assert.equal(unknown.high, 1, '모르는 riskcode를 High로 보지 않는다');
  assert.throws(
    () => dastMain(['--report', join(REPO, '.cache', '없는-zap.json'), '--out', join(REPO, '.cache', '없는-zap.sarif')]),
    /ZAP 결과 파일이 없다/,
    '결과 파일이 없는데 통과한다',
  );
  const dir = mkdtempSync(join(tmpdir(), 'peaket-f09-8-dast-'));
  try {
    const empty = join(dir, 'empty.json');
    writeFileSync(empty, '  \n');
    assert.throws(() => dastMain(['--report', empty, '--out', join(dir, 'empty.sarif')]), /ZAP 결과 파일이 비었다/, '빈 결과 파일인데 통과한다');
    const wrong = join(dir, 'wrong.json');
    writeFileSync(wrong, '{"site":[]}');
    assert.throws(() => dastMain(['--report', wrong, '--out', join(dir, 'wrong.sarif')]), /site 목록이 없다/, '점검 흔적이 없는데 통과한다');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ===================== 야간 성능 전용 러너 =====================

test('PERF ① nightly·aa는 저장소 변수 PEAKET_PERF_RUNNER의 러너를 고르고 없으면 호스트 러너로 돈다', () => {
  const p = workflow('perf-nightly.yml');
  for (const name of ['nightly', 'aa']) {
    const runsOn = p.jobs[name]['runs-on'];
    assert.match(String(runsOn), /vars\.PEAKET_PERF_RUNNER/, `${name}: 전용 러너 변수를 보지 않는다`);
    assert.equal(evalExpression(runsOn, { vars: {} }), 'ubuntu-24.04', `${name}: 변수가 없을 때 호스트 러너가 아니다`);
    assert.equal(evalExpression(runsOn, { vars: { PEAKET_PERF_RUNNER: 'peaket-perf' } }), 'peaket-perf', `${name}: 변수 러너를 고르지 않는다`);
  }
  assert.doesNotMatch(wfText('perf-nightly.yml'), /runs-on:\s*\n?\s*\[?self-hosted/, '전용 러너 이름을 파일에 박았다');
});

test('PERF ② 시간 상한·기한·캐시·산출물 보존이 측정을 지킨다', () => {
  const p = workflow('perf-nightly.yml');
  const nightlyMinutes = Number(p.jobs.nightly['timeout-minutes']);
  const aaMinutes = Number(p.jobs.aa['timeout-minutes']);
  assert.equal(nightlyMinutes, 150);
  assert.equal(aaMinutes, 350);

  // 전체 기한은 잡 상한보다 짧아야 멈춘 k6도 취소가 아니라 실패(SEV3 알림)로 끝난다
  const nightlyRun = runText(p.jobs.nightly.steps);
  const aaRun = runText(p.jobs.aa.steps);
  const nightlyDeadline = /--deadline-s\s+(\d+)/.exec(nightlyRun);
  const aaDeadline = /--deadline-s\s+(\d+)/.exec(aaRun);
  assert.ok(nightlyDeadline, '야간 실행에 --deadline-s가 없다');
  assert.ok(aaDeadline, 'A/A 실행에 --deadline-s가 없다');
  assert.ok(Number(nightlyDeadline[1]) < nightlyMinutes * 60, `야간 기한 ${nightlyDeadline[1]}초가 잡 상한 ${nightlyMinutes}분보다 길다`);
  assert.ok(Number(aaDeadline[1]) < aaMinutes * 60, `A/A 기한 ${aaDeadline[1]}초가 잡 상한 ${aaMinutes}분보다 길다`);

  // 측정 잡은 캐시를 쓰지 않는다(캐시 복원이 측정 조건을 바꾸고 잡음 폭을 흔든다)
  const text = wfText('perf-nightly.yml');
  assert.doesNotMatch(text, /\buses:\s*['"]?actions\/cache/, '야간 성능 잡이 actions/cache를 쓴다');
  assert.doesNotMatch(text, /\bcache-(?:from|to)\s*:/, '야간 성능 잡이 cache-from/cache-to를 쓴다');

  const nightly = p.jobs.nightly.steps.find((s) => String(s.uses ?? '').startsWith('actions/upload-artifact@') && s.with?.name === 'perf-nightly-results');
  assert.ok(nightly, '야간 결과 산출물(perf-nightly-results)이 없다');
  assert.ok(String(nightly.if).includes('always()'), '실패한 야간 실행의 산출물을 남기지 않는다');
  assert.ok(Number(nightly.with['retention-days']) >= 30, '야간 결과 보존이 30일보다 짧다');
  for (const f of ['.cache/nightly-results.json', '.cache/nightly-alert.md']) assert.ok(String(nightly.with.path).includes(f), `야간 산출물에 ${f}가 없다`);

  const aa = p.jobs.aa.steps.find((s) => String(s.uses ?? '').startsWith('actions/upload-artifact@') && s.with?.name === 'perf-nightly-aa');
  assert.ok(aa, 'A/A 산출물(perf-nightly-aa)이 없다');
  assert.ok(Number(aa.with['retention-days']) >= 30, 'A/A 산출물 보존이 30일보다 짧다');
  assert.ok(String(aa.with.path).includes('.cache/aa/'), 'A/A 산출물 경로가 다르다');

  const checkout = p.jobs.nightly.steps.find((s) => String(s.uses ?? '').startsWith('actions/checkout@'));
  assert.equal(checkout.with['fetch-depth'], 0, '기준판(출시 태그)을 찾으려면 전체 이력이 필요하다');
});

// ===================== kind 복구·PEAKET_KIND_IN_CI =====================

test('KIND ① ci.yml은 저장소 변수 PEAKET_KIND_IN_CI가 true일 때만 kind를 부르고, develop 푸시도 kind 범위일 때만 부른다', () => {
  const c = workflow('ci.yml');
  const kind = c.jobs.kind;
  assert.equal(kind.uses, './.github/workflows/ci-kind.yml');
  assert.match(String(kind.if), /vars\.PEAKET_KIND_IN_CI\s*==\s*'true'/, 'kind 잡 조건이 저장소 변수를 보지 않는다');
  assert.equal(kind.secrets, undefined, 'kind 잡에 비밀 값을 넘긴다');

  const ctx = (over = {}) => ({
    vars: { PEAKET_KIND_IN_CI: 'true' },
    github: { event_name: 'push', ref: 'refs/heads/feature/x' },
    needs: { changes: { result: 'success', outputs: { kind: 'false' } } },
    ...over,
  });
  const evalKind = (over) => evalExpression(kind.if, ctx(over));
  assert.equal(evalKind({ vars: {} }), false, '변수가 없는데 kind를 부른다');
  assert.equal(evalKind({ vars: { PEAKET_KIND_IN_CI: 'false' } }), false, '변수가 false인데 kind를 부른다');
  assert.equal(evalKind({}), false, '범위 밖 기능 가지 푸시에서 kind를 부른다');
  assert.equal(evalKind({ github: { event_name: 'pull_request', ref: 'refs/pull/1/merge' } }), false, 'kind 범위가 아닌 PR에서 kind를 부른다');
  assert.equal(
    evalKind({ github: { event_name: 'pull_request', ref: 'refs/pull/1/merge' }, needs: { changes: { result: 'success', outputs: { kind: 'true' } } } }),
    true,
    'kind 범위 PR에서 kind를 부르지 않는다',
  );
  // 2026-12-12 소유자 결정(ADR-0331 결정 9 고침): develop 푸시도 바뀐 범위를 본다. 문서만 바꾼 푸시가 kind 50분을 기다리지 않게 한다
  const develop = { event_name: 'push', ref: 'refs/heads/develop' };
  assert.equal(evalKind({ github: develop }), false, 'kind 범위가 아닌 develop 푸시에서 kind를 부른다');
  assert.equal(evalKind({ github: develop, needs: { changes: { result: 'success', outputs: { kind: 'true' } } } }), true, 'kind 범위 develop 푸시에서 kind를 부르지 않는다');
  assert.equal(evalKind({ github: develop, needs: { changes: { result: 'failure', outputs: {} } } }), true, 'develop 푸시에서 범위를 고르지 못하면 kind를 돌려야 한다');
  assert.equal(evalKind({ needs: { changes: { result: 'failure', outputs: {} } } }), true, '범위를 고르지 못하면 전체를 돌려야 한다');
});

// FIX-ci-split(ADR-0453 결정 3): kind 잡을 무대별 넷으로 나눴다. 잡마다 제 클러스터를 띄우므로 상한·실패 진단·정리를 잡마다 본다
const KIND_JOBS = ['kind', 'kind-v0-policy', 'kind-gateways', 'kind-gateways-auth'];

test('KIND ② ci-kind.yml은 실패 진단을 모으고 언제나 이 클러스터만 지운다', () => {
  const k = workflow('ci-kind.yml');
  assert.deepEqual(Object.keys(k.jobs).sort(), [...KIND_JOBS].sort());
  assert.equal(k.permissions?.contents, 'read');
  assert.equal(k.permissions?.issues, undefined, 'ci-kind는 참고용이라 이슈를 열지 않는다');
  // 나누기 전 한 단계에 모여 있던 진단은 그 무대가 있는 잡에 남는다
  const perJob = {
    kind: ['-n example logs', '-n diagnose-e2e get pods,events', '/diag', 'get values diag -a', 'list-type=2', 'logs deploy/aws'],
    'kind-v0-policy': ['imagevalidatingpolicies,validatingpolicies'],
    'kind-gateways': ['gateways,httproutes,securitypolicies'],
    'kind-gateways-auth': ['gateways,httproutes,securitypolicies'],
  };
  for (const name of KIND_JOBS) {
    assert.equal(k.jobs[name]['runs-on'], 'ubuntu-24.04', name);
    // 나누기 전 115분(F028K ④의 30분 단계 포함)이던 상한은 잡마다 60분이다(계획 FIX-ci-split §3)
    assert.equal(k.jobs[name]['timeout-minutes'], 60, name);
    const steps = k.jobs[name].steps;

    const failure = steps.find((s) => String(s.if ?? '') === '${{ failure() }}');
    assert.ok(failure, `${name}: 실패 진단 단계가 없다`);
    const failureRun = String(failure.run);
    for (const s of ['node tools/local/cluster.mjs status', 'get events -A --field-selector reason=FailedScheduling', ...perJob[name]]) {
      assert.ok(failureRun.includes(s), `${name}: 실패 진단에 '${s}'가 없다`);
    }

    // 정리는 실패한 실행에서도 돈다(앞 단계가 실패해도 남은 kind 클러스터를 지운다).
    // F028K ④: f028 무대가 있는 잡은 메인 클러스터(peaket) 정리 뒤에 전용 클러스터(lane-obs-f028) 정리가 하나 더 있다.
    const cleanups = steps.filter((s) => String(s.if ?? '').includes('always()') && String(s.run ?? '').includes('cluster.mjs down'));
    const want = name === 'kind-v0-policy' ? 2 : 1;
    assert.equal(cleanups.length, want, `${name}: always() 정리 단계가 ${want}개가 아니다(${cleanups.length})`);
    assert.ok(!String(cleanups[0].run).includes('PEAKET_CLUSTER='), `${name}: 메인 정리 단계가 f028 클러스터를 가리킨다`);
    assert.ok(String(cleanups[0].run).includes('node tools/local/cluster.mjs down || true'), `${name}: 메인 정리 단계가 이 클러스터를 지우지 않는다`);
    assert.equal(steps.at(-1), cleanups.at(-1), `${name}: 정리가 마지막 단계가 아니다`);
  }
  const down = k.jobs['kind-v0-policy'].steps.at(-1);
  assert.ok(String(down.if ?? '').includes('always()'), '마지막 정리 단계가 always()가 아니다');
  assert.ok(String(down.run).includes('PEAKET_CLUSTER=lane-obs-f028 node tools/local/cluster.mjs down || true'), '마지막 정리 단계가 f028 클러스터를 지우지 않는다');
});

test('F028K ④ ci-kind는 Kyverno e2e 뒤에 메인 클러스터를 내리고 f028 무대·리더 교체 e2e를 30분 상한으로 돌며, 측정 산출물·f028 실패 수집을 둔다', () => {
  const k = workflow('ci-kind.yml');
  // FIX-ci-split: Kyverno e2e와 f028 무대는 kind-v0-policy 잡에 함께 있다
  const steps = k.jobs['kind-v0-policy']?.steps;
  assert.ok(steps, 'ci-kind.yml에 kind-v0-policy 잡이 없다');
  const at = (needle) => steps.findIndex((s) => String(s.run ?? '').includes(needle));
  const f028 = at('tools/local/e2e/f028-leader-swap.e2e.mjs');
  assert.ok(f028 >= 0, 'f028 리더 교체 e2e 단계가 없다');
  const kyverno = at('tools/local/e2e/kyverno.e2e.mjs');
  assert.ok(kyverno >= 0 && kyverno < f028, `f028 단계가 Kyverno e2e(${kyverno}) 뒤가 아니다(${f028})`);
  const step = steps[f028];
  assert.equal(step['timeout-minutes'], 30, 'f028 단계 상한이 30분이 아니다(plan §4.3)');
  assert.equal(step.if, undefined, 'f028 단계에 if가 있다(앞 단계가 실패해도 돈다)');
  assert.equal(step['continue-on-error'], undefined, 'f028 단계가 실패를 삼킨다(failure() 수집과 always() 정리가 뜻이 없다)');
  const run = String(step.run);
  const order = (needle) => {
    const i = run.indexOf(needle);
    assert.ok(i >= 0, `f028 단계에 "${needle}"가 없다`);
    return i;
  };
  // 앞 단계가 모두 통과했을 때만 메인 클러스터를 내리고, f028 무대를 세운 뒤 e2e를 돈다
  assert.ok(order('node tools/local/cluster.mjs down') < order('node tools/local/cluster.mjs f028'), '메인 클러스터를 내리기 전에 f028을 세운다');
  assert.ok(order('node tools/local/cluster.mjs f028') < order('node --test --test-timeout=600000 tools/local/e2e/f028-leader-swap.e2e.mjs'), 'f028 무대보다 e2e가 앞이다');
  assert.doesNotMatch(run, /\|\|\s*true\b/, 'f028 단계가 실패를 || true로 삼킨다');
  assert.doesNotMatch(run, /\bset\s+\+e\b/, 'f028 단계가 set +e로 실패를 삼킨다');

  // 측정 값은 커밋하지 않고 산출물로 올린다(실패한 실행에서도 남긴다, plan §4.3)
  const artifact = steps.find((s) => String(s.uses ?? '').startsWith('actions/upload-artifact@') && s.with?.name === 'kind-f028-measurements');
  assert.ok(artifact, 'kind-f028-measurements 산출물이 없다');
  assert.ok(String(artifact.if).includes('!cancelled()'), 'f028 산출물이 실패한 실행에서 올라가지 않는다');
  assert.ok(String(artifact.with.path).includes('docs/review/measurements/F-02-8.json'), 'f028 산출물 경로에 측정 파일이 없다');

  // f028 실패 수집: f028 네임스페이스의 파드·Lease·Service·EndpointSlice·이벤트와 admission-ctrl 로그
  const collectAt = steps.findIndex((s, i) => i > f028 && String(s.if ?? '').includes('failure()') && String(s.run ?? '').includes('-n f028'));
  assert.ok(collectAt > f028, 'f028 실패 수집 단계가 f028 e2e 뒤에 없다');
  const collect = String(steps[collectAt].run);
  for (const want of ['-n f028 get pods,leases,services,endpointslices,events -o wide', '-n f028 describe pods', '-n f028 logs deploy/admission-ctrl']) {
    assert.ok(collect.includes(want), `f028 실패 수집에 "${want}"가 없다`);
  }
});

test('KIND ③ 복구 절차는 저장소 변수·기본 가지 한계·이름 붙은 정리를 적는다', () => {
  const doc = read('docs/runbooks/F-09-8-kind-nightly-recovery.md');
  for (const s of ['PEAKET_KIND_IN_CI', '기본 가지', 'PEAKET_CLUSTER=freeze-f098 node tools/local/cluster.mjs down', 'always()']) {
    assert.ok(doc.includes(s), `복구 절차에 '${s}'가 없다`);
  }
});

// ===================== F-01-5 로컬 Prometheus rule_files =====================

/** 로컬 관측 매니페스트에서 prometheus-config ConfigMap을 찾는다 */
function prometheusConfig() {
  const docs = parseAllDocuments(read('deploy/local/observability.yaml'))
    .map((d) => d.toJS())
    .filter(Boolean);
  const cm = docs.find((d) => d.kind === 'ConfigMap' && d.metadata?.name === 'prometheus-config');
  assert.ok(cm, 'deploy/local/observability.yaml에 prometheus-config ConfigMap이 없다');
  return cm;
}

/** 규칙 하나를 record·labels로 가리는 열쇠. 같은 record라도 라벨이 다르면 다른 규칙이다 */
function ruleKey(rule) {
  const labels = Object.entries(rule.labels ?? {})
    .map(([k, v]) => `${k}=${v}`)
    .sort()
    .join(',');
  return `${rule.record}#${labels}`;
}

/** 원천 PrometheusRule CRD들의 규칙을 키→식으로 편다 */
function sourceRules() {
  const dir = join(REPO, 'deploy', 'platform', 'observability', 'rules');
  const map = new Map();
  for (const file of readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort()) {
    const docs = parseAllDocuments(readFileSync(join(dir, file), 'utf8'))
      .map((d) => d.toJS())
      .filter(Boolean);
    for (const doc of docs) {
      if (doc.kind !== 'PrometheusRule') continue;
      for (const group of doc.spec?.groups ?? []) {
        for (const rule of group.rules ?? []) {
          if (!rule.record) continue;
          map.set(ruleKey(rule), String(rule.expr ?? '').trim());
        }
      }
    }
  }
  assert.ok(map.size > 0, '원천 PrometheusRule에서 기록 규칙을 찾지 못했다');
  return map;
}

test('RULE ① 로컬 Prometheus는 같은 ConfigMap의 rules.yaml을 rule_files로 싣는다', () => {
  const cm = prometheusConfig();
  const config = parseYaml(cm.data['prometheus.yml']);
  assert.deepEqual(config.rule_files, ['/etc/prometheus/rules.yaml'], 'prometheus.yml에 rule_files 경로가 없거나 다르다');
  assert.ok(cm.data['rules.yaml'], 'prometheus-config ConfigMap에 rules.yaml 키가 없다');

  const local = parseYaml(cm.data['rules.yaml']);
  assert.ok(Array.isArray(local.groups) && local.groups.length > 0, 'rules.yaml에 규칙 묶음이 없다');
  const group = local.groups.find((g) => g.name === 'peaket-local-slo');
  assert.ok(group, 'rules.yaml에 peaket-local-slo 묶음이 없다');
  assert.equal(group.interval, '5s');
  assert.ok((group.rules ?? []).length >= 7, '로컬 규칙이 7개보다 적다');

  const docs = parseAllDocuments(read('deploy/local/observability.yaml'))
    .map((d) => d.toJS())
    .filter(Boolean);
  const deployment = docs.find((d) => d.kind === 'Deployment' && d.metadata?.name === 'prometheus');
  assert.ok(deployment, 'Prometheus Deployment가 없다');
  const mounts = deployment.spec.template.spec.containers[0].volumeMounts ?? [];
  assert.ok(mounts.some((m) => m.mountPath === '/etc/prometheus'), 'prometheus-config를 /etc/prometheus에 마운트하지 않는다');
  assert.ok((deployment.spec.template.spec.volumes ?? []).some((v) => v.configMap?.name === 'prometheus-config'), 'prometheus-config 볼륨이 없다');
});

test('RULE ② 로컬 규칙은 원천 SLO 규칙과 record·labels·expr이 같다', () => {
  const local = parseYaml(prometheusConfig().data['rules.yaml']);
  const ruleList = local.groups.flatMap((g) => g.rules ?? []);
  const source = sourceRules();
  const localKeys = new Set();
  for (const rule of ruleList) {
    if (!rule.record) continue;
    const key = ruleKey(rule);
    localKeys.add(key);
    assert.ok(source.has(key), `로컬 규칙 ${key}가 원천(slo-onsale.yaml)에 없다`);
    assert.equal(String(rule.expr ?? '').trim(), source.get(key), `로컬 규칙 ${key}의 식이 원천과 다르다`);
  }
  for (const record of ['peaket:slo_error_budget:ratio', 'peaket:admission:downstream_p99_seconds:30s', 'peaket:admission:downstream_error_ratio:30s']) {
    assert.ok(ruleList.some((r) => r.record === record), `로컬 규칙에 ${record}가 없다`);
  }
  assert.ok(localKeys.size >= 7, `로컬 규칙이 ${localKeys.size}개뿐이다`);
});

test('RULE ③ 복구 절차는 rule_files가 실렸는지 확인하는 명령과 실패 시 볼 곳을 적는다', () => {
  const doc = read('docs/runbooks/F-09-8-kind-nightly-recovery.md');
  for (const s of ['rule_files', '/api/v1/rules', 'prometheus-config', 'rules.yaml']) {
    assert.ok(doc.includes(s), `복구 절차에 '${s}'가 없다`);
  }
});

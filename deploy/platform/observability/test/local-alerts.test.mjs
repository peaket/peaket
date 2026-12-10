// 로컬 Prometheus 경보 싣기(OPS-460 T1, W2-ALERTS)의 시험 V-T55 ①~④.
// 정본: docs/verification.md V-T55, docs/observability.md §1 '관측 저장소 설정 원천과 로컬 확인', docs/review/plans/W2-ALERTS.md §3.
// 로컬 Prometheus(deploy/local/observability.yaml의 ConfigMap prometheus-config, 같은 키 rules.yaml)는 SLO 기록 규칙 묶음 peaket-local-slo 말고
// 경보 묶음 peaket-local-alerts를 싣는다. 경보는 로컬 무대의 서비스가 실제로 내는 지표를 읽는 ops-100.yaml 경보의 부분집합이고, 원천과 글자까지 같아야 한다.
// 실행(저장소 뿌리, ④는 Docker 잠금이 필요하다): node --test deploy/platform/observability/test/local-alerts.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, parseAllDocuments, stringify } from 'yaml';
import { tempDir } from '../../../../tools/ci/git-fixture.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..', '..', '..');
const RUNNER = join(REPO, 'tools', 'ci', 'prom-rules.mjs');
const OBS = 'deploy/platform/observability';
const LOCAL_OBS = 'deploy/local/observability.yaml';
const SOURCE = `${OBS}/alerts/ops-100.yaml`;
const DEPLOYED = `${OBS}/alerts/ops-100-deployed.yaml`;
const GROUP = 'peaket-local-alerts';

/** 로컬에 싣는 경보(계획 §3). 로컬 무대 서비스가 원본에서 실제로 내는 지표만 읽는다. 순서는 원천 파일 차례 */
const LOCAL_ALERTS = [
  'payment_pg_throttled_first',
  'queue_admit_before_turn',
  'admission_budget_reduction_executed',
  'payment_result_pull_used',
  'payment_result_pull_failed',
  'consumer_held_events_trade',
  'consumer_held_events_other',
  'rt_degraded',
  'rt_trade_gap_events',
  'inv_ref_missing_rising',
];

const read = (rel) => {
  const abs = join(REPO, rel);
  assert.ok(existsSync(abs), `${rel}이 없다`);
  return readFileSync(abs, 'utf8');
};

/** PrometheusRule 문서에서 경보 규칙을 이름으로 모은다 */
function alertsByName(rel) {
  const docs = parseAllDocuments(read(rel)).map((d) => d.toJS()).filter(Boolean);
  const map = new Map();
  for (const d of docs) for (const g of d.spec?.groups ?? []) for (const r of g.rules ?? []) if (r.alert) map.set(r.alert, r);
  return map;
}

function localConfigMap() {
  const docs = parseAllDocuments(read(LOCAL_OBS)).map((d) => d.toJS()).filter(Boolean);
  const cm = docs.find((d) => d.kind === 'ConfigMap' && d.metadata?.name === 'prometheus-config');
  assert.ok(cm, 'prometheus-config ConfigMap이 없다');
  return cm;
}

function localGroups() {
  const cm = localConfigMap();
  assert.ok(cm.data['rules.yaml'], 'prometheus-config에 rules.yaml 키가 없다');
  return parse(cm.data['rules.yaml']).groups ?? [];
}

const localAlertGroup = () => {
  const g = localGroups().find((x) => x.name === GROUP);
  assert.ok(g, `rules.yaml에 ${GROUP} 묶음이 없다`);
  return g;
};

test(`V-T55 ① 로컬 rules.yaml에 ${GROUP}(30초)가 있고 경보가 로컬 무대 서비스가 내는 지표의 열 가지와 같다`, () => {
  const groups = localGroups();
  assert.ok(groups.some((g) => g.name === 'peaket-local-slo'), '기록 규칙 묶음 peaket-local-slo가 없어졌다');
  const g = localAlertGroup();
  assert.equal(String(g.interval), '30s', `${GROUP} 평가 간격`);
  assert.deepEqual((g.rules ?? []).map((r) => r.alert), LOCAL_ALERTS, '로컬 경보 이름·차례');
  assert.ok((g.rules ?? []).every((r) => r.alert && !r.record), `${GROUP}에는 경보만 둔다`);
});

test('V-T55 ② 로컬 경보마다 원천(ops-100.yaml)과 alert·expr·for·labels·annotations 다섯 칸이 모두 같다', () => {
  const source = alertsByName(SOURCE);
  const rules = localAlertGroup().rules ?? [];
  assert.ok(rules.length > 0, '로컬 경보가 없다');
  for (const r of rules) {
    const s = source.get(r.alert);
    assert.ok(s, `로컬 경보 ${r.alert}가 원천 ${SOURCE}에 없다`);
    assert.equal(String(r.expr).trim(), String(s.expr).trim(), `${r.alert}: expr`);
    assert.equal(String(r.for), String(s.for), `${r.alert}: for`);
    assert.deepEqual(r.labels, s.labels, `${r.alert}: labels`);
    assert.deepEqual(r.annotations, s.annotations, `${r.alert}: annotations`);
  }
});

test('V-T55 ③ 운영 전용 ops-100-deployed.yaml 경보는 로컬에 없고 prometheus.yml의 rule_files는 그대로다', () => {
  const deployed = alertsByName(DEPLOYED);
  assert.ok(deployed.size >= 1, `${DEPLOYED}에 경보가 없다`);
  const local = new Set(localGroups().flatMap((g) => (g.rules ?? []).map((r) => r.alert).filter(Boolean)));
  for (const name of deployed.keys()) assert.ok(!local.has(name), `운영 전용 경보 ${name}이 로컬 rules.yaml에 있다`);
  const config = parse(localConfigMap().data['prometheus.yml']);
  assert.deepEqual(config.rule_files, ['/etc/prometheus/rules.yaml'], 'rule_files는 같은 ConfigMap의 rules.yaml 하나뿐이다');
});

const NOISE = 'namespace="peaket",pod="x-0"';

test('V-T55 ④ 로컬 rules.yaml을 꺼내 promtool check rules를 통과하고 합성 시계열에서 identity KMS_ERROR만 울린다(pay NO_KEY는 로컬에서 조용하다)', () => {
  // 임시 저장소: 실행기가 읽는 규칙 폴더에는 로컬 rules.yaml 내용 하나만 둔다(저장소 규칙은 빼서 로컬 판만 본다)
  const root = tempDir('local-alerts-');
  mkdirSync(join(root, 'deploy/local'), { recursive: true });
  cpSync(join(REPO, LOCAL_OBS), join(root, LOCAL_OBS));
  const obs = join(root, OBS);
  for (const d of ['alerts', 'test']) mkdirSync(join(obs, d), { recursive: true });
  rmSync(join(obs, 'rules'), { recursive: true, force: true });
  const extracted = `${OBS}/alerts/local-rules.yaml`;
  writeFileSync(
    join(root, extracted),
    stringify({ apiVersion: 'monitoring.coreos.com/v1', kind: 'PrometheusRule', metadata: { name: 'local-rules', namespace: 'observability' }, spec: { groups: localGroups() } }, { lineWidth: 0 }),
  );
  const series = (svc, label, reason, values) => ({ series: `inv_ref_missing_total{service="${svc}",label="${label}",reason="${reason}",${NOISE}}`, values });
  const spec = {
    rule_files: [extracted],
    evaluation_interval: '30s',
    tests: [
      {
        name: 'V-T55 ④ 로컬 경보 규칙은 identity KMS_ERROR 6분만 울리고 pay NO_KEY는 아무 경보도 없다',
        interval: '15s',
        input_series: [
          series('identity-svc', 'contact', 'KMS_ERROR', '0+1x60'),
          series('payment-svc', 'pay', 'NO_KEY', '0x4 0+1x60'),
          series('payment-svc', 'pay', 'KMS_ERROR', '0x64'),
        ],
        promql_expr_test: [
          { expr: 'ALERTS{alertname="inv_ref_missing_rising",alertstate="firing"}', eval_time: '4m', exp_samples: [] },
          {
            expr: 'ALERTS{alertname="inv_ref_missing_rising",alertstate="firing"}',
            eval_time: '6m',
            exp_samples: [{ labels: 'ALERTS{alertname="inv_ref_missing_rising",alertstate="firing",dependency="kms",kind="cause",service="identity-svc",severity="sev3"}', value: 1 }],
          },
          // 6분 시점의 firing 경보는 identity-svc 것 하나뿐이다(pay NO_KEY SEV2는 로컬에 없고 SEV3도 pay NO_KEY를 빼므로 payment-svc 경보가 없다)
          { expr: 'count(ALERTS{alertstate="firing"}) or vector(0)', eval_time: '6m', exp_samples: [{ labels: '{}', value: 1 }] },
          { expr: 'ALERTS{alertstate="firing",service="payment-svc"}', eval_time: '2m', exp_samples: [] },
          { expr: 'ALERTS{alertstate="firing",service="payment-svc"}', eval_time: '6m', exp_samples: [] },
          // pay NO_KEY가 계속 늘어 SEV3 5분 지속이 채워질 시간(8분)에도 payment-svc 경보가 없다: SEV2는 로컬에 없고 SEV3는 pay NO_KEY를 빼므로
          { expr: 'ALERTS{alertstate="firing",service="payment-svc"}', eval_time: '8m', exp_samples: [] },
        ],
      },
    ],
  };
  writeFileSync(join(obs, 'test', 'local-alerts.test.yaml'), stringify(spec, { lineWidth: 0 }));
  const run = (cmd) => {
    const r = spawnSync(process.execPath, [RUNNER, cmd, '--root', root], { encoding: 'utf8', cwd: REPO });
    return { status: r.status, out: `${r.stdout ?? ''}${r.stderr ?? ''}` };
  };
  const check = run('check');
  assert.equal(check.status, 0, `promtool check rules: ${check.out}`);
  const t = run('test');
  assert.equal(t.status, 0, `promtool test rules: ${t.out}`);
});

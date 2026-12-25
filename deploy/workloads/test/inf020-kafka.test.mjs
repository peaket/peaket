// INF-020-kafka-2026-12-16: 제어 토픽 소비 워크로드(identity-svc·payment-svc·ticket-svc·trust-svc·realtime-gw·admission-ctrl)의
// PEAKET_KAFKA_BROKERS·MSK IAM 인증/역할 env와 공용 차트 렌더를 정적으로 본다.
// 정본: docs/BUILD_ORDER.md INF-020 ①~③·⑥, docs/devops.md §9.4, docs/features/identity.md §3 '서비스에 잇기',
// docs/api/asyncapi.yaml control.settings·control.sessions-terminated, deploy/data/README.md, ADR-0333·ADR-0334.
// 실제 MSK·AWS 계정·클러스터는 쓰지 않는다. helm은 tools/local/tools.mjs의 고정 판을 쓴다.
// 실행(저장소 루트): node --test "deploy/workloads/test/*.test.mjs"
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, parseAllDocuments } from 'yaml';
import { ensureTool } from '../../../tools/local/tools.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const WORKLOADS = resolve(HERE, '..');
const REPO = resolve(WORKLOADS, '..', '..');
const CHART = join(REPO, 'deploy', 'charts', 'peaket-service');
const DATA = join(REPO, 'deploy', 'data', 'peaket-data.yaml');
const IAM_PLAN = join(REPO, 'infra', 'modules', 'msk-iam', 'iam-plan.json');
const helm = await ensureTool('helm');

const BROKERS_PLACEHOLDER = '<trade-control-msk-bootstrap-brokers>';
const ROLE_ARN_PLACEHOLDER = (name) => `arn:aws:iam::<ACCOUNT_ID>:role/peaket-msk-${name}`;
const SERVICES = [
  { name: 'identity-svc', namespace: 'core', readTopics: ['control.settings', 'control.sessions-terminated'], writeTopics: [], groups: ['identity-svc-<pod>.control.settings', 'identity-svc-<pod>.control.sessions-terminated'] },
  { name: 'payment-svc', namespace: 'purchase', readTopics: ['control.settings', 'control.sessions-terminated'], writeTopics: [], groups: ['payment-svc-<pod>.control.settings', 'payment-svc-<pod>.control.sessions-terminated'] },
  { name: 'ticket-svc', namespace: 'ticket', readTopics: ['control.settings', 'control.sessions-terminated'], writeTopics: [], groups: ['ticket-svc-<pod>.control.settings', 'ticket-svc-<pod>.control.sessions-terminated'] },
  { name: 'trust-svc', namespace: 'trust', readTopics: ['control.settings', 'telemetry.trust-candidates'], writeTopics: ['telemetry.behavior', 'telemetry.trust-verdicts'], groups: ['trust-svc-<pod>.control.settings', 'peaket.trust-svc.reassess.<env>'] },
  { name: 'realtime-gw', namespace: 'purchase', readTopics: ['control.settings'], writeTopics: [], groups: ['realtime-gw-<pod>.control.settings'] },
  // 자동 감축마다 행위자 SYSTEM의 명령 기록을 관제로 보낸다(ADR-0572)
  { name: 'admission-ctrl', namespace: 'queue', readTopics: ['control.settings'], writeTopics: ['ops.command-events'], groups: ['admission-ctrl-<pod>.control.settings'] },
];

function load(name) {
  const file = join(WORKLOADS, name, 'values.yaml');
  assert.ok(existsSync(file), `배포 단위 값이 없다: deploy/workloads/${name}/values.yaml`);
  return parse(readFileSync(file, 'utf8'));
}

/** env와 service.env를 합친 것(같은 이름이 둘에 있으면 실패) */
function envOf(v, label) {
  const top = v?.env ?? {};
  const svc = v?.service?.env ?? {};
  for (const k of Object.keys(top)) assert.ok(!(k in svc), `${label}: ${k}가 env와 service.env에 둘 다 있다`);
  return { ...top, ...svc };
}

/** 공용 차트로 local 꼴 렌더한다 */
function render(service) {
  const sets = [];
  if (service.name === 'identity-svc') sets.push('externalSecret.environment=local');
  const r = spawnSync(
    helm,
    [
      'template', service.name, CHART, '--namespace', service.namespace,
      '-f', join(WORKLOADS, service.name, 'values.yaml'),
      '--set', `image.repository=peaket/${service.name}`, '--set', 'image.tag=local', '--set', 'env.PEAKET_ENV=local',
      ...sets.flatMap((s) => ['--set', s]),
    ],
    { encoding: 'utf8' },
  );
  assert.equal(r.status, 0, `${service.name}: helm template 실패: ${r.stderr}`);
  return parseAllDocuments(r.stdout).map((d) => d.toJS()).filter(Boolean);
}

test('INF020-KAFKA ⑤ 여섯 워크로드 service.env에 Kafka 브로커·MSK IAM 인증·역할·리전 자리 표시자가 있고 실제 계정 ID가 없다', () => {
  const data = parse(readFileSync(DATA, 'utf8'));
  const byName = new Map((data?.mskIam?.workloads ?? []).map((w) => [w.name, w]));
  for (const service of SERVICES) {
    const v = load(service.name);
    const raw = readFileSync(join(WORKLOADS, service.name, 'values.yaml'), 'utf8');
    assert.equal(v.env?.PEAKET_KAFKA_BROKERS, undefined, `${service.name}: 최상위 env에 PEAKET_KAFKA_BROKERS를 두면 Outbox 릴레이에도 샌다`);
    const env = envOf(v, service.name);
    assert.equal(env.PEAKET_KAFKA_BROKERS, BROKERS_PLACEHOLDER, `${service.name} PEAKET_KAFKA_BROKERS 자리 표시자`);
    assert.equal(env.PEAKET_KAFKA_AUTH, 'msk-iam', `${service.name} PEAKET_KAFKA_AUTH`);
    const role = byName.get(service.name)?.mskRole?.name;
    assert.ok(role, `deploy/data/peaket-data.yaml에 ${service.name} MSK 역할이 없다`);
    assert.equal(env.PEAKET_KAFKA_MSK_ROLE_ARN, ROLE_ARN_PLACEHOLDER(service.name), `${service.name} PEAKET_KAFKA_MSK_ROLE_ARN`);
    assert.equal(env.PEAKET_KAFKA_MSK_ROLE_ARN, `arn:aws:iam::<ACCOUNT_ID>:role/${role}`, `${service.name} 역할 ARN이 데이터 원천의 mskRole.name과 다르다`);
    assert.equal(env.AWS_REGION, 'ap-northeast-2', `${service.name} AWS_REGION`);
    assert.doesNotMatch(raw, /arn:aws:iam::\d{12}:/, `${service.name}: 실제 12자리 AWS 계정 ID가 있다`);
    assert.doesNotMatch(raw, /PEAKET_KAFKA_BROKERS:\s*(?:[a-z0-9.-]+\.[a-z0-9.-]+:\d+)/i, `${service.name}: 실제 브로커 주소처럼 보이는 값을 지어냈다`);
  }
});

test('INF020-KAFKA ⑥ 공용 차트 렌더의 앱 컨테이너 env에 같은 Kafka 환경 값이 실리고 평문 인증이 아니다', () => {
  for (const service of SERVICES) {
    const objs = render(service);
    const dep = objs.find((o) => o.kind === 'Deployment' && o.metadata?.name === service.name);
    assert.ok(dep, `${service.name} Deployment가 없다`);
    const app = dep.spec.template.spec.containers.find((c) => c.name === 'app');
    assert.ok(app, `${service.name} app 컨테이너가 없다`);
    const env = Object.fromEntries((app.env ?? []).filter((e) => 'value' in e).map((e) => [e.name, e.value]));
    assert.equal(env.PEAKET_KAFKA_BROKERS, BROKERS_PLACEHOLDER, `${service.name} 렌더 PEAKET_KAFKA_BROKERS`);
    assert.equal(env.PEAKET_KAFKA_AUTH, 'msk-iam', `${service.name} 렌더 PEAKET_KAFKA_AUTH`);
    assert.notEqual(env.PEAKET_KAFKA_AUTH, 'plaintext', `${service.name} 렌더에 평문 인증이 있다`);
    assert.equal(env.PEAKET_KAFKA_MSK_ROLE_ARN, ROLE_ARN_PLACEHOLDER(service.name), `${service.name} 렌더 PEAKET_KAFKA_MSK_ROLE_ARN`);
    assert.equal(env.AWS_REGION, 'ap-northeast-2', `${service.name} 렌더 AWS_REGION`);
    if (service.name === 'identity-svc') {
      const relay = objs.find((o) => o.kind === 'Deployment' && o.metadata?.name === 'identity-svc-outbox-relay');
      assert.ok(relay, 'identity-svc-outbox-relay Deployment가 없다');
      const relayEnv = Object.fromEntries((relay.spec.template.spec.containers[0].env ?? []).filter((e) => 'value' in e).map((e) => [e.name, e.value]));
      assert.equal(relayEnv.PEAKET_KAFKA_BROKERS, undefined, 'identity 릴레이 env에 PEAKET_KAFKA_BROKERS가 새어 나갔다');
      // 인증은 릴레이 자기 역할로 받는다. 서비스 역할이 새어 나가면 안 된다(ADR-0560)
      assert.equal(relayEnv.PEAKET_KAFKA_AUTH, 'msk-iam');
      assert.equal(relayEnv.PEAKET_KAFKA_MSK_ROLE_ARN, 'arn:aws:iam::<ACCOUNT_ID>:role/peaket-msk-identity-svc-outbox-relay');
    }
  }
});

test('INF020-KAFKA ⑦ 데이터 원천·생성 msk-iam.yaml·infra iam-plan의 여섯 워크로드 권한이 서로 맞고 검사기가 통과한다', () => {
  const data = parse(readFileSync(DATA, 'utf8'));
  const generated = parse(readFileSync(join(REPO, 'deploy', 'data', 'generated', 'msk-iam.yaml'), 'utf8'));
  const plan = JSON.parse(readFileSync(IAM_PLAN, 'utf8'));
  const specBy = new Map(data.mskIam.workloads.map((w) => [w.name, w]));
  const genBy = new Map(generated.workloads.map((w) => [w.name, w]));
  const planBy = new Map(plan.workloads.map((w) => [w.name, w]));
  for (const service of SERVICES) {
    const spec = specBy.get(service.name);
    const gen = genBy.get(service.name);
    const planned = planBy.get(service.name);
    assert.ok(spec && gen && planned, `${service.name}이 데이터 원천·생성물·IAM 계획 가운데 빠졌다`);
    assert.deepEqual(gen, spec, `${service.name}: 생성 msk-iam.yaml이 원천과 다르다`);
    assert.equal(planned.podIdentityRole, spec.podIdentityRole.name, `${service.name} Pod Identity 역할 이름`);
    assert.equal(planned.mskRole, spec.mskRole.name, `${service.name} MSK 역할 이름`);
    assert.equal(planned.sessionName.replace('{env}', '<env>'), spec.sessionName, `${service.name} 세션 이름`);
    assert.equal(planned.trust.principal, `pod-identity:${spec.podIdentityRole.name}`, `${service.name} 신뢰 주체`);
    const entries = Object.values(planned.clusters ?? {}).flat();
    const topics = new Set(entries.map((e) => e.topic));
    const groups = new Set(entries.map((e) => e.group));
    for (const topic of [...spec.readTopics, ...spec.writeTopics]) assert.ok(topics.has(topic), `${service.name}: IAM 계획에 토픽 ${topic}이 없다`);
    for (const group of spec.consumerGroups) assert.ok(groups.has(group), `${service.name}: IAM 계획에 그룹 ${group}이 없다`);
    assert.deepEqual([...spec.readTopics].sort(), [...service.readTopics].sort(), `${service.name}: 읽기 토픽`);
    assert.deepEqual([...spec.writeTopics].sort(), [...service.writeTopics].sort(), `${service.name}: 쓰기 토픽`);
    assert.deepEqual([...spec.consumerGroups].sort(), [...service.groups].sort(), `${service.name}: 소비자 그룹`);
  }
  for (const [script, args] of [
    ['tools/ci/data-platform.mjs', ['check']],
    ['tools/ci/platform-security.mjs', ['all']],
  ]) {
    const r = spawnSync(process.execPath, [join(REPO, script), ...args], { cwd: REPO, encoding: 'utf8' });
    assert.equal(r.status, 0, `${script} ${args.join(' ')} 실패:\n${r.stdout}\n${r.stderr}`);
  }
});

test('PS-01 ⑦ core-svc는 trade.settlements를 읽을 권한이 있고 쓸 권한은 없다(ADR-0517 결정 1). 원천·생성물·infra 계획이 같다', () => {
  const find = (doc) => doc.workloads.find((w) => w.name === 'core-svc');
  const spec = find(parse(readFileSync(DATA, 'utf8')).mskIam);
  assert.ok(spec.readTopics.includes('trade.settlements'), `읽기 토픽: ${spec.readTopics.join(', ')}`);
  assert.deepEqual(spec.writeTopics, []);
  assert.ok(spec.mskRole.permissions.some((p) => p.actions.includes('kafka-cluster:ReadData') && p.resources.includes('topic:trade.settlements')), '역할의 권한에 토픽이 없다');
  assert.deepEqual(find(parse(readFileSync(join(REPO, 'deploy', 'data', 'generated', 'msk-iam.yaml'), 'utf8'))), spec);
  const planned = Object.values(find(JSON.parse(readFileSync(IAM_PLAN, 'utf8'))).clusters ?? {}).flat();
  assert.ok(planned.some((e) => e.topic === 'trade.settlements'), 'IAM 계획에 토픽이 없다');
});

test('D-T30 ⑨ 봇 표본 적재(ops-svc-bot-sample)는 텔레메트리 주소와 자기 MSK 역할을 받고, 코드가 요구하는 값이 배포 값이나 머리 주석에 모두 있다', () => {
  const name = 'ops-svc-bot-sample';
  const raw = readFileSync(join(WORKLOADS, name, 'values.yaml'), 'utf8');
  const objs = render({ name, namespace: 'ops' });
  const app = objs.find((o) => o.kind === 'Deployment').spec.template.spec.containers.find((c) => c.name === 'app');
  const env = Object.fromEntries((app.env ?? []).filter((e) => 'value' in e).map((e) => [e.name, e.value]));
  assert.equal(env.PEAKET_TELEMETRY_KAFKA_BROKERS, '<telemetry-msk-bootstrap-brokers>');
  assert.equal(env.PEAKET_KAFKA_BROKERS, undefined, '거래·제어 클러스터에 붙지 않는다');
  assert.equal(env.PEAKET_KAFKA_AUTH, 'msk-iam');
  const role = parse(readFileSync(DATA, 'utf8')).mskIam.workloads.find((w) => w.name === name).mskRole.name;
  assert.equal(env.PEAKET_KAFKA_MSK_ROLE_ARN, `arn:aws:iam::<ACCOUNT_ID>:role/${role}`);
  assert.equal(env.AWS_REGION, 'ap-northeast-2');
  // 비밀 값은 Secret 이름만 가리킨다
  assert.equal(env.PEAKET_BOT_SAMPLE_CLICKHOUSE_PASSWORD, undefined);
  assert.deepEqual(app.envFrom, [{ secretRef: { name: 'ops-svc-secrets' } }]);
  const code = readFileSync(join(REPO, 'services/ops-svc/src/bot-sample-ingest.ts'), 'utf8');
  const need = [...(/const missing = \[([^\]]+)\]/.exec(code)?.[1] ?? '').matchAll(/'(\w+)'/g)].map((m) => m[1]);
  assert.ok(need.length >= 3);
  for (const key of [...need, 'PEAKET_SCHEMA_REGISTRY_URL', 'PEAKET_BOT_SAMPLE_CLICKHOUSE_PASSWORD']) assert.ok(raw.includes(key), `${key}를 어디서 받는지 값 파일에 없다`);
});

test('D-T30 ⑫ 배포 단위가 붙는 Kafka 클러스터마다 주소 자리가 배포 값이나 start-env.yaml에 있다(ADR-0249)', () => {
  const NAMES = { 'trade-control': 'PEAKET_KAFKA_BROKERS', telemetry: 'PEAKET_TELEMETRY_KAFKA_BROKERS' };
  const listed = parse(readFileSync(join(WORKLOADS, 'start-env.yaml'), 'utf8')).services;
  const missing = [];
  let seen = 0;
  for (const w of parse(readFileSync(DATA, 'utf8')).mskIam.workloads) {
    if (!existsSync(join(WORKLOADS, w.name, 'values.yaml'))) continue; // 릴레이와 아직 배포 값이 없는 스트림 작업자
    const env = envOf(load(w.name), w.name);
    const raw = readFileSync(join(WORKLOADS, w.name, 'values.yaml'), 'utf8');
    for (const c of new Set(w.mskRole.permissions.flatMap((p) => p.resources).filter((x) => x.startsWith('cluster:')).map((x) => x.slice(8)))) {
      seen += 1;
      // rt-pulse는 값 파일 머리 주석에 환경 값이 넣을 이름을 적는다(rt-pulse.test.mjs가 본다)
      if (!(NAMES[c] in env) && !listed[w.name]?.environment?.[NAMES[c]] && !(w.name === 'rt-pulse' && raw.includes(NAMES[c]))) missing.push(`${w.name} ${NAMES[c]}`);
      if (NAMES[c] in env) assert.equal(env.PEAKET_KAFKA_MSK_ROLE_ARN, ROLE_ARN_PLACEHOLDER(w.name), w.name);
    }
  }
  assert.ok(seen >= 12, `살펴본 연결 ${seen}`);
  assert.deepEqual(missing, []);
});

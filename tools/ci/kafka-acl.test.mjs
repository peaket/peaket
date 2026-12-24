// 서비스 코드의 Kafka 소비자·생산자와 권한 선언의 대조(FIX-kafka-acl-2026-12-24, D-T30, docs/devops.md §9.4 'MSK IAM 클라이언트').
// 실행: node --test tools/ci/kafka-acl.test.mjs
import assert from 'node:assert/strict';
import { cpSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { clusterProblems, compareAcl, infraFiles, kafkaUsage, KNOWN_UNUSED, loadWorkloads, ROOT, SERVICES, unlistedServices } from './kafka-acl.mjs';
import { tempDir } from './git-fixture.mjs';

const { usage, problems } = kafkaUsage();
const clone = (x) => JSON.parse(JSON.stringify(x));

test('D-T30 ⑥ [ASVS v5.0.0-13.2.2] 코드가 읽고 쓰는 토픽과 소비자 그룹이 모두 MSK 권한 선언에 있고, 쓰지 않는 권한은 까닭을 적은 것뿐이다', () => {
  assert.deepEqual(problems, [], '원본에서 뽑지 못한 토픽이 있다');
  assert.deepEqual(unlistedServices(), [], 'Kafka를 쓰는데 견주지 않는 서비스가 있다');
  const { missing, unused } = compareAcl(usage, loadWorkloads());
  assert.deepEqual(missing, [], '운영에서 권한 거부로 멈출 소비자·생산자가 있다');
  assert.deepEqual(unused, Object.keys(KNOWN_UNUSED).sort());
});

test('D-T30 ⑥ 뽑은 값이 비어 있지 않다: 소비자가 둘인 서비스, 릴레이, 방송형 소비, 직접 보내기를 가린다', () => {
  assert.ok(SERVICES.length >= 15);
  const core = usage.get('core-svc');
  for (const t of ['identity.accounts-merged', 'identity.login-methods-changed', 'identity.new-device-logins', 'trade.seats', 'control.sessions-terminated']) assert.ok(core.reads.includes(t), t);
  assert.deepEqual(core.writes, [], '파드는 Outbox에만 적는다');
  assert.ok(core.groups.includes('peaket.core-svc-notify.<env>'));
  assert.deepEqual(usage.get('core-svc-outbox-relay').writes, ['audit.data-accessed', 'audit.data-erased', 'support.cases-requested']);
  assert.deepEqual(usage.get('realtime-gw').reads, ['control.settings'], 'sessions: false면 종료 세션을 읽지 않는다');
  assert.deepEqual(usage.get('purchase-svc').writes, ['telemetry.behavior', 'telemetry.purchase']);
  assert.deepEqual(usage.get('ops-svc-bot-sample').groups, ['peaket.ops-svc-bot-sample.<env>']);
});

test('D-T30 ⑥ 권한에서 토픽·그룹·동작·배포 단위를 하나씩 빼면 그 이름을 알린다', () => {
  const real = loadWorkloads();
  const broken = (fn) => {
    const w = clone(real);
    fn(new Map(w.map((x) => [x.name, x])), w);
    return compareAcl(usage, w).missing;
  };
  assert.deepEqual(
    broken((m) => (m.get('core-svc').readTopics = m.get('core-svc').readTopics.filter((t) => !['identity.accounts-merged', 'identity.login-methods-changed', 'trade.seats'].includes(t)))),
    ['core-svc 읽기 identity.accounts-merged', 'core-svc 읽기 identity.login-methods-changed', 'core-svc 읽기 trade.seats'],
  );
  assert.deepEqual(broken((m) => (m.get('ops-svc').consumerGroups = m.get('ops-svc').consumerGroups.filter((g) => g !== 'peaket.ops-svc.<env>'))), ['ops-svc 그룹 peaket.ops-svc.<env>']);
  assert.deepEqual(broken((m) => m.get('ops-rt').mskRole.permissions.forEach((p) => (p.actions = p.actions.filter((a) => a !== 'kafka-cluster:AlterGroup')))), ['ops-rt 그룹 peaket.ops-rt.<env> 동작']);
  assert.deepEqual(broken((m) => m.get('ticket-svc-outbox-relay').mskRole.permissions.forEach((p) => (p.actions = p.actions.filter((a) => a !== 'kafka-cluster:WriteData')))), ['ticket-svc-outbox-relay 쓰기 audit.data-erased 동작', 'ticket-svc-outbox-relay 쓰기 trade.tickets 동작']);
  assert.deepEqual(broken((_m, w) => w.splice(w.findIndex((x) => x.name === 'ops-svc-bot-sample'), 1)), ['ops-svc-bot-sample 배포 단위']);
});

test('D-T30 ⑦ 모든 소비자·생산자가 토픽이 있는 클러스터에 붙는다(asyncapi servers, 텔레메트리는 PEAKET_TELEMETRY_KAFKA_BROKERS)', () => {
  assert.deepEqual(clusterProblems(), []);
});

test('D-T30 ⑦ 소비자나 생산자를 다른 클러스터에 붙이면 그 자리와 토픽을 알린다', () => {
  const broken = (service, file, from, to) => {
    const dir = tempDir('kafka-cluster-');
    cpSync(join(ROOT, 'services', service, 'src'), join(dir, 'services', service, 'src'), { recursive: true });
    cpSync(join(ROOT, 'docs/api/asyncapi.yaml'), join(dir, 'docs/api/asyncapi.yaml'));
    const path = join(dir, 'services', service, file);
    const text = readFileSync(path, 'utf8');
    assert.ok(text.includes(from), `${file}에 ${from}이 없다`);
    writeFileSync(path, text.replace(from, to));
    return clusterProblems(dir, [service]);
  };
  // 환경 값 이름을 바꿔 쓰면 이름이 맞아도 잡는다
  assert.match(broken('inv-ingest', 'src/main.ts', 'telemetryBrokers: list(env.PEAKET_TELEMETRY_KAFKA_BROKERS)', 'telemetryBrokers: list(env.PEAKET_KAFKA_BROKERS)').join('\n'), /telemetry\.queue은 telemetry 토픽인데 trade-control에 붙는다/);
  assert.match(broken('queue-svc', 'src/queue-aggregate-wiring.ts', 'telemetryKafkaFromEnv(serviceName, env)', 'kafkaConsumersFromEnv(env)').join('\n'), /queue-svc 생산자: telemetry 토픽을 쓰는데 그 클러스터에 붙는 생산자가 없다/);
  assert.match(broken('trust-svc', 'src/main.ts', 'brokers: telemetryKafka.brokers,', 'brokers: list(env.PEAKET_KAFKA_BROKERS),').join('\n'), /telemetry\.trust-candidates은 telemetry 토픽인데 trade-control에 붙는다/);
  // 거슬러 올라가지 못하면 조용히 넘기지 않는다
  assert.match(broken('rt-pulse', 'src/main.ts', 'env.PEAKET_TELEMETRY_KAFKA_BROKERS!', 'env.OTHER!').join('\n'), /붙는 클러스터를 모른다/);
});

test('D-T30 ⑥ infra/modules/msk-iam의 세 파일은 권한 원천에서 만든 것과 같고, 이름 자리에 와일드카드가 없다', () => {
  for (const [name, text] of Object.entries(infraFiles())) {
    assert.equal(readFileSync(join(ROOT, 'infra', 'modules', 'msk-iam', name), 'utf8').replaceAll('\r\n', '\n'), text, `${name}: node tools/ci/kafka-acl.mjs --write로 다시 만든다`);
  }
  const main = infraFiles()['main.tf'];
  const names = [...main.matchAll(/:(?:topic|group)\/(?:trade-control|telemetry)\/\*\/([^"]+)"/g)].map((m) => m[1]);
  assert.ok(names.length > 60, `자원 ${names.length}개`);
  assert.deepEqual(names.filter((n) => n.includes('*')), []);
  assert.doesNotMatch(main, /"kafka-cluster:\*"/);
});

test('D-T30 ⑧ 그룹 이름의 환경 자리는 모듈의 environment 값이 채우고, 남은 자리 표시자가 있으면 계획이 멈춘다', () => {
  const main = infraFiles()['main.tf'];
  assert.deepEqual(main.match(/arn:aws:kafka:[^"]*<env>[^"]*/g), null, '환경 이름 자리가 글자 그대로 남으면 그 그룹의 권한이 어느 환경에서도 맞지 않는다');
  assert.match(main, /:group\/trade-control\/\*\/peaket\.core-svc\.\$\{var\.environment\}"/);
  // 파드 이름 자리는 아직 정하지 않았다(소유자 결정). 정하기 전에 배포하면 terraform plan이 여기서 멈춘다
  assert.match(main, /precondition \{\s+condition\s+= length\(local\.placeholders\) == 0/);
  const variables = readFileSync(join(ROOT, 'infra/modules/msk-iam/variables.tf'), 'utf8');
  const block = /variable "environment" \{[\s\S]*?\n\}/.exec(variables)?.[0] ?? '';
  assert.doesNotMatch(block, /default/, '기본값이 있으면 스테이징이 환경 이름을 빠뜨려도 운영 이름으로 만들어진다');
  assert.match(block, /contains\(\["staging", "demo", "prod"\], var\.environment\)/);
});

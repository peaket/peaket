// 서비스 코드의 Kafka 소비자·생산자와 권한 선언의 대조(FIX-kafka-acl-2026-12-24, D-T30, docs/devops.md §9.4 'MSK IAM 클라이언트').
// 실행: node --test tools/ci/kafka-acl.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { compareAcl, infraFiles, kafkaUsage, KNOWN_UNUSED, loadWorkloads, ROOT, SERVICES, unlistedServices } from './kafka-acl.mjs';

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
  assert.deepEqual(usage.get('core-svc-outbox-relay').writes, ['audit.data-accessed', 'support.cases-requested']);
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
  assert.deepEqual(broken((m) => m.get('ticket-svc-outbox-relay').mskRole.permissions.forEach((p) => (p.actions = p.actions.filter((a) => a !== 'kafka-cluster:WriteData')))), ['ticket-svc-outbox-relay 쓰기 trade.tickets 동작']);
  assert.deepEqual(broken((_m, w) => w.splice(w.findIndex((x) => x.name === 'ops-svc-bot-sample'), 1)), ['ops-svc-bot-sample 배포 단위']);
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

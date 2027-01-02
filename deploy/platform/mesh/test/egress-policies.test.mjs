// 나가는 통신의 허용 목록(ADR-0731, RX-05, 생성기 tools/ci/egress-policies.mjs). 생성 파일을 정책 판정기에 넣어 '닿는다·막힌다'로 본다.
// 실행(저장소 뿌리): node --test deploy/platform/mesh/test/egress-policies.test.mjs
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { BlockList } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse, parseAllDocuments } from 'yaml';
import { EGRESS_FILE, EGRESS_SOURCE, generateEgress } from '../../../../tools/ci/egress-policies.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const policies = parseAllDocuments(readFileSync(join(REPO, EGRESS_FILE), 'utf8')).map((d) => d.toJS()).filter(Boolean);
const policyOf = (name) => policies.find((p) => p.metadata.name === `${name}-egress`);

function inRange(address, cidr) {
  const family = address.includes(':') ? 'ipv6' : 'ipv4';
  const [base, bits] = cidr.split('/');
  if (base.includes(':') !== (family === 'ipv6')) return false;
  const list = new BlockList();
  list.addSubnet(base, Number(bits), family);
  return list.check(address, family);
}
const hasLabels = (labels, selector) => Object.entries(selector?.matchLabels ?? {}).every(([k, v]) => labels[k] === v);

/** 그 정책이 고른 파드가 to에 닿는가. to는 { address } 또는 { namespace, labels }다 */
function reaches(name, to, port) {
  return policyOf(name).spec.egress.some(
    (rule) =>
      rule.ports.some((p) => p.protocol === 'TCP' && p.port === port) &&
      rule.to.some((peer) => {
        if (peer.ipBlock) return to.address !== undefined && inRange(to.address, peer.ipBlock.cidr) && !(peer.ipBlock.except ?? []).some((e) => inRange(to.address, e));
        return to.namespace === peer.namespaceSelector.matchLabels['kubernetes.io/metadata.name'] && hasLabels(to.labels ?? {}, peer.podSelector);
      }),
  );
}
const pod = (namespace, name, component = 'service') => ({ namespace, labels: { 'app.kubernetes.io/name': name, 'app.kubernetes.io/component': component } });
const INTERNET = { address: '203.0.114.10' };
const METADATA = { address: '169.254.169.254' };
const DATABASE = { address: '10.20.3.4' };

test('RX-05 ① 배포 단위와 릴레이 파드마다 나가는 정책이 하나 있고, 정책은 그 파드를 고르며 Egress만 다룬다', () => {
  const units = readdirSync(join(REPO, 'deploy', 'workloads'), { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== 'test').map((d) => d.name);
  const expected = units.flatMap((u) => {
    const v = parse(readFileSync(join(REPO, 'deploy', 'workloads', u, 'values.yaml'), 'utf8'));
    return [[`${u}-egress`, v.namespace, 'service'], ...(v.outboxRelay?.enabled ? [[`${u}-outbox-relay-egress`, v.namespace, 'outbox-relay']] : [])];
  });
  assert.deepEqual(policies.map((p) => [p.metadata.name, p.metadata.namespace, p.spec.podSelector.matchLabels['app.kubernetes.io/component']]).sort(), expected.sort());
  for (const p of policies) assert.deepEqual(p.spec.policyTypes, ['Egress'], p.metadata.name);
});

test('RX-05 ② 규칙마다 가는 곳과 포트가 있다(비면 모두 허용이다)', () => {
  for (const p of policies) {
    for (const rule of p.spec.egress) {
      assert.ok(rule.to.length > 0 && rule.ports.length > 0, p.metadata.name);
      for (const peer of rule.to) assert.ok(peer.ipBlock || peer.namespaceSelector?.matchLabels, `${p.metadata.name}: ${JSON.stringify(peer)}`);
    }
  }
});

test('RX-05 ③ 바깥 인터넷은 바깥 제공자를 부르는 배포 단위만 443으로 나가고, 메타데이터 주소는 어디서도 닿지 않는다 [ASVS v5.0.0-13.2.4]', () => {
  const services = policies.map((p) => p.metadata.name.replace(/-egress$/, ''));
  const outside = services.filter((s) => reaches(s, INTERNET, 443));
  assert.deepEqual(outside, [
    'admission-ctrl', 'alert-issue-relay', 'core-notify-sender', 'core-svc', 'core-svc-outbox-relay', 'core-webhook-dispatcher', 'identity-svc', 'identity-svc-outbox-relay',
    'ops-svc', 'ops-svc-outbox-relay', 'payment-svc', 'payment-svc-outbox-relay', 'telemetry-ingest', 'trust-svc', 'web',
  ]);
  for (const s of services) {
    assert.equal(reaches(s, INTERNET, 80), false, `${s}: 공인 80`);
    for (const port of [80, 443]) assert.equal(reaches(s, METADATA, port), false, `${s}: 메타데이터 ${port}`);
  }
});

test('RX-05 ④ 파트너가 적은 주소로 보내는 파드는 다른 서비스와 Redis에 닿지 못하고, 자기 원장과 Kafka에는 닿는다 [ASVS v5.0.0-13.2.4]', () => {
  const from = 'core-webhook-dispatcher';
  for (const [ns, name] of [['core', 'core-svc'], ['core', 'identity-svc'], ['purchase', 'payment-svc']]) assert.equal(reaches(from, pod(ns, name), 8080), false, name);
  assert.equal(reaches(from, DATABASE, 6379), false);
  assert.equal(reaches(from, DATABASE, 6432), true);
  assert.equal(reaches(from, DATABASE, 9098), true);
});

test('RX-05 ⑤ 서비스끼리는 port-allow.yaml에 부르는 쪽으로 적힌 곳에만 그 포트로 닿고, 릴레이는 서비스와 따로 센다', () => {
  assert.equal(reaches('purchase-svc', pod('purchase', 'payment-svc'), 50051), true);
  assert.equal(reaches('purchase-svc', pod('purchase', 'payment-svc'), 50061), false, '제어 포트');
  assert.equal(reaches('purchase-svc', pod('trust', 'trust-svc'), 50051), false);
  assert.equal(reaches('ops-svc', pod('purchase', 'payment-svc'), 50061), true);
  assert.equal(reaches('identity-svc', pod('core', 'core-svc'), 8080), true);
  assert.equal(reaches('identity-svc-outbox-relay', pod('core', 'core-svc'), 8080), false);
});

test('RX-05 ⑥ 부르는 서비스의 네임스페이스에는 메시 포트 15008도 열리고, 부르지 않는 곳에는 열리지 않는다', () => {
  assert.equal(reaches('identity-svc', pod('trust', 'trust-svc'), 15008), true);
  assert.equal(reaches('realtime-gw', pod('trust', 'trust-svc'), 15008), false);
});

test('RX-05 ⑦ 화면 파일만 내주는 앱은 이름 풀이 말고는 나가지 못한다', () => {
  for (const app of ['console-host', 'scanner', 'queue-room', 'partner']) {
    assert.equal(policyOf(app).spec.egress.length, 1, app);
    assert.ok(policyOf(app).spec.egress[0].ports.every((p) => p.port === 53), app);
  }
});

const roots = [];
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));
/** 원천만 옮긴 임시 저장소에서 egress-allow.yaml을 바꿔 생성기를 돌린다 */
function problemsWith(change) {
  const root = mkdtempSync(join(tmpdir(), 'egress-'));
  roots.push(root);
  for (const dir of ['deploy/workloads', 'deploy/platform/mesh', 'deploy/charts/peaket-service/templates']) {
    mkdirSync(join(root, dirname(dir)), { recursive: true });
    cpSync(join(REPO, dir), join(root, dir), { recursive: true });
  }
  writeFileSync(join(root, EGRESS_SOURCE), change(readFileSync(join(root, EGRESS_SOURCE), 'utf8')));
  return generateEgress(root).problems;
}

test('RX-05 ⑧ 배포 값이 받는 저장소가 허용 목록에 없거나, 배포 단위가 목록에 없으면 생성기가 막는다', () => {
  assert.deepEqual(problemsWith((s) => s), []);
  assert.match(problemsWith((s) => s.replace('  realtime-gw: [telemetry, redis, ', '  realtime-gw: [telemetry, ')).join('\n'), /realtime-gw: PEAKET_SEAT_REDIS_\w+를 받는데 redis가/);
  assert.match(problemsWith((s) => s.replace(/^ {2}scanner: .*$/m, '')).join('\n'), /^scanner: /);
  assert.match(problemsWith((s) => s.replace('  rt-pulse: [telemetry,', '  rt-pulse: [telemtry,')).join('\n'), /destinations에 telemtry가 없다/);
});

test('RX-05 ⑨ 생성 파일이 원천으로 다시 만든 것과 같다', () => {
  assert.equal(readFileSync(join(REPO, EGRESS_FILE), 'utf8'), generateEgress(REPO).text);
});

// F-02-8(OPS-300) kind 무대의 순수 객체·helm 인자·시드 명령 시험.
// 클러스터를 부르지 않는다. cluster.mjs f028이 쓰는 입력이 계획 §4.4와 같은지, 두 번 만들어도 같고 입력을 바꾸지 않는지만 본다.
// 정본: 계획 docs/review/plans/F-02-8.md §4.4(네임스페이스 f028·Valkey 8.1·Secret admission-ctrl-secrets·공용 차트 릴리스 f028-admission-ctrl),
// docs/features/queue-admission.md §5(Q-T33 batch_done 모양)·ADR-0182(Lease 15초·5초·10초),
// services/admission-ctrl/test-int/leader-store.int.test.ts의 Q-T33·TICK_LUA(로비 표시 `1:40:1`, 게시 `pub:lobby` 뒤 8초).
// 구현 계약(이 시험이 정한다): tools/local/f028-objects.mjs가 F028·f028Objects()·f028HelmArgs(repo)·f028Seed({eventId,nowMs})를 낸다.
// 실행(저장소 뿌리): node --test tools/local/f028-objects.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..');
const { F028, f028Objects, f028HelmArgs, f028Seed } = await import('./f028-objects.mjs');

const CONTROL_PORT = 50061;
const APP_PORT = 8080;
const MANAGEMENT_PORT = 9464;
const DAY_MS = 86_400_000;

test('F028 ⑤ 무대 값: 클러스터 lane-obs-f028·포트 18741·kubeconfig·네임스페이스 f028·릴리스 f028-admission-ctrl·합성 회차 f028-swap', () => {
  assert.equal(F028.cluster, 'lane-obs-f028');
  assert.equal(F028.gatewayBasePort, 18741);
  assert.equal(F028.kubeconfig, '.cache/peaket-tools/kubeconfig-lane-obs-f028');
  assert.equal(F028.namespace, 'f028');
  assert.equal(F028.release, 'f028-admission-ctrl');
  assert.equal(F028.eventId, 'f028-swap');
  assert.equal(F028.controlPort, CONTROL_PORT);
  assert.equal(F028.appPort, APP_PORT);
  assert.equal(F028.managementPort, MANAGEMENT_PORT);
  assert.equal(F028.imageRepository, 'peaket/admission-ctrl');
  assert.equal(F028.imageTag, 'local');
  assert.equal(F028.image, `${F028.imageRepository}:${F028.imageTag}`);
  assert.equal(F028.valkeyImage, 'valkey/valkey:8.1-alpine');
  assert.equal(F028.chart, 'deploy/charts/peaket-service');
  assert.equal(F028.workloadValues, 'deploy/workloads/admission-ctrl/values.yaml');
  assert.equal(F028.valuesFile, 'deploy/envs/local/f028-admission-ctrl.yaml');
  assert.equal(F028.dockerfile, 'services/admission-ctrl/Dockerfile');
});

test('F028 ⑤ 객체: 네임스페이스 f028·Valkey 8.1 Service/Deployment·Secret admission-ctrl-secrets(대기열 Redis 주소)', () => {
  const objs = f028Objects();
  assert.ok(Array.isArray(objs));
  const find = (kind, name) => objs.find((o) => o.kind === kind && o.metadata?.name === name);
  const ns = find('Namespace', 'f028');
  assert.ok(ns, 'Namespace f028이 없다');
  assert.equal(ns.metadata.namespace, undefined, 'Namespace에는 namespace를 적지 않는다');

  const svc = find('Service', 'valkey');
  assert.ok(svc, 'Service valkey가 없다');
  assert.equal(svc.metadata.namespace, 'f028');
  assert.deepEqual(svc.spec.ports, [{ name: 'redis', port: 6379, targetPort: 6379 }], 'Valkey Service 포트');

  const dep = find('Deployment', 'valkey');
  assert.ok(dep, 'Deployment valkey가 없다');
  assert.equal(dep.metadata.namespace, 'f028');
  assert.equal(dep.spec.replicas, 1, 'Valkey 복제 1');
  const container = dep.spec.template.spec.containers[0];
  assert.equal(container.image, F028.valkeyImage, 'Valkey 이미지(8.1)');
  assert.ok((container.ports ?? []).some((p) => Number(p.containerPort) === 6379 || Number(p.port) === 6379), 'Valkey 6379 포트');
  assert.deepEqual(dep.spec.selector.matchLabels, dep.spec.template.metadata.labels, 'Valkey selector와 파드 라벨이 다르다');
  assert.deepEqual(svc.spec.selector, dep.spec.selector.matchLabels, 'Valkey Service selector가 파드 라벨과 다르다');

  const secret = find('Secret', 'admission-ctrl-secrets');
  assert.ok(secret, 'Secret admission-ctrl-secrets가 없다');
  assert.equal(secret.metadata.namespace, 'f028');
  const url = secret.stringData?.PEAKET_QUEUE_REDIS_URL;
  assert.equal(typeof url, 'string', 'Secret에 PEAKET_QUEUE_REDIS_URL이 없다');
  const u = new URL(url);
  assert.equal(u.protocol, 'redis:');
  assert.equal(u.hostname, 'valkey.f028.svc.cluster.local', '대기열 Redis 주소는 Valkey Service 이름이다');
  assert.equal(u.port, '6379');
  assert.equal(u.pathname + u.search, '', '주소에 DB·쿼리를 붙이지 않는다');
});

test('F028 ⑤ 객체는 순수하다: 두 번 만들어도 같고, 결과를 고쳐도 다음 호출에 남지 않는다', () => {
  const a = f028Objects();
  const b = f028Objects();
  assert.deepEqual(a, b, '두 번 만든 객체가 다르다');
  assert.notStrictEqual(a, b, '같은 배열을 돌려준다');
  assert.notStrictEqual(a[0], b[0], '같은 객체를 돌려준다');
  a[0].metadata.name = '바뀜';
  a[1].spec.ports[0].port = 1;
  assert.equal(f028Objects()[0].metadata.name, 'f028', '앞 호출의 수정이 다음 호출에 남았다');
  assert.equal(f028Objects()[1].spec.ports[0].port, 6379, '앞 호출의 수정이 다음 호출에 남았다');
});

test('F028 ⑤ helm 인자: 공용 차트·admission-ctrl 값·f028-local 값·릴리스 f028-admission-ctrl로 upgrade --install 한다', () => {
  const args = f028HelmArgs(REPO);
  assert.deepEqual(args, [
    'upgrade', '--install', 'f028-admission-ctrl',
    join(REPO, 'deploy', 'charts', 'peaket-service'),
    '--namespace', 'f028',
    '-f', join(REPO, 'deploy', 'workloads', 'admission-ctrl', 'values.yaml'),
    '-f', join(REPO, 'deploy', 'envs', 'local', 'f028-admission-ctrl.yaml'),
    '--wait', '--timeout', '300s',
  ]);
});

test('F028 ⑤ 값 파일: 이름 admission-ctrl·local 태그·PEAKET_ENV local·Prometheus 주소 빔·복제 3·노드 선택자 비움', () => {
  const file = join(REPO, F028.valuesFile);
  assert.ok(existsSync(file), `값 파일이 없다: ${F028.valuesFile}`);
  const v = parse(readFileSync(file, 'utf8'));
  assert.equal(v.name, 'admission-ctrl');
  assert.deepEqual(v.image, { repository: 'peaket/admission-ctrl', tag: 'local', pullPolicy: 'Never' }, 'local 이미지');
  assert.equal(v.env?.PEAKET_ENV, 'local', 'PEAKET_ENV');
  assert.equal(v.service?.env?.PEAKET_PROMETHEUS_URL, '', 'PEAKET_PROMETHEUS_URL은 빈 값(자동 제어 입력 꺼짐)');
  assert.equal(v.service?.replicas, 3, '복제 3');
  // Helm은 maps를 합치므로 빈 map({})은 배포 단위의 nodeSelector를 지우지 못한다. null이어야 지운다
  assert.equal(v.service?.nodeSelector, null, '노드 선택자는 null로 비운다');
  assert.ok(existsSync(join(REPO, F028.workloadValues)), `배포 단위 값이 없다: ${F028.workloadValues}`);
  assert.ok(existsSync(join(REPO, F028.chart, 'Chart.yaml')), `차트가 없다: ${F028.chart}`);
});

test('F028 ⑤ Dockerfile: admission-ctrl 독립 이미지가 8080·9464·50061을 열고 packages/shuffle을 담는다', () => {
  const file = join(REPO, F028.dockerfile);
  assert.ok(existsSync(file), `Dockerfile이 없다: ${F028.dockerfile}`);
  const text = readFileSync(file, 'utf8');
  for (const port of [APP_PORT, MANAGEMENT_PORT, CONTROL_PORT]) assert.ok(text.includes(String(port)), `Dockerfile에 포트 ${port}가 없다`);
  assert.match(text, /packages\/shuffle/, 'Dockerfile이 packages/shuffle을 COPY하지 않는다');
  assert.match(text, /services\/admission-ctrl/, 'Dockerfile이 admission-ctrl을 빌드하지 않는다');
});

test('F028 ⑤ 시드: 합성 회차 f028-swap 하나만 q:{admission}:events·cfg·batch_done·seq에 심고 실제 회차는 건드리지 않는다', () => {
  const nowMs = Date.UTC(2026, 11, 10, 3, 0, 0);
  const input = Object.freeze({ eventId: 'f028-swap', nowMs });
  const a = f028Seed(input);
  const b = f028Seed(input);
  assert.deepEqual(a, b, '두 번 만든 시드가 다르다');
  assert.notStrictEqual(a, b, '같은 객체를 돌려준다');
  assert.equal(a.eventId, 'f028-swap');
  assert.equal(a.nowMs, nowMs);
  assert.deepEqual(input, { eventId: 'f028-swap', nowMs }, '입력을 바꿨다');

  const ev = 'q:{event:f028-swap}';
  const keys = new Set();
  for (const c of a.commands) {
    assert.equal(typeof c.key, 'string', '명령마다 key가 있어야 한다');
    assert.ok(Array.isArray(c.args) && c.args.length >= 2, '명령마다 valkey-cli 인자가 있어야 한다');
    assert.equal(c.args[c.args.length - 1].includes('f028-swap') || c.args.join(' ').includes(ev) || c.key === 'q:{admission}:events', true, `합성 회차 밖 키를 건드린다: ${c.args.join(' ')}`);
    keys.add(c.key);
  }
  const has = (verb, key, part) => a.commands.some((c) => c.args[0] === verb && (c.key === key || c.args[1] === key) && (!part || c.args.join(' ').includes(part)));
  // 이전 실행이 남긴 합성 회차만 지운다(실제 회차 데이터는 건드리지 않는다)
  assert.ok(has('ZREM', 'q:{admission}:events', 'f028-swap'), 'events에서 합성 회차를 지우는 명령이 없다');
  assert.ok(has('DEL', `${ev}:cfg`), 'cfg를 지우는 명령이 없다');
  assert.ok(has('DEL', `${ev}:batch_done`), 'batch_done을 지우는 명령이 없다');
  assert.ok(has('DEL', `${ev}:seq`), 'seq를 지우는 명령이 없다');
  // 진행 중인 회차 목록·일정 사본·로비 표시·발급 번호
  assert.ok(has('ZADD', 'q:{admission}:events', 'f028-swap'), 'events에 합성 회차를 넣는 명령이 없다');
  const zadd = a.commands.find((c) => c.args[0] === 'ZADD' && c.args[1] === 'q:{admission}:events');
  // 판매 종료(startsAtMs - 1일)가 지난 회차는 리더가 건너뛴다. 시드는 판매 종료와 회차 키 수명(판매 종료 + 1일)을 모두 미래로 둔다
  const startsAtMs = nowMs + 2 * DAY_MS;
  const saleEndMs = startsAtMs - DAY_MS;
  assert.ok(saleEndMs > nowMs, `판매 종료(${saleEndMs})가 nowMs(${nowMs})보다 이르면 리더가 회차를 건너뛴다`);
  assert.equal(Number(zadd.args[2]), saleEndMs + DAY_MS, '회차 목록 점수는 판매 종료 + 1일');
  assert.equal(Number(zadd.args[2]), startsAtMs, '판매 종료 + 1일 = startsAtMs(판매 종료 = startsAtMs - 1일)');
  const cfg = a.commands.find((c) => c.args[0] === 'HSET' && c.args[1] === `${ev}:cfg`);
  assert.ok(cfg, 'cfg HSET 명령이 없다');
  const fields = Object.fromEntries(cfg.args.slice(2).reduce((pairs, v, i, all) => (i % 2 === 0 ? [...pairs, [v, all[i + 1]]] : pairs), []));
  assert.equal(Number(fields.opensAtMs), nowMs - 60_000, 'cfg.opensAtMs는 과거');
  assert.equal(Number(fields.startsAtMs), startsAtMs, 'cfg.startsAtMs는 지금 + 2일(판매 종료 + 1일이 미래)');
  assert.ok(Number(fields.startsAtMs) - nowMs > DAY_MS, 'startsAtMs는 nowMs + 1일보다 충분히 뒤여야 한다');
  assert.equal(fields.lobbyShuffle, '1', 'lobbyShuffle=1(로비 셔플 회차)');
  assert.equal(fields.openBatch, '0', 'openBatch=0(묶음 없음)');
  const bd = a.commands.find((c) => c.args[0] === 'HSET' && c.args[1] === `${ev}:batch_done`);
  assert.ok(bd, 'batch_done HSET 명령이 없다');
  assert.ok(bd.args.includes('lobby') && bd.args.includes('1:40:1'), '로비 표시는 Q-T33 모양(first:size:gen) 1:40:1이다');
  assert.ok(bd.args.includes('pub:lobby'), 'pub:lobby가 없다');
  const pubAt = Number(bd.args[bd.args.indexOf('pub:lobby') + 1]);
  assert.equal(pubAt, nowMs - 9_000, 'pub:lobby는 8초 문을 지난 과거(9초 전)다');
  const seq = a.commands.find((c) => c.args[0] === 'SET' && c.args[1] === `${ev}:seq`);
  assert.ok(seq, 'seq SET 명령이 없다');
  assert.equal(seq.args[2], '100000', 'seq=100000');
  // 합성 회차 밖 이벤트 키가 없다
  for (const key of keys) assert.ok(key === 'q:{admission}:events' || key.startsWith(ev), `합성 회차 밖 키: ${key}`);
});

test('F028 ⑤ 시드 입력 검사: 회차 이름은 DNS-1123이고 nowMs는 1 이상 정수다', () => {
  assert.throws(() => f028Seed({ eventId: 'F028-SWAP', nowMs: 1 }), /eventId|회차/);
  assert.throws(() => f028Seed({ eventId: 'f028-swap', nowMs: 0 }), /nowMs|시각/);
  assert.throws(() => f028Seed({ eventId: 'f028-swap', nowMs: 1.5 }), /nowMs|시각/);
});

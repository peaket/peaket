// 배포 값이 서비스가 시작할 때 요구하는 환경 값을 빠뜨리지 않는지 본다(정리 목록 lane2 405·406).
// 서비스 원본에서 '없으면 던진다'는 환경 값과 안쪽 주소 이름을 찾아, 배포 값(deploy/workloads/<서비스>/values.yaml)이나
// 까닭을 적은 목록(deploy/workloads/start-env.yaml)에 모두 있는지 견준다. 어느 쪽에도 없으면 운영에서 파드가 뜨지 않거나 기능이 조용히 닫힌다.
// 실행: node --test deploy/workloads/test/start-env.test.mjs
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const WORKLOADS = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = resolve(WORKLOADS, '..', '..');
const LIST = parse(readFileSync(join(WORKLOADS, 'start-env.yaml'), 'utf8'));
const KINDS = ['secret', 'environment', 'gap', 'optional'];

/** 앱 서버로 뜨는 서비스(서비스 원본이 있고 배포 값이 있는 것) */
const SERVICES = Object.keys(LIST.services).sort();

function sources(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? sources(join(dir, e.name)) : /\.ts$/.test(e.name) ? [join(dir, e.name)] : []));
}
const code = (f) => readFileSync(f, 'utf8').replace(/\/\*[^]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/** 원본 글에서 '없으면 던진다'는 이름과 안쪽 주소 이름을 찾는다 */
export function demandedEnv(text) {
  const names = new Set();
  for (const m of text.matchAll(/\bneed\(\s*'(PEAKET_[A-Z0-9_]+)'/g)) names.add(m[1]);
  // 던지는 글의 '…이 없다' 앞에 적힌 이름 모두('A나 B가 없다', 'A·B가 없다')
  for (const m of text.matchAll(/throw new Error\(\s*[`'"]([^`'"]*?)(?:이|가)? 없(?:다|어)/g)) for (const n of m[1].matchAll(/PEAKET_[A-Z0-9_]+/g)) names.add(n[0]);
  for (const m of text.matchAll(/\bPEAKET_[A-Z0-9_]+_(?:HTTP_URL|GRPC_URL|GRPC_ADDR|JWKS_URL|PROMETHEUS_URL)\b|\bPEAKET_PROMETHEUS_URL\b/g)) names.add(m[0]);
  return names;
}

const valuesOf = (svc) => parse(readFileSync(join(WORKLOADS, svc, 'values.yaml'), 'utf8'));
const givenEnv = (v) => new Set([...Object.keys(v.env ?? {}), ...Object.keys(v.service?.env ?? {})]);
const listed = (svc) => new Map(KINDS.flatMap((k) => Object.keys(LIST.services[svc]?.[k] ?? {}).map((n) => [n, k])));

test('찾는 규칙이 던지는 글과 주소 이름을 잡는다', () => {
  const found = demandedEnv(`
    const a = need('PEAKET_A_DIR', '폴더');
    if (!b) throw new Error('PEAKET_B_REDIS_URL이나 PEAKET_B_REDIS_CLUSTER_URLS가 없다(비밀)');
    const c = env.PEAKET_C_HTTP_URL;
    throw new Error('PEAKET_D_PORT가 틀렸다');`);
  assert.deepEqual([...found].sort(), ['PEAKET_A_DIR', 'PEAKET_B_REDIS_CLUSTER_URLS', 'PEAKET_B_REDIS_URL', 'PEAKET_C_HTTP_URL']);
});

test('앱 서버로 뜨는 서비스는 모두 목록에 있다', () => {
  const deployed = readdirSync(WORKLOADS, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(WORKLOADS, e.name, 'values.yaml')) && existsSync(join(REPO, 'services', e.name, 'src')))
    .map((e) => e.name);
  assert.deepEqual(SERVICES, deployed.sort());
  // 원본을 실제로 훑었는지: 서비스 열을 넘는 곳에서 이름을 찾는다
  const found = SERVICES.filter((svc) => sources(join(REPO, 'services', svc, 'src')).some((f) => demandedEnv(code(f)).size > 0));
  assert.ok(found.length >= 10, `이름을 찾은 서비스 ${found.length}`);
});

for (const svc of SERVICES) {
  test(`${svc}: 시작에 필요한 환경 값과 안쪽 주소가 배포 값이나 까닭을 적은 목록에 있다`, () => {
    const demanded = new Set(sources(join(REPO, 'services', svc, 'src')).flatMap((f) => [...demandedEnv(code(f))]));
    const given = givenEnv(valuesOf(svc));
    const known = listed(svc);
    assert.deepEqual([...demanded].filter((n) => !given.has(n) && !known.has(n)).sort(), [], '배포 값에 넣거나 start-env.yaml에 까닭과 함께 적는다');
    // 배포 값이 생겼거나 원본이 더 읽지 않는 이름을 목록에 남기지 않는다
    assert.deepEqual([...known.keys()].filter((n) => given.has(n)).sort(), [], '배포 값에 있으니 목록에서 지운다');
    // 공용 뼈대(packages/platform)가 대신 읽는 이름과, 배포 값이 이름으로 가리키는 것(evidence-collector의 PEAKET_EVIDENCE_TARGETS)도 읽는 것으로 본다
    const all = [...sources(join(REPO, 'services', svc, 'src')), ...sources(join(REPO, 'packages', 'platform', 'src'))].map(code).join('\n');
    const pointed = JSON.stringify(valuesOf(svc));
    assert.deepEqual([...known.keys()].filter((n) => !all.includes(n) && !pointed.includes(n)).sort(), [], '원본이 읽지 않는 이름이다');
    for (const k of KINDS) for (const [n, why] of Object.entries(LIST.services[svc][k] ?? {})) assert.ok(typeof why === 'string' && why.length >= 4, `${n}: 까닭이 없다`);
  });
}

test('환경별 값 파일이 있으면 그 환경이 넣어야 하는 값을 모두 적는다', () => {
  for (const env of ['demo', 'staging', 'prod']) {
    for (const svc of SERVICES) {
      const file = join(REPO, 'deploy', 'envs', env, `${svc}.yaml`);
      if (!existsSync(file)) continue;
      const given = givenEnv(parse(readFileSync(file, 'utf8')) ?? {});
      assert.deepEqual(Object.keys(LIST.services[svc].environment ?? {}).filter((n) => !given.has(n)), [], `deploy/envs/${env}/${svc}.yaml`);
    }
  }
});

test('D25-6 릴레이가 있는 서비스는 배포 값에서 켜져 있거나 끈 까닭이 적혀 있고, 켰으면 릴레이가 요구하는 값을 모두 받는다', () => {
  const off = LIST.relaysOff ?? {};
  const withRelay = SERVICES.filter((svc) => existsSync(join(REPO, 'services', svc, 'src', 'relay.ts')));
  assert.ok(withRelay.length >= 6, `릴레이 ${withRelay.length}개`);
  const enabled = withRelay.filter((svc) => valuesOf(svc).outboxRelay?.enabled === true);
  assert.deepEqual(withRelay.filter((svc) => !enabled.includes(svc)), Object.keys(off).sort(), '켜거나 start-env.yaml relaysOff에 까닭을 적는다');
  for (const [svc, why] of Object.entries(off)) assert.ok(typeof why === 'string' && why.length >= 10, `${svc}: 까닭이 없다`);
  for (const svc of enabled) {
    const v = valuesOf(svc);
    // 릴레이 파드는 위쪽 env와 outboxRelay.env만 받는다(service.env는 서비스 파드만 받는다)
    const given = new Set([...Object.keys(v.env ?? {}), ...Object.keys(v.outboxRelay.env ?? {})]);
    const dir = join(REPO, 'services', svc, 'src');
    const demanded = new Set(['relay.ts', 'relay-app.ts'].filter((f) => existsSync(join(dir, f))).flatMap((f) => [...demandedEnv(code(join(dir, f)))]));
    assert.deepEqual([...demanded].filter((n) => !given.has(n) && listed(svc).get(n) !== 'secret').sort(), [], `${svc} 릴레이`);
  }
});

test('ADR-0560 릴레이 여섯은 자기 Kafka 역할로 붙고, DB 주소는 Secret 이름으로만 받으며, 스키마 번호가 필요한 릴레이는 그 파일을 붙인다', () => {
  for (const svc of SERVICES.filter((s) => existsSync(join(REPO, 'services', s, 'src', 'relay.ts')))) {
    const { outboxRelay: r, schemaIds } = valuesOf(svc);
    assert.equal(r.enabled, true, svc);
    assert.deepEqual(r.command?.slice(-1), ['dist/relay.js'], svc);
    assert.equal(r.secretEnvFrom, `${svc}-relay-secrets`);
    assert.equal(r.env.PEAKET_KAFKA_AUTH, 'msk-iam', svc);
    assert.equal(r.env.PEAKET_KAFKA_MSK_ROLE_ARN, `arn:aws:iam::<ACCOUNT_ID>:role/peaket-msk-${svc}-outbox-relay`, `${svc}: 서비스 역할이면 Outbox 주제에 쓰지 못한다`);
    assert.deepEqual(Object.keys(r.env).filter((k) => /DATABASE_URL|TOKEN$|SECRET/.test(k)), [], svc);
    const needsSchema = ['relay.ts', 'relay-app.ts'].some((f) => existsSync(join(REPO, 'services', svc, 'src', f)) && /readSchemaIdsFile|EventCodecFromEnv/.test(code(join(REPO, 'services', svc, 'src', f))));
    assert.equal(schemaIds?.enabled === true, needsSchema, `${svc}: 스키마 번호 파일`);
    // 두 자리에 겹친 이름은 어느 값이 이기는지 헷갈린다
    const top = Object.keys(valuesOf(svc).env ?? {});
    assert.deepEqual(top.filter((k) => k in r.env || k in (valuesOf(svc).service?.env ?? {})), [], `${svc}: 최상위 env와 겹친 이름`);
  }
});

test('D25-6 모든 서비스가 받는 공통 비밀은 플랫폼 원본이 요구하는 이름이다', () => {
  const all = sources(join(REPO, 'packages', 'platform', 'src')).map(code).join('\n');
  assert.deepEqual(Object.keys(LIST.common), ['PEAKET_INTERNAL_GRPC_TOKEN', 'PEAKET_LOG_PSEUDONYM_KEY']);
  for (const n of Object.keys(LIST.common)) assert.ok(all.includes(n), n);
});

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
const code = (f) => readFileSync(f, 'utf8').replace(/\/\*[^]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/(\s)\/\/ .*$/gm, '$1');
const NAME = /PEAKET_[A-Z0-9_]+/g;
/** 모든 배포 단위의 환경 값 파일이 넣는 이름. 배포 값에 따로 적지 않는다 */
const EVERY_UNIT = new Set(['PEAKET_ENV', ...Object.keys(LIST.common)]);

/** 이름을 상수로 감싼 것(const X_ENV = 'PEAKET_X')을 모은다. 한 서비스의 원본 전체에서 찾는다 */
export function envConstants(texts) {
  return new Map(texts.flatMap((text) => [...text.matchAll(/\bconst (\w+)(?:: string)? = '(PEAKET_[A-Z0-9_]+)'/g)].map((m) => [m[1], m[2]])));
}

/**
 * 원본 글에서 '없으면 던진다'는 이름과, 비면 기능이 닫히는 안쪽 주소·저장소·버킷·키 이름을 찾는다
 * @param {string} text @param {Map<string, string>} [constants] 상수 이름 → 환경 값 이름
 */
export function demandedEnv(text, constants = envConstants([text])) {
  const names = new Set();
  const addAll = (part) => {
    for (const n of part.matchAll(NAME)) names.add(n[0]);
  };
  const resolved = (part) => part.replace(/\$\{(\w+)\}/g, (_, k) => constants.get(k) ?? '');
  // 값을 요구하는 함수: need('X'), required('X'), value('X')
  for (const m of text.matchAll(/\b(?:need|required|requireEnv|value)\(\s*(?:env,\s*)?'(PEAKET_[A-Z0-9_]+)'/g)) names.add(m[1]);
  // 빠진 값의 목록: const need = [...], const missing = [...].filter(...), missing.push(...)
  for (const m of text.matchAll(/\b(?:need|missing|REQUIRED)(?:: [^=\n]+)? = \[([^\]]*)\]/g)) addAll(m[1]);
  for (const m of text.matchAll(/\b(?:need|missing)\.push\(([^)]*)\)/g)) addAll(m[1]);
  // 던지는 글의 '…이 없다' 앞에 적힌 이름 모두('A나 B가 없다', 'A·B가 없다', `${X_ENV}가 없다`)
  for (const m of text.matchAll(/throw new \w*Error\(\s*(?:`([^`]*)`|'([^'\n]*)')/g)) {
    const said = /^(.*?) 없(?:다|어|거나)/s.exec(m[1] ?? m[2]);
    if (said) addAll(resolved(said[1]));
  }
  // 없으면 그 기능이 503이거나 조용히 닫히는 주소와 자원 이름
  for (const m of text.matchAll(/\bPEAKET_(?:[A-Z0-9_]+_)?(?:HTTP_URL|GRPC_URL|GRPC_ADDR|JWKS_URL|PROMETHEUS_URL|CLICKHOUSE_URL|BUCKET|KMS_KEY_ID|FORENSICS_CLI)\b/g)) names.add(m[0]);
  for (const n of EVERY_UNIT) names.delete(n);
  return names;
}

const demandedOf = (files, all = files) => {
  const constants = envConstants(all.map(code));
  return new Set(files.flatMap((f) => [...demandedEnv(code(f), constants)]));
};
const sourcesOf = (svc) => sources(join(REPO, 'services', svc, 'src'));

const valuesOf = (svc) => parse(readFileSync(join(WORKLOADS, svc, 'values.yaml'), 'utf8'));
/** 배포 값이 주는 이름: env와, ExternalSecret이 만드는 Secret의 키 */
const givenEnv = (v) => new Set([...Object.keys(v.env ?? {}), ...Object.keys(v.service?.env ?? {}), ...(v.externalSecret?.data ?? []).map((d) => d.secretKey)]);
const listed = (svc) => new Map(KINDS.flatMap((k) => Object.keys(LIST.services[svc]?.[k] ?? {}).map((n) => [n, k])));

test('찾는 규칙이 던지는 글과 주소 이름을 잡는다', () => {
  const found = demandedEnv(`
    const a = need('PEAKET_A_DIR', '폴더');
    if (!b) throw new Error('PEAKET_B_REDIS_URL이나 PEAKET_B_REDIS_CLUSTER_URLS가 없다(비밀)');
    const c = env.PEAKET_C_HTTP_URL;
    throw new Error('PEAKET_D_PORT가 틀렸다');`);
  assert.deepEqual([...found].sort(), ['PEAKET_A_DIR', 'PEAKET_B_REDIS_CLUSTER_URLS', 'PEAKET_B_REDIS_URL', 'PEAKET_C_HTTP_URL']);
});

test('RX-04 상수로 감싼 이름과 목록으로 모은 이름도 잡는다', () => {
  const found = demandedEnv(`
    export const KEY_ENV = 'PEAKET_E_KMS_KEY';
    if (!key) throw new PlatformConfigError(\`\${KEY_ENV}가 없다(키)\`);
    const need = ['PEAKET_ENV', 'PEAKET_F_BROKERS'];
    if (!fixed) need.push('PEAKET_G_URL');
    const missing = ['PEAKET_H'].filter((k) => !env[k]);
    const url = value('PEAKET_I_PASSWORD');
    const BUCKET = 'PEAKET_J_BUCKET';
    throw new Error(\`\${KEY_ENV}는 여러 리전 키여야 한다\`);`);
  assert.deepEqual([...found].sort(), ['PEAKET_E_KMS_KEY', 'PEAKET_F_BROKERS', 'PEAKET_G_URL', 'PEAKET_H', 'PEAKET_I_PASSWORD', 'PEAKET_J_BUCKET']);
});

test('앱 서버로 뜨는 서비스는 모두 목록에 있다', () => {
  const deployed = readdirSync(WORKLOADS, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(join(WORKLOADS, e.name, 'values.yaml')) && existsSync(join(REPO, 'services', e.name, 'src')))
    .map((e) => e.name);
  assert.deepEqual(SERVICES, deployed.sort());
  // 원본을 실제로 훑었는지: 서비스 열을 넘는 곳에서 이름을 찾는다
  const found = SERVICES.filter((svc) => demandedOf(sourcesOf(svc)).size > 0);
  assert.ok(found.length >= 10, `이름을 찾은 서비스 ${found.length}`);
});

for (const svc of SERVICES) {
  test(`${svc}: 시작에 필요한 환경 값과 안쪽 주소가 배포 값이나 까닭을 적은 목록에 있다`, () => {
    const demanded = demandedOf(sourcesOf(svc));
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

test('RX-02 같은 시작점으로 뜨는 배포 단위는 원래 단위가 받는 값을 모두 받거나, 빠진 까닭이 적혀 있다', () => {
  const mainOf = (v) => v.service?.command?.at(-1);
  const units = readdirSync(WORKLOADS).filter((n) => existsSync(join(WORKLOADS, n, 'values.yaml')) && !SERVICES.includes(n));
  // 그림자(admission-ctrl-shadow)는 스스로 갈래를 좁혀 뜬다(PEAKET_ADMISSION_SHADOW)
  const shared = units.filter((n) => mainOf(valuesOf(n)) === 'dist/main.js' && n !== 'admission-ctrl-shadow');
  assert.deepEqual(shared, Object.keys(LIST.sameMain));
  for (const [unit, { of, neededToStart, notUsedHere }] of Object.entries(LIST.sameMain)) {
    const reasons = { ...neededToStart, ...notUsedHere };
    const given = givenEnv(valuesOf(unit));
    const original = new Set([...givenEnv(valuesOf(of)), ...['secret', 'environment', 'gap'].flatMap((k) => Object.keys(LIST.services[of][k] ?? {}))]);
    assert.deepEqual([...original].filter((n) => !given.has(n) && !reasons[n]).sort(), [], `${unit}: ${of}가 받는 값이 빠졌다`);
    assert.deepEqual(Object.keys(reasons).filter((n) => given.has(n) || !original.has(n)), [], `${unit}: 목록에서 지운다`);
  }
  assert.match(valuesOf('core-notify-sender').service.env.PEAKET_PURCHASE_HTTP_URL, /^http:\/\/purchase-svc\.purchase\./);
});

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
    const demanded = demandedOf(['relay.ts', 'relay-app.ts'].map((f) => join(dir, f)).filter((f) => existsSync(f)), sourcesOf(svc));
    assert.deepEqual([...demanded].filter((n) => !given.has(n) && !['secret', 'gap'].includes(listed(svc).get(n))).sort(), [], `${svc} 릴레이`);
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

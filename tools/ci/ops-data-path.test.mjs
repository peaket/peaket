// 관제·분석·포렌식이 데이터에 닿는 길을 배포 정의로 보는 시험(CLEANUP-ops, 2026-12-24).
// 정본: docs/adr/0053 결정 9 저장소 인증 표(ClickHouse는 TLS 포트만 열고 평문 포트는 끈다), docs/architecture.md §3.2 메시 역할 표(ClickHouse·Aurora·MSK는 메시 밖),
//       docs/security/asvs/{control-tower,forensic-replay,analytics}.md의 V11·V12·V13·V14·V15·V16 행, docs/features/analytics.md §11.
// 값은 저장소의 배포 원천에서 읽는다. 실제 클러스터에서 연결이 암호화되는지는 이 시험이 보지 않는다(배포 뒤 확인).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, parseAllDocuments } from 'yaml';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => readFileSync(join(REPO, p), 'utf8').replaceAll('\r\n', '\n');
const files = (dir, re) =>
  readdirSync(join(REPO, dir), { recursive: true, withFileTypes: true })
    .filter((e) => e.isFile() && re.test(e.name))
    .map((e) => join(e.parentPath, e.name).slice(REPO.length + 1).replaceAll('\\', '/'))
    .filter((p) => !/\/(node_modules|dist|test|local|\.terraform)\//.test(p));
/** 주석을 지운 배포 원천(로컬 무대는 뺀다: 포트폴리오 로컬은 평문이다, docs/verification.md §8) */
const deploy = files('deploy', /\.(ya?ml|tpl)$/).map((file) => ({ file, text: read(file).replace(/^\s*#.*$/gm, '') }));
const hcl = (dir) => files(dir, /\.tf$/).map((p) => read(p).replace(/^\s*#.*$/gm, '')).join('\n');
const closeRunner = () => parseAllDocuments(read('deploy/jobs-data/close-runner.yaml')).map((d) => d.toJS()).find((d) => d?.kind === 'CronJob');
const sql = (p) => read(p).replace(/^\s*--.*$/gm, '');

test('DATA-PATH ① [ASVS v5.0.0-12.3.1] [ASVS v5.0.0-12.3.2] ClickHouse로 가는 길은 모두 TLS 포트이고(법정 접속기록을 싣는 수집기도), 서버 인증서 확인을 끄는 설정이 없다', () => {
  const seen = [];
  const plain = [];
  for (const { file, text } of deploy)
    for (const [i, line] of text.split('\n').entries()) {
      if (/:\/\/clickhouse[\w.-]*/.test(line)) {
        seen.push(file);
        if (!/https:\/\/clickhouse[\w.-]*:8443\b|tcp:\/\/clickhouse[\w.-]*:9440\?secure=true/.test(line)) plain.push(`${file}:${i + 1} ${line.trim()}`);
      }
      if (/\b(8123|9000)\b/.test(line)) plain.push(`${file}:${i + 1} ${line.trim()}`);
    }
  assert.ok(new Set(seen).size >= 4, `주소를 찾지 못했다: ${[...new Set(seen)]}`);
  assert.deepEqual(plain, []);
  // ClickHouse는 data 네임스페이스에 있다(docs/devops.md §5.2). 주소와 나가는 네트워크 정책이 같은 곳을 가리킨다
  const namespaces = deploy.flatMap(({ text }) => [...text.matchAll(/\bclickhouse[\w-]*\.([a-z-]+)\.svc\b/g)].map((m) => m[1]));
  assert.ok(namespaces.length >= 7);
  assert.deepEqual([...new Set(namespaces)], ['data']);
  for (const [p, port] of [['deploy/platform/observability/access-log/chart/templates/networkpolicy.yaml', 8443], ['deploy/platform/observability/collector/k8s/networkpolicy.yaml', 9440]]) assert.match(read(p), new RegExp(`metadata\\.name: data\\n\\s+ports:\\n\\s+- (?:\\{ )?protocol: TCP,?\\s+port: ${port}`), p);
  // 마감 실행기와 dbt는 호스트·포트를 나눠 받는다: TLS 포트이고 SECURE를 켠다
  const close = closeRunner().spec.jobTemplate.spec.template.spec.containers[0].env;
  const env = Object.fromEntries(close.map((e) => [e.name, e.value]));
  assert.deepEqual([env.PEAKET_ANALYTICS_CLICKHOUSE_PORT, env.PEAKET_ANALYTICS_CLICKHOUSE_SECURE], ['8443', 'true']);
  assert.match(read('data/profiles.yml'), /secure: "\{\{ \(env_var\('PEAKET_ANALYTICS_CLICKHOUSE_SECURE'/);
  // 관제 대시보드의 원천도 TLS다
  for (const p of ['deploy/platform/observability/grafana/values.yaml', 'deploy/platform/observability/grafana/provisioning/datasources-platform.yaml']) assert.match(read(p), /host: clickhouse[\s\S]{0,60}port: 9440[\s\S]{0,60}secure: true/, p);
  // 인증서 확인 끄기
  const sources = ['services/ops-svc/src', 'services/inv-ingest/src', 'services/inv-forensics/src', 'services/analytics-ingest/src', 'services/close-runner/src', 'packages/platform/src'].flatMap((d) => files(d, /\.ts$/));
  const off = /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED|checkServerIdentity\s*:|verify\s*:\s*(false|False)/;
  assert.deepEqual([...sources.map((file) => ({ file, text: read(file) })), ...deploy, { file: 'data/profiles.yml', text: read('data/profiles.yml') }].filter((x) => off.test(x.text)).map((x) => x.file), []);
});

test('DATA-PATH ⑭ [ASVS v5.0.0-12.3.2] [ASVS v5.0.0-12.3.4] ClickHouse로 가는 클라이언트마다 저장소용 사설 CA를 믿고, 부르는 이름이 모두 그 CA가 낸 인증서에 있으며, 개인키는 저장소에 없다', () => {
  const objects = parseAllDocuments(read('deploy/platform/store-ca/manifests/certificates.yaml')).map((d) => d.toJS());
  const certs = objects.filter((o) => o.kind === 'Certificate');
  assert.ok(objects.every((o) => o.metadata.namespace === 'data' && ['Certificate', 'Issuer'].includes(o.kind)), '발급자는 data 네임스페이스 밖에서 쓸 수 없다');
  const ca = certs.find((c) => c.spec.isCA);
  // 갱신 때 키가 바뀌면 클라이언트가 가진 CA로 확인되지 않는다
  assert.equal(ca.spec.privateKey.rotationPolicy, 'Never');
  const servers = certs.filter((c) => !c.spec.isCA);
  for (const c of servers) assert.deepEqual([c.spec.issuerRef, c.spec.usages.includes('server auth')], [{ name: 'peaket-store-ca', kind: 'Issuer' }, true], c.metadata.name);
  const hours = (v) => Number(/^(\d+)h$/.exec(v)[1]);
  for (const c of certs) assert.equal(hours(c.spec.renewBefore) * 3, hours(c.spec.duration), `${c.metadata.name}: 남은 수명 1/3에 갱신한다(docs/infra.md §9)`);
  const names = new Set(servers.flatMap((c) => c.spec.dnsNames));

  // 배포 원천에서 부르는 이름이 모두 인증서에 있고, 그 파일이 CA를 붙인다(차트는 틀과 값이 다른 파일이다)
  const trustOf = { 'deploy/platform/observability/access-log/chart/values.yaml': 'deploy/platform/observability/access-log/chart/templates/_helpers.tpl', 'deploy/platform/observability/collector/access-log.yaml': 'deploy/platform/observability/collector/k8s/collector.yaml' };
  const clients = deploy.filter((d) => !d.file.startsWith('deploy/platform/store-ca/') && /\bclickhouse[\w-]*\.data\.svc/.test(d.text));
  assert.ok(clients.length >= 9, clients.map((c) => c.file).join());
  for (const { file, text } of clients) {
    for (const [host] of text.matchAll(/\bclickhouse[\w-]*\.data\.svc(?:\.cluster\.local)?/g)) assert.ok(names.has(host), `${file}: ${host}의 인증서가 없다`);
    const trust = read(trustOf[file] ?? file).replace(/^\s*#.*$/gm, '');
    assert.match(trust, /(NODE_EXTRA_CA_CERTS|SSL_CERT_DIR|tlsCACert)[\s\S]{0,40}\/etc\/peaket\/store-ca/, `${file}: 사설 CA를 믿는 설정이 없다`);
    if (!file.endsWith('datasources-platform.yaml')) assert.match(trust, /mountPath: \/etc\/peaket\/store-ca/, `${file}: CA 파일을 붙이지 않는다`);
  }
  // 마감 실행기는 Node와 dbt(파이썬)가 따로 붙는다
  const env = Object.fromEntries(closeRunner().spec.jobTemplate.spec.template.spec.containers[0].env.map((e) => [e.name, e.value]));
  assert.deepEqual([env.NODE_EXTRA_CA_CERTS, env.SSL_CERT_FILE], ['/etc/peaket/store-ca/ca.crt', '/etc/peaket/store-ca/ca.crt']);
  // 개인키가 든 Secret은 이름만 있고 클라이언트가 붙이지 않는다
  assert.deepEqual(deploy.filter((d) => /secretName: peaket-store-ca\b|secret: \{ secretName: clickhouse[\w-]*-tls/.test(d.text) && !d.file.startsWith('deploy/platform/store-ca/')).map((d) => d.file), []);
  assert.deepEqual(deploy.filter((d) => /BEGIN (EC |RSA )?PRIVATE KEY/.test(d.text)).map((d) => d.file), []);
});

test('DATA-PATH ⑮ 법정 접속기록을 넣는 곳·하루 사본을 뜨는 곳은 같은 서버이고 분석 저장소와 다르다', () => {
  const hostOf = (p) => /(clickhouse[\w-]*)\.data\.svc/.exec(read(p).replace(/^\s*#.*$/gm, ''))[1];
  const writers = ['deploy/platform/observability/collector/access-log.yaml', 'deploy/platform/observability/collector/k8s/collector.yaml', 'deploy/platform/observability/access-log/chart/values.yaml'].map(hostOf);
  assert.deepEqual(writers, ['clickhouse-access-log', 'clickhouse-access-log', 'clickhouse-access-log']);
  assert.equal(hostOf('deploy/workloads/ops-svc/values.yaml'), 'clickhouse');
});

test('DATA-PATH ② [ASVS v5.0.0-12.3.1] [ASVS v5.0.0-12.3.2] ops Aurora는 TLS를 강제하고 인증서를 확인하며, Kafka는 TLS만 받고, 서비스의 Kafka 연결은 TLS를 켠다', () => {
  const data = parse(read('deploy/data/peaket-data.yaml'));
  assert.ok(data.aurora.clusters.some((c) => c.name === 'ops'));
  assert.deepEqual([data.aurora.tls.forceSsl, data.aurora.tls.clientSslMode, String(data.aurora.parameterGroup['rds.force_ssl'])], [true, 'verify-full', '1']);
  assert.match(read('deploy/data/generated/pgbouncer.ini'), /server_tls_sslmode = verify-full/);
  const msk = hcl('infra/stacks/staging');
  const brokers = [...msk.matchAll(/client_broker\s*=\s*"(\w+)"/g)].map((m) => m[1]);
  assert.ok(brokers.length >= 3);
  assert.deepEqual([...new Set(brokers)], ['TLS']);
  assert.match(read('packages/platform/src/kafka-config.ts'), /ssl: true, sasl:/);
});

test('DATA-PATH ③ [ASVS v5.0.0-11.3.2] 저장 암호화는 KMS다: 선언한 버킷이 모두 SSE-KMS이고 저장소는 켜져 있다', () => {
  const infra = hcl('infra');
  const buckets = [...infra.matchAll(/resource "aws_s3_bucket" "(\w+)"/g)].map((m) => m[1]);
  assert.ok(buckets.length >= 4, String(buckets));
  const kms = [...infra.matchAll(/resource "aws_s3_bucket_server_side_encryption_configuration" "(\w+)" \{([\s\S]*?)\n\}/g)].filter((m) => /sse_algorithm\s*=\s*"aws:kms"/.test(m[2])).map((m) => m[1]);
  assert.deepEqual(buckets.filter((b) => !kms.includes(b)), []);
  assert.doesNotMatch(infra, /sse_algorithm\s*=\s*"(AES256|aws:kms:dsse-off)"/);
  assert.equal(parse(read('deploy/data/peaket-data.yaml')).redis.atRestEncryption, true);
});

test('DATA-PATH ④ [ASVS v5.0.0-13.2.1] 관제·분석·조사 작업마다 Pod Identity 역할이 따로 있고 MSK 역할은 그 역할만 믿으며, 배포 값에 고정 AWS 키가 없다', () => {
  const { workloads } = JSON.parse(read('infra/modules/msk-iam/iam-plan.json'));
  for (const name of ['ops-svc', 'analytics-ingest', 'inv-ingest', 'ops-rt']) assert.ok(workloads.some((w) => w.name === name), `${name}의 역할이 없다`);
  assert.equal(new Set(workloads.map((w) => w.podIdentityRole)).size, workloads.length, 'Pod Identity 역할을 함께 쓴다');
  for (const w of workloads) assert.deepEqual(w.trust, { principal: `pod-identity:${w.podIdentityRole}`, actions: ['sts:AssumeRole'] }, w.name);
  assert.deepEqual(deploy.filter((d) => /AWS_(ACCESS_KEY_ID|SECRET_ACCESS_KEY)|AKIA[0-9A-Z]{16}/.test(d.text)).map((d) => d.file), []);
});

test('DATA-PATH ⑤ [ASVS v5.0.0-13.2.3] ClickHouse 사용자는 일마다 따로이고 기본 사용자(default)로 붙는 곳이 없으며, 비밀번호 없는 사용자를 만들지 않는다', () => {
  const scripts = files('data/clickhouse', /\.sql$/).map((p) => sql(p)).join('\n');
  const users = [...scripts.matchAll(/CREATE USER IF NOT EXISTS (\w+)([^;]*);/g)];
  assert.ok(users.length >= 15);
  // HOST NONE은 어디에서도 로그인할 수 없는 사용자다(뷰의 주인). 비밀번호 대신 이 줄로 막는다
  const closed = users.filter(([, , rest]) => /^\s*HOST NONE\s*$/.test(rest)).map((u) => u[1]);
  assert.deepEqual(closed, ['an_assistant_owner']);
  for (const [, name, rest] of users.filter((u) => !closed.includes(u[1]))) assert.match(rest, /IDENTIFIED WITH sha256_password BY '(\$\{\w+\}|\{\w+\})'/, `${name}의 비밀번호가 비었거나 글로 적혀 있다`);
  const known = new Set(users.map((u) => u[1]).filter((name) => !closed.includes(name)));
  const used = deploy.flatMap(({ file, text }) => [...text.matchAll(/CLICKHOUSE_USER(?:,\s*value:|:)\s*"?(\w+)"?/g)].map((m) => ({ file, user: m[1] })));
  assert.ok(used.length >= 5);
  assert.deepEqual(used.filter((u) => u.user === 'default' || !known.has(u.user)), []);
});

test('DATA-PATH ⑥ [ASVS v5.0.0-13.3.1] 비밀은 Secrets Manager에서만 온다: 관제·분석 작업의 비밀 환경 값은 모두 secretKeyRef이고, 배포 값에 글로 적힌 비밀이 없다', () => {
  const secretName = /(PASSWORD|SECRET|TOKEN|PRIVATE_KEY|DATABASE_URL|PEPPER)$/;
  const literal = [];
  let refs = 0;
  for (const { file, text } of deploy) {
    // start-env.yaml은 값이 아니라 '이 비밀을 왜 넣는지' 적은 목록이다(deploy/workloads/test/start-env.test.mjs가 읽는다)
    if (/\{\{/.test(text) || file === 'deploy/workloads/start-env.yaml') continue;
    for (const d of parseAllDocuments(text)) {
      const walk = (o, name) => {
        if (Array.isArray(o)) return o.forEach((x) => walk(x, name));
        if (!o || typeof o !== 'object') return;
        if (typeof o.name === 'string' && secretName.test(o.name)) {
          if (o.valueFrom?.secretKeyRef) refs += 1;
          else if (typeof o.value === 'string' && o.value !== '') literal.push(`${file}: ${o.name}`);
        }
        for (const [k, v] of Object.entries(o)) {
          if (secretName.test(k) && /^[A-Z][A-Z0-9_]+$/.test(k) && typeof v === 'string' && v !== '') literal.push(`${file}: ${k}`);
          walk(v, k);
        }
      };
      walk(d.toJS(), '');
    }
  }
  assert.ok(refs >= 6, `secretKeyRef가 ${refs}곳뿐이다`);
  assert.deepEqual(literal, []);
  assert.match(read('deploy/charts/peaket-service/templates/externalsecret.yaml'), /remoteRef/);
});

test('DATA-PATH ⑦ [ASVS v5.0.0-13.3.2] [ASVS v5.0.0-11.6.1] 분석 가명 키는 KMS의 HMAC_256 키이고 적재기만 쓰며, 조사용 라벨 키 셋도 HMAC_256이다', () => {
  const { keys } = JSON.parse(read('infra/modules/kms/key-plan.json'));
  const analytics = keys.find((k) => k.name === 'analytics-pseudonym');
  assert.deepEqual([analytics.keySpec, analytics.keyUsage], ['HMAC_256', 'GENERATE_VERIFY_MAC']);
  assert.deepEqual(analytics.principals, { encrypt: [], decrypt: [], generateMac: ['analytics-ingest'], verifyMac: [] });
  const labels = keys.filter((k) => k.name.startsWith('inv-ref-key-'));
  assert.equal(labels.length, 3);
  for (const k of labels) assert.deepEqual([k.keySpec, k.keyUsage, k.principals.verifyMac], ['HMAC_256', 'GENERATE_VERIFY_MAC', []], k.name);
});

test('DATA-PATH ⑧ [ASVS v5.0.0-12.1.3] [ASVS v5.0.0-12.3.4] 메시 전체가 STRICT라 인증서 없는 요청을 받지 않고, 내부 CA는 우리 비밀 저장소의 것 하나이며, 허용은 인증서의 신원(principals)으로만 한다', () => {
  const peers = parseAllDocuments(read('deploy/platform/mesh/peer-authentication.yaml')).map((d) => d.toJS()).filter(Boolean);
  assert.deepEqual(peers.map((p) => [p.metadata.namespace, p.metadata.name, p.spec.mtls.mode, p.spec.portLevelMtls]), [['istio-system', 'default', 'STRICT', undefined]]);
  const ca = parse(read('deploy/platform/mesh/cacerts.yaml'));
  assert.deepEqual(ca.spec.data.map((d) => d.secretKey).sort(), ['ca-cert.pem', 'ca-key.pem', 'cert-chain.pem', 'root-cert.pem']);
  const allow = parseAllDocuments(read('deploy/platform/mesh/policies.yaml')).map((d) => d.toJS()).filter((o) => o?.kind === 'AuthorizationPolicy' && (o.spec.action ?? 'ALLOW') === 'ALLOW');
  assert.ok(allow.length > 0);
  for (const p of allow) for (const rule of p.spec.rules ?? []) assert.ok((rule.from ?? []).length > 0 && rule.from.every((f) => (f.source?.principals ?? []).length > 0), `${p.metadata.name}에 신원 없는 허용이 있다`);
});

test('DATA-PATH ⑨ [ASVS v5.0.0-15.2.2] 무거운 조회는 저장소가 끊는다: 조사 읽기 60초·4GB, 화면 읽기 10초, 실시간 읽기 1초이고, 마감은 스레드 4개와 낮은 우선순위다. 관제는 따로 둔 노드에서 돈다', () => {
  const inv = sql('data/clickhouse/inv/0002_inv_users.sql');
  assert.match(inv, /inv_reader_profile SETTINGS readonly = 1, max_execution_time = 60, max_memory_usage = 4294967296;/);
  assert.match(inv, /CREATE USER IF NOT EXISTS inv_reader [^;]*SETTINGS PROFILE 'inv_reader_profile'/);
  const an = sql('data/clickhouse/analytics/0001_users.sql');
  assert.match(an, /an_readonly_profile\s+SETTINGS readonly = 1, max_execution_time = 10 /);
  assert.match(an, /an_rt_profile\s+SETTINGS readonly = 1, max_execution_time = 1 [^;]*force_primary_key = 1;/);
  assert.match(an, /an_transform_profile\s+SETTINGS max_memory_usage = 4294967296, max_threads = 4, priority = 10;/);
  for (const [user, profile] of [['an_transform', 'an_transform_profile'], ['an_ops_reader', 'an_readonly_profile'], ['an_rt_reader', 'an_rt_profile']]) assert.match(an, new RegExp(`CREATE USER IF NOT EXISTS ${user} [^;]*SETTINGS PROFILE '${profile}'`), user);
  const ops = parse(read('deploy/workloads/ops-svc/values.yaml')).service;
  assert.deepEqual([ops.nodeSelector['peaket.io/pool'], ops.priorityClassName], ['ops', 'peaket-control']);
  // 마감은 한 번에 하나만 돈다
  assert.equal(closeRunner().spec.concurrencyPolicy, 'Forbid');
});

test('DATA-PATH ⑩ [ASVS v5.0.0-14.2.4] [ASVS v5.0.0-14.2.7] 분석 저장소의 표마다 보존 끝이 있다: 브론즈·실버 90일, 골드 2년, 조사 저장소는 보존 끝 + 30일', () => {
  const tables = (dir) => files(dir, /\.sql$/).flatMap((p) => sql(p).split(';').filter((s) => /CREATE TABLE/.test(s)).map((s) => ({ p, name: /CREATE TABLE IF NOT EXISTS ([\w.]+)/.exec(s)?.[1], ttl: /TTL ([^\n]+)/.exec(s)?.[1] })));
  // 기준 자료(brz_ref_*)와 적재 자리 기록은 개인정보가 없다. 그 밖의 표는 모두 90일이다
  const bronze = tables('data/clickhouse/bronze');
  assert.ok(bronze.length >= 15);
  assert.deepEqual(bronze.filter((t) => t.ttl && !/\+ INTERVAL 90 DAY/.test(t.ttl)).map((t) => t.name), []);
  assert.deepEqual(bronze.filter((t) => !t.ttl && /_event$|_attempt$|_verdict$|_entry$|_session$|rejected/.test(t.name) && !/_ref_/.test(t.name)).map((t) => t.name), []);
  const models = (layer) => files(`data/models/${layer}`, /\.sql$/).map((p) => ({ p, text: read(p) }));
  assert.deepEqual(models('silver').filter((m) => /slv_\w+\.sql$/.test(m.p) && !/ttl='[^']*\+ INTERVAL 90 DAY'/.test(m.text)).map((m) => m.p), []);
  assert.deepEqual(models('gold').filter((m) => /(fct|dim)_\w+\.sql$/.test(m.p) && !m.p.endsWith('/dim_date.sql') /* 날짜 달력은 고정 자료다 */ && !/ttl='[^']*\+ INTERVAL 2 YEAR'/.test(m.text)).map((m) => m.p), []);
  const inv = tables('data/clickhouse/inv').filter((t) => t.ttl);
  assert.ok(inv.length >= 4);
  assert.deepEqual(inv.filter((t) => !/\+ INTERVAL 30 DAY/.test(t.ttl)).map((t) => t.name), []);
});

test('DATA-PATH ⑪ [ASVS v5.0.0-13.4.5] 관제 API 호스트는 /v1 경로만 넘기고 나머지는 404다: 지표·상태 확인·내부 경로와 ClickHouse로 가는 라우트가 없다', () => {
  const routes = ['deploy/gateways/gw-ops.yaml', 'deploy/gateways/gw-ops.routes.yaml'].flatMap((p) => parseAllDocuments(read(p)).map((d) => d.toJS())).filter((o) => /Route$/.test(o?.kind ?? ''));
  assert.ok(routes.length > 0);
  const api = routes.filter((r) => (r.spec.hostnames ?? []).some((h) => h.startsWith('ops-api.')));
  assert.ok(api.length > 0);
  const paths = api.flatMap((r) => (r.spec.rules ?? []).flatMap((x) => (x.matches ?? []).map((m) => m.path?.value ?? '(경로 없음)')));
  assert.ok(paths.length > 100);
  // /v1 밖의 규칙은 뒤 서비스 없이 거절만 한다(404, TRACE 405)
  const outside = api.flatMap((r) => r.spec.rules ?? []).filter((x) => (x.matches ?? []).some((m) => !(m.path?.value ?? '').startsWith('/v1/')));
  assert.ok(outside.length > 0);
  for (const x of outside) assert.ok((x.backendRefs ?? []).length === 0 && x.filters.some((f) => ['peaket-api-not-found', 'peaket-trace-not-allowed'].includes(f.extensionRef?.name)), JSON.stringify(x.matches));
  const backends = routes.flatMap((r) => (r.spec.rules ?? []).flatMap((x) => (x.backendRefs ?? []).map((b) => b.name)));
  assert.deepEqual([...new Set(backends)].filter((b) => /clickhouse|alertmanager|grafana|prometheus|loki/.test(b)), []);
  assert.deepEqual(deploy.filter((d) => /^kind: Ingress$/m.test(d.text)).map((d) => d.file), []);
});

test('DATA-PATH ⑫ [ASVS v5.0.0-16.2.3] [ASVS v5.0.0-16.4.3] 로그가 나가는 곳은 목록의 셋뿐이다: 로그 저장소(Loki), 법정 접속기록(ClickHouse), 조사 사본(Kafka). 밖의 주소로 보내지 않는다', () => {
  const out = ['agent', 'gateway', 'access-log', 'cluster'].flatMap((n) => {
    const c = parse(read(`deploy/platform/observability/collector/${n}.yaml`));
    const cfg = c.service ? c : (c.config ?? c);
    return Object.entries(cfg.service?.pipelines ?? {}).filter(([k]) => k.startsWith('logs')).flatMap(([, p]) => p.exporters ?? []);
  });
  assert.ok(out.length >= 3, String(out));
  const allowed = /^(otlp(_grpc|_http|http)?(\/(loki|gateway[\w-]*))?|clickhouse\/access-log[\w-]*|kafka\/(investigation|inv|access-log)[\w-]*)$/;
  // routing/은 수집기 안의 갈래 나누기라 밖으로 보내지 않는다
  assert.deepEqual([...new Set(out)].filter((e) => !e.startsWith('routing/') && !allowed.test(e)), []);
  for (const n of ['agent', 'gateway', 'access-log', 'cluster']) assert.doesNotMatch(read(`deploy/platform/observability/collector/${n}.yaml`).replace(/^\s*#.*$/gm, ''), /endpoint:\s*https?:\/\/(?![\w.-]*\.svc\b)/, n);
});

test('DATA-PATH ⑬ [ASVS v5.0.0-1.4.2] [ASVS v5.0.0-2.2.3] 마감 빌드는 음수 금액·시간·횟수를 실패로, 짝 없는 사건을 경고와 리포트 품질 줄로 다룬다(실제 실행은 data/tests_int/test_close_coverage.py가 본다)', () => {
  const range = sql('data/tests/value_range.sql');
  assert.doesNotMatch(range, /severity/, '음수는 경고가 아니라 실패다');
  for (const [model, column] of [['slv_order', 'amount'], ['slv_order', 'refund_amount'], ['slv_payment_attempt', 'amount'], ['slv_settlement', 'sales_amount'], ['slv_hold_attempt', 'latency_ms']]) assert.match(range, new RegExp(`ref\\('${model}'\\)[^;]*?${column} < 0`), `${model}.${column}`);
  const combo = read('data/macros/event_combo.sql');
  for (const kind of ['order_without_payment', 'sold_seat_without_order', 'ticket_without_order']) assert.ok(combo.includes(`'${kind}'`), kind);
  assert.match(read('data/tests/event_combo.sql'), /severity='warn'[\s\S]*event_combo_rows\(\)/);
  assert.match(read('data/models/metrics/quality_check.sql'), /'event_combo', if\(bad > 0, 'WARN', 'PASS'\)/);
  assert.doesNotMatch(read('services/close-runner/src/dbt.ts'), /--exclude', '[^']*test/, '시험을 빼고 빌드하지 않는다');
});

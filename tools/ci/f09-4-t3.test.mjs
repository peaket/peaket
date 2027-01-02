// F-09-4 배포 직전 준비(T3) 정적·렌더 시험.
// PgBouncer 차트를 실제 helm으로 렌더해 템플릿이 데이터 원천(deploy/data/peaket-data.yaml)의 값을 그대로 쓰는지 보고,
// Terraform 모듈·검사기·런북이 같은 값을 가리키는지 파일을 읽어 본다.
// Docker 통합(D-T34 ①~③)은 packages/platform/test-int/secret-rotation*.int.test.ts가 맡는다.
// 실행(저장소 뿌리): node --test tools/ci/f09-4-t3.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml, parseAllDocuments } from 'yaml';
import { ensureTool } from '../local/tools.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CHART = 'deploy/platform/pgbouncer';
const CLI = join(REPO, 'tools', 'ci', 'platform-security.mjs');
const read = (rel) => readFileSync(join(REPO, ...rel.split('/')), 'utf8');
const exists = (rel) => {
  try {
    readFileSync(join(REPO, ...rel.split('/')));
    return true;
  } catch {
    return false;
  }
};
const helm = await ensureTool('helm');
const TEMP_DIRS = [];

const DBS = ['purchase', 'payment', 'ticket', 'ops', 'identity', 'core'];

function render(extra = ['--set', 'environment=staging']) {
  const result = spawnSync(helm, ['template', 'pgbouncer', CHART, '--namespace', 'data', ...extra], {
    cwd: REPO,
    encoding: 'utf8',
    timeout: 60_000,
  });
  assert.equal(result.status, 0, `helm template 실패: ${result.stderr}`);
  return parseAllDocuments(result.stdout)
    .map((doc) => doc.toJS())
    .filter(Boolean);
}

function runCli(args) {
  return spawnSync(process.execPath, [CLI, ...args], { cwd: REPO, encoding: 'utf8', timeout: 30_000 });
}

/** 임시 저장소 뿌리에 files(경로 → 글 또는 객체)를 만들고 경로를 돌려준다 */
function tempRepo(files) {
  const root = mkdtempSync(join(tmpdir(), 'peaket-f09-4-t3-'));
  TEMP_DIRS.push(root);
  for (const [path, body] of Object.entries(files)) {
    const full = join(root, ...path.split('/'));
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, typeof body === 'string' ? body : `${JSON.stringify(body, null, 2)}\n`, 'utf8');
  }
  return root;
}

test('D-T34 ① PgBouncer 차트는 여섯 DB의 Deployment·Service·PDB·ConfigMap·ExternalSecret을 낸다', () => {
  const objects = render();
  const deployments = objects.filter((o) => o.kind === 'Deployment');
  assert.deepEqual(deployments.map((d) => d.metadata.name).sort(), DBS.map((db) => `pgbouncer-${db}`).sort());
  for (const deployment of deployments) {
    assert.equal(deployment.spec.replicas, 3, `${deployment.metadata.name}: 복제 3`);
    const pod = deployment.spec.template.spec;
    assert.equal(pod.serviceAccountName, 'pgbouncer');
    assert.equal(pod.automountServiceAccountToken, false);
    assert.equal(pod.securityContext.runAsNonRoot, true);
    assert.equal(pod.securityContext.seccompProfile.type, 'RuntimeDefault');
    assert.equal(pod.terminationGracePeriodSeconds, 30);
    const container = pod.containers[0];
    assert.equal(container.name, 'pgbouncer');
    assert.equal(container.image, 'ghcr.io/peaket/pgbouncer:1.26.1');
    assert.deepEqual(container.command, ['pgbouncer', '/etc/pgbouncer/pgbouncer.ini']);
    assert.equal(container.ports[0].containerPort, 6432);
    assert.equal(container.readinessProbe.tcpSocket.port, 'pgbouncer');
    assert.equal(container.livenessProbe.tcpSocket.port, 'pgbouncer');
    assert.equal(container.lifecycle.preStop.exec.command.at(-1), 'sleep 10');
    assert.equal(container.securityContext.allowPrivilegeEscalation, false);
    assert.equal(container.securityContext.readOnlyRootFilesystem, true);
  }

  const services = objects.filter((o) => o.kind === 'Service');
  assert.equal(services.length, DBS.length * 2, 'DB마다 일반 Service·헤드리스 Service');
  for (const db of DBS) {
    assert.ok(services.some((s) => s.metadata.name === `pgbouncer-${db}`), `${db}: 일반 Service`);
    const headless = services.find((s) => s.metadata.name === `pgbouncer-${db}-headless`);
    assert.ok(headless, `${db}: 헤드리스 Service`);
    assert.equal(headless.spec.clusterIP, 'None');
    assert.equal(headless.spec.publishNotReadyAddresses, true);
  }

  const serviceAccounts = objects.filter((o) => o.kind === 'ServiceAccount');
  assert.equal(serviceAccounts.length, 1, 'ServiceAccount 하나');
  assert.equal(serviceAccounts[0].metadata.name, 'pgbouncer');
  assert.equal(serviceAccounts[0].automountServiceAccountToken, false);

  const pdbs = objects.filter((o) => o.kind === 'PodDisruptionBudget');
  assert.deepEqual(pdbs.map((p) => p.metadata.name).sort(), DBS.map((db) => `pgbouncer-${db}`).sort());
  for (const pdb of pdbs) assert.equal(pdb.spec.minAvailable, 2, `${pdb.metadata.name}: minAvailable 2`);

  const configs = objects.filter((o) => o.kind === 'ConfigMap');
  assert.deepEqual(configs.map((c) => c.metadata.name).sort(), DBS.map((db) => `pgbouncer-${db}-config`).sort());

  const externals = objects.filter((o) => o.kind === 'ExternalSecret');
  assert.deepEqual(externals.map((e) => e.metadata.name).sort(), DBS.map((db) => `pgbouncer-${db}-userlist`).sort());
  for (const external of externals) {
    assert.equal(external.spec.refreshInterval, '1m', `${external.metadata.name}: 1분마다 다시 읽기`);
    assert.equal(external.spec.secretStoreRef.name, 'peaket-secrets');
    assert.equal(external.spec.target.creationPolicy, 'Owner');
    assert.equal(external.spec.data.length, 1);
    assert.equal(external.spec.data[0].secretKey, 'userlist.txt');
    assert.match(external.spec.data[0].remoteRef.key, /^peaket\/staging\/pgbouncer\/[a-z]+\/userlist$/);
    // 값은 Secrets Manager에만 있다. 템플릿에 value·valueFrom을 두지 않는다.
    const text = JSON.stringify(external);
    assert.doesNotMatch(text, /"value"|"valueFrom"|SCRAM-SHA-256\$/, `${external.metadata.name}: 비밀 값이 들어갔다`);
  }
});

test('D-T34 ② PgBouncer 설정은 SCRAM auth_file·transaction 풀링·정본 타임아웃을 쓴다', () => {
  const objects = render();
  const data = parseYaml(read('deploy/data/peaket-data.yaml'));
  const pgb = data.pgbouncer;
  const configs = new Map(objects.filter((o) => o.kind === 'ConfigMap').map((c) => [c.metadata.name, c.data['pgbouncer.ini']]));

  for (const db of DBS) {
    const ini = configs.get(`pgbouncer-${db}-config`);
    assert.ok(ini, `${db}: pgbouncer.ini`);
    const values = Object.fromEntries(
      ini
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line && !line.startsWith(';') && !line.startsWith('['))
        .map((line) => {
          const at = line.indexOf('=');
          return [line.slice(0, at).trim(), line.slice(at + 1).trim()];
        }),
    );
    assert.equal(values.pool_mode, pgb.poolMode);
    assert.equal(Number(values.max_client_conn), pgb.maxClientConn);
    assert.equal(Number(values.max_prepared_statements), pgb.maxPreparedStatements);
    assert.equal(Number(values.query_wait_timeout), pgb.queryWaitTimeoutSeconds);
    assert.equal(Number(values.idle_transaction_timeout), pgb.idleTransactionTimeoutSeconds);
    assert.equal(Number(values.query_timeout), pgb.queryTimeoutSeconds);
    assert.equal(Number(values.server_idle_timeout), pgb.serverIdleTimeoutSeconds);
    assert.equal(Number(values.server_lifetime), pgb.serverLifetimeSeconds);
    assert.equal(values.auth_type, 'scram-sha-256');
    assert.equal(values.auth_file, '/etc/pgbouncer/userlist.txt');
    assert.equal(values.admin_users, 'pgbouncer_admin');
    assert.equal(values.client_tls_sslmode, 'require');
    assert.equal(values.server_tls_sslmode, 'verify-full');
    assert.equal(values.server_tls_ca_file, '/etc/pgbouncer/certs/ca.pem');
    assert.equal(values.auth_query, undefined, 'auth_query를 쓰면 안 된다');
  }

  // [databases] 줄의 풀 크기가 데이터 원천과 같다.
  for (const db of DBS) {
    const ini = configs.get(`pgbouncer-${db}-config`);
    const line = ini.split('\n').find((candidate) => candidate.includes(`dbname=peaket_${db}`));
    assert.ok(line, `${db}: [databases] 줄`);
    const pool = pgb.pools[db];
    assert.match(line, new RegExp(`pool_size=${pool.defaultPoolSize}(\\s|$)`), `${db}: pool_size`);
    assert.match(line, new RegExp(`min_pool_size=${pool.minPoolSize}(\\s|$)`), `${db}: min_pool_size`);
    assert.match(line, new RegExp(`reserve_pool=${pool.reservePoolSize}(\\s|$)`), `${db}: reserve_pool`);
  }
});

test('D-T34 ③ PgBouncer 파드는 verify-full CA·클라이언트 TLS·사용자 목록 Secret만 마운트한다', () => {
  const objects = render();
  for (const deployment of objects.filter((o) => o.kind === 'Deployment')) {
    const pod = deployment.spec.template.spec;
    const volumes = new Map(pod.volumes.map((v) => [v.name, v]));
    assert.equal(volumes.get('userlist').secret.secretName, `${deployment.metadata.name}-userlist`);
    assert.equal(volumes.get('client-tls').secret.secretName, 'pgbouncer-client-tls');
    assert.equal(volumes.get('db-ca').secret.secretName, 'peaket-db-ca');
    const mounts = pod.containers[0].volumeMounts;
    assert.ok(mounts.some((m) => m.mountPath === '/etc/pgbouncer/userlist.txt' && m.subPath === 'userlist.txt'));
    assert.ok(mounts.some((m) => m.mountPath === '/etc/pgbouncer/certs/ca.pem'));
    assert.ok(mounts.some((m) => m.mountPath === '/etc/pgbouncer/certs/tls.crt'));
    assert.ok(mounts.some((m) => m.mountPath === '/etc/pgbouncer/certs/tls.key'));
    assert.doesNotMatch(JSON.stringify(pod), /password|secretKeyRef/i, `${deployment.metadata.name}: 비밀 값이 env에 있다`);
  }

  // environment를 비우면 운영 경로를 만들지 않도록 렌더가 멈춘다.
  const result = spawnSync(helm, ['template', 'pgbouncer', CHART, '--namespace', 'data'], {
    cwd: REPO,
    encoding: 'utf8',
    timeout: 60_000,
  });
  assert.notEqual(result.status, 0, 'environment 없이 렌더되면 안 된다');
  assert.match(result.stderr, /environment/, 'environment 누락을 알리는 오류');
});

test('D-T34 ② 앱 비밀 ExternalSecret은 1시간마다 다시 읽고 값을 저장소에 두지 않는다', () => {
  const values = parseYaml(read('deploy/charts/peaket-service/values.yaml'));
  assert.equal(values.externalSecret.refreshInterval, '1h', '앱 비밀은 1시간마다 다시 읽는다');
  const template = read('deploy/charts/peaket-service/templates/externalsecret.yaml');
  assert.match(template, /refreshInterval:/);
  assert.match(template, /remoteRef/);
  assert.doesNotMatch(template, /^\s*value:/m, 'ExternalSecret에 값(value)을 두지 않는다');
  assert.doesNotMatch(template, /SCRAM-SHA-256\$/, 'SCRAM 검증기를 템플릿에 두지 않는다');
});

test('D-T34 ③ 차트 값은 데이터 원천(deploy/data/peaket-data.yaml)과 같다', () => {
  const chart = parseYaml(read(`${CHART}/values.yaml`));
  const data = parseYaml(read('deploy/data/peaket-data.yaml'));
  assert.equal(chart.replicas, data.aurora.pgbouncerReplicas);
  assert.equal(chart.pdb.minAvailable, 2);
  assert.equal(chart.pgbouncer.poolMode, data.pgbouncer.poolMode);
  assert.equal(chart.pgbouncer.serverTls.sslMode, 'verify-full');
  assert.equal(chart.pgbouncer.clientTls.sslMode, data.pgbouncer.clientTls.sslMode);
  assert.equal(chart.pgbouncer.useAuthQuery, data.pgbouncer.useAuthQuery);
  assert.equal(chart.externalSecret.refreshInterval, '1m');
  for (const db of DBS) {
    const chartDb = chart.databases.find((candidate) => candidate.name === db);
    assert.ok(chartDb, `${db}: 차트 DB`);
    assert.equal(chartDb.poolSize, data.pgbouncer.pools[db].defaultPoolSize);
    assert.equal(chartDb.minPoolSize, data.pgbouncer.pools[db].minPoolSize);
    assert.equal(chartDb.reservePoolSize, data.pgbouncer.pools[db].reservePoolSize);
  }
});

test('D-T30 MSK Terraform은 MSK 정책을 전용 역할에 붙이고 세션 이름을 출력한다', () => {
  const plan = JSON.parse(read('infra/modules/msk-iam/iam-plan.json'));
  const main = read('infra/modules/msk-iam/main.tf');
  const attachments = main.match(/resource "aws_iam_role_policy_attachment"/g) ?? [];
  assert.ok(attachments.length >= plan.workloads.length, '워크로드마다 MSK 정책을 붙인다');
  for (const workload of plan.workloads) {
    assert.ok(main.includes(`role       = aws_iam_role.${workload.name.replaceAll('-', '_')}_msk.name`), `${workload.name}: MSK 역할에 붙인다`);
    assert.ok(!main.includes(`role       = aws_iam_role.${workload.name.replaceAll('-', '_')}_pod_identity.name`), `${workload.name}: Pod Identity 역할에는 붙이지 않는다`);
  }
  const outputs = read('infra/modules/msk-iam/outputs.tf');
  assert.match(outputs, /output "msk_session_names"/);
  assert.match(outputs, /replace\(workload\.sessionName, "\{env\}", var\.environment\)/);
});

test('D-T37·[ASVS v5.0.0-3.4.1] CloudFront HCL은 원본 요청 정책·WAF 로그 필터·HSTS 재정의를 만든다', () => {
  const plan = JSON.parse(read('infra/modules/cloudfront-waf/edge-plan.json'));
  const main = read('infra/modules/cloudfront-waf/main.tf');
  for (const policy of plan.originRequestPolicies) {
    assert.ok(main.includes(`resource "aws_cloudfront_origin_request_policy" "${policy.name.replaceAll('-', '_')}"`), `${policy.name}: 원본 요청 정책`);
    for (const header of policy.headers) assert.ok(main.includes(header), `${policy.name}: ${header}`);
  }
  assert.match(main, /resource "aws_wafv2_web_acl_logging_configuration"/);
  assert.match(main, /logging_filter/);
  assert.match(main, /default_behavior\s*=\s*"DROP"/);
  assert.match(main, /redacted_fields\s*\{\s*query_string\s*\{\s*\}/);
  assert.match(main, /strict_transport_security\s*\{[\s\S]*?access_control_max_age_sec\s*=\s*31536000/);
  assert.match(main, /include_subdomains\s*=\s*true/);
  assert.match(main, /content_type_options\s*\{\s*override\s*=\s*true/);
  // 시청자 최소 TLS 판은 아래 CIFIX ③이 배포마다 글자 값으로 본다(ADR-0417 결정 3)
  assert.match(main, /origin_protocol_policy\s*=\s*local\.edge\.tls\.originProtocolPolicy/);
  // WAF 규칙 순서: 관제 허용 IP → IP 평판 → 기본 규칙 → IP 속도 제한 → Bot Control.
  const screen = main.slice(main.indexOf('resource "aws_wafv2_web_acl" "screen_partner_console"'));
  const order = ['console-allowlist', 'ip-reputation', 'common', 'rate', 'bot-control'].map((name) => screen.indexOf(`name     = "${name}"`));
  assert.ok(order.every((at) => at >= 0), '화면 ACL 규칙 다섯');
  assert.deepEqual([...order].sort((a, b) => a - b), order, '규칙 순서가 정본과 다르다');
  assert.match(screen, /inspection_level\s*=\s*"COMMON"/);
  assert.doesNotMatch(main, /targeted/i, 'Targeted 단계를 켜면 안 된다');
  assert.match(main, /aws_wafv2_ip_set" "console_allowlist"/);
});

test('D-T37 ADR-0604 화면 배포 넷은 캐시하는 동작을 압축하고, 캐시하지 않는 API·보고 동작과 다른 배포는 압축하지 않는다', () => {
  const plan = JSON.parse(read('infra/modules/cloudfront-waf/edge-plan.json'));
  const main = read('infra/modules/cloudfront-waf/main.tf').replaceAll('\r\n', '\n');
  const block = (type, name) => {
    const at = main.indexOf(`resource "${type}" "${name}"`);
    assert.ok(at >= 0, `${type}.${name}`);
    return main.slice(at, main.indexOf('\n}\n', at));
  };
  const screens = ['www', 'partner', 'console', 'scanner'];
  for (const { name } of plan.distributions) {
    const flags = (block('aws_cloudfront_distribution', name.replaceAll('-', '_')).match(/^\s*compress\s*=.*$/gm) ?? []).map((l) => l.trim().replace(/\s+/g, ' '));
    const expected = screens.includes(name)
      ? [`compress = local.distribution["${name}"].defaultBehavior.cachePolicy != "no-store"`, 'compress = ordered_cache_behavior.value.cachePolicy != "no-store"']
      : [];
    assert.deepEqual(flags, expected, name);
  }
  // compress만으로는 압축하지 않는다. 그 동작의 캐시 정책도 압축을 받아야 한다
  const used = new Set(plan.distributions.filter((d) => screens.includes(d.name)).flatMap((d) => [d.defaultBehavior, ...d.behaviors]).map((b) => b.cachePolicy));
  for (const policy of used) {
    const on = /enable_accept_encoding_brotli = true\n\s*enable_accept_encoding_gzip   = true/.test(block('aws_cloudfront_cache_policy', policy.replaceAll('-', '_')));
    assert.equal(on, policy !== 'no-store', policy);
  }
  // 로그인한 사람의 값이 오가는 /v1/*은 압축하지 않는 정책이어야 한다
  for (const d of plan.distributions) for (const b of d.behaviors) if (b.path === '/v1/*') assert.equal(b.cachePolicy, 'no-store', `${d.name} ${b.path}`);
});


test('CIFIX ③ D-T37 CloudFront 배포 여덟의 시청자 최소 TLS 판은 edge-plan.json 값을 글자로 적고 local. 식으로 읽지 않는다(Trivy AWS-0013, ADR-0417 결정 3)', () => {
  const plan = JSON.parse(read('infra/modules/cloudfront-waf/edge-plan.json'));
  const main = read('infra/modules/cloudfront-waf/main.tf');
  const want = plan.tls.viewerMinimumProtocolVersion;
  // 정본 값(docs/infra.md 보안 표 '서비스 간 통신 계층' 줄의 CloudFront TLSv1.2_2021, ADR-0417 결정 3)
  assert.equal(want, 'TLSv1.2_2021');
  // 배포(resource "aws_cloudfront_distribution") 블록마다 따로 본다: 수만 맞추고 한 블록에 몰아 적은 결함을 잡는다
  const starts = [...main.matchAll(/^resource "([a-z0-9_]+)" "([a-z0-9_]+)"/gm)].map((m) => ({ type: m[1], name: m[2], at: m.index }));
  const blocks = starts.map((r, i) => ({ ...r, text: main.slice(r.at, starts[i + 1]?.at ?? main.length) })).filter((r) => r.type === 'aws_cloudfront_distribution');
  assert.deepEqual(blocks.map((b) => b.name), ['www', 'queue', 'queue_files', 'api', 'partner', 'console', 'scanner', 'developers']);
  for (const b of blocks) {
    const values = [...b.text.matchAll(/minimum_protocol_version\s*=\s*(.+)/g)].map((m) => m[1].trim());
    assert.deepEqual(values, [`"${want}"`], `${b.name}: minimum_protocol_version`);
  }
  // 파일 전체에 식 꼴(local.·var.)이 남지 않는다
  assert.doesNotMatch(main, /minimum_protocol_version\s*=\s*(local|var)\./);
  assert.equal([...main.matchAll(/minimum_protocol_version\s*=\s*"([^"]+)"/g)].filter((m) => m[1] === want).length, 8);
});

test('[ASVS v5.0.0-13.3.4] Secrets Manager 모듈은 30일·04:00 KST 교체 일정을 계획에서 읽는다', () => {
  const plan = JSON.parse(read('infra/modules/db-secrets/secrets-plan.json'));
  assert.equal(plan.rotationDays, 30);
  assert.equal(plan.scheduleExpression, 'cron(0 19 * * ? *)');
  assert.equal(plan.maintenanceWindow, '04:00-06:00 Asia/Seoul');
  assert.equal(plan.restartWithinDays, 30);
  assert.deepEqual(plan.exclusions, ['onsale', 'freeze']);
  assert.deepEqual(plan.databases.map((db) => db.name).sort(), [...DBS].sort());
  for (const db of plan.databases) {
    assert.deepEqual(db.users, [`${db.name}_app`, `${db.name}_app_clone`], `${db.name}: 교대 사용자`);
  }
  const main = read('infra/modules/db-secrets/main.tf');
  assert.ok(main.includes('jsondecode(file("${path.module}/secrets-plan.json"))'));
  assert.ok(main.includes('schedule_expression = local.plan.scheduleExpression'));
  assert.doesNotMatch(main, /aws_secretsmanager_secret_version/, '비밀 값을 Terraform에 두지 않는다');
  const outputs = read('infra/modules/db-secrets/outputs.tf');
  assert.match(outputs, /output "secret_arns"/);
  assert.match(outputs, /output "rotation_role_arn"/);
});

test('F-09-4 T3 iac-check와 검사기는 db-secrets 모듈을 포함한다', () => {
  const workflow = read('.github/workflows/iac-check.yml');
  assert.ok(workflow.includes('infra/modules/db-secrets'), 'iac-check가 db-secrets를 검증한다');
  assert.match(workflow, /terraform\s+validate/);
  const result = runCli(['secrets']);
  assert.equal(result.status, 0, `platform-security secrets 실패: ${result.stdout}`);
  const all = runCli(['all']);
  assert.equal(all.status, 0, `platform-security all 실패: ${all.stdout}`);
});

test('F-09-4 T3 런북은 교체·재인증·엣지·KMS 절차와 미실행을 적는다', () => {
  const runbook = read('docs/runbooks/F-09-4-rotation-and-edge.md');
  for (const token of ['04:00~06:00', 'AWSCURRENT', 'RELOAD', 'verify-full', 'auth_query', 'aws-msk-iam-auth', 'Bot Control', 'kms:ScheduleKeyDeletion', '미실행']) {
    assert.ok(runbook.includes(token), `런북에 ${token}이 없다`);
  }
  assert.match(runbook, /두 사람/, 'KMS 끄기·삭제는 두 사람 승인');
  assert.match(runbook, /30일/, '삭제 대기 30일');
});

test('[ASVS v5.0.0-13.3.4] 음성: 교체 주기가 30일이 아니면 검사기가 막는다', () => {
  const plan = JSON.parse(read('infra/modules/db-secrets/secrets-plan.json'));
  plan.rotationDays = 90;
  const root = tempRepo({
    'infra/modules/db-secrets/secrets-plan.json': plan,
    'infra/modules/db-secrets/main.tf': read('infra/modules/db-secrets/main.tf'),
    'infra/modules/db-secrets/outputs.tf': read('infra/modules/db-secrets/outputs.tf'),
  });
  try {
    const result = runCli(['secrets', '--root', root]);
    assert.equal(result.status, 1, '틀린 주기는 1로 끝난다');
    assert.match(result.stdout, /막음: .*교체 주기/);
  } finally {
    for (const dir of TEMP_DIRS.splice(0)) rmSync(dir, { recursive: true, force: true });
  }
});

test('F-09-4 T3 PgBouncer 차트 파일이 모두 있다', () => {
  for (const rel of [
    'Chart.yaml',
    'values.yaml',
    'application.yaml',
    'templates/_helpers.tpl',
    'templates/configmap.yaml',
    'templates/deployment.yaml',
    'templates/service.yaml',
    'templates/serviceaccount.yaml',
    'templates/pdb.yaml',
    'templates/externalsecret.yaml',
  ]) {
    assert.ok(exists(`${CHART}/${rel}`), `${rel}이 없다`);
  }
});

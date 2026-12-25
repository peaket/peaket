// F-01-8 배포 직전 준비(T3, OPS-070) 정적·실행 시험.
// Helm 차트를 실제로 렌더해 CronJob·Job·보안 설정을 보고, 차트 값이 jobs.yaml·retention.yaml과 같은지 견준다.
// --copy/--restore는 가짜 ClickHouse HTTP·S3 HTTP로 돌려 Object Lock 머리·Content-MD5·SHA 불일치 종료 코드를 본다.
// Docker·AWS·클러스터는 쓰지 않는다.
// 실행(저장소 뿌리): node --test tools/ci/f01-8-t3.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml, parseAllDocuments } from 'yaml';
import { ensureTool } from '../local/tools.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CHART = 'deploy/platform/observability/access-log/chart';
const CLI = join(REPO, 'tools', 'local', 'access-log-jobs.mjs');
const read = (rel) => readFileSync(join(REPO, ...rel.split('/')), 'utf8');
const exists = (rel) => existsSync(join(REPO, ...rel.split('/')));
const yaml = (rel) => parseYaml(read(rel));
const helm = await ensureTool('helm');

function render(extra = []) {
  const r = spawnSync(helm, ['template', 'peaket-access-log', CHART, '--namespace', 'observability', ...extra], { cwd: REPO, encoding: 'utf8' });
  assert.equal(r.status, 0, `helm template 실패: ${r.stderr}`);
  return parseAllDocuments(r.stdout).map((d) => d.toJS()).filter(Boolean);
}

function listen(handler) {
  return new Promise((ok) => {
    const server = createServer(handler);
    server.listen(0, '127.0.0.1', () => ok({ server, base: `http://127.0.0.1:${server.address().port}` }));
  });
}
function bodyOf(req) {
  return new Promise((ok) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => ok(Buffer.concat(chunks)));
  });
}
function runCli(args) {
  return new Promise((ok) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: REPO });
    let out = '';
    let err = '';
    child.stdout.on('data', (c) => (out += c));
    child.stderr.on('data', (c) => (err += c));
    child.on('close', (code) => ok({ code, out, err }));
  });
}

test('OPS-070 T3 차트는 3 CronJob과 복원 Job을 정본 일정·KST·관측 풀에서 낸다', () => {
  const objects = render(['--set', 'restore.enabled=true', '--set', 'restore.date=2026-11-24']);
  const cron = objects.filter((o) => o.kind === 'CronJob');
  assert.deepEqual(cron.map((c) => c.metadata.name).sort(), [
    'peaket-access-log-anchor',
    'peaket-access-log-copy',
    'peaket-access-log-reconcile',
  ]);
  const schedule = Object.fromEntries(cron.map((c) => [c.metadata.name, c.spec.schedule]));
  assert.deepEqual(schedule, {
    'peaket-access-log-reconcile': '*/5 * * * *',
    'peaket-access-log-anchor': '30 3 * * *',
    'peaket-access-log-copy': '0 4 * * *',
  });
  for (const c of cron) {
    assert.equal(c.spec.timeZone, 'Asia/Seoul', `${c.metadata.name}: KST`);
    assert.equal(c.spec.concurrencyPolicy, 'Forbid', `${c.metadata.name}: 동시 실행 금지`);
    const spec = c.spec.jobTemplate.spec.template.spec;
    assert.equal(spec.serviceAccountName, 'access-log-jobs');
    assert.equal(spec.automountServiceAccountToken, false);
    assert.equal(spec.priorityClassName, 'peaket-addon');
    assert.deepEqual(spec.nodeSelector, { 'peaket.io/pool': 'observability' });
    assert.ok(spec.tolerations.some((t) => t.key === 'peaket.io/pool' && t.value === 'observability' && t.effect === 'NoSchedule'));
    assert.equal(spec.securityContext.runAsNonRoot, true);
    const container = spec.containers[0];
    assert.equal(container.image, 'ghcr.io/peaket/access-log-jobs:0.1.0');
    assert.equal(container.securityContext.readOnlyRootFilesystem, true);
    assert.equal(container.securityContext.allowPrivilegeEscalation, false);
    assert.deepEqual(container.securityContext.capabilities.drop, ['ALL']);
    assert.ok(container.args.some((a) => ['reconcile', 'anchor', 'copy'].includes(a)), `${c.metadata.name}: 작업 모드`);
    const env = Object.fromEntries(container.env.map((e) => [e.name, e.value ?? e.valueFrom]));
    assert.equal(env.PEAKET_CLICKHOUSE_URL, 'https://clickhouse-access-log.data.svc:8443');
    assert.equal(env.PEAKET_ENVOY_URL, 'http://prometheus.observability.svc:9090');
    assert.equal(env.PEAKET_BUCKET_NAME, 'peaket-access-log-copy');
    assert.equal(env.PEAKET_PUSHGATEWAY_URL, 'http://prometheus-pushgateway.observability.svc:9091');
    assert.equal(env.PEAKET_AL_EXPORT_PASSWORD.secretKeyRef.name, 'access-log-jobs-secrets');
  }
  const restore = objects.find((o) => o.kind === 'Job');
  assert.ok(restore, 'restore.enabled=true면 복원 Job이 있다');
  assert.equal(restore.metadata.name, 'peaket-access-log-restore-20261124');
  assert.ok(restore.spec.template.spec.containers[0].args.includes('restore'));
  assert.ok(restore.spec.template.spec.containers[0].args.includes('2026-11-24'));

  const netpol = objects.find((o) => o.kind === 'NetworkPolicy');
  assert.ok(netpol, 'NetworkPolicy');
  assert.deepEqual(netpol.spec.ingress, []);
  const ports = netpol.spec.egress.flatMap((r) => (r.ports ?? []).map((p) => p.port));
  assert.ok(ports.includes(8443) && ports.includes(9090) && ports.includes(9091) && ports.includes(443) && ports.includes(53));
  assert.equal(JSON.stringify(netpol.spec.egress).includes('"0.0.0.0/0"'), true, 'S3 443만 전체 허용');

  // 복원을 켜고 날짜를 비우면 렌더가 멈춘다(빈 이름 Job을 만들지 않는다).
  const bad = spawnSync(helm, ['template', 'peaket-access-log', CHART, '--namespace', 'observability', '--set', 'restore.enabled=true'], { cwd: REPO, encoding: 'utf8' });
  assert.notEqual(bad.status, 0);
  assert.match(bad.stderr, /restore\.date/);
});

test('OPS-070 T3 차트 값은 jobs.yaml·retention.yaml의 정본 값과 같다', () => {
  const values = yaml(`${CHART}/values.yaml`);
  const jobs = yaml('deploy/platform/observability/access-log/jobs.yaml');
  const retention = yaml('deploy/platform/observability/access-log/retention.yaml');

  assert.equal(values.schedules.timeZone, jobs.reconcile.timeZone);
  assert.equal(values.schedules.timeZone, jobs.anchor.timeZone);
  assert.equal(values.schedules.timeZone, jobs.copy.timeZone);
  assert.equal(values.schedules.reconcile, jobs.reconcile.schedule);
  assert.equal(values.schedules.anchor, jobs.anchor.schedule);
  assert.equal(values.schedules.copy, jobs.copy.schedule);
  assert.equal(values.targets.bucket.objectLock, jobs.copy.objectLock);
  assert.equal(values.targets.bucket.retention, jobs.copy.retention);
  assert.equal(values.targets.bucket.missingBy, jobs.copy.missingBy);
  assert.equal(values.targets.bucket.name, jobs.copy.bucket);
  assert.equal(values.targets.bucket.writeRole, jobs.copy.writeRole);
  assert.equal(values.targets.bucket.restoreRole, jobs.copy.restoreRole);
  assert.equal(values.targets.bucket.retention, retention.backup.objectLockRetention);
  assert.equal(values.targets.kafka.topic, 'investigation.requests');
  assert.equal(values.targets.kafka.consumerGroup, 'inv-ingest');
  assert.equal(values.targets.kafka.retentionDays, 3);
  assert.equal(values.targets.clickhouse.user, 'al_export');
});

test('OPS-070 T3 --copy는 Object Lock 머리·Content-MD5를 보내고 --restore는 SHA 불일치를 1로 끝낸다', async () => {
  const parquet = Buffer.from('PAR1-fake-parquet');
  const bucketObjects = new Map();
  const ch = await listen(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const q = url.searchParams.get('query') ?? (await bodyOf(req)).toString();
    if (q.includes('FORMAT Parquet')) {
      res.writeHead(200, { 'content-type': 'application/octet-stream' });
      res.end(parquet);
      return;
    }
    if (/SELECT count\(\)/.test(q)) {
      res.writeHead(200, { 'content-type': 'text/plain' });
      res.end('2');
      return;
    }
    if (q.includes('INSERT INTO')) {
      res.writeHead(200);
      res.end('ok');
      return;
    }
    res.writeHead(200, { 'content-type': 'text/plain' });
    res.end('0');
  });
  const bucket = await listen(async (req, res) => {
    const key = new URL(req.url, 'http://x').pathname;
    if (req.method === 'PUT') {
      const body = await bodyOf(req);
      bucketObjects.set(key, { body, headers: req.headers });
      res.writeHead(200);
      res.end();
      return;
    }
    const got = bucketObjects.get(key);
    if (!got) {
      res.writeHead(404);
      res.end('no such key');
      return;
    }
    res.writeHead(200, { 'content-type': 'application/octet-stream' });
    res.end(got.body);
  });
  const dir = mkdtempSync(join(tmpdir(), 'peaket-f018-t3-'));
  const metrics = join(dir, 'metrics.prom');
  try {
    const copy = await runCli([
      '--copy', '--date', '2026-11-24',
      '--clickhouse', ch.base,
      '--bucket', `${bucket.base}/peaket-access-log-copy`,
      '--metrics', metrics,
    ]);
    assert.equal(copy.code, 0, `${copy.out}\n${copy.err}`);
    const parquetPut = bucketObjects.get('/peaket-access-log-copy/access_log/2026-11-24.parquet');
    assert.ok(parquetPut, 'Parquet PUT');
    assert.equal(parquetPut.headers['x-amz-object-lock-mode'], 'COMPLIANCE');
    assert.match(String(parquetPut.headers['x-amz-object-lock-retain-until-date']), /^\d{4}-\d{2}-\d{2}T/);
    assert.equal(parquetPut.headers['content-md5'], createHash('md5').update(parquet).digest('base64'));
    assert.equal(parquetPut.headers['x-amz-server-side-encryption'], 'aws:kms');
    const anchorPut = bucketObjects.get('/peaket-access-log-copy/access_log/2026-11-24.anchor.json');
    assert.ok(anchorPut, '앵커 PUT');
    const anchor = JSON.parse(anchorPut.body.toString());
    assert.equal(anchor.fileSha256, createHash('sha256').update(parquet).digest('hex'));
    assert.equal(anchor.objectLock, 'COMPLIANCE');
    const text = readFileSync(metrics, 'utf8');
    assert.match(text, /^access_log_export_last_success_timestamp \d+$/m);
    assert.match(text, /^access_log_export_rows 2$/m);

    // 앵커의 SHA를 바꾸면 복원은 파일을 넣지 않고 실패(1)한다.
    anchor.fileSha256 = '0'.repeat(64);
    bucketObjects.set('/peaket-access-log-copy/access_log/2026-11-24.anchor.json', { body: Buffer.from(JSON.stringify(anchor)), headers: {} });
    const restore = await runCli([
      '--restore', '--date', '2026-11-24',
      '--clickhouse', ch.base,
      '--bucket', `${bucket.base}/peaket-access-log-copy`,
      '--metrics', metrics,
    ]);
    assert.equal(restore.code, 1, `${restore.out}\n${restore.err}`);
    assert.match(restore.err, /SHA-256/);

    const missing = await runCli(['--copy', '--date', '2026-11-24']);
    assert.equal(missing.code, 2, '인자 누락은 2');
  } finally {
    ch.server.close();
    bucket.server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('OPS-070 T3 확인 불가 대조는 통과가 아니라 verifiable 0 지표를 남긴다', async () => {
  const ch = await listen(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const q = url.searchParams.get('query') ?? '';
    res.writeHead(200, { 'content-type': 'application/json' });
    if (q.includes('GROUP BY pod')) res.end(JSON.stringify({ data: [] }));
    else res.end(JSON.stringify({ data: [{ n: 0, seqs: [] }] }));
  });
  const prom = await listen(async (req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'success', data: { result: [] } }));
  });
  const dir = mkdtempSync(join(tmpdir(), 'peaket-f018-verify-'));
  const metrics = join(dir, 'metrics.prom');
  try {
    const r = await runCli(['--reconcile', '--clickhouse', ch.base, '--envoy', prom.base, '--metrics', metrics]);
    assert.equal(r.code, 1, '원천을 확인할 수 없으면 종료 1');
    const text = readFileSync(metrics, 'utf8');
    assert.match(text, /^access_log_reconcile_verifiable 0$/m);
    assert.match(text, /^access_log_shortfall_ratio 0$/m);
  } finally {
    ch.server.close();
    prom.server.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('OPS-070 T3 Object Lock 버킷 정책과 IAM 쓰기·복원 역할은 Terraform에만 있다', () => {
  const rel = 'infra/stacks/staging/observability.tf';
  assert.ok(exists(rel), `Terraform 파일이 없다: ${rel}`);
  const tf = read(rel);
  for (const token of [
    'object_lock_enabled = true',
    'aws_s3_bucket_object_lock_configuration',
    'mode = "COMPLIANCE"',
    'aws_s3_bucket_versioning',
    'aws_s3_bucket_server_side_encryption_configuration',
    'aws_s3_bucket_public_access_block',
    'aws_kms_key',
    'enable_observability_storage',
    'aws_iam_role" "access_log_export',
    'aws_iam_role" "access_log_restore',
    's3:PutObject',
    's3:GetObject',
    'aws:SecureTransport',
    's3:x-amz-server-side-encryption',
    'DenyDeleteOutsideLifecycle',
  ]) {
    assert.ok(tf.includes(token), `observability.tf: ${token}`);
  }
  assert.equal(/\b\d{12}\b/.test(tf), false, '12자리 AWS 계정 ID를 적지 않는다');
  assert.equal(/aws_iam_access_key/.test(tf), false, '정적 접근 키를 만들지 않는다');
});

test('OPS-070 T3 작업 전용 ClickHouse 읽기 사용자는 SELECT만 갖고 행 정책이 없다', () => {
  const rel = 'deploy/platform/observability/access-log/clickhouse/003_export_user.sql';
  assert.ok(exists(rel), `읽기 사용자 SQL이 없다: ${rel}`);
  const sql = read(rel);
  assert.match(sql, /CREATE USER IF NOT EXISTS al_export/);
  assert.match(sql, /GRANT SELECT ON access_log\.access_log TO al_export;/);
  assert.match(sql, /\$\{PEAKET_AL_EXPORT_PASSWORD\}/, '비밀 값은 파일에 두지 않는다');
  assert.equal(/ROW POLICY/i.test(sql), false, '대조·사본은 전체 행을 읽어야 한다');
  assert.equal(/GRANT (INSERT|ALTER|DROP|CREATE)/i.test(sql), false, '읽기 밖 권한을 주지 않는다');
});

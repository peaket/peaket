// OPS-275 ⑲ 접속기록 하루 탐지 배포 자리(T3) 정적 시험(ADR-0405 결정 5).
// CronJob·ExternalSecret·정책 ConfigMap이 ops-svc 이미지의 일회 진입점과 그 코드가 실제로 읽는 환경 값 이름에 맞는지,
// 앱 안 타이머와 겹치지 않는 조건, 경보 규칙이 지표 이름과 맞는지 본다. 클러스터·Docker 없이 파일만 읽는다.
// 실행(저장소 뿌리): node --test tools/ci/ops-275-t3.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, parseAllDocuments } from 'yaml';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const JOB = 'deploy/jobs/access-review.yaml';
const CLI_TS = 'services/ops-svc/src/jobs/access-review-sweep.ts';
const CONFIG_TS = 'services/ops-svc/src/modules/access-review/config.ts';
const MAIN_TS = 'services/ops-svc/src/main.ts';
const SIGNALS_TS = 'services/ops-svc/src/modules/access-review/adapters/prom-access-review-signals.ts';
const ALERTS = 'deploy/platform/observability/alerts/access-review.yaml';
const OPS_VALUES = 'deploy/workloads/ops-svc/values.yaml';
const PKG = 'services/ops-svc/package.json';
const PURGE_JOB = 'deploy/jobs/access-log-purge.yaml';
const PURGE_CLI_TS = 'services/ops-svc/src/jobs/access-log-purge.ts';
const PURGE_MIGRATION = 'services/ops-svc/migrations/0056_admin_data_access_purge.sql';

const read = (rel) => readFileSync(join(REPO, ...rel.split('/')), 'utf8');
const docs = (rel) => parseAllDocuments(read(rel)).map((d) => d.toJS()).filter(Boolean);
const one = (objects, kind, name) => {
  const found = objects.find((o) => o.kind === kind && o.metadata?.name === name);
  assert.ok(found, `${kind}/${name}가 없다`);
  return found;
};
const objects = docs(JOB);
const cron = one(objects, 'CronJob', 'access-review-sweep');
const pod = cron.spec.jobTemplate.spec.template.spec;
const container = pod.containers[0];
const envOf = (name) => container.env.find((e) => e.name === name);

test('OPS-275 ⑲ ① CronJob은 하루 한 번 01:00 KST, 동시 실행 금지, T4 전에는 멈춰 있고 시간 한도가 있다', () => {
  assert.equal(cron.spec.schedule, '0 16 * * *', '16:00 UTC = 01:00 KST');
  assert.equal(cron.spec.timeZone, 'Etc/UTC');
  assert.equal(cron.spec.concurrencyPolicy, 'Forbid');
  assert.equal(cron.spec.suspend, true, 'T4 전에는 멈춰 있다');
  assert.ok(cron.spec.jobTemplate.spec.activeDeadlineSeconds > 0 && cron.spec.jobTemplate.spec.activeDeadlineSeconds <= 3600, '시간 한도');
  assert.equal(pod.restartPolicy, 'Never', '실패는 Job 재시도(backoffLimit)로만 다시 한다');
  assert.equal(pod.automountServiceAccountToken, false, '쿠버네티스 API를 부르지 않는다');
  assert.deepEqual(pod.nodeSelector, { 'peaket.io/pool': 'ops' }, '관제 풀');
  assert.equal(pod.securityContext.runAsNonRoot, true);
  assert.equal(container.securityContext.readOnlyRootFilesystem, true);
  assert.deepEqual(container.securityContext.capabilities.drop, ['ALL']);
  assert.notEqual(container.image.split(':').at(-1), 'latest', 'latest 금지');
});

test('OPS-275 ⑲ ② 명령은 ops-svc 이미지의 일회 진입점이고 package.json 스크립트·원본 파일과 같다', () => {
  assert.ok(container.image.startsWith('ghcr.io/peaket/ops-svc:'), 'ops-svc 이미지');
  assert.deepEqual(container.command, ['node', '--import', '@peaket/platform/telemetry/register', 'dist/jobs/access-review-sweep.js']);
  assert.equal(container.workingDir, '/app', '이미지 WORKDIR');
  assert.ok(existsSync(join(REPO, ...CLI_TS.split('/'))), `${CLI_TS}가 없다`);
  const scripts = JSON.parse(read(PKG)).scripts;
  assert.equal(scripts['access-review:sweep'], container.command.join(' '), 'package.json 스크립트와 같은 명령');
  assert.match(read('services/ops-svc/Dockerfile'), /WORKDIR \/app/);
});

test('OPS-275 ⑲ ③ 환경 값 이름이 코드가 읽는 이름과 같고, 비밀은 ExternalSecret에서·정책은 ConfigMap에서 온다', () => {
  const cli = read(CLI_TS);
  const config = read(CONFIG_TS);
  for (const name of ['PEAKET_DATABASE_URL', 'PEAKET_IDENTITY_GRPC_URL']) {
    assert.ok(envOf(name), `${name} 환경 값이 없다`);
    assert.ok(cli.includes(`env.${name}`), `${CLI_TS}가 ${name}을 읽지 않는다`);
  }
  for (const name of ['PEAKET_ACCESS_REVIEW_WORK_SCHEDULE', 'PEAKET_OPS_ALLOWED_IPS']) assert.ok(config.includes(`env.${name}`), `${CONFIG_TS}가 ${name}을 읽지 않는다`);

  const dsn = envOf('PEAKET_DATABASE_URL').valueFrom.secretKeyRef;
  const secret = one(objects, 'ExternalSecret', 'ops-access-review-secrets');
  assert.equal(dsn.name, secret.spec.target.name, 'Secret 이름');
  assert.ok(secret.spec.data.some((d) => d.secretKey === dsn.key), 'Secret 키');
  assert.equal(envOf('PEAKET_DATABASE_URL').value, undefined, 'DSN을 매니페스트에 직접 두지 않는다');

  const policy = one(objects, 'ConfigMap', 'access-review-policy');
  const fromPolicy = { PEAKET_ACCESS_REVIEW_WORK_SCHEDULE: 'workSchedule', PEAKET_OPS_ALLOWED_IPS: 'allowedCidrs' };
  for (const [name, key] of Object.entries(fromPolicy)) {
    const ref = envOf(name)?.valueFrom?.configMapKeyRef;
    assert.ok(ref, `${name}은 ConfigMap에서 온다`);
    assert.equal(ref.name, 'access-review-policy');
    assert.equal(ref.key, key);
    // 운영 값은 <운영 전 지정>이라 저장소에는 비운다(비면 그 규칙은 건너뛰고 실행 기록에 남는다)
    assert.equal(policy.data[key], '', `${key}는 저장소에서 비어 있다`);
  }
  for (const o of objects) assert.equal(o.metadata.namespace, 'platform', `${o.kind}/${o.metadata.name}의 네임스페이스`);
});

test('OPS-275 ⑲ ④ 앱 안 타이머와 겹치지 않는다: CronJob을 켜면 ops-svc가 PEAKET_ACCESS_REVIEW_RUNNER=cronjob이어야 한다', () => {
  const main = read(MAIN_TS);
  assert.match(main, /accessReviewRunnerFromEnv\(process\.env\)/, 'main이 실행 방식을 환경 값으로 고른다');
  assert.match(main, /accessReviewRunner === 'IN_PROCESS'/, 'IN_PROCESS일 때만 앱 안 타이머를 만든다');
  assert.match(read(CONFIG_TS), /PEAKET_ACCESS_REVIEW_RUNNER\?\.trim\(\)\.toLowerCase\(\) === 'cronjob'/);
  const runner = parse(read(OPS_VALUES)).service?.env?.PEAKET_ACCESS_REVIEW_RUNNER;
  if (cron.spec.suspend !== true) assert.equal(runner, 'cronjob', 'CronJob을 켰으면 ops-svc 앱 안 타이머를 끈다');
  else assert.notEqual(runner, 'cronjob', 'CronJob이 멈춘 동안 앱 안 타이머까지 끄면 탐지가 돌지 않는다');
});

test('OPS-275 ⑲ ⑤ 경보 규칙의 지표 이름은 ops-svc가 내는 이름이고, 탐지는 SEV3·파기는 SEV2다', () => {
  const signals = read(SIGNALS_TS);
  const rules = docs(ALERTS).flatMap((d) => d.spec.groups.flatMap((g) => g.rules));
  assert.deepEqual(rules.map((r) => r.alert).sort(), [
    'access_review_overdue',
    'access_review_sweep_failed',
    'access_review_sweep_stale',
    'admin_data_access_purge_failed',
    'admin_data_access_purge_stale',
  ]);
  for (const name of [
    'access_review_overdue',
    'access_review_sweep_last_success_timestamp_seconds',
    'access_review_sweep_runs_total',
    'admin_data_access_purge_last_success_timestamp_seconds',
    'admin_data_access_purge_runs_total',
  ]) {
    assert.ok(rules.some((r) => r.expr.includes(name)), `경보가 ${name}을 쓰지 않는다`);
    assert.ok(signals.includes(`name: '${name}'`), `${SIGNALS_TS}가 ${name}을 내지 않는다`);
  }
  for (const r of rules) {
    assert.equal(r.labels.severity, r.alert.startsWith('admin_data_access_purge') ? 'sev2' : 'sev3', `${r.alert} severity`);
    assert.ok(r.annotations.runbook_url.endsWith('RB-21.md'), `${r.alert} 런북`);
  }
});

test('OPS-275 ⑲ ⑥ 파기 CronJob은 드라이런으로 시작하고, 전용 로그인 역할 DSN·일회 진입점·코드가 읽는 이름과 맞다', () => {
  const purge = docs(PURGE_JOB);
  const job = one(purge, 'CronJob', 'access-log-purge');
  const c = job.spec.jobTemplate.spec.template.spec.containers[0];
  const env = (name) => c.env.find((e) => e.name === name);
  assert.equal(job.spec.concurrencyPolicy, 'Forbid');
  assert.equal(job.spec.suspend, true, 'T4 전에는 멈춰 있다');
  assert.equal(job.spec.timeZone, 'Etc/UTC');
  assert.deepEqual(c.command, ['node', '--import', '@peaket/platform/telemetry/register', 'dist/jobs/access-log-purge.js']);
  assert.equal(JSON.parse(read(PKG)).scripts['access-log:purge'], c.command.join(' '));
  assert.equal(env('PEAKET_ACCESS_LOG_PURGE_DRY_RUN')?.value, 'true', '첫 배포는 드라이런');
  const cli = read(PURGE_CLI_TS);
  for (const name of ['PEAKET_AUDIT_PURGE_DATABASE_URL', 'PEAKET_ACCESS_LOG_PURGE_DRY_RUN']) assert.ok(cli.includes(`env.${name}`), `${PURGE_CLI_TS}가 ${name}을 읽지 않는다`);
  assert.match(cli, /setRole: true/, '트랜잭션마다 ops_audit_purge로 바꾼다');
  const dsn = env('PEAKET_AUDIT_PURGE_DATABASE_URL').valueFrom.secretKeyRef;
  const secret = one(purge, 'ExternalSecret', 'ops-audit-purge-secrets');
  assert.equal(dsn.name, secret.spec.target.name);
  assert.ok(secret.spec.data.some((d) => d.secretKey === dsn.key));
  // 제출 파일의 바이트도 지우므로 버킷과 전용 서비스 계정이 있다(ADR-0579)
  assert.ok(env('PEAKET_COMPLIANCE_BUCKET') && cli.includes('env.PEAKET_COMPLIANCE_BUCKET'));
  assert.equal(job.spec.jobTemplate.spec.template.spec.serviceAccountName, one(purge, 'ServiceAccount', 'access-log-purge').metadata.name);
  // 파기 DSN은 탐지 DSN(ops_app)과 다른 비밀이다
  assert.notEqual(secret.spec.data[0].remoteRef.key, one(objects, 'ExternalSecret', 'ops-access-review-secrets').spec.data[0].remoteRef.key);
  assert.match(read(PURGE_MIGRATION), /GRANT ops_audit_purge TO ops_audit_purge_login/);
});

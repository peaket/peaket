// CI 가지 신호 경보·수집 Job 정적 시험(F-01-11-pipeline, OPS-140).
// 정본: 소유자 결정 B-1(2026-12-11), docs/review/plans/F-01-11-pipeline.md §4.1~§4.3,
//       docs/observability.md §5 SEV3, ADR-0441(Pushgateway 밀기 꼴), docs/security/secrets-and-keys.md(읽기 토큰).
// - 경보 둘: ci_branch_broken_30m(30분 초과), ci_signal_stale(15분 끊김·지표 없음) — SEV3·kind change·런북/대시보드 URL
// - Job: 5분마다, suspend true, 읽기 전용 토큰은 ExternalSecret으로만, Pushgateway URL은 상수
// 비밀 값은 파일에 없다. 실행(저장소 뿌리): node --test tools/ci/ci-signal.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAllDocuments } from 'yaml';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const RULES = join(REPO, 'deploy', 'platform', 'observability', 'alerts', 'ci-signal.yaml');
const JOB = join(REPO, 'deploy', 'jobs', 'ci-signal-scan.yaml');
const README = join(REPO, 'deploy', 'jobs', 'README.md');
const RUNBOOK = join(REPO, 'docs', 'runbooks', 'RB-43.md');

const read = (file) => {
  assert.ok(existsSync(file), `${file}가 없다`);
  return readFileSync(file, 'utf8');
};

function docs(file) {
  return parseAllDocuments(read(file))
    .map((d) => d.toJS())
    .filter(Boolean);
}

test('CI 경보 둘은 SEV3 change이고 식·for·런북·대시보드가 정본과 같다', () => {
  const out = docs(RULES);
  assert.equal(out.length, 1, 'PrometheusRule 하나');
  const rule = out[0];
  assert.equal(rule.apiVersion, 'monitoring.coreos.com/v1');
  assert.equal(rule.kind, 'PrometheusRule');
  assert.equal(rule.metadata?.name, 'ci-signal');
  assert.equal(rule.metadata?.namespace, 'observability');
  const group = rule.spec?.groups?.[0];
  assert.equal(rule.spec?.groups?.length, 1);
  assert.equal(group.name, 'ci-signal');
  const by = (name) => {
    const hits = (group.rules ?? []).filter((r) => r.alert === name);
    assert.equal(hits.length, 1, `${name} 경보가 하나가 아니다(${hits.length})`);
    return hits[0];
  };
  const broken = by('ci_branch_broken_30m');
  assert.equal(String(broken.expr).replace(/\s+/g, ' '), 'ci_branch_failing_seconds > 1800');
  assert.equal(String(broken.for), '1m');
  assert.equal(broken.labels?.severity, 'sev3');
  assert.equal(broken.labels?.kind, 'change');
  assert.match(String(broken.annotations?.runbook_url), /RB-43\.md$/);
  assert.match(String(broken.annotations?.dashboard_url), /^\/d\/peaket-observability-pipeline$/);
  const stale = by('ci_signal_stale');
  assert.match(String(stale.expr), /time\(\) - ci_signal_last_success_timestamp_seconds > 900/);
  assert.match(String(stale.expr), /absent\(ci_signal_last_success_timestamp_seconds\)/);
  assert.equal(String(stale.for), '5m');
  assert.equal(stale.labels?.severity, 'sev3');
  assert.equal(stale.labels?.kind, 'change');
  assert.match(String(stale.annotations?.runbook_url), /RB-43\.md$/);
  for (const r of [broken, stale]) {
    assert.ok(String(r.annotations?.summary ?? '').trim(), `${r.alert}: summary가 비었다`);
    assert.ok(String(r.annotations?.description ?? '').trim(), `${r.alert}: description이 비었다`);
    assert.ok(String(r.annotations?.runbook_url ?? '').trim(), `${r.alert}: runbook_url이 비었다`);
    assert.ok(String(r.annotations?.dashboard_url ?? '').trim(), `${r.alert}: dashboard_url이 비었다`);
  }
});

test('CI 신호 Job은 5분마다 멈춘 채 돌 준비만 하고 읽기 토큰은 Secret으로만 받는다', () => {
  const out = docs(JOB);
  const one = (kind) => {
    const hits = out.filter((d) => d.kind === kind);
    assert.equal(hits.length, 1, `${kind}가 하나가 아니다(${hits.length})`);
    return hits[0];
  };
  const secret = one('ExternalSecret');
  assert.equal(secret.metadata?.name, 'ci-signal-scan-secrets');
  assert.equal(secret.metadata?.namespace, 'platform');
  const data = new Map((secret.spec?.data ?? []).map((d) => [d.secretKey, d.remoteRef?.key]));
  assert.equal(data.get('PEAKET_CI_SIGNAL_TOKEN'), 'peaket/ci-signal/github-token');
  const sa = one('ServiceAccount');
  assert.equal(sa.metadata?.name, 'ci-signal-scan');
  const cron = one('CronJob');
  assert.equal(cron.metadata?.name, 'ci-signal-scan');
  assert.equal(cron.metadata?.namespace, 'platform');
  assert.equal(cron.spec?.schedule, '*/5 * * * *');
  assert.equal(cron.spec?.timeZone, 'Etc/UTC');
  assert.equal(cron.spec?.concurrencyPolicy, 'Forbid');
  assert.equal(cron.spec?.suspend, true, 'T4 전에는 suspend: true다');
  const pod = cron.spec?.jobTemplate?.spec?.template?.spec;
  assert.equal(pod?.restartPolicy, 'Never');
  assert.equal(pod?.serviceAccountName, 'ci-signal-scan');
  assert.equal(pod?.automountServiceAccountToken, false);
  const container = pod?.containers?.[0];
  assert.ok(container, '컨테이너가 없다');
  assert.equal(container.image, 'ghcr.io/peaket/ops-svc:0.1.0');
  assert.deepEqual(container.command, ['node', '--import', '@peaket/platform/telemetry/register', 'dist/jobs/ci-signal-scan.js']);
  const env = new Map((container.env ?? []).map((e) => [e.name, e]));
  assert.equal(env.get('PEAKET_PUSHGATEWAY_URL')?.value, 'http://prometheus-pushgateway.observability.svc:9091');
  assert.equal(env.get('PEAKET_GITHUB_REPOS')?.value, 'peaket/peaket');
  assert.equal(env.get('PEAKET_CI_BRANCHES')?.value, 'develop,main');
  assert.equal(env.get('PEAKET_CI_RELEASE_PREFIXES')?.value, 'release/');
  assert.equal(env.get('PEAKET_CI_SIGNAL_TOKEN')?.value, undefined, '토큰 값을 직접 넣었다');
  assert.equal(env.get('PEAKET_CI_SIGNAL_TOKEN')?.valueFrom?.secretKeyRef?.name, 'ci-signal-scan-secrets');
  assert.equal(env.get('PEAKET_CI_SIGNAL_TOKEN')?.valueFrom?.secretKeyRef?.key, 'PEAKET_CI_SIGNAL_TOKEN');
  assert.equal(container.securityContext?.readOnlyRootFilesystem, true);
  assert.equal(container.securityContext?.allowPrivilegeEscalation, false);
  assert.equal(container.securityContext?.capabilities?.drop?.[0], 'ALL');
});

test('Job 설명서와 런북이 있고 비밀 값 꼴이 파일에 없다', () => {
  const readme = read(README);
  assert.match(readme, /ci-signal-scan/);
  assert.match(readme, /끝 코드 0/);
  assert.match(readme, /끝 코드 1/);
  assert.match(readme, /끝 코드 2/);
  const runbook = read(RUNBOOK);
  assert.match(runbook, /ci_branch_broken_30m/);
  assert.match(runbook, /ci_signal_stale/);
  for (const file of [RULES, JOB]) {
    const text = read(file);
    assert.doesNotMatch(text, /ghp_[A-Za-z0-9]{20,}/, `${file}에 GitHub 토큰 꼴이 있다`);
    assert.doesNotMatch(text, /github_pat_[A-Za-z0-9_]{20,}/, `${file}에 세밀 토큰 꼴이 있다`);
    assert.doesNotMatch(text, /PEAKET_CI_SIGNAL_TOKEN:\s*[^\s]/, `${file}에 토큰 값이 있다`);
  }
});

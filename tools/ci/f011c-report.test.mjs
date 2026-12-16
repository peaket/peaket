// F011C ⑦ 월간 경보 위생 보고 CronJob·ExternalSecret·ServiceAccount·메시 정적 시험(F-01-11-close 계획 §3.2·§4).
// 정본: docs/observability.md §5 454행, docs/features/control-tower.md §8·§13, docs/security/secrets-and-keys.md(GitHub 앱 개인 키·토큰),
//       docs/devops.md §5.2(T4 전 suspend), docs/api/guidelines.md(내부 경로는 계약 밖).
// 계획 §3.2: deploy/jobs/alert-hygiene-report.yaml — CronJob alert-hygiene-report(platform, "0 0 1 * *" UTC=1일 09:00 KST,
//   timeZone Etc/UTC, concurrencyPolicy Forbid, suspend true, restartPolicy Never), ServiceAccount alert-hygiene-report,
//   ExternalSecret alert-hygiene-report-secrets(PEAKET_ALERT_HYGIENE_TOKEN·GitHub 앱 개인 키), 이미지 ghcr.io/peaket/ops-svc:0.1.0,
//   명령 dist/jobs/alert-hygiene-report.js, 환경 PEAKET_OPS_ALERT_HYGIENE_URL·PEAKET_GITHUB_*·HOME=/tmp.
//   deploy/platform/mesh/port-allow.yaml에 주체 cluster.local/ns/platform/sa/alert-hygiene-report와 메시 없는 고르개를 더하고
//   ops-svc.rest.callers에 넣는다. 생성물은 mesh-policies.mjs --write로만 만든다.
// 비밀 값은 파일에 쓰지 않는다(경로·키 이름만).
// 실행(저장소 뿌리): node --test tools/ci/f011c-report.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, parseAllDocuments } from 'yaml';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const FILE = join(REPO, 'deploy', 'jobs', 'alert-hygiene-report.yaml');
const README = join(REPO, 'deploy', 'jobs', 'README.md');
const SOURCE = join(REPO, 'deploy', 'platform', 'mesh', 'port-allow.yaml');
const POLICIES = join(REPO, 'deploy', 'platform', 'mesh', 'policies.yaml');
const MESHLESS = join(REPO, 'deploy', 'platform', 'mesh', 'meshless-networkpolicies.yaml');
const MESH_CLI = join(REPO, 'tools', 'ci', 'mesh-policies.mjs');

function docs() {
  assert.ok(existsSync(FILE), 'deploy/jobs/alert-hygiene-report.yaml이 없다');
  const out = parseAllDocuments(readFileSync(FILE, 'utf8'))
    .map((d) => d.toJS())
    .filter(Boolean);
  assert.ok(out.length >= 3, `문서가 셋 이상이 아니다(${out.length})`);
  return out;
}
/** 그 종류·이름의 문서가 꼭 하나인지 확인하고 돌려준다(같은 이름이 둘이면 어느 것을 보는지 모른다) */
const one = (kind, name) => {
  const hits = docs().filter((d) => d.kind === kind && d.metadata?.name === name);
  assert.equal(hits.length, 1, `${kind} ${name}이 하나가 아니다(${hits.length})`);
  return hits[0];
};
/** 컨테이너 환경 변수를 이름으로 찾는 표 */
const envOf = (cron) => {
  const container = cron.spec.jobTemplate.spec.template.spec.containers?.[0];
  assert.ok(container, 'CronJob에 컨테이너가 없다');
  return new Map((container.env ?? []).map((e) => [e.name, e]));
};
/** 비밀 값은 직접 넣지 않고 Secret 키 참조로만 받는지 본다. 키 이름은 환경 변수 이름과 같다 */
const secretRef = (entry, name) => {
  assert.equal(entry?.valueFrom?.secretKeyRef?.name, name, `${entry?.name}: Secret 이름`);
  assert.equal(entry?.valueFrom?.secretKeyRef?.key, entry?.name, `${entry?.name}: Secret 키`);
  assert.equal(entry?.value, undefined, `${entry?.name}: 값을 직접 넣었다`);
};

test('F011C ⑦-1 CronJob은 platform의 1일 09:00 KST·Forbid·suspend true이고 restartPolicy Never는 파드 템플릿에만 있으며 ops-svc 일회 진입점을 부른다', () => {
  const cron = one('CronJob', 'alert-hygiene-report');
  assert.equal(cron.apiVersion, 'batch/v1');
  assert.equal(cron.metadata.namespace, 'platform');
  assert.equal(cron.metadata.labels?.['app.kubernetes.io/name'], 'alert-hygiene-report');
  assert.equal(cron.metadata.labels?.['app.kubernetes.io/part-of'], 'peaket');
  assert.equal(cron.spec.schedule, '0 0 1 * *');
  assert.equal(cron.spec.timeZone, 'Etc/UTC');
  assert.equal(cron.spec.concurrencyPolicy, 'Forbid');
  // T4(GitHub 앱 키·Secrets Manager·운영 이슈 저장소) 전에는 멈춰 둔다(계획 §2 '넣지 않는다')
  assert.equal(cron.spec.suspend, true);
  const job = cron.spec.jobTemplate.spec;
  // Kubernetes에서 restartPolicy는 파드 템플릿(template.spec)에만 있다. JobTemplate.spec에 두면 API 서버가 모르는 필드로 거절한다
  assert.equal(job.template.spec.restartPolicy, 'Never');
  assert.ok(!('restartPolicy' in job), 'restartPolicy를 jobTemplate.spec(잘못된 자리)에 두었다');
  assert.ok(Number.isInteger(job.backoffLimit) && job.backoffLimit >= 0, `backoffLimit ${job.backoffLimit}`);
  assert.ok(Number.isInteger(job.activeDeadlineSeconds) && job.activeDeadlineSeconds > 0, `activeDeadlineSeconds ${job.activeDeadlineSeconds}`);
  const pod = job.template.spec;
  assert.equal(pod.serviceAccountName, 'alert-hygiene-report');
  assert.equal(pod.containers.length, 1);
  const c = pod.containers[0];
  assert.equal(c.name, 'alert-hygiene-report');
  assert.equal(c.image, 'ghcr.io/peaket/ops-svc:0.1.0');
  assert.ok(Array.isArray(c.command), 'command가 목록이 아니다');
  assert.equal(c.command[0], 'node');
  assert.ok(c.command.includes('dist/jobs/alert-hygiene-report.js'), `명령: ${c.command.join(' ')}`);
  assert.ok(c.command.includes('--import') && c.command.includes('@peaket/platform/telemetry/register'), `명령: ${c.command.join(' ')}`);
  for (const [k, v] of Object.entries(c.securityContext ?? {})) assert.ok(v === false || v === true || typeof v === 'object' || typeof v === 'string', k);
  assert.equal(c.securityContext?.allowPrivilegeEscalation, false);
  assert.equal(c.securityContext?.readOnlyRootFilesystem, true);
});

test('F011C ⑦-2 환경 값은 내부 경로·GitHub 저장소/API·HOME뿐이고 비밀 넷은 alert-hygiene-report-secrets의 키를 참조한다', () => {
  const cron = one('CronJob', 'alert-hygiene-report');
  const env = envOf(cron);
  assert.equal(env.get('PEAKET_OPS_ALERT_HYGIENE_URL')?.value, 'http://ops-svc.core.svc.cluster.local:8080/internal/v1/ops-alerts/hygiene');
  assert.equal(env.get('PEAKET_GITHUB_REPOSITORY')?.value, 'peaket/peaket');
  assert.equal(env.get('PEAKET_GITHUB_API_URL')?.value, 'https://api.github.com');
  assert.equal(env.get('HOME')?.value, '/tmp');
  assert.equal(env.get('PEAKET_ENV')?.value, 'prod');
  for (const name of ['PEAKET_ALERT_HYGIENE_TOKEN', 'PEAKET_GITHUB_APP_ID', 'PEAKET_GITHUB_INSTALLATION_ID', 'PEAKET_GITHUB_APP_PRIVATE_KEY']) {
    secretRef(env.get(name), 'alert-hygiene-report-secrets');
  }
  const text = readFileSync(FILE, 'utf8');
  assert.doesNotMatch(text, /-----BEGIN|PRIVATE KEY-----/, '개인 키를 파일에 넣었다');
  assert.doesNotMatch(text, /(password|passwd|secret|token|api[_-]?key)\s*[:=]\s*['"]?[A-Za-z0-9+/_=-]{8,}/i, '비밀 값을 파일에 넣었다');
});

test('F011C ⑦-3 ExternalSecret과 ServiceAccount가 platform에 있고, 비밀 경로만 가리키며 GitHub 앱 개인 키·토큰을 담는다', () => {
  const es = one('ExternalSecret', 'alert-hygiene-report-secrets');
  assert.equal(es.apiVersion, 'external-secrets.io/v1');
  assert.equal(es.metadata.namespace, 'platform');
  assert.deepEqual(es.spec.secretStoreRef, { kind: 'ClusterSecretStore', name: 'peaket-secrets' });
  assert.equal(es.spec.target?.name, 'alert-hygiene-report-secrets');
  assert.equal(es.spec.target?.creationPolicy, 'Owner');
  const keys = (es.spec.data ?? []).map((d) => d.secretKey).sort();
  assert.deepEqual(keys, ['PEAKET_ALERT_HYGIENE_TOKEN', 'PEAKET_GITHUB_APP_ID', 'PEAKET_GITHUB_APP_PRIVATE_KEY', 'PEAKET_GITHUB_INSTALLATION_ID']);
  for (const d of es.spec.data) {
    assert.ok(typeof d.remoteRef?.key === 'string' && d.remoteRef.key.trim() !== '', `${d.secretKey}: 원격 경로가 없다`);
    assert.equal(d.remoteRef?.property, undefined, `${d.secretKey}: property는 쓰지 않는다`);
  }
  const sa = one('ServiceAccount', 'alert-hygiene-report');
  assert.equal(sa.metadata.namespace, 'platform');
  assert.equal(sa.metadata.labels?.['app.kubernetes.io/name'], 'alert-hygiene-report');
  assert.notEqual(sa.automountServiceAccountToken, true, 'Kubernetes API를 쓰지 않는다');
});

test('F011C ⑦-4 jobs README에 한 줄이 있고 메시 원천·생성물·ops-svc REST callers에 alert-hygiene-report가 있다', () => {
  const readme = readFileSync(README, 'utf8');
  const line = readme.split(/\r?\n/).find((l) => l.includes('alert-hygiene-report'));
  assert.ok(line, 'deploy/jobs/README.md에 alert-hygiene-report 줄이 없다');
  assert.match(line, /suspend|T4|위생/);

  const src = parse(readFileSync(SOURCE, 'utf8'));
  assert.deepEqual(src.callers?.['alert-hygiene-report'], {
    principal: 'cluster.local/ns/platform/sa/alert-hygiene-report',
    meshless: { namespace: 'platform', podLabels: { 'app.kubernetes.io/name': 'alert-hygiene-report' } },
  });
  assert.ok(src.workloads?.['ops-svc']?.ports?.rest?.callers?.includes('alert-hygiene-report'), 'ops-svc REST callers에 없다');
  // 생성물은 원천과 같아야 한다(손으로 고치지 않는다)
  const r = spawnSync(process.execPath, [MESH_CLI, '--check'], { encoding: 'utf8', cwd: REPO });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
  for (const f of [POLICIES, MESHLESS]) {
    assert.ok(existsSync(f), `${f}가 없다`);
    assert.ok(readFileSync(f, 'utf8').includes('alert-hygiene-report'), `${f}에 alert-hygiene-report가 없다`);
  }
});

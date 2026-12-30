// F-02-3 변경 동결 배포 자리(T3, OPS-320) 정적 시험.
// CronJob 둘·ServiceAccount·RBAC·ConfigMap 마운트가 이미지의 calendar/guard 명령과
// freeze-calendar가 실제로 읽는 환경 변수 이름에 맞는지 본다. 클러스터·AWS·Docker 없이 파일만 읽는다.
// 실행(저장소 루트): node --test tools/ci/f02-3-t3.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAllDocuments } from 'yaml';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CALENDAR = 'deploy/jobs/freeze-calendar.yaml';
const GUARD = 'deploy/jobs/freeze-guard.yaml';
const RBAC = 'deploy/jobs/freeze-rbac.yaml';
const DATA = 'deploy/jobs/freeze-data.yaml';
const RULES = 'deploy/platform/observability/rules/freeze.yaml';
const CALENDAR_TS = 'services/freeze-calendar/src/calendar.ts';
const MAIN_TS = 'services/freeze-calendar/src/main.ts';
const CONFIG_TS = 'services/freeze-calendar/src/config.ts';

const read = (rel) => readFileSync(join(REPO, ...rel.split('/')), 'utf8');
const exists = (rel) => existsSync(join(REPO, ...rel.split('/')));
const docs = (rel) => parseAllDocuments(read(rel)).map((d) => d.toJS()).filter(Boolean);
const one = (objects, kind, name) => {
  const found = objects.find((o) => o.kind === kind && o.metadata?.name === name);
  assert.ok(found, `${kind}/${name}가 없다`);
  return found;
};
const cron = (rel) => one(docs(rel), 'CronJob', rel.endsWith('freeze-calendar.yaml') ? 'freeze-calendar' : 'freeze-guard');
const podOf = (c) => c.spec.jobTemplate.spec.template.spec;
const envOf = (c) => Object.fromEntries((podOf(c).containers[0].env ?? []).map((e) => [e.name, e.value]));

test('F023-DEPLOY ① freeze-calendar CronJob은 10분마다 calendar 명령을 관제 풀에서 부르고 산출물 경로 값을 받는다', () => {
  const c = cron(CALENDAR);
  assert.equal(c.spec.schedule, '*/10 * * * *', '10분 주기');
  assert.equal(c.spec.timeZone, 'Etc/UTC', 'UTC');
  assert.equal(c.spec.concurrencyPolicy, 'Forbid', '동시 실행 금지');
  assert.equal(c.spec.suspend, true, 'T4 전에는 멈춰 있다');
  assert.equal(c.spec.startingDeadlineSeconds, 300, '시작 기한 5분');
  assert.equal(c.spec.jobTemplate.spec.activeDeadlineSeconds, 540, '10분 안에 끝낸다');
  assert.equal(c.spec.jobTemplate.spec.backoffLimit, 1, '한 번만 다시 시도');

  const pod = podOf(c);
  assert.equal(pod.serviceAccountName, 'freeze-calendar');
  assert.equal(pod.automountServiceAccountToken, true, 'Pod Identity가 쓸 서비스 계정 토큰');
  assert.equal(pod.priorityClassName, 'peaket-control');
  assert.deepEqual(pod.nodeSelector, { 'peaket.io/pool': 'ops' }, '관제·시스템 풀');
  assert.ok(pod.tolerations.some((t) => t.key === 'peaket.io/pool' && t.value === 'ops' && t.effect === 'NoSchedule'));

  const container = pod.containers[0];
  assert.equal(container.name, 'freeze-calendar');
  assert.equal(container.image, 'ghcr.io/peaket/freeze-calendar:0.1.0', '가드와 같은 이미지');
  assert.notEqual(container.image.split(':').at(-1), 'latest', 'latest 금지');
  assert.deepEqual(container.command, ['node', '/app/dist/main.js'], '이미지의 시작 파일');
  assert.deepEqual(container.args, ['calendar'], 'main의 calendar 명령');

  const env = envOf(c);
  assert.equal(env.PEAKET_ENV, 'prod', 'Kyverno가 직접 값을 본다');
  assert.match(String(env.NODE_OPTIONS), /--disable-sigusr1/);
  assert.equal(env.PEAKET_FREEZE_ROOT, '/workspace');
  assert.ok(env.PEAKET_FREEZE_SCHEDULE_BUCKET, 'S3 버킷');
  assert.equal(env.PEAKET_FREEZE_SCHEDULE_KEY, 'ops-calendar/upcoming-onsales.json');
  assert.equal(env.PEAKET_FREEZE_CALENDAR_FILE, '/workspace/deploy/calendar/freeze.json');
  assert.equal(env.PEAKET_FREEZE_RENDER_DIR, '/workspace/deploy/calendar/rendered');
  assert.equal(env.PEAKET_FREEZE_SCHEDULE_FILE, undefined, '운영은 로컬 파일을 읽지 않는다');

  const mount = (container.volumeMounts ?? []).find((m) => m.mountPath === '/workspace/deploy/calendar');
  assert.ok(mount, '산출물 볼륨 마운트');
  const volume = pod.volumes.find((v) => v.name === mount.name);
  assert.ok(volume?.emptyDir, 'T4 Git writer 전에는 임시 볼륨');
});

test('F023-DEPLOY ② freeze-guard CronJob은 1분마다 guard 명령을 부르고 달력 ConfigMap을 마운트하며 T4 전에는 멈춰 있다', () => {
  const c = cron(GUARD);
  assert.equal(c.spec.schedule, '* * * * *', '1분 주기');
  assert.equal(c.spec.timeZone, 'Etc/UTC', 'UTC');
  assert.equal(c.spec.concurrencyPolicy, 'Forbid', '동시 실행 금지');
  assert.equal(c.spec.suspend, true, 'T4 전에는 멈춰 있다');
  assert.equal(c.spec.startingDeadlineSeconds, 30, '1분 안에 시작한다');
  assert.equal(c.spec.jobTemplate.spec.activeDeadlineSeconds, 55, '1분을 넘기지 않는다');
  assert.equal(c.spec.jobTemplate.spec.backoffLimit, 0, '같은 분에 다시 돌지 않는다');

  const pod = podOf(c);
  assert.equal(pod.serviceAccountName, 'freeze-guard');
  assert.equal(pod.automountServiceAccountToken, true);
  assert.equal(pod.priorityClassName, 'peaket-control');
  assert.deepEqual(pod.nodeSelector, { 'peaket.io/pool': 'ops' });
  assert.ok(pod.tolerations.some((t) => t.key === 'peaket.io/pool' && t.value === 'ops' && t.effect === 'NoSchedule'));

  const container = pod.containers[0];
  assert.equal(container.name, 'freeze-guard');
  assert.equal(container.image, 'ghcr.io/peaket/freeze-calendar:0.1.0', '달력과 같은 이미지');
  assert.deepEqual(container.command, ['node', '/app/dist/main.js']);
  assert.deepEqual(container.args, ['guard'], 'main의 guard 명령');

  const env = envOf(c);
  assert.equal(env.PEAKET_ENV, 'prod');
  assert.match(String(env.NODE_OPTIONS), /--disable-sigusr1/);
  assert.equal(env.PEAKET_FREEZE_ROOT, '/workspace');
  assert.equal(env.PEAKET_FREEZE_CALENDAR_FILE, '/etc/peaket/freeze/freeze.json');
  assert.equal(env.PEAKET_FREEZE_ROLLOUTS_FILE, '/etc/peaket/freeze/rollouts.json');

  const mount = (container.volumeMounts ?? []).find((m) => m.mountPath === '/etc/peaket/freeze');
  assert.ok(mount, '달력 ConfigMap 마운트 자리');
  assert.equal(mount.readOnly, true, '달력은 읽기만 한다');
  const volume = pod.volumes.find((v) => v.name === mount.name);
  assert.equal(volume?.configMap?.name, 'freeze-calendar-data');

  const data = one(docs(DATA), 'ConfigMap', 'freeze-calendar-data');
  assert.deepEqual(Object.keys(data.data), ['freeze.json'], '달력만 둔다');
  assert.equal(data.data['rollouts.json'], undefined, '빈 롤아웃 목록을 두어 조용히 0건으로 통과시키지 않는다');
  const calendar = JSON.parse(data.data['freeze.json']);
  assert.equal(calendar.schemaVersion, 1);
  assert.deepEqual(calendar.windows, []);

  const jobsApp = docs('deploy/projects/applicationsets.yaml').find((o) => o.kind === 'Application' && o.metadata?.name === 'peaket-jobs');
  assert.ok(jobsApp, 'peaket-jobs Application');
  assert.equal(jobsApp.spec.source.path, 'deploy/jobs');
  assert.equal(jobsApp.spec.source.directory.recurse, true, 'deploy/jobs 아래 정적 매니페스트를 모두 적용한다');
});

test('F023-DEPLOY ③ 두 Job은 같은 보안 기준을 쓰고 RBAC은 롤아웃 읽기·중단 패치만 준다', () => {
  for (const rel of [CALENDAR, GUARD]) {
    const pod = podOf(cron(rel));
    assert.equal(pod.securityContext.runAsNonRoot, true, `${rel}: 비루트`);
    assert.equal(pod.securityContext.seccompProfile.type, 'RuntimeDefault', `${rel}: seccomp`);
    const container = pod.containers[0];
    assert.equal(container.securityContext.allowPrivilegeEscalation, false, `${rel}: 권한 상승 금지`);
    assert.equal(container.securityContext.readOnlyRootFilesystem, true, `${rel}: 읽기 전용 루트`);
    assert.deepEqual(container.securityContext.capabilities.drop, ['ALL'], `${rel}: 모든 capability 제거`);
    assert.ok(container.resources.requests.cpu && container.resources.requests.memory, `${rel}: requests`);
    assert.ok(container.resources.limits.memory, `${rel}: limits`);
  }

  const objects = docs(RBAC);
  const calendarSa = one(objects, 'ServiceAccount', 'freeze-calendar');
  const guardSa = one(objects, 'ServiceAccount', 'freeze-guard');
  assert.equal(calendarSa.automountServiceAccountToken, true);
  assert.equal(guardSa.automountServiceAccountToken, true);

  const role = one(objects, 'ClusterRole', 'freeze-guard-rollouts');
  assert.deepEqual(role.rules, [
    { apiGroups: ['argoproj.io'], resources: ['rollouts'], verbs: ['get', 'list', 'watch', 'patch'] },
  ]);
  assert.equal(JSON.stringify(role).includes('"*"'), false, '와일드카드 금지');
  assert.equal(JSON.stringify(role).includes('secrets'), false, '비밀 권한 금지');

  const binding = one(objects, 'ClusterRoleBinding', 'freeze-guard-rollouts');
  assert.deepEqual(binding.roleRef, { apiGroup: 'rbac.authorization.k8s.io', kind: 'ClusterRole', name: 'freeze-guard-rollouts' });
  assert.deepEqual(binding.subjects, [{ kind: 'ServiceAccount', name: 'freeze-guard', namespace: 'platform' }]);
  assert.equal(
    objects.some((o) => o.kind === 'ClusterRoleBinding' && (o.subjects ?? []).some((s) => s.name === 'freeze-calendar')),
    false,
    '달력 계정에는 롤아웃 권한을 주지 않는다',
  );
});

test('F023-DEPLOY ④ 배포 환경 변수는 freeze-calendar가 실제로 읽는 이름과 같다', () => {
  const source = [MAIN_TS, CONFIG_TS, CALENDAR_TS, 'services/freeze-calendar/src/guard.ts'].map(read).join('\n');
  const sourceEnv = new Set();
  for (const m of source.matchAll(/\benv\.([A-Z][A-Z0-9_]+)/g)) sourceEnv.add(m[1]);
  for (const m of source.matchAll(/requireEnv\(env,\s*'([A-Z][A-Z0-9_]+)'\)/g)) sourceEnv.add(m[1]);

  const runtimeOnly = new Set(['NODE_OPTIONS']);
  for (const rel of [CALENDAR, GUARD]) {
    for (const name of Object.keys(envOf(cron(rel)))) {
      assert.ok(sourceEnv.has(name) || runtimeOnly.has(name), `${rel}: ${name}을 시작 파일이 읽지 않는다`);
    }
  }
  for (const name of [
    'PEAKET_FREEZE_SCHEDULE_BUCKET',
    'PEAKET_FREEZE_SCHEDULE_KEY',
    'PEAKET_FREEZE_CALENDAR_FILE',
    'PEAKET_FREEZE_RENDER_DIR',
    'PEAKET_FREEZE_ROLLOUTS_FILE',
    'PEAKET_ENV',
  ]) {
    assert.ok(sourceEnv.has(name), `시작 파일이 ${name}을 읽어야 한다`);
  }
  assert.match(read(MAIN_TS), /mode === 'calendar'/, 'calendar 분기');
  assert.match(read(MAIN_TS), /mode === 'guard'/, 'guard 분기');
  assert.match(read('services/freeze-calendar/package.json'), /"start": "node dist\/main\.js"/, '패키지 start 명령과 같은 시작 파일');
});

test('F023-DEPLOY ⑤ 산출물 경로·AppProject·NodePool 이름이 배포 정본과 같다', () => {
  const source = read(CALENDAR_TS);
  for (const token of [
    "CALENDAR_FILE = 'deploy/calendar/freeze.json'",
    "RENDER_DIR = 'deploy/calendar/rendered'",
    "ARGOCD_WINDOWS_FILE = 'deploy/calendar/rendered/argocd-windows.json'",
    "KARPENTER_BUDGETS_FILE = 'deploy/calendar/rendered/karpenter-budgets.json'",
    'allNodePools: true',
  ]) {
    assert.ok(source.includes(token), `calendar.ts: ${token}`);
  }
  assert.match(source, /ARGOCD_PROJECTS\.map\(\(project\) => \(\{ project, windows: windows\.map\(\(w\) => w\.argocd\) \}\)\)/);
  assert.match(source, /budgets: windows\.map\(\(w\) => w\.karpenter\)/);

  const projects = [...read('deploy/projects/appprojects.yaml').matchAll(/kind: AppProject[\s\S]*?metadata:\n  name: (peaket-[a-z-]+)/g)].map((m) => m[1]);
  const codeProjects = [...source.matchAll(/^  '(peaket-[a-z-]+)',$/gm)].map((m) => m[1]);
  assert.deepEqual([...codeProjects].sort(), [...projects].sort(), 'ARGOCD_PROJECTS와 AppProject 아홉');

  const pools = [...read('deploy/platform/karpenter/nodepools.yaml').matchAll(/kind: NodePool[\s\S]*?metadata:\n  name: ([a-z]+)/g)].map((m) => m[1]);
  assert.deepEqual([...pools].sort(), ['data', 'general', 'hotpath', 'observability'], 'NodePool 넷');
  assert.ok(exists('deploy/calendar/rendered/.gitkeep'), 'rendered 폴더 자리');
});

test('F023-DEPLOY ⑥ T-30 기록 규칙과 30분 SEV2 경보는 정본 식·런북을 그대로 쓴다', () => {
  const rule = one(docs(RULES), 'PrometheusRule', 'freeze');
  const entries = (rule.spec.groups ?? []).flatMap((g) => g.rules ?? []);
  const byName = Object.fromEntries(entries.map((r) => [r.record ?? r.alert, r]));
  const oneLine = (name) => byName[name]?.expr.replace(/\s+/g, ' ').trim();
  assert.equal(oneLine('peaket:readiness:freeze_window'), '(max(max_over_time(freeze_window_active[10m])) or vector(0)) * ((time() - (max(freeze_calendar_last_render_timestamp) or vector(0))) <= bool 7200)');
  assert.equal(oneLine('peaket:readiness:deployments'), '(max(freeze_rollouts_in_progress) == bool 0) and on() (time() - max(freeze_guard_last_check_timestamp_seconds) < 300)');
  const alert = byName.FreezeCalendarStale;
  assert.ok(alert, 'FreezeCalendarStale 경보');
  assert.equal(alert.expr, 'time() - freeze_calendar_last_render_timestamp > 1800');
  assert.equal(alert.for, '0m');
  assert.equal(alert.labels?.severity, 'sev2');
  assert.equal(alert.labels?.game_day ?? alert.annotations?.game_day, 'G-19');
  assert.match(String(alert.annotations?.runbook_url ?? ''), /docs\/runbooks\/RB-28\.md$/, 'RB-28 런북 링크');
});

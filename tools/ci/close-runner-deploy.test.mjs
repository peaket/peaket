// 분석 마감 실행기 이미지·CronJob 정적 시험(OPS-240, LCH-330, ADR-0526 결정 15).
// 이미지가 dbt를 잠금 파일대로 담고 모델을 빠뜨리지 않는지, CronJob이 진입점이 요구하는 설정을 모두 주는지, 비밀을 Secret 참조로만 받는지 본다.
// 클러스터·Docker 없이 파일만 읽는다. 실행(저장소 루트): node --test tools/ci/close-runner-deploy.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse, parseAllDocuments } from 'yaml';
import { DEMO_NODE_IMAGE, dockerfileProblems } from '../local/demo-images.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (rel) => readFileSync(join(REPO, ...rel.split('/')), 'utf8');
const DOCKERFILE = 'services/close-runner/Dockerfile';
const MANIFEST = 'deploy/jobs-data/close-runner.yaml';
const objects = () => parseAllDocuments(read(MANIFEST)).map((d) => d.toJS()).filter(Boolean);
const cronJob = () => objects().find((o) => o.kind === 'CronJob');

test('OPS-240 이미지 ① 다이제스트로 고정한 이미지에서 pnpm·uv 잠금 파일대로만 설치하고 비루트로 돈다', () => {
  assert.deepEqual(dockerfileProblems(DOCKERFILE, { user: 'node' }), []);
  const text = read(DOCKERFILE);
  assert.ok(text.includes(`FROM ${DEMO_NODE_IMAGE} AS build`), '다른 서비스와 같은 고정 Node');
  assert.match(text, /pnpm install --frozen-lockfile --filter @peaket\/close-runner\.\.\./);
  assert.match(text, /^RUN uv sync --locked --no-dev$/m, 'dbt는 해시가 든 uv.lock대로');
  const run = text.slice(text.lastIndexOf('\nFROM '));
  assert.doesNotMatch(run, /--from=uv|\buv sync\b/, '실행 이미지에 uv를 담지 않는다');
  const python = /requires-python = ">=(\d+\.\d+)/.exec(read('data/pyproject.toml'))[1];
  assert.ok(run.trimStart().startsWith(`FROM python:${python}-`), `실행 이미지는 data/pyproject.toml의 Python ${python}`);
});

test('OPS-240 이미지 ② dbt 프로젝트의 경로를 모두 담고 dbt가 쓰는 폴더는 /tmp다', () => {
  const text = read(DOCKERFILE);
  const project = parse(read('data/dbt_project.yml'));
  const paths = [...project['model-paths'], ...project['macro-paths'], ...project['test-paths'], ...project['seed-paths']];
  for (const p of paths) assert.ok(text.includes(`COPY data/${p} /opt/analytics/${p}`), `data/${p}`);
  const ignore = new Set(read('.dockerignore').split(/\r?\n/).map((s) => s.trim()));
  for (const p of ['services/close-runner', 'data/uv.lock', ...paths.map((x) => `data/${x}`)]) assert.ok(ignore.has(`!${p}`), `.dockerignore !${p}`);
  assert.ok(!ignore.has('!data'), 'data 전체를 열면 로컬 .venv가 맥락에 든다');
  for (const name of ['DBT_TARGET_PATH', 'DBT_LOG_PATH']) assert.match(text, new RegExp(`${name}=/tmp/`), `${name}: 뿌리 파일 시스템은 읽기 전용이다`);
});

test('OPS-240 CronJob ③ 10분마다 하나씩만 돌고 T4 전에는 멈춰 있으며 data 네임스페이스·프로젝트로 배포된다', () => {
  const cron = cronJob();
  assert.equal(cron.spec.schedule, '*/10 * * * *');
  assert.equal(cron.spec.concurrencyPolicy, 'Forbid');
  assert.equal(cron.spec.suspend, true, 'T4 전에는 멈춰 있다');
  assert.equal(cron.spec.jobTemplate.spec.backoffLimit, 0, '다시 하기는 다음 실행이 한다');
  assert.ok(cron.spec.jobTemplate.spec.activeDeadlineSeconds >= 20 * 60, '회차당 상한 20분보다 짧으면 한 회차도 끝내지 못한다');
  for (const o of objects()) assert.equal(o.metadata.namespace, 'data', `${o.kind} 네임스페이스`);
  const app = parseAllDocuments(read('deploy/projects/applicationsets.yaml')).map((d) => d.toJS()).find((o) => o?.kind === 'Application' && o.spec.source.path === 'deploy/jobs-data');
  assert.equal(app?.spec.project, 'peaket-data');
  assert.equal(app.spec.destination.namespace, 'data');
});

test('OPS-240 CronJob ④ 진입점이 운영에서 요구하는 설정을 모두 주고 비밀은 Secret 키로만 받는다', () => {
  const pod = cronJob().spec.jobTemplate.spec.template.spec;
  assert.equal(pod.automountServiceAccountToken, false);
  assert.ok(objects().some((o) => o.kind === 'ServiceAccount' && o.metadata.name === pod.serviceAccountName), '버킷 읽기 역할을 붙일 전용 서비스 계정');
  const [box] = pod.containers;
  assert.equal(box.securityContext.readOnlyRootFilesystem, true);
  assert.ok(box.resources.limits.cpu, 'data 네임스페이스의 할당량이 limits.cpu를 센다');
  assert.deepEqual(box.command, ['node', 'dist/main.js', 'run-once']);

  const env = Object.fromEntries(box.env.map((e) => [e.name, e]));
  // 소스가 빠지면 끝 코드 2로 멈추는 이름들
  const main = read('services/close-runner/src/main.ts');
  const required = [...main.matchAll(/missing(?: = |: )\[([^\]]+)\]/g)].flatMap((m) => [...m[1].matchAll(/'(PEAKET_[A-Z_]+)'/g)].map((x) => x[1]));
  assert.ok(required.length >= 6, `main.ts에서 읽은 필수 설정 ${required}`);
  for (const name of [...required, 'PEAKET_CLOSE_INTAKE_BUCKET', 'PEAKET_CLOSE_ARCHIVE_BUCKET', 'PEAKET_CLOSE_INTAKE_CLICKHOUSE_USER', 'PEAKET_CLOSE_INTAKE_CLICKHOUSE_PASSWORD']) assert.ok(env[name], `${name}가 없다`);
  assert.equal(env.PEAKET_CLOSE_INTAKE_DIR, undefined, '버킷과 폴더를 함께 주면 끝 코드 2다');
  assert.equal(env.PEAKET_ANALYTICS_CLICKHOUSE_USER.value, 'an_transform');
  assert.equal(env.PEAKET_CLOSE_INTAKE_CLICKHOUSE_USER.value, 'an_intake');

  const secret = objects().find((o) => o.kind === 'ExternalSecret');
  const keys = new Set(secret.spec.data.map((d) => d.secretKey));
  for (const e of box.env) {
    if (!/PASSWORD|TOKEN|SECRET|ACCESS_KEY/.test(e.name)) continue;
    assert.equal(e.valueFrom?.secretKeyRef?.name, secret.spec.target.name, `${e.name}는 Secret 참조`);
    assert.ok(keys.has(e.valueFrom.secretKeyRef.key), `${e.name}의 키를 ExternalSecret이 만든다`);
  }
  const mount = box.volumeMounts.find((v) => env.PEAKET_HOLIDAY_CALENDAR_FILE.value.startsWith(`${v.mountPath}/`));
  assert.ok(pod.volumes.find((v) => v.name === mount?.name)?.configMap, '공휴일 달력은 ConfigMap에서 온다');
});

test('OPS-240 CronJob ⑤ 가명정보 처리 기록 경로로 ops-svc를 부를 수 있게 메시가 이 서비스 계정을 허용한다', () => {
  const mesh = parse(read('deploy/platform/mesh/port-allow.yaml'));
  const cron = cronJob();
  assert.equal(mesh.callers['close-runner'].principal, `cluster.local/ns/${cron.metadata.namespace}/sa/${cron.spec.jobTemplate.spec.template.spec.serviceAccountName}`);
  assert.ok(mesh.workloads['ops-svc'].ports.rest.callers.includes('close-runner'));
});

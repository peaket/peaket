// 배포 단위마다 이미지를 만드는 파일이 있고, 서비스와 작업자마다 띄우는 곳이 있는지 본다(2026-12-31 대조 RX-01·RC-02·RC-03).
// 파일이 없거나 배포 정의를 빠뜨리면 로컬에서는 보이지 않고 운영에 처음 올릴 때에야 드러난다. 예외와 까닭은 deploy/workloads/deploy-units.yaml에 적는다.
// 클러스터·Docker 없이 파일만 읽는다. 실행: node --test deploy/workloads/test/deploy-units.test.mjs
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { parse, parseAllDocuments } from 'yaml';

const WORKLOADS = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO = resolve(WORKLOADS, '..', '..');
const read = (rel) => readFileSync(join(REPO, rel), 'utf8');
const LIST = parse(readFileSync(join(WORKLOADS, 'deploy-units.yaml'), 'utf8'));

const UNITS = readdirSync(WORKLOADS).filter((n) => existsSync(join(WORKLOADS, n, 'values.yaml')));
const SERVICES = readdirSync(join(REPO, 'services')).filter((n) => existsSync(join(REPO, 'services', n, 'package.json')));
const imageOf = (unit) => LIST.sharedImages[unit] ?? unit;
const dockerfileOf = (image) => [`services/${image}/Dockerfile`, `apps/${image}/Dockerfile`, `apps/web/${image}/Dockerfile`].find((f) => existsSync(join(REPO, f)));

/** 정적 작업(CronJob·Job)의 컨테이너: 이미지 이름과 명령 */
const jobContainers = () =>
  ['deploy/jobs', 'deploy/jobs-data', 'deploy/jobs-trust'].flatMap((dir) =>
    readdirSync(join(REPO, dir))
      .filter((f) => f.endsWith('.yaml'))
      .flatMap((f) => parseAllDocuments(read(`${dir}/${f}`)).map((d) => d.toJS()))
      .filter((o) => o?.kind === 'CronJob' || o?.kind === 'Job')
      .flatMap((o) => (o.spec.jobTemplate?.spec ?? o.spec).template.spec.containers)
      .map((c) => ({ image: /\/([\w-]+)[:@]/.exec(c.image)[1], command: [...(c.command ?? []), ...(c.args ?? [])], workingDir: c.workingDir })),
  );

/** 띄우는 시작점: '서비스 dist 아래 파일' */
function started() {
  const entry = (command) => command.map(String).find((a) => /(?:^|\/)dist\/.+\.js$/.test(a))?.replace(/^.*?dist\//, '');
  const out = new Set();
  for (const unit of UNITS) {
    const v = parse(read(`deploy/workloads/${unit}/values.yaml`));
    for (const command of [v.service?.command, v.outboxRelay?.enabled ? v.outboxRelay.command : undefined]) if (command) out.add(`${imageOf(unit)} ${entry(command)}`);
  }
  for (const c of jobContainers()) {
    // ops-svc 이미지에 함께 구운 다른 서비스(/opt/<서비스>)의 명령은 그 서비스 것으로 센다
    const baked = /^\/opt\/([\w-]+)$/.exec(c.workingDir ?? '')?.[1];
    out.add(`${baked ?? c.image} ${entry(c.command)}`);
  }
  return out;
}

const reasonOk = (why) => typeof why === 'string' && why.length >= 8;

test('RX-01 배포 단위와 정적 작업이 쓰는 이미지마다 Dockerfile이 있다', () => {
  assert.ok(UNITS.length >= 25, `배포 단위 ${UNITS.length}개`);
  const images = new Set([...UNITS.map(imageOf), ...jobContainers().map((c) => c.image)]);
  assert.deepEqual([...images].filter((i) => !dockerfileOf(i)), [], 'packages/platform/template/Dockerfile을 옮겨 만든다');
  assert.deepEqual(Object.keys(LIST.sharedImages).filter((u) => !UNITS.includes(u) || SERVICES.includes(u)), [], 'sharedImages에서 지운다');
});

test('RX-01 그 이미지를 CI가 만들어 올리거나, 아직 올리지 않는다고 적혀 있다', () => {
  const built = new Set(parse(read('.github/workflows/ci.yml')).jobs.image.strategy.matrix.include.map((m) => m.dockerfile));
  const images = [...new Set([...UNITS.map(imageOf), ...jobContainers().map((c) => c.image)])];
  assert.deepEqual(images.filter((i) => !built.has(dockerfileOf(i))).sort(), [...LIST.notPublished].sort());
});

test('RC-02 서비스마다 배포 값이나 정적 작업이 있거나, 배포하지 않는 까닭이 적혀 있다', () => {
  const deployed = new Set([...UNITS.map(imageOf), ...jobContainers().map((c) => c.image)]);
  assert.deepEqual(SERVICES.filter((s) => !deployed.has(s)).sort(), Object.keys(LIST.notDeployed).sort());
  for (const [s, why] of Object.entries(LIST.notDeployed)) assert.ok(reasonOk(why), `${s}: 까닭이 없다`);
});

test('RC-03 package.json이 여는 시작점마다 띄우는 배포 단위나 작업이 있거나, 띄우지 않는 까닭이 적혀 있다', () => {
  const running = started();
  const idle = [];
  let seen = 0;
  for (const service of SERVICES.filter((s) => !(s in LIST.notDeployed))) {
    const { scripts = {} } = JSON.parse(read(`services/${service}/package.json`));
    const entries = new Set(Object.values(scripts).flatMap((s) => [...s.matchAll(/\bnode\b[^&|]*?\sdist\/([\w./-]+\.js)/g)].map((m) => m[1])));
    seen += entries.size;
    for (const e of entries) if (!running.has(`${service} ${e}`)) idle.push(`${service} ${e}`);
  }
  assert.ok(seen >= 30, `시작점 ${seen}개`);
  const listed = Object.entries(LIST.notScheduled).flatMap(([s, entries]) => Object.keys(entries).map((e) => `${s} ${e}`));
  assert.deepEqual(idle.sort(), listed.sort());
  for (const entries of Object.values(LIST.notScheduled)) for (const [e, why] of Object.entries(entries)) assert.ok(reasonOk(why), `${e}: 까닭이 없다`);
});

test('RC-02 스트림 작업자 넷은 docs/streaming.md의 네임스페이스·복제·자원과 자기 Kafka 역할로 뜬다', () => {
  // docs/streaming.md §2.5
  const want = {
    'ops-rt': { memory: '1Gi', limit: '1Gi' },
    'analytics-ingest': { memory: '1Gi', limit: '1Gi' },
    'trust-reassess': { memory: '512Mi', limit: '512Mi' },
    'inv-ingest': { memory: '1Gi', limit: '2Gi' },
  };
  for (const [name, w] of Object.entries(want)) {
    const v = parse(read(`deploy/workloads/${name}/values.yaml`));
    assert.equal(v.worker.enabled, true, name);
    assert.equal(v.service.replicas, 2, name);
    assert.equal(v.service.resources.requests.memory, w.memory, name);
    assert.equal(v.service.resources.limits.memory, w.limit, name);
    assert.equal(v.service.env.PEAKET_KAFKA_MSK_ROLE_ARN, `arn:aws:iam::<ACCOUNT_ID>:role/peaket-msk-${name}`, name);
    // 앱이 듣는 관리 포트의 기본값이 차트와 다르면 배포 값이 맞춘다(다르면 프로브가 실패해 되풀이해 재시작한다)
    const own = Number(/PEAKET_ADMIN_PORT \|\| (\d+)/.exec(read(`services/${name}/src/main.ts`))[1]);
    assert.equal(Number(v.service.env.PEAKET_ADMIN_PORT ?? own), v.managementPort, `${name}: 관리 포트`);
  }
});

test('RX-05 파트너 웹훅은 전용 파드만 보내고, 그 파드는 발송 원장 주소만 받으며 바깥은 공인 443만 연다 [ASVS v5.0.0-13.2.2] [ASVS v5.0.0-13.2.4]', () => {
  const v = parse(read('deploy/workloads/core-webhook-dispatcher/values.yaml'));
  assert.equal(v.service.command.at(-1), 'dist/webhook-dispatcher/main.js');
  assert.equal(v.service.networkPolicy.enabled, true);
  assert.deepEqual(v.service.networkPolicy.egress, { publicHttps: true });
  const names = [...Object.keys(v.service.env), ...v.externalSecret.data.map((d) => d.secretKey)];
  assert.deepEqual(names.filter((n) => /DATABASE_URL|REDIS/.test(n)), ['PEAKET_NOTIFY_DATABASE_URL']);
  for (const other of ['core-svc', 'core-notify-sender']) assert.equal(parse(read(`deploy/workloads/${other}/values.yaml`)).service.env.PEAKET_WEBHOOK_WORKER, 'off', other);
});

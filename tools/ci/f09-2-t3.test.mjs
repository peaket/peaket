// F-09-2 배포 직전 준비(T3) 정적 시험.
// 차트의 마이그레이션 훅(ArgoCD PreSync + Helm pre-upgrade), 로컬 릴리스 플래그 매니페스트,
// Squawk 설정·CI 연결, 마이그레이션 런북이 서로 어긋나지 않는지 본다.
// 클러스터·PostgreSQL·Helm을 부르지 않는다. 템플릿·값·워크플로·런북 파일만 읽고 YAML을 해석한다.
// 정본: docs/runbooks/RB-24.md(마이그레이션 실패 코드와 훅 복구), ADR-0386 결정 5(릴리스 플래그는 로컬 전용).
// 실행(저장소 루트): node --test tools/ci/f09-2-t3.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseYaml } from 'yaml';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const CHART = join(REPO, 'deploy', 'charts', 'peaket-service');
const read = (path) => readFileSync(join(REPO, ...path.split('/')), 'utf8');

test('T3 마이그레이션 Job은 ArgoCD PreSync와 Helm pre-upgrade 훅을 함께 쓴다', () => {
  const path = join(CHART, 'templates', 'migration-job.yaml');
  assert.ok(existsSync(path), `마이그레이션 Job 템플릿이 없다: ${path}`);
  const text = readFileSync(path, 'utf8');
  assert.match(text, /argocd\.argoproj\.io\/hook:\s*PreSync/);
  assert.match(text, /argocd\.argoproj\.io\/hook-delete-policy:\s*BeforeHookCreation/);
  assert.match(text, /helm\.sh\/hook:\s*pre-install,pre-upgrade/);
  assert.match(text, /helm\.sh\/hook-delete-policy:/);
  // 실패를 다시 시도하지 않고 바로 동기화를 멈춰, 깨진 DB 스키마로 서비스가 뜨지 않게 한다
  assert.match(text, /backoffLimit:\s*0/);
  assert.match(text, /activeDeadlineSeconds:\s*600/);
  assert.match(text, /automountServiceAccountToken:\s*false/);
  // 마이그레이션은 세션 단위 잠금·SET을 쓰므로 트랜잭션 풀링(PgBouncer)을 거치지 않고 DB에 직접 붙는다(RB-24, D-T44).
  // 그래서 일반 DML 주소(PEAKET_DATABASE_URL)나 pgbouncer가 든 주소를 마이그레이션 Job에 주지 않는다
  assert.match(text, /PEAKET_MIGRATION_DATABASE_URL/);
  assert.match(text, /PEAKET_MAINTENANCE_DATABASE_URL/);
  assert.doesNotMatch(text, /PEAKET_DATABASE_URL/);
  assert.doesNotMatch(text, /pgbouncer/i);
  assert.match(text, /scripts\/migrate\.mjs/);
});

test('T3 마이그레이션 Job은 기본 꺼짐이고 DB 서비스 여섯만 켠다', () => {
  const chart = parseYaml(read('deploy/charts/peaket-service/values.yaml'));
  assert.equal(chart?.migration?.enabled, false, '차트 기본값은 false여야 한다');
  for (const service of ['core-svc', 'identity-svc', 'ops-svc', 'payment-svc', 'purchase-svc', 'ticket-svc']) {
    const values = parseYaml(read(`deploy/workloads/${service}/values.yaml`));
    assert.equal(values?.migration?.enabled, true, `${service}만 마이그레이션 Job을 켠다`);
    assert.match(String(values?.migration?.secretName ?? ''), /-migration-db$/, `${service}: migration secretName`);
  }
  for (const workload of ['web', 'queue-svc', 'realtime-gw', 'trust-svc']) {
    const values = parseYaml(read(`deploy/workloads/${workload}/values.yaml`));
    assert.notEqual(values?.migration?.enabled, true, `${workload}에는 마이그레이션 Job이 붙으면 안 된다`);
  }
  const bundle = parseYaml(read('deploy/envs/local/v1-bundle.yaml'));
  assert.notEqual(bundle?.migration?.enabled, true, 'v1-bundle에는 마이그레이션 Job이 붙으면 안 된다');
});

// 배포가 템플릿을 넣지 않으면 파트너가 템플릿으로 그린 좌석맵 저장이 422가 된다. 명령이 부르는지와 이미지에 파일이 남는지를 본다
test('FR-023 ADR-0611 ④ core-svc 마이그레이션 명령은 스키마 다음에 좌석맵 템플릿을 넣고, 이미지에 그 파일이 남는다', () => {
  const script = read('services/core-svc/scripts/migrate.mjs');
  const main = script.slice(script.indexOf('if (process.argv[1]'));
  const migrated = main.indexOf('await migrateCore(url)');
  const seeded = main.indexOf('await seedSeatmapTemplatesFromFiles(url)');
  assert.ok(migrated > 0 && seeded > migrated, '명령이 마이그레이션 뒤에 템플릿을 넣지 않는다');
  assert.match(main, /import\(new URL\(`\.\.\/dist\/seed\/\$\{file\}`, import\.meta\.url\)\.href\)/);
  assert.match(main, /seedModule\('seatmap-templates\.js'\)/);
  assert.ok(existsSync(join(REPO, 'services', 'core-svc', 'src', 'seed', 'seatmap-templates.ts')), '가져오는 dist 파일의 원본이 없다');
  const removed = read('services/core-svc/Dockerfile').split('\n').filter((line) => line.includes('rm -rf')).join(' ');
  assert.doesNotMatch(removed, /\b(seed|scripts|dist)\b/, '이미지에서 템플릿 파일이나 스크립트를 지운다');
});

test('T3 로컬 릴리스 플래그 ConfigMap이 JSON 정의와 같고 출시 환경에는 없다', () => {
  const jsonPath = join(REPO, 'deploy', 'envs', 'local', 'flags', 'peaket.json');
  const manifestPath = join(REPO, 'deploy', 'envs', 'local', 'flags', 'configmap.yaml');
  assert.ok(existsSync(jsonPath), '로컬 릴리스 플래그 JSON이 없다');
  assert.ok(existsSync(manifestPath), '로컬 릴리스 플래그 ConfigMap이 없다');
  const definition = JSON.parse(read('deploy/envs/local/flags/peaket.json'));
  const manifest = parseYaml(read('deploy/envs/local/flags/configmap.yaml'));
  assert.equal(manifest.kind, 'ConfigMap');
  assert.equal(manifest.metadata?.name, 'peaket-release-flags');
  assert.deepEqual(JSON.parse(manifest.data['peaket.json']), definition);
  for (const env of ['demo', 'staging', 'prod']) {
    const dir = join(REPO, 'deploy', 'envs', env, 'flags');
    if (!existsSync(dir)) continue;
    assert.fail(`${env} 환경에 릴리스 플래그 파일이 있다(로컬 전용, ADR-0386 결정 5)`);
  }
});

test('T3 Squawk 설정은 위험 규칙을 끄지 않고 예외에 까닭·만료가 있다', () => {
  const configPath = join(REPO, 'tools', 'ci', 'squawk.toml');
  const exceptionsPath = join(REPO, 'tools', 'ci', 'squawk-exceptions.json');
  assert.ok(existsSync(configPath), 'tools/ci/squawk.toml이 없다');
  assert.ok(existsSync(exceptionsPath), 'tools/ci/squawk-exceptions.json이 없다');
  const config = readFileSync(configPath, 'utf8');
  for (const rule of [
    'require-concurrent-index-creation',
    'ban-concurrent-index-creation-in-transaction',
    'adding-not-nullable-field',
    'ban-drop-column',
    'constraint-missing-not-valid',
    'require-concurrent-index-deletion',
  ]) {
    assert.doesNotMatch(config, new RegExp(`["']${rule}["']`), `${rule}은 Squawk에서 끄면 안 된다`);
  }
  const exceptions = JSON.parse(readFileSync(exceptionsPath, 'utf8'));
  for (const [file, exception] of Object.entries(exceptions)) {
    assert.ok(Array.isArray(exception.rules) && exception.rules.length > 0, `${file}: rules`);
    assert.ok(typeof exception.reason === 'string' && exception.reason.trim() !== '', `${file}: reason`);
    assert.match(String(exception.expiresAt ?? ''), /^\d{4}-\d{2}-\d{2}$/, `${file}: expiresAt`);
  }
});

test('T3 CI는 고정 Squawk 이미지로 검사하고, 없으면 통과로 세지 않는다', () => {
  const workflow = read('.github/workflows/migration-check.yml');
  assert.match(workflow, /ghcr\.io\/sbdchd\/squawk@sha256:[0-9a-f]{64}/, 'Squawk 이미지를 다이제스트로 고정한다');
  assert.match(workflow, /docker cp .*squawk/, '이미지에서 실행 파일을 꺼낸다');
  assert.match(workflow, /PEAKET_SQUAWK=/);
  assert.match(workflow, /migration-check\.mjs squawk/);
  assert.doesNotMatch(workflow, /PEAKET_SQUAWK_IN_CI/, 'Squawk를 조건부로 건너뛰면 안 된다');
});

test('T3 런북이 마이그레이션 실패 코드와 훅 복구 절차를 적는다', () => {
  const runbook = read('docs/runbooks/RB-24.md');
  for (const token of ['LOCK_BUSY', 'LOCK_TIMEOUT', 'STATEMENT_TIMEOUT', 'CHECKSUM_DRIFT', 'ADOPTION_MISMATCH', 'helm.sh/hook', 'pre-upgrade', 'release-flags']) {
    assert.match(runbook, new RegExp(token.replace(/[.]/g, '\\.')), `런북에 ${token}이 없다`);
  }
});

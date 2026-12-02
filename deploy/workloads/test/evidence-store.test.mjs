// F-04-14 증거 저장소 배포 값 시험(동결 로컬, LCH-290, FX-T13, ASVS v5.0.0-13.2.2).
// 정본: docs/infra.md §9 '증거 버킷'. 실제 S3·KMS 자원 생성(T4)은 하지 않고, 차트가 셋(버킷·KMS 키·격리 버킷)을
// 함께 넘기고 흉내 S3 주소를 local·ci 밖에서 거절하는지만 본다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseAllDocuments } from 'yaml';
import { ensureTool } from '../../../tools/local/tools.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..', '..');
const CHART = join(REPO, 'deploy', 'charts', 'peaket-service');
const VALUES = join(REPO, 'deploy', 'workloads', 'ops-svc', 'values.yaml');
const helm = await ensureTool('helm');

function render(sets) {
  return spawnSync(
    helm,
    [
      'template', 'ops', CHART, '--namespace', 'ops',
      '-f', VALUES,
      '--set', 'image.repository=peaket/ops-svc', '--set', 'image.tag=local',
      '--set', 'env.PEAKET_ENV=local',
      ...sets.flatMap((s) => ['--set', s]),
    ],
    { encoding: 'utf8' },
  );
}

function envOf(stdout) {
  const deployment = parseAllDocuments(stdout)
    .map((d) => d.toJS())
    .filter(Boolean)
    .find((o) => o.kind === 'Deployment' && o.metadata?.name === 'ops-svc');
  const container = deployment?.spec?.template?.spec?.containers?.find((c) => c.name === 'app');
  return new Map((container?.env ?? []).map((e) => [e.name, e.value]));
}

test('FX-T13 ⑲ [ASVS v5.0.0-13.2.2] 증거 저장소는 버킷·KMS 키·격리 버킷 셋을 함께 넘기고 비우면 경로를 열지 않는다', () => {
  const empty = render([]);
  assert.equal(empty.status, 0, empty.stderr);
  const emptyEnv = envOf(empty.stdout);
  assert.equal(emptyEnv.get('PEAKET_EVIDENCE_BUCKET'), undefined);
  assert.equal(emptyEnv.get('PEAKET_EVIDENCE_KMS_KEY_ID'), undefined);

  const full = render([
    'evidence.bucket=peaket-evidence',
    'evidence.kmsKeyId=alias/peaket-evidence',
    'evidence.quarantineBucket=peaket-evidence-quarantine',
  ]);
  assert.equal(full.status, 0, full.stderr);
  const env = envOf(full.stdout);
  assert.equal(env.get('PEAKET_EVIDENCE_BUCKET'), 'peaket-evidence');
  assert.equal(env.get('PEAKET_EVIDENCE_KMS_KEY_ID'), 'alias/peaket-evidence');
  assert.equal(env.get('PEAKET_EVIDENCE_QUARANTINE_BUCKET'), 'peaket-evidence-quarantine');
});

test('FX-T13 ⑳ [ASVS v5.0.0-13.2.2] 증거 저장소 셋 가운데 하나만 적거나 local·ci 밖에서 흉내 S3 주소를 적으면 렌더를 멈춘다', () => {
  const partial = render(['evidence.bucket=peaket-evidence']);
  assert.notEqual(partial.status, 0);
  assert.match(partial.stderr, /함께/);

  const prodEndpoint = spawnSync(
    helm,
    [
      'template', 'ops', CHART, '--namespace', 'ops',
      '-f', VALUES,
      '--set', 'image.repository=peaket/ops-svc', '--set', 'image.tag=local',
      '--set', 'env.PEAKET_ENV=staging',
      '--set', 'diagnose.bucket=peaket-diagnose',
      '--set', 'evidence.bucket=peaket-evidence',
      '--set', 'evidence.kmsKeyId=alias/peaket-evidence',
      '--set', 'evidence.quarantineBucket=peaket-evidence-quarantine',
      '--set', 'evidence.s3Endpoint=http://moto:5000',
    ],
    { encoding: 'utf8' },
  );
  assert.notEqual(prodEndpoint.status, 0);
  assert.match(prodEndpoint.stderr, /local·ci/);
});

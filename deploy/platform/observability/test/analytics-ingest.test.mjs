// 분석 원본 적재기 개인정보 경보의 규칙 모양과 합성 시계열 시험(CLEANUP-ops 2026-12-24, A-T3·A-T4).
// 정본: docs/features/analytics.md §16(SEV2 kind security), docs/streaming.md §6(거절 SEV3).
// 첫 시험은 파일만 읽는다. 둘째는 실행기가 고정 promtool 이미지를 부른다(Docker가 없으면 실패한다).
// 실행(저장소 뿌리): node --test deploy/platform/observability/test/analytics-ingest.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { tempDir } from '../../../../tools/ci/git-fixture.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const OBS = 'deploy/platform/observability';
const read = (p) => readFileSync(join(REPO, p), 'utf8');

test('A-T3 A-T4 [ASVS v5.0.0-16.3.3] [ASVS v5.0.0-16.3.4] 금지 칸과 가명 키 실패는 SEV2 security, 거절은 SEV3이고, 읽는 지표를 적재기가 실제로 낸다', () => {
  const rules = parse(read(`${OBS}/alerts/analytics-ingest.yaml`)).spec.groups.flatMap((g) => g.rules);
  assert.deepEqual(rules.map((r) => [r.alert, r.labels.severity, r.labels.kind, r.for]), [
    ['analytics_forbidden_field_seen', 'sev2', 'security', undefined],
    ['analytics_event_key_unavailable', 'sev2', 'security', undefined],
    ['analytics_record_rejected', 'sev3', 'hygiene', undefined],
  ]);
  const main = read('services/analytics-ingest/src/main.ts');
  for (const r of rules) for (const m of new Set(r.expr.match(/analytics_\w+_total/g))) assert.ok(main.includes(`name: '${m}'`), `${m}을 내지 않는다`);
  // 처음 센 1건을 놓치지 않는 갈래가 있다
  assert.match(rules[0].expr, /unless analytics_forbidden_field_total offset 10m/);
});

test('A-T3 A-T4 합성 시계열: 첫 1건부터 울리고 늘지 않으면 울리지 않는다(promtool)', () => {
  const root = tempDir('analytics-ingest-rules-');
  cpSync(join(REPO, OBS), join(root, OBS), { recursive: true });
  mkdirSync(join(root, 'deploy/local'), { recursive: true });
  cpSync(join(REPO, 'deploy/local/observability.yaml'), join(root, 'deploy/local/observability.yaml'));
  rmSync(join(root, OBS, 'test'), { recursive: true, force: true });
  mkdirSync(join(root, OBS, 'test'), { recursive: true });
  cpSync(join(REPO, OBS, 'test/analytics-ingest.test.yaml'), join(root, OBS, 'test/analytics-ingest.test.yaml'));
  const r = spawnSync(process.execPath, [join(REPO, 'tools/ci/prom-rules.mjs'), 'test', '--root', root], { encoding: 'utf8', cwd: REPO });
  assert.equal(r.status, 0, `${r.stdout}${r.stderr}`);
});

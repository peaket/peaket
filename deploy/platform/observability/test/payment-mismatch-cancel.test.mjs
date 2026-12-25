// 금액이 다른 결제의 자동 취소 경보(P-T83, ADR-0565): 정적 단언과 합성 시계열 시험. promtool은 실행기가 고정 이미지로 부른다(Docker 필요).
// 실행(저장소 뿌리, Docker 잠금 필요): node --test deploy/platform/observability/test/payment-mismatch-cancel.test.mjs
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
const LOCAL_OBS = 'deploy/local/observability.yaml';
const FILE = 'payment-mismatch-cancel.test.yaml';

test('P-T83 두 경보는 SEV1이고 RB-19를 달며, 런북이 두 이름과 멈춤·풀기 문장을 싣는다', () => {
  const rules = parse(readFileSync(join(REPO, OBS, 'alerts/payment-mismatch-cancel.yaml'), 'utf8')).spec.groups.flatMap((g) => g.rules);
  assert.deepEqual(rules.map((r) => r.alert), ['payment_mismatch_cancel_stopped', 'payment_mismatch_cancel_unconfirmed']);
  const runbook = readFileSync(join(REPO, 'docs/runbooks/RB-19.md'), 'utf8');
  for (const r of rules) {
    assert.deepEqual(r.labels, { severity: 'sev1', kind: 'cause' });
    assert.match(r.annotations.runbook_url, /\/docs\/runbooks\/RB-19\.md$/);
    assert.ok(runbook.includes(r.alert), `RB-19에 ${r.alert}이 없다`);
  }
  for (const reason of ['OPERATOR', 'RELEASED']) assert.match(runbook, new RegExp(`update payment_auto_cancel_control set stopped = (true|false), reason = '${reason}'`));
});

test('P-T83 한 번 오르면 울리고 30분 뒤 풀린다', () => {
  const root = tempDir('payment-mismatch-cancel-rules-');
  cpSync(join(REPO, OBS), join(root, OBS), { recursive: true });
  mkdirSync(join(root, 'deploy/local'), { recursive: true });
  cpSync(join(REPO, LOCAL_OBS), join(root, LOCAL_OBS));
  rmSync(join(root, OBS, 'test'), { recursive: true, force: true });
  mkdirSync(join(root, OBS, 'test'), { recursive: true });
  cpSync(join(REPO, OBS, 'test', FILE), join(root, OBS, 'test', FILE));
  const r = spawnSync(process.execPath, [join(REPO, 'tools/ci/prom-rules.mjs'), 'test', '--root', root], { encoding: 'utf8', cwd: REPO });
  assert.equal(r.status, 0, `${r.stdout ?? ''}${r.stderr ?? ''}`);
});

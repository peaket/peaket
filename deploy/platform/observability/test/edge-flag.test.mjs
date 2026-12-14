// 엣지 매진 표시 경보 셋(HOT-012, Q-T71 ⑪)의 규칙 모양과 합성 시계열 시험 실행기.
// 정본: docs/observability.md §5 '엣지 매진 표시 신호'(경보 이름·등급·kind·dependency·1분 [가정]), 계획 docs/review/plans/HOT-012-edge-adapters.md §2.4.
// 같은 폴더의 edge-flag.test.yaml을 임시 저장소에서 실행기(node tools/ci/prom-rules.mjs test --root <임시>)로 돌린다.
// promtool은 실행기가 고정 이미지로 부른다(Docker가 없으면 실행기가 2를 내고 그 시험은 실패한다).
// 실행(저장소 뿌리): node --test deploy/platform/observability/test/edge-flag.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { tempDir } from '../../../../tools/ci/git-fixture.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..');
const OBS = 'deploy/platform/observability';
const RULE_FILE = `${OBS}/alerts/edge-flag.yaml`;
const TEST_FILE = `${OBS}/test/edge-flag.test.yaml`;
const LOCAL_OBS = 'deploy/local/observability.yaml';
const QUEUE_SRC = 'services/queue-svc/src';

// 정본의 값
const ALERTS = {
  edge_flag_off_unsynced: { severity: 'sev2', kind: 'cause', dependency: 'edge-kvs', metric: 'queue_edge_flag_unsynced_events' },
  edge_flag_on_unsynced: { severity: 'sev3', kind: 'cause', dependency: 'edge-kvs', metric: 'queue_edge_flag_unsynced_events' },
  edge_flag_ahead: { severity: 'sev2', kind: 'cause', dependency: undefined, metric: 'queue_edge_flag_ahead_events' },
};

const read = (rel) => {
  assert.ok(existsSync(join(REPO, rel)), `${rel}이 없다`);
  return readFileSync(join(REPO, rel), 'utf8');
};
const rules = () => (parse(read(RULE_FILE))?.spec?.groups ?? []).flatMap((g) => g.rules ?? []);

test('Q-T71 ⑪ 경보는 정한 셋이고 1분·등급·kind·dependency·런북·대시보드가 정본과 같다', () => {
  const list = rules();
  assert.deepEqual(list.map((r) => r.alert).sort(), Object.keys(ALERTS).sort());
  for (const r of list) {
    const want = ALERTS[r.alert];
    assert.equal(r.for, '1m', `${r.alert} 지속`);
    assert.equal(r.labels?.severity, want.severity, `${r.alert} 등급`);
    assert.equal(r.labels?.kind, want.kind, `${r.alert} kind`);
    assert.equal(r.labels?.dependency, want.dependency, `${r.alert} dependency`);
    assert.match(r.annotations?.runbook_url ?? '', /docs\/runbooks\/F-09-4-rotation-and-edge\.md/, `${r.alert} 런북`);
    assert.equal(r.annotations?.dashboard_url, '/d/peaket-svc-queue-svc', `${r.alert} 대시보드`);
  }
});

test('Q-T71 ⑪ 규칙이 쓰는 지표 이름이 queue-svc 원본에 있고 회차를 라벨로 쓰지 않는다', () => {
  const list = rules();
  const sources = readdirSync(join(REPO, QUEUE_SRC), { recursive: true })
    .map(String)
    .filter((f) => f.endsWith('.ts'))
    .map((f) => readFileSync(join(REPO, QUEUE_SRC, f), 'utf8'))
    .join('\n');
  for (const r of list) {
    const names = [...new Set(r.expr.match(/\bqueue_\w+/g) ?? [])];
    assert.deepEqual(names, [ALERTS[r.alert]?.metric], `${r.alert} 식`);
    assert.ok(sources.includes(`name: '${names[0]}'`), `${names[0]}을 만드는 코드가 ${QUEUE_SRC}에 없다`);
    assert.doesNotMatch(`${r.expr}${JSON.stringify(r.labels)}`, /event_?id/i, `${r.alert}에 회차 라벨이 있다`);
  }
});

test('Q-T71 ⑪ 합성 시계열: 55초 이어지다 풀리면 울리지 않고, 1분을 넘기면 정한 등급으로 울리며, 값 0은 울리지 않는다', () => {
  read(RULE_FILE);
  // 묶음 이름이 빠지거나 줄어 0개 실행이 통과로 나가지 않게 한다: 경보 셋마다 둘, 모두 0인 것 하나
  assert.equal(parse(read(TEST_FILE)).tests.length, 7);
  const root = tempDir('edge-flag-rules-');
  cpSync(join(REPO, OBS), join(root, OBS), { recursive: true });
  mkdirSync(join(root, 'deploy/local'), { recursive: true });
  cpSync(join(REPO, LOCAL_OBS), join(root, LOCAL_OBS));
  rmSync(join(root, OBS, 'test'), { recursive: true, force: true });
  mkdirSync(join(root, OBS, 'test'), { recursive: true });
  cpSync(join(REPO, TEST_FILE), join(root, TEST_FILE));
  const r = spawnSync(process.execPath, [join(REPO, 'tools', 'ci', 'prom-rules.mjs'), 'test', '--root', root], { encoding: 'utf8', cwd: REPO, timeout: 300_000 });
  const out = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  assert.equal(r.status, 0, out);
  assert.deepEqual(out.split(/\r?\n/).filter((l) => l.startsWith('막음:')), []);
});

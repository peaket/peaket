// LCH-330 연구 내보내기 무대의 Docker 없는 시험. 무대가 실제로 만드는 SQL·사건·환경 값을 본다.
// 먼저 빌드: pnpm exec turbo run build --filter=@peaket/ops-svc
// 실행(tools/web-checks에서): node --test console-commands/stage-research.test.mjs
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { assertResearchFlags, createResearchStage, privateValues, researchRows, scheduleSql } from './stage-research.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const work = mkdtempSync(join(tmpdir(), 'peaket-research-stage-'));
after(() => rmSync(work, { recursive: true, force: true }));
const research = await import(pathToFileURL(join(REPO, 'services/ops-svc/dist/modules/research-exports/index.js')).href);

/** 컨테이너 자리에 답하는 ClickHouse 대역. 받은 문장을 모은다 */
async function startedStage(t) {
  const statements = [];
  const { createServer } = await import('node:http');
  const server = createServer(async (req, res) => {
    let sql = '';
    for await (const chunk of req) sql += chunk;
    statements.push(sql);
    res.end('1\n');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  t.after(() => server.close());
  const dockerCalls = [];
  const docker = (args) => {
    dockerCalls.push(args);
    return args[0] === 'run' ? 'container-1' : args[0] === 'port' ? `127.0.0.1:${server.address().port}` : '';
  };
  const waitFor = async (what, cond) => assert.equal(await cond(), true, what);
  const stage = createResearchStage({ repo: REPO, work, containerPrefix: 'gate-test-', docker, log: () => undefined, waitFor });
  await stage.startContainers();
  return { stage, statements, dockerCalls };
}

test('LCH-330 무대는 core와 함께만 켜고 다른 덧붙임과는 함께 켜지 않는다', () => {
  assert.doesNotThrow(() => assertResearchFlags({ coreEnabled: true, others: { demo: false } }));
  assert.throws(() => assertResearchFlags({ coreEnabled: false, others: {} }), /STAGE_CORE=1/);
  assert.throws(() => assertResearchFlags({ coreEnabled: true, others: { demo: true } }), /demo/);
});

test('LCH-330 무대는 저장소의 브론즈·실버 정의로 표를 만들고, 받아 둔 이미지만 쓴다', async (t) => {
  const { statements, dockerCalls } = await startedStage(t);
  const all = statements.join('\n');
  for (const table of ['queue_entry', 'purchase_session', 'hold_attempt', 'seat_change', 'trust_label']) assert.match(all, new RegExp(`CREATE TABLE silver\\.slv_${table} `), table);
  assert.doesNotMatch(all, /\$\{\w+\}|\{\{|\{%/, '바꾸지 않은 자리가 남았다');
  const bronze = statements.filter((s) => s.startsWith('INSERT INTO bronze.')).map((s) => /bronze\.(\w+)/.exec(s)[1]);
  assert.deepEqual(bronze.sort(), ['brz_hold_attempt', 'brz_purchase_session', 'brz_queue_entry', 'brz_seat_event', 'brz_trust_verdict']);
  const run = dockerCalls.find((a) => a[0] === 'run');
  assert.equal(run[run.indexOf('--pull') + 1], 'never');
});

test('FX-T10 ⑲ 무대 ops-svc 값은 승인 전이면 경로를 연 채 빈 승인 목록, 켜면 같은 판의 승인이고, 실버 원천이 켜진다', async (t) => {
  const { stage } = await startedStage(t);
  const before = stage.opsEnv();
  assert.deepEqual(research.researchWiringFromEnv(before), { enabled: true, config: { allowlistVersion: 'v1', approvedReviewVersions: [], keyVersion: 'local-v1' } });
  assert.deepEqual(research.researchSilverFromEnv(before, { schedule: { get: async () => undefined } }).warnings, []);

  let restarts = 0;
  const answers = [];
  const h = { readJson: async (req) => req.body, sendJson: (_res, status, body) => answers.push([status, body]), restartOps: async () => void (restarts += 1) };
  const url = new URL('http://stage/stage/research/review');
  assert.equal(await stage.handle({ method: 'POST', body: { approved: 'yes' } }, {}, url, h), true);
  assert.equal(await stage.handle({ method: 'POST', body: { approved: true } }, {}, url, h), true);
  assert.deepEqual(answers, [[400, { error: 'approved는 참·거짓이다' }], [200, { approved: true }]]);
  assert.equal(restarts, 1);
  assert.deepEqual(research.researchWiringFromEnv(stage.opsEnv()).config.approvedReviewVersions, ['v1']);
  assert.equal(await stage.handle({ method: 'GET' }, {}, url, h), false);

  // 좌석맵 판을 ops-svc의 읽는 코드로 연다
  const { eventId } = stage.statusView({ opsUp: true });
  const layout = await new research.FileResearchSeatLayouts(before.PEAKET_SEATMAP_DIR).load(eventId);
  assert.equal(layout.seatCount, 1_200);
  assert.equal(layout.sectionCount, 2);
});

test('LCH-330 무대 사건은 시간창 안에 있고, 새면 안 되는 값은 모두 원천에 실제로 있다', () => {
  const openMs = Date.UTC(2026, 11, 1);
  const seatIds = Array.from({ length: 1_200 }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);
  const event = { eventId: '0194b240-0000-7000-8000-000000000301', openMs, seatIds };
  const rows = researchRows(event);
  const text = rows.map((r) => r.row.payload).join('\n');
  for (const value of privateValues(event)) assert.ok(text.includes(value), value);
  for (const { row } of rows) {
    const at = Date.parse(`${row.occurred_at.replace(' ', 'T')}Z`) - openMs;
    assert.ok(at >= 0 && at < 1_800_000, String(at));
  }
  assert.equal(new Set(rows.map((r) => r.row.kafka_offset)).size, rows.length);
  assert.match(scheduleSql(event), /insert into event_sale_config/);
});

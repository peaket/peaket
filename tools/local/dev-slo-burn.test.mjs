// 로컬 소진 경보 도구의 시험(dev-slo-burn.mjs, SCR-030, POL-021 C-2). Prometheus는 띄우지 않고, 내는 지표가 운영 규칙이 읽는 것인지까지 본다.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { parse } from 'yaml';
import { BURN_SECONDS, burnFileOf, burnMetrics, readBurn, setBurn, startBurnExporter } from './dev-slo-burn.mjs';

const START = Date.parse('2027-01-03T03:00:00Z');
const valueOf = (text) => Number(text.trim().split(' ').at(-1));

function tempFile(t) {
  const dir = mkdtempSync(join(tmpdir(), 'peaket-burn-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return burnFileOf(dir);
}

test('SCR-030 켜기 전에도 0을 내고, 켜면 1분 동안 늘다가 저절로 멈춘다', () => {
  assert.equal(valueOf(burnMetrics(undefined, START)), 0);
  assert.equal(valueOf(burnMetrics(START, START + 5_000)), 5);
  assert.equal(valueOf(burnMetrics(START, START + 20_000)), 20);
  assert.equal(valueOf(burnMetrics(START, START + 3_600_000)), BURN_SECONDS);
});

test('SCR-030 내는 지표의 이름과 이름표는 운영의 좌석 잡기 실패 규칙이 고르는 것과 같다', () => {
  const rules = parse(readFileSync(new URL('../../deploy/platform/observability/rules/slo-onsale.yaml', import.meta.url), 'utf8')).spec.groups.flatMap((g) => g.rules);
  const series = burnMetrics(undefined, START).trim().replace(/ 0$/, '');
  for (const window of ['20s', '2m']) {
    const { expr } = rules.find((r) => r.record === `peaket:slo_error_ratio:rate${window}` && r.labels.journey === 'hold');
    assert.ok(expr.includes(`sum(rate(${series}[${window}]))`), `${window} 창이 이 지표를 읽지 않는다`);
  }
});

test('SCR-030 켜고 끈 것이 다음에 긁을 때 바로 나타난다', async (t) => {
  const file = tempFile(t);
  const server = startBurnExporter({ port: 0, file, now: () => START + 10_000 });
  t.after(() => server.close());
  await once(server, 'listening');
  const scrape = async () => valueOf(await (await fetch(`http://127.0.0.1:${server.address().port}/metrics`)).text());
  assert.equal(await scrape(), 0);
  setBurn(file, 'on', START);
  assert.equal(await scrape(), 10);
  setBurn(file, 'off');
  assert.equal(await scrape(), 0);
  assert.equal(readBurn(file), undefined);
});

test('SCR-030 모르는 말은 받지 않고 상태를 그대로 둔다', (t) => {
  const file = tempFile(t);
  setBurn(file, 'on', START);
  assert.throws(() => setBurn(file, 'forever'), /쓰는 법/);
  assert.equal(readBurn(file), START);
});

test('SCR-030 로컬 서버를 켠 폴더가 아니면 아무것도 켜지 않고 멈춘다', (t) => {
  const root = mkdtempSync(join(tmpdir(), 'peaket-burn-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  // 명령은 자기가 든 저장소를 서버 폴더로 본다. 비밀 파일이 없는 폴더에 그대로 옮겨 돌린다
  const files = ['dev-slo-burn.mjs', 'dev-clickhouse.mjs', 'settle-now.mjs', 'flows/lib/stage.mjs'];
  mkdirSync(join(root, 'tools/local/flows/lib'), { recursive: true });
  for (const name of files) copyFileSync(new URL(name, import.meta.url), join(root, 'tools/local', name));
  assert.throws(() => execFileSync(process.execPath, [join(root, 'tools/local/dev-slo-burn.mjs'), 'on'], { encoding: 'utf8', stdio: 'pipe' }), /로컬 서버의 비밀 파일이 없습니다/);
  assert.equal(readBurn(burnFileOf(root)), undefined);
});

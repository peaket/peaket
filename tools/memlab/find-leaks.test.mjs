// FE-T27 ⑩ memlab 견주기 시험. 실제 Chromium에서 console-soak/page.mjs의 함수로 힙 스냅숏 셋을 찍고,
// 손으로 만든 누수 화면은 1 이상으로, 누수가 없는 같은 화면은 0으로 세는지 본다.
// 브라우저는 tools/web-checks의 Playwright를 빌린다(먼저 그 폴더에서 설치한다). CI에는 memlab을 깔지 않아 로컬에서만 돈다.
// real-time: 스냅숏과 끝 코드는 실제 브라우저와 프로세스로만 볼 수 있다. FE-T27
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { takeHeapSnapshot } from '../web-checks/console-soak/page.mjs';

const { chromium } = createRequire(new URL('../web-checks/package.json', import.meta.url))('@playwright/test');
const SCRIPT = fileURLToPath(new URL('./find-leaks.mjs', import.meta.url));

/** 단추로 표를 열고 닫는 화면. keep이면 닫은 표를 배열이 붙들어 떼어 낸 DOM이 남는다 */
const pageHtml = (keep) => `<!doctype html><title>FE-T27</title>
<button id="open">열기</button><button id="close">닫기</button><main></main>
<script>
  const kept = [];
  document.querySelector('#open').addEventListener('click', () => {
    const table = document.createElement('section');
    for (let i = 0; i < 200; i += 1) {
      const row = document.createElement('p');
      row.textContent = '줄 ' + i;
      table.append(row);
    }
    document.querySelector('main').append(table);
    if (${keep}) kept.push(table);
  });
  document.querySelector('#close').addEventListener('click', () => document.querySelector('main').replaceChildren());
</script>`;

let browser;
let root;

before(async () => {
  root = mkdtempSync(join(tmpdir(), 'fe-t27-memlab-'));
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  if (root) rmSync(root, { recursive: true, force: true });
});

/** 처음 → 연 뒤 → 닫은 뒤의 스냅숏 셋 */
async function snapshots(name, keep) {
  const page = await browser.newPage();
  try {
    await page.setContent(pageHtml(keep));
    const file = (step) => join(root, `${name}-${step}.heapsnapshot`);
    await takeHeapSnapshot(page, file('baseline'));
    await page.getByRole('button', { name: '열기' }).click();
    await page.getByText('줄 199', { exact: true }).waitFor();
    await takeHeapSnapshot(page, file('target'));
    await page.getByRole('button', { name: '닫기' }).click();
    await page.getByText('줄 199', { exact: true }).waitFor({ state: 'detached' });
    await takeHeapSnapshot(page, file('final'));
    return { baseline: file('baseline'), target: file('target'), final: file('final') };
  } finally {
    await page.close();
  }
}

const run = (args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', timeout: 180_000 });
const argsOf = (files, out) => ['--baseline', files.baseline, '--target', files.target, '--final', files.final, '--out', out];

test('FE-T27 ⑩-1 떼어 낸 DOM을 붙든 화면은 누수 하나 이상이고 붙든 길을 글로 남긴다', { timeout: 240_000 }, async () => {
  const files = await snapshots('leaky', true);
  for (const file of Object.values(files)) assert.ok(statSync(file).size > 0, file);
  const out = join(root, 'leaky.json');
  const r = run(argsOf(files, out));
  assert.equal(r.status, 0, r.stderr);
  const result = JSON.parse(readFileSync(out, 'utf8'));
  assert.deepEqual(Object.keys(result).sort(), ['leaks', 'traces']);
  assert.ok(Number.isInteger(result.leaks) && result.leaks >= 1, `누수 ${result.leaks}묶음`);
  assert.equal(result.traces.length, result.leaks);
  for (const trace of result.traces) assert.ok(typeof trace === 'string' && trace.trim().length > 0);
  assert.match(result.traces.join('\n'), /Detached/);
});

test('FE-T27 ⑩-2 같은 화면이라도 붙들지 않으면 누수 0이다', { timeout: 240_000 }, async () => {
  const files = await snapshots('clean', false);
  const out = join(root, 'clean.json');
  const r = run(argsOf(files, out));
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(readFileSync(out, 'utf8')), { leaks: 0, traces: [] });
});

test('FE-T27 ⑩-3 스냅숏이 없거나 깨졌거나 인자가 빠지면 끝 코드 1이고 결과 파일을 쓰지 않는다', { timeout: 240_000 }, async () => {
  const good = await snapshots('broken', false);
  const broken = join(root, 'broken.heapsnapshot');
  writeFileSync(broken, '{"snapshot":');
  const empty = join(root, 'empty.heapsnapshot');
  writeFileSync(empty, '');
  for (const [name, files] of [
    ['없는 파일', { ...good, target: join(root, 'missing.heapsnapshot') }],
    ['깨진 파일', { ...good, final: broken }],
    ['빈 파일', { ...good, baseline: empty }],
  ]) {
    const out = join(root, 'bad.json');
    const r = run(argsOf(files, out));
    assert.equal(r.status, 1, `${name}\n${r.stderr}`);
    assert.ok(r.stderr.trim().length > 0, `${name} 까닭`);
    assert.equal(existsSync(out), false, name);
  }
  const out = join(root, 'partial.json');
  const r = run(argsOf(good, out).slice(2));
  assert.equal(r.status, 1, r.stderr);
  assert.match(r.stderr, /--baseline/);
  assert.equal(existsSync(out), false);
});

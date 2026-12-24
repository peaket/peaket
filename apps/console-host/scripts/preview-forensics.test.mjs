// 미리보기 서버의 /forensics 갈래 시험(LCH-330 연구 내보내기 무대). 정본: docs/features/forensic-replay.md §6.8.
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createPreviewServer } from './preview-server.mjs';

let dir;
let server;
let base;
const cookie = { cookie: '__Host-peaket_ops_at=token' };

before(async () => {
  dir = mkdtempSync(join(tmpdir(), 'peaket-preview-'));
  for (const d of ['console', 'forensics/assets']) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, 'console/index.html'), 'console shell');
  writeFileSync(join(dir, 'forensics/operating.html'), 'forensics page');
  writeFileSync(join(dir, 'forensics/assets/worker.js'), 'worker');
  server = createPreviewServer({ env: { PEAKET_PREVIEW_FORENSICS_DIST: join(dir, 'forensics') }, dist: join(dir, 'console') });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => {
  server?.close();
  rmSync(dir, { recursive: true, force: true });
});

const get = (path, headers = cookie) => fetch(`${base}${path}`, { headers, redirect: 'manual' });

test('LCH-330 /forensics는 포렌식 운영 빌드를 COEP와 함께 내고, 콘솔 경로는 셸 그대로다', async () => {
  const page = await get('/forensics?event=e&export=x');
  assert.equal(await page.text(), 'forensics page');
  assert.equal(page.headers.get('cross-origin-embedder-policy'), 'require-corp');
  assert.equal(page.headers.get('cache-control'), 'no-cache');
  const worker = await get('/forensics/assets/worker.js');
  assert.equal(await worker.text(), 'worker');
  assert.equal(worker.headers.get('cross-origin-embedder-policy'), 'require-corp');
  const shell = await get('/research-exports');
  assert.equal(await shell.text(), 'console shell');
  assert.equal(shell.headers.get('cross-origin-embedder-policy'), null);
});

test('LCH-330 /forensics도 로그인하지 않으면 로그인 화면으로 가고, 빌드 폴더 밖은 열지 않는다', async () => {
  const out = await get('/forensics?event=e&export=x', {});
  assert.equal(out.status, 302);
  assert.equal(out.headers.get('location'), '/login');
  assert.equal((await get('/forensics/..%2f..%2fconsole%2findex.html')).status, 400);
});
